import type { SlashCommandSubcommandBuilder } from "discord.js";
import { respondWithSkillChoices } from "@/utils/discord/autocomplete/skillAutocomplete";
import type { CommandAutocompleteFunction } from "@/utils/discord/commandLoader";
import { localizer } from "@/utils/text/localizer";
export { executeSkillManagement as execute } from "@/utils/skills/management";

export const configureSubcommand = (subcommand: SlashCommandSubcommandBuilder) =>
  subcommand
    .setName("edit")
    .setDescription(localizer("en-US", "commands.skills.edit.description"))
    .addStringOption((option) =>
      option
        .setName("skill")
        .setDescription(localizer("en-US", "commands.skills.edit.skill_description"))
        .setRequired(true)
        .setAutocomplete(true),
    );

export const autocomplete: CommandAutocompleteFunction = async (_client, interaction) => {
  if (!interaction.memberPermissions?.has("ManageGuild")) {
    await interaction.respond([]);
    return;
  }
  await respondWithSkillChoices(interaction);
};
