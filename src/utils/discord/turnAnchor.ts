import {
  Message,
  MessageType,
  SnowflakeUtil,
  type AnyThreadChannel,
  type BaseGuildTextChannel,
  type SendableChannels,
  type User,
  type VoiceBasedChannel,
} from "discord.js";
import { log } from "@/utils/misc/logger";

// Discord rejects an empty message body, so the placeholder uses a blank braille character.
const PLACEHOLDER_CONTENT = "⠀";

const seededAnchors = new WeakSet<Message>();
const localAnchors = new WeakSet<Message>();

export function createLocalTurnAnchor(
  channel: BaseGuildTextChannel | AnyThreadChannel | VoiceBasedChannel,
  author: User,
  content: string,
): Message {
  // Discord.js exports the runtime Message constructor but marks it private in its typings.
  const message: Message = Reflect.construct(Message, [
    channel.client,
    {
      id: SnowflakeUtil.generate().toString(),
      channel_id: channel.id,
      guild_id: channel.guildId,
      type: MessageType.Default,
      content,
      author: {
        id: author.id,
        username: author.username,
        global_name: author.globalName,
        discriminator: author.discriminator,
        avatar: author.avatar,
        bot: author.bot,
        system: author.system,
      },
      attachments: [],
      embeds: [],
      components: [],
      mentions: [],
      mention_roles: [],
      mention_everyone: false,
      pinned: false,
      tts: false,
    },
  ]);
  localAnchors.add(message);
  return message;
}

export function isLocalTurnAnchor(message: Message): boolean {
  return localAnchors.has(message);
}

// System turns post and delete a placeholder because a turn cannot run in an empty channel without a trigger message.
export async function seedTurnAnchor(
  channel: SendableChannels,
  contextLabel: string,
  canSend: () => boolean = () => true,
): Promise<Message | null> {
  if (!canSend()) return null;
  try {
    const placeholder = await channel.send({ content: PLACEHOLDER_CONTENT });
    seededAnchors.add(placeholder);
    await placeholder
      .delete()
      .catch((error) =>
        log.warn(`Failed to remove placeholder message in channel ${channel.id} for ${contextLabel}:`, error),
      );
    log.info(`Seeded placeholder message in channel ${channel.id} for ${contextLabel}`);
    return placeholder;
  } catch (error) {
    log.warn(`Failed to seed placeholder message in channel ${channel.id} for ${contextLabel}:`, error);
    return null;
  }
}

export function isSeededTurnAnchor(message: Message): boolean {
  return seededAnchors.has(message);
}
