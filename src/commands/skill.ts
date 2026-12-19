import type { SlashCommandBuilder } from "discord.js";
import { SERVER_SKILL_LENGTHS } from "@/types/serverSkill";
import { executeManualResponse } from "@/commands/respond";
import { handlePersonaAutocomplete } from "@/utils/discord/autocomplete/personaAutocomplete";
import { respondWithSkillChoices } from "@/utils/discord/autocomplete/skillAutocomplete";
import type { CommandAutocompleteFunction, CommandExecuteFunction } from "@/utils/discord/commandLoader";
import { localizer } from "@/utils/text/localizer";

export const guildOnly = true;

export const autocomplete: CommandAutocompleteFunction = async (client, interaction) => {
  if (interaction.options.getFocused(true).name === "persona") {
    return handlePersonaAutocomplete(client, interaction);
  }
  return respondWithSkillChoices(interaction);
};

export const configureCommand = (command: SlashCommandBuilder) =>
  command
    .setName("skill")
    .setDescription(localizer("en-US", "commands.skill.description"))
    .addStringOption((option) =>
      option
        .setName("skill")
        .setDescription(localizer("en-US", "commands.skill.skill_description"))
        .setRequired(true)
        .setAutocomplete(true),
    )
    .addStringOption((option) =>
      option
        .setName("persona")
        .setDescription(localizer("en-US", "commands.skill.persona_description"))
        .setAutocomplete(true),
    )
    .addStringOption((option) =>
      option
        .setName("input")
        .setDescription(localizer("en-US", "commands.skill.input_description"))
        .setMaxLength(SERVER_SKILL_LENGTHS.input),
    );

export const execute: CommandExecuteFunction = (client, interaction, userData, locale) =>
  executeManualResponse(client, interaction, userData, locale, "skill");
