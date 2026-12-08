import { applyPromptLayoutInserts, type PromptLayoutInsert } from "@/utils/text/context/promptLayout";
import type { Client } from "discord.js";
import {
  ContextItemTag,
  type ContextPart,
  type MediaDescriptor,
  type StructuredContextItem,
} from "@/types/misc/context";
import type { AssembledServerConfig, CustomExpressionRow, TomoriState } from "@/types/db/schema";
import { normalizeMessageFetchLimit } from "@/utils/discord/messageFetchLimit";
import { log } from "@/utils/misc/logger";
import { memoryGuard } from "@/utils/security/rateLimiter";
import { applyStableHumanizer } from "@/utils/text/processors/formatters";
import { applyUncensorInputTransforms } from "@/utils/text/uncensor";
import { VERBATIM_TOOL_CALLING_NUDGE, shouldInjectVerbatimToolCallingNudge } from "@/utils/tools/verbatimToolCalling";
import type { MessageIdMap } from "@/utils/text/messageIdMap";
import {
  buildMediaAttributionText,
  formatMessageTimestamp,
  getLastImageOccurrenceIndices,
  getRenderedImageMessageIdsWithinWindow,
  isCountedRenderedImageAttachment,
  collectStickerNames,
  MEDIA_IMAGE_MESSAGE_LIMIT,
  pushDialogueHistoryContextItem,
} from "./history";
import { normalizeCustomEmojisForLlm, splitLeadingSystemBlocks } from "./mentionNormalizer";
import type { MentionConverter } from "./templates";
import type { SimplifiedMessageForContext } from "./types";
import { buildDateSpacer } from "./timeAwareness";

// Tool macros must expand before filling {filename} and {media_id}, because filenames are user-controlled and must
// never be parsed as conditionals or macros.
export const DOCUMENT_HINT_TEMPLATE =
  "[System: A file named `{filename}` is attached (message ID: {media_id}).{{if tool:read_file}} Use {document_tool} with this message ID to read its contents, only if needed.{{else}} Its contents are not available to you right now, so do not guess them.{{/if}}]";

// Sticker names are user-controlled, so {sticker_names} is filled only after tool macros expand.
export const STICKER_HINT_TEMPLATE =
  "[System: This is {sticker_names}. You can send stickers too with {sticker_tool} whenever one fits the moment.]";

export async function appendDialogueHistoryContext(params: {
  contextItems: StructuredContextItem[];
  client: Client;
  guildId: string;
  simplifiedMessageHistory: SimplifiedMessageForContext[];
  botName: string;
  tomoriConfig: AssembledServerConfig;
  tomoriState: TomoriState | null;
  channelContextNote?: { note: string; depth: number } | null;
  reunionNote?: string | null;
  dateSpacerTemplate?: string | null;
  documentHintTemplate: string;
  stickerHint?: { template: string; customExpressions: readonly CustomExpressionRow[] } | null;
  includeTimestamps: boolean;
  isUserImpersonation: boolean;
  impersonatedUserId?: string;
  triggererDiscordId?: string;
  triggererFormattedName: string;
  historyUserLabels?: Map<string, string>;
  historyPersonaMentionLabels?: Map<string, string>;
  messageIdMap?: MessageIdMap;
  uncensorInputOptions: { unicodeSpacesEnabled: boolean; sanitizeEnabled: boolean };
  convertMentions: MentionConverter;
}): Promise<void> {
  const totalMessages = params.simplifiedMessageHistory.length;
  // A depth-anchored note has nowhere to land when the window is shorter than its depth, which a spoken
  // reply's single-turn window routinely is, so the depth is pulled into the window instead of dropped.
  const clampNoteDepth = (depth: number) => Math.min(depth, Math.max(0, totalMessages - 1));
  const configuredMessageFetchLimit = normalizeMessageFetchLimit(params.tomoriConfig.message_fetch_limit);
  const effectiveMediaWindow = Math.min(memoryGuard.getMediaWindow(), configuredMessageFetchLimit);
  const mediaWindowCutoff = totalMessages - effectiveMediaWindow;
  const renderedImageMessageIds = getRenderedImageMessageIdsWithinWindow(
    params.simplifiedMessageHistory,
    mediaWindowCutoff,
  );
  const duplicateImageLastIndex = getLastImageOccurrenceIndices(
    params.simplifiedMessageHistory,
    renderedImageMessageIds,
    mediaWindowCutoff,
  );

  // Persona and channel notes are additive when both are set, whereas the global note runs only as a fallback.
  const personaNoteText = params.tomoriState?.context_note?.trim() || null;
  const channelNoteText = params.channelContextNote?.note?.trim() || null;

  const activeNotes: PromptLayoutInsert[] = [];
  const noteInsert = (tag: PromptLayoutInsert["tag"], text: string, depth?: number): PromptLayoutInsert => ({
    tag,
    depth,
    items: [
      {
        role: "user",
        parts: [{ type: "text", text: `[System: ${text}]` }],
        metadataTag: ContextItemTag.CONTEXT_NOTE_INJECTION,
        messageId: "context_note_injection",
      },
    ],
  });
  const savedNoteInsert = async (tag: PromptLayoutInsert["tag"], text: string, depth: number) =>
    noteInsert(
      tag,
      await params.convertMentions(
        text,
        params.client,
        params.guildId,
        undefined,
        params.botName,
        params.tomoriConfig.personal_memories_enabled,
        undefined,
        "user-reference",
      ),
      depth,
    );

  if (personaNoteText) {
    const depth = clampNoteDepth(params.tomoriState?.context_note_depth ?? 0);
    activeNotes.push(await savedNoteInsert("persona_note", personaNoteText, depth));
  }
  if (channelNoteText) {
    const depth = clampNoteDepth(params.channelContextNote?.depth ?? 0);
    activeNotes.push(await savedNoteInsert("channel_note", channelNoteText, depth));
  }
  if (activeNotes.length === 0) {
    const globalNoteText = params.tomoriConfig.context_note?.trim() || null;
    if (globalNoteText) {
      const depth = clampNoteDepth(params.tomoriConfig.context_note_depth ?? 0);
      activeNotes.push(await savedNoteInsert("global_note", globalNoteText, depth));
    }
  }
  if (shouldInjectVerbatimToolCallingNudge(params.tomoriState)) {
    activeNotes.push(noteInsert("verbatim_nudge", VERBATIM_TOOL_CALLING_NUDGE));
  }
  // Sits above the newest messages instead of at the triggering prompt so it reads as background, not an override.
  const reunionNoteText = params.reunionNote?.trim();
  if (reunionNoteText) {
    activeNotes.push(noteInsert("reunion_note", reunionNoteText));
  }

  const botNameLower = params.botName.toLowerCase();
  let previousCreatedAt: number | undefined;
  for (const [index, msg] of params.simplifiedMessageHistory.entries()) {
    const isPersonaMessage = msg.authorType === "persona" && !!msg.personaName;
    const isCurrentPersonaMessage = isPersonaMessage && msg.personaName?.toLowerCase() === botNameLower;
    const role =
      params.isUserImpersonation && msg.authorType === "user" && msg.authorId === params.impersonatedUserId
        ? "model"
        : params.isUserImpersonation || !isCurrentPersonaMessage
          ? "user"
          : "model";
    const sender: StructuredContextItem["sender"] = msg.isSystemNotice
      ? undefined
      : {
          id: String(msg.authorPersonaId ?? msg.authorId),
          name: msg.personaName ?? msg.authorName,
          type: msg.authorType,
        };

    if (params.dateSpacerTemplate && previousCreatedAt !== undefined && msg.createdAt !== undefined) {
      const spacer = buildDateSpacer(
        previousCreatedAt,
        msg.createdAt,
        params.tomoriConfig.timezone_offset,
        params.dateSpacerTemplate,
      );
      if (spacer) {
        pushDialogueHistoryContextItem(
          params.contextItems,
          "user",
          [{ type: "text", text: spacer }],
          `date_spacer_${msg.id}`,
        );
      }
    }
    if (msg.createdAt !== undefined) previousCreatedAt = msg.createdAt;

    applyPromptLayoutInserts(params.contextItems, activeNotes, { index, total: totalMessages });

    const parts: ContextPart[] = [];
    const completionParts: ContextPart[] = [];
    const detachedSystemParts: ContextPart[] = [];
    const mediaDescriptors: MediaDescriptor[] = [];
    const isWithinMediaWindow = index >= mediaWindowCutoff;
    const hasNonEmojiImages = msg.imageAttachments.some((attachment) => !attachment.isEmoji);
    const hasVideos = msg.videoAttachments.length > 0;
    const hasSignificantMedia = hasNonEmojiImages || hasVideos;

    const mediaIdHintAdded = appendMediaDescriptors({
      ...params,
      msg,
      index,
      mediaDescriptors,
      detachedSystemParts,
      isWithinMediaWindow,
      hasNonEmojiImages,
      hasVideos,
      renderedImageMessageIds,
      duplicateImageLastIndex,
      mediaWindowCutoff,
    });

    const mediaAttributionHint =
      hasSignificantMedia && !mediaIdHintAdded
        ? await buildMediaAttributionHint({ ...params, msg, hasNonEmojiImages, hasVideos })
        : null;

    await appendTextParts({
      ...params,
      msg,
      role,
      parts,
      detachedSystemParts,
      completionParts,
      hasMediaDescriptors: mediaDescriptors.length > 0,
      mediaAttributionHint,
    });
    appendStickerHintPart({ ...params, msg, parts });
    appendDocumentHintParts({ ...params, msg, parts });
    const firstItemIndex = params.contextItems.length;

    if (role === "user" && (parts.length > 0 || detachedSystemParts.length > 0 || mediaDescriptors.length > 0)) {
      pushDialogueHistoryContextItem(
        params.contextItems,
        "user",
        [...detachedSystemParts, ...parts],
        msg.id,
        undefined,
        sender,
        mediaDescriptors,
        msg.combinedMessageIds,
      );
    } else {
      pushDialogueHistoryContextItem(
        params.contextItems,
        "user",
        detachedSystemParts,
        msg.id,
        undefined,
        sender,
        undefined,
        msg.combinedMessageIds,
      );
      pushDialogueHistoryContextItem(
        params.contextItems,
        role,
        parts,
        msg.id,
        undefined,
        sender,
        mediaDescriptors,
        msg.combinedMessageIds,
      );
    }
    for (const item of params.contextItems.slice(firstItemIndex)) {
      if (item.parts === parts || item.role === role) {
        item.completionText = completionParts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n");
      }
    }
  }

  applyPromptLayoutInserts(params.contextItems, activeNotes, {
    index: totalMessages,
    total: totalMessages,
    flush: true,
  });
}

export function sliceToRecentSpeakerTurns(
  messages: SimplifiedMessageForContext[],
  turns: number,
): SimplifiedMessageForContext[] {
  if (messages.length < 2 || turns < 1) return messages;
  const speakerOf = (message: SimplifiedMessageForContext) => String(message.authorPersonaId ?? message.authorId);
  const starts: number[] = [];
  for (let index = 0; index < messages.length; index++) {
    if (index === 0 || speakerOf(messages[index]) !== speakerOf(messages[index - 1])) starts.push(index);
  }
  if (starts.length <= turns) return messages;
  return messages.slice(starts[starts.length - turns]);
}

function appendStickerHintPart(params: {
  msg: SimplifiedMessageForContext;
  parts: ContextPart[];
  stickerHint?: Parameters<typeof appendDialogueHistoryContext>[0]["stickerHint"];
}): void {
  if (!params.stickerHint) return;
  const names = collectStickerNames(params.msg, params.stickerHint.customExpressions);
  if (names.length === 0) return;
  const quoted = names.map((name) => `"${name}"`).join(", ");
  const label = names.length === 1 ? `the sticker ${quoted}` : `the stickers ${quoted}`;
  params.parts.push({ type: "text", text: params.stickerHint.template.replace("{sticker_names}", () => label) });
}

function appendDocumentHintParts(params: {
  msg: SimplifiedMessageForContext;
  parts: ContextPart[];
  documentHintTemplate: string;
  messageIdMap?: MessageIdMap;
}): void {
  for (const document of params.msg.documentAttachments ?? []) {
    const sourceMessageId = document.sourceMessageId ?? params.msg.id;
    const mediaId = params.messageIdMap?.register(sourceMessageId, "media") ?? sourceMessageId;
    params.parts.push({
      type: "text",
      text: params.documentHintTemplate
        .replace("{media_id}", () => mediaId)
        .replace("{filename}", () => document.filename),
    });
  }
}

function appendMediaDescriptors(
  params: Parameters<typeof appendDialogueHistoryContext>[0] & {
    msg: SimplifiedMessageForContext;
    index: number;
    mediaDescriptors: MediaDescriptor[];
    detachedSystemParts: ContextPart[];
    isWithinMediaWindow: boolean;
    hasNonEmojiImages: boolean;
    hasVideos: boolean;
    renderedImageMessageIds: Set<string>;
    duplicateImageLastIndex: Map<string, number>;
    mediaWindowCutoff: number;
  },
): boolean {
  if (!params.isWithinMediaWindow) {
    for (const attachment of params.msg.imageAttachments) {
      if (attachment.isEmoji) continue;
      const mediaId = registerAttachmentMediaId(params, attachment.sourceMessageId);
      params.mediaDescriptors.push({
        kind: "image",
        uri: attachment.proxyUrl,
        mimeType: attachment.mimeType,
        ...(attachment.url !== attachment.proxyUrl && { fallbackUri: attachment.url }),
        mediaId,
        withinWindow: false,
        filename: attachment.filename,
      });
    }
    for (const attachment of params.msg.videoAttachments) {
      const mediaId = registerAttachmentMediaId(params, attachment.sourceMessageId);
      params.mediaDescriptors.push({
        kind: "video",
        uri: attachment.isYouTubeLink ? attachment.url : attachment.proxyUrl,
        mimeType: attachment.mimeType,
        mediaId,
        withinWindow: false,
        isYouTubeLink: attachment.isYouTubeLink,
        filename: attachment.filename,
      });
    }
    return params.mediaDescriptors.length > 0;
  }

  appendImageDescriptors(params);
  appendVideoDescriptors(params);
  return false;
}

function appendImageDescriptors(params: Parameters<typeof appendMediaDescriptors>[0]): void {
  if (params.msg.imageAttachments.length === 0) return;

  const hasCountedImages = params.msg.imageAttachments.some(isCountedRenderedImageAttachment);
  const shouldRenderCountedImages = !hasCountedImages || params.renderedImageMessageIds.has(params.msg.id);
  let skippedCountedImageCount = 0;
  let skippedDuplicateImageCount = 0;

  for (const attachment of params.msg.imageAttachments) {
    if (attachment.isEmoji) continue;

    const countsTowardRenderedImageLimit = isCountedRenderedImageAttachment(attachment);
    if (countsTowardRenderedImageLimit && !shouldRenderCountedImages) {
      skippedCountedImageCount++;
      continue;
    }

    const lastIndex = params.duplicateImageLastIndex.get(attachment.proxyUrl);
    if (lastIndex !== undefined && countsTowardRenderedImageLimit && lastIndex !== params.index) {
      skippedDuplicateImageCount++;
      continue;
    }

    const mediaId = registerAttachmentMediaId(params, attachment.sourceMessageId);
    params.mediaDescriptors.push({
      kind: "image",
      uri: attachment.proxyUrl,
      mimeType: attachment.mimeType,
      ...(attachment.url !== attachment.proxyUrl && { fallbackUri: attachment.url }),
      mediaId,
      withinWindow: true,
      filename: attachment.filename,
    });
  }

  if (skippedDuplicateImageCount > 0) {
    log.info(
      `Skipped ${skippedDuplicateImageCount} duplicate image(s) for message ${params.msg.id} - same image rendered in a later message`,
    );
  }
  if (skippedCountedImageCount > 0) {
    const skippedImageDescription =
      skippedCountedImageCount === 1
        ? "1 image omitted due to rendered-image limit. Do not claim to see it."
        : `${skippedCountedImageCount} images omitted due to rendered-image limit. Do not claim to see them.`;
    params.detachedSystemParts.push({ type: "text", text: `[System: ${skippedImageDescription}]` });
    log.info(
      `Skipped ${skippedCountedImageCount} counted image(s) for message ${params.msg.id} due to MEDIA_IMAGE_MESSAGE_LIMIT=${MEDIA_IMAGE_MESSAGE_LIMIT}`,
    );
  }
}

function appendVideoDescriptors(params: Parameters<typeof appendMediaDescriptors>[0]): void {
  if (params.msg.videoAttachments.length === 0) return;

  for (const attachment of params.msg.videoAttachments) {
    const mediaId = registerAttachmentMediaId(params, attachment.sourceMessageId);
    params.mediaDescriptors.push({
      kind: "video",
      uri: attachment.isYouTubeLink ? attachment.url : attachment.proxyUrl,
      mimeType: attachment.mimeType,
      mediaId,
      withinWindow: true,
      isYouTubeLink: attachment.isYouTubeLink,
      filename: attachment.filename,
    });
  }
}

function registerAttachmentMediaId(
  params: Parameters<typeof appendMediaDescriptors>[0],
  sourceMessageId?: string,
): string {
  const resolvedMessageId = sourceMessageId ?? params.msg.id;
  return params.messageIdMap?.register(resolvedMessageId, "media") ?? resolvedMessageId;
}

async function buildMediaAttributionHint(
  params: Parameters<typeof appendDialogueHistoryContext>[0] & {
    msg: SimplifiedMessageForContext;
    hasNonEmojiImages: boolean;
    hasVideos: boolean;
  },
): Promise<string> {
  const mediaMessageIds = [
    ...new Set([
      ...params.msg.imageAttachments
        .filter((attachment) => !attachment.isEmoji)
        .map((attachment) => attachment.sourceMessageId ?? params.msg.id),
      ...params.msg.videoAttachments.map((attachment) => attachment.sourceMessageId ?? params.msg.id),
    ]),
  ];
  const nonEmojiImageCount = params.msg.imageAttachments.filter((attachment) => !attachment.isEmoji).length;
  const videoCount = params.msg.videoAttachments.length;
  const totalMediaCount = nonEmojiImageCount + videoCount;
  const mediaWord =
    nonEmojiImageCount > 0 && videoCount === 0
      ? nonEmojiImageCount === 1
        ? "image"
        : "images"
      : videoCount > 0 && nonEmojiImageCount === 0
        ? videoCount === 1
          ? "video"
          : "videos"
        : "media files";
  const idLabel = mediaMessageIds.length === 1 ? "Media ID" : "Media IDs";
  const idList = mediaMessageIds.map((id) => params.messageIdMap?.register(id, "media") ?? id).join(", ");
  const thisOrThese = totalMediaCount === 1 ? "This" : "These";
  const wasSent = totalMediaCount === 1 ? "was" : "were";

  // Branch on source kind first because forwarded media registers the wrapper ID and would pass includes() below.
  if (params.msg.remoteMediaSourceKind === "forwarded") {
    return `[System: ${thisOrThese} ${mediaWord} (${idLabel}: ${idList}) ${wasSent} attached to the forwarded message described above]`;
  }

  if (!mediaMessageIds.includes(params.msg.id)) {
    return `[System: ${thisOrThese} ${mediaWord} (${idLabel}: ${idList}) ${wasSent} included in the message being replied to]`;
  }

  const resolvedHintAuthorName = await params.convertMentions(
    params.msg.authorName,
    params.client,
    params.guildId,
    params.msg.authorName,
    params.botName,
    params.tomoriConfig.personal_memories_enabled,
  );
  return `[System: ${thisOrThese} ${mediaWord} (${idLabel}: ${idList}) ${wasSent} sent by ${resolvedHintAuthorName}]`;
}

async function appendTextParts(
  params: Parameters<typeof appendDialogueHistoryContext>[0] & {
    msg: SimplifiedMessageForContext;
    role: "user" | "model";
    parts: ContextPart[];
    detachedSystemParts: ContextPart[];
    completionParts: ContextPart[];
    hasMediaDescriptors: boolean;
    mediaAttributionHint: string | null;
  },
): Promise<void> {
  const authorLabel =
    params.msg.authorType === "user"
      ? (params.historyUserLabels?.get(params.msg.authorId) ??
        (params.triggererDiscordId === params.msg.authorId && params.triggererFormattedName
          ? params.triggererFormattedName
          : params.msg.authorName))
      : params.msg.authorName;

  if (params.msg.content) {
    let normalizedContent = normalizeCustomEmojisForLlm(params.msg.content);
    let completionContent = normalizeCustomEmojisForLlm(params.msg.completionContent ?? params.msg.content);
    if (params.msg.authorPersonaLineageId != null && params.historyPersonaMentionLabels) {
      normalizedContent = normalizedContent.replace(/<@!?(\d+)>/gu, (mention, targetId: string) => {
        return params.historyPersonaMentionLabels?.get(`${params.msg.authorPersonaLineageId}:${targetId}`) ?? mention;
      });
      completionContent = completionContent.replace(/<@!?(\d+)>/gu, (mention, targetId: string) => {
        return params.historyPersonaMentionLabels?.get(`${params.msg.authorPersonaLineageId}:${targetId}`) ?? mention;
      });
    }

    // Resolve identity macros on the authored speaker label before joining so raw message bodies can preserve macros.
    const resolvedAuthorLabel = await params.convertMentions(
      authorLabel,
      params.client,
      params.guildId,
      authorLabel,
      params.botName,
      params.tomoriConfig.personal_memories_enabled,
      undefined,
      "resolve",
    );

    let processedContent: string;
    if (normalizedContent.startsWith("[System:")) {
      const { leadingSystemBlocks, remainingContent } = splitLeadingSystemBlocks(normalizedContent);
      processedContent =
        leadingSystemBlocks.length > 0 && remainingContent
          ? `${leadingSystemBlocks.join("\n")}\n${resolvedAuthorLabel}: ${remainingContent}`
          : normalizedContent;
    } else {
      processedContent = `${resolvedAuthorLabel}: ${normalizedContent}`;
    }

    if (params.role === "model") {
      // Stable humanizer avoids re-rolling random noise on delivered turns so rebuilt history prefixes stay cacheable.
      processedContent = applyStableHumanizer(processedContent, params.tomoriConfig);
    }
    // Preserve identity macros while resolving mentions so message bodies containing "{bot}" or "{char}" stay literal.
    processedContent = await params.convertMentions(
      processedContent,
      params.client,
      params.guildId,
      params.msg.authorName,
      params.botName,
      params.tomoriConfig.personal_memories_enabled,
      undefined,
      "preserve",
    );
    if (!processedContent.startsWith("[System:")) {
      processedContent = applyUncensorInputTransforms(processedContent, params.uncensorInputOptions);
    }
    const completionText = await params.convertMentions(
      completionContent
        ? params.msg.completionSpeaker === false
          ? completionContent
          : `${resolvedAuthorLabel}: ${completionContent}`
        : "",
      params.client,
      params.guildId,
      params.msg.authorName,
      params.botName,
      params.tomoriConfig.personal_memories_enabled,
      undefined,
      "preserve",
    );
    params.completionParts.push({ type: "text", text: completionText });
    if (params.mediaAttributionHint) processedContent += `\n${params.mediaAttributionHint}`;
    params.parts.push({ type: "text", text: processedContent });
    if (params.includeTimestamps && params.msg.createdAt) {
      params.parts.push({ type: "text", text: formatMessageTimestamp(params.msg.createdAt) });
    }
  } else if (params.parts.length > 0 || params.detachedSystemParts.length > 0 || params.hasMediaDescriptors) {
    if (params.mediaAttributionHint) {
      params.parts.push({ type: "text", text: params.mediaAttributionHint });
      return;
    }

    params.parts.push({
      type: "text",
      text: await params.convertMentions(
        buildMediaAttributionText(params.msg, authorLabel),
        params.client,
        params.guildId,
        authorLabel,
        params.botName,
        params.tomoriConfig.personal_memories_enabled,
      ),
    });
  }
}
