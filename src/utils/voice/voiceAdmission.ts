import { ChannelType } from "discord.js";
import { getCachedBlacklistStatus, getCachedUserRow } from "@/utils/cache/userCache";
import { resolveBotSendBlock } from "@/utils/discord/botSendBlock";
import { isPersonaAllowedForTrigger } from "@/utils/persona/personaAccess";
import type { VoiceRelayRequest } from "@/utils/voice/voiceRelay";
import type { VoiceReminderRequest } from "@/utils/voice/voiceReminders";
import { evaluateVoiceTriggerAccess, getVoiceRoomIssues } from "@/utils/voice/voiceRoom";
import {
  isVoiceCallParticipant,
  isVoiceRoomReady,
  loadVoicePersonaOrStop,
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
    (!(textSource || turn.kind === "nudge") || isVoiceCallParticipant(session, turn.userId));
  if (!isInCurrentRoom()) return;

  const persona = await loadVoicePersonaOrStop(session);
  if (!persona) return persona;
  const { personaId } = session;

  if (
    !persona.config.voice_message_enabled ||
    persona.config.thought_log_channel_disc_id === voiceChannel.id ||
    (reminder && personaId !== reminder.persona_id) ||
    (textSource && personaId !== textSource.personaId)
  ) {
    return;
  }
  const user = await getCachedUserRow(turn.userId);
  const userId = user?.user_id ?? null;
  const locale = user?.language_pref ?? guild.preferredLocale ?? "en-US";
  let transcripts = !relay && room.transcriptsEnabledAtStart && (persona.config.voice_transcript_chat_mode ?? false);
  const isCurrentSpeaker = () =>
    isInCurrentRoom() &&
    getVoiceRoomIssues(voiceChannel, reminder ? null : speaker, false).length === 0 &&
    !resolveBotSendBlock(voiceChannel, guild.members.me);
  const canTrigger = async (): Promise<boolean | null> => {
    if (!isCurrentSpeaker()) return false;
    const latest = await loadVoicePersonaOrStop(session);
    if (latest === null) return null;
    if (
      !latest ||
      (relay && !relay.allowsPersona(latest)) ||
      !latest.config.voice_message_enabled ||
      latest.config.thought_log_channel_disc_id === voiceChannel.id
    ) {
      return false;
    }
    const roles = speaker.roles.cache;
    const access = await evaluateVoiceTriggerAccess(voiceChannel, speaker, userId, tag, [latest]);
    return (
      !access.rejectedByWhitelist &&
      isPersonaAllowedForTrigger(access.whitelistStatus, access.personalSpotlightStatus, personaId) &&
      (!access.allowedPersonaIds || access.allowedPersonaIds.has(personaId)) &&
      isCurrentSpeaker() &&
      speaker.roles.cache.equals(roles)
    );
  };
  const canPublish = async (access?: ReturnType<typeof canTrigger>): Promise<boolean> => {
    if (!transcripts || !isCurrentSpeaker()) return false;
    const current = await loadVoicePersonaOrStop(session);
    transcripts =
      transcripts &&
      !!current &&
      current.config.voice_message_enabled &&
      (current.config.voice_transcript_chat_mode ?? false);
    if (!transcripts || !(await (access ?? canTrigger()))) return false;
    transcripts &&= getVoiceRoomIssues(voiceChannel, reminder ? null : speaker, true).length === 0;
    return transcripts;
  };
  const allowed = await canTrigger();
  if (allowed === null) return null;
  if (!allowed) return;
  return {
    guild,
    tag,
    reminder,
    speaker,
    userId,
    locale,
    persona,
    personaId,
    voiceChannel,
    isCurrentSpeaker,
    canTrigger,
    canPublish,
  };
}
