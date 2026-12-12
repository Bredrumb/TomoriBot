import { z } from "zod";

export const SERVER_SKILL_LIMIT = 50;
export const SERVER_SKILL_LENGTHS = { name: 64, purpose: 160, prompt: 2000, input: 2000 } as const;

export function serverSkillNameKey(name: string): string {
  return name.trim().normalize().toLowerCase();
}

const singleLine = z
  .string()
  .trim()
  .regex(/^[^\p{Cc}\u2028\u2029]*$/u);
export const serverSkillInputSchema = z.strictObject({
  name: singleLine
    .min(1)
    .max(SERVER_SKILL_LENGTHS.name)
    .refine((name) => !/^skill:\d+$/i.test(name)),
  purpose: singleLine.max(SERVER_SKILL_LENGTHS.purpose),
  prompt: z
    .string()
    .trim()
    .min(1)
    .max(SERVER_SKILL_LENGTHS.prompt)
    .refine((value) => !value.includes("\0")),
});
export type ServerSkillInput = z.infer<typeof serverSkillInputSchema>;
export type ServerSkill = ServerSkillInput & { skill_id: number };

export const serverSkillsSchema = z
  .array(serverSkillInputSchema)
  .max(SERVER_SKILL_LIMIT)
  .refine((skills) => new Set(skills.map(({ name }) => serverSkillNameKey(name))).size === skills.length);

export function renderServerSkill(skill: ServerSkillInput, input = ""): string {
  const value = input.trim();
  if (skill.prompt.includes("{input}")) {
    const rendered = skill.prompt.replaceAll("{input}", () => value).trim();
    return rendered.length <= SERVER_SKILL_LENGTHS.prompt + SERVER_SKILL_LENGTHS.input ? rendered : "";
  }
  return value ? `${skill.prompt}\n\nInput: ${value}` : skill.prompt;
}
