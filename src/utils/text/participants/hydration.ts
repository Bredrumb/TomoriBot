import type { MemoryRecallCollector } from "@/utils/text/context/memoryRecall";
import type { ContextMemoryEntry } from "@/types/misc/context";
import { GatewayIntentBits, type Client, type GuildMember, type User } from "discord.js";
import {
  PrivacyLevel,
  type AssembledServerConfig,
  type PersonalMemoryRow,
  type ReminderRow,
  type TomoriState,
  type UserRow,
} from "@/types/db/schema";
import type { RequestSnapshot } from "@/types/misc/context";
import { mapWithConcurrency } from "@/utils/async/bounded";
import { getCachedUserRow, getCachedBlacklistStatus, getCachedPrivacyLevel } from "@/utils/cache/userCache";
import { fetchParticipantMember, type ParticipantRequestScope } from "@/utils/text/participants/preparation";
import { personalMemoryRepository, serverScheduleRepository, userRepository } from "@/utils/db/repositories";
import type { MessageProxyIdentityContext, ProxyServicePresentation } from "@/utils/messageProxy/types";
import { isMessageProxyIdentityUserId } from "@/utils/messageProxy/identityUserId";
import { getProxyServicePresentation } from "@/utils/messageProxy/registry";
import { messageProxyRepository } from "@/utils/db/repositories/MessageProxyRepository";
import { resolvePreferredDiscordDisplayName } from "@/utils/discord/displayName";
import { getMemberRoleNames } from "@/utils/discord/memberRoles";
import { log } from "@/utils/misc/logger";
import { formatMemoryWithId } from "@/utils/memory/memoryId";
import { getUserPresenceDetails } from "@/utils/text/context/history";
import type { MentionConverter } from "@/utils/text/context/templates";
import type { MessageProxyConversationUser, PublicPersonaProfile } from "@/utils/text/context/types";
import { getReminderRepetition } from "@/utils/text/processors/reminderRepetition";
import {
  buildBridgeUserAliases,
  buildDiscordUserAliases,
  buildPersonaAliases,
  buildMessageProxyIdentityAliases,
  type DiscordAliasIdentity,
} from "@/utils/text/participants/aliases";
import {
  createPersonaKey,
  serializeParticipantKey,
  type ParticipantAlias,
  type ParticipantKey,
  type ParticipantSeed,
} from "@/utils/text/participants/identity";
import { formatTimeWithOffset, formatUTCOffset, getCurrentTimeWithOffset } from "@/utils/text/timezoneHelper";
import {
  applyParticipantProfileEnrichers,
  type ParticipantProfileEnricherRegistry,
} from "@/utils/text/participants/profileEnrichers";
import type { ContributionExecutionDiagnostic } from "@/utils/contributions/registry";
import {
  userNamingRepository,
  userPersonaNamingPairKey,
  type UserPersonaNamingPair,
} from "@/utils/db/repositories/UserNamingRepository";
import type { UserPersonaNamingPreference } from "@/types/personaNaming";
import { type EffectiveUserNaming, resolveEffectiveUserNaming } from "@/utils/text/userNaming";
import { createParticipantAlias } from "@/utils/text/participants/aliases";

export interface ActivePersonaScope {
  personaId?: number;
  lineageId?: number;
  isMainPersona: boolean;
  isUserImpersonation: boolean;
  impersonatedUserId?: string;
}

export type ParticipantProfileFieldKind =
  | "status"
  | "physical_appearance"
  | "naming"
  | "timezone"
  | "local_time"
  | "identity"
  | "presence"
  | "roles"
  | "personal_memories"
  | "human_reminders"
  | "persona_public_attributes"
  | "message_proxy_identity"
  | `extension:${string}`;

export type ParticipantFieldVisibilityReason =
  | "visible"
  | "privacy"
  | "blacklist"
  | "personalization_disabled"
  | "impersonation"
  | "missing_data"
  | "optional_failure";

export interface ParticipantProfileField {
  owner: ParticipantKey;
  kind: ParticipantProfileFieldKind;
  order: number;
  visibility: {
    visible: boolean;
    reason: ParticipantFieldVisibilityReason;
  };
  lines: readonly string[];
  memoryEntries?: ContextMemoryEntry[];
}

export interface HydratedParticipantProfile {
  key: ParticipantKey;
  reasons: ParticipantSeed["reasons"];
  displayName: string;
  aliases: readonly ParticipantAlias[];
  primaryAlias: string | null;
  mentionable: boolean;
  isBot: boolean;
  resolvableTargetId?: string;
  fields: readonly ParticipantProfileField[];
}

export interface ParticipantExposurePolicy {
  canUseSavedNickname: boolean;
  exposeSavedNicknameAlias: boolean;
  exposePresence: boolean;
  exposeRoles: boolean;
  exposePhysicalAppearance: boolean;
  exposeTimezone: boolean;
  exposeIdentity: boolean;
  exposePersonalMemories: boolean;
}

export interface MessageProxyNamespaceNote {
  serviceId: string;
  namespaceKey: string;
  sectionHeading: string;
  entry: string;
}

export interface ParticipantHydrationResult {
  profiles: readonly HydratedParticipantProfile[];
  personaTaskLines: readonly string[];
  messageProxyNamespaces: readonly MessageProxyNamespaceNote[];
  diagnostics: ParticipantHydrationDiagnostics;
}

interface ParticipantHydrationDiagnostics {
  durationMs: number;
  profileCount: number;
  externalCalls: {
    userRowLoads: number;
    registrations: number;
    blacklistReads: number;
    privacyReads: number;
    personalMemoryReads: number;
    reminderReads: number;
    memberReads: number;
    fallbackUserReads: number;
    presenceReads: number;
    messageProxyContextReads: number;
  };
  enricherContributions: readonly ContributionExecutionDiagnostic[];
}

export interface ParticipantHydrationDependencies {
  isMessageProxyIdentity(discordId: string): boolean;
  getMessageProxyPresentation(serviceId: string): ProxyServicePresentation | null;
  loadUserRow(discordId: string): Promise<UserRow | null>;
  registerUser(discordId: string, displayName: string, language: string): Promise<UserRow | null>;
  isBlacklisted(guildId: string, discordId: string): Promise<boolean>;
  getPrivacyLevel(discordId: string): Promise<PrivacyLevel>;
  loadPersonalMemories(userId: number, lineageId: number): Promise<PersonalMemoryRow[]>;
  loadReminders(
    discordId: string,
    guildId: string,
    personaId?: number,
    includeUnassignedForMainPersona?: boolean,
  ): Promise<ReminderRow[]>;
  loadMember(
    client: Client,
    guildId: string,
    discordId: string,
    requestScope?: ParticipantRequestScope,
  ): Promise<GuildMember | null>;
  loadFallbackUser(client: Client, discordId: string): Promise<User | null>;
  loadPresence(
    client: Client,
    discordId: string,
    guildId: string,
    preloadedMember?: GuildMember,
    requestScope?: ParticipantRequestScope,
  ): Promise<string>;
  loadMessageProxyIdentityContext(userDiscId: string): Promise<MessageProxyIdentityContext | null>;
  loadNamingPreferences(pairs: UserPersonaNamingPair[]): Promise<Map<string, UserPersonaNamingPreference>>;
}

export interface ParticipantHydrationParams {
  memoryRecall?: MemoryRecallCollector;
  client: Client;
  guildId: string;
  channelName: string;
  botName: string;
  participantSeeds: readonly ParticipantSeed[];
  activePersonaScope: ActivePersonaScope;
  tomoriState: TomoriState | null;
  tomoriConfig: AssembledServerConfig;
  isDMChannel: boolean;
  impersonatedIdentityName: string | null;
  matrixUsers?: ReadonlyMap<string, string>;
  syntheticUsers?: ReadonlyMap<string, { displayName: string; type: "persona" | "webhook" }>;
  messageProxyUsers?: ReadonlyMap<string, MessageProxyConversationUser>;
  publicPersonaProfiles?: readonly PublicPersonaProfile[];
  preloadedReferencedUserRows?: ReadonlyMap<string, UserRow>;
  referencedUserIds?: ReadonlySet<string>;
  toolPromptMacroResolver: { expand(text: string): Promise<string> };
  conversationCorpus: string | null;
  snapshot?: RequestSnapshot;
  convertMentions: MentionConverter;
  profileEnricherRegistry?: ParticipantProfileEnricherRegistry;
  requestScope?: ParticipantRequestScope;
}

// Limit each turn to four seeds because concurrent turns share a ten-connection Postgres pool.
const PARTICIPANT_HYDRATION_CONCURRENCY = 4;

const DEFAULT_HYDRATION_DEPENDENCIES: ParticipantHydrationDependencies = {
  isMessageProxyIdentity: isMessageProxyIdentityUserId,
  getMessageProxyPresentation: getProxyServicePresentation,
  loadUserRow: (discordId) => getCachedUserRow(discordId),
  registerUser: (discordId, displayName, language) => userRepository.register(discordId, displayName, language),
  isBlacklisted: (guildId, discordId) => getCachedBlacklistStatus(guildId, discordId),
  getPrivacyLevel: (discordId) => getCachedPrivacyLevel(discordId),
  loadPersonalMemories: (userId, lineageId) => personalMemoryRepository.loadForUserLineage(userId, lineageId, true),
  loadReminders: async (discordId, guildId, personaId, includeUnassignedForMainPersona) =>
    (await serverScheduleRepository.getPendingRemindersForUser(
      discordId,
      guildId,
      personaId,
      includeUnassignedForMainPersona,
    )) ?? [],
  loadMember: async (client, guildId, discordId, requestScope) => {
    const guild = client.guilds.cache.get(guildId);
    return guild ? await fetchParticipantMember(guild, discordId, requestScope) : null;
  },
  loadFallbackUser: (client, discordId) => client.users.fetch(discordId).catch(() => null),
  loadPresence: (client, discordId, guildId, preloadedMember, requestScope) =>
    getUserPresenceDetails(client, discordId, guildId, preloadedMember, requestScope),
  loadMessageProxyIdentityContext: (userDiscId) => messageProxyRepository.getIdentityContextByUserDiscId(userDiscId),
  loadNamingPreferences: (pairs) => userNamingRepository.loadPreferences(pairs),
};

export function createParticipantExposurePolicy(params: {
  privacyLevel: PrivacyLevel;
  blacklisted: boolean;
  personalizationEnabled: boolean;
  hasServerNickname: boolean;
  isUserImpersonation: boolean;
  isImpersonatedUser: boolean;
}): ParticipantExposurePolicy {
  const canUseSavedNickname = params.personalizationEnabled && !params.blacklisted;
  return {
    canUseSavedNickname,
    exposeSavedNicknameAlias:
      params.personalizationEnabled && !params.blacklisted && (!params.hasServerNickname || canUseSavedNickname),
    exposePresence: params.privacyLevel === PrivacyLevel.MINIMAL,
    exposeRoles: params.privacyLevel === PrivacyLevel.MINIMAL,
    exposePhysicalAppearance: !params.isUserImpersonation,
    exposeTimezone: !params.isUserImpersonation,
    exposeIdentity:
      params.personalizationEnabled && !params.blacklisted && params.privacyLevel === PrivacyLevel.MINIMAL,
    exposePersonalMemories:
      (!params.isUserImpersonation || params.isImpersonatedUser) &&
      params.personalizationEnabled &&
      !params.blacklisted &&
      params.privacyLevel === PrivacyLevel.MINIMAL,
  };
}

export function canMentionParticipant(seed: ParticipantSeed): boolean {
  if (seed.key.kind !== "discord_user") return false;
  return seed.capabilities?.has("mentionable") ?? true;
}

export function formatPendingReminderForContext(
  reminder: Pick<
    ReminderRow,
    | "reminder_id"
    | "reminder_purpose"
    | "reminder_time"
    | "repetition_interval_hours"
    | "repetition_interval_months"
    | "repetition_interval_minutes"
  >,
  timezoneOffset: number,
): string {
  const formattedTime = `${formatTimeWithOffset(new Date(reminder.reminder_time), timezoneOffset, {
    weekday: "short",
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })} (${formatUTCOffset(timezoneOffset)})`;
  const reminderIdPrefix = typeof reminder.reminder_id === "number" ? `ID:${reminder.reminder_id} ` : "";
  const repetition = getReminderRepetition(reminder);
  const repeatText = repetition
    ? `, repeats every ${repetition.interval} ${{ minutes: "minute(s)", hours: "hour(s)", months: "month(s)" }[repetition.unit]}`
    : "";

  return `${reminderIdPrefix}"${reminder.reminder_purpose}" (scheduled for ${formattedTime}${repeatText})`;
}

function scheduleListHeader(label: string, params: ParticipantHydrationParams): string {
  const blockedReason = !params.tomoriConfig.task_management_enabled
    ? "Scheduled Tasks is turned off in /config"
    : !params.tomoriState?.llm.has_tools
      ? "your current model cannot use tools"
      : null;
  return blockedReason
    ? `${label} (${blockedReason}, so you cannot change these in chat; members can use /scheduled-task edit or /scheduled-task remove):`
    : `${label}:`;
}

function field(
  owner: ParticipantKey,
  kind: ParticipantProfileFieldKind,
  order: number,
  lines: readonly string[],
  hiddenReason: ParticipantFieldVisibilityReason = "missing_data",
): ParticipantProfileField {
  return {
    owner,
    kind,
    order,
    visibility: lines.length > 0 ? { visible: true, reason: "visible" } : { visible: false, reason: hiddenReason },
    lines,
  };
}

function normalizeImageAppearanceTags(tags: string[] | null | undefined): string[] {
  return tags?.map((tag) => tag.trim()).filter((tag) => tag.length > 0) ?? [];
}

function findSyntheticDisplayName(
  seed: ParticipantSeed,
  syntheticUsers?: ReadonlyMap<string, { displayName: string; type: "persona" | "webhook" }>,
): string | null {
  if (seed.sourceDisplayName) return seed.sourceDisplayName;
  if (seed.key.kind === "persona") {
    return (
      syntheticUsers?.get(`persona:${seed.key.personaId}`)?.displayName ??
      syntheticUsers?.get(String(seed.key.personaId))?.displayName ??
      null
    );
  }
  if (seed.key.kind === "webhook") return syntheticUsers?.get(seed.key.webhookId)?.displayName ?? null;
  return null;
}

function hiddenReasonForPolicy(
  policy: ParticipantExposurePolicy,
  kind: ParticipantProfileFieldKind,
  params: { blacklisted: boolean; personalizationEnabled: boolean; isUserImpersonation: boolean },
): ParticipantFieldVisibilityReason {
  if ((kind === "physical_appearance" || kind === "timezone") && params.isUserImpersonation) return "impersonation";
  if (kind === "personal_memories") {
    if (params.isUserImpersonation && !policy.exposePersonalMemories) return "impersonation";
    if (params.blacklisted) return "blacklist";
    if (!params.personalizationEnabled) return "personalization_disabled";
    if (!policy.exposePersonalMemories) return "privacy";
    return "missing_data";
  }
  if (kind === "physical_appearance" && !policy.exposePhysicalAppearance) return "impersonation";
  if (kind === "timezone" && !policy.exposeTimezone) return "impersonation";
  return "missing_data";
}

interface HydratedDiscordUserBase {
  profile: Omit<HydratedParticipantProfile, "fields">;
  userRow: UserRow;
  member: GuildMember | null;
  liveDisplayName: string;
  policy: ParticipantExposurePolicy;
  blacklisted: boolean;
  personalizationEnabled: boolean;
  isTriggerer: boolean;
  messageProxy: MessageProxyParticipant | null;
  naming?: EffectiveUserNaming;
}

interface MessageProxyParticipant {
  context: MessageProxyIdentityContext | null;
  hostDiscIds: readonly string[];
  presentation: ProxyServicePresentation | null;
}

function messageProxyHostDiscIds(
  context: MessageProxyIdentityContext | null,
  proxyingHostDiscId?: string | null,
): string[] {
  const ordered = new Set<string>();
  if (proxyingHostDiscId?.trim()) ordered.add(proxyingHostDiscId.trim());
  for (const hostDiscId of context?.hostUserDiscIds ?? []) {
    const trimmed = hostDiscId.trim();
    if (trimmed) ordered.add(trimmed);
  }
  return [...ordered];
}

// A proxy identity is not an independent Discord account, so host privacy and blacklist state must govern it
// alongside its synthetic row.
async function applyMessageProxyHostAuthorization(
  hostDiscIds: readonly string[],
  current: { blacklisted: boolean; privacyLevel: PrivacyLevel },
  guildId: string,
  dependencies: ParticipantHydrationDependencies,
): Promise<{ blacklisted: boolean; privacyLevel: PrivacyLevel }> {
  let { blacklisted, privacyLevel } = current;
  for (const hostDiscId of hostDiscIds) {
    if (privacyLevel !== PrivacyLevel.FULL && (await dependencies.getPrivacyLevel(hostDiscId)) === PrivacyLevel.FULL) {
      privacyLevel = PrivacyLevel.FULL;
    }
    if (!blacklisted && (await dependencies.isBlacklisted(guildId, hostDiscId))) blacklisted = true;
  }
  return { blacklisted, privacyLevel };
}

async function hydrateDiscordUserBase(
  seed: ParticipantSeed,
  params: ParticipantHydrationParams,
  dependencies: ParticipantHydrationDependencies,
): Promise<HydratedDiscordUserBase | null> {
  if (seed.key.kind !== "discord_user") return null;
  const discordId = seed.key.discordId;
  // A synthetic proxy identity is not a Discord snowflake, so member, user, and
  // presence fetches would be guaranteed API errors.
  const isMessageProxyIdentity = dependencies.isMessageProxyIdentity(discordId);
  let userRow =
    params.preloadedReferencedUserRows?.get(discordId) ?? (await dependencies.loadUserRow(discordId).catch(() => null));
  const member = isMessageProxyIdentity
    ? null
    : await dependencies.loadMember(params.client, params.guildId, discordId).catch(() => null);
  if (!userRow && !params.referencedUserIds?.has(discordId) && member) {
    const guild = params.client.guilds.cache.get(params.guildId);
    const language = guild?.preferredLocale ?? "en-US";
    const registrationDisplayName = resolvePreferredDiscordDisplayName({
      memberDisplayName: member.displayName,
      user: member.user,
    });
    userRow = await dependencies.registerUser(discordId, registrationDisplayName, language).catch(() => null);
  }
  if (!userRow) {
    log.warn(`Skipping user ${discordId} - could not load user data`);
    return null;
  }

  const fallbackUser =
    member || isMessageProxyIdentity
      ? null
      : await dependencies.loadFallbackUser(params.client, discordId).catch(() => null);
  const personalizationEnabled = params.tomoriConfig.personal_memories_enabled ?? true;
  const isTriggerer = params.snapshot?.triggererUserRow?.user_disc_id === discordId;
  const ownAuthorization = {
    blacklisted: isTriggerer
      ? (params.snapshot?.isTriggererBlacklisted ?? false)
      : await dependencies.isBlacklisted(params.guildId, discordId).catch(() => true),
    privacyLevel: isTriggerer
      ? (params.snapshot?.triggererPrivacyLevel ?? PrivacyLevel.MINIMAL)
      : await dependencies.getPrivacyLevel(discordId).catch(() => PrivacyLevel.FULL),
  };
  const messageProxyContext = isMessageProxyIdentity
    ? await dependencies.loadMessageProxyIdentityContext(discordId).catch(() => null)
    : null;
  const messageProxy: MessageProxyParticipant | null = isMessageProxyIdentity
    ? {
        context: messageProxyContext,
        hostDiscIds: messageProxyHostDiscIds(
          messageProxyContext,
          params.messageProxyUsers?.get(discordId)?.senderDiscId,
        ),
        presentation: messageProxyContext
          ? dependencies.getMessageProxyPresentation(messageProxyContext.serviceId)
          : null,
      }
    : null;
  const { blacklisted, privacyLevel } = messageProxy
    ? await applyMessageProxyHostAuthorization(messageProxy.hostDiscIds, ownAuthorization, params.guildId, dependencies)
    : ownAuthorization;
  const serverNickname = member?.nickname ?? null;
  const globalName = member?.user.globalName ?? fallbackUser?.globalName ?? null;
  const username = member?.user.username ?? fallbackUser?.username ?? null;
  const isImpersonatedUser =
    params.activePersonaScope.isUserImpersonation && discordId === params.activePersonaScope.impersonatedUserId;
  const policy = createParticipantExposurePolicy({
    privacyLevel,
    blacklisted,
    personalizationEnabled,
    hasServerNickname: Boolean(serverNickname),
    isUserImpersonation: params.activePersonaScope.isUserImpersonation,
    isImpersonatedUser,
  });
  const customNickname = userRow.user_nickname?.trim() || null;
  const messageProxyDisplayName = messageProxy
    ? (customNickname ??
      params.messageProxyUsers?.get(discordId)?.displayName ??
      messageProxy.context?.displayName ??
      discordId)
    : null;
  let displayName =
    messageProxyDisplayName ??
    (policy.canUseSavedNickname && customNickname
      ? customNickname
      : serverNickname
        ? serverNickname
        : `<@${discordId}>`);
  if (isImpersonatedUser && params.impersonatedIdentityName) displayName = params.impersonatedIdentityName;

  const identity: DiscordAliasIdentity = {
    displayName: member?.displayName,
    nickname: serverNickname,
    globalName,
    username,
  };
  const aliases = [
    ...seed.aliases,
    ...(messageProxy
      ? buildMessageProxyIdentityAliases({
          owner: seed.key,
          displayName: messageProxyDisplayName,
          savedNickname: policy.exposeSavedNicknameAlias ? customNickname : null,
        })
      : buildDiscordUserAliases({
          owner: seed.key,
          userRow,
          identity,
          exposeSavedNickname: policy.exposeSavedNicknameAlias,
          impersonatedIdentityName: isImpersonatedUser ? params.impersonatedIdentityName : null,
        })),
  ];
  const primaryAlias =
    isImpersonatedUser && params.impersonatedIdentityName
      ? params.impersonatedIdentityName
      : (messageProxyDisplayName ?? serverNickname ?? globalName ?? username ?? discordId);
  return {
    profile: {
      key: seed.key,
      reasons: seed.reasons,
      displayName,
      aliases,
      primaryAlias,
      mentionable: canMentionParticipant(seed) && !messageProxy,
      isBot: false,
      resolvableTargetId: discordId,
    },
    userRow,
    member,
    liveDisplayName: member?.displayName ?? globalName ?? username ?? discordId,
    policy,
    blacklisted,
    personalizationEnabled,
    isTriggerer,
    messageProxy,
  };
}

function applyPersonaRelativeNaming(
  base: HydratedDiscordUserBase,
  params: ParticipantHydrationParams,
  preference: UserPersonaNamingPreference | undefined,
): HydratedDiscordUserBase {
  if (base.messageProxy) return base;
  if (params.activePersonaScope.isUserImpersonation && base.profile.key.kind === "discord_user") return base;
  const canUsePersonalizedNaming = base.personalizationEnabled && !base.blacklisted;
  const naming = resolveEffectiveUserNaming({
    global: {
      userNickname: canUsePersonalizedNaming ? base.userRow.user_nickname : null,
      prefixOverride: canUsePersonalizedNaming ? (base.userRow.prefix_override ?? null) : null,
      suffixOverride: canUsePersonalizedNaming ? (base.userRow.suffix_override ?? null) : null,
      addressingStyle: canUsePersonalizedNaming ? (base.userRow.addressing_style ?? null) : null,
    },
    liveDisplayName: base.liveDisplayName,
    persona: canUsePersonalizedNaming ? params.tomoriState?.naming_config : undefined,
    preference: canUsePersonalizedNaming ? preference : null,
  });
  const aliasPurposes = ["input_reference", "output_mention", "tool_target", "copied_identity"] as const;
  const effectiveNicknameAlias = createParticipantAlias({
    owner: base.profile.key,
    value: naming.nickname,
    source: "effective_nickname",
    purposes: aliasPurposes,
    exposure: "visible",
    priority: 8,
  });
  const formattedNameAlias = createParticipantAlias({
    owner: base.profile.key,
    value: naming.formattedName,
    source: "formatted_name",
    purposes: aliasPurposes,
    exposure: "visible",
    priority: 9,
  });

  return {
    ...base,
    naming,
    profile: {
      ...base.profile,
      displayName: naming.formattedName,
      aliases: [
        ...base.profile.aliases,
        ...(effectiveNicknameAlias ? [effectiveNicknameAlias] : []),
        ...(formattedNameAlias ? [formattedNameAlias] : []),
      ],
    },
  };
}

// Affixes are listed separately with tool field names, because otherwise the model only sees the joined name and
// cannot rewrite or remove an affix.
function enrichNamingField(base: HydratedDiscordUserBase, params: ParticipantHydrationParams): ParticipantProfileField {
  const naming = base.naming;
  const lines: string[] = [];
  if (naming && (naming.prefix || naming.suffix)) {
    const affixes: string[] = [];
    if (naming.prefix) affixes.push(`prefix "${naming.prefix}"`);
    if (naming.suffix) affixes.push(`suffix "${naming.suffix}"`);
    lines.push(`- ${params.botName} calls ${naming.nickname} "${naming.formattedName}" (${affixes.join(", ")})`);
  }
  return field(base.profile.key, "naming", 12, lines);
}

async function enrichPresenceField(
  base: HydratedDiscordUserBase,
  params: ParticipantHydrationParams,
  dependencies: ParticipantHydrationDependencies,
): Promise<ParticipantProfileField> {
  let lines: string[] = [];
  let failed = false;
  const hasPresenceIntent = params.client.options.intents?.has(GatewayIntentBits.GuildPresences);
  // Skip presence for proxy identities because they have no Discord account status, while independent host entries
  // still show theirs.
  if (base.policy.exposePresence && !base.messageProxy) {
    if (params.isDMChannel) {
      lines = ["- Status: Online (Direct Message)"];
    } else if (hasPresenceIntent) {
      try {
        const presence = await dependencies.loadPresence(
          params.client,
          base.userRow.user_disc_id,
          params.guildId,
          base.isTriggerer ? (params.snapshot?.preloadedMember ?? undefined) : undefined,
        );
        lines = [`- Status: ${presence}`];
      } catch {
        failed = true;
      }
    }
  }
  const hiddenReason = failed ? "optional_failure" : base.policy.exposePresence ? "missing_data" : "privacy";
  return field(base.profile.key, "presence", 30, lines, hiddenReason);
}

function enrichPhysicalAppearanceField(
  base: HydratedDiscordUserBase,
  params: ParticipantHydrationParams,
): ParticipantProfileField {
  const tags = base.policy.exposePhysicalAppearance
    ? normalizeImageAppearanceTags(base.userRow.physical_appearance_tags)
    : [];
  return field(
    base.profile.key,
    "physical_appearance",
    10,
    tags.length > 0 ? [`- ${base.profile.displayName}'s Physical Appearance: ${tags.join(", ")}`] : [],
    hiddenReasonForPolicy(base.policy, "physical_appearance", {
      blacklisted: base.blacklisted,
      personalizationEnabled: base.personalizationEnabled,
      isUserImpersonation: params.activePersonaScope.isUserImpersonation,
    }),
  );
}

function enrichTimezoneFields(
  base: HydratedDiscordUserBase,
  params: ParticipantHydrationParams,
): ParticipantProfileField[] {
  const offset = base.userRow.timezone_offset;
  const visible = base.policy.exposeTimezone && offset != null;
  const hiddenReason = hiddenReasonForPolicy(base.policy, "timezone", {
    blacklisted: base.blacklisted,
    personalizationEnabled: base.personalizationEnabled,
    isUserImpersonation: params.activePersonaScope.isUserImpersonation,
  });
  return [
    field(
      base.profile.key,
      "timezone",
      20,
      visible ? [`- ${base.profile.displayName}'s timezone: ${formatUTCOffset(offset)}`] : [],
      hiddenReason,
    ),
    field(
      base.profile.key,
      "local_time",
      21,
      visible ? [`${base.profile.displayName}'s local time: ${getCurrentTimeWithOffset(offset)}`] : [],
      hiddenReason,
    ),
  ];
}

function enrichIdentityField(base: HydratedDiscordUserBase): ParticipantProfileField {
  const lines: string[] = [];
  if (base.policy.exposeIdentity) {
    const genderIdentity = base.userRow.gender_identity?.trim();
    const pronouns = base.userRow.pronouns?.trim();
    if (genderIdentity) lines.push(`- ${base.profile.displayName}'s Gender Identity: ${genderIdentity}`);
    if (pronouns) lines.push(`- ${base.profile.displayName}'s Pronouns: ${pronouns}`);
  }
  return field(base.profile.key, "identity", 15, lines, base.policy.exposeIdentity ? "missing_data" : "privacy");
}

function enrichRolesField(base: HydratedDiscordUserBase, params: ParticipantHydrationParams): ParticipantProfileField {
  const roles = base.policy.exposeRoles && base.member ? getMemberRoleNames(base.member, params.guildId) : [];
  const lines = roles.length > 0 ? [`- Server Roles: ${roles.join(", ")}`] : [];
  return field(base.profile.key, "roles", 40, lines, base.policy.exposeRoles ? "missing_data" : "privacy");
}

async function enrichPersonalMemoriesField(
  base: HydratedDiscordUserBase,
  params: ParticipantHydrationParams,
  dependencies: ParticipantHydrationDependencies,
): Promise<ParticipantProfileField> {
  const memories = base.policy.exposePersonalMemories
    ? await hydratePersonalMemoryEntries(
        base.userRow,
        base.profile.displayName,
        params,
        params.activePersonaScope.lineageId ?? params.snapshot?.tomoriState?.persona_lineage_id ?? 0,
        dependencies.loadPersonalMemories,
      )
    : [];
  const lines = memories.length
    ? [`- Memories about ${base.profile.displayName}: ${memories.map((entry) => entry.formattedText).join("; ")}`]
    : [];
  return {
    ...field(
      base.profile.key,
      "personal_memories",
      50,
      lines,
      hiddenReasonForPolicy(base.policy, "personal_memories", {
        blacklisted: base.blacklisted,
        personalizationEnabled: base.personalizationEnabled,
        isUserImpersonation: params.activePersonaScope.isUserImpersonation,
      }),
    ),
    memoryEntries: memories.map(({ formattedText: _formattedText, ...entry }) => entry),
  };
}

async function enrichHumanRemindersField(
  base: HydratedDiscordUserBase,
  params: ParticipantHydrationParams,
  dependencies: ParticipantHydrationDependencies,
): Promise<ParticipantProfileField> {
  const reminders = await dependencies.loadReminders(
    base.userRow.user_disc_id,
    params.guildId,
    params.activePersonaScope.personaId,
    params.activePersonaScope.isMainPersona,
  );
  const lines =
    reminders.length > 0
      ? [
          scheduleListHeader("- Reminders", params),
          ...reminders.map(
            (reminder) => `  - ${formatPendingReminderForContext(reminder, params.tomoriConfig.timezone_offset ?? 0)}`,
          ),
        ]
      : [];
  return field(base.profile.key, "human_reminders", 60, lines);
}

async function resolveDiscordAccountLabel(
  accountDiscId: string,
  params: ParticipantHydrationParams,
  dependencies: ParticipantHydrationDependencies,
): Promise<string> {
  const member = await dependencies.loadMember(params.client, params.guildId, accountDiscId).catch(() => null);
  const fallbackUser = member
    ? null
    : await dependencies.loadFallbackUser(params.client, accountDiscId).catch(() => null);
  const userRow = await dependencies.loadUserRow(accountDiscId).catch(() => null);
  const displayName =
    member?.displayName?.trim() ||
    userRow?.user_nickname?.trim() ||
    fallbackUser?.globalName?.trim() ||
    fallbackUser?.username?.trim() ||
    `<@${accountDiscId}>`;
  const username = member?.user.username?.trim() ?? fallbackUser?.username?.trim() ?? null;
  return username && displayName.toLowerCase() !== username.toLowerCase()
    ? `${displayName}, @${username}`
    : displayName;
}

function enrichMessageProxyIdentityField(base: HydratedDiscordUserBase): ParticipantProfileField {
  const context = base.messageProxy?.context;
  if (!context) return field(base.profile.key, "message_proxy_identity", 5, []);
  const presentation = base.messageProxy?.presentation ?? null;
  return field(
    base.profile.key,
    "message_proxy_identity",
    5,
    presentation ? [presentation.identityMembershipLine(context)] : [],
  );
}

// Host IDs stay unresolved until namespace deduplication, so each host is labeled only once.
interface MessageProxyNamespaceNoteSeed {
  context: MessageProxyIdentityContext;
  presentation: ProxyServicePresentation;
  accountDiscIds: readonly string[];
}

function messageProxyNamespaceNoteSeed(base: HydratedDiscordUserBase): MessageProxyNamespaceNoteSeed | null {
  const messageProxy = base.messageProxy;
  const context = messageProxy?.context;
  if (!messageProxy || !context) return null;
  const presentation = messageProxy.presentation;
  if (!presentation) return null;
  return {
    context,
    presentation,
    accountDiscIds: messageProxy.hostDiscIds,
  };
}

async function hydrateDiscordUser(
  base: HydratedDiscordUserBase,
  params: ParticipantHydrationParams,
  dependencies: ParticipantHydrationDependencies,
): Promise<{ profile: HydratedParticipantProfile; namespaceNoteSeed: MessageProxyNamespaceNoteSeed | null } | null> {
  const fields: ParticipantProfileField[] = [
    ...(base.messageProxy ? [enrichMessageProxyIdentityField(base)] : []),
    enrichPhysicalAppearanceField(base, params),
    enrichNamingField(base, params),
    enrichIdentityField(base),
    ...enrichTimezoneFields(base, params),
    await enrichPresenceField(base, params, dependencies),
    enrichRolesField(base, params),
    await enrichPersonalMemoriesField(base, params, dependencies),
    await enrichHumanRemindersField(base, params, dependencies),
  ];
  return { profile: { ...base.profile, fields }, namespaceNoteSeed: messageProxyNamespaceNoteSeed(base) };
}

export type PersonalMemoryContext = Pick<
  ParticipantHydrationParams,
  | "client"
  | "guildId"
  | "channelName"
  | "botName"
  | "tomoriConfig"
  | "conversationCorpus"
  | "convertMentions"
  | "memoryRecall"
>;

export async function hydratePersonalMemoryEntries(
  userRow: UserRow,
  displayName: string,
  params: PersonalMemoryContext,
  personaLineageId: number,
  loadPersonalMemories = DEFAULT_HYDRATION_DEPENDENCIES.loadPersonalMemories,
): Promise<Array<ContextMemoryEntry & { formattedText: string }>> {
  if (!userRow.user_id) return [];
  const memories = await loadPersonalMemories(userRow.user_id, personaLineageId);
  const filteredMemories = memories.filter((memory) => memoryMatchesContext(memory, params));
  if (filteredMemories.length === 0) return [];
  const processedMemories = await Promise.all(
    filteredMemories.map(async (memory, index) => {
      const processed = await params.convertMentions(
        memory.content,
        params.client,
        params.guildId,
        displayName,
        params.botName,
        params.tomoriConfig.personal_memories_enabled,
        undefined,
        "template",
      );
      const formattedText = formatMemoryWithId(memory.personal_memory_id ?? index + 1, processed, memory.tags ?? []);
      if (
        params.memoryRecall &&
        !(await params.memoryRecall.include({
          kind: "personal",
          id: memory.personal_memory_id as number,
          decayDays: memory.decay_days,
          line: `- Memories about ${displayName}: ${formattedText}`,
        }))
      )
        return null;
      return {
        id: `personal:${memory.personal_memory_id ?? index + 1}`,
        text: processed,
        formattedText,
        createdAt: memory.created_at?.getTime(),
      };
    }),
  );
  return processedMemories.filter((memory) => memory !== null);
}

function memoryMatchesContext(memory: PersonalMemoryRow, params: PersonalMemoryContext): boolean {
  const normalizedTags = (memory.tags ?? []).map((tag) => tag.replace(/^["']+|["']+$/g, ""));
  const channelTags = normalizedTags.filter((tag) => tag.startsWith("#"));
  const contentTags = normalizedTags.filter((tag) => !tag.startsWith("#"));
  if (params.tomoriConfig.channel_memory_enabled && channelTags.length > 0) {
    const channelAllowed = channelTags.some((tag) => tag.slice(1).toLowerCase() === params.channelName.toLowerCase());
    if (!channelAllowed) return false;
  }
  if (params.conversationCorpus != null && contentTags.length > 0) {
    return contentTags.some((tag) => params.conversationCorpus?.includes(tag.toLowerCase()));
  }
  return true;
}

function hydrateBot(seed: ParticipantSeed, params: ParticipantHydrationParams): HydratedParticipantProfile {
  const appearanceTags = params.activePersonaScope.isUserImpersonation
    ? []
    : normalizeImageAppearanceTags(params.tomoriState?.physical_appearance_tags);
  return {
    key: seed.key,
    reasons: seed.reasons,
    displayName: params.botName,
    aliases: [],
    primaryAlias: null,
    mentionable: false,
    isBot: true,
    fields: [
      field(
        seed.key,
        "physical_appearance",
        10,
        appearanceTags.length > 0 ? [`- ${params.botName}'s Physical Appearance: ${appearanceTags.join(", ")}`] : [],
      ),
      field(seed.key, "status", 30, ["- Status: Online - Currently active and responding to messages"]),
    ],
  };
}

function hydrateSyntheticBase(
  seed: ParticipantSeed,
  params: ParticipantHydrationParams,
): HydratedParticipantProfile | null {
  if (seed.key.kind === "matrix_user") {
    const displayName = params.matrixUsers?.get(seed.key.matrixId) ?? seed.sourceDisplayName;
    if (!displayName) return null;
    return {
      key: seed.key,
      reasons: seed.reasons,
      displayName,
      aliases: seed.aliases.length > 0 ? seed.aliases : buildBridgeUserAliases({ owner: seed.key, displayName }),
      primaryAlias: displayName,
      mentionable: false,
      isBot: false,
      resolvableTargetId: seed.key.matrixId,
      fields: [field(seed.key, "status", 30, ["- Status: Online or status unknown"])],
    };
  }
  if (seed.key.kind !== "persona" && seed.key.kind !== "webhook") return null;
  if (seed.key.kind === "persona" && !seed.reasons.has("historical_persona")) return null;
  const displayName = findSyntheticDisplayName(seed, params.syntheticUsers);
  if (!displayName) return null;
  return {
    key: seed.key,
    reasons: seed.reasons,
    displayName,
    aliases: seed.aliases,
    primaryAlias: null,
    mentionable: false,
    isBot: false,
    fields: [],
  };
}

async function applyPublicPersonaProfiles(
  profiles: HydratedParticipantProfile[],
  params: ParticipantHydrationParams,
): Promise<void> {
  for (const publicPersona of params.publicPersonaProfiles ?? []) {
    const key = createPersonaKey(publicPersona.personaId);
    const convertedAttributes: string[] = [];
    for (const attribute of publicPersona.attributes) {
      const trimmed = attribute.trim();
      if (!trimmed) continue;
      convertedAttributes.push(
        await params.convertMentions(
          await params.toolPromptMacroResolver.expand(trimmed),
          params.client,
          params.guildId,
          "User",
          publicPersona.personaName,
          params.tomoriConfig.personal_memories_enabled,
          params.snapshot,
        ),
      );
    }
    const appearanceTags = params.activePersonaScope.isUserImpersonation
      ? []
      : normalizeImageAppearanceTags(publicPersona.imageAppearanceTags);
    if (convertedAttributes.length === 0 && appearanceTags.length === 0) continue;

    const target = profiles.find((profile) => serializeParticipantKey(profile.key) === serializeParticipantKey(key));
    const attributeLines =
      convertedAttributes.length > 0
        ? [
            `- Known Information about ${publicPersona.personaName}:`,
            ...convertedAttributes.map((attribute) => `  - ${attribute}`),
          ]
        : [];
    const appearanceLines =
      appearanceTags.length > 0
        ? [`- ${target?.displayName ?? publicPersona.personaName}'s Physical Appearance: ${appearanceTags.join(", ")}`]
        : [];
    if (target) {
      const fields = target.fields.filter(
        (candidate) => candidate.kind !== "physical_appearance" && candidate.kind !== "persona_public_attributes",
      );
      target.fields = [
        ...fields,
        field(target.key, "physical_appearance", 10, appearanceLines),
        field(target.key, "persona_public_attributes", 70, attributeLines),
      ];
      continue;
    }

    profiles.push({
      key,
      reasons: new Set(["persona_trigger_reference"]),
      displayName: publicPersona.personaName,
      aliases: buildPersonaAliases({ owner: key, nickname: publicPersona.personaName }).aliases,
      primaryAlias: publicPersona.personaName,
      mentionable: false,
      isBot: false,
      resolvableTargetId: `persona:${publicPersona.personaId}`,
      fields: [
        field(key, "physical_appearance", 10, appearanceLines),
        field(key, "status", 30, ["- Status: Online or status unknown"]),
        field(key, "persona_public_attributes", 70, attributeLines),
      ],
    });
  }
}

async function hydratePersonaTaskLines(
  params: ParticipantHydrationParams,
  dependencies: ParticipantHydrationDependencies,
): Promise<string[]> {
  const botUserId = params.client.user?.id;
  if (
    params.activePersonaScope.isUserImpersonation ||
    !botUserId ||
    typeof params.activePersonaScope.personaId !== "number"
  ) {
    return [];
  }
  const tasks = await dependencies.loadReminders(botUserId, params.guildId, params.activePersonaScope.personaId);
  const personaTasks = tasks.filter((reminder) => reminder.self_reminder === true);
  if (personaTasks.length === 0) return [];
  const timezoneOffset = params.tomoriConfig.timezone_offset ?? 0;
  return [
    scheduleListHeader("Pending Tasks Assigned to You", params),
    ...personaTasks.map((task) => {
      const destination = task.channel_disc_id ? ` (destination: <#${task.channel_disc_id}>)` : "";
      return `- ${formatPendingReminderForContext(task, timezoneOffset)}${destination}`;
    }),
  ];
}

export async function hydrateParticipantProfiles(
  params: ParticipantHydrationParams,
  dependencyOverrides: Partial<ParticipantHydrationDependencies> = {},
): Promise<ParticipantHydrationResult> {
  const startedAt = performance.now();
  const baseDependencies = { ...DEFAULT_HYDRATION_DEPENDENCIES, ...dependencyOverrides };
  const externalCalls: ParticipantHydrationDiagnostics["externalCalls"] = {
    userRowLoads: 0,
    registrations: 0,
    blacklistReads: 0,
    privacyReads: 0,
    personalMemoryReads: 0,
    reminderReads: 0,
    memberReads: 0,
    fallbackUserReads: 0,
    presenceReads: 0,
    messageProxyContextReads: 0,
  };
  const dependencies: ParticipantHydrationDependencies = {
    isMessageProxyIdentity: baseDependencies.isMessageProxyIdentity,
    getMessageProxyPresentation: baseDependencies.getMessageProxyPresentation,
    loadUserRow: async (discordId) => {
      externalCalls.userRowLoads += 1;
      return baseDependencies.loadUserRow(discordId);
    },
    registerUser: async (discordId, displayName, language) => {
      externalCalls.registrations += 1;
      return baseDependencies.registerUser(discordId, displayName, language);
    },
    isBlacklisted: async (guildId, discordId) => {
      externalCalls.blacklistReads += 1;
      return baseDependencies.isBlacklisted(guildId, discordId);
    },
    getPrivacyLevel: async (discordId) => {
      externalCalls.privacyReads += 1;
      return baseDependencies.getPrivacyLevel(discordId);
    },
    loadPersonalMemories: async (userId, lineageId) => {
      externalCalls.personalMemoryReads += 1;
      return baseDependencies.loadPersonalMemories(userId, lineageId);
    },
    loadReminders: async (discordId, guildId, personaId, includeUnassignedForMainPersona) => {
      externalCalls.reminderReads += 1;
      return baseDependencies.loadReminders(discordId, guildId, personaId, includeUnassignedForMainPersona);
    },
    loadMember: async (client, guildId, discordId) => {
      externalCalls.memberReads += 1;
      return baseDependencies.loadMember(client, guildId, discordId, params.requestScope);
    },
    loadFallbackUser: async (client, discordId) => {
      externalCalls.fallbackUserReads += 1;
      return baseDependencies.loadFallbackUser(client, discordId);
    },
    loadPresence: async (client, discordId, guildId, preloadedMember) => {
      externalCalls.presenceReads += 1;
      return baseDependencies.loadPresence(client, discordId, guildId, preloadedMember, params.requestScope);
    },
    loadMessageProxyIdentityContext: async (userDiscId) => {
      externalCalls.messageProxyContextReads += 1;
      return baseDependencies.loadMessageProxyIdentityContext(userDiscId);
    },
    loadNamingPreferences: (pairs) => baseDependencies.loadNamingPreferences(pairs),
  };
  const bases = await mapWithConcurrency(params.participantSeeds, PARTICIPANT_HYDRATION_CONCURRENCY, (seed) =>
    hydrateDiscordUserBase(seed, params, dependencies),
  );
  const discordBases = new Map<string, HydratedDiscordUserBase>();
  for (const [index, base] of bases.entries()) {
    if (base) discordBases.set(serializeParticipantKey(params.participantSeeds[index].key), base);
  }
  const personaLineageId = params.activePersonaScope.lineageId ?? params.snapshot?.tomoriState?.persona_lineage_id ?? 0;
  const namingPreferences = await dependencies.loadNamingPreferences(
    [...discordBases.values()].flatMap((base) =>
      base.userRow.user_id ? [{ userId: base.userRow.user_id, personaLineageId }] : [],
    ),
  );
  const hydratedSeeds = await mapWithConcurrency(
    params.participantSeeds,
    PARTICIPANT_HYDRATION_CONCURRENCY,
    async (seed) => {
      if (seed.key.kind === "bot" || (seed.key.kind === "persona" && seed.reasons.has("active_identity"))) {
        return { profile: hydrateBot(seed, params), namespaceNoteSeed: null };
      }
      if (seed.key.kind === "discord_user") {
        const base = discordBases.get(serializeParticipantKey(seed.key));
        if (!base) return null;
        const preference = base.userRow.user_id
          ? namingPreferences.get(userPersonaNamingPairKey(base.userRow.user_id, personaLineageId))
          : undefined;
        return hydrateDiscordUser(applyPersonaRelativeNaming(base, params, preference), params, dependencies);
      }
      const profile = hydrateSyntheticBase(seed, params);
      return profile ? { profile, namespaceNoteSeed: null } : null;
    },
  );
  const profiles: HydratedParticipantProfile[] = [];
  const messageProxyNamespaces = new Map<string, MessageProxyNamespaceNote>();
  let botAdded = false;
  for (const [index, hydrated] of hydratedSeeds.entries()) {
    if (!hydrated) continue;
    const seed = params.participantSeeds[index];
    if (seed.key.kind === "bot" || (seed.key.kind === "persona" && seed.reasons.has("active_identity"))) {
      if (botAdded) continue;
      botAdded = true;
    }
    profiles.push(hydrated.profile);
    const noteSeed = hydrated.namespaceNoteSeed;
    const namespaceMapKey = noteSeed ? `${noteSeed.context.serviceId}\u0000${noteSeed.context.namespaceKey}` : null;
    if (noteSeed && namespaceMapKey && !messageProxyNamespaces.has(namespaceMapKey)) {
      const accountLabels = await Promise.all(
        noteSeed.accountDiscIds.map((accountDiscId) => resolveDiscordAccountLabel(accountDiscId, params, dependencies)),
      );
      const namespace = noteSeed.presentation.namespacePresentation(noteSeed.context, accountLabels);
      messageProxyNamespaces.set(namespaceMapKey, {
        serviceId: noteSeed.context.serviceId,
        namespaceKey: noteSeed.context.namespaceKey,
        sectionHeading: namespace.sectionHeading,
        entry: namespace.entry,
      });
    }
  }
  await applyPublicPersonaProfiles(profiles, params);
  const enriched = await applyParticipantProfileEnrichers({
    profiles,
    activePersonaScope: params.activePersonaScope,
    registry: params.profileEnricherRegistry,
  });
  return {
    profiles: enriched.profiles,
    personaTaskLines: await hydratePersonaTaskLines(params, dependencies),
    messageProxyNamespaces: [...messageProxyNamespaces.values()],
    diagnostics: {
      durationMs: performance.now() - startedAt,
      profileCount: enriched.profiles.length,
      externalCalls,
      enricherContributions: enriched.diagnostics,
    },
  };
}
