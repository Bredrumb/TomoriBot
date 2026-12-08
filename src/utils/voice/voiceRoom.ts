import { ChannelType, PermissionFlagsBits, type GuildMember, type VoiceBasedChannel } from "discord.js";

const roomAccess = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect];

export function hasVoiceRoomAccess(room: VoiceBasedChannel, member: GuildMember): boolean {
  return room.permissionsFor(member).has(roomAccess);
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
    caller &&
    (!hasVoiceRoomAccess(room, caller) ||
      !room.permissionsFor(caller).has(PermissionFlagsBits.Speak) ||
      caller.voice.serverMute)
      ? ("caller_permissions" as const)
      : null,
    !botPermissions?.has([...roomAccess, PermissionFlagsBits.Speak]) || bot?.voice.serverMute
      ? ("bot_voice_permissions" as const)
      : null,
    // Discord silently strips embeds without Embed Links, which would leave the listening notice blank.
    !botPermissions?.has([PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])
      ? ("bot_chat_permissions" as const)
      : null,
    diagnostics && !botPermissions?.has(PermissionFlagsBits.AttachFiles)
      ? ("bot_diagnostics_permissions" as const)
      : null,
    transcripts && !botPermissions?.has(PermissionFlagsBits.ManageWebhooks)
      ? ("bot_caption_permissions" as const)
      : null,
    room.full && bot?.voice.channelId !== room.id && !botPermissions?.has(PermissionFlagsBits.MoveMembers)
      ? ("room_full" as const)
      : null,
  ];
  return missing.filter((issue) => issue !== null);
}
