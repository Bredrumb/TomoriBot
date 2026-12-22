import { RESTJSONErrorCodes, time, TimestampStyles, type GuildMember, type User, type VoiceChannel } from "discord.js";
import { CooldownType } from "@/types/db/schema";
import { type ActiveCooldown, cooldownRepository } from "@/utils/db/repositories/CooldownRepository";
import { createStandardEmbed } from "@/utils/discord/embedHelper";
import { sendChannelMessageOnce } from "@/utils/discord/webhook/singleAttemptMessage";
import { ColorCode, log } from "@/utils/misc/logger";
import { canOperateVoice, voiceHumanListeners, type VoiceSession } from "@/utils/voice/voiceSession";

const COOLDOWN_NOTICE_GRACE_MS = 5_000;

export function claimVoiceNotice(room: VoiceSession["room"], key: string, durationMs: number): boolean {
  const now = performance.now();
  for (const [previous, expires] of room.failureNotices) {
    if (expires <= now) room.failureNotices.delete(previous);
  }
  if (room.failureNotices.has(key)) return false;
  room.failureNotices.set(key, now + durationMs);
  return true;
}

export function voiceCooldownNotice({ cooldownType, expiresAt }: ActiveCooldown) {
  return {
    color: ColorCode.WARN,
    titleKey: "commands.voice.turn.cooldown_title",
    descriptionKey: "commands.voice.turn.cooldown",
    descriptionVars: { retry: time(Math.ceil(expiresAt / 1000), TimestampStyles.RelativeTime) },
    footerKey: cooldownRepository.getCooldownTypeFooterKey(cooldownType),
  };
}

export async function sendVoiceCooldownNotice(
  session: VoiceSession,
  room: VoiceChannel,
  speaker: GuildMember,
  locale: string,
  cooldown: ActiveCooldown,
) {
  const { cooldownType, expiresAt } = cooldown;
  const remaining = expiresAt - Date.now();
  const perUser = cooldownType === CooldownType.PER_USER;
  const key = JSON.stringify(["cooldown", cooldownType, perUser ? speaker.id : null]);
  if (remaining <= 0 || speaker.user.bot || !claimVoiceNotice(session.room, key, remaining)) return;
  const notice = await sendVoiceFailureNotice({
    room,
    locale,
    ...voiceCooldownNotice(cooldown),
    speakerName: perUser && voiceHumanListeners(session).length > 1 ? speaker.displayName : undefined,
    signal: AbortSignal.any([session.room.controller.signal, AbortSignal.timeout(remaining)]),
  });
  if (!notice) return;
  const { guildId, ownerSignal } = session;
  setTimeout(
    async () => {
      if (ownerSignal?.aborted || !canOperateVoice(guildId)) return;
      try {
        await notice.delete();
      } catch (error) {
        if ((error as { code?: number } | null)?.code !== RESTJSONErrorCodes.UnknownMessage)
          log.warn("Could not delete voice cooldown notice", error, { metadata: { guildId } });
      }
    },
    Math.max(0, expiresAt + COOLDOWN_NOTICE_GRACE_MS - Date.now()),
  ).unref();
}

export async function sendVoiceFailureNotice({
  room,
  locale,
  titleKey,
  descriptionKey,
  descriptionVars,
  footerKey,
  footerVars,
  speakerName,
  recipient,
  fallbackToRoom,
  signal,
}: {
  room: VoiceChannel;
  locale: string;
  titleKey: string;
  descriptionKey: string;
  descriptionVars?: Record<string, string>;
  footerKey?: string;
  footerVars?: Record<string, string>;
  speakerName?: string;
  recipient?: User;
  fallbackToRoom?: boolean;
  signal?: AbortSignal;
}) {
  const embed = createStandardEmbed(locale, {
    color: ColorCode.WARN,
    titleKey,
    descriptionKey,
    descriptionVars,
    footerKey,
    footerVars,
  });
  if (speakerName) embed.setAuthor({ name: speakerName });
  const payload = {
    embeds: [embed],
    allowedMentions: { parse: [] },
  } satisfies Parameters<VoiceChannel["send"]>[0];

  if (recipient) {
    try {
      const dm = await recipient.createDM();
      await sendChannelMessageOnce(dm, payload, () => signal?.throwIfAborted(), signal);
      return;
    } catch (error) {
      if (signal?.aborted) return;
      const code = (error as { code?: number } | null)?.code;
      if (!fallbackToRoom || code !== RESTJSONErrorCodes.CannotSendMessagesToThisUser) {
        log.warn("Could not send voice failure DM", undefined, { metadata: { guildId: room.guild.id, code } });
        return;
      }
    }
  }

  try {
    return await sendChannelMessageOnce(room, payload, () => signal?.throwIfAborted(), signal);
  } catch (error) {
    if (!signal?.aborted)
      log.warn("Could not send voice failure notice", undefined, {
        metadata: { guildId: room.guild.id, code: (error as { code?: number } | null)?.code },
      });
  }
}
