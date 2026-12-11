import { RESTJSONErrorCodes, Status, type Client, type Guild, type GuildMember } from "discord.js";
import type { ContextReferenceCandidate } from "@/utils/db/repositories/UserRepository";
import { userRepository } from "@/utils/db/repositories";
import type { MessageProxyIdentityReference } from "@/utils/messageProxy/types";
import { messageProxyRepository } from "@/utils/db/repositories/MessageProxyRepository";
import { log } from "@/utils/misc/logger";

interface UserReferenceCandidateQuery {
  serverDiscId: string;
  candidateDiscordIds: readonly string[];
  normalizedHistoryText: string;
}

export interface UserReferenceCandidateSource {
  loadCandidates(query: UserReferenceCandidateQuery): Promise<readonly ContextReferenceCandidate[]>;
}

interface MessageProxyIdentityReferenceQuery {
  hostUserDiscIds: readonly string[];
  normalizedHistoryText: string;
}

export interface MessageProxyIdentityReferenceSource {
  loadIdentities(query: MessageProxyIdentityReferenceQuery): Promise<readonly MessageProxyIdentityReference[]>;
}

export interface ReferenceMemberIdentity {
  discordId: string;
  bot: boolean;
  displayName: string;
  nickname: string | null;
  globalName: string | null;
  username: string;
}

export interface ParticipantMemberDirectory {
  cachedMemberIds(): readonly string[];
  isKnownMember(discordId: string): boolean;
  isKnownNonMember(discordId: string): boolean;
  resolveMembers(discordIds: readonly string[]): Promise<ReadonlyMap<string, ReferenceMemberIdentity | null>>;
}

// Batches stop at 100 because Discord returns at most 100 members for one gateway request by user IDs.
const GATEWAY_MEMBER_BATCH_SIZE = 100;
// Bounds the wait before the REST fallback, since discord.js would otherwise wait 120 seconds for a reply.
const GATEWAY_MEMBER_TIMEOUT_MS = 5_000;

function createGuildUserMemo<Value>(ttlMs: number, maxEntries: number) {
  const entries = new Map<string, { value: Value; expiresAt: number }>();
  const keyOf = (guildId: string, discordId: string) => `${guildId}:${discordId}`;
  return {
    remember(guildId: string, discordId: string, value: Value): void {
      const now = Date.now();
      for (const [key, entry] of entries) {
        if (entry.expiresAt > now && entries.size < maxEntries) break;
        entries.delete(key);
      }
      const key = keyOf(guildId, discordId);
      entries.delete(key);
      entries.set(key, { value, expiresAt: now + ttlMs });
    },
    recall(guildId: string, discordId: string): Value | undefined {
      const entry = entries.get(keyOf(guildId, discordId));
      return entry && entry.expiresAt > Date.now() ? entry.value : undefined;
    },
    forget(guildId: string, discordId: string): void {
      entries.delete(keyOf(guildId, discordId));
    },
    forgetGuild(guildId: string): void {
      const prefix = keyOf(guildId, "");
      for (const key of entries.keys()) {
        if (key.startsWith(prefix)) entries.delete(key);
      }
    },
    size: () => entries.size,
  };
}

const MEMBER_MISS_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_MEMBER_MISSES = 50_000;
const memberMisses = createGuildUserMemo<true>(MEMBER_MISS_TTL_MS, MAX_MEMBER_MISSES);

const MEMBER_IDENTITY_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_MEMBER_IDENTITIES = 20_000;
const memberIdentities = createGuildUserMemo<ReferenceMemberIdentity>(MEMBER_IDENTITY_TTL_MS, MAX_MEMBER_IDENTITIES);

export function forgetParticipantMemberMiss(guildId: string, discordId: string): void {
  memberMisses.forget(guildId, discordId);
}

export function getParticipantMemberMissCacheSize(): number {
  return memberMisses.size();
}

export function forgetParticipantMemberIdentity(guildId: string, discordId: string): void {
  memberIdentities.forget(guildId, discordId);
}

export function forgetParticipantMemberGuild(guildId: string): void {
  memberMisses.forgetGuild(guildId);
  memberIdentities.forgetGuild(guildId);
}

export function getParticipantMemberIdentityCacheSize(): number {
  return memberIdentities.size();
}

function isUnknownMemberError(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === RESTJSONErrorCodes.UnknownMember;
}

function toReferenceMemberIdentity(member: GuildMember): ReferenceMemberIdentity {
  return {
    discordId: member.id,
    bot: member.user.bot,
    displayName: member.displayName,
    nickname: member.nickname,
    globalName: member.user.globalName,
    username: member.user.username,
  };
}

async function fetchMemberOverRest(guild: Guild, guildId: string, discordId: string): Promise<GuildMember | null> {
  return guild.members.fetch(discordId).catch((error: unknown) => {
    if (isUnknownMemberError(error)) memberMisses.remember(guildId, discordId, true);
    return null;
  });
}

async function fetchMembersOverRest(guild: Guild, guildId: string, discordIds: string[]): Promise<GuildMember[]> {
  const members = await Promise.all(discordIds.map((discordId) => fetchMemberOverRest(guild, guildId, discordId)));
  return members.filter((member) => member !== null);
}

// Lookups go through the gateway because per-user REST calls share one per-guild route bucket, which serialized
// production sweep refills at about 360 ms per member.
async function fetchMemberChunk(guild: Guild, guildId: string, discordIds: string[]): Promise<GuildMember[]> {
  // @discordjs/ws holds a request sent while the shard resumes until a ready event that a resume never emits.
  if (guild.shard.status !== Status.Ready) return fetchMembersOverRest(guild, guildId, discordIds);
  try {
    const members = await guild.members.fetch({ user: discordIds, time: GATEWAY_MEMBER_TIMEOUT_MS });
    // Absence means non-member because Discord lists requested non-members in not_found, which discord.js drops.
    for (const discordId of discordIds) {
      if (!members.has(discordId)) memberMisses.remember(guildId, discordId, true);
    }
    return [...members.values()];
  } catch (error) {
    log.warn(
      `Gateway member lookup failed for guild ${guildId}; using REST`,
      error,
      { metadata: { guildId, userCount: discordIds.length } },
      { retain: true },
    );
    return fetchMembersOverRest(guild, guildId, discordIds);
  }
}

export const repositoryUserReferenceCandidateSource: UserReferenceCandidateSource = {
  loadCandidates: (query) =>
    userRepository.loadContextReferenceCandidates({
      serverDiscId: query.serverDiscId,
      candidateDiscordIds: [...query.candidateDiscordIds],
      normalizedHistoryText: query.normalizedHistoryText,
    }),
};

export const repositoryMessageProxyIdentityReferenceSource: MessageProxyIdentityReferenceSource = {
  loadIdentities: (query) =>
    messageProxyRepository.loadContextReferenceIdentities({
      hostUserDiscIds: [...query.hostUserDiscIds],
      normalizedHistoryText: query.normalizedHistoryText,
    }),
};

export function createDiscordParticipantMemberDirectory(
  client: Client,
  guildId: string,
): ParticipantMemberDirectory | null {
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return null;

  const completeCachedMember = (discordId: string): GuildMember | undefined => {
    const member = guild.members.cache.get(discordId);
    return member && !member.partial ? member : undefined;
  };
  const rememberIdentity = (member: GuildMember): ReferenceMemberIdentity => {
    const identity = toReferenceMemberIdentity(member);
    memberIdentities.remember(guildId, member.id, identity);
    memberMisses.forget(guildId, member.id);
    return identity;
  };

  return {
    cachedMemberIds: () => [...guild.members.cache.keys()],
    isKnownMember: (discordId) =>
      completeCachedMember(discordId) !== undefined || memberIdentities.recall(guildId, discordId) !== undefined,
    isKnownNonMember: (discordId) =>
      !guild.members.cache.has(discordId) && memberMisses.recall(guildId, discordId) === true,
    resolveMembers: async (discordIds) => {
      // Snapshot before awaiting because the hourly member sweep can evict cached members mid-lookup.
      const known = new Map<string, ReferenceMemberIdentity>();
      const unknownIds: string[] = [];
      for (const discordId of discordIds) {
        const member = completeCachedMember(discordId);
        const identity = member ? rememberIdentity(member) : memberIdentities.recall(guildId, discordId);
        if (identity) known.set(discordId, identity);
        else unknownIds.push(discordId);
      }
      // Batches go one at a time because Discord answers one member request per shard about every 500 ms, so an
      // eleventh concurrent batch would wait past its timeout.
      for (let start = 0; start < unknownIds.length; start += GATEWAY_MEMBER_BATCH_SIZE) {
        const chunk = unknownIds.slice(start, start + GATEWAY_MEMBER_BATCH_SIZE);
        for (const member of await fetchMemberChunk(guild, guildId, chunk))
          known.set(member.id, rememberIdentity(member));
      }
      return new Map(discordIds.map((discordId) => [discordId, known.get(discordId) ?? null]));
    },
  };
}
