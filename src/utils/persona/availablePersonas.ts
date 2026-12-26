import type { GuildMember } from "discord.js";
import type { TomoriState } from "@/types/db/schema";
import { getCachedPersonalSpotlightStatus } from "@/utils/cache/personalSpotlightCache";
import { getCachedWhitelistStatus } from "@/utils/cache/channelWhitelistCache";
import { getCachedAllPersonas } from "@/utils/cache/tomoriStateCache";
import { canPersonaSpeak, filterPersonasForTrigger } from "@/utils/persona/personaAccess";

export async function loadAvailablePersonas(params: {
  serverDiscId: string;
  serverId: number;
  userId: number | undefined;
  channelId: string;
  parentChannelId: string | undefined;
  member: GuildMember | null;
}): Promise<TomoriState[]> {
  const [personas, whitelistStatus, personalSpotlightStatus] = await Promise.all([
    getCachedAllPersonas(params.serverDiscId),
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
    ? filterPersonasForTrigger(personas, whitelistStatus, personalSpotlightStatus).filter(canPersonaSpeak)
    : [];
}
