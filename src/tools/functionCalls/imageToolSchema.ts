import { IMAGE_MODEL_PURPOSE_LENGTH } from "@/utils/provider/providerImageCapabilities";
import { z } from "zod";
import { IMAGE_STYLE_LENGTHS, type ImageStyleSnippet } from "@/types/imageStyleSnippet";
import type { Tool, ToolParameterSchema } from "@/types/tool/interfaces";
import { createToolVariant } from "@/tools/assembly";
import type { ImageToolModel } from "@/tools/functionCalls/generateImageToolCapabilities";
import { generationModelValue } from "@/utils/provider/generationModels";
import {
  type NaiImageReference,
  supportsNaiCjkText,
  supportsNaiPreciseReference,
  usesNaiStructuredPromptFormat,
} from "@/utils/image/naiImageGeneration";

const hostReferenceLimit = z.coerce
  .number()
  .int()
  .nonnegative()
  .optional()
  .catch(undefined)
  .parse(process.env.IMAGE_REFERENCE_MAX_COUNT);

export function imageReferenceLimit(model: ImageToolModel): number {
  return Math.min(hostReferenceLimit ?? Infinity, model.referenceLimit ?? Infinity);
}

const text = z.string().trim().min(1);
const index = z
  .number()
  .int()
  .positive()
  .describe("Image number within the media ID, starting at 1. Defaults to 1.")
  .optional();
const roles = ["character", "style", "outfit"] as const;
const reference = z.strictObject({
  target: text.describe("User or persona name, or media ID such as media_1."),
  source: z
    .enum(["auto", "avatar", "sheet"])
    .describe("Names only. Auto prefers a saved sheet over an avatar.")
    .optional(),
  index,
  role: z
    .enum(roles)
    .describe("Repeat the same target with a different role to copy both. NovelAI defaults to character.")
    .optional(),
});
const character = z.strictObject({
  tags: text.describe("Appearance, outfit, pose and action. Use matching Physical Appearance tags."),
  spoken_text: text.describe("Exact visible dialogue requested for this character.").optional(),
  x: z.enum(["far-left", "left", "center", "right", "far-right"]),
  y: z.enum(["top", "upper", "middle", "lower", "bottom"]),
});
const editModes = ["inpaint", "extend", "outpaint"] as const;
const edit = z.strictObject({
  mode: z.enum(editModes).describe("Replace a region, grow masked content or expand the canvas."),
  media_id: text.describe("Source image media ID."),
  index,
  target: text.describe("Existing region to change, e.g. dress. Required except for outpaint.").optional(),
  preset: z.enum(["small_detail", "tight_recolor", "broad_recolor", "background", "extend"]).optional(),
  direction: z
    .enum(["down", "up", "left", "right", "down_left", "down_right", "up_left", "up_right", "all"])
    .optional(),
  amount: z.enum(["slight", "moderate", "large", "dramatic"]).optional(),
});
export const imageRequest = z.strictObject({
  model: text,
  style_snippet: text.max(IMAGE_STYLE_LENGTHS.name).optional(),
  prompt: text.describe("Scene description or shared NovelAI tags. For edits describe the replacement or new area."),
  nsfw: z.boolean().describe("Send as a Discord spoiler.").optional(),
  aspect_ratio: z.enum(["1:1", "2:3", "3:2", "3:4", "4:3", "4:5", "5:4", "9:16", "16:9", "21:9"]).optional(),
  orientation: z.enum(["portrait", "landscape", "square"]).describe("NovelAI framing.").optional(),
  references: z
    .array(reference)
    .min(1)
    .describe(
      "Ordered image references. Use character prompts for distinct people since NovelAI blends character references.",
    )
    .optional(),
  negative_prompt: text.describe("Exclude these features. Only for models with negatives.").optional(),
  characters: z
    .array(character)
    .min(1)
    .describe("One per visible character for precise placement or dialogue.")
    .optional(),
  artist: text.optional(),
  location: text.optional(),
  edit: edit.optional(),
});
export type ImageRequest = z.infer<typeof imageRequest>;

function supportsMode(model: ImageToolModel, mode: (typeof editModes)[number]) {
  if (mode === "outpaint") return model.outpaint;
  return model.inpaint && (mode !== "extend" || model.kind !== "image-nai");
}

function canReference(model: ImageToolModel, role: (typeof roles)[number]) {
  return model.imageToImage && (model.kind === "image" || supportsNaiPreciseReference(model.name, role));
}

function countValues(values: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return counts;
}

export function imageModelAliases(models: readonly ImageToolModel[]): string[] {
  const names = countValues(models.map(({ name }) => name));
  // Provider IDs keep aliases stable when cached endpoint labels change between schema creation and execution.
  const qualified = models.map((model) =>
    names.get(model.name) === 1 ? model.name : `${model.name}@${model.provider}`,
  );
  const counts = countValues(qualified);
  return models.map((model, index) =>
    counts.get(qualified[index]) === 1 ? qualified[index] : `${model.name}@${generationModelValue(model)}`,
  );
}

function describeModel(model: ImageToolModel, alias: string) {
  const nai = model.kind === "image-nai";
  const limit = imageReferenceLimit(model);
  const capabilities = [
    nai ? "NovelAI tags" : "prose",
    model.textToImage ? "generate" : "",
    model.imageToImage ? (nai ? "precise refs" : "refs via instructions") : "",
    model.imageToImage && Number.isFinite(limit) ? `max ${limit} refs` : "",
    canReference(model, "outfit") ? "outfit" : "",
    model.negativePrompt ? "negatives" : "",
    ...editModes.filter((mode) => supportsMode(model, mode)),
    nai && usesNaiStructuredPromptFormat(model.name)
      ? `text in ${supportsNaiCjkText(model.name) ? "English/Japanese/Chinese" : "English"}`
      : "",
  ].filter(Boolean);
  const purpose = model.purpose.replace(/\s+/g, " ").trim().slice(0, IMAGE_MODEL_PURPOSE_LENGTH);
  const guidance = purpose && purpose !== model.name ? ` ${JSON.stringify(purpose)}` : "";
  return `${alias} (${model.providerLabel}) [${capabilities.join(", ")}]${guidance}`;
}

export function buildGenerateImageToolVariant(
  tool: Tool,
  models: ImageToolModel[],
  styles: readonly Pick<ImageStyleSnippet, "name" | "purpose">[] = [],
): Tool | null {
  if (!models.length) return null;
  const schema = z.toJSONSchema(imageRequest, {
    target: "openapi-3.0",
    override: ({ jsonSchema }) => {
      delete jsonSchema.additionalProperties;
      delete jsonSchema.minLength;
      delete jsonSchema.minItems;
      if (jsonSchema.type === "integer") jsonSchema.type = "number";
      delete jsonSchema.exclusiveMinimum;
      delete jsonSchema.minimum;
      delete jsonSchema.maximum;
    },
  }) as unknown as ToolParameterSchema;
  const props = schema.properties;
  const aliases = imageModelAliases(models);
  props.model = {
    type: "string",
    enum: aliases,
    description: models.map((model, index) => describeModel(model, aliases[index])).join("\n"),
  };
  if (!styles.length) delete props.style_snippet;
  else {
    props.style_snippet = {
      type: "string",
      enum: styles.map(({ name }) => name),
      description: [
        "Choose one saved style when requested or appropriate. Describe only the scene in prompt.",
        ...styles.map(({ name, purpose }) => `${JSON.stringify(name)} = ${JSON.stringify(purpose)}`),
      ].join("\n"),
    };
  }
  if (!models.some((model) => model.negativePrompt)) delete props.negative_prompt;
  if (!models.some((model) => model.kind === "image")) delete props.aspect_ratio;
  if (!models.some((model) => model.kind === "image-nai")) {
    delete props.artist;
    delete props.location;
    delete props.orientation;
    props.prompt.description = "Describe the image or the replacement area for an edit.";
  }
  if (!models.some((model) => model.kind === "image-nai" && usesNaiStructuredPromptFormat(model.name)))
    delete props.characters;
  const allowedRoles = roles.filter((role) => models.some((model) => canReference(model, role)));
  if (!allowedRoles.length) delete props.references;
  else if (props.references.type === "array" && props.references.items.type === "object") {
    props.references.items.properties.role.enum = allowedRoles;
    if (!props.orientation) {
      props.references.description = "Ordered images. Use names for known people and describe the desired changes.";
      props.references.items.properties.role.description =
        "What to copy. Repeat the same image with a different role to copy both.";
    }
  }
  const modes = editModes.filter((mode) => models.some((model) => supportsMode(model, mode)));
  if (!modes.length) delete props.edit;
  else if (props.edit.type === "object") {
    const fields = props.edit.properties;
    fields.mode.enum = modes;
    if (!modes.includes("outpaint")) {
      delete fields.direction;
      delete fields.amount;
    }
    if (!modes.includes("extend")) delete fields.preset;
  }
  return createToolVariant(tool, { parameters: schema });
}

export function unsupportedImageRequest(request: ImageRequest, model: ImageToolModel): string | null {
  const { references, edit } = request;
  if (request.negative_prompt && !model.negativePrompt) return "negative_prompt";
  if (edit) {
    if (!supportsMode(model, edit.mode)) return edit.mode;
    if (model.kind === "image-nai" && request.characters) return "inpaint with character prompts";
    if (references) return "edit with additional references";
    if (edit.mode !== "outpaint" && !edit.target) return "missing edit.target";
    if (edit.mode !== "outpaint" && (edit.amount || edit.direction)) return "outpaint options";
    if ((edit.mode === "outpaint" || model.kind === "image-nai") && edit.preset) return "edit.preset";
  } else if (references) {
    for (const ref of references)
      if (!canReference(model, ref.role ?? "character")) return `${ref.role ?? "image"} reference`;
  } else if (!model.textToImage) return "generation without a source image";
  if (model.kind === "image-nai" && request.characters && !usesNaiStructuredPromptFormat(model.name))
    return "positioned characters";
  if (request.orientation && request.aspect_ratio) return "both orientation and aspect_ratio";
  return null;
}

export function standardImagePrompt(
  request: ImageRequest,
  references: readonly { role?: NaiImageReference["role"] }[] = request.references ?? [],
): string {
  const instructions = [request.prompt];
  if (request.artist) instructions.push(`Art style: ${request.artist}.`);
  if (request.location) instructions.push(`Setting: ${request.location}.`);
  for (const person of request.characters ?? []) {
    instructions.push(
      `At ${person.x}, ${person.y}: ${person.tags}` +
        (person.spoken_text ? `. Show them saying ${JSON.stringify(person.spoken_text)}.` : ""),
    );
  }
  for (const [i, ref] of references.entries()) {
    if (!ref.role) continue;
    const guidance = {
      character: "preserve the character's identity and appearance",
      style: "match only the visual style",
      character_style: "preserve the character and visual style",
      outfit: "replace the subject's outfit with the clothing and accessories shown, keeping the subject's identity",
    };
    instructions.push(`Use image ${i + 1} to ${guidance[ref.role]}.`);
  }
  return instructions.join("\n");
}
