import { ChannelType } from "discord.js";
import { PrivacyLevel, type TomoriState } from "@/types/db/schema";
import type { ChatTurn } from "@/utils/chat/types";
import type { ToolContext } from "@/types/tool/interfaces";
import { getChannelPrivacyReason } from "@/utils/discord/channelPrivacy";
import { matchesVoiceChannel } from "@/utils/discord/targetResolver";
import { getVoiceRoomIssues, isVoicePersona } from "@/utils/voice/voiceRoom";
import { canOperateVoice, getVoiceSession, isVoiceCallParticipant, isVoiceRoomReady } from "@/utils/voice/voiceSession";

export type VoiceRelayOutcome = "spoken" | "interrupted" | "unavailable";

export interface VoiceRelayRequest {
  userId: string;
  requiresServerCooldown: boolean;
  sourceChannelId: string;
  sourceChannelName: string | null;
  text: string;
  signal: AbortSignal;
  canPlay(): boolean;
  allowsPersona(persona: TomoriState): boolean;
}

export interface VoiceRelay {
  channelId: string;
  channelName: string;
  available(): boolean;
  deliver(channel: string, text: string, context: ToolContext): Promise<VoiceRelayOutcome | "wrong_room" | "attempted">;
}

export function voiceRelayForTextTurn(turn: ChatTurn): VoiceRelay | undefined {
  const { guild, persona, userRow, userDiscId } = turn;
  const { incoming } = turn.lockedTurn.admission;
  if (
    !guild ||
    persona.config.user_byok_mode ||
    !persona.config.voice_message_enabled ||
    !persona.config.cross_channel_messaging_enabled ||
    incoming.isUserImpersonation ||
    incoming.borrowsTriggerMessage ||
    incoming.naturalNudge ||
    incoming.isPersonaJob ||
    incoming.reminderData ||
    incoming.systemTriggerIdentity ||
    incoming.manualSystemPrompt ||
    incoming.message.author.bot ||
    incoming.message.author.id !== userDiscId ||
    userRow.privacy_level === PrivacyLevel.FULL
  )
    return;
  const session = getVoiceSession(guild.id);
  if (!session?.onRelay || session.live || !isVoicePersona(session, persona)) return;
  const room = session.room;
  const destination = guild.channels.cache.get(room.channelId);
  if (destination?.type !== ChannelType.GuildVoice) return;
  const allowedDestination = (state: TomoriState) =>
    !state.config.user_byok_mode &&
    state.config.voice_message_enabled &&
    state.config.cross_channel_messaging_enabled &&
    state.config.thought_log_channel_disc_id !== destination.id &&
    !state.config.crosschannel_blocklist_ids?.includes(destination.id) &&
    !getChannelPrivacyReason(destination, state.config.private_channel_ids ?? [], { includeMemberDenials: true });
  const available = () => {
    const member = guild.members.cache.get(userDiscId);
    return (
      !!member &&
      !member.voice.channelId &&
      guild.available &&
      canOperateVoice(guild.id) &&
      isVoiceRoomReady(session) &&
      session.room === room &&
      guild.members.me?.voice.channelId === destination.id &&
      getVoiceRoomIssues(destination, member, false).length === 0 &&
      Array.from(room.members.keys()).some((id) => isVoiceCallParticipant(session, id))
    );
  };
  if (!available() || !allowedDestination(persona)) return;

  let attempted = false;
  return {
    channelId: destination.id,
    channelName: destination.name,
    available: () => available() && allowedDestination(persona),
    async deliver(channel, text, context) {
      if (attempted) return "attempted";
      const member = guild.members.cache.get(userDiscId);
      if (!member || context.guildId !== guild.id || context.userId !== userDiscId || !available())
        return "unavailable";
      if (!(await matchesVoiceChannel(channel, destination, member))) return "wrong_room";
      if (attempted) return "attempted";
      attempted = true;
      const signal = AbortSignal.any([room.controller.signal, ...(context.abortSignal ? [context.abortSignal] : [])]);
      const canPlay = () => !signal.aborted && !context.isExecutionCancelled?.() && available();
      if (!canPlay()) return "unavailable";
      const outcome = await session.onRelay?.({
        userId: userDiscId,
        requiresServerCooldown: turn.textCredentialSource === "personal",
        sourceChannelId: incoming.message.channelId,
        sourceChannelName: getChannelPrivacyReason(incoming.message.channel, persona.config.private_channel_ids ?? [], {
          includeMemberDenials: true,
        })
          ? null
          : turn.channelName,
        text,
        signal,
        canPlay,
        allowsPersona: (state) => isVoicePersona(session, state) && allowedDestination(state),
      });
      return outcome ?? "unavailable";
    },
  };
}
