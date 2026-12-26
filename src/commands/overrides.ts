import type { AutocompleteInteraction, ChatInputCommandInteraction, Client, SlashCommandBuilder } from "discord.js";
import type { UserRow } from "@/types/db/schema";
import {
  configurePanelPageOption,
  PANEL_PAGE_OPTION_NAME,
  respondWithPanelPages,
} from "@/utils/discord/autocomplete/panelPageAutocomplete";
import { executeOverridesCommand, listOverridesPageDestinations } from "@/utils/discord/interactions/overridesRoutes";
import { localizer } from "@/utils/text/localizer";

export const guildOnly = true;
export const managerOnly = true;

export const configureCommand = (command: SlashCommandBuilder) =>
  command
    .setName("overrides")
    .setDescription(localizer("en-US", "commands.overrides.description"))
    .addStringOption((option) =>
      configurePanelPageOption(option, localizer("en-US", "commands.overrides.page_description")),
    );

export async function autocomplete(_client: Client, interaction: AutocompleteInteraction): Promise<void> {
  const authorized = interaction.guildId && interaction.memberPermissions?.has("ManageGuild");
  await respondWithPanelPages(interaction, authorized ? listOverridesPageDestinations(interaction.locale) : []);
}

export async function execute(
  _client: Client,
  interaction: ChatInputCommandInteraction,
  _userData: UserRow,
  locale: string,
): Promise<void> {
  await executeOverridesCommand(interaction, locale, interaction.options.getString(PANEL_PAGE_OPTION_NAME));
}
