import type { TomoriState } from "@/types/db/schema";
import type { ContextPart, MediaDescriptor, StructuredContextItem } from "@/types/misc/context";
import { getOpenRouterCapabilities, isOpenRouterCapabilityCacheReady } from "@/utils/cache/openrouterCapabilityCache";
import { log } from "@/utils/misc/logger";
import { createToolPromptMacroResolverForState } from "@/utils/tools/toolPromptMacros";

interface MediaCapabilities {
  seesImages: boolean;
  seesVideos: boolean;
}

// Tool macros expand per attempt before filling {media_label} and {image_description}, because those carry
// user-controlled filenames.
const BLIND_IMAGE_WITH_VISION_TOOL_TEMPLATE =
  "[System: This message ({media_label}) contains {image_description}. Do not guess the image contents.{{if tool:analyze_image}} Use the {image_analysis_tool} tool with this media ID only if the user explicitly asks about the image or if unseen visual details are necessary to answer correctly.{{/if}} The media ID can also be used with tools that accept media references.]";

export async function resolveMediaForModel(
  contextItems: StructuredContextItem[],
  tomoriState: TomoriState,
  deliberateToolAllowedNames?: readonly string[],
): Promise<StructuredContextItem[]> {
  const toolPromptMacroResolver = createToolPromptMacroResolverForState(tomoriState, deliberateToolAllowedNames);
  const capabilities = resolveEffectiveMediaCapabilities(tomoriState);
  const hasVisionTool = !!tomoriState.vision_llm && !capabilities.seesImages;
  const resolvedItems: StructuredContextItem[] = [];

  for (const item of contextItems) {
    const descriptors = item.mediaDescriptors?.filter((descriptor) => !descriptor.isEmoji) ?? [];
    const originalParts = cloneParts(item.parts);
    const baseItem = withoutMediaDescriptors(item, originalParts);

    if (descriptors.length === 0) {
      resolvedItems.push(baseItem);
      continue;
    }

    const { mediaParts, systemParts } = await resolveItemMedia({
      descriptors,
      tomoriState,
      capabilities,
      hasVisionTool,
      expandToolMacros: (text) => toolPromptMacroResolver.expand(text),
      messageId: item.messageId,
    });

    if (item.role === "model") {
      if (systemParts.length > 0) {
        resolvedItems.push({
          ...baseItem,
          role: "user",
          parts: systemParts,
        });
      }

      const modelParts = [...mediaParts, ...originalParts];
      if (modelParts.length > 0) {
        resolvedItems.push({
          ...baseItem,
          parts: modelParts,
        });
      }
      continue;
    }

    const resolvedParts = [...mediaParts, ...systemParts, ...originalParts];
    if (resolvedParts.length > 0) {
      resolvedItems.push({
        ...baseItem,
        parts: resolvedParts,
      });
    }
  }

  return resolvedItems;
}

async function resolveItemMedia(params: {
  descriptors: MediaDescriptor[];
  tomoriState: TomoriState;
  capabilities: MediaCapabilities;
  hasVisionTool: boolean;
  expandToolMacros: (text: string) => Promise<string>;
  messageId?: string;
}): Promise<{ mediaParts: ContextPart[]; systemParts: ContextPart[] }> {
  const mediaParts: ContextPart[] = [];
  const systemParts: ContextPart[] = [];
  const outsideWindow = params.descriptors.filter((descriptor) => !descriptor.withinWindow);

  if (outsideWindow.length > 0) {
    systemParts.push(resolveOutsideWindowNotice(outsideWindow, params.capabilities));
    return { mediaParts, systemParts };
  }

  const imageDescriptors = params.descriptors.filter((descriptor) => descriptor.kind === "image");
  if (imageDescriptors.length > 0) {
    if (params.capabilities.seesImages) {
      mediaParts.push(...materializeImageParts(imageDescriptors, params.messageId));
    } else {
      systemParts.push({
        type: "text",
        text: params.hasVisionTool
          ? (await params.expandToolMacros(BLIND_IMAGE_WITH_VISION_TOOL_TEMPLATE))
              .replace("{media_label}", () => buildMediaIdLabel(imageDescriptors))
              .replace("{image_description}", () => buildImageDescription(imageDescriptors))
          : `[System: This message (${buildMediaIdLabel(imageDescriptors)}) contains ${buildImageDescription(imageDescriptors)}. Current model cannot see images, please do not describe or claim to see the image contents. If you need to see images, tell the user to setup \`/model vision\` or to use a different model with the "vision" capability. The media ID can still be used with tools that accept media references.]`,
      });
      log.info(
        `Images skipped for message ${params.messageId ?? imageDescriptors[0]?.mediaId ?? "unknown"} - model does not support images (visionTool=${params.hasVisionTool})`,
      );
    }
  }

  const videoDescriptors = params.descriptors.filter((descriptor) => descriptor.kind === "video");
  if (videoDescriptors.length > 0) {
    if (params.capabilities.seesVideos) {
      mediaParts.push(...materializeVideoParts(videoDescriptors, params.messageId));
    } else {
      systemParts.push({
        type: "text",
        text: `[System: This message (${buildMediaIdLabel(videoDescriptors)}) contains ${buildVideoDescription(videoDescriptors)}. Current model cannot see videos, please do not describe or claim to see the video contents. The media ID can still be used with tools that accept media references.]`,
      });
      log.info(
        `Videos skipped for message ${params.messageId ?? videoDescriptors[0]?.mediaId ?? "unknown"} - model does not support videos`,
      );
    }
  }

  return { mediaParts, systemParts };
}

function resolveOutsideWindowNotice(descriptors: MediaDescriptor[], capabilities: MediaCapabilities): ContextPart {
  const description = buildMediaDescriptionFromDescriptors(descriptors);
  const viewableOutsideWindow = descriptors.some((descriptor) =>
    descriptor.kind === "image" ? capabilities.seesImages : capabilities.seesVideos,
  );

  // Replying re-attaches a referenced message's media to the reply itself, which is always
  // inside the window, so it is the only way back to media this far up the history.
  if (viewableOutsideWindow) {
    return {
      type: "text",
      text: `[System: This message (${buildMediaIdLabel(descriptors)}) contained ${description}, but it is outside the current media context window. Ask the user to reply to that message if you need to see it. The media ID can still be used with tools that accept media references.]`,
    };
  }

  return {
    type: "text",
    text: `[System: This message (${buildMediaIdLabel(descriptors)}) contained ${description}, but it is outside the current media context window and cannot be viewed by the current model. The media ID can still be used with tools that accept media references.]`,
  };
}

function resolveEffectiveMediaCapabilities(tomoriState: TomoriState): MediaCapabilities {
  const baseCapabilities = {
    seesImages: tomoriState.llm.sees_images,
    seesVideos: tomoriState.llm.sees_videos,
  };

  if (
    tomoriState.llm.llm_provider !== "openrouter" ||
    tomoriState.llm.llm_codename === "other-model" ||
    !isOpenRouterCapabilityCacheReady()
  ) {
    return baseCapabilities;
  }

  const apiCapabilities = getOpenRouterCapabilities(tomoriState.llm.llm_codename);
  if (!apiCapabilities) {
    return baseCapabilities;
  }

  return {
    seesImages: apiCapabilities.seesImages,
    seesVideos: apiCapabilities.seesVideos,
  };
}

function materializeImageParts(descriptors: MediaDescriptor[], messageId: string | undefined): ContextPart[] {
  const parts: ContextPart[] = [];
  for (const descriptor of descriptors) {
    if (!descriptor.mimeType) {
      log.warn(
        `Skipping image attachment due to missing mimeType: ${descriptor.filename ?? "unknown"} from message ${messageId ?? descriptor.mediaId}`,
      );
      continue;
    }

    if (descriptor.imageIndex && (descriptors.length > 1 || descriptor.imageIndex > 1)) {
      parts.push({ type: "text", text: `[${descriptor.mediaId} index ${descriptor.imageIndex}]` });
    }
    parts.push({
      type: "image",
      uri: descriptor.uri,
      mimeType: descriptor.mimeType,
      ...(descriptor.fallbackUri && { fallbackUri: descriptor.fallbackUri }),
    });
  }
  return parts;
}

function materializeVideoParts(descriptors: MediaDescriptor[], messageId: string | undefined): ContextPart[] {
  const parts: ContextPart[] = [];
  for (const descriptor of descriptors) {
    if (!descriptor.mimeType) {
      log.warn(
        `Skipping video attachment due to missing mimeType: ${descriptor.filename ?? "unknown"} from message ${messageId ?? descriptor.mediaId}`,
      );
      continue;
    }

    parts.push({
      type: "video",
      uri: descriptor.uri,
      mimeType: descriptor.mimeType,
      isYouTubeLink: descriptor.isYouTubeLink,
    });
  }
  return parts;
}

function buildImageDescription(descriptors: MediaDescriptor[]): string {
  const imageCount = descriptors.length;
  const hasGif = descriptors.some(isGifDescriptor);
  if (hasGif && imageCount === 1) return "a GIF";
  if (hasGif) return `${imageCount} images (including GIF)`;
  return imageCount === 1 ? "an image" : `${imageCount} images`;
}

function buildVideoDescription(descriptors: MediaDescriptor[]): string {
  return descriptors.length === 1 ? "a video" : `${descriptors.length} videos`;
}

function buildMediaIdLabel(descriptors: MediaDescriptor[]): string {
  const mediaIds = Array.from(new Set(descriptors.map((descriptor) => descriptor.mediaId).filter(Boolean)));
  if (mediaIds.length === 0) return "ID: unknown";
  return mediaIds.length === 1 ? `ID: ${mediaIds[0]}` : `IDs: ${mediaIds.join(", ")}`;
}

function buildMediaDescriptionFromDescriptors(descriptors: MediaDescriptor[]): string {
  const imageDescriptors = descriptors.filter((descriptor) => descriptor.kind === "image");
  const videoDescriptors = descriptors.filter((descriptor) => descriptor.kind === "video");
  const hasGif = imageDescriptors.some(isGifDescriptor);
  const mediaParts: string[] = [];

  if (imageDescriptors.length > 0) {
    if (hasGif && imageDescriptors.length === 1) {
      mediaParts.push("1 GIF");
    } else if (hasGif) {
      mediaParts.push(`${imageDescriptors.length} image${imageDescriptors.length > 1 ? "s" : ""} (including GIF)`);
    } else {
      mediaParts.push(`${imageDescriptors.length} image${imageDescriptors.length > 1 ? "s" : ""}`);
    }
  }

  if (videoDescriptors.length > 0) {
    mediaParts.push(`${videoDescriptors.length} video${videoDescriptors.length > 1 ? "s" : ""}`);
  }

  return mediaParts.join(" and ");
}

function isGifDescriptor(descriptor: MediaDescriptor): boolean {
  return descriptor.mimeType?.includes("gif") || descriptor.filename?.toLowerCase().endsWith(".gif") || false;
}

function cloneParts(parts: ContextPart[]): ContextPart[] {
  return parts.map((part) => ({ ...part }));
}

function withoutMediaDescriptors(item: StructuredContextItem, parts: ContextPart[]): StructuredContextItem {
  const { mediaDescriptors: _mediaDescriptors, ...rest } = item;
  return { ...rest, parts };
}
