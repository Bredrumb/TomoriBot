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
import { getVoiceSession } from "@/utils/voice/voiceSession";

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
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  if (!interaction.guild) {
    await replyInfoEmbed(interaction, locale, {
      titleKey: "commands.voice.join.guild_only_title",
      descriptionKey: "commands.voice.join.guild_only_description",
      color: ColorCode.WARN,
    });
    return;
  }

  const member = await interaction.guild.members.fetch(interaction.user.id);
  const session = getVoiceSession(interaction.guild.id);
  if (
    !session ||
    session.destroyed ||
    !session.onTurn ||
    !member.voice.channelId ||
    member.voice.channelId !== session.connection.joinConfig.channelId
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

  session.onTurn({ userId: interaction.user.id, transcript, durationMs: 0 });
  await replyInfoEmbed(interaction, locale, {
    titleKey: "commands.voice.say.success_title",
    descriptionKey: "commands.voice.say.success_description",
    color: ColorCode.SUCCESS,
  });
}
