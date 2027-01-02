import type { TomoriState } from "@/types/db/schema";
import type { ContextPart, MediaDescriptor, StructuredContextItem } from "@/types/misc/context";
import type { StreamingContext } from "@/types/tool/interfaces";
import { resolveEffectiveMediaCapabilities } from "@/utils/provider/mediaCapabilities";
import { log } from "@/utils/misc/logger";
import { createToolPromptMacroResolverForState } from "@/utils/tools/toolPromptMacros";
import { CACHEABLE_PREFIX_END, type PromptLayoutItem } from "./promptLayout";

type MediaCapabilities = Record<MediaDescriptor["kind"], boolean>;

const STICKER_REMINDER =
  "{{if tool:select_sticker_for_response}}You can send stickers too with {sticker_tool} whenever one fits the moment.{{/if}}";
const IMAGE_ANALYSIS_GUIDANCE =
  "{{if tool:analyze_image}}Use {image_analysis_tool} with the media ID only if the user asks about the image or unseen visual details are necessary to answer correctly.{{/if}}";
const mediaList = new Intl.ListFormat("en");

export async function resolveMediaForModel(
  contextItems: StructuredContextItem[],
  tomoriState: TomoriState,
  deliberateToolAllowedNames?: readonly string[],
  streamContext?: StreamingContext,
): Promise<StructuredContextItem[]> {
  const tools = createToolPromptMacroResolverForState(tomoriState, deliberateToolAllowedNames, streamContext);
  const { seesImages, seesVideos } = resolveEffectiveMediaCapabilities(tomoriState.llm.llm_provider, tomoriState.llm);
  const capabilities = { image: seesImages, video: seesVideos };
  const motionIndices = new Map<string, number>();
  let viewer: string | undefined;
  const resolvedItems: StructuredContextItem[] = [];
  let stickerReminder: string | undefined;
  let imageGuidance: string | undefined;

  for (const { mediaDescriptors = [], linkedStickerNames = [], mediaDetails, ...item } of contextItems) {
    const original: PromptLayoutItem = { ...item, parts: item.parts.map((part) => ({ ...part })) };
    const hasStickers = linkedStickerNames.length > 0 || mediaDescriptors.some((media) => media.stickerName);
    if (hasStickers) stickerReminder ??= await tools.expand(STICKER_REMINDER);
    const reminder = hasStickers ? stickerReminder : undefined;
    if (!mediaDescriptors.length && !reminder && !mediaDetails) {
      resolvedItems.push(original);
      continue;
    }

    const sentences: string[] = [];
    const images = mediaDescriptors.filter((media) => media.kind === "image");
    const indexed = images.length > 1 || (images[0]?.imageIndex ?? 0) > 1;
    const sources = Map.groupBy(mediaDescriptors, (media) => `${media.source.kind}:${media.mediaId}`);
    for (const group of sources.values()) {
      sentences.push(describeSource(group, indexed, !!reminder, capabilities));
    }
    if (reminder) {
      for (const name of linkedStickerNames) sentences.push(`The link is the sticker ${JSON.stringify(name)}.`);
      sentences.push(reminder);
    }

    const available = mediaDescriptors.filter((media) => media.withinWindow && !media.omitted);
    const motion: NonNullable<StructuredContextItem["motionAttachments"]> = [];
    const visible: MediaDescriptor[] = [];
    let blindImages = false;
    let blindVideos = false;
    for (const media of available) {
      const gif = media.kind === "image" && isGifDescriptor(media);
      if (gif || (media.kind === "video" && !media.isYouTubeLink && !seesVideos)) {
        viewer ??= await tools.expand("{{if tool:process_gif}}{motion_viewer_tool}{{/if}}");
        if (viewer) {
          const { mediaId, kind } = media;
          const index = (motionIndices.get(mediaId) ?? 0) + 1;
          motionIndices.set(mediaId, index);
          const uri = media.fallbackUri ?? media.uri;
          motion.push({ mediaId, kind, uri, index });
          sentences.push(
            `For the ${gif ? "GIF" : "video"}, use ${viewer} with media_id ${mediaId} and attachment_index ${index} to inspect motion.`,
          );
          continue;
        }
        if (gif && seesImages) {
          sentences.push("The GIF frames are unavailable.");
          continue;
        }
      }
      if (capabilities[media.kind]) visible.push(media);
      else if (media.kind === "image") blindImages = true;
      else blindVideos = true;
    }
    if (mediaDescriptors.some((media) => !media.withinWindow)) {
      const viewable = mediaDescriptors.some((media) => capabilities[media.kind]);
      sentences.push(
        "This media is outside the current media context window.",
        viewable ? "Ask the user to reply to that message if you need to see it." : "The current model cannot view it.",
      );
    } else {
      if (blindImages) {
        sentences.push("You cannot see images. Do not guess their contents.");
        imageGuidance ??= tomoriState.vision_llm
          ? await tools.expand(IMAGE_ANALYSIS_GUIDANCE)
          : "If needed, ask the user to set up `/model vision` or use a model with vision.";
        if (imageGuidance) sentences.push(imageGuidance);
      }
      if (blindVideos) sentences.push("You cannot see videos. Do not guess their contents.");
      if (mediaDescriptors.some((media) => media.omitted === "limit")) {
        sentences.push("Do not claim to see images omitted due to the rendered-image limit.");
      }
    }
    if (visible.length < mediaDescriptors.length) {
      sentences.push("You can still use media IDs with tools that accept media references.");
    }
    if (mediaDetails) sentences.push(mediaDetails);

    const mediaParts = materializeMedia(visible, indexed);
    const parts: ContextPart[] = [{ type: "text", text: `[System: ${sentences.join(" ")}]` }, ...mediaParts];
    const references = motion.length ? { motionAttachments: motion } : {};
    if (item.role !== "model") {
      resolvedItems.push({ ...original, ...references, parts: [...parts, ...original.parts] });
      continue;
    }

    const notice: PromptLayoutItem = { ...item, ...references, role: "user", parts, completionText: "" };
    if (original.parts.length === 0) {
      resolvedItems.push(notice);
    } else {
      const [first, last] = mediaParts.length ? [original, notice] : [notice, original];
      delete first[CACHEABLE_PREFIX_END];
      resolvedItems.push(first, last);
    }
  }
  return resolvedItems;
}

function materializeMedia(visible: MediaDescriptor[], indexed: boolean): ContextPart[] {
  const mediaParts: ContextPart[] = [];
  for (const media of visible) {
    if (!media.mimeType) {
      log.warn(`Skipping ${media.kind} with missing MIME type for message ${media.mediaId}`);
      continue;
    }
    if (media.kind === "image") {
      if (indexed) mediaParts.push({ type: "text", text: `[${media.mediaId} index ${media.imageIndex}]` });
      mediaParts.push({
        type: "image",
        uri: media.uri,
        mediaId: media.mediaId,
        mimeType: media.mimeType,
        ...(media.fallbackUri && { fallbackUri: media.fallbackUri }),
      });
    } else {
      mediaParts.push({
        type: "video",
        uri: media.uri,
        mimeType: media.mimeType,
        isYouTubeLink: media.isYouTubeLink,
      });
    }
  }
  return mediaParts;
}

function describeSource(
  group: MediaDescriptor[],
  indexed: boolean,
  showStickers: boolean,
  capabilities: MediaCapabilities,
): string {
  const { source, mediaId, kind } = group[0];
  const subject =
    source.kind === "sender"
      ? `${source.name} sent`
      : source.kind === "reply"
        ? "The message being replied to contained"
        : "The forwarded message contained";
  const summarize =
    group.length > 1 &&
    group.every(
      (media) =>
        media.kind === kind &&
        !media.omitted &&
        !(showStickers && media.stickerName) &&
        (kind === "video" || (capabilities.image && media.withinWindow)),
    );
  if (summarize) {
    const gif = group.some(isGifDescriptor) ? " including a GIF" : "";
    return `${subject} ${group.length} ${kind}s${gif} (${mediaId}).`;
  }
  const entries = group.map((media) => {
    const label =
      showStickers && media.stickerName
        ? `the ${media.kind === "video" ? "video " : ""}sticker ${JSON.stringify(media.stickerName)}`
        : media.kind === "video"
          ? "a video"
          : isGifDescriptor(media)
            ? "a GIF"
            : "an image";
    const index = media.kind === "image" && indexed ? ` index ${media.imageIndex}` : "";
    const omitted =
      media.omitted === "limit" ? ", omitted" : media.omitted === "duplicate" ? ", duplicate omitted" : "";
    return `${label} (${mediaId}${index}${omitted})`;
  });
  return `${subject} ${mediaList.format(entries)}.`;
}

function isGifDescriptor(descriptor: MediaDescriptor): boolean {
  return descriptor.mimeType?.includes("gif") || descriptor.filename?.toLowerCase().endsWith(".gif") || false;
}
