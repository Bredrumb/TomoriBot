import type { AutocompleteInteraction } from "discord.js";
import { type ServerSkill, serverSkillNameKey } from "@/types/serverSkill";
import { getCachedTomoriState } from "@/utils/cache/tomoriStateCache";
import { skillRepository } from "@/utils/db/repositories/SkillRepository";
import { safeSelectOptionText } from "@/utils/discord/ui/interactionCore";
import { localizer } from "@/utils/text/localizer";

function skillChoiceName(skill: ServerSkill, separator: string): string {
  const summary = skill.prompt.replaceAll("{input}", " ").replace(/\s+/g, " ").trim();
  return summary ? safeSelectOptionText(`${skill.name}${separator}${summary}`) : skill.name;
}

export function resolveSelectedSkill(skills: readonly ServerSkill[], option: string): ServerSkill | undefined {
  const key = serverSkillNameKey(option);
  return /^skill:\d+$/.test(key)
    ? skills.find((skill) => `skill:${skill.skill_id}` === key)
    : skills.find((skill) => serverSkillNameKey(skill.name) === key);
}

export async function respondWithSkillChoices(interaction: AutocompleteInteraction): Promise<void> {
  const state = interaction.guildId ? await getCachedTomoriState(interaction.guildId) : null;
  if (!state) {
    await interaction.respond([]);
    return;
  }

  const query = serverSkillNameKey(interaction.options.getFocused());
  const skills = await skillRepository.list(state.server_id);
  const matches = skills.filter((skill) => serverSkillNameKey(skill.name).includes(query));
  if (query) {
    matches.sort(
      (a, b) =>
        serverSkillNameKey(a.name).indexOf(query) - serverSkillNameKey(b.name).indexOf(query) ||
        a.name.length - b.name.length,
    );
  }

  const separator = localizer(interaction.locale, "commands.skill.choice_separator");
  await interaction.respond(
    matches.slice(0, 25).map((skill) => ({
      name: skillChoiceName(skill, separator),
      value: `skill:${skill.skill_id}`,
    })),
  );
}
