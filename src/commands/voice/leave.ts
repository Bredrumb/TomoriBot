import {
  MessageFlags,
  type ChatInputCommandInteraction,
  type Client,
  type SlashCommandSubcommandBuilder,
} from "discord.js";
import { replyInfoEmbed } from "@/utils/discord/ui/interactionCore";
import { ColorCode } from "@/utils/misc/logger";
import type { UserRow } from "@/types/db/schema";
import { localizer } from "@/utils/text/localizer";
import { stopVoiceSession } from "@/utils/voice/voiceSession";

export const configureSubcommand = (subcommand: SlashCommandSubcommandBuilder) =>
  subcommand.setName("leave").setDescription(localizer("en-US", "commands.voice.leave.description"));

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

  const wasConnected = stopVoiceSession(interaction.guild.id);
  await replyInfoEmbed(
    interaction,
    locale,
    wasConnected
      ? {
          titleKey: "commands.voice.leave.success_title",
          descriptionKey: "commands.voice.leave.success_description",
          color: ColorCode.SUCCESS,
        }
      : {
          titleKey: "commands.voice.leave.not_connected_title",
          descriptionKey: "commands.voice.leave.not_connected_description",
          color: ColorCode.WARN,
        },
  );
}
