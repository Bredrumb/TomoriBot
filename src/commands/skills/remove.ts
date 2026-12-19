import type { SlashCommandSubcommandBuilder } from "discord.js";
import { localizer } from "@/utils/text/localizer";
export { executeSkillManagement as execute } from "@/utils/skills/management";

export const configureSubcommand = (subcommand: SlashCommandSubcommandBuilder) =>
  subcommand.setName("remove").setDescription(localizer("en-US", "commands.skills.remove.description"));
