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
  isKnownNonMember(discordId: string): boolean;
  resolveMembers(discordIds: readonly string[]): Promise<ReadonlyMap<string, ReferenceMemberIdentity | null>>;
}

// Batches stop at 100 because Discord returns at most 100 members for one gateway request by user IDs.
const GATEWAY_MEMBER_BATCH_SIZE = 100;
// Bounds the wait before the REST fallback, since discord.js would otherwise wait 120 seconds for a reply.
const GATEWAY_MEMBER_TIMEOUT_MS = 5_000;

// One hour matches the member sweep interval, and guildMemberAdd clears an entry sooner when the user rejoins.
const MEMBER_MISS_TTL_MS = 60 * 60 * 1000;
// Production saw about 6,400 member misses an hour before this memo, so the cap only binds far above steady state.
const MAX_MEMBER_MISSES = 50_000;
// Every entry gets the same TTL and is re-inserted on refresh, so insertion order is expiry order.
const memberMissExpiresAt = new Map<string, number>();

function memberMissKey(guildId: string, discordId: string): string {
  return `${guildId}:${discordId}`;
}

function rememberMemberMiss(guildId: string, discordId: string): void {
  const now = Date.now();
  for (const [key, expiresAt] of memberMissExpiresAt) {
    if (expiresAt > now && memberMissExpiresAt.size < MAX_MEMBER_MISSES) break;
    memberMissExpiresAt.delete(key);
  }
  const key = memberMissKey(guildId, discordId);
  memberMissExpiresAt.delete(key);
  memberMissExpiresAt.set(key, now + MEMBER_MISS_TTL_MS);
}

function isRememberedMemberMiss(guildId: string, discordId: string): boolean {
  const expiresAt = memberMissExpiresAt.get(memberMissKey(guildId, discordId));
  return expiresAt !== undefined && expiresAt > Date.now();
}

export function forgetParticipantMemberMiss(guildId: string, discordId: string): void {
  memberMissExpiresAt.delete(memberMissKey(guildId, discordId));
}

export function getParticipantMemberMissCacheSize(): number {
  return memberMissExpiresAt.size;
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
    if (isUnknownMemberError(error)) rememberMemberMiss(guildId, discordId);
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
      if (!members.has(discordId)) rememberMemberMiss(guildId, discordId);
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

  return {
    cachedMemberIds: () => [...guild.members.cache.keys()],
    isKnownNonMember: (discordId) => !guild.members.cache.has(discordId) && isRememberedMemberMiss(guildId, discordId),
    resolveMembers: async (discordIds) => {
      // Snapshot before awaiting because the hourly member sweep can evict cached members mid-lookup.
      const cached = new Map<string, GuildMember>();
      const uncachedIds: string[] = [];
      for (const discordId of discordIds) {
        const member = guild.members.cache.get(discordId);
        if (member) cached.set(discordId, member);
        else uncachedIds.push(discordId);
      }
      const fetched = new Map<string, GuildMember>();
      // Batches go one at a time because Discord answers one member request per shard about every 500 ms, so an
      // eleventh concurrent batch would wait past its timeout.
      for (let start = 0; start < uncachedIds.length; start += GATEWAY_MEMBER_BATCH_SIZE) {
        const chunk = uncachedIds.slice(start, start + GATEWAY_MEMBER_BATCH_SIZE);
        for (const member of await fetchMemberChunk(guild, guildId, chunk)) fetched.set(member.id, member);
      }
      return new Map(
        discordIds.map((discordId) => {
          const member = cached.get(discordId) ?? fetched.get(discordId);
          return [discordId, member ? toReferenceMemberIdentity(member) : null];
        }),
      );
    },
  };
}
