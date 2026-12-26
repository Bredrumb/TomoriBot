import type { GuildMember } from "discord.js";
import type { TomoriState } from "@/types/db/schema";
import { getCachedPersonalSpotlightStatus } from "@/utils/cache/personalSpotlightCache";
import { getCachedWhitelistStatus } from "@/utils/cache/channelWhitelistCache";
import { getCachedActiveBlocksForUser } from "@/utils/cache/personaUserBlockCache";
import { getCachedAllPersonas } from "@/utils/cache/tomoriStateCache";
import { canPersonaSpeak, filterPersonasForTrigger } from "@/utils/persona/personaAccess";

export async function loadAvailablePersonas(params: {
  guildId: string | null;
  userDiscId: string;
  serverId: number;
  userId: number | undefined;
  channelId: string;
  parentChannelId: string | undefined;
  member: GuildMember | null;
}): Promise<TomoriState[]> {
  const serverDiscId = params.guildId ?? params.userDiscId;
  const [personas, whitelistStatus, personalSpotlightStatus, activeBlocks] = await Promise.all([
    getCachedAllPersonas(serverDiscId),
    getCachedWhitelistStatus(
      serverDiscId,
      params.channelId,
      params.member?.roles.cache.map((role) => role.id),
      params.parentChannelId,
    ),
    params.userId
      ? getCachedPersonalSpotlightStatus(params.serverId, params.userId, params.parentChannelId ?? params.channelId)
      : null,
    params.guildId ? getCachedActiveBlocksForUser(params.serverId, params.userDiscId) : [],
  ]);
  if (!whitelistStatus.isTriggerAllowed) return [];
  const blocked = new Set(activeBlocks.map((block) => block.persona_id));
  return filterPersonasForTrigger(personas, whitelistStatus, personalSpotlightStatus).filter(
    (persona) => persona.persona_id !== undefined && !blocked.has(persona.persona_id) && canPersonaSpeak(persona),
  );
}
