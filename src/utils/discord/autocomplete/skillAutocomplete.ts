import type { AutocompleteInteraction } from "discord.js";
import { type ServerSkill, serverSkillNameKey } from "@/types/serverSkill";
import { getCachedTomoriState } from "@/utils/cache/tomoriStateCache";
import { skillRepository } from "@/utils/db/repositories/SkillRepository";
import { safeSelectOptionText } from "@/utils/discord/ui/interactionCore";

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

  await interaction.respond(
    matches.slice(0, 25).map((skill) => ({
      name: skill.purpose ? safeSelectOptionText(`${skill.name} (${skill.purpose})`) : skill.name,
      value: `skill:${skill.skill_id}`,
    })),
  );
}
