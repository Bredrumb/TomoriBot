import { z } from "zod";

export const IMAGE_STYLE_LIMIT = 24;
export const IMAGE_STYLE_LENGTHS = { name: 64, purpose: 160, prompt: 4000 } as const;

export function imageStyleNameKey(name: string): string {
  return name.normalize().toLowerCase();
}

const singleLine = z
  .string()
  .trim()
  .min(1)
  .regex(/^[^\p{Cc}\p{Zl}\p{Zp}]+$/u);
export const imageStyleSnippetSchema = z.strictObject({
  name: singleLine.max(IMAGE_STYLE_LENGTHS.name),
  purpose: singleLine.max(IMAGE_STYLE_LENGTHS.purpose),
  prompt: z
    .string()
    .max(IMAGE_STYLE_LENGTHS.prompt)
    .refine((value) => value.trim() !== "" && !value.includes("\0")),
  isDefault: z.literal(true).optional(),
});
export type ImageStyleSnippet = z.infer<typeof imageStyleSnippetSchema>;

export const imageStyleSnippetsSchema = z
  .array(imageStyleSnippetSchema)
  .max(IMAGE_STYLE_LIMIT)
  .refine((entries) => entries.filter((entry) => entry.isDefault).length <= 1)
  .refine((entries) => new Set(entries.map(({ name }) => imageStyleNameKey(name))).size === entries.length);
