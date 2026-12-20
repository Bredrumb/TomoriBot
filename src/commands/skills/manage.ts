import type { SlashCommandSubcommandBuilder } from "discord.js";
import { localizer } from "@/utils/text/localizer";
export { executeSkillsManageCommand as execute } from "@/utils/discord/interactions/skillsRoutes";

export const guildOnly = true;
export const managerOnly = true;

export const configureSubcommand = (subcommand: SlashCommandSubcommandBuilder) =>
  subcommand.setName("manage").setDescription(localizer("en-US", "commands.skills.manage.description"));
