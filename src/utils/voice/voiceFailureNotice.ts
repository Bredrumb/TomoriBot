import { RESTJSONErrorCodes, type User, type VoiceChannel } from "discord.js";
import { createStandardEmbed } from "@/utils/discord/embedHelper";
import { sendChannelMessageOnce } from "@/utils/discord/webhook/singleAttemptMessage";
import { ColorCode, log } from "@/utils/misc/logger";

export async function sendVoiceFailureNotice({
  room,
  locale,
  titleKey,
  descriptionKey,
  recipient,
  fallbackToRoom,
  signal,
}: {
  room: VoiceChannel;
  locale: string;
  titleKey: string;
  descriptionKey: string;
  recipient?: User;
  fallbackToRoom?: boolean;
  signal?: AbortSignal;
}): Promise<void> {
  const payload = {
    embeds: [createStandardEmbed(locale, { color: ColorCode.WARN, titleKey, descriptionKey })],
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
    await sendChannelMessageOnce(room, payload, () => signal?.throwIfAborted(), signal);
  } catch (error) {
    if (!signal?.aborted)
      log.warn("Could not send voice failure notice", undefined, {
        metadata: { guildId: room.guild.id, code: (error as { code?: number } | null)?.code },
      });
  }
}
