import type { ServerSkillInput } from "@/types/serverSkill";
import { localizer } from "@/utils/text/localizer";

const STARTERS = [
  ["commands.skills.starters.catch_up.name", "commands.skills.starters.catch_up.prompt"],
  ["commands.skills.starters.explain.name", "commands.skills.starters.explain.prompt"],
  ["commands.skills.starters.advocate.name", "commands.skills.starters.advocate.prompt"],
  ["commands.skills.starters.settle.name", "commands.skills.starters.settle.prompt"],
  ["commands.skills.starters.hot_take.name", "commands.skills.starters.hot_take.prompt"],
  ["commands.skills.starters.previously.name", "commands.skills.starters.previously.prompt"],
  ["commands.skills.starters.twist.name", "commands.skills.starters.twist.prompt"],
  ["commands.skills.starters.quest.name", "commands.skills.starters.quest.prompt"],
] as const;

export function getStarterSkills(locale: string): ServerSkillInput[] {
  return STARTERS.map(([name, prompt]) => ({
    name: localizer(locale, name),
    purpose: "",
    prompt: localizer(locale, prompt),
  }));
}
