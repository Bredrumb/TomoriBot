import type { BaseGuildTextChannel, Client, Guild, Message, TextChannel, Webhook } from "discord.js";
import type { TomoriState } from "@/types/db/schema";
import { extractBridgeUserId, stripBridgePrefix } from "@/utils/bridges";
import { normalizeRenderModifierName, resolveRenderModifierSourcePersona } from "@/utils/discord/renderModifierParser";
import { serverRepository } from "@/utils/db/repositories/ServerRepository";
import { getCachedManagedWebhookForChannel } from "@/utils/discord/webhook/webhookCore";

let managedMessageTrust = new WeakMap<Message, boolean>();

// Threads inherit their parent's managed webhook, and name or avatar never proves provenance, so checks must verify
// the parent webhook ID.
export async function verifyMessageWebhook(message: Message): Promise<boolean> {
  if (!message.webhookId || !message.guildId) return false;
  const cached = managedMessageTrust.get(message);
  if (cached !== undefined) return cached;
  const channelId = message.channel.isThread() ? message.channel.parentId : message.channelId;
  if (!channelId) return false;
  const relay = getCachedWebhookRelay(message.webhookId);
  if (relay && relay.guildId === message.guildId && relay.channelId === channelId) {
    managedMessageTrust.set(message, true);
    return true;
  }
  try {
    const webhook = getCachedManagedWebhookForChannel(channelId, message.webhookId);
    if (webhook && webhook.guildId === message.guildId && webhook.channelId === channelId) {
      managedMessageTrust.set(message, true);
      return true;
    }
    const row = await serverRepository.loadManagedWebhookByChannelAndWebhookId(channelId, message.webhookId);
    const trusted = Boolean(
      row &&
        row.guild_disc_id === message.guildId &&
        row.channel_disc_id === channelId &&
        row.webhook_disc_id === message.webhookId,
    );
    managedMessageTrust.set(message, trusted);
    return trusted;
  } catch {
    return false;
  }
}

// Synchronous trigger planning relies on admission having already verified webhook trust in managedMessageTrust,
// because it cannot await lookups.
export function isManagedWebhookMessage(message: Message): boolean {
  return Boolean(message.webhookId && managedMessageTrust.get(message));
}

const USER_IMPERSONATION_WEBHOOK_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

// A user_action post (a command embed sent as its invoker) credits the member in history, but a reply to it must not
// trigger any turn.
export type CachedWebhookRelayKind = "user_impersonation" | "user_action";

type CachedWebhookRelay = {
  kind: CachedWebhookRelayKind;
  userId: string;
  guildId: string;
  channelId: string;
  cachedAt: number;
};

const webhookRelayCache = new Map<string, CachedWebhookRelay>();

// Temporary impersonation webhooks are deleted and never persisted, so this cache tracks provenance with guild and
// channel binding to block foreign reuse.
export function cacheUserImpersonationWebhook(
  webhookId: string,
  userId: string,
  guildId: string,
  channelId: string,
  kind: CachedWebhookRelayKind,
): void {
  if (!webhookId || !userId) {
    return;
  }

  webhookRelayCache.set(webhookId, {
    kind,
    userId,
    guildId,
    channelId,
    cachedAt: Date.now(),
  });
}

export function clearWebhookIdentityCache(): void {
  webhookRelayCache.clear();
  managedMessageTrust = new WeakMap();
}

export function getWebhookIdentityCacheSize(): number {
  return webhookRelayCache.size;
}

function getCachedWebhookRelay(webhookId: string | null | undefined): CachedWebhookRelay | null {
  if (!webhookId) {
    return null;
  }

  const cached = webhookRelayCache.get(webhookId);
  if (!cached) {
    return null;
  }

  if (Date.now() - cached.cachedAt > USER_IMPERSONATION_WEBHOOK_CACHE_TTL_MS) {
    webhookRelayCache.delete(webhookId);
    return null;
  }

  return cached;
}

export function isUserImpersonationWebhook(message: Message | null): boolean {
  return (
    !!message &&
    isManagedWebhookMessage(message) &&
    getCachedWebhookRelay(message.webhookId)?.kind === "user_impersonation"
  );
}

export function getCachedImpersonatedUserIdForWebhook(webhookId: string | null | undefined): string | null {
  return getCachedWebhookRelay(webhookId)?.userId ?? null;
}

function resolvePersonaByWebhookName(
  rawWebhookName: string | null | undefined,
  personaByNickname: Map<string, TomoriState>,
): TomoriState | null {
  if (!rawWebhookName || extractBridgeUserId(rawWebhookName)) {
    return null;
  }

  const webhookName = stripBridgePrefix(rawWebhookName);
  const renderModifierSource = resolveRenderModifierSourcePersona(webhookName, personaByNickname);
  return renderModifierSource?.persona ?? personaByNickname.get(normalizeRenderModifierName(webhookName)) ?? null;
}

export function resolvePersonaForMessage(
  message: Message,
  allPersonas: readonly TomoriState[],
  clientUserId?: string | null,
): TomoriState | null {
  if (!message.webhookId) {
    return clientUserId && message.author.id === clientUserId
      ? (allPersonas.find((persona) => !persona.is_alter) ?? null)
      : null;
  }
  if (!isManagedWebhookMessage(message)) return null;

  const personaByNickname = new Map<string, TomoriState>();
  for (const persona of allPersonas) {
    const nicknameKey = persona.persona_nickname ? normalizeRenderModifierName(persona.persona_nickname) : "";
    if (!nicknameKey || personaByNickname.has(nicknameKey)) continue;
    personaByNickname.set(nicknameKey, persona);
  }

  return resolvePersonaByWebhookName(message.author.username, personaByNickname);
}

export async function resolveImpersonatedIdentity(
  client: Client,
  guild: Guild | null | undefined,
  userId: string,
  fallbackName?: string | null,
): Promise<{ displayName: string; avatarUrl?: string }> {
  const guildMember = guild
    ? (guild.members.cache.get(userId) ?? (await guild.members.fetch(userId).catch(() => null)))
    : null;
  const discordUser = guildMember?.user || (await client.users.fetch(userId).catch(() => null));

  const displayName =
    guildMember?.displayName ||
    discordUser?.displayName ||
    discordUser?.globalName ||
    discordUser?.username ||
    fallbackName ||
    "User";
  const avatarUrl =
    guildMember?.displayAvatarURL({
      size: 1024,
      extension: "png",
      forceStatic: true,
    }) ||
    discordUser?.displayAvatarURL({
      size: 1024,
      extension: "png",
      forceStatic: true,
    }) ||
    undefined;

  return {
    displayName,
    avatarUrl,
  };
}

// Single-use member webhook registered here so history, reply targeting, and block checks credit that member; callers
// must delete it after use.
export async function createUserImpersonationWebhook(
  client: Client,
  webhookTargetChannel: TextChannel | BaseGuildTextChannel,
  userId: string,
  reason: string,
  kind: CachedWebhookRelayKind,
): Promise<{ webhook: Webhook; displayName: string; avatarUrl?: string }> {
  const identity = await resolveImpersonatedIdentity(client, webhookTargetChannel.guild, userId, undefined);
  // A whitespace-only display name is truthy, so it would reach Discord as the webhook name.
  const displayName = identity.displayName.trim() || "User";
  const webhook = await webhookTargetChannel.createWebhook({
    name: displayName,
    avatar: identity.avatarUrl || undefined,
    reason,
  });

  cacheUserImpersonationWebhook(webhook.id, userId, webhookTargetChannel.guildId, webhookTargetChannel.id, kind);
  return { webhook, displayName, avatarUrl: identity.avatarUrl };
}

export function resolveReferencedWebhookTarget(
  referenceMessage: Message,
  personaByNickname: Map<string, TomoriState>,
): { replyPersona: TomoriState | null; impersonatedUserId: string | null } {
  if (!isManagedWebhookMessage(referenceMessage)) {
    return { replyPersona: null, impersonatedUserId: null };
  }

  const cachedRelay = getCachedWebhookRelay(referenceMessage.webhookId);
  if (cachedRelay?.kind === "user_action") {
    return { replyPersona: null, impersonatedUserId: null };
  }

  const matchedPersona = resolvePersonaByWebhookName(referenceMessage.author.username, personaByNickname);
  if (matchedPersona) {
    return { replyPersona: matchedPersona, impersonatedUserId: null };
  }

  return {
    replyPersona: null,
    impersonatedUserId: cachedRelay?.kind === "user_impersonation" ? cachedRelay.userId : null,
  };
}
