import type { GuildMember } from "discord.js";
import { getCachedPersonalSpotlightStatus } from "@/utils/cache/personalSpotlightCache";
import { getCachedWhitelistStatus } from "@/utils/cache/channelWhitelistCache";
import { filterPersonasForTrigger } from "@/utils/persona/personaAccess";

export async function loadAvailablePersonas<T extends { persona_id?: number }>(params: {
  personas: Promise<T[]>;
  serverDiscId: string;
  serverId: number;
  userId: number | undefined;
  channelId: string;
  parentChannelId: string | undefined;
  member: GuildMember | null;
}): Promise<T[]> {
  const [personas, whitelistStatus, personalSpotlightStatus] = await Promise.all([
    params.personas,
    getCachedWhitelistStatus(
      params.serverDiscId,
      params.channelId,
      params.member?.roles.cache.map((role) => role.id),
      params.parentChannelId,
    ),
    params.userId
      ? getCachedPersonalSpotlightStatus(params.serverId, params.userId, params.parentChannelId ?? params.channelId)
      : null,
  ]);
  return whitelistStatus.isTriggerAllowed
    ? filterPersonasForTrigger(personas, whitelistStatus, personalSpotlightStatus)
    : [];
}
