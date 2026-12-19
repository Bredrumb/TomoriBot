import {
  MessageFlags,
  type ChatInputCommandInteraction,
  type Client,
  type SlashCommandSubcommandBuilder,
} from "discord.js";
import type { UserRow } from "@/types/db/schema";
import { replyInfoEmbed } from "@/utils/discord/ui/interactionCore";
import { ColorCode } from "@/utils/misc/logger";
import { localizer } from "@/utils/text/localizer";
import { getVoiceSession, isVoiceRoomReady } from "@/utils/voice/voiceSession";

export const configureSubcommand = (subcommand: SlashCommandSubcommandBuilder) =>
  subcommand
    .setName("say")
    .setDescription(localizer("en-US", "commands.voice.say.description"))
    .addStringOption((option) =>
      option
        .setName("text")
        .setDescription(localizer("en-US", "commands.voice.say.text_description"))
        .setRequired(true)
        .setMinLength(1)
        .setMaxLength(2000),
    );

export async function execute(
  _client: Client,
  interaction: ChatInputCommandInteraction,
  _userData: UserRow,
  locale: string,
): Promise<void> {
  const { guild } = interaction;
  const session = guild ? getVoiceSession(guild.id) : undefined;
  const room = session?.room;
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  if (!guild) {
    await replyInfoEmbed(interaction, locale, {
      titleKey: "commands.voice.join.guild_only_title",
      descriptionKey: "commands.voice.join.guild_only_description",
      color: ColorCode.WARN,
    });
    return;
  }

  const member = await guild.members.fetch(interaction.user.id);
  if (
    !session ||
    room !== session.room ||
    !isVoiceRoomReady(session) ||
    (!session.onTurn && !session.live) ||
    !member.voice.channelId ||
    member.voice.channelId !== session.channelId
  ) {
    await replyInfoEmbed(interaction, locale, {
      titleKey: "commands.voice.say.unavailable_title",
      descriptionKey: "commands.voice.say.unavailable_description",
      color: ColorCode.WARN,
    });
    return;
  }

  const transcript = interaction.options.getString("text", true).trim();
  if (!transcript) {
    await replyInfoEmbed(interaction, locale, {
      titleKey: "commands.voice.say.empty_title",
      descriptionKey: "commands.voice.say.empty_description",
      color: ColorCode.WARN,
    });
    return;
  }

  if (session.live) {
    if (interaction.user.id !== session.live.speakerId || !(await session.live.say(transcript))) {
      await replyInfoEmbed(interaction, locale, {
        titleKey: "commands.voice.say.unavailable_title",
        descriptionKey: "commands.voice.say.unavailable_description",
        color: ColorCode.WARN,
      });
      return;
    }
  } else await session.onTurn?.({ userId: interaction.user.id, transcript, durationMs: 0 });
  await replyInfoEmbed(interaction, locale, {
    titleKey: "commands.voice.say.success_title",
    descriptionKey: "commands.voice.say.submitted_description",
    color: ColorCode.SUCCESS,
  });
}
