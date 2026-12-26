export interface GeminiImageReference {
  mimeType: string;
  data: string;
}

export type GeminiImagePromptPart = { inlineData: { mimeType: string; data: string } } | string;

export function buildGeminiImageConfig(model: string, aspectRatio: string, playfulInteraction = false) {
  if (playfulInteraction && (model === "gemini-3.1-flash-image" || model === "gemini-3.1-flash-image-preview"))
    return { aspectRatio, imageSize: "512" };
  return { aspectRatio };
}

// Reference images must be sent as inlineData parts in the PartListUnion because there is no media field and omitted
// parts are silently ignored.
export function buildGeminiImagePromptParts(
  prompt: string,
  referenceImages: readonly GeminiImageReference[] = [],
): GeminiImagePromptPart[] {
  return [...referenceImages.map((image) => ({ inlineData: { mimeType: image.mimeType, data: image.data } })), prompt];
}
