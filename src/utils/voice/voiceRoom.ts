import { ChannelType, PermissionFlagsBits, type GuildMember, type VoiceBasedChannel } from "discord.js";
import type { TomoriState } from "@/types/db/schema";
import { getCachedAllPersonas, getRecordedDbError } from "@/utils/cache/tomoriStateCache";
import { canPersonaSpeak } from "@/utils/persona/personaAccess";
import { evaluateChatAccess } from "@/utils/chat/admissionGuards";

export interface VoicePersonaIdentity {
  readonly personaId: number;
  readonly personaLineageId: number;
}

export function isVoicePersona(identity: VoicePersonaIdentity, persona: TomoriState): boolean {
  return (
    persona.persona_id === identity.personaId &&
    persona.persona_lineage_id === identity.personaLineageId &&
    canPersonaSpeak(persona)
  );
}

export async function getCachedVoicePersona(guildId: string, identity: VoicePersonaIdentity) {
  const personas = await getCachedAllPersonas(guildId);
  if (getRecordedDbError(guildId)) return null;
  return personas.find((persona) => isVoicePersona(identity, persona));
}

export function evaluateVoiceTriggerAccess(
  room: VoiceBasedChannel,
  caller: GuildMember,
  userId: number | null,
  messageId: string,
  personas: TomoriState[],
) {
  return evaluateChatAccess({
    isDMChannel: false,
    isManuallyTriggered: true,
    isSelfMessage: false,
    isAutochatOverride: false,
    guildDiscId: room.guild.id,
    fallbackUserDiscId: caller.id,
    message: { id: messageId, channelId: room.id },
    memberRoleDiscIds: Array.from(caller.roles.cache.keys()),
    effectiveChannelId: room.id,
    serverId: personas[0].server_id,
    userId,
    allPersonas: personas,
  });
}

const voicePermissions = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect, PermissionFlagsBits.Speak];

export function voiceRoomParticipantIds(room: VoiceBasedChannel, peerBotId?: string): string[] {
  const ids: string[] = [];
  for (const [id, state] of room.guild.voiceStates.cache) {
    if (
      state.channelId === room.id &&
      id !== room.client.user?.id &&
      (id === peerBotId || room.guild.members.cache.get(id)?.user.bot !== true)
    )
      ids.push(id);
  }
  return ids;
}

export function isSoloVoiceCaller(room: VoiceBasedChannel, member: GuildMember): boolean {
  const people = voiceRoomParticipantIds(room);
  return people.length === 1 && people[0] === member.id && member.voice.channelId === room.id && !member.voice.deaf;
}

export function getVoiceRoomIssues(
  room: VoiceBasedChannel,
  caller: GuildMember | null,
  transcripts: boolean,
  diagnostics = false,
) {
  if (room.type !== ChannelType.GuildVoice) return ["unsupported_room"] as const;

  const bot = room.guild.members.me;
  const botPermissions = bot && room.permissionsFor(bot);
  const missing = [
    caller && (!room.permissionsFor(caller).has(voicePermissions) || caller.voice.serverMute)
      ? ("caller_permissions" as const)
      : null,
    !botPermissions?.has(voicePermissions) || bot?.voice.serverMute ? ("bot_voice_permissions" as const) : null,
    !botPermissions?.has(PermissionFlagsBits.SendMessages) ? ("bot_text_permissions" as const) : null,
    diagnostics && !botPermissions?.has(PermissionFlagsBits.AttachFiles)
      ? ("bot_diagnostics_permissions" as const)
      : null,
    transcripts && !botPermissions?.has(PermissionFlagsBits.ManageWebhooks)
      ? ("bot_caption_permissions" as const)
      : null,
    bot?.voice.channelId !== room.id && !botPermissions?.has(PermissionFlagsBits.MoveMembers) && room.full
      ? ("room_full" as const)
      : null,
  ];
  return missing.filter((issue) => issue !== null);
}
