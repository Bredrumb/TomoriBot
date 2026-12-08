import type { GuildMember, Message, VoiceChannel } from "discord.js";
import { sendUserTranscriptViaWebhook } from "@/utils/discord/webhook/webhookCore";
import { log } from "@/utils/misc/logger";

export async function postVoiceTurnCaption(
  channel: VoiceChannel,
  speaker: GuildMember,
  trigger: Message,
  signal?: AbortSignal,
  canPublish?: () => Promise<boolean>,
): Promise<Message | null> {
  try {
    return await sendUserTranscriptViaWebhook(
      channel,
      speaker.displayName,
      speaker.user.displayAvatarURL({ size: 64, extension: "png" }),
      trigger.content,
      signal,
      canPublish,
    );
  } catch (error) {
    if (!signal?.aborted)
      log.warn(`Voice transcript caption failed | guild=${channel.guildId} trigger=${trigger.id}`, error);
    return null;
  }
}
