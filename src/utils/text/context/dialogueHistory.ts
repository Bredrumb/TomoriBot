import { applyPromptLayoutInserts, type PromptLayoutInsert } from "@/utils/text/context/promptLayout";
import type { Client } from "discord.js";
import {
  ContextItemTag,
  type ContextPart,
  type MediaDescriptor,
  type StructuredContextItem,
} from "@/types/misc/context";
import type { AssembledServerConfig, CustomExpressionRow, TomoriState } from "@/types/db/schema";
import { expressionIdFromAttachmentName } from "@/utils/discord/stickerCandidates";
import { normalizeMessageFetchLimit } from "@/utils/discord/messageFetchLimit";
import { log } from "@/utils/misc/logger";
import { memoryGuard } from "@/utils/security/rateLimiter";
import { applyStableHumanizer } from "@/utils/text/processors/formatters";
import { applyUncensorInputTransforms } from "@/utils/text/uncensor";
import { VERBATIM_TOOL_CALLING_NUDGE, shouldInjectVerbatimToolCallingNudge } from "@/utils/tools/verbatimToolCalling";
import { MessageIdMap } from "@/utils/text/messageIdMap";
import {
  formatMessageTimestamp,
  getLastImageOccurrenceIndices,
  getRenderedImageMessageIdsWithinWindow,
  isCountedRenderedImageAttachment,
  MEDIA_IMAGE_MESSAGE_LIMIT,
} from "./history";
import { normalizeCustomEmojisForLlm, splitLeadingSystemBlocks } from "./mentionNormalizer";
import type { MentionConverter } from "./templates";
import type { SimplifiedMessageForContext } from "./types";
import { buildDateSpacer } from "./timeAwareness";

// Tool macros must expand before filling {filename} and {media_id}, because filenames are user-controlled and must
// never be parsed as conditionals or macros.
export const DOCUMENT_HINT_TEMPLATE =
  "[System: A file named `{filename}` is attached ({media_id}).{{if tool:read_file}} Use {document_tool} with this media ID to read its contents, only if needed.{{else}} Its contents are not available to you right now, so do not guess them.{{/if}}]";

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
  stickerContext?: { customExpressions: readonly CustomExpressionRow[] } | null;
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

  const messageIdMap = params.messageIdMap ?? new MessageIdMap();
  const storedStickers = params.stickerContext ? new Map<string, string>() : undefined;
  const linkedStickers = new Map<string, string>();
  for (const expression of params.stickerContext?.customExpressions ?? []) {
    if (expression.delivery_kind === "stored") storedStickers?.set(expression.custom_expression_id, expression.name);
    else if (expression.original_link) linkedStickers.set(expression.original_link, expression.name);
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
        params.contextItems.push({
          role: "user",
          parts: [{ type: "text", text: spacer }],
          messageId: `date_spacer_${msg.id}`,
          metadataTag: ContextItemTag.DIALOGUE_HISTORY,
        });
      }
    }
    if (msg.createdAt !== undefined) previousCreatedAt = msg.createdAt;

    applyPromptLayoutInserts(params.contextItems, activeNotes, { index, total: totalMessages });

    const parts: ContextPart[] = [];
    const authorLabel =
      msg.authorType === "user"
        ? (params.historyUserLabels?.get(msg.authorId) ??
          (params.triggererDiscordId === msg.authorId && params.triggererFormattedName
            ? params.triggererFormattedName
            : msg.authorName))
        : msg.authorName;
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
    const mediaDescriptors = buildMediaDescriptors({
      msg,
      index,
      authorName: resolvedAuthorLabel,
      messageIdMap,
      withinWindow: index >= mediaWindowCutoff,
      renderImages: renderedImageMessageIds.has(msg.id),
      duplicateImageLastIndex,
      storedStickers,
    });
    const linkedStickerNames = new Set<string>();
    if (linkedStickers.size && msg.content) {
      for (const word of msg.content.split(/\s+/u)) {
        const name = linkedStickers.get(word);
        if (name) linkedStickerNames.add(name);
      }
    }
    const completionText = await appendTextParts({ ...params, msg, role, parts, resolvedAuthorLabel });
    appendDocumentHintParts({ ...params, messageIdMap, msg, parts });
    if (parts.length === 0 && mediaDescriptors.length === 0 && !msg.mediaDetails) continue;
    params.contextItems.push({
      role,
      parts,
      completionText,
      metadataTag: ContextItemTag.DIALOGUE_HISTORY,
      messageId: msg.id,
      ...(msg.combinedMessageIds && { combinedMessageIds: msg.combinedMessageIds }),
      ...(sender && { sender }),
      ...(mediaDescriptors.length && { mediaDescriptors }),
      ...(linkedStickerNames.size && { linkedStickerNames: [...linkedStickerNames] }),
      ...(msg.mediaDetails && {
        mediaDetails: applyUncensorInputTransforms(msg.mediaDetails, params.uncensorInputOptions),
      }),
    });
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

function appendDocumentHintParts(params: {
  msg: SimplifiedMessageForContext;
  parts: ContextPart[];
  documentHintTemplate: string;
  messageIdMap: MessageIdMap;
}): void {
  for (const document of params.msg.documentAttachments ?? []) {
    const sourceMessageId = document.sourceMessageId ?? params.msg.id;
    const mediaId = params.messageIdMap.register(sourceMessageId, "media");
    params.parts.push({
      type: "text",
      text: params.documentHintTemplate
        .replace("{media_id}", () => mediaId)
        .replace("{filename}", () => document.filename),
    });
  }
}

function buildMediaDescriptors(params: {
  msg: SimplifiedMessageForContext;
  index: number;
  authorName: string;
  messageIdMap: MessageIdMap;
  withinWindow: boolean;
  renderImages: boolean;
  duplicateImageLastIndex: Map<string, number>;
  storedStickers?: Map<string, string>;
}): MediaDescriptor[] {
  const { msg, messageIdMap, withinWindow, storedStickers } = params;
  const descriptors: MediaDescriptor[] = [];
  const sender = { kind: "sender" as const, name: params.authorName };
  let skippedCountedImageCount = 0;
  let skippedDuplicateImageCount = 0;

  for (const attachment of [...msg.imageAttachments, ...msg.videoAttachments]) {
    if ("isEmoji" in attachment && attachment.isEmoji) continue;
    const messageId = attachment.source?.messageId ?? msg.id;
    let stickerName: string | undefined;
    if (storedStickers) {
      const expressionId = expressionIdFromAttachmentName(attachment.filename);
      stickerName = "stickerName" in attachment ? attachment.stickerName : undefined;
      if (expressionId) stickerName ??= storedStickers.get(expressionId);
    }
    const media = {
      mediaId: messageIdMap.register(messageId, "media"),
      source: attachment.source && attachment.source.kind !== "sender" ? { kind: attachment.source.kind } : sender,
      mimeType: attachment.mimeType,
      filename: attachment.filename,
      withinWindow,
      ...(stickerName && { stickerName }),
    };
    if ("isYouTubeLink" in attachment) {
      descriptors.push({
        ...media,
        kind: "video",
        uri: attachment.isYouTubeLink ? attachment.url : attachment.proxyUrl,
        isYouTubeLink: attachment.isYouTubeLink,
        ...(!attachment.isYouTubeLink && attachment.url !== attachment.proxyUrl && { fallbackUri: attachment.url }),
      });
      continue;
    }

    const imageIndex = messageIdMap.registerImage(messageId, attachment.url);
    let omitted: MediaDescriptor["omitted"];
    if (withinWindow && isCountedRenderedImageAttachment(attachment)) {
      const lastIndex = params.duplicateImageLastIndex.get(attachment.proxyUrl);
      if (!params.renderImages) {
        skippedCountedImageCount++;
        omitted = "limit";
      } else if (lastIndex !== undefined && lastIndex !== params.index) {
        skippedDuplicateImageCount++;
        omitted = "duplicate";
      }
    }
    descriptors.push({
      ...media,
      kind: "image",
      imageIndex,
      uri: attachment.proxyUrl,
      ...(attachment.url !== attachment.proxyUrl && { fallbackUri: attachment.url }),
      ...(omitted && { omitted }),
    });
  }

  if (skippedDuplicateImageCount > 0) {
    log.info(
      `Skipped ${skippedDuplicateImageCount} duplicate image(s) for message ${msg.id} - same image rendered in a later message`,
    );
  }
  if (skippedCountedImageCount > 0) {
    log.info(
      `Skipped ${skippedCountedImageCount} counted image(s) for message ${msg.id} due to MEDIA_IMAGE_MESSAGE_LIMIT=${MEDIA_IMAGE_MESSAGE_LIMIT}`,
    );
  }
  return descriptors;
}

async function appendTextParts(
  params: Parameters<typeof appendDialogueHistoryContext>[0] & {
    msg: SimplifiedMessageForContext;
    role: "user" | "model";
    parts: ContextPart[];
    resolvedAuthorLabel: string;
  },
): Promise<string> {
  const { resolvedAuthorLabel } = params;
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
    params.parts.push({ type: "text", text: processedContent });
    if (params.includeTimestamps && params.msg.createdAt) {
      params.parts.push({ type: "text", text: formatMessageTimestamp(params.msg.createdAt) });
    }
    return completionText;
  }
  return "";
}
