import { RESTJSONErrorCodes, type Client } from "discord.js";
import type { ContextReferenceCandidate } from "@/utils/db/repositories/UserRepository";
import { userRepository } from "@/utils/db/repositories";
import type { MessageProxyIdentityReference } from "@/utils/messageProxy/types";
import { messageProxyRepository } from "@/utils/db/repositories/MessageProxyRepository";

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
  resolveMember(discordId: string): Promise<ReferenceMemberIdentity | null>;
}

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
    resolveMember: async (discordId) => {
      const member =
        guild.members.cache.get(discordId) ??
        (await guild.members.fetch(discordId).catch((error: unknown) => {
          if (isUnknownMemberError(error)) rememberMemberMiss(guildId, discordId);
          return null;
        }));
      if (!member) return null;
      return {
        discordId: member.id,
        bot: member.user.bot,
        displayName: member.displayName,
        nickname: member.nickname,
        globalName: member.user.globalName,
        username: member.user.username,
      };
    },
  };
}
