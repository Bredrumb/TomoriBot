import type { ServerSkillInput } from "@/types/serverSkill";
import { localizer } from "@/utils/text/localizer";

const STARTERS = [
  ["commands.skills.starters.catch_up.name", "commands.skills.starters.catch_up.prompt"],
  ["commands.skills.starters.explain.name", "commands.skills.starters.explain.prompt"],
  ["commands.skills.starters.advocate.name", "commands.skills.starters.advocate.prompt"],
  ["commands.skills.starters.fact_check.name", "commands.skills.starters.fact_check.prompt"],
] as const;

export function getStarterSkills(locale: string): ServerSkillInput[] {
  return STARTERS.map(([name, prompt]) => ({
    name: localizer(locale, name),
    purpose: "",
    prompt: localizer(locale, prompt),
  }));
}
