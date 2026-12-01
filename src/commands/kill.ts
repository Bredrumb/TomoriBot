import { MessageFlags, type SlashCommandBuilder } from "discord.js";
import type { ChatInputCommandInteraction, Client } from "discord.js";
import { killChannelProcessing } from "@/utils/chat/channelQueue";
import type { UserRow } from "@/types/db/schema";
import { replyInfoEmbed } from "@/utils/discord/interactionHelper";
import { ColorCode, log } from "@/utils/misc/logger";
import { localizer } from "@/utils/text/localizer";
import { MEDIA_GENERATION_TOOL_NAMES } from "@/utils/tools/deliberateToolMode";

export const configureCommand = (command: SlashCommandBuilder) =>
  command.setName("kill").setDescription(localizer("en-US", "commands.kill.description"));

export async function execute(
  _client: Client,
  interaction: ChatInputCommandInteraction,
  _userData: UserRow,
  locale: string,
): Promise<void> {
  if (!interaction.channel) {
    await replyInfoEmbed(
      interaction,
      locale,
      {
        titleKey: "general.errors.channel_only_title",
        descriptionKey: "general.errors.channel_only_description",
        color: ColorCode.ERROR,
      },
      MessageFlags.Ephemeral,
    );
    return;
  }

  const channelId = interaction.channel.id;
  const { hasActiveStream, clearedQueueCount, activeToolName } = killChannelProcessing(channelId, interaction.user.id);

  if (!hasActiveStream && clearedQueueCount === 0) {
    await replyInfoEmbed(
      interaction,
      locale,
      {
        titleKey: "commands.kill.nothing_to_stop_title",
        descriptionKey: "commands.kill.nothing_to_stop_description",
        color: ColorCode.WARN,
      },
      MessageFlags.SuppressNotifications,
    );
    return;
  }

  const killedMediaGeneration = activeToolName !== undefined && MEDIA_GENERATION_TOOL_NAMES.has(activeToolName);

  log.info(
    `Stop/clear requested via /kill by user ${interaction.user.id} in channel ${channelId}. Active stream: ${hasActiveStream}. Active tool: ${activeToolName ?? "none"}. Cleared ${clearedQueueCount} queued message(s).`,
  );

  await replyInfoEmbed(
    interaction,
    locale,
    {
      titleKey: "commands.kill.success_title",
      descriptionKey: "commands.kill.success_description",
      color: ColorCode.SUCCESS,
      ...(killedMediaGeneration ? { footerKey: "commands.kill.media_generation_billing_footer" } : {}),
    },
    MessageFlags.SuppressNotifications,
  );
}
