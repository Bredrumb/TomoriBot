import { applyPromptLayoutInserts } from "@/utils/text/context/promptLayout";
import { getEmojiPenaltyDirective } from "@/utils/text/emojiPenalty";
import type { BuildContextResult } from "@/utils/text/context/types";
import { recordChatTurnFetch } from "@/utils/chat/turnLatency";
import { getCachedImpersonatedUserIdForWebhook, verifyMessageWebhook } from "@/utils/chat/webhookIdentity";
import type { Embed, Message, MessageReaction } from "discord.js";
import { MessageType } from "discord.js";
import type { TomoriState } from "@/types/db/schema";
import type { ForcedMention } from "@/types/discord/mentions";
import { ContextItemTag, type StructuredContextItem } from "@/types/misc/context";
import { getCachedBlacklistStatus, getCachedUserRow } from "@/utils/cache/userCache";
import { stripBridgePrefix } from "@/utils/bridges";
import { resolvePreferredDiscordDisplayName } from "@/utils/discord/displayName";
import { normalizeRenderModifierName, resolveRenderModifierSourcePersona } from "@/utils/discord/renderModifierParser";
import type { MessageProxyHistoryIdentity } from "@/utils/messageProxy/historyAttribution";
import { extractMessageProxyReplyTargetFromEmbed } from "@/utils/messageProxy/registry";
import { resolveSpriteMessageDisplayName } from "@/utils/discord/spriteMessageLabel";
import { log } from "@/utils/misc/logger";
import { compactWhitespace, normalizeTailDirective } from "@/utils/chat/contextDirectives";
import type { SimplifiedMessageForContext } from "@/utils/text/contextBuilder";
import { formatTimestampInline } from "@/utils/text/contextBuilder";
import { matchesProtocolTemplateKey, classifyProtocolEmbed } from "@/utils/discord/embedProtocol";
import { processEmbedsFromMessage } from "@/utils/chat/contextEmbeds";
import { escapeRegExp } from "@/utils/text/processors/regexUtils";
import type { MessageIdMap } from "@/utils/text/messageIdMap";
import { normalizeTriggerWord } from "@/utils/text/triggerWords";

const REACTION_CONTEXT_ENABLED = parseBooleanEnvFlag(process.env.REACTION_CONTEXT_ENABLED, true);
const REACTION_CONTEXT_MAX_API_CALLS_PER_TURN = 20;
const REACTION_CONTEXT_MAX_REACTIONS_PER_MESSAGE = 4;
const REACTION_CONTEXT_MAX_USERS_PER_REACTION = 5;
const SUPPORTED_VIDEO_MIME_TYPES = [
  "video/mp4",
  "video/mpeg",
  "video/mov",
  "video/quicktime",
  "video/avi",
  "video/x-flv",
  "video/mpg",
  "video/webm",
  "video/wmv",
  "video/3gpp",
];
const DISCORD_MESSAGE_LINK_PATTERN = /discord(?:app)?\.com\/channels\/(?:@me|\d+)\/(\d+)\/(\d+)/;

type ReactionUserLabelOptions = {
  clientUserId?: string;
  mainPersonaNickname?: string | null;
};

export function mergeForcedMentions(...mentionLists: Array<ForcedMention[] | undefined>): ForcedMention[] {
  const seen = new Set<string>();
  const merged: ForcedMention[] = [];

  for (const mentionList of mentionLists) {
    if (!mentionList) continue;
    for (const mention of mentionList) {
      const dedupeKey = `${mention.userId}:${mention.handle.toLowerCase()}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      merged.push(mention);
    }
  }

  return merged;
}

export function stripAtPersonaTriggers(content: string, allPersonas: TomoriState[]): string {
  let result = content;
  for (const persona of allPersonas) {
    const triggers = persona.trigger_words ?? [];

    for (const trigger of triggers) {
      const normalizedTrigger = normalizeTriggerWord(trigger, { lowercase: false });
      if (!normalizedTrigger) continue;
      const pattern = new RegExp(`(?<![\\w])@${escapeRegExp(normalizedTrigger)}`, "gi");
      result = result.replace(pattern, normalizedTrigger);
    }
  }
  return result;
}

export function buildRevealedMessageMetadataTailDirective(): string {
  return (
    "The metadata reveal is complete for this turn. Recent messages now show `ref_N` handles, timestamps, and reactions. " +
    // Without this line the model re-requests `reveal_message_metadata` because the system prompt expands before
    // the reveal.
    "Use the `ref_N` handles shown above with `manage_message` when it is available."
  );
}

export function buildCombinedTailDirectiveMessage(directives: string[]): StructuredContextItem | null {
  const normalized = directives
    .map((directive) => normalizeTailDirective(directive))
    .filter((directive) => directive.length > 0);
  if (normalized.length === 0) return null;

  return {
    role: "user",
    parts: [{ type: "text", text: `[System: ${normalized.join("\n\n")}]` }],
    metadataTag: ContextItemTag.DIALOGUE_HISTORY,
  };
}

export function buildTailDirectiveMessage(directive: string | null | undefined): StructuredContextItem | null {
  if (!directive) return null;
  return buildCombinedTailDirectiveMessage([directive]);
}

export function buildSpeakerGuardRetryDirective(
  activePersonaName?: string | null,
  allowSpriteLabel = false,
): StructuredContextItem | null {
  const normalizedPersonaName = compactWhitespace(activePersonaName ?? "") || process.env.DEFAULT_BOTNAME || "Tomori";
  const sanitizedPersonaName = normalizedPersonaName.replaceAll('"', "'");

  const opening = allowSpriteLabel
    ? `Start with "${sanitizedPersonaName}:", or with "${sanitizedPersonaName} ({sprite label}):" if you are using a listed sprite.`
    : `Start exactly with "${sanitizedPersonaName}:".`;
  return buildTailDirectiveMessage(
    `Your previous attempt started as the wrong speaker and was discarded. Reply only as ${sanitizedPersonaName}. ${opening} Do not start with any other speaker name or write dialogue for anyone else.`,
  );
}

export function mergeInjectedContextItems(
  existingItems: StructuredContextItem[] | undefined,
  extraItem: StructuredContextItem | null,
): StructuredContextItem[] | undefined {
  if (!extraItem) {
    return existingItems;
  }

  if (!existingItems || existingItems.length === 0) {
    return [extraItem];
  }

  const extraText = extraItem.parts
    .filter((part): part is { type: "text"; text: string } => part.type === "text")
    .map((part) => part.text)
    .join("\n");
  const alreadyPresent = existingItems.some((item) => {
    const itemText = item.parts
      .filter((part): part is { type: "text"; text: string } => part.type === "text")
      .map((part) => part.text)
      .join("\n");
    return item.role === extraItem.role && item.metadataTag === extraItem.metadataTag && itemText === extraText;
  });

  if (alreadyPresent) {
    return existingItems;
  }

  return [...existingItems, extraItem];
}

export function appendInjectedContextItems(
  contextItems: StructuredContextItem[],
  injectedContextItems?: StructuredContextItem[],
): StructuredContextItem[] {
  if (!injectedContextItems || injectedContextItems.length === 0) {
    return contextItems;
  }

  return [...contextItems, ...injectedContextItems];
}

export {
  insertBeforeLatestDialoguePair,
  speakerTurnStartIndexes,
} from "@/utils/text/context/promptLayout";

export function findReplyContextTargetInMessage(
  message: Pick<Message, "embeds">,
): { channelId: string; messageId: string } | null {
  for (const embed of message.embeds) {
    const target = extractReplyContextTargetFromEmbed(embed);
    if (target) {
      return target;
    }
  }
  return null;
}

function extractReplyContextTargetFromEmbed(embed: Embed): { channelId: string; messageId: string } | null {
  // The proxy record that restores `message.reference` is memory-resident, so a
  // refetched proxy arrives with the embed as its only reply evidence.
  const messageProxyReplyTarget = extractMessageProxyReplyTargetFromEmbed(embed);
  if (messageProxyReplyTarget) {
    return messageProxyReplyTarget;
  }

  const description = embed.description?.trim() ?? "";
  const authorName = embed.author?.name?.trim() ?? "";
  const footerText = embed.footer?.text?.trim() ?? "";
  const hasReplyMarker = classifyProtocolEmbed(embed) === "reply_context";
  const hasReplyDescription = matchesProtocolTemplateKey(
    "genai.message_interaction.reply_context_description",
    description,
  );
  const hasReplyAuthor = matchesProtocolTemplateKey("genai.message_interaction.reply_context_author", authorName);
  const hasReplyFooter = matchesProtocolTemplateKey("genai.message_interaction.reply_context_footer", footerText);

  if (!hasReplyMarker && !hasReplyDescription && !hasReplyAuthor && !hasReplyFooter) {
    return null;
  }

  const match = `${embed.url ?? ""}\n${description}`.match(DISCORD_MESSAGE_LINK_PATTERN);
  if (!match) {
    return null;
  }

  return {
    channelId: match[1],
    messageId: match[2],
  };
}

export function annotateRecentMessageMetadataInContext(params: {
  simplifiedMessages: SimplifiedMessageForContext[];
  contextSegments: StructuredContextItem[];
  messageIdMap: MessageIdMap;
  reactionUsersByMessageId: ReadonlyMap<string, string>;
}): { annotatedCount: number; patchedReplyReferenceCount: number } {
  const metadataByMessageId = new Map<string, { inline: string; annotation: string }>();
  // Maps each turn's representative `id` (carried by context items) to the ordered constituent message IDs folded
  // into it.
  const constituentIdsByEntryId = new Map<string, string[]>();
  for (const message of params.simplifiedMessages) {
    const isMerged = !!message.combinedMessageIds && message.combinedMessageIds.length > 0;
    const ids = isMerged ? (message.combinedMessageIds as string[]) : [message.id];
    const createdAts = isMerged
      ? (message.combinedCreatedAts ?? [])
      : message.createdAt !== undefined
        ? [message.createdAt]
        : [];

    const registeredIds: string[] = [];
    for (let i = 0; i < ids.length; i += 1) {
      const createdAt = createdAts[i];
      if (createdAt === undefined) continue;
      const messageRef = params.messageIdMap.register(ids[i], "ref");
      metadataByMessageId.set(ids[i], {
        inline: buildRecentMessageMetadataInline(createdAt),
        annotation: buildRecentMessageMetadataAnnotation(
          messageRef,
          createdAt,
          params.reactionUsersByMessageId.get(ids[i]),
        ),
      });
      registeredIds.push(ids[i]);
    }
    if (registeredIds.length > 0) {
      constituentIdsByEntryId.set(message.id, registeredIds);
    }
  }

  if (metadataByMessageId.size === 0) {
    return { annotatedCount: 0, patchedReplyReferenceCount: 0 };
  }

  let annotatedCount = 0;
  for (const contextItem of params.contextSegments) {
    if (contextItem.metadataTag !== ContextItemTag.DIALOGUE_HISTORY || !contextItem.messageId) {
      continue;
    }
    const constituentIds = constituentIdsByEntryId.get(contextItem.messageId);
    if (!constituentIds) {
      continue;
    }
    const textParts = contextItem.parts.filter(
      (part): part is Extract<StructuredContextItem["parts"][number], { type: "text" }> => part.type === "text",
    );
    if (textParts.some((part) => part.text.includes("[System: Message metadata: ref="))) {
      continue;
    }
    // Emit one metadata line per constituent in message order so merged turns expose every ref_N handle for
    // message tools.
    const annotationBlock = constituentIds
      .map((id) => metadataByMessageId.get(id)?.annotation)
      .filter((annotation): annotation is string => annotation !== undefined)
      .join("\n");
    if (!annotationBlock) {
      continue;
    }
    const targetTextPart = textParts.at(-1);
    if (targetTextPart) {
      targetTextPart.text = `${targetTextPart.text}\n${annotationBlock}`;
    } else {
      contextItem.parts.push({ type: "text", text: annotationBlock });
    }
    annotatedCount++;
  }

  const replyRefPattern = /\[System: This message \(ID: (ref_\d+)\).*previous message \(ID: (ref_\d+)\)/g;
  let patchedReplyReferenceCount = 0;
  for (const contextItem of params.contextSegments) {
    for (const part of contextItem.parts) {
      if (part.type !== "text" || !part.text.includes("previous message (ID: ref_")) {
        continue;
      }
      part.text = part.text.replace(replyRefPattern, (match, _replyRef: string, referencedRef: string) => {
        const referencedMessageId = params.messageIdMap.resolve(referencedRef);
        const metadata = referencedMessageId ? metadataByMessageId.get(referencedMessageId) : undefined;
        if (!metadata || match.includes(", sent ")) {
          return match;
        }
        patchedReplyReferenceCount++;
        return match.replace(`(ID: ${referencedRef})`, `(ID: ${referencedRef}, ${metadata.inline})`);
      });
    }
  }

  return { annotatedCount, patchedReplyReferenceCount };
}

export async function buildReplyReferenceContextAnnotation(params: {
  replyMessage: Message;
  referencedMessage: Message;
  clientUserId: string | undefined;
  botDisplayName: string | null | undefined;
  personaByNickname: Map<string, TomoriState>;
  serverDiscId: string;
  serverPersonalizationDisabled: boolean;
  messageIdMap: MessageIdMap;
  messageProxyIdentitiesByMessageId?: Map<string, MessageProxyHistoryIdentity>;
}): Promise<string> {
  const replyAuthorName = await resolveMessageAuthorDisplayName({
    message: params.replyMessage,
    clientUserId: params.clientUserId,
    botDisplayName: params.botDisplayName,
    personaByNickname: params.personaByNickname,
    serverDiscId: params.serverDiscId,
    serverPersonalizationDisabled: params.serverPersonalizationDisabled,
    messageProxyIdentitiesByMessageId: params.messageProxyIdentitiesByMessageId,
  });
  const referencedAuthorName = await resolveMessageAuthorDisplayName({
    message: params.referencedMessage,
    clientUserId: params.clientUserId,
    botDisplayName: params.botDisplayName,
    personaByNickname: params.personaByNickname,
    serverDiscId: params.serverDiscId,
    serverPersonalizationDisabled: params.serverPersonalizationDisabled,
    messageProxyIdentitiesByMessageId: params.messageProxyIdentitiesByMessageId,
  });

  const replyRef = params.messageIdMap.register(params.replyMessage.id, "ref");
  const referencedRef = params.messageIdMap.register(params.referencedMessage.id, "ref");
  const referencedContent = processEmbedsFromMessage({
    embeds: params.referencedMessage.embeds.filter((embed) => classifyProtocolEmbed(embed) !== "diagnostic"),
    components: params.referencedMessage.components,
    content: params.referencedMessage.content,
    imageAttachments: [],
    isTomoriAuthoredMessage: false,
    selfDebugEnabled: false,
    tomoriNickname: null,
  }).content;
  const referencedSummary = `${formatInlineSystemContent(referencedContent)}${buildReplyReferenceAttachmentInfo(params.referencedMessage)}`;

  if (params.replyMessage.type === MessageType.ChannelPinnedMessage) {
    return `[System: ${replyAuthorName} pinned a previous message (ID: ${referencedRef}) by ${referencedAuthorName} saying: ${referencedSummary}]`;
  }

  return `[System: This message (ID: ${replyRef}) by ${replyAuthorName} is referring to a previous message (ID: ${referencedRef}) by ${referencedAuthorName} saying: ${referencedSummary}]`;
}

function selectContextReactions(message: Message): { selected: MessageReaction[]; hiddenTypeCount: number } {
  if (!REACTION_CONTEXT_ENABLED) {
    return { selected: [], hiddenTypeCount: 0 };
  }
  const available = Array.from(message.reactions.cache.values())
    .filter((reaction) => (reaction.count ?? 0) > 0)
    .sort((a, b) => (b.count ?? 0) - (a.count ?? 0));
  const selected = available.slice(0, REACTION_CONTEXT_MAX_REACTIONS_PER_MESSAGE);
  return { selected, hiddenTypeCount: available.length - selected.length };
}

export function hasContextReactions(message: Message): boolean {
  return selectContextReactions(message).selected.length > 0;
}

// Reactor names stay omitted here so initial context needs zero Discord calls, deferring user fetches to
// fetchReactionUserSummaries on reveal_message_metadata.
export function buildReactionContextAnnotation(message: Message): string | null {
  const { selected, hiddenTypeCount } = selectContextReactions(message);
  if (selected.length === 0) {
    return null;
  }

  const reactionSegments = selected.map(
    (reaction) => `${normalizeReactionEmojiLabel(reaction)} x${reaction.count ?? 0}`,
  );
  if (hiddenTypeCount > 0) {
    reactionSegments.push(`+${hiddenTypeCount} more reaction type${hiddenTypeCount === 1 ? "" : "s"}`);
  }
  return `[System: Reactions on this message: ${reactionSegments.join("; ")}]`;
}

// Newest-first order ensures the per-reveal call budget covers recent messages, so failed or over-budget entries are
// omitted to keep counts-only lines.
export async function fetchReactionUserSummaries(
  messages: readonly Message[],
  options: ReactionUserLabelOptions,
): Promise<Map<string, string>> {
  const summaries = new Map<string, string>();
  let callsUsed = 0;

  for (const message of [...messages].reverse()) {
    const segments: string[] = [];
    for (const reaction of selectContextReactions(message).selected) {
      if (callsUsed >= REACTION_CONTEXT_MAX_API_CALLS_PER_TURN) {
        log.info(
          `Reaction context: User fetch budget exhausted (${callsUsed}/${REACTION_CONTEXT_MAX_API_CALLS_PER_TURN}). Older messages keep counts only.`,
        );
        return summaries;
      }
      callsUsed += 1;
      const emojiLabel = normalizeReactionEmojiLabel(reaction);
      try {
        recordChatTurnFetch("reaction");
        const users = await reaction.users.fetch({ limit: REACTION_CONTEXT_MAX_USERS_PER_REACTION });
        const userLabels = Array.from(users.values())
          .map((user) => formatReactionUserLabel(user, options))
          .filter((label) => label.length > 0);
        if (userLabels.length === 0) continue;
        const remaining = Math.max(0, (reaction.count ?? 0) - userLabels.length);
        segments.push(`${emojiLabel} by ${userLabels.join(", ")}${remaining > 0 ? ` (+${remaining} more)` : ""}`);
      } catch (error) {
        log.warn(`Reaction context: Failed to fetch users for ${emojiLabel} on message ${message.id}.`, error);
      }
    }
    if (segments.length > 0) {
      summaries.set(message.id, segments.join("; "));
    }
  }

  return summaries;
}

function parseBooleanEnvFlag(value: string | undefined, defaultValue: boolean): boolean {
  if (typeof value !== "string") return defaultValue;
  const normalized = value.trim().toLowerCase();
  if (!normalized) return defaultValue;
  if (normalized === "true" || normalized === "1" || normalized === "yes" || normalized === "on") {
    return true;
  }
  if (normalized === "false" || normalized === "0" || normalized === "no" || normalized === "off") {
    return false;
  }
  return defaultValue;
}

function buildRecentMessageMetadataInline(createdAt: number): string {
  return `sent ${formatTimestampInline(createdAt)}`;
}

function buildRecentMessageMetadataAnnotation(
  messageRef: string,
  createdAt: number,
  reactionUsers: string | undefined,
): string {
  const reactionSuffix = reactionUsers ? ` | reacted: ${reactionUsers}` : "";
  return `[System: Message metadata: ref=${messageRef} | ${buildRecentMessageMetadataInline(createdAt)}${reactionSuffix}]`;
}

function buildReplyReferenceAttachmentInfo(message: Message): string {
  const attachments = Array.from(message.attachments.values());
  const imageCount = attachments.filter((attachment) => attachment.contentType?.startsWith("image/")).length;
  const videoCount = attachments.filter(
    (attachment) =>
      attachment.contentType && SUPPORTED_VIDEO_MIME_TYPES.some((type) => attachment.contentType?.startsWith(type)),
  ).length;
  return `${imageCount > 0 ? ` (with ${imageCount} image${imageCount > 1 ? "s" : ""})` : ""}${videoCount > 0 ? ` (with ${videoCount} video${videoCount > 1 ? "s" : ""})` : ""}`;
}

async function resolveMessageAuthorDisplayName(params: {
  message: Message;
  clientUserId: string | undefined;
  botDisplayName: string | null | undefined;
  personaByNickname: Map<string, TomoriState>;
  serverDiscId: string;
  serverPersonalizationDisabled: boolean;
  messageProxyIdentitiesByMessageId?: Map<string, MessageProxyHistoryIdentity>;
}): Promise<string> {
  if (params.message.author.id === params.clientUserId) {
    return params.botDisplayName || "Bot";
  }

  // Indexed proxy messages use the member's own identity (never the configurable webhook veneer) and stay
  // ungated by personalization because member names are identity.
  const messageProxyIdentity = params.messageProxyIdentitiesByMessageId?.get(params.message.id);
  if (messageProxyIdentity) {
    const identityRow = await getCachedUserRow(messageProxyIdentity.userDiscId);
    return identityRow?.user_nickname?.trim() || messageProxyIdentity.displayName;
  }

  const trustedWebhook = await verifyMessageWebhook(params.message);
  const webhookName = trustedWebhook
    ? stripBridgePrefix(params.message.author.username)
    : params.message.author.username;
  const renderModifierSource = trustedWebhook
    ? resolveRenderModifierSourcePersona(webhookName, params.personaByNickname)
    : null;
  const matchedPersona = trustedWebhook
    ? (renderModifierSource?.persona ?? params.personaByNickname.get(normalizeRenderModifierName(webhookName)))
    : undefined;
  // A user-impersonation webhook's author id is the webhook's, so its speaker's saved nickname
  // is only reachable through the relay cache.
  const nicknameOwnerId =
    (trustedWebhook ? getCachedImpersonatedUserIdForWebhook(params.message.webhookId) : null) ??
    params.message.author.id;
  const userRow =
    params.message.author.id !== params.clientUserId && !matchedPersona
      ? await getCachedUserRow(nicknameOwnerId)
      : null;
  const userBlacklisted =
    userRow !== null ? await getCachedBlacklistStatus(params.serverDiscId, nicknameOwnerId) : false;
  const fallbackName = resolvePreferredDiscordDisplayName({
    memberDisplayName: params.message.member?.displayName,
    user: params.message.author,
    fallback: webhookName,
  });

  const spriteDisplayName =
    (!renderModifierSource || renderModifierSource.isNeutralAppearance) && matchedPersona
      ? await resolveSpriteMessageDisplayName(
          params.message.id,
          matchedPersona.persona_id,
          matchedPersona.persona_nickname,
        )
      : null;

  return (
    spriteDisplayName ??
    renderModifierSource?.displayName ??
    matchedPersona?.persona_nickname ??
    (userBlacklisted || params.serverPersonalizationDisabled || !userRow?.user_nickname
      ? fallbackName
      : userRow.user_nickname)
  );
}

function normalizeReactionEmojiLabel(reaction: MessageReaction): string {
  const emojiName = reaction.emoji.name;
  const emojiId = reaction.emoji.id;
  if (emojiId && emojiName) {
    return `:${emojiName}:`;
  }
  if (emojiName) {
    return emojiName;
  }
  return emojiId ? `<emoji:${emojiId}>` : "unknown_emoji";
}

function formatReactionUserLabel(
  user: { id: string; globalName: string | null; username: string },
  options: ReactionUserLabelOptions,
): string {
  if (options.clientUserId && user.id === options.clientUserId && options.mainPersonaNickname?.trim()) {
    return options.mainPersonaNickname.trim();
  }
  return user.globalName || user.username;
}

export function formatInlineSystemContent(content: string | null | undefined): string {
  return content?.replace(/\s+/g, " ").trim() || "[System: No text content was included]";
}

// Per-turn `[System: ...]` annotations must be stripped before durable storage so fresh `ref_N` handles never
// mis-target later turns.
const INJECTED_CONTEXT_ANNOTATION_PATTERNS: RegExp[] = [
  /^\[System: This message \(ID: [^)]*\) by .* is referring to a previous message \(ID: [^)]*\) by .* saying: .*\]$/gm,
  // Media/GIF notices: "[System: This message (ID: …) …]"
  /\[System: This message \(ID: [^)]*\)[^\]]*\]/g,
  // Recent-message metadata: "[System: Message metadata: ref=… | …]"
  /\[System: Message metadata:[^\]]*\]/g,
  // Reaction context: "[System: Reactions on this message: …]"
  /\[System: Reactions on this message:[^\]]*\]/g,
];

// Must run before persisting conversation text (such as short-term memory) so turn-ephemeral ref_N handles and IDs do
// not leak into future turns.
export function stripInjectedContextAnnotations(content: string): string {
  let cleaned = content;
  for (const pattern of INJECTED_CONTEXT_ANNOTATION_PATTERNS) {
    cleaned = cleaned.replace(pattern, "");
  }
  return cleaned
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

export function appendTailDirectives(args: {
  build: BuildContextResult;
  personaName: string | null;
  lastMessage?: SimplifiedMessageForContext;
  manualTrigger: boolean;
  forceContinuation?: boolean;
  reasoningQuery?: string;
  manualSystemPrompt?: string;
  queuedDirective?: string | null;
}): StructuredContextItem[] {
  const { build, personaName, lastMessage } = args;
  const contextItems = [...build.contextItems];
  const lowerPriority = [...build.lowerPriorityTailDirectives];
  const tail = [...build.tailDirectives];
  const emojiPenalty = getEmojiPenaltyDirective(contextItems, personaName);
  if (emojiPenalty) lowerPriority.push(emojiPenalty);
  if (args.reasoningQuery)
    tail.push(`The user has activated reasoning mode with the following query: "${args.reasoningQuery}".`);
  if (args.manualSystemPrompt?.trim()) tail.push(normalizeTailDirective(args.manualSystemPrompt));

  if (args.manualTrigger && lastMessage) {
    const fromPersona =
      lastMessage.authorType === "persona" &&
      !!personaName &&
      lastMessage.personaName?.toLowerCase() === personaName.toLowerCase();
    const isEmbed = lastMessage.content?.includes("[System: The following content came from a system-produced embed]");
    if (args.forceContinuation || (fromPersona && !isEmbed)) {
      tail.push("[Continue your last message without repeating it]");
    }
  }

  const lowerPriorityTailMessage = buildCombinedTailDirectiveMessage(lowerPriority);
  const combinedTailMessage = buildCombinedTailDirectiveMessage(tail);
  const queuedItem = buildTailDirectiveMessage(args.queuedDirective);
  const uncensorItem = buildTailDirectiveMessage(build.uncensorDirective);
  applyPromptLayoutInserts(contextItems, [
    { tag: "lower_priority_tail", items: lowerPriorityTailMessage ? [lowerPriorityTailMessage] : [] },
    { tag: "stm_content", items: build.memoryInjectionItems ?? [], depth: build.memoryInjectionDepth },
    { tag: "combined_tail", items: combinedTailMessage ? [combinedTailMessage] : [] },
    { tag: "queued_reply", items: queuedItem ? [queuedItem] : [] },
    { tag: "uncensor", items: uncensorItem ? [uncensorItem] : [] },
  ]);

  return contextItems;
}
