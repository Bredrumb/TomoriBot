import { voiceRelayForTextTurn } from "@/utils/voice/voiceRelay";
import { isVoiceChannelHistoryBlocked, readVoiceChannelHistory } from "@/utils/voice/voiceChannelHistory";
import { applyPromptLayoutInserts } from "@/utils/text/context/promptLayout";
import { getBlockComparableAuthorId, loadActivePersonaUserBlocks } from "@/utils/chat/historyAuthorFilter";
import {
  buildHistoryNamingProjection,
  getReplyContextReferenceMessageId,
  prepareTextHistory,
  simplifyPreparedTextHistory,
  tagNewMediaWithSource,
} from "@/utils/chat/historySimplifier";
import { isHistoryWindowMessageDeleted, readChannelHistory } from "@/utils/chat/historyWindow";
import { isIdentityImpersonation } from "@/utils/chat/impersonationIdentity";
import { getTextLookupResults } from "@/utils/chat/recentLookupResults";
import { verifyMessageWebhook, isManagedWebhookMessage } from "@/utils/chat/webhookIdentity";
import { botLacksMessageHistory, getChannelReadPermissions } from "@/utils/discord/channelReadAccess";
import { isSpokenChannelTarget, normalizeSpokenChannelName } from "@/utils/discord/targetResolver";
import type { Message } from "discord.js";
import { ChannelType, PermissionFlagsBits } from "discord.js";
import type { ForcedMention } from "@/types/discord/mentions";
import { ContextItemTag, type StructuredContextItem } from "@/types/misc/context";
import { PrivacyLevel, type ServerEmojiRow, type ServerStickerRow } from "@/types/db/schema";
import { voiceHistoryPrivacy } from "@/utils/voice/voicePrivacyGuard";
import { getCachedBlacklistStatus, getCachedPrivacyLevel, getCachedUserRow } from "@/utils/cache/userCache";
import { resolveBlacklistedAuthorIds } from "@/utils/moderation/serverBlacklist";
import { loadEmojiStickerCache } from "@/utils/cache/emojiStickerCache";
import { buildForcedMentionsForUser } from "@/utils/discord/mentionHelper";
import { normalizeMessageFetchLimit } from "@/utils/discord/messageFetchLimit";
import { getGuildMcpManager } from "@/utils/mcp/guildMcpManager";
import { log } from "@/utils/misc/logger";
import {
  type DeliberateToolIntentMatch,
  resolveDeliberateToolScope,
  matchesLocaleDeliberateToolPack,
  resolveDeliberateToolContextTurns,
  resolveDeliberateToolMode,
} from "@/utils/tools/deliberateToolMode";
import { buildContext, convertMentions, type SimplifiedMessageForContext } from "@/utils/text/contextBuilder";
import { sliceToRecentSpeakerTurns } from "@/utils/text/context/dialogueHistory";
import { resolveTurnAssistantPrefill } from "@/utils/chat/assistantPrefill";
import { getCachedChannelPrompt } from "@/utils/cache/channelPromptCache";
import { getCachedChannelContextNote } from "@/utils/cache/channelContextNoteCache";
import { MessageIdMap } from "@/utils/text/messageIdMap";
import { stripBridgePrefix, isBridgeUserId } from "@/utils/bridges";
import {
  hasCachedVoiceTranscriptOutcome,
  setCachedVoiceTranscript,
  setVoiceTranscriptUnavailable,
} from "@/utils/audio/voiceTranscriptCache";
import { isAudioAttachment, transcribeMessageAudioAttachment } from "@/utils/audio/audioAttachmentTranscription";
import { resolveImpersonatedIdentity } from "@/utils/chat/webhookIdentity";
import {
  answersQueuedTriggerMessage,
  buildQueuedReplyDirective,
  normalizeTailDirective,
} from "@/utils/chat/contextDirectives";
import { excludeMessagesAwaitingOwnTurn, oldestMessageAwaitingOwnTurn } from "@/utils/chat/channelQueue";
import { recordChatContextHistory, recordChatDiagnostic } from "@/utils/chat/diagnosticTimeline";
import {
  ensureMessageProxyMessageIdentity,
  resolveCachedMessageProxyIdentity,
  type MessageProxyHistoryIdentity,
} from "@/utils/messageProxy/historyAttribution";
import {
  appendTailDirectives,
  buildReplyReferenceContextAnnotation,
  appendInjectedContextItems,
  mergeForcedMentions,
  stripAtPersonaTriggers,
} from "@/utils/chat/contextAnnotations";
import {
  appendComponentMediaFromMessage,
  appendStickersFromMessage,
  appendSupportedMediaFromMessage,
  appendYouTubeVideosFromContent,
} from "@/utils/chat/contextMedia";
import { processEmbedsFromMessage } from "@/utils/chat/contextEmbeds";
import { normalizeRenderModifierName, resolveRenderModifierSourcePersona } from "@/utils/discord/renderModifierParser";
import { isSeededTurnAnchor } from "@/utils/discord/turnAnchor";
import { getCachedPersonaSprites } from "@/utils/cache/personaSpriteCache";
import type { SpokenTurn, StreamingContext } from "@/types/tool/interfaces";
import type { ChatTurn, ChatTurnContext, LockedChatTurn } from "@/utils/chat/types";
import { attachPersonaMentionMapToContextItems, buildPersonaMentionCatalog } from "@/utils/text/personaMentionHandles";
import { resolveReunionNote } from "@/utils/chat/reunionPresence";
import {
  createParticipantRequestScope,
  prepareParticipantContext,
  type ParticipantRequestScope,
  type PreparedParticipantContext,
} from "@/utils/text/participants/preparation";
import { createExpressionDeliveryState } from "@/utils/chat/expressionDelivery";
import { CONDITIONING_INTERACTION_RESPONSE_TEMPLATE } from "@/utils/conditioning/conditioningInteractionContext";
import { createToolPromptMacroResolverForState } from "@/utils/tools/toolPromptMacros";
import { resolveEffectivePersona, resolvePromptPersona } from "@/utils/provider/textModelSelection";

import {
  chatTurnContextTimings,
  measureChatTurnStage,
  recordChatTurnConfiguration,
  recordChatTurnFlags,
  recordChatTurnHistory,
} from "@/utils/chat/turnLatency";

const participantRequestScopes = new WeakMap<LockedChatTurn, ParticipantRequestScope>();
const HISTORY_WARNING_INTERVAL_MS = 15 * 60_000;
const nextHistoryWarning = new WeakMap<Message["channel"], number>();

// Speaker-facing context uses the synthetic proxy identity instead of the host account, because resolveReunionNote
// clocks each member's timeline on it.
function resolveProxiedIdentity(message: Message): { name: string | null; userDiscId: string | null } {
  const identity = resolveCachedMessageProxyIdentity(message);
  return { name: identity?.displayName ?? null, userDiscId: identity?.userDiscId ?? null };
}

// A borrowed trigger's author is a bystander, so their personal override must not steer the turn.
export function resolveTurnDeliberateToolMode(turn: ChatTurn): boolean {
  const personalMode = turn.lockedTurn.admission.incoming.borrowsTriggerMessage
    ? "follow"
    : (turn.userRow.personal_deliberate_tool_mode ?? "follow");
  return resolveDeliberateToolMode(turn.persona.config.deliberate_tool_mode, personalMode);
}

const DEFAULT_SPOKEN_REPLY_SPEAKER_TURNS = 6;
const MAX_SPOKEN_REPLY_SPEAKER_TURNS = 24;

function spokenReplySpeakerTurns(value: number | undefined, isFromQueue: boolean): number {
  if (typeof value !== "number" || !Number.isFinite(value) || (isFromQueue && value === 0)) {
    return DEFAULT_SPOKEN_REPLY_SPEAKER_TURNS;
  }
  return Math.min(Math.max(Math.trunc(value), 1), MAX_SPOKEN_REPLY_SPEAKER_TURNS);
}

export async function buildChatTurnContext(turn: ChatTurn): Promise<ChatTurnContext> {
  recordChatTurnConfiguration(turn.persona.llm.llm_provider, turn.persona.config);
  const incoming = turn.lockedTurn.admission.incoming;
  const identityImpersonation = isIdentityImpersonation(incoming);
  const { client, message } = incoming;
  const channel = message.channel;
  const messageIdMap = new MessageIdMap();
  const streamingContext: StreamingContext = {
    disableYouTubeProcessing: false,
    disableProfilePictureProcessing: false,
    disableGifProcessing: false,
    disableCrossChannelMessage: false,
    disableMessageMetadataContext: false,
    forceReason: incoming.forceReason,
    isManuallyTriggered: incoming.isManuallyTriggered,
    disableSkill: incoming.manualSkill,
    suppressUserErrors: !turn.shouldSurfaceUserErrors,
    textCredentialSource: turn.textCredentialSource,
    disableAllTools: incoming.isUserImpersonation,
    emptyResponseRetryCount: incoming.retryCount,
    messageIdMap,
    triggererUserId: turn.userRow.user_id,
    triggererDiscId: turn.userRow.user_disc_id,
    triggerMessageId: message.id,
    forcedMentions: await resolveForcedMentions(turn),
    ...(incoming.naturalNudge?.targetUserDiscId && {
      mentionableUserIds: [incoming.naturalNudge.targetUserDiscId],
    }),
  };

  if (incoming.manualStreamingContextOverrides) {
    Object.assign(streamingContext, incoming.manualStreamingContextOverrides);
  }
  streamingContext.suppressUserErrors = !turn.shouldSurfaceUserErrors || streamingContext.suppressUserErrors === true;
  streamingContext.deliveryMode = identityImpersonation ? "user_impersonation" : "persona";
  streamingContext.deliveryReceipts = [];

  // Allocate reply notice state for all queued turns (not just alters) because main personas switch to webhooks
  // on sprites and uiUpdater gates the send on real webhook delivery.
  if (incoming.isFromQueue) {
    streamingContext.replyNoticeState = { attempted: false, sent: false };
  }

  // Disable recent-message reply tool on queued replies so a second delivery route cannot overwrite the active
  // persona's streamed text or mix persona identities.
  if (answersQueuedTriggerMessage(incoming)) {
    streamingContext.disableRecentMessageReplyTool = true;
  }

  if (
    !streamingContext.disableAllTools &&
    !streamingContext.disableCrossChannelMessage &&
    !streamingContext.spokenTurn
  ) {
    streamingContext.voiceRelay = voiceRelayForTextTurn(turn);
  }
  const { spokenTurn } = streamingContext;
  const lookups = spokenTurn ? spokenTurn.lookups?.results : getTextLookupResults(channel.id);
  const replyWillBeSpoken = spokenTurn !== undefined;
  if (spokenTurn) streamingContext.disableAllTools = spokenTurn.toolNames.length === 0;
  const assets = await measureChatTurnStage("assets_ms", () => loadPersonaAssets(turn, replyWillBeSpoken));
  const history = await measureChatTurnStage("history_build_ms", () =>
    buildSimplifiedHistory(turn, messageIdMap, spokenTurn),
  );

  streamingContext.speechToolState = { userId: turn.personalRoutingUserId ?? undefined };
  streamingContext.imageToolState = {
    userId: turn.personalRoutingUserId,
    hasImages: history.simplifiedMessages.some((message) =>
      message.imageAttachments.some((attachment) => !attachment.isEmoji),
    ),
  };
  let impersonatedUserNickname: string | undefined;
  let impersonatedUserPrompt: string | undefined;
  if (spokenTurn && incoming.impersonatedUserId) {
    impersonatedUserNickname = turn.triggererFormattedName;
  } else if (incoming.isUserImpersonation && incoming.impersonatedUserId) {
    const impersonatedUserRow = await getCachedUserRow(incoming.impersonatedUserId);
    impersonatedUserPrompt = incoming.replyAsPersona
      ? undefined
      : (impersonatedUserRow?.impersonation_prompt ?? undefined);
    const identity = await resolveImpersonatedIdentity(
      client,
      turn.guild,
      incoming.impersonatedUserId,
      impersonatedUserRow?.user_nickname,
    );
    impersonatedUserNickname = identity.displayName;
  }

  const deliberateToolModeActive = resolveTurnDeliberateToolMode(turn);
  const reminder =
    incoming.reminderRecipientID || incoming.reminderData?.self_reminder ? incoming.reminderData : undefined;
  const deliberateToolContextTurns = resolveDeliberateToolContextTurns(
    turn.persona.config.deliberate_tool_context_turns,
  );
  const deliberateToolTriggerMatchByToolName = new Map<string, DeliberateToolIntentMatch>();
  if (reminder && deliberateToolModeActive) streamingContext.disableTaskCreation = true;
  if (!spokenTurn || spokenTurn.toolNames.length > 0) {
    const deliberateToolIntentText = reminder ? `${message.content}\n${reminder.reminder_purpose}` : message.content;
    const channelLookGuild = turn.guild;
    const channelLookSpeaker =
      deliberateToolModeActive &&
      turn.persona.config.cross_channel_messaging_enabled &&
      spokenTurn?.toolNames.includes("interact_with_channel") &&
      !incoming.borrowsTriggerMessage
        ? incoming.manualTriggerInvoker?.member
        : undefined;
    const { allowedToolNames: deliberateToolAllowedNames, matches: deliberateToolTriggerMatches } =
      await resolveDeliberateToolScope({
        persona: turn.persona,
        messages: history.rawMessages,
        simplifiedMessages: history.simplifiedMessages,
        trigger: message,
        clientUserId: client.user?.id,
        active: deliberateToolModeActive,
        isDMChannel: turn.isDMChannel,
        isRpChannel: assets.isRpChannel,
        isUserImpersonation: turn.isUserImpersonation,
        intentText: deliberateToolIntentText,
        endTurnAfterTools: streamingContext.endTurnAfterTools,
        spoken: spokenTurn !== undefined,
        mcpTools: spokenTurn?.mcpTools,
        isSpokenChannelName:
          channelLookGuild && channelLookSpeaker
            ? (name) => {
                const normalizedName = normalizeSpokenChannelName(name);
                if (!normalizedName) return false;
                return channelLookGuild.channels.cache.some((candidate) => {
                  if (
                    !isSpokenChannelTarget(candidate) ||
                    normalizeSpokenChannelName(candidate.name) !== normalizedName
                  ) {
                    return false;
                  }
                  const access = getChannelReadPermissions(candidate, channelLookSpeaker);
                  return (
                    access.canView &&
                    access.canReadHistory &&
                    (candidate.type !== ChannelType.PrivateThread ||
                      candidate.members.cache.has(channelLookSpeaker.id) ||
                      access.permissions?.has(PermissionFlagsBits.ManageThreads) === true)
                  );
                });
              }
            : undefined,
      });

    if (
      reminder &&
      (/\b(voice|audio|speech|say\s+(?:it|this)\s+out\s+loud|spoken)\b/i.test(reminder.reminder_purpose) ||
        matchesLocaleDeliberateToolPack("voice", reminder.reminder_purpose))
    ) {
      deliberateToolAllowedNames.push("generate_voice_message");
      deliberateToolTriggerMatches.push({
        toolName: "generate_voice_message",
        trigger: "voice reminder delivery",
        source: "built-in",
      });
    }

    if (deliberateToolModeActive && incoming.naturalNudge) {
      for (const toolName of incoming.naturalNudge.toolNames) {
        deliberateToolAllowedNames.push(toolName);
        deliberateToolTriggerMatches.push({ toolName, trigger: "natural idle nudge", source: "built-in" });
      }
    }

    if (streamingContext.disableTaskCreation) {
      for (let index = deliberateToolAllowedNames.length - 1; index >= 0; index--) {
        if (deliberateToolAllowedNames[index] === "create_task") deliberateToolAllowedNames.splice(index, 1);
      }
    }

    for (const match of deliberateToolTriggerMatches) {
      if (
        deliberateToolAllowedNames.includes(match.toolName) &&
        !deliberateToolTriggerMatchByToolName.has(match.toolName)
      ) {
        deliberateToolTriggerMatchByToolName.set(match.toolName, match);
      }
    }

    const mcpToolNames = spokenTurn?.mcpTools
      ? await getGuildMcpManager()
          .getGuildMCPRouting(turn.persona.server_id, "connected")
          .then(
            ({ routes }) => [...routes.keys()],
            () => [],
          )
      : [];
    const allowedToolNames = spokenTurn
      ? [...spokenTurn.toolNames, ...mcpToolNames].filter(
          (name) =>
            !deliberateToolModeActive ||
            deliberateToolAllowedNames.includes(name) ||
            (name === "manage_task" && deliberateToolAllowedNames.includes("create_task")),
        )
      : deliberateToolAllowedNames;
    const deliberateToolIntent =
      allowedToolNames.length > 0 || (!spokenTurn && (streamingContext.endTurnAfterTools?.length ?? 0) > 0);
    const toolsDisabledByDeliberateMode =
      !streamingContext.disableAllTools && deliberateToolModeActive && !deliberateToolIntent;

    if (toolsDisabledByDeliberateMode) {
      streamingContext.disableAllTools = true;
      log.info(`Deliberate tool mode: suppressing tools for turn in channel ${channel.id} (no explicit tool intent)`);
    } else if (
      !streamingContext.disableAllTools &&
      (spokenTurn || (deliberateToolModeActive && allowedToolNames.length))
    ) {
      streamingContext.deliberateToolAllowedNames = Array.from(new Set(allowedToolNames));
    }
    if (deliberateToolModeActive && streamingContext.deliberateToolAllowedNames?.length) {
      log.info(
        `Deliberate tool mode: allowing scoped tools for turn in channel ${channel.id}: ${streamingContext.deliberateToolAllowedNames.join(", ")}`,
      );
    }
  }

  const effectivePersona = resolveEffectivePersona(
    turn.persona,
    assets.isRpChannel,
    !!streamingContext.disableAllTools,
  );
  // Generation re-resolves the route from `effectivePersona` and swaps credentials when the
  // provider changes, so only the prompt state carries the planned model.
  const { promptPersona } = await resolvePromptPersona(
    {
      state: effectivePersona,
      textCredentialSource: turn.textCredentialSource,
      personalRoutingUserId: turn.personalRoutingUserId,
      personalTextProvider: turn.personalTextProvider,
      supporterFundingScope: turn.supporterFunding?.fundingScope ?? null,
      channel,
      isUserImpersonation: incoming.isUserImpersonation,
      replyAsPersona: incoming.replyAsPersona,
      hasSceneModelSelection: Boolean(incoming.sceneTurn?.modelSelection),
      llmOverrideCodename: incoming.llmOverrideCodename,
      llmOverrideProvider: incoming.llmOverrideProvider,
    },
    !!streamingContext.disableAllTools,
  );
  const promptMessageHistory = spokenTurn
    ? sliceToRecentSpeakerTurns(
        history.simplifiedMessages,
        spokenReplySpeakerTurns(spokenTurn.speakerTurns, incoming.isFromQueue),
      )
    : history.simplifiedMessages;

  let preparedParticipantContext: PreparedParticipantContext | null = null;
  let historyNaming: Awaited<ReturnType<typeof buildHistoryNamingProjection>> | undefined;
  let participantMs = 0;
  if (!spokenTurn) {
    let participantRequestScope = participantRequestScopes.get(turn.lockedTurn);
    if (!participantRequestScope) {
      participantRequestScope = createParticipantRequestScope();
      participantRequestScopes.set(turn.lockedTurn, participantRequestScope);
    }
    const participantStartedAt = performance.now();
    preparedParticipantContext = await measureChatTurnStage("participant_ms", () =>
      prepareParticipantContext({
        client,
        guildId: turn.serverDiscId,
        simplifiedMessageHistory: promptMessageHistory,
        personas: turn.allPersonas,
        activePersona: effectivePersona,
        visibleUserIds: [...history.userIds],
        syntheticUsers: history.syntheticUsers,
        matrixUsers: history.matrixUsers,
        messageProxyUsers: history.messageProxyUsers,
        responderPersonaIds: new Set(turn.triggeredPersonaIds),
        requestScope: participantRequestScope,
      }),
    );
    participantMs = performance.now() - participantStartedAt;
    historyNaming = await measureChatTurnStage("naming_ms", () =>
      buildHistoryNamingProjection({
        messages: promptMessageHistory,
        receivingPersona: effectivePersona,
        allPersonas: turn.allPersonas,
        guild: message.guild,
        personalizationEnabled: effectivePersona.config.personal_memories_enabled !== false,
        extraUserIds: incoming.impersonatedUserId ? [incoming.impersonatedUserId] : [],
        webhookIds: new Set(history.rawMessages.flatMap((msg) => (msg.webhookId ? [msg.webhookId] : []))),
        requestScope: participantRequestScope,
      }),
    );
  }
  if (incoming.impersonatedUserId) {
    impersonatedUserNickname = historyNaming?.userLabels.get(incoming.impersonatedUserId) ?? impersonatedUserNickname;
    streamingContext.impersonatedSpeakerLabel = impersonatedUserNickname;
  }

  const channelPromptOverride = effectivePersona.server_id
    ? await getCachedChannelPrompt(effectivePersona.server_id, channel.id)
    : null;

  // Channel context note adds alongside persona notes; the global note applies only when neither is set.
  const channelContextNote = effectivePersona.server_id
    ? await getCachedChannelContextNote(effectivePersona.server_id, channel.id)
    : null;

  // Reunion state keys on persona lineage (cross-server) and verified proxy identity so one delivery consumes
  // the greeting everywhere.
  const proxiedIdentity = resolveProxiedIdentity(message);
  const proxiedSpeakerName = proxiedIdentity.userDiscId
    ? (await getCachedUserRow(proxiedIdentity.userDiscId))?.user_nickname?.trim() || proxiedIdentity.name
    : null;
  // A system turn borrows a bystander's message as its trigger, so it must neither greet nor clock them.
  const { note: reunionNote, presence: reunionPresence } =
    incoming.borrowsTriggerMessage || spokenTurn?.unprompted
      ? { note: null, presence: null }
      : await measureChatTurnStage("reunion_ms", () =>
          resolveReunionNote({
            turn,
            effectivePersona,
            spokenTurn,
            isUserImpersonation: identityImpersonation,
            // A chain turn carries the originator's clock but answers a persona, so it must not greet or clock them.
            isPersonaSpeaker: turn.isSelfMessage || (incoming.sceneTurn?.turnIndex ?? 0) > 0,
            proxiedIdentityName: proxiedIdentity.name,
            proxiedIdentityUserDiscId: proxiedIdentity.userDiscId,
          }),
        );

  const personaId = effectivePersona.persona_id;
  const lookupTrigger = spokenTurn?.lookups?.sources.at(-1)?.id ?? message.id;
  if (!spokenTurn && personaId != null && !incoming.borrowsTriggerMessage && !identityImpersonation) {
    lookups?.advance(personaId, lookupTrigger);
  }
  const allowLookups =
    lookups &&
    personaId != null &&
    effectivePersona.config.web_search_enabled &&
    !incoming.borrowsTriggerMessage &&
    !identityImpersonation &&
    turn.userRow.privacy_level !== PrivacyLevel.FULL;
  const triggerEntry = history.simplifiedMessages.find(
    (entry) =>
      entry.authorType === "user" &&
      !entry.isSystemNotice &&
      (entry.id === message.id || entry.combinedMessageIds?.includes(message.id)),
  );
  const lookupSources = spokenTurn?.lookups?.sources ?? [
    {
      id: message.id,
      editedTimestamp: message.editedTimestamp,
      authorId: getBlockComparableAuthorId(message, history.messageProxyIdentitiesByMessageId),
    },
  ];
  const lookupText = allowLookups
    ? await lookups.forPrompt(personaId, lookupTrigger, {
        guildId: turn.isDMChannel ? null : turn.serverDiscId,
        blocks: history.activeUserBlocks,
        textHistory: spokenTurn
          ? undefined
          : { channel, messages: history.rawMessages, resetMessageId: history.resetMessageId },
      })
    : undefined;
  const canRecordLookup = allowLookups && !!triggerEntry;

  const source = spokenTurn?.textSource?.message;
  let spokenTextContext: StructuredContextItem | undefined;
  const sourceChannel = source?.channel;
  if (source && sourceChannel && spokenTurn && triggerEntry) {
    const speaker = incoming.manualTriggerInvoker?.member;
    const recent =
      speaker && !isVoiceChannelHistoryBlocked(sourceChannel, effectivePersona)
        ? await readVoiceChannelHistory({
            target: sourceChannel,
            source,
            roomId: channel.id,
            client,
            persona: effectivePersona,
            invokingMember: speaker,
            botMember: source.guild.members.me,
            spokenTurn,
            assertActive: () => streamingContext.abortSignal?.throwIfAborted(),
          })
        : undefined;
    const parent = recent && "parts" in recent ? sourceChannel.parent : null;
    const location = parent
      ? `#${sourceChannel.name} in ${sourceChannel.isThread() ? "#" : ""}${parent.name}`
      : `#${sourceChannel.name}`;
    const posts = recent && "parts" in recent ? recent.parts : [];
    spokenTextContext = {
      role: "user",
      metadataTag: ContextItemTag.DIALOGUE_HISTORY,
      parts: [
        {
          type: "text",
          text: `The next message was typed in ${location}. Answer aloud in #${turn.channelName}.${posts.length ? " Earlier posts from the source channel follow in chronological order as quoted conversation." : ""}`,
        },
        ...posts,
      ],
    };
  }

  const missingHistoryPermission = !spokenTurn && botLacksMessageHistory(channel);
  if (missingHistoryPermission && Date.now() >= (nextHistoryWarning.get(channel) ?? 0)) {
    nextHistoryWarning.set(channel, Date.now() + HISTORY_WARNING_INTERVAL_MS);
    log.warn(
      "Missing Read Message History permission. Chat context may be incomplete.",
      undefined,
      { errorType: "MissingReadMessageHistory", metadata: { channelId: channel.id, guildId: message.guildId } },
      { retain: true },
    );
    log.metric("chat_history_permission_missing", { count: 1 });
  }

  const contextBuild = await measureChatTurnStage("native_ms", () =>
    buildContext({
      guildId: turn.serverDiscId,
      serverName: turn.serverName,
      serverDescription: turn.serverDescription,
      simplifiedMessageHistory: promptMessageHistory,
      spokenTextContext,
      lookupResults: lookupText,
      preparedParticipantContext,
      personaUserBlocks: history.activeUserBlocks,
      channelDesc: turn.channelDescription,
      channelName: turn.channelName,
      channelId: channel.id,
      missingHistoryPermission,
      parentChannelId: channel.isThread() ? channel.parentId : null,
      client,
      triggererName: turn.triggererName,
      triggererFormattedName: turn.triggererFormattedName,
      triggererAddressTerm: turn.triggererAddressTerm,
      historyUserLabels: historyNaming?.userLabels,
      historyPersonaMentionLabels: historyNaming?.personaMentionLabels,
      // This id pays for memory search, so a borrowed trigger's author must not reach it.
      triggererUserId: turn.personalRoutingUserId ?? undefined,
      emojiStrings: assets.emojiStrings,
      tomoriNickname: effectivePersona.persona_nickname,
      tomoriAttributes: effectivePersona.attribute_list,
      tomoriConfig: effectivePersona.config,
      channelPromptOverride,
      channelContextNote,
      reunionNote,
      personaPrompt: effectivePersona.persona_prompt ?? null,
      personaLineageId: effectivePersona.persona_lineage_id,
      isDMChannel: turn.isDMChannel,
      snapshot: { ...turn.requestSnapshot, tomoriState: promptPersona },
      preloadedEmojis: assets.loadedEmojis,
      preloadedStickers: assets.loadedStickers,
      preloadedCustomExpressions: assets.loadedCustomExpressions,
      isUserImpersonation: identityImpersonation,
      spokenOutput: replyWillBeSpoken ? "reply" : undefined,
      impersonatedUserId: incoming.impersonatedUserId,
      shortTermMemoryUserId: incoming.naturalNudge?.targetUserDiscId,
      impersonatedUserNickname,
      impersonatedUserPrompt,
      deliberateToolAllowedNames: streamingContext.deliberateToolAllowedNames,
      toolStreamContext: streamingContext,
      messageIdMap,
    }),
  );

  // Mirror buildPersonaSpriteContextItem gating so queued-reply directives offer sprite openings only when the
  // sprite prompt was injected.
  const allowSpriteLabel =
    !spokenTurn &&
    !identityImpersonation &&
    typeof effectivePersona.persona_id === "number" &&
    (await getCachedPersonaSprites(effectivePersona.persona_id).catch(() => [])).length > 0;

  let injectedContextItems = incoming.injectedContextItems;
  let builtContextItems = contextBuild.contextItems;
  if (incoming.conditioningInteraction && !incoming.isUserImpersonation) {
    const resolver = createToolPromptMacroResolverForState(
      promptPersona,
      streamingContext.deliberateToolAllowedNames,
      streamingContext,
    );
    const hint = ["hug", "kiss"].includes(incoming.conditioningInteraction.action)
      ? await resolver.expand(CONDITIONING_INTERACTION_RESPONSE_TEMPLATE)
      : "";
    injectedContextItems = await Promise.all(
      (injectedContextItems ?? []).map(async (item) => {
        if (item.messageId !== message.id) return item;
        const historyItem = builtContextItems.find((entry) => entry.messageId === message.id);
        const parts = await Promise.all(
          [...item.parts, ...(historyItem?.parts.slice(1) ?? [])].map(async (part, index) => {
            if (part.type !== "text" || index !== 0) return part;
            const text = await convertMentions(
              normalizeTailDirective(part.text),
              client,
              turn.serverDiscId,
              turn.triggererName,
              effectivePersona.persona_nickname,
              effectivePersona.config.personal_memories_enabled,
              turn.requestSnapshot,
              "preserve",
            );
            return { ...part, text: `[System: ${text}${hint ? ` ${hint}` : ""}]` };
          }),
        );
        const completionText =
          item.completionText === undefined
            ? undefined
            : await convertMentions(
                item.completionText,
                client,
                turn.serverDiscId,
                turn.triggererName,
                effectivePersona.persona_nickname,
                effectivePersona.config.personal_memories_enabled,
                turn.requestSnapshot,
                "preserve",
              );
        return { ...item, parts, completionText, mediaDescriptors: historyItem?.mediaDescriptors };
      }),
    );
    builtContextItems = builtContextItems.filter((item) => item.messageId !== message.id);
  }

  const contextItems = attachPersonaMentionMapToContextItems(
    appendTailDirectives({
      build: { ...contextBuild, contextItems: appendInjectedContextItems(builtContextItems, injectedContextItems) },
      personaName: identityImpersonation ? null : turn.persona.persona_nickname,
      lastMessage: history.simplifiedMessages.at(-1),
      manualTrigger:
        !!incoming.isManuallyTriggered &&
        !incoming.manualSkill &&
        !incoming.sceneTurn &&
        !identityImpersonation &&
        !incoming.reasoningQuery &&
        !incoming.reminderRecipientID &&
        !incoming.reminderData?.self_reminder &&
        !incoming.naturalNudge,
      forceContinuation: incoming.fastRegeneration?.action === "continue",
      reasoningQuery: incoming.reasoningQuery,
      manualSystemPrompt: incoming.manualSystemPrompt,
      queuedDirective: resolveQueuedDirective({ turn, messageIdMap, allowSpriteLabel, proxiedSpeakerName }),
    }),
    buildPersonaMentionCatalog(turn.allPersonas),
  );

  let nativeContextItems = contextBuild.nativeContextItems ? [...contextBuild.nativeContextItems] : undefined;
  if (nativeContextItems && incoming.conditioningInteraction && !incoming.isUserImpersonation) {
    nativeContextItems = appendInjectedContextItems(
      nativeContextItems.filter((item) => item.messageId !== message.id),
      injectedContextItems?.filter((item) => item.messageId === message.id),
    );
  }
  if (nativeContextItems) {
    const nativeInjections = spokenTurn?.unprompted
      ? injectedContextItems
      : injectedContextItems?.filter((item) => item.metadataTag === ContextItemTag.SPOKEN_REPLY_INSTRUCTION);
    nativeContextItems = appendInjectedContextItems(nativeContextItems, nativeInjections);
    applyPromptLayoutInserts(nativeContextItems, [
      { tag: "stm_content", items: contextBuild.memoryInjectionItems ?? [], depth: contextBuild.memoryInjectionDepth },
    ]);
  }
  const assistantPrefill = await resolveTurnAssistantPrefill({
    incoming,
    persona: effectivePersona,
    client,
    serverDiscId: turn.serverDiscId,
    triggererName: turn.triggererName,
    requestSnapshot: turn.requestSnapshot,
  });
  const carried = incoming.carriedExpressionDelivery;
  const expressionDelivery =
    carried && carried.personaId === effectivePersona.persona_id ? carried.state : createExpressionDeliveryState();

  recordChatTurnConfiguration(effectivePersona.llm.llm_provider, effectivePersona.config);
  recordChatTurnFlags({
    rag: contextItems.some((item) => item.metadataTag === ContextItemTag.KNOWLEDGE_SERVER_DOCUMENTS),
  });
  recordChatDiagnostic({ kind: "context_built", ...chatTurnContextTimings(), participantMs });
  return {
    turn,
    recordLookup: canRecordLookup
      ? (tool, text) => {
          if (!spokenTurn || spokenTurn.lookups?.canRecord())
            lookups.record(personaId, lookupTrigger, lookupSources, tool, text);
        }
      : undefined,
    client,
    message,
    channel,
    guild: turn.guild,
    locale: turn.lockedTurn.admission.locale,
    serverDiscId: turn.serverDiscId,
    userDiscId: turn.userDiscId,
    triggererUserId: turn.userRow.user_id,
    isDMChannel: turn.isDMChannel,
    isFromQueue: incoming.isFromQueue,
    isPersonaJob: incoming.isPersonaJob,
    isSelfMessage: turn.isSelfMessage,
    isUserImpersonation: incoming.isUserImpersonation,
    impersonatedUserId: incoming.impersonatedUserId,
    replyAsPersona: incoming.replyAsPersona,
    allPersonas: turn.allPersonas,
    reunionPresence,
    currentPersona: effectivePersona,
    tomoriState: effectivePersona,
    requestSnapshot: { ...turn.requestSnapshot, tomoriState: effectivePersona },
    contextItems,
    memoryRecall: contextBuild.memoryRecall,
    nativeContextItems: nativeContextItems
      ? attachPersonaMentionMapToContextItems(nativeContextItems, buildPersonaMentionCatalog(turn.allPersonas))
      : undefined,
    assistantPrefill,
    expressionDelivery,
    simplifiedMessages: history.simplifiedMessages,
    fetchedHistoryOldestTimestamp: history.fetchedHistoryOldestTimestamp,
    oldestQueuedMessageTimestamp: history.oldestQueuedMessageTimestamp,
    reactedMessages: history.reactedMessages,
    streamingContext,
    messageIdMap,
    emojiStrings: assets.emojiStrings,
    loadedEmojis: assets.loadedEmojis,
    loadedStickers: assets.loadedStickers,
    channelName: turn.channelName,
    channelDescription: turn.channelDescription,
    serverName: turn.serverName,
    serverDescription: turn.serverDescription,
    triggererName: turn.triggererName,
    triggererFormattedName: turn.triggererFormattedName,
    triggererAddressTerm: turn.triggererAddressTerm,
    textCredentialSource: turn.textCredentialSource,
    personalRoutingUserId: turn.personalRoutingUserId,
    personalTextProvider: turn.personalTextProvider,
    supporterFunding: turn.supporterFunding,
    shouldApplyTextQuota: turn.shouldApplyTextQuota,
    textQuotaTriggerKey: turn.textQuotaTriggerKey,
    textQuotaState: turn.textQuotaState,
    shouldSurfaceUserErrors: turn.shouldSurfaceUserErrors,
    deliberateToolModeActive,
    deliberateToolContextTurns,
    deliberateToolTriggerMatchByToolName,
  };
}

async function resolveForcedMentions(turn: ChatTurn): Promise<ForcedMention[] | undefined> {
  const incoming = turn.lockedTurn.admission.incoming;
  let reminderMentions: ForcedMention[] | undefined;
  if (
    incoming.reminderRecipientID &&
    !incoming.reminderData?.self_reminder &&
    !incoming.manualStreamingContextOverrides?.spokenTurn
  ) {
    reminderMentions = await buildForcedMentionsForUser(incoming.reminderRecipientID, incoming.client, turn.guild);
  }
  const nudgeTargetId = incoming.naturalNudge?.targetUserDiscId;
  const nudgeTargetMentions = nudgeTargetId
    ? await buildForcedMentionsForUser(nudgeTargetId, incoming.client, turn.guild)
    : undefined;

  const mentions = mergeForcedMentions(mergeForcedMentions(turn.forcedMentions, reminderMentions), nudgeTargetMentions);
  if (mentions.length === 0) return undefined;
  return mentions;
}

async function loadPersonaAssets(
  turn: ChatTurn,
  replyWillBeSpoken: boolean,
): Promise<{
  emojiStrings: string[];
  loadedEmojis: ServerEmojiRow[] | null;
  loadedStickers: ServerStickerRow[] | null;
  loadedCustomExpressions: import("@/types/db/schema").CustomExpressionRow[] | null;
  isRpChannel: boolean;
}> {
  const guild = turn.guild;
  if (turn.isDMChannel || !guild || !turn.persona.server_id) {
    return {
      emojiStrings: [],
      loadedEmojis: null,
      loadedStickers: null,
      loadedCustomExpressions: null,
      isRpChannel: false,
    };
  }

  const rpParentId = turn.lockedTurn.admission.channel.isThread() ? turn.lockedTurn.admission.channel.parentId : null;
  const isRpChannel =
    turn.persona.config.rp_channel_ids.includes(turn.lockedTurn.channelId) ||
    (rpParentId !== null && turn.persona.config.rp_channel_ids.includes(rpParentId));
  if (replyWillBeSpoken) {
    return {
      emojiStrings: [],
      loadedEmojis: null,
      loadedStickers: null,
      loadedCustomExpressions: null,
      isRpChannel,
    };
  }
  const { emojis, stickers, customs } = await loadEmojiStickerCache(
    turn.persona.server_id,
    guild,
    isRpChannel ? false : turn.persona.config.emoji_usage_enabled,
    isRpChannel ? false : turn.persona.config.sticker_usage_enabled,
  );
  const emojiStrings =
    emojis
      ?.filter((row) => {
        const emoji = guild.emojis?.cache.get(row.emoji_disc_id);
        return emoji && emoji.available !== false;
      })
      .map((emoji) => `<${emoji.is_animated ? "a" : ""}:${emoji.emoji_name}:${emoji.emoji_disc_id}>`) ?? [];
  return {
    emojiStrings,
    loadedEmojis: emojis,
    loadedStickers: stickers,
    loadedCustomExpressions: customs,
    isRpChannel,
  };
}

function buildReminderHistoryEntry(
  incoming: ChatTurn["lockedTurn"]["admission"]["incoming"],
  spokenRecipientName?: string,
): SimplifiedMessageForContext | undefined {
  const { reminderData, reminderRecipientID } = incoming;
  if (!reminderData || (!reminderRecipientID && !reminderData.self_reminder)) return;
  const isSelfReminder = reminderData.self_reminder === true;
  const checkUp = reminderData.voice_check_up;
  let reminderContent = "";
  let checkUpContent: string | undefined;

  if (isSelfReminder) {
    reminderContent = `[System: A task reminder you set for yourself has triggered. Task: "${reminderData.reminder_purpose}". Please execute this task now.]`;
    if (reminderData.reminder_lateness) {
      reminderContent += `\n[System: This task is ${reminderData.reminder_lateness} overdue.]`;
    }
  } else if (spokenRecipientName !== undefined && checkUp) {
    const name = JSON.stringify(spokenRecipientName);
    const purpose = JSON.stringify(reminderData.reminder_purpose);
    const secondsAgo = (milliseconds: number) => {
      const seconds = Math.round(milliseconds / 1_000);
      return `${seconds} second${seconds === 1 ? "" : "s"} ago`;
    };
    const lastTurn =
      checkUp.sinceRecipientTurnMs === undefined
        ? ""
        : `You last heard from ${name} in this call about ${secondsAgo(checkUp.sinceRecipientTurnMs)}.`;
    const count = checkUp.earlierAttempts;
    checkUpContent = [
      `You first gave ${name} the reminder ${purpose} about ${secondsAgo(checkUp.unansweredForMs)}.`,
      `${name} has not answered after ${count} spoken reminder${count === 1 ? "" : "s"}.`,
      lastTurn,
      `Address ${name} by name and check in briefly. Vary the wording. Use a light check-in after a short wait and be more direct after a longer wait, in proportion to the reminder's urgency.`,
    ]
      .filter(Boolean)
      .join(" ");
    reminderContent = `[System: ${checkUpContent}]`;
  } else if (spokenRecipientName !== undefined) {
    reminderContent = `[System: A reminder you set earlier for ${JSON.stringify(spokenRecipientName)} has triggered. Reminder: "${reminderData.reminder_purpose}". Address them by name in the voice call.]`;
    if (reminderData.reminder_lateness) {
      reminderContent += `\n[System: You are also ${reminderData.reminder_lateness} late in reminding the user.]`;
    }
  } else if (reminderRecipientID && isBridgeUserId(reminderRecipientID)) {
    // Matrix user IDs (@user:server) must not be wrapped in <@...> : that produces <@@user:server>.
    const matrixLocalpart = reminderRecipientID.split(":")[0].replace(/^@/, "");
    reminderContent = `[System: A reminder you set earlier for @${matrixLocalpart} (Mention ID: @{${matrixLocalpart}}) has triggered. Reminder: "${reminderData.reminder_purpose}". Focus on reminding and pinging @${matrixLocalpart} about this.]`;
    if (reminderData.reminder_lateness) {
      reminderContent += `\n[System: You are also ${reminderData.reminder_lateness} late in reminding the user.]`;
    }
  } else {
    reminderContent = `[System: A reminder you set earlier for <@${reminderRecipientID}> (Mention format: @{<@${reminderRecipientID}>} or @{${reminderRecipientID}}) has triggered. Reminder: "${reminderData.reminder_purpose}". Focus on reminding and pinging <@${reminderRecipientID}> about this.]`;
    if (reminderData.reminder_lateness) {
      reminderContent += `\n[System: You are also ${reminderData.reminder_lateness} late in reminding the user.]`;
    }
  }

  const fallbackAuthorId = incoming.client.user?.id ?? reminderRecipientID ?? "system";
  const entry: SimplifiedMessageForContext = {
    id: `synthetic-reminder-${Date.now()}`,
    authorId: fallbackAuthorId,
    authorName: "System",
    authorType: "user",
    isSystemNotice: true,
    personaName: null,
    content: reminderContent,
    completionContent: checkUpContent
      ? `*${checkUpContent}*`
      : `*${isSelfReminder ? "A task reminder" : `A reminder for ${spokenRecipientName ?? (reminderRecipientID?.startsWith("@") ? reminderRecipientID : `<@${reminderRecipientID}>`)}`}: ${reminderData.reminder_purpose}*`,
    completionSpeaker: false,
    imageAttachments: [],
    videoAttachments: [],
  };
  log.info(
    `Injected reminder into conversation history for ${isSelfReminder ? "self task" : `user ${reminderRecipientID}`}`,
  );
  return entry;
}

async function warmHistoryVoiceTranscripts(messages: readonly Message[], serverId: number): Promise<void> {
  for (const msg of messages) {
    if (msg.author.bot || msg.webhookId || hasCachedVoiceTranscriptOutcome(msg.id)) continue;
    if (![...msg.attachments.values()].some(isAudioAttachment)) continue;
    const author = await getCachedUserRow(msg.author.id);
    const result = await transcribeMessageAudioAttachment(msg, serverId, author?.user_id ?? null);
    if (!result.transcriptText) {
      setVoiceTranscriptUnavailable(msg.id);
      continue;
    }
    setCachedVoiceTranscript(msg.id, result.transcriptText, "user_stt");
    log.info(`[VoiceCache] SET user_stt (history) | msg=${msg.id} | chars=${result.transcriptText.length}`);
  }
}

async function buildSimplifiedHistory(
  turn: ChatTurn,
  messageIdMap: MessageIdMap,
  spokenTurn: SpokenTurn | undefined,
): Promise<
  Awaited<ReturnType<typeof simplifyPreparedTextHistory>> & {
    fetchedHistoryOldestTimestamp: number | undefined;
    oldestQueuedMessageTimestamp: number | undefined;
  }
> {
  const { channel, incoming, message: trigger } = turn.lockedTurn.admission;
  if (spokenTurn) {
    const { history } = spokenTurn;
    const activeUserBlocks = await loadActivePersonaUserBlocks(
      turn.persona,
      turn.isDMChannel ? null : turn.serverDiscId,
    );
    const blockedIds = new Set(
      activeUserBlocks.filter((block) => block.block_type === "block").map((block) => block.user_disc_id),
    );
    const userIds = [...new Set(history.filter((entry) => entry.authorType === "user").map((entry) => entry.authorId))];
    const blacklistedIds = turn.isDMChannel
      ? new Set<string>()
      : await resolveBlacklistedAuthorIds(turn.serverDiscId, userIds);
    const privacy = new Map(
      await Promise.all(userIds.map(async (id) => [id, await voiceHistoryPrivacy(turn.serverDiscId, id)] as const)),
    );
    const simplifiedMessages = history.filter(
      (entry) =>
        entry.authorType === "persona" ||
        (!blockedIds.has(entry.authorId) &&
          !blacklistedIds.has(entry.authorId) &&
          ((!spokenTurn.textSource && entry.id === trigger.id) || privacy.get(entry.authorId) !== PrivacyLevel.FULL)),
    );
    const source = spokenTurn.textSource;
    if (source) {
      const triggerIndex = simplifiedMessages.findIndex((entry) => entry.id === trigger.id);
      const utterance = simplifiedMessages[triggerIndex];
      if (utterance) {
        simplifiedMessages[triggerIndex] = await addSpokenTextSource(turn, utterance, source, blockedIds, messageIdMap);
      }
    }
    const reminder = buildReminderHistoryEntry(incoming, turn.triggererName);
    if (reminder) simplifiedMessages.push(reminder);
    recordChatTurnHistory("reused");
    return {
      simplifiedMessages,
      fetchedHistoryOldestTimestamp: undefined,
      oldestQueuedMessageTimestamp: undefined,
      userIds: new Set(),
      matrixUsers: new Map(),
      syntheticUsers: new Map(),
      messageProxyUsers: new Map(),
      messageProxyIdentitiesByMessageId: new Map(),
      resetMessageId: undefined,
      rawMessages: [],
      reactedMessages: [],
      activeUserBlocks,
    };
  }
  const fetchLimit = normalizeMessageFetchLimit(turn.persona.config.message_fetch_limit);
  const messages =
    "messages" in channel
      ? await readChannelHistory(
          channel,
          fetchLimit,
          turn.personaIndex > 0 || turn.lockedTurn.admission.incoming.isFromQueue,
        )
      : [turn.lockedTurn.admission.message];
  const fetchedHistoryOldestTimestamp =
    messages.length > 0 ? Math.min(...messages.map((entry) => entry.createdTimestamp)) : undefined;
  // A borrowed trigger is only an anchor and a seeded placeholder is never history, so only a queued
  // turn's own real message is added back when the fetch missed it.
  if (
    turn.lockedTurn.admission.incoming.isFromQueue &&
    !turn.lockedTurn.admission.incoming.borrowsTriggerMessage &&
    !isSeededTurnAnchor(turn.lockedTurn.admission.message) &&
    !isHistoryWindowMessageDeleted(channel.id, turn.lockedTurn.admission.message.id) &&
    !messages.some((message) => message.id === turn.lockedTurn.admission.message.id)
  ) {
    messages.push(turn.lockedTurn.admission.message);
    messages.sort((left, right) => left.id.length - right.id.length || left.id.localeCompare(right.id));
  }
  if (incoming.fastRegeneration && !messages.some((message) => message.id === trigger.id)) {
    try {
      const anchor = await channel.messages.fetch({ message: trigger.id, cache: false, force: true });
      messages.unshift(anchor);
    } catch (error) {
      log.warn(`[fastRegeneration] Could not load history anchor messageId=${trigger.id}`, error);
    }
  }
  const oldestQueuedMessageTimestamp = oldestMessageAwaitingOwnTurn(channel.id, trigger.id, turn.allPersonas);
  await Promise.all(messages.map(verifyMessageWebhook));
  const prepared = await prepareTextHistory({
    messages: excludeMessagesAwaitingOwnTurn(messages, turn.lockedTurn.channelId, trigger.id, turn.allPersonas),
    channelId: channel.id,
    fetchLimit,
    anchorMode: "update",
    requiredMessageId: trigger.id,
    clientUserId: turn.lockedTurn.admission.client.user?.id,
    guildId: turn.isDMChannel ? null : turn.serverDiscId,
    persona: turn.persona,
  });
  if (!turn.persona.config.voice_transcript_chat_mode) {
    await warmHistoryVoiceTranscripts(prepared.visibleRawMessages, turn.persona.server_id);
  }
  const history = await simplifyPreparedTextHistory(prepared, {
    allPersonas: turn.allPersonas,
    mainPersona: turn.mainPersona,
    serverName: turn.serverName,
    serverDiscId: turn.serverDiscId,
    messageIdMap,
    conditioningMessageId: incoming.conditioningInteraction ? trigger.id : undefined,
    isUserImpersonation: turn.isUserImpersonation,
    skipAgenda: incoming.naturalNudge?.opensIdleNudge && (incoming.sceneTurn?.turnIndex ?? 0) === 0,
  });
  const { simplifiedMessages } = history;
  const reminder = buildReminderHistoryEntry(incoming);
  if (reminder) simplifiedMessages.push(reminder);

  const includedIds = new Set(
    simplifiedMessages.flatMap((message) => [message.id, ...(message.combinedMessageIds ?? [])]),
  );
  recordChatContextHistory(
    messages.map((message) => ({
      id: message.id,
      authorId: message.author.id,
      isBot: message.author.bot || Boolean(message.webhookId),
      createdAt: message.createdTimestamp,
    })),
    includedIds,
  );

  return { ...history, fetchedHistoryOldestTimestamp, oldestQueuedMessageTimestamp };
}

async function addSpokenTextSource(
  turn: ChatTurn,
  utterance: SimplifiedMessageForContext,
  source: NonNullable<SpokenTurn["textSource"]>,
  blockedIds: Set<string>,
  messageIdMap: MessageIdMap,
): Promise<SimplifiedMessageForContext> {
  const { message, referencedMessage } = source;
  const imageAttachments: SimplifiedMessageForContext["imageAttachments"] = [];
  const videoAttachments: SimplifiedMessageForContext["videoAttachments"] = [];
  let content = stripAtPersonaTriggers(utterance.content ?? "", turn.allPersonas);
  let allowedReference: Message | undefined;

  if (referencedMessage && getReplyContextReferenceMessageId(message) === referencedMessage.id) {
    const identities = new Map<string, MessageProxyHistoryIdentity>();
    await ensureMessageProxyMessageIdentity(referencedMessage, identities);
    const authorId = getBlockComparableAuthorId(referencedMessage, identities);
    if (
      !blockedIds.has(authorId) &&
      (await getCachedPrivacyLevel(authorId)) !== PrivacyLevel.FULL &&
      !(await getCachedBlacklistStatus(turn.serverDiscId, authorId))
    ) {
      allowedReference = referencedMessage;
      const annotation = await buildReplyReferenceContextAnnotation({
        replyMessage: message,
        referencedMessage,
        clientUserId: message.client.user?.id,
        botDisplayName: turn.persona.persona_nickname,
        personaByNickname: new Map(
          turn.allPersonas.map((persona) => [normalizeRenderModifierName(persona.persona_nickname), persona]),
        ),
        serverDiscId: turn.serverDiscId,
        serverPersonalizationDisabled: turn.persona.config.personal_memories_enabled === false,
        messageIdMap,
        messageProxyIdentitiesByMessageId: identities,
      });
      content = [annotation, content].filter(Boolean).join("\n");
    }
  }

  for (const mediaMessage of allowedReference ? [allowedReference, message] : [message]) {
    const firstImage = imageAttachments.length;
    const firstVideo = videoAttachments.length;
    appendSupportedMediaFromMessage(mediaMessage, imageAttachments, videoAttachments);
    appendComponentMediaFromMessage(mediaMessage, imageAttachments, videoAttachments);
    appendStickersFromMessage(mediaMessage, imageAttachments);
    appendYouTubeVideosFromContent(mediaMessage.content, videoAttachments);
    const embed = processEmbedsFromMessage({
      embeds: mediaMessage.embeds,
      content,
      imageAttachments,
      isTomoriAuthoredMessage:
        mediaMessage.author.id === message.client.user?.id || isManagedWebhookMessage(mediaMessage),
      selfDebugEnabled: false,
      tomoriNickname: turn.persona.persona_nickname,
    });
    if (mediaMessage === message) content = embed.content;
    tagNewMediaWithSource(imageAttachments, firstImage, videoAttachments, firstVideo, {
      kind: mediaMessage === message ? "sender" : "reply",
      messageId: mediaMessage.id,
    });
  }

  return { ...utterance, content, imageAttachments, videoAttachments };
}

function resolveQueuedDirective(args: {
  turn: ChatTurn;
  messageIdMap: MessageIdMap;
  allowSpriteLabel: boolean;
  proxiedSpeakerName: string | null;
}): string | null {
  const incoming = args.turn.lockedTurn.admission.incoming;
  // Use the configured persona nickname rather than the raw Discord or webhook username (such as "Tomori(α)")
  // for queued reply targets.
  let queuedReplyTargetName = args.proxiedSpeakerName ?? args.turn.triggererName;
  if (incoming.isFromQueue) {
    const queuedMessage = args.turn.lockedTurn.admission.message;
    const queuedClient = args.turn.lockedTurn.admission.client;
    if (queuedMessage.author.id === queuedClient.user?.id) {
      queuedReplyTargetName =
        args.turn.mainPersona?.persona_nickname ?? args.turn.tomoriState.persona_nickname ?? queuedReplyTargetName;
    } else if (isManagedWebhookMessage(queuedMessage) && !args.proxiedSpeakerName) {
      const webhookName = stripBridgePrefix(queuedMessage.author.username);
      const personaByNicknameMap = new Map<string, (typeof args.turn.allPersonas)[number]>();
      for (const p of args.turn.allPersonas) {
        if (p.persona_nickname) personaByNicknameMap.set(normalizeRenderModifierName(p.persona_nickname), p);
      }
      queuedReplyTargetName =
        resolveRenderModifierSourcePersona(webhookName, personaByNicknameMap)?.persona.persona_nickname ??
        personaByNicknameMap.get(normalizeRenderModifierName(webhookName))?.persona_nickname ??
        queuedReplyTargetName;
    }
  }

  return answersQueuedTriggerMessage(incoming)
    ? buildQueuedReplyDirective(
        args.turn.lockedTurn.admission.message,
        queuedReplyTargetName,
        args.turn.persona.persona_nickname,
        args.messageIdMap,
        args.allowSpriteLabel,
      )
    : null;
}
