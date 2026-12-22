import { MessageReferenceType, MessageType, type Message } from "discord.js";
import type { TomoriState } from "@/types/db/schema";
import { formatBlockedUserNoticeContent } from "@/tools/functionCalls/userBlockToolShared";
import { mapWithConcurrency } from "@/utils/async/bounded";
import { extractBridgeUserId, isMatrixBridgeWebhookUsername, stripBridgePrefix } from "@/utils/bridges";
import { primePersonaSpriteMessageRecords } from "@/utils/cache/personaSpriteMessageCache";
import { getCachedUserRow } from "@/utils/cache/userCache";
import {
  buildReactionContextAnnotation,
  buildReplyReferenceContextAnnotation,
  findReplyContextTargetInMessage,
  hasContextReactions,
  stripAtPersonaTriggers,
} from "@/utils/chat/contextAnnotations";
import { processEmbedsFromMessage } from "@/utils/chat/contextEmbeds";
import {
  appendDirectMediaFromMessage,
  appendDocumentAttachmentsFromMessage,
  appendComponentMediaFromMessage,
  appendStickersFromMessage,
  takeWebhookStickerLink,
  appendSupportedMediaFromMessage,
  appendYouTubeVideosFromContent,
  buildForwardContext,
  extractEmojiImageAttachments,
} from "@/utils/chat/contextMedia";
import {
  filterHistoryAuthors,
  loadActivePersonaUserBlocks,
  resolveBlockedAuthorLabel,
} from "@/utils/chat/historyAuthorFilter";
import { selectAnchoredHistory } from "@/utils/chat/historyWindow";
import { recordChatTurnFetch } from "@/utils/chat/turnLatency";
import { isManagedWebhookMessage, getCachedImpersonatedUserIdForWebhook } from "@/utils/chat/webhookIdentity";
import { userNamingRepository, userPersonaNamingPairKey } from "@/utils/db/repositories/UserNamingRepository";
import { userRepository } from "@/utils/db/repositories/UserRepository";
import { extractTextDisplayContent } from "@/utils/discord/componentNoticeReader";
import { sliceMessagesAtResetMarker } from "@/utils/discord/embedDetection";
import { type MinimalNoticeBody, resolveMinimalNoticeBodies } from "@/utils/discord/minimalNoticeBodies";
import { normalizeRenderModifierName, resolveRenderModifierSourcePersona } from "@/utils/discord/renderModifierParser";
import { isReplyControlMessage } from "@/utils/discord/replyControlMessage";
import { resolveSpriteMessageDisplayName } from "@/utils/discord/spriteMessageLabel";
import type { MessageProxyHistoryIdentity } from "@/utils/messageProxy/historyAttribution";
import { getSupersededMessageProxyOriginalMessageIds } from "@/utils/messageProxy/proxyExpectation";
import { log } from "@/utils/misc/logger";
import type { MessageProxyConversationUser, RemoteMediaSource } from "@/utils/text/context/types";
import type { SimplifiedMessageForContext } from "@/utils/text/contextBuilder";
import type { MessageIdMap } from "@/utils/text/messageIdMap";
import { fetchParticipantMember, type ParticipantRequestScope } from "@/utils/text/participants/preparation";
import { getCalendarDayWithOffset } from "@/utils/text/timezoneHelper";
import { resolveEffectiveUserNaming } from "@/utils/text/userNaming";
import {
  AGENDA_NOTICE_AUTHOR_ID,
  agendaNoticeId,
  formatAgendaNotice,
  loadLatestPersonaAgenda,
} from "@/modules/natural-nudges/runtime/agendas";

export async function prepareTextHistory(params: {
  messages: Message[];
  channelId: string;
  fetchLimit: number;
  anchorMode: "update" | "inspect";
  requiredMessageId?: string;
  clientUserId?: string;
  guildId: string | null;
  persona: TomoriState;
}) {
  const { channelId, clientUserId, guildId, persona } = params;
  const superseded = getSupersededMessageProxyOriginalMessageIds(channelId);
  const fetched = params.messages.filter((msg) => !isReplyControlMessage(msg, clientUserId) && !superseded.has(msg.id));
  const { sliced, markerIndex } = sliceMessagesAtResetMarker(fetched);
  const resetMessageId = markerIndex === -1 ? undefined : fetched[markerIndex].id;
  const messages = selectAnchoredHistory(
    channelId,
    sliced,
    params.fetchLimit,
    resetMessageId,
    params.requiredMessageId,
    params.anchorMode,
  );
  const activeUserBlocks = await loadActivePersonaUserBlocks(persona, guildId);
  const authors = await filterHistoryAuthors(messages, guildId, activeUserBlocks);
  return {
    ...authors,
    persona,
    guildId,
    clientUserId,
    activeUserBlocks,
    resetMessageId,
    fetched,
    messages,
  };
}

type PreparedTextHistory = Awaited<ReturnType<typeof prepareTextHistory>>;

async function resolveReplyTargets(prepared: PreparedTextHistory): Promise<Map<string, Message>> {
  const { visibleRawMessages, messageProxyIdentitiesByMessageId, messages, fetched, guildId, activeUserBlocks } =
    prepared;
  const targets = new Map(visibleRawMessages.map((msg) => [msg.id, msg]));
  const windowIds = new Set(messages.map((msg) => msg.id));
  const fetchedById = new Map(fetched.map((msg) => [msg.id, msg]));
  const missing = new Map<string, Message>();
  for (const msg of visibleRawMessages) {
    const id = getReplyContextReferenceMessageId(msg);
    if (id && !windowIds.has(id)) missing.set(id, msg);
  }
  if (!missing.size) return targets;

  const outside = await mapWithConcurrency([...missing], REPLY_TARGET_FETCH_CONCURRENCY, async ([id, msg]) => {
    try {
      const cached = fetchedById.get(id) ?? msg.channel.messages.cache.get(id);
      if (cached) return cached;
      recordChatTurnFetch("reply");
      return await (msg.reference?.channelId && msg.reference.channelId !== msg.channel.id
        ? msg.fetchReference()
        : msg.channel.messages.fetch(id));
    } catch (error) {
      log.warn("Could not fetch referenced message for context", { id, error });
      return null;
    }
  });
  const references = await filterHistoryAuthors(
    outside.filter((target) => target !== null),
    guildId,
    activeUserBlocks,
  );
  for (const target of references.visibleRawMessages) {
    targets.set(target.id, target);
    const identity = references.messageProxyIdentitiesByMessageId.get(target.id);
    if (identity) messageProxyIdentitiesByMessageId.set(target.id, identity);
  }
  return targets;
}

interface TextHistoryOptions {
  allPersonas: TomoriState[];
  mainPersona: TomoriState | null;
  serverName: string;
  serverDiscId: string;
  messageIdMap: MessageIdMap;
  conditioningMessageId?: string;
  isUserImpersonation?: boolean;
  skipAgenda?: boolean;
}

interface SimplificationContext extends TextHistoryOptions {
  persona: TomoriState;
  clientUserId?: string;
  personaByName: Map<string, TomoriState>;
  syntheticUsers: Map<string, { displayName: string; type: "persona" | "webhook" }>;
  matrixUsers: Map<string, string>;
  messageProxyIdentitiesByMessageId: Map<string, MessageProxyHistoryIdentity>;
  messageProxyUsers: Map<string, MessageProxyConversationUser>;
  minimalNoticeBodies: ReadonlyMap<string, MinimalNoticeBody>;
  replyTargets: ReadonlyMap<string, Message>;
}

export async function simplifyPreparedTextHistory(prepared: PreparedTextHistory, options: TextHistoryOptions) {
  const { visibleRawMessages, entries, persona, clientUserId, messageProxyIdentitiesByMessageId } = prepared;
  const [, minimalNoticeBodies, latestAgenda, replyTargets] = await Promise.all([
    primePersonaSpriteMessageRecords(visibleRawMessages.filter((msg) => msg.webhookId).map((msg) => msg.id)),
    resolveMinimalNoticeBodies(visibleRawMessages),
    options.skipAgenda
      ? null
      : loadLatestPersonaAgenda(
          persona.persona_id,
          visibleRawMessages.map((msg) => msg.id),
        ),
    resolveReplyTargets(prepared),
  ]);

  const simplifiedMessages: SimplifiedMessageForContext[] = [];
  const userIds = new Set<string>();
  const matrixUsers = new Map<string, string>();
  const syntheticUsers = new Map<string, { displayName: string; type: "persona" | "webhook" }>();
  const messageProxyUsers = new Map<string, MessageProxyConversationUser>();
  const personaByName = new Map(
    options.allPersonas.map((persona) => [normalizeRenderModifierName(persona.persona_nickname), persona]),
  );
  const reactedMessages: Message[] = [];

  const context: SimplificationContext = {
    ...options,
    persona,
    clientUserId,
    personaByName,
    syntheticUsers,
    matrixUsers,
    messageProxyIdentitiesByMessageId,
    messageProxyUsers,
    minimalNoticeBodies,
    replyTargets,
  };
  let previousEntryWasDebug = false;
  let previousBlockNoticeAuthorId: string | null = null;
  for (const { msg, block } of entries) {
    if (block) {
      const blockComparableId = block.user_disc_id;
      if (previousBlockNoticeAuthorId === blockComparableId) continue;
      const proxy = messageProxyIdentitiesByMessageId.get(msg.id);
      const blockedLabel = await resolveBlockedAuthorLabel(msg, blockComparableId, proxy);
      simplifiedMessages.push({
        id: `synthetic-user-block-${msg.id}`,
        authorId: proxy?.userDiscId ?? blockComparableId,
        authorName: "System",
        authorType: "user",
        isSystemNotice: true,
        personaName: null,
        content: formatBlockedUserNoticeContent(blockedLabel, block.expires_at),
        completionContent: "",
        createdAt: msg.createdTimestamp,
        imageAttachments: [],
        videoAttachments: [],
      });
      previousBlockNoticeAuthorId = blockComparableId;
      previousEntryWasDebug = false;
      continue;
    }

    const result = await simplifyMessage(context, msg);
    if (!result) continue;
    if (hasContextReactions(msg)) reactedMessages.push(msg);
    const { message: simplified, isDebug } = result;
    previousBlockNoticeAuthorId = null;
    userIds.add(simplified.authorId);

    const agenda = latestAgenda?.messageId === msg.id ? latestAgenda.agenda : undefined;
    if (agenda) {
      simplifiedMessages.push({
        id: agendaNoticeId(msg.id),
        authorId: AGENDA_NOTICE_AUTHOR_ID,
        authorName: "System",
        authorType: "user",
        isSystemNotice: true,
        personaName: null,
        content: formatAgendaNotice(persona.persona_nickname, agenda),
        completionContent: "",
        createdAt: msg.createdTimestamp,
        imageAttachments: [],
        videoAttachments: [],
      });
      previousEntryWasDebug = false;
    }

    // Merge consecutive same-author turns only when both sides lack media so per-message media IDs stay
    // unambiguous for media tools.
    const previousEntry = simplifiedMessages[simplifiedMessages.length - 1];
    const currentHasMedia =
      simplified.imageAttachments.length > 0 ||
      simplified.videoAttachments.length > 0 ||
      (simplified.documentAttachments?.length ?? 0) > 0 ||
      (simplified.mediaSourceMessageIds?.length ?? 0) > 0 ||
      !!simplified.mediaDetails;
    const previousHasMedia =
      !!previousEntry &&
      (previousEntry.imageAttachments.length > 0 ||
        previousEntry.videoAttachments.length > 0 ||
        (previousEntry.documentAttachments?.length ?? 0) > 0 ||
        (previousEntry.mediaSourceMessageIds?.length ?? 0) > 0 ||
        !!previousEntry.mediaDetails);
    const previousHasContent =
      !!previousEntry &&
      (!!previousEntry.content ||
        previousEntry.imageAttachments.length > 0 ||
        previousEntry.videoAttachments.length > 0);
    const isSameEffectiveAuthor =
      !!previousEntry &&
      previousEntry.authorId === simplified.authorId &&
      previousEntry.authorName === simplified.authorName &&
      previousEntryWasDebug === isDebug;
    const shouldKeepSeparateMediaTurn = currentHasMedia || previousHasMedia;
    const crossesTimeAwarenessDayBoundary =
      persona.config.time_awareness_enabled !== false &&
      previousEntry?.createdAt !== undefined &&
      simplified.createdAt !== undefined &&
      getCalendarDayWithOffset(previousEntry.createdAt, persona.config.timezone_offset ?? 0) !==
        getCalendarDayWithOffset(simplified.createdAt, persona.config.timezone_offset ?? 0);

    if (
      previousEntry &&
      previousEntry.id !== options.conditioningMessageId &&
      simplified.id !== options.conditioningMessageId &&
      isSameEffectiveAuthor &&
      simplified.content &&
      previousHasContent &&
      !shouldKeepSeparateMediaTurn &&
      !crossesTimeAwarenessDayBoundary
    ) {
      // Preserve per-message `combined*` arrays on merged turns so reveal_message_metadata still emits one
      // ref_N per original message.
      if (!previousEntry.combinedMessageIds) {
        previousEntry.combinedMessageIds = [previousEntry.id];
        previousEntry.individualContents = [previousEntry.content ?? ""];
        previousEntry.combinedCreatedAts = [previousEntry.createdAt ?? 0];
      }
      previousEntry.combinedMessageIds.push(simplified.id);
      previousEntry.individualContents?.push(simplified.content);
      previousEntry.combinedCreatedAts?.push(simplified.createdAt ?? 0);
      previousEntry.completionContent = [
        previousEntry.completionContent ?? previousEntry.content,
        simplified.completionContent ?? simplified.content,
      ]
        .filter(Boolean)
        .join("\n");
      previousEntry.content = `${previousEntry.content}\n${simplified.content}`;
      continue;
    }

    simplifiedMessages.push(simplified);
    previousEntryWasDebug = isDebug;
  }

  if (clientUserId && !options.isUserImpersonation) userIds.add(clientUserId);
  return {
    simplifiedMessages,
    userIds,
    matrixUsers,
    syntheticUsers,
    messageProxyUsers,
    messageProxyIdentitiesByMessageId,
    rawMessages: visibleRawMessages,
    resetMessageId: prepared.resetMessageId,
    reactedMessages,
    activeUserBlocks: prepared.activeUserBlocks,
  };
}

async function simplifyMessage(
  context: SimplificationContext,
  msg: Message,
): Promise<{ message: SimplifiedMessageForContext; isDebug: boolean } | null> {
  const {
    persona,
    clientUserId,
    mainPersona,
    serverName,
    allPersonas,
    personaByName,
    syntheticUsers,
    matrixUsers,
    messageProxyIdentitiesByMessageId,
    messageProxyUsers,
    minimalNoticeBodies,
    messageIdMap,
  } = context;
  const isJoin = msg.type === MessageType.UserJoin;
  const isWebhook = Boolean(msg.webhookId);
  const isManagedWebhook = isManagedWebhookMessage(msg);
  const isDebug = !isJoin && (!isWebhook || isManagedWebhook) && msg.content.startsWith("$:");
  let content = isJoin
    ? `[System: <@${msg.author.id}> has just joined ${serverName}]`
    : isDebug
      ? msg.content.slice(2)
      : msg.content;
  if (!content && messageProxyIdentitiesByMessageId.get(msg.id)?.serviceId === "pluralbuddy") {
    content = extractTextDisplayContent(msg.components);
  }
  let completionContent = isJoin ? `*<@${msg.author.id}> joined ${serverName}.*` : content;
  const replyContext = await withReplyContext(context, msg, content);
  content = replyContext.content;
  content = withReactionContext(msg, content);

  const imageAttachments: SimplifiedMessageForContext["imageAttachments"] = [];
  const videoAttachments: SimplifiedMessageForContext["videoAttachments"] = [];
  const documentAttachments: NonNullable<SimplifiedMessageForContext["documentAttachments"]> = [];
  const mediaSourceMessageIds: string[] = [];
  let hasLocalMedia = false;

  if (replyContext.referencedMessage) {
    const preRefImageCount = imageAttachments.length;
    const preRefVideoCount = videoAttachments.length;
    appendSupportedMediaFromMessage(replyContext.referencedMessage, imageAttachments, videoAttachments);
    appendComponentMediaFromMessage(replyContext.referencedMessage, imageAttachments, videoAttachments);
    const referencedForwardContext = await buildForwardContext({
      message: replyContext.referencedMessage,
      content,
      imageAttachments,
      videoAttachments,
      messageIdMap,
      forwarderName:
        replyContext.referencedMessage.member?.displayName ?? replyContext.referencedMessage.author.username,
      clientUserId,
      tomoriNickname: persona.persona_nickname,
      selfDebugEnabled: persona.config.self_debug_enabled ?? false,
    });
    content = referencedForwardContext.content;
    imageAttachments.push(...extractEmojiImageAttachments(replyContext.referencedMessage.content));
    appendDocumentAttachmentsFromMessage(
      replyContext.referencedMessage,
      documentAttachments,
      replyContext.referencedMessage.id,
    );
    if (imageAttachments.length > preRefImageCount || videoAttachments.length > preRefVideoCount) {
      const mediaSourceMessageId =
        msg.reference?.channelId && msg.reference.channelId !== msg.channelId
          ? msg.id
          : replyContext.referencedMessage.id;
      tagNewMediaWithSource(imageAttachments, preRefImageCount, videoAttachments, preRefVideoCount, {
        kind: "reply",
        messageId: mediaSourceMessageId,
      });
      mediaSourceMessageIds.push(mediaSourceMessageId);
    }
  }

  let authorId = msg.author.id;
  let authorName = `<@${msg.author.id}>`;
  let authorType: "user" | "persona" = "user";
  let personaName: string | null = null;
  let authorPersonaId: number | null = null;
  let authorPersonaLineageId: number | null = null;

  if (msg.author.id === clientUserId || isDebug) {
    authorName = mainPersona?.persona_nickname ?? persona.persona_nickname;
    authorType = "persona";
    personaName = authorName;
    authorPersonaId = mainPersona?.persona_id ?? persona.persona_id ?? null;
    authorPersonaLineageId = mainPersona?.persona_lineage_id ?? persona.persona_lineage_id;
  } else if (isWebhook) {
    const webhookName = isManagedWebhook ? stripBridgePrefix(msg.author.username) : msg.author.username;
    const renderModifierSource = isManagedWebhook
      ? resolveRenderModifierSourcePersona(webhookName, personaByName)
      : null;
    const matchedPersona = isManagedWebhook
      ? (renderModifierSource?.persona ?? personaByName.get(normalizeRenderModifierName(webhookName)))
      : undefined;
    if (matchedPersona) {
      const spriteDisplayName =
        renderModifierSource && !renderModifierSource.isNeutralAppearance
          ? null
          : await resolveSpriteMessageDisplayName(msg.id, matchedPersona.persona_id, matchedPersona.persona_nickname);
      authorId = String(matchedPersona.persona_id ?? webhookName);
      authorName = spriteDisplayName ?? renderModifierSource?.displayName ?? matchedPersona.persona_nickname;
      authorType = "persona";
      personaName = matchedPersona.persona_nickname;
      authorPersonaId = matchedPersona.persona_id ?? null;
      authorPersonaLineageId = matchedPersona.persona_lineage_id;
      // Participant profiles name the persona itself, so the per-message sprite or render label stays on authorName.
      syntheticUsers.set(authorId, { displayName: matchedPersona.persona_nickname, type: "persona" });
    } else {
      const messageProxyIdentity = messageProxyIdentitiesByMessageId.get(msg.id);
      if (messageProxyIdentity) {
        authorId = messageProxyIdentity.userDiscId;
        const identityUser = await getCachedUserRow(authorId);
        authorName = identityUser?.user_nickname?.trim() || messageProxyIdentity.displayName;
        // Omit stable proxy identities from syntheticUsers because participant discovery treats synthetic entries
        // as webhooks and strips memories and aliases.
        messageProxyUsers.set(authorId, {
          serviceId: messageProxyIdentity.serviceId,
          displayName: authorName,
          senderDiscId: messageProxyIdentity.senderDiscId,
        });
      } else {
        authorId = msg.webhookId ?? msg.author.id;
        authorName = webhookName || msg.author.username;
        const cachedImpersonatedUserId = isManagedWebhook ? getCachedImpersonatedUserIdForWebhook(msg.webhookId) : null;
        if (cachedImpersonatedUserId) {
          authorId = cachedImpersonatedUserId;
        }
        const matrixId = isManagedWebhook ? extractBridgeUserId(msg.author.username) : undefined;
        if (matrixId) matrixUsers.set(matrixId, authorName);
        if (!(isManagedWebhook && isMatrixBridgeWebhookUsername(msg.author.username)) && !cachedImpersonatedUserId) {
          syntheticUsers.set(authorId, { displayName: authorName, type: "webhook" });
        }
      }
    }
  } else {
    const row = await getCachedUserRow(msg.author.id);
    authorName = row?.user_nickname || msg.member?.displayName || msg.author.globalName || msg.author.username;
  }

  const isTomoriAuthoredMessage = msg.author.id === clientUserId || authorType === "persona";
  if (content && !isTomoriAuthoredMessage) {
    content = stripAtPersonaTriggers(content, allPersonas);
    completionContent = stripAtPersonaTriggers(completionContent, allPersonas);
  }

  const preForwardImageCount = imageAttachments.length;
  const preForwardVideoCount = videoAttachments.length;
  const forwardContext = await buildForwardContext({
    message: msg,
    content,
    completionContent,
    imageAttachments,
    videoAttachments,
    messageIdMap,
    forwarderName: authorName,
    clientUserId,
    tomoriNickname: persona.persona_nickname,
    selfDebugEnabled: persona.config.self_debug_enabled ?? false,
  });
  content = forwardContext.content;
  completionContent = forwardContext.completionContent;
  if (forwardContext.mediaSource) {
    tagNewMediaWithSource(
      imageAttachments,
      preForwardImageCount,
      videoAttachments,
      preForwardVideoCount,
      forwardContext.mediaSource,
    );
    mediaSourceMessageIds.push(forwardContext.mediaSource.messageId);
  }

  const preLocalImageCount = imageAttachments.length;
  const preLocalVideoCount = videoAttachments.length;
  let hasProcessedEmbed = false;
  const minimalNoticeBody = minimalNoticeBodies.get(msg.id);
  const embedResult = processEmbedsFromMessage({
    embeds: msg.embeds,
    components: msg.components,
    minimalNoticeBody: minimalNoticeBody?.text,
    generationPrompt: minimalNoticeBody?.generationPrompt,
    content,
    completionContent,
    imageAttachments,
    isTomoriAuthoredMessage,
    selfDebugEnabled: persona.config.self_debug_enabled ?? false,
    tomoriNickname: persona.persona_nickname,
  });
  content = embedResult.content;
  completionContent = embedResult.completionContent;
  hasProcessedEmbed = embedResult.processedSystemEmbed;

  appendDirectMediaFromMessage({
    message: msg,
    imageAttachments,
    videoAttachments,
    documentAttachments,
    voiceTranscriptChatMode: persona.config.voice_transcript_chat_mode ?? false,
    spokenText: minimalNoticeBody?.spokenText,
    appendTextHint: (hint) => {
      content = content ? `${content} ${hint}` : hint;
    },
    appendCompletionText: (text) => {
      completionContent = [completionContent, text].filter(Boolean).join("\n");
    },
  });

  appendStickersFromMessage(msg, imageAttachments);
  const postedStickerLink = authorType === "persona" ? takeWebhookStickerLink(msg, imageAttachments) : null;
  if (postedStickerLink) {
    content = content.replace(postedStickerLink, "").trim();
    completionContent = completionContent.replace(postedStickerLink, "").trim();
  }
  const emojiAttachments = extractEmojiImageAttachments(msg.content);
  if (emojiAttachments.length > 0) {
    imageAttachments.push(...emojiAttachments);
  }
  appendYouTubeVideosFromContent(msg.content, videoAttachments);
  hasLocalMedia = imageAttachments.length > preLocalImageCount || videoAttachments.length > preLocalVideoCount;

  if (hasProcessedEmbed) {
    authorId = "system-embed";
    authorName = "System";
    authorType = "user";
    personaName = null;
    authorPersonaId = null;
    authorPersonaLineageId = null;
  } else if (isJoin) {
    authorId = `system-user-join:${msg.id}`;
    authorName = "System";
    authorType = "user";
    personaName = null;
    authorPersonaId = null;
    authorPersonaLineageId = null;
  }

  if (
    !content &&
    !embedResult.mediaDetails &&
    imageAttachments.length === 0 &&
    videoAttachments.length === 0 &&
    documentAttachments.length === 0
  ) {
    return null;
  }

  return {
    message: {
      id: msg.id,
      authorId,
      authorName,
      authorType,
      isSystemNotice: hasProcessedEmbed || isJoin,
      personaName,
      authorPersonaId,
      authorPersonaLineageId,
      content,
      completionContent,
      ...(hasProcessedEmbed || isJoin ? { completionSpeaker: false as const } : {}),
      createdAt: msg.createdTimestamp,
      // Dedupe `msg.id` against `mediaSourceMessageIds` because forwarded media also registers the wrapper ID.
      mediaSourceMessageIds:
        imageAttachments.length > 0 || videoAttachments.length > 0
          ? hasLocalMedia
            ? [...new Set([msg.id, ...mediaSourceMessageIds])]
            : mediaSourceMessageIds.length > 0
              ? mediaSourceMessageIds
              : undefined
          : undefined,
      imageAttachments,
      videoAttachments,
      mediaDetails: embedResult.mediaDetails,
      ...(documentAttachments.length > 0 && { documentAttachments }),
    },
    isDebug,
  };
}

export function tagNewMediaWithSource(
  imageAttachments: SimplifiedMessageForContext["imageAttachments"],
  imageStartIndex: number,
  videoAttachments: SimplifiedMessageForContext["videoAttachments"],
  videoStartIndex: number,
  source: RemoteMediaSource,
): void {
  for (let index = imageStartIndex; index < imageAttachments.length; index++) {
    const attachment = imageAttachments[index];
    if (attachment) attachment.source = source;
  }
  for (let index = videoStartIndex; index < videoAttachments.length; index++) {
    const attachment = videoAttachments[index];
    if (attachment) attachment.source = source;
  }
}

const REPLY_TARGET_FETCH_CONCURRENCY = 4;

export function getReplyContextReferenceMessageId(msg: Message): string | undefined {
  if (msg.reference?.type === MessageReferenceType.Forward || !msg.channel || !("messages" in msg.channel)) {
    return undefined;
  }
  const embedTarget = !msg.reference?.messageId ? findReplyContextTargetInMessage(msg) : null;
  if (embedTarget && embedTarget.channelId !== msg.channel.id) return undefined;
  return msg.reference?.messageId ?? embedTarget?.messageId;
}

async function withReplyContext(
  context: SimplificationContext,
  msg: Message,
  content: string,
): Promise<{ content: string; referencedMessage?: Message }> {
  const referenceMessageId = getReplyContextReferenceMessageId(msg);
  const referenced = referenceMessageId ? context.replyTargets.get(referenceMessageId) : undefined;
  if (!referenced) return { content };
  try {
    const annotation = await buildReplyReferenceContextAnnotation({
      replyMessage: msg,
      referencedMessage: referenced,
      clientUserId: context.clientUserId,
      botDisplayName: context.persona.persona_nickname,
      personaByNickname: context.personaByName,
      serverDiscId: context.serverDiscId,
      serverPersonalizationDisabled: context.persona.config.personal_memories_enabled === false,
      messageIdMap: context.messageIdMap,
      messageProxyIdentitiesByMessageId: context.messageProxyIdentitiesByMessageId,
    });
    return { content: content ? `${annotation}\n${content}` : annotation, referencedMessage: referenced };
  } catch (error) {
    log.warn("Could not annotate referenced message for context", { referenceMessageId, error });
    return { content };
  }
}

function withReactionContext(msg: Message, content: string): string {
  const annotation = buildReactionContextAnnotation(msg);
  if (!annotation) return content;
  return content ? `${content}\n${annotation}` : annotation;
}

export async function buildHistoryNamingProjection(params: {
  messages: SimplifiedMessageForContext[];
  receivingPersona: TomoriState;
  allPersonas: TomoriState[];
  guild: Message["guild"];
  personalizationEnabled: boolean;
  extraUserIds?: string[];
  webhookIds: ReadonlySet<string>;
  requestScope: ParticipantRequestScope;
}): Promise<{ userLabels: Map<string, string>; personaMentionLabels: Map<string, string> }> {
  const userLabels = new Map<string, string>();
  const personaMentionLabels = new Map<string, string>();

  const liveNames = new Map<string, string>();
  const discordNames = new Map<string, string>();
  const targetIds = new Set<string>();
  for (const targetId of params.extraUserIds ?? []) targetIds.add(targetId);
  for (const message of params.messages) {
    if (message.authorType === "user" && /^\d+$/u.test(message.authorId) && !params.webhookIds.has(message.authorId)) {
      targetIds.add(message.authorId);
      liveNames.set(message.authorId, message.authorName);
    }
    if (message.authorPersonaLineageId != null && message.content) {
      for (const match of message.content.matchAll(/<@!?(\d+)>/gu)) {
        if (match[1]) targetIds.add(match[1]);
      }
    }
  }

  const targetRows = new Map<string, NonNullable<Awaited<ReturnType<typeof getCachedUserRow>>>>();
  await Promise.all(
    [...targetIds].map(async (targetId) => {
      const [row, member] = await Promise.all([
        getCachedUserRow(targetId),
        params.guild ? fetchParticipantMember(params.guild, targetId, params.requestScope) : Promise.resolve(null),
      ]);
      if (row?.user_id) targetRows.set(targetId, row);
      if (member) {
        liveNames.set(targetId, member.displayName);
        discordNames.set(targetId, member.displayName);
      }
    }),
  );
  const blacklistedIds = new Set(
    params.guild ? await userRepository.getBlacklistedMemberIds(params.receivingPersona.server_id) : [],
  );

  const personaByLineage = new Map<number, TomoriState>();
  for (const persona of params.allPersonas) {
    if (persona.persona_lineage_id != null) personaByLineage.set(persona.persona_lineage_id, persona);
  }
  if (params.receivingPersona.persona_lineage_id != null) {
    personaByLineage.set(params.receivingPersona.persona_lineage_id, params.receivingPersona);
  }

  const pairs: Array<{ userId: number; personaLineageId: number }> = [];
  const receivingLineage = params.receivingPersona.persona_lineage_id;
  for (const [targetId, row] of targetRows) {
    if (!params.personalizationEnabled || blacklistedIds.has(targetId)) continue;
    if (receivingLineage != null && row.user_id) {
      pairs.push({ userId: row.user_id, personaLineageId: receivingLineage });
    }
  }
  for (const message of params.messages) {
    if (message.authorPersonaLineageId == null || !message.content) continue;
    for (const match of message.content.matchAll(/<@!?(\d+)>/gu)) {
      if (!params.personalizationEnabled || (match[1] && blacklistedIds.has(match[1]))) continue;
      const row = match[1] ? targetRows.get(match[1]) : null;
      if (row?.user_id) pairs.push({ userId: row.user_id, personaLineageId: message.authorPersonaLineageId });
    }
  }
  const preferences = await userNamingRepository.loadPreferences(pairs);

  const resolveFor = (targetId: string, lineageId: number, persona: TomoriState): string | null => {
    const row = targetRows.get(targetId);
    if (!row?.user_id) return null;
    const canUsePersonalizedNaming = params.personalizationEnabled && !blacklistedIds.has(targetId);
    return resolveEffectiveUserNaming({
      liveDisplayName: (canUsePersonalizedNaming ? liveNames.get(targetId) : discordNames.get(targetId)) ?? targetId,
      global: {
        userNickname: canUsePersonalizedNaming ? row.user_nickname : null,
        prefixOverride: canUsePersonalizedNaming ? (row.prefix_override ?? null) : null,
        suffixOverride: canUsePersonalizedNaming ? (row.suffix_override ?? null) : null,
        addressingStyle: canUsePersonalizedNaming ? (row.addressing_style ?? null) : null,
      },
      persona: canUsePersonalizedNaming ? persona.naming_config : undefined,
      preference: canUsePersonalizedNaming
        ? preferences.get(userPersonaNamingPairKey(row.user_id, lineageId))
        : undefined,
    }).formattedName;
  };

  if (receivingLineage != null) {
    for (const targetId of targetRows.keys()) {
      const formatted = resolveFor(targetId, receivingLineage, params.receivingPersona);
      if (formatted) userLabels.set(targetId, formatted);
    }
  }
  for (const message of params.messages) {
    const lineageId = message.authorPersonaLineageId;
    const persona = lineageId == null ? null : personaByLineage.get(lineageId);
    if (lineageId == null || !persona || !message.content) continue;
    for (const match of message.content.matchAll(/<@!?(\d+)>/gu)) {
      const targetId = match[1];
      if (!targetId) continue;
      const formatted = resolveFor(targetId, lineageId, persona);
      if (formatted) personaMentionLabels.set(`${lineageId}:${targetId}`, formatted);
    }
  }
  return { userLabels, personaMentionLabels };
}
