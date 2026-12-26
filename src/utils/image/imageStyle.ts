import { imageStyleNameKey, type ImageStyleSnippet } from "@/types/imageStyleSnippet";
import { configRepository } from "@/utils/db/repositories";
import { log } from "@/utils/misc/logger";

export async function resolveImageStyleSnippet(
  serverId: number,
  name: string,
): Promise<ImageStyleSnippet | { errorKey: string }> {
  const key = imageStyleNameKey(name.trim());
  try {
    const styles = await configRepository.loadImageStyleSnippets(serverId);
    return (
      styles.find((style) => imageStyleNameKey(style.name) === key) ?? {
        errorKey: "tools.generate_image.style_unavailable",
      }
    );
  } catch (error) {
    log.error("Failed to load image style snippets", error, { serverId });
    return { errorKey: "tools.generate_image.style_read_failed" };
  }
}

export function buildStyledImagePrompt(
  prompt: string,
  styleTags: readonly string[],
  inpaint: boolean,
  snippet?: string,
): string {
  const cleanedPrompt = prompt.trim();
  const cleanedStyleTags = styleTags.map((tag) => tag.trim()).filter((tag) => tag.length > 0);
  if (snippet) cleanedStyleTags.push(snippet);
  if (cleanedStyleTags.length === 0) {
    return cleanedPrompt;
  }

  const styleGuidance = cleanedStyleTags.join(", ");
  if (inpaint) {
    return `Image style guidance to preserve/apply where compatible: ${styleGuidance}\n\nLocal edit request: ${cleanedPrompt}`;
  }

  return `Image style guidance: ${styleGuidance}\n\nUser request: ${cleanedPrompt}`;
}
