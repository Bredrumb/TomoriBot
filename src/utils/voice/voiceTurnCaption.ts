import type { AnyThreadChannel, BaseGuildTextChannel, GuildMember, Message, VoiceBasedChannel } from "discord.js";
import { createLocalTurnAnchor } from "@/utils/discord/turnAnchor";
import { sendUserTranscriptViaWebhook } from "@/utils/discord/webhook/webhookCore";
import { log } from "@/utils/misc/logger";

export function startVoiceTurnCaption(
  channel: BaseGuildTextChannel | AnyThreadChannel | VoiceBasedChannel,
  speaker: GuildMember,
  transcript: string,
): { trigger: Message; caption: Promise<Message | null> } {
  const trigger = createLocalTurnAnchor(channel, speaker.user, transcript);
  const caption = sendUserTranscriptViaWebhook(
    channel,
    speaker.displayName,
    speaker.user.displayAvatarURL({ size: 64, extension: "png" }),
    transcript,
  ).catch((error: unknown) => {
    log.warn(`Voice transcript caption failed | guild=${channel.guildId} trigger=${trigger.id}`, error);
    return null;
  });
  return { trigger, caption };
}
