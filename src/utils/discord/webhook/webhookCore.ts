import { sendSelectedWebhookMessageOnce } from "./singleAttemptMessage";
import { createHash } from "node:crypto";
import type {
  AnyThreadChannel,
  BaseGuildTextChannel,
  Guild,
  Message,
  TextChannel,
  VoiceBasedChannel,
  Webhook,
} from "discord.js";
import type { TomoriState } from "@/types/db/schema";
import { classifySendFailure } from "@/utils/discord/stream/sendFailureCache";
import { DiscordDeliveryError } from "@/utils/discord/webhook/deliveryOutcome";
import { getShardTopology } from "@/utils/discord/shardOwnership";
import { getOwnerWorkSignal, hasShardLeaseOwnership } from "@/utils/cluster/shardLeases";
import { isDraining } from "@/utils/misc/shutdownState";
import {
  MANAGED_WEBHOOK_KIND_SHARED_CHANNEL,
  MANAGED_WEBHOOK_KINDS,
  type ManagedDiscordWebhookRow,
  type ManagedWebhookKind,
  serverRepository,
} from "@/utils/db/repositories/ServerRepository";
import { personaRepository } from "@/utils/db/repositories/PersonaRepository";
import { log } from "@/utils/misc/logger";
import { safeDownload } from "@/utils/security/safeDownload";
import { PERSONA_LIMITS } from "@/utils/security/rateLimiter";
import { convertToPNG } from "@/utils/image/imageProcessor";
import { invalidateTomoriStateCache } from "@/utils/cache/tomoriStateCache";
import {
  isLocalPersonaAvatarPath,
  loadStoredPersonaAvatarDataUri,
  resolvePersonaAvatarPublicUrl,
  uploadPersonaAvatarToStorage,
} from "@/utils/storage/avatarStorage";
import {
  runDeferrableWebhookAvatarEdit,
  WebhookAvatarEditDeferredError,
} from "@/utils/discord/webhook/avatarEditRateLimit";

// Cached without a TTL because Discord webhooks persist until manually deleted or invalidated.
const webhookCache = new Map<string, Webhook>();

// Negative cache prevents repeated failing API/DB lookups per turn while still returning errorReason, unlike
// responseEmitter's embed cooldown.
const webhookFailureCache = new Map<string, { reason: WebhookCreateErrorReason; expiresAt: number }>();

const WEBHOOK_FAILURE_RETRY_MS = 15 * 60_000;

const WEBHOOK_NAME = "TomoriBot Multi-Persona";
const PERSONA_WEBHOOK_PREFIX = "TomoriBot Persona";
export const GENERIC_WEBHOOK_AVATAR_URL = "https://cdn.discordapp.com/embed/avatars/0.png";
// Discord caps channels at 15 webhooks, so creation leaves two slots for other integrations.
const DISCORD_WEBHOOK_LIMIT = 15;
const RESERVED_WEBHOOK_SLOTS = 2;
const IS_PRODUCTION = process.env.RUN_ENV === "production";

export function captureDiscordOwnership(serverDiscId: string | null | undefined, isDm = false): () => void {
  const topology = getShardTopology();
  const assertOwned = () => {
    if (
      !hasShardLeaseOwnership() ||
      (!topology.ownsAllShards() && (!serverDiscId || !topology.ownsServer(serverDiscId, isDm)))
    ) {
      throw new DiscordDeliveryError("pre_dispatch", new DOMException("Discord owner is unavailable", "AbortError"));
    }
  };
  assertOwned();
  const signal = topology.ownsAllShards() ? undefined : getOwnerWorkSignal();
  return () => {
    if (signal?.aborted) throw new DiscordDeliveryError("pre_dispatch", signal.reason);
    assertOwned();
  };
}

export type WebhookCreateErrorReason = "missing_permissions" | "max_webhooks" | "channel_gone" | "unknown";

export type WebhookCreateResult = {
  webhook: Webhook | null;
  errorReason?: WebhookCreateErrorReason;
};

export type ResolvedWebhookIdentity = {
  username?: string;
  avatarUrl?: string;
  avatarDataUri?: string;
};

type WebhookSendPayload = Exclude<Parameters<Webhook["send"]>[0], string>;

const MAX_AVATAR_SIZE_BYTES = PERSONA_LIMITS.MAX_AVATAR_SIZE_MB * 1024 * 1024;
const webhookMutationLocks = new Map<string, Promise<void>>();
const webhookAvatarStateCache = new Map<string, string>();
const persistedManagedWebhookIds = new Set<string>();
let managedWebhookUseSequence = 0;
const managedWebhookSlots = new Map<
  string,
  {
    webhook: Webhook;
    channel: TextChannel | BaseGuildTextChannel | VoiceBasedChannel;
    kind: ManagedWebhookKind;
    avatarFingerprint: string | null;
    discordAvatarHash: string | null;
    lastUseOrder: number;
  }
>();

export function getWebhookCacheSizes(): {
  webhookChannel: number;
  webhookManagedSlots: number;
  webhookMutationLocks: number;
  webhookAvatarState: number;
  persistedManagedWebhookIds: number;
  webhookFailure: number;
} {
  return {
    webhookChannel: webhookCache.size,
    webhookManagedSlots: managedWebhookSlots.size,
    webhookMutationLocks: webhookMutationLocks.size,
    webhookAvatarState: webhookAvatarStateCache.size,
    persistedManagedWebhookIds: persistedManagedWebhookIds.size,
    webhookFailure: webhookFailureCache.size,
  };
}

function getPersonaWebhookName(personaId: number): string {
  return `${PERSONA_WEBHOOK_PREFIX} ${personaId}`;
}

function getWebhookErrorReason(error: unknown): WebhookCreateErrorReason {
  if (classifySendFailure(error) === "channel_gone") return "channel_gone";
  const code = (error as { code?: number | string })?.code;

  if (code === 50013 || code === "50013") {
    return "missing_permissions";
  }

  if (code === 30007 || code === "30007" || code === 30058 || code === "30058") {
    return "max_webhooks";
  }

  return "unknown";
}

function isValidHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function sanitizeAvatarUrl(url?: string | null): string | undefined {
  if (!url) {
    return undefined;
  }

  const trimmedUrl = url.trim();
  if (trimmedUrl.length === 0) {
    return undefined;
  }

  if (!isValidHttpUrl(trimmedUrl)) {
    return undefined;
  }

  return trimmedUrl;
}

function isInvalidWebhookError(error: unknown): boolean {
  const code = (error as { code?: number | string })?.code;
  return code === 10015 || code === "10015" || code === 50027 || code === "50027";
}

async function withWebhookMutationLock<T>(
  lockKey: string,
  operation: () => Promise<T>,
  scope: "identity" | "lifecycle" | "avatar" = "identity",
): Promise<T> {
  const coordinationKey = `${scope}:${lockKey}`;
  const previous = webhookMutationLocks.get(coordinationKey);
  const waitForPrevious = previous?.catch(() => undefined) ?? Promise.resolve();

  let releaseLock!: () => void;
  const current = new Promise<void>((resolve) => {
    releaseLock = resolve;
  });
  const chained = waitForPrevious.then(() => current);
  webhookMutationLocks.set(coordinationKey, chained);

  await waitForPrevious;

  try {
    return await operation();
  } finally {
    releaseLock();
    if (webhookMutationLocks.get(coordinationKey) === chained) {
      webhookMutationLocks.delete(coordinationKey);
    }
  }
}

async function normalizeAvatarToPng(buffer: Buffer, logLabel: string): Promise<Buffer | null> {
  if (buffer.length > MAX_AVATAR_SIZE_BYTES) {
    log.warn(`[Webhook Manager] ${logLabel} exceeds max size (${buffer.length} bytes)`);
    return null;
  }

  try {
    return await convertToPNG(buffer);
  } catch (error) {
    log.warn(`[Webhook Manager] Failed to convert ${logLabel} to PNG`, error);
    return null;
  }
}

async function persistPersonaAvatarReference(
  guildId: string,
  personaId: number,
  avatarReference: string,
): Promise<void> {
  const updated = await personaRepository.setAvatar(personaId, avatarReference);
  if (!updated) {
    throw new Error(`Failed to persist avatar reference for persona ${personaId}`);
  }
  invalidateTomoriStateCache(guildId);
}

async function storeMigratedPersonaAvatar(
  guildId: string,
  personaId: number,
  buffer: Buffer,
  label: string,
): Promise<string | null> {
  const storedReference = await uploadPersonaAvatarToStorage({
    personaId,
    serverDiscId: guildId,
    label,
    buffer,
  });

  if (!storedReference) {
    return null;
  }

  try {
    await persistPersonaAvatarReference(guildId, personaId, storedReference);
  } catch (error) {
    log.warn(`[Webhook Manager] Failed to persist migrated avatar reference for persona ${personaId}`, error);
  }

  return storedReference;
}

async function attemptWebhookAvatarRecovery(
  guild: Guild,
  personaId: number,
): Promise<{ buffer: Buffer; url: string } | null> {
  const personaWebhookName = getPersonaWebhookName(personaId);

  log.info(`[Webhook Manager] Attempting avatar recovery for persona ${personaId} by scanning guild ${guild.id}`);

  for (const channel of guild.channels.cache.values()) {
    if (!channel.isTextBased()) {
      continue;
    }

    if (!("fetchWebhooks" in channel)) {
      continue;
    }

    try {
      const webhooks = await (channel as TextChannel).fetchWebhooks();
      const matching = webhooks.find((wh) => wh.name === personaWebhookName);

      if (matching?.avatar) {
        const avatarUrl = matching.avatarURL({ extension: "png", size: 256 });
        if (!avatarUrl) {
          continue;
        }

        log.info(`[Webhook Manager] Found surviving webhook in channel ${channel.id}, attempting to download avatar`);

        const downloadResult = await safeDownload(avatarUrl, {
          maxSizeMB: PERSONA_LIMITS.MAX_AVATAR_SIZE_MB,
        });

        if (!downloadResult.success || !downloadResult.buffer) {
          log.warn(`[Webhook Manager] Failed to download from surviving webhook, continuing scan`);
          continue;
        }

        const buffer = await normalizeAvatarToPng(
          downloadResult.buffer,
          `surviving webhook avatar for persona ${personaId}`,
        );
        if (!buffer) {
          continue;
        }

        log.success(
          `[Webhook Manager] Successfully recovered avatar buffer from surviving webhook in channel ${channel.id}`,
        );
        return {
          buffer,
          url: avatarUrl,
        };
      }
    } catch (error) {
      log.warn(`[Webhook Manager] Error scanning channel ${channel.id} for recovery, continuing`, error);
    }
  }

  log.warn(`[Webhook Manager] Avatar recovery failed: no surviving webhooks found for persona ${personaId}`);
  return null;
}

async function resolveNonProductionPersonaAvatarReference(persona: TomoriState, guild?: Guild): Promise<string | null> {
  const avatarReference = persona.webhook_avatar_url?.trim();
  if (!avatarReference) {
    return null;
  }

  if (
    IS_PRODUCTION ||
    !persona.is_alter ||
    !guild ||
    !persona.persona_id ||
    isLocalPersonaAvatarPath(avatarReference)
  ) {
    return avatarReference;
  }

  let normalizedBuffer: Buffer | null = null;
  const downloadResult = await safeDownload(avatarReference, {
    maxSizeMB: PERSONA_LIMITS.MAX_AVATAR_SIZE_MB,
  });

  if (downloadResult.success && downloadResult.buffer) {
    normalizedBuffer = await normalizeAvatarToPng(
      downloadResult.buffer,
      `legacy avatar for persona ${persona.persona_id}`,
    );
  } else {
    log.warn(
      `[Webhook Manager] Failed to download legacy avatar for persona ${persona.persona_id}: ${downloadResult.error ?? "unknown error"}`,
    );
  }

  if (!normalizedBuffer) {
    log.info(`[Webhook Manager] Attempting legacy webhook recovery for persona ${persona.persona_id}`);
    const recoveredAvatar = await attemptWebhookAvatarRecovery(guild, persona.persona_id);
    if (recoveredAvatar) {
      normalizedBuffer = recoveredAvatar.buffer;
    }
  }

  if (!normalizedBuffer) {
    return avatarReference;
  }

  const storedReference = await storeMigratedPersonaAvatar(
    guild.id,
    persona.persona_id,
    normalizedBuffer,
    "legacy avatar migration",
  );

  return storedReference ?? avatarReference;
}

async function persistSharedChannelWebhook(
  channel: TextChannel | BaseGuildTextChannel | VoiceBasedChannel,
  webhook: Webhook,
): Promise<boolean> {
  if (persistedManagedWebhookIds.has(webhook.id)) {
    return managedWebhookSlots.get(webhook.id)?.kind === MANAGED_WEBHOOK_KIND_SHARED_CHANNEL;
  }
  if (!channel.guildId || !webhook.token) return false;
  const stored = await serverRepository.upsertManagedWebhook({
    guildDiscId: channel.guildId,
    kind: MANAGED_WEBHOOK_KIND_SHARED_CHANNEL,
    channelDiscId: channel.id,
    webhookDiscId: webhook.id,
    rawToken: webhook.token,
    discordAvatarHash: webhook.avatar,
  });
  if (stored) {
    persistedManagedWebhookIds.add(webhook.id);
    managedWebhookSlots.set(webhook.id, {
      webhook,
      channel,
      kind: MANAGED_WEBHOOK_KIND_SHARED_CHANNEL,
      avatarFingerprint: null,
      discordAvatarHash: webhook.avatar,
      lastUseOrder: 0,
    });
  }
  return stored;
}

async function restoreStoredManagedWebhook(
  channel: TextChannel | BaseGuildTextChannel | VoiceBasedChannel,
  storedRow: ManagedDiscordWebhookRow,
  assertOwned: () => void,
): Promise<Webhook | null> {
  if (storedRow.guild_disc_id !== channel.guildId || storedRow.channel_disc_id !== channel.id) return null;
  return await withWebhookMutationLock(
    storedRow.webhook_disc_id,
    async () => {
      assertOwned();
      const forgetStoredSlot = async () => {
        assertOwned();
        await serverRepository.deleteManagedWebhook(channel.id, storedRow.webhook_disc_id, storedRow.kind);
        invalidateWebhookCache(channel.id, storedRow.webhook_disc_id);
      };
      const decryptedToken = await serverRepository.decryptManagedWebhookToken(storedRow);
      if (!decryptedToken) {
        await forgetStoredSlot();
        return null;
      }
      try {
        const webhook = await channel.client.fetchWebhook(storedRow.webhook_disc_id, decryptedToken);
        assertOwned();
        if (
          webhook.id !== storedRow.webhook_disc_id ||
          webhook.channelId !== channel.id ||
          webhook.guildId !== channel.guildId ||
          !webhook.token
        ) {
          await forgetStoredSlot();
          return null;
        }
        const avatarFingerprint =
          webhook.avatar === storedRow.discord_avatar_hash ? storedRow.avatar_fingerprint : null;
        if (webhook.avatar !== storedRow.discord_avatar_hash) {
          const stored = await serverRepository.upsertManagedWebhook({
            guildDiscId: channel.guildId,
            channelDiscId: channel.id,
            webhookDiscId: webhook.id,
            kind: storedRow.kind,
            rawToken: webhook.token,
            avatarFingerprint: null,
            discordAvatarHash: webhook.avatar,
          });
          if (!stored) return null;
        }
        managedWebhookSlots.set(webhook.id, {
          webhook,
          channel,
          kind: storedRow.kind,
          avatarFingerprint,
          discordAvatarHash: webhook.avatar,
          lastUseOrder: 0,
        });
        webhookAvatarStateCache.delete(webhook.id);
        if (storedRow.kind === MANAGED_WEBHOOK_KIND_SHARED_CHANNEL) webhookCache.set(channel.id, webhook);
        persistedManagedWebhookIds.add(webhook.id);
        return webhook;
      } catch (error) {
        assertOwned();
        if (isInvalidWebhookError(error)) await forgetStoredSlot();
        log.warn("[Webhook Manager] Failed to restore stored webhook", {
          channelId: channel.id,
          webhookId: storedRow.webhook_disc_id,
          code: (error as { code?: number | string }).code,
        });
        return null;
      }
    },
    "avatar",
  );
}

async function resolvePersonaAvatarIdentity(persona: TomoriState, guild?: Guild): Promise<ResolvedWebhookIdentity> {
  const identity: ResolvedWebhookIdentity = {
    username: persona.persona_nickname,
  };

  if (!persona.webhook_avatar_url) {
    return identity;
  }

  const avatarReference =
    !IS_PRODUCTION && persona.is_alter
      ? await resolveNonProductionPersonaAvatarReference(persona, guild)
      : persona.webhook_avatar_url;

  if (!avatarReference) {
    return identity;
  }

  const publicAvatarUrl = resolvePersonaAvatarPublicUrl(avatarReference);
  if (publicAvatarUrl) {
    identity.avatarUrl = publicAvatarUrl;
    return identity;
  }

  if (isLocalPersonaAvatarPath(avatarReference)) {
    const avatarDataUri = await loadStoredPersonaAvatarDataUri(avatarReference);
    if (avatarDataUri) {
      identity.avatarDataUri = avatarDataUri;
    }
    return identity;
  }

  const sanitizedAvatarUrl = sanitizeAvatarUrl(avatarReference);
  if (sanitizedAvatarUrl) {
    identity.avatarUrl = sanitizedAvatarUrl;
  }

  return identity;
}

function resolveWebhookParentChannel(channel: unknown): BaseGuildTextChannel | null {
  if (!channel || typeof channel !== "object") return null;
  const candidate = channel as {
    isThread?: () => boolean;
    parent?: unknown;
  };
  const targetChannel = typeof candidate.isThread === "function" && candidate.isThread() ? candidate.parent : channel;

  if (
    !targetChannel ||
    typeof targetChannel !== "object" ||
    !("fetchWebhooks" in targetChannel) ||
    !("createWebhook" in targetChannel)
  ) {
    return null;
  }

  return targetChannel as BaseGuildTextChannel;
}

export async function resolveManagedChannelWebhook(channel: unknown): Promise<Webhook | null> {
  const targetChannel = resolveWebhookParentChannel(channel);
  if (!targetChannel) return null;
  const webhookResult = await getOrCreateWebhook(targetChannel);
  return webhookResult.webhook ?? null;
}

export async function resolveAuthoringWebhook(
  channel: unknown,
  webhookId: string | null,
  suppliedWebhook?: Webhook,
): Promise<Webhook | null> {
  if (!webhookId) return null;
  if (suppliedWebhook?.id === webhookId && suppliedWebhook.token) {
    captureDiscordOwnership(suppliedWebhook.guildId)();
    return suppliedWebhook;
  }
  const parent = resolveWebhookParentChannel(channel) ?? resolveWebhookParentChannel(suppliedWebhook?.channel);
  return parent ? await resolveManagedWebhookForChannel(parent, webhookId) : null;
}

type WebhookHostChannel = TextChannel | BaseGuildTextChannel | VoiceBasedChannel;

export async function getOrCreateWebhook(channel: WebhookHostChannel): Promise<WebhookCreateResult> {
  const assertOwned = captureDiscordOwnership(channel.guildId);
  return await withWebhookMutationLock(channel.id, () => getOrCreateWebhookInternal(channel, assertOwned), "lifecycle");
}

async function getOrCreateWebhookInternal(
  channel: WebhookHostChannel,
  assertOwned: () => void,
): Promise<WebhookCreateResult> {
  assertOwned();
  const cachedFailure = webhookFailureCache.get(channel.id);
  if (cachedFailure) {
    if (cachedFailure.expiresAt > Date.now()) {
      return { webhook: null, errorReason: cachedFailure.reason };
    }
    webhookFailureCache.delete(channel.id);
  }

  try {
    const channelId = channel.id;

    const cachedWebhook = webhookCache.get(channelId);
    if (cachedWebhook) {
      if (!cachedWebhook.token) {
        log.warn(
          `[Webhook Manager] Cached webhook for channel ${channelId} has no token (likely deleted), invalidating cache`,
        );
        invalidateWebhookCache(channelId, cachedWebhook.id);
      } else {
        try {
          // Verify webhook still exists remotely; cached objects may survive manual deletes.
          const liveWebhooks = await channel.fetchWebhooks();
          assertOwned();
          if (liveWebhooks.has(cachedWebhook.id)) {
            await persistSharedChannelWebhook(channel, cachedWebhook);
            return { webhook: cachedWebhook };
          }
          log.warn(`[Webhook Manager] Cached webhook missing in channel ${channelId}, invalidating cache`);
          await serverRepository.deleteManagedWebhook(channelId, cachedWebhook.id, MANAGED_WEBHOOK_KIND_SHARED_CHANNEL);
          invalidateWebhookCache(channelId, cachedWebhook.id);
        } catch (fetchError) {
          assertOwned();
          log.warn(
            `[Webhook Manager] Cached webhook fetch failed for channel ${channelId}, invalidating cache`,
            fetchError,
          );
          invalidateWebhookCache(channelId, cachedWebhook.id);
        }
      }
    }

    let storedSlots: ManagedDiscordWebhookRow[];
    try {
      storedSlots = await serverRepository.listManagedWebhooksByChannel(channelId);
    } catch {
      return { webhook: null, errorReason: "unknown" };
    }
    const primaryRow = storedSlots.find((row) => row.kind === MANAGED_WEBHOOK_KIND_SHARED_CHANNEL);
    assertOwned();
    const restoredWebhook = primaryRow ? await restoreStoredManagedWebhook(channel, primaryRow, assertOwned) : null;
    if (restoredWebhook) {
      log.info(`[Webhook Manager] Restored shared webhook for channel ${channelId} from stored credentials`);
      return { webhook: restoredWebhook };
    }

    log.info(`[Webhook Manager] Cache MISS for channel ${channelId}, fetching webhooks`);
    const webhooks = await channel.fetchWebhooks();
    assertOwned();
    const poolIds = new Set(
      storedSlots.filter((row) => row.kind !== MANAGED_WEBHOOK_KIND_SHARED_CHANNEL).map((row) => row.webhook_disc_id),
    );
    let webhook = webhooks.find(
      (wh) => wh.name === WEBHOOK_NAME && wh.owner?.id === channel.client.user?.id && !poolIds.has(wh.id),
    );

    if (webhook && !webhook.token) {
      log.warn(
        `[Webhook Manager] Found webhook for channel ${channelId} but it has no token (fetched webhook). Deleting and recreating.`,
      );
      await webhook.delete("Recreating webhook to get token");
      webhook = undefined;
    }

    let created = false;
    if (!webhook) {
      assertOwned();
      log.info(`[Webhook Manager] No webhook found for channel ${channelId}, creating new one`);
      webhook = await channel.createWebhook({
        name: WEBHOOK_NAME,
        reason: "TomoriBot multi-persona support",
      });
      created = true;
      log.success(`[Webhook Manager] Created webhook for channel ${channelId} (${channel.name})`);
    } else {
      assertOwned();
      // An admin can move a webhook to another channel without changing its ID, and the old channel's row would then
      // block this binding on the unique webhook ID.
      const releasedChannelIds = await serverRepository.releaseManagedWebhookFromOtherChannels(webhook.id, channelId);
      for (const releasedChannelId of releasedChannelIds) invalidateWebhookCache(releasedChannelId, webhook.id);
    }

    assertOwned();
    if (!(await persistSharedChannelWebhook(channel, webhook))) {
      if (created) {
        try {
          assertOwned();
          await webhook.delete("Unused webhook could not be persisted");
        } catch (error) {
          log.warn("[Webhook Manager] Failed to remove unpersisted webhook", {
            webhookId: webhook.id,
            channelId,
            code: (error as { code?: number | string }).code,
          });
        }
      }
      return { webhook: null, errorReason: "unknown" };
    }
    webhookCache.set(channelId, webhook);
    webhookFailureCache.delete(channelId);
    return { webhook };
  } catch (error) {
    assertOwned();
    const errorReason = getWebhookErrorReason(error);
    webhookFailureCache.set(channel.id, {
      reason: errorReason,
      expiresAt: Date.now() + WEBHOOK_FAILURE_RETRY_MS,
    });

    if (errorReason === "channel_gone") {
      log.warn("[Webhook Manager] Discord reported an unknown webhook channel", undefined, {
        metadata: { channelId: channel.id, code: 10003 },
      });
      return { webhook: null, errorReason };
    }

    // A missing permission is a server configuration state rather than a bot fault: it stays true
    // until an admin acts, so recording it at error level buries genuine failures underneath it.
    if (errorReason === "missing_permissions") {
      log.warn(
        `[Webhook Manager] No Manage Webhooks permission in channel ${channel.id} (${channel.name}); persona replies fall back to plain bot messages, and resolution is suppressed for ${WEBHOOK_FAILURE_RETRY_MS / 60_000} minutes`,
      );
      return { webhook: null, errorReason };
    }

    log.error(`[Webhook Manager] Failed to get/create webhook for channel ${channel.id}:`, {
      errorType: "webhook_error",
      metadata: { channelId: channel.id, channelName: channel.name, error },
    });
    return { webhook: null, errorReason };
  }
}

export function getCachedManagedWebhookForChannel(channelId: string, webhookId?: string | null): Webhook | null {
  if (!channelId || !webhookId) {
    return null;
  }

  const cachedSharedWebhook = webhookCache.get(channelId);
  if (cachedSharedWebhook?.id === webhookId && cachedSharedWebhook.token) {
    return cachedSharedWebhook;
  }

  const slot = managedWebhookSlots.get(webhookId);
  if (slot?.webhook.channelId === channelId && slot.webhook.token) return slot.webhook;

  return null;
}

export async function resolveManagedWebhookForChannel(
  channel: TextChannel | BaseGuildTextChannel,
  webhookId?: string | null,
): Promise<Webhook | null> {
  if (!channel.id || !webhookId) {
    return null;
  }
  const assertOwned = captureDiscordOwnership(channel.guildId);

  const cached = getCachedManagedWebhookForChannel(channel.id, webhookId);
  if (cached) return cached;
  return await withWebhookMutationLock(
    channel.id,
    async () => {
      assertOwned();
      const cachedWebhook = getCachedManagedWebhookForChannel(channel.id, webhookId);
      if (cachedWebhook) return cachedWebhook;
      const row = await serverRepository.loadManagedWebhookByChannelAndWebhookId(channel.id, webhookId);
      assertOwned();
      return row ? await restoreStoredManagedWebhook(channel, row, assertOwned) : null;
    },
    "lifecycle",
  );
}

function buildWebhookSendPayload(payload: WebhookSendPayload, identity?: ResolvedWebhookIdentity): WebhookSendPayload {
  const avatarUrl = sanitizeAvatarUrl(identity?.avatarUrl);

  return {
    ...payload,
    ...(identity?.username ? { username: identity.username } : {}),
    ...(avatarUrl ? { avatarURL: avatarUrl } : {}),
  } as WebhookSendPayload;
}

function shouldResetWebhookAvatar(webhook: Webhook, identity?: ResolvedWebhookIdentity): boolean {
  if (identity?.avatarDataUri || sanitizeAvatarUrl(identity?.avatarUrl)) {
    return false;
  }

  return webhookAvatarStateCache.has(webhook.id) || Boolean(webhook.avatar);
}

async function editWebhookAvatar(
  webhook: Webhook,
  edit: { avatar: string | null; reason: string },
  deferOnRateLimit: boolean,
  assertOwned: () => void,
): Promise<void> {
  // Restoration and avatar PATCHes share a webhook lock so a stale fetch cannot republish an earlier assignment.
  return await withWebhookMutationLock(
    webhook.id,
    async () => {
      try {
        assertOwned();
        const updated = deferOnRateLimit
          ? await runDeferrableWebhookAvatarEdit(webhook.id, () => {
              assertOwned();
              return webhook.edit(edit);
            })
          : await webhook.edit(edit);
        assertOwned();
        await persistWebhookAvatarAssignment(updated, edit.avatar);
      } catch (error) {
        if (!(error instanceof WebhookAvatarEditDeferredError)) {
          webhookAvatarStateCache.delete(webhook.id);
          const slot = managedWebhookSlots.get(webhook.id);
          if (slot) slot.avatarFingerprint = null;
        }
        throw error;
      }
    },
    "avatar",
  );
}

async function persistWebhookAvatarAssignment(webhook: Webhook, avatar: string | null): Promise<void> {
  const slot = managedWebhookSlots.get(webhook.id);
  if (!slot) return;
  if (!webhook.guildId || !webhook.channelId || !webhook.token) throw new Error("Managed webhook lost its credentials");
  const avatarFingerprint = avatar ? fingerprintWebhookAvatar(avatar) : null;
  const stored = await serverRepository.upsertManagedWebhook({
    guildDiscId: webhook.guildId,
    channelDiscId: webhook.channelId,
    webhookDiscId: webhook.id,
    kind: slot.kind,
    rawToken: webhook.token,
    avatarFingerprint,
    discordAvatarHash: webhook.avatar,
  });
  if (!stored) {
    invalidateWebhookCache(webhook.channelId, webhook.id);
    throw new Error("Failed to persist managed webhook avatar assignment");
  }
  webhookAvatarStateCache.delete(webhook.id);
  slot.webhook = webhook;
  slot.avatarFingerprint = avatarFingerprint;
  slot.discordAvatarHash = webhook.avatar;
}

async function ensureWebhookAvatarState(
  webhook: Webhook,
  identity: ResolvedWebhookIdentity | undefined,
  deferOnRateLimit: boolean,
  assertOwned: () => void,
): Promise<void> {
  assertOwned();
  if (identity?.avatarDataUri) {
    const cachedAvatar = webhookAvatarStateCache.get(webhook.id);
    const slot = managedWebhookSlots.get(webhook.id);
    if (slot?.avatarFingerprint === fingerprintWebhookAvatar(identity.avatarDataUri)) {
      webhookAvatarStateCache.set(webhook.id, identity.avatarDataUri);
    } else if (cachedAvatar !== identity.avatarDataUri) {
      await editWebhookAvatar(
        webhook,
        { avatar: identity.avatarDataUri, reason: "TomoriBot persona identity update" },
        deferOnRateLimit,
        assertOwned,
      );
      webhookAvatarStateCache.set(webhook.id, identity.avatarDataUri);
    }
    return;
  }

  if (shouldResetWebhookAvatar(webhook, identity)) {
    await editWebhookAvatar(
      webhook,
      { avatar: null, reason: "TomoriBot persona identity reset" },
      deferOnRateLimit,
      assertOwned,
    );
    webhookAvatarStateCache.delete(webhook.id);
  }
}

// Data-URI avatars must be stored on the webhook itself by Discord requirement, so this pins the webhook identity
// around raw REST operations.
export async function runWithWebhookIdentity<T>(
  webhook: Webhook,
  identity: ResolvedWebhookIdentity | undefined,
  operation: () => Promise<T>,
): Promise<T> {
  const assertOwned = captureDiscordOwnership(webhook.guildId);
  const run = async (): Promise<T> => {
    await ensureWebhookAvatarState(webhook, identity, false, assertOwned);
    assertOwned();
    const result = await operation();
    recordManagedWebhookUse(webhook);
    return result;
  };

  if (!identity?.avatarDataUri && sanitizeAvatarUrl(identity?.avatarUrl)) return await run();
  return await withWebhookMutationLock(webhook.channelId ?? webhook.id, run);
}

export type WebhookIdentitySelection = {
  webhook: Webhook;
  webhookId: string;
  identity: ResolvedWebhookIdentity;
};

export type WebhookIdentityDelivery<T> = WebhookIdentitySelection & { result: T };

function fingerprintWebhookAvatar(avatar: string): string {
  return createHash("sha256")
    .update(Buffer.from(avatar.slice(avatar.indexOf(",") + 1), "base64"))
    .digest("hex");
}

function recordManagedWebhookUse(webhook: Webhook): void {
  const slot = managedWebhookSlots.get(webhook.id);
  if (slot) slot.lastUseOrder = ++managedWebhookUseSequence;
}

async function selectManagedWebhookIdentity(
  initialWebhook: Webhook,
  identity: ResolvedWebhookIdentity,
  assertOwned: () => void,
  preserveWebhook: boolean,
): Promise<WebhookIdentitySelection> {
  assertOwned();
  const initialSlot = managedWebhookSlots.get(initialWebhook.id);
  if (!initialSlot) throw new Error("Managed webhook slot is unavailable");
  const { channel } = initialSlot;
  const generic = (webhook: Webhook): WebhookIdentitySelection => {
    return {
      webhook,
      webhookId: webhook.id,
      identity: { username: identity.username, avatarUrl: GENERIC_WEBHOOK_AVATAR_URL },
    };
  };
  const avatar = identity.avatarDataUri;
  if (!avatar) {
    return {
      webhook: initialSlot.webhook,
      webhookId: initialWebhook.id,
      identity: {
        username: identity.username,
        avatarUrl: sanitizeAvatarUrl(identity.avatarUrl) ?? GENERIC_WEBHOOK_AVATAR_URL,
      },
    };
  }

  if (preserveWebhook) {
    await ensureWebhookAvatarState(initialSlot.webhook, identity, true, assertOwned);
    return { webhook: initialSlot.webhook, webhookId: initialWebhook.id, identity };
  }

  let rows: ManagedDiscordWebhookRow[];
  try {
    rows = await serverRepository.listManagedWebhooksByChannel(channel.id);
  } catch {
    return generic(initialSlot.webhook);
  }
  for (const row of rows) {
    assertOwned();
    if (!managedWebhookSlots.has(row.webhook_disc_id)) await restoreStoredManagedWebhook(channel, row, assertOwned);
  }
  const slots = [...managedWebhookSlots.values()]
    .filter(
      (slot) => slot.webhook.channelId === channel.id && slot.webhook.guildId === channel.guildId && slot.webhook.token,
    )
    .sort(
      (left, right) =>
        left.lastUseOrder - right.lastUseOrder ||
        rows.findIndex((row) => row.webhook_disc_id === left.webhook.id) -
          rows.findIndex((row) => row.webhook_disc_id === right.webhook.id),
    );
  const fingerprint = fingerprintWebhookAvatar(avatar);
  const exact = slots.find((slot) => slot.avatarFingerprint === fingerprint);
  if (exact) {
    webhookAvatarStateCache.set(exact.webhook.id, avatar);
    return { webhook: exact.webhook, webhookId: exact.webhook.id, identity };
  }
  const oldest = slots[0];
  if (!oldest) throw new Error("No usable managed webhook slot");
  let deferral: WebhookAvatarEditDeferredError | undefined;
  try {
    await ensureWebhookAvatarState(oldest.webhook, identity, true, assertOwned);
    return { webhook: oldest.webhook, webhookId: oldest.webhook.id, identity };
  } catch (error) {
    assertOwned();
    if (error instanceof WebhookAvatarEditDeferredError) {
      deferral = error;
    } else {
      if (isInvalidWebhookError(error)) {
        await serverRepository.deleteManagedWebhook(channel.id, oldest.webhook.id, oldest.kind);
        invalidateWebhookCache(channel.id, oldest.webhook.id);
        const remaining = slots.find((slot) => slot.webhook.id !== oldest.webhook.id);
        if (!remaining) throw error;
        return generic(remaining.webhook);
      }
      return generic(initialSlot.webhook);
    }
  }

  let created: Webhook | undefined;
  const unusedKind = MANAGED_WEBHOOK_KINDS.find(
    (kind) =>
      kind !== MANAGED_WEBHOOK_KIND_SHARED_CHANNEL &&
      !rows.some((row) => row.kind === kind) &&
      !slots.some((slot) => slot.kind === kind),
  );
  let creationOutcome = "pool_full";
  try {
    if (unusedKind && rows.length < MANAGED_WEBHOOK_KINDS.length) {
      creationOutcome = "count_unavailable";
      const liveWebhooks = await channel.fetchWebhooks();
      assertOwned();
      creationOutcome = "channel_full";
      if (liveWebhooks.size < DISCORD_WEBHOOK_LIMIT - RESERVED_WEBHOOK_SLOTS) {
        creationOutcome = "create_failed";
        created = await channel.createWebhook({
          name: `${WEBHOOK_NAME} Avatar Pool`,
          avatar,
          reason: "TomoriBot local avatar pool",
        });
        if (!created.token || created.channelId !== channel.id || created.guildId !== channel.guildId) {
          throw new Error("Created webhook has invalid credentials or channel");
        }
        assertOwned();
        const stored = await serverRepository.upsertManagedWebhook({
          guildDiscId: channel.guildId,
          channelDiscId: channel.id,
          webhookDiscId: created.id,
          kind: unusedKind,
          rawToken: created.token,
          avatarFingerprint: fingerprint,
          discordAvatarHash: created.avatar,
        });
        if (!stored) {
          creationOutcome = "persist_failed";
          throw new Error("Failed to persist new avatar pool webhook");
        }
        managedWebhookSlots.set(created.id, {
          webhook: created,
          channel,
          kind: unusedKind,
          avatarFingerprint: fingerprint,
          discordAvatarHash: created.avatar,
          lastUseOrder: 0,
        });
        persistedManagedWebhookIds.add(created.id);
        webhookAvatarStateCache.set(created.id, avatar);
        log.metric("webhook_avatar_patch_rate_limited", {
          channel_id: channel.id,
          webhook_id: deferral.webhookId,
          time_to_reset_ms: deferral.timeToResetMs,
          outcome: "pool_created",
        });
        return { webhook: created, webhookId: created.id, identity };
      }
    }
  } catch {
    assertOwned();
    if (created) {
      try {
        await created.delete("Unused avatar pool webhook could not be persisted");
      } catch (cleanupError) {
        log.warn("[Webhook Manager] Failed to remove unused avatar pool webhook", {
          channelId: channel.id,
          webhookId: created.id,
          code: (cleanupError as { code?: number | string })?.code,
        });
      }
    }
  }
  log.metric("webhook_avatar_patch_rate_limited", {
    channel_id: channel.id,
    webhook_id: deferral.webhookId,
    time_to_reset_ms: deferral.timeToResetMs,
    outcome: "generic_fallback",
    reason: creationOutcome,
  });
  return generic(initialSlot.webhook);
}

// Avatar recovery ends before the operation because an uncertain POST outcome must never trigger a second send.
export async function dispatchWebhookWithIdentity<T>(
  webhook: Webhook,
  identity: ResolvedWebhookIdentity | undefined,
  operation: (selection: WebhookIdentitySelection) => Promise<T>,
  { preserveWebhook = false } = {},
): Promise<WebhookIdentityDelivery<T>> {
  const assertOwned = captureDiscordOwnership(webhook.guildId);
  let operationStarted = false;
  if (!managedWebhookSlots.has(webhook.id)) {
    try {
      return await runWithWebhookIdentity(webhook, identity, async () => {
        const selection = { webhook, webhookId: webhook.id, identity: identity ?? {} };
        operationStarted = true;
        return { ...selection, result: await operation(selection) };
      });
    } catch (error) {
      if (isInvalidWebhookError(error) && webhook.channelId) invalidateWebhookCache(webhook.channelId, webhook.id);
      if (!operationStarted) throw new DiscordDeliveryError("pre_dispatch", error);
      throw error;
    }
  }
  const run = async () => {
    assertOwned();
    let selection: WebhookIdentitySelection;
    try {
      selection = await selectManagedWebhookIdentity(webhook, identity ?? {}, assertOwned, preserveWebhook);
    } catch (error) {
      throw new DiscordDeliveryError("pre_dispatch", error);
    }
    try {
      assertOwned();
      const result = await operation(selection);
      recordManagedWebhookUse(selection.webhook);
      return { ...selection, result };
    } catch (error) {
      if (isInvalidWebhookError(error)) invalidateWebhookCache(webhook.channelId ?? webhook.id, selection.webhookId);
      throw error;
    }
  };
  return identity?.avatarDataUri ? await withWebhookMutationLock(webhook.channelId ?? webhook.id, run) : await run();
}

export async function sendSelectedWebhookMessage(
  selection: WebhookIdentitySelection,
  payload: WebhookSendPayload,
): Promise<Message> {
  captureDiscordOwnership(selection.webhook.guildId)();
  return await selection.webhook.send(buildIdentityPayload(payload, selection.identity));
}

async function sendWebhookMessageWithIdentityDelivery(
  webhook: Webhook,
  payload: WebhookSendPayload,
  identity?: ResolvedWebhookIdentity,
): Promise<WebhookIdentityDelivery<Message>> {
  return await dispatchWebhookWithIdentity(webhook, identity, (selected) =>
    sendSelectedWebhookMessage(selected, payload),
  );
}

export function buildIdentityPayload(
  payload: WebhookSendPayload,
  identity?: ResolvedWebhookIdentity,
): WebhookSendPayload {
  const finalPayload = buildWebhookSendPayload(payload, identity);
  if (identity?.avatarDataUri && "avatarURL" in finalPayload) {
    delete finalPayload.avatarURL;
  }
  return finalPayload;
}

async function sendWebhookMessagesInternal(
  webhook: Webhook,
  payloads: WebhookSendPayload[],
  identity?: ResolvedWebhookIdentity,
): Promise<Message[]> {
  const assertOwned = captureDiscordOwnership(webhook.guildId);
  const messages: Message[] = [];
  for (const payload of payloads) {
    assertOwned();
    messages.push(await webhook.send(buildIdentityPayload(payload, identity)));
  }

  return messages;
}

export async function sendWebhookMessagesWithIdentity(
  webhook: Webhook,
  payloads: WebhookSendPayload[],
  identity?: ResolvedWebhookIdentity,
): Promise<Message[]> {
  const delivery = await dispatchWebhookWithIdentity(webhook, identity, (selected) =>
    sendWebhookMessagesInternal(selected.webhook, payloads, selected.identity),
  );
  return delivery.result;
}

export async function sendWebhookMessageWithIdentity(
  webhook: Webhook,
  payload: WebhookSendPayload,
  identity?: ResolvedWebhookIdentity,
): Promise<Message> {
  return (await sendWebhookMessageWithIdentityDelivery(webhook, payload, identity)).result;
}

export async function resolvePersonaWebhookIdentity(
  persona: TomoriState,
  guild: Guild | null,
): Promise<ResolvedWebhookIdentity> {
  const identity = await resolvePersonaAvatarIdentity(persona, guild ?? undefined);

  if (!persona.is_alter && !identity.avatarUrl && !identity.avatarDataUri) {
    const fallbackAvatarUrl = resolvePersonaAvatarURL(persona, guild);
    if (fallbackAvatarUrl) {
      identity.avatarUrl = fallbackAvatarUrl;
    }
  }

  return identity;
}

export async function sendUserTranscriptViaWebhook(
  channel: BaseGuildTextChannel | AnyThreadChannel | VoiceBasedChannel,
  displayName: string,
  avatarUrl: string,
  transcript: string,
  signal?: AbortSignal,
  canPublish?: () => Promise<boolean>,
): Promise<Message | null> {
  if (isDraining() || signal?.aborted) return null;
  const assertOwned = captureDiscordOwnership(channel.guildId);
  // Threads cannot own webhooks, so use the parent channel for creation/lookup
  const isThread = channel.isThread();
  const webhookTargetChannel = isThread ? (channel.parent as BaseGuildTextChannel | VoiceBasedChannel | null) : channel;

  if (!webhookTargetChannel || !(webhookTargetChannel.isTextBased() || webhookTargetChannel.isVoiceBased())) {
    log.warn(`[Webhook Manager] Channel ${channel.id} does not support webhooks for transcript posting`);
    return null;
  }

  const webhookResult = await getOrCreateWebhook(webhookTargetChannel);
  if (signal?.aborted) return null;
  assertOwned();
  if (!webhookResult.webhook) {
    log.warn(
      `[Webhook Manager] Could not get webhook for transcript posting in channel ${channel.id}: ${webhookResult.errorReason}`,
    );
    return null;
  }

  const identity: ResolvedWebhookIdentity = {
    username: displayName,
    avatarUrl,
  };

  let withheld = false;
  const beforePost = () => {
    signal?.throwIfAborted();
    return canPublish?.().then((allowed) => {
      withheld = !allowed;
      if (withheld) throw new Error("Voice transcript publication withheld");
      signal?.throwIfAborted();
    });
  };
  try {
    if (canPublish && !(await canPublish())) return null;
    const chunks: string[] = [];
    let quoted = "> ";
    for (const character of transcript) {
      const segment = character === "\n" ? "\n> " : character;
      if (quoted.length + segment.length > 2000) {
        chunks.push(quoted);
        quoted = "> ";
      }
      quoted += segment;
    }
    chunks.push(quoted);

    const { result: message } = await dispatchWebhookWithIdentity(webhookResult.webhook, identity, async (selected) => {
      let first: Message | null = null;
      for (const content of chunks) {
        if (signal?.aborted) break;
        const payload: WebhookSendPayload = {
          content,
          allowedMentions: { parse: [] },
          ...(isThread ? { threadId: channel.id } : {}),
        };
        const posted =
          signal || canPublish
            ? await sendSelectedWebhookMessageOnce(selected, payload, beforePost, signal)
            : await sendSelectedWebhookMessage(selected, payload);
        first ??= posted;
      }
      return first;
    });
    log.info(`[Webhook Manager] Sent voice transcript webhook as "${displayName}" in channel ${channel.id}`);
    return message;
  } catch (error) {
    if (!withheld && !signal?.aborted)
      log.warn(`[Webhook Manager] Failed to send transcript webhook in channel ${channel.id}`, error);
    return null;
  }
}

function resolvePersonaAvatarURL(persona: TomoriState, guild: Guild | null | undefined): string | undefined {
  const validateAvatarURL = (avatarReference: string): string | undefined => {
    const resolvedUrl = resolvePersonaAvatarPublicUrl(avatarReference);
    if (!resolvedUrl) {
      return undefined;
    }

    return sanitizeAvatarUrl(resolvedUrl);
  };

  if (persona.is_alter && persona.webhook_avatar_url) {
    const validatedURL = validateAvatarURL(persona.webhook_avatar_url);
    if (validatedURL) {
      return validatedURL;
    }
  }

  if (!persona.is_alter) {
    const memberAvatar = guild?.members.me?.displayAvatarURL({
      extension: "png",
      size: 256,
      forceStatic: true,
    });
    if (memberAvatar) {
      return memberAvatar;
    }

    if (persona.webhook_avatar_url) {
      const validatedURL = validateAvatarURL(persona.webhook_avatar_url);
      if (validatedURL) {
        return validatedURL;
      }
    }
  }

  // Fallback: undefined = use webhook's default avatar (bot's global avatar)
  return undefined;
}

export function invalidateWebhookCache(channelId: string, webhookId?: string): void {
  const primary = webhookCache.get(channelId);
  if (!webhookId || primary?.id === webhookId) webhookCache.delete(channelId);
  webhookFailureCache.delete(channelId);
  for (const [id, slot] of managedWebhookSlots) {
    if (slot.webhook.channelId === channelId && (!webhookId || id === webhookId)) {
      managedWebhookSlots.delete(id);
      webhookAvatarStateCache.delete(id);
      persistedManagedWebhookIds.delete(id);
    }
  }
  if (primary && (!webhookId || primary.id === webhookId)) {
    webhookAvatarStateCache.delete(primary.id);
    persistedManagedWebhookIds.delete(primary.id);
  }
  if (webhookId) {
    webhookAvatarStateCache.delete(webhookId);
    persistedManagedWebhookIds.delete(webhookId);
  }
}

export function clearWebhookCache(): void {
  webhookCache.clear();
  const slotSize = managedWebhookSlots.size;
  managedWebhookSlots.clear();
  managedWebhookUseSequence = 0;
  webhookAvatarStateCache.clear();
  persistedManagedWebhookIds.clear();
  webhookFailureCache.clear();

  log.info(`[Webhook Manager] Cleared entire webhook cache (${slotSize} entries)`);
}

export function getWebhookCacheStats(): {
  cacheSize: number;
} {
  return {
    cacheSize: new Set(
      [...webhookCache.values(), ...[...managedWebhookSlots.values()].map((slot) => slot.webhook)].map(
        (webhook) => webhook.id,
      ),
    ).size,
  };
}
