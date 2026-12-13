import { ChannelType } from "discord.js";
import { getCachedMainPersona } from "@/utils/cache/tomoriStateCache";
import { getCachedBlacklistStatus, getCachedUserRow } from "@/utils/cache/userCache";
import { evaluateChatAccess } from "@/utils/chat/admissionGuards";
import { isAutochatOverrideChannel } from "@/utils/chat/triggerProcessor";
import { resolveBotSendBlock } from "@/utils/discord/botSendBlock";
import { log } from "@/utils/misc/logger";
import { isPersonaAllowedForTrigger } from "@/utils/persona/personaAccess";
import type { VoiceRelayRequest } from "@/utils/voice/voiceRelay";
import type { VoiceReminderRequest } from "@/utils/voice/voiceReminders";
import { getVoiceRoomIssues } from "@/utils/voice/voiceRoom";
import {
  isVoiceCallParticipant,
  isVoiceRoomReady,
  type VoiceSession,
  type VoiceTextSource,
} from "@/utils/voice/voiceSession";

type VoiceAdmission = { userId: string; signal: AbortSignal } & (
  | { kind: "mic" }
  | { kind: "relay"; request: VoiceRelayRequest }
  | { kind: "typed"; textSource?: VoiceTextSource }
  | { kind: "nudge"; reason: "silence" | "membership" }
  | { kind: "reminder"; request: VoiceReminderRequest }
);

export async function prepareVoiceAdmission(session: VoiceSession, turn: VoiceAdmission, sequence: number) {
  const textSource = turn.kind === "typed" ? turn.textSource : undefined;
  const relay = turn.kind === "relay" ? turn.request : undefined;
  const reminder = turn.kind === "reminder" ? turn.request.reminder : undefined;
  const signal = turn.signal;
  const room = session.room;
  const tag = `guild=${session.guildId} turn=${sequence} user=${turn.userId}`;
  const guild = session.client.guilds.cache.get(session.guildId);
  if (!guild) return;
  if (
    (!relay && typeof room.members.get(turn.userId) !== "number") ||
    (await getCachedBlacklistStatus(session.guildId, turn.userId))
  )
    return;

  if (signal.aborted) return;
  const cachedSpeaker = guild.members.cache.get(turn.userId);
  const speaker =
    cachedSpeaker && !cachedSpeaker.partial ? cachedSpeaker : await guild.members.fetch(turn.userId).catch(() => null);
  if (!speaker || (speaker.user.bot && (turn.kind !== "mic" || speaker.id !== room.peerBotId))) return;
  const voiceChannel = relay ? guild.channels.cache.get(room.channelId) : speaker.voice.channel;
  if (voiceChannel?.type !== ChannelType.GuildVoice) return;
  const isInCurrentRoom = () =>
    !signal.aborted &&
    session.room === room &&
    isVoiceRoomReady(session) &&
    (relay
      ? relay.canPlay()
      : typeof room.members.get(turn.userId) === "number" && voiceChannel.id === speaker.voice.channel?.id) &&
    voiceChannel.id === session.channelId &&
    (!reminder || !speaker.voice.deaf) &&
    (!(textSource || (turn.kind === "nudge" && turn.reason === "membership")) ||
      isVoiceCallParticipant(session, turn.userId));
  if (!isInCurrentRoom()) return;

  const mainPersona = await getCachedMainPersona(session.guildId);
  const personaId = mainPersona?.persona_id;
  if (!mainPersona || !personaId) {
    log.warn(`Voice turn dropped, no main persona | ${tag}`);
    return;
  }

  if (
    !mainPersona.config.voice_message_enabled ||
    mainPersona.config.thought_log_channel_disc_id === voiceChannel.id ||
    (reminder && personaId !== reminder.persona_id) ||
    (textSource && personaId !== textSource.personaId)
  ) {
    return;
  }
  const user = await getCachedUserRow(turn.userId);
  const userId = user?.user_id ?? null;
  const locale = user?.language_pref ?? guild.preferredLocale ?? "en-US";
  let transcripts =
    !relay && room.transcriptsEnabledAtStart && (mainPersona.config.voice_transcript_chat_mode ?? false);
  const isCurrentSpeaker = () =>
    isInCurrentRoom() &&
    getVoiceRoomIssues(voiceChannel, reminder ? null : speaker, false).length === 0 &&
    !resolveBotSendBlock(voiceChannel, guild.members.me);
  const isAutochatOverride = isAutochatOverrideChannel(mainPersona.config, voiceChannel.id);
  const canTrigger = async (): Promise<boolean> => {
    if (!isCurrentSpeaker()) return false;
    const latest = await getCachedMainPersona(session.guildId);
    if (
      latest?.persona_id !== personaId ||
      (relay && !relay.allowsPersona(latest)) ||
      !latest.config.voice_message_enabled ||
      latest.config.thought_log_channel_disc_id === voiceChannel.id
    ) {
      return false;
    }
    const roles = speaker.roles.cache;
    const access = await evaluateChatAccess({
      isDMChannel: false,
      isManuallyTriggered: true,
      isSelfMessage: false,
      isAutochatOverride: isAutochatOverrideChannel(latest.config, voiceChannel.id),
      guildDiscId: session.guildId,
      fallbackUserDiscId: turn.userId,
      message: { id: tag, channelId: voiceChannel.id },
      memberRoleDiscIds: Array.from(roles.keys()),
      effectiveChannelId: voiceChannel.id,
      serverId: mainPersona.server_id,
      userId,
      allPersonas: [latest],
    });
    return (
      !access.rejectedByWhitelist &&
      isPersonaAllowedForTrigger(access.whitelistStatus, access.personalSpotlightStatus, personaId) &&
      (!access.allowedPersonaIds || access.allowedPersonaIds.has(personaId)) &&
      isCurrentSpeaker() &&
      speaker.roles.cache.equals(roles)
    );
  };
  const canPublish = async (access?: Promise<boolean>): Promise<boolean> => {
    if (!transcripts || !isCurrentSpeaker()) return false;
    const current = await getCachedMainPersona(session.guildId);
    transcripts =
      transcripts &&
      current?.persona_id === personaId &&
      current.config.voice_message_enabled &&
      (current.config.voice_transcript_chat_mode ?? false);
    if (!transcripts || !(await (access ?? canTrigger()))) return false;
    transcripts &&= getVoiceRoomIssues(voiceChannel, reminder ? null : speaker, true).length === 0;
    return transcripts;
  };
  if (!(await canTrigger())) return;
  return {
    guild,
    tag,
    reminder,
    speaker,
    userId,
    locale,
    mainPersona,
    personaId,
    voiceChannel,
    isAutochatOverride,
    isCurrentSpeaker,
    canTrigger,
    canPublish,
  };
}
