import type { ChatInputCommandInteraction, Client, SlashCommandSubcommandBuilder } from "discord.js";
import { executeProvidersCommand } from "@/commands/providers";
import type { UserRow } from "@/types/db/schema";
import { buildInitialPersonalProvidersPanel } from "@/utils/discord/interactions/providersRoutes";
import { localizer } from "@/utils/text/localizer";

export const configureSubcommand = (subcommand: SlashCommandSubcommandBuilder) =>
  subcommand.setName("providers").setDescription(localizer("en-US", "commands.personal.providers.description"));

export async function execute(
  _client: Client,
  interaction: ChatInputCommandInteraction,
  _userData: UserRow,
  locale: string,
): Promise<void> {
  await executeProvidersCommand(interaction, locale, buildInitialPersonalProvidersPanel);
}
