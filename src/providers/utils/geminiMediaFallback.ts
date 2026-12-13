import { ApiError, type Content, type GenerateContentConfig, type GoogleGenAI, type Part } from "@google/genai";
import { createParameterRecovery } from "@/providers/utils/paramDegradation";
import { log } from "@/utils/misc/logger";

type FallbackMedia = "image" | "youtube";

function isImagePart(part: Part): boolean {
  return Boolean(part.inlineData?.mimeType?.startsWith("image/") || part.fileData?.mimeType?.startsWith("image/"));
}

function isYouTubePart(part: Part): boolean {
  const uri = part.fileData?.fileUri;
  if (!part.fileData?.mimeType?.startsWith("video/") || !uri) return false;
  const hostname = URL.parse(uri)?.hostname;
  return hostname === "youtube.com" || hostname === "www.youtube.com" || hostname === "youtu.be";
}

function readRejectedMedia(error: unknown): FallbackMedia | undefined {
  if (!(error instanceof ApiError) || error.status !== 400) return undefined;
  if (error.message.includes("Unable to process input image")) return "image";
  if (error.message.includes("The YouTube video cannot be processed: no supported video format is available")) {
    return "youtube";
  }
  return undefined;
}

function describeImagePart(part: Part): { mimeType?: string; bytes?: number } {
  const data = part.inlineData?.data;
  return {
    mimeType: part.inlineData?.mimeType ?? part.fileData?.mimeType,
    ...(data && { bytes: Buffer.byteLength(data, "base64") }),
  };
}

function replaceMediaPartsWithNotice(
  contents: Content[],
  media: FallbackMedia,
): { contents: Content[]; removed: number } {
  const matches = media === "image" ? isImagePart : isYouTubePart;
  const name = media === "image" ? "attached image" : "YouTube video";
  let removed = 0;
  const replaced = contents.map((content) => {
    const parts = content.parts ?? [];
    const count = parts.filter(matches).length;
    if (count === 0) return content;
    removed += count;
    const kept = parts.filter((part) => !matches(part));
    const label = count === 1 ? `One ${name} was` : `${count} ${name}s were`;
    kept.splice(parts.findIndex(matches), 0, {
      text: `[System: ${label} removed because the model could not process the media. Do not guess or claim to see its contents.]`,
    });
    return { ...content, parts: kept };
  });
  return { contents: replaced, removed };
}

export async function* generateGeminiStreamWithMediaFallback(
  genAI: GoogleGenAI,
  request: { model: string; contents: Content[]; config: GenerateContentConfig },
  options: {
    adapterName: string;
    provider: string;
    apiKey: string;
    channelId: string;
    onFallback?: (contents: Content[], removed: number, media: FallbackMedia) => void;
  },
) {
  const recovery = createParameterRecovery(
    { ...request.config },
    { provider: options.provider, model: request.model, apiKey: options.apiKey },
    new Set(),
  );
  let config = recovery.initialBody;
  let contents = request.contents;
  let committed = false;
  while (true) {
    try {
      const stream = await genAI.models.generateContentStream({ model: request.model, contents, config });
      for await (const chunk of stream) {
        if (!committed) {
          committed = true;
          recovery.commit(config);
        }
        yield chunk;
      }
      return;
    } catch (error) {
      if (committed || !(error instanceof ApiError)) throw error;
      const attempt = recovery.retry(config, { message: error.message, statusCode: error.status });
      if (attempt) {
        log.warn(`${options.adapterName}: Retrying Gemini request`, { label: attempt.label, status: error.status });
        config = attempt.body;
        continue;
      }
      const media = readRejectedMedia(error);
      if (!media || contents !== request.contents) throw error;
      const fallback = replaceMediaPartsWithNotice(request.contents, media);
      if (fallback.removed === 0) throw error;
      options.onFallback?.(fallback.contents, fallback.removed, media);
      const images =
        media === "image"
          ? request.contents.flatMap((content) => (content.parts ?? []).filter(isImagePart).map(describeImagePart))
          : undefined;
      log.warn(
        `${options.adapterName}: Gemini rejected ${media} input. Retrying without ${fallback.removed} part(s)`,
        undefined,
        { metadata: { model: request.model, channelId: options.channelId, status: 400, images } },
        { retain: true },
      );
      log.metric(media === "image" ? "provider_image_strip_retry" : "provider_youtube_strip_retry", {
        provider: options.provider,
        model: request.model,
        removed: fallback.removed,
      });
      contents = fallback.contents;
    }
  }
}
