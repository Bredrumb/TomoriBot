import { voiceRelayForTextTurn } from "@/utils/voice/voiceRelay";
import { isVoiceChannelHistoryBlocked, readVoiceChannelHistory } from "@/utils/voice/voiceChannelHistory";
import { applyPromptLayoutInserts } from "@/utils/text/context/promptLayout";
import { mapWithConcurrency } from "@/utils/async/bounded";
import { isHistoryWindowMessageDeleted, readChannelHistory, selectAnchoredHistory } from "@/utils/chat/historyWindow";
import { isIdentityImpersonation } from "@/utils/chat/impersonationIdentity";
import { getTextLookupResults } from "@/utils/chat/recentLookupResults";
import { verifyMessageWebhook, isManagedWebhookMessage } from "@/utils/chat/webhookIdentity";
import { isReplyControlMessage } from "@/utils/discord/replyControlMessage";
import { getChannelReadPermissions } from "@/utils/discord/channelReadAccess";
import { isSpokenChannelTarget, normalizeSpokenChannelName } from "@/utils/discord/targetResolver";
import type { Message } from "discord.js";
import { ChannelType, MessageReferenceType, MessageType, PermissionFlagsBits } from "discord.js";
import type { ForcedMention } from "@/types/discord/mentions";
import { ContextItemTag, type StructuredContextItem } from "@/types/misc/context";
import {
  PrivacyLevel,
  type PersonaUserBlockRow,
  type ServerEmojiRow,
  type ServerStickerRow,
  type TomoriState,
} from "@/types/db/schema";
import { voiceHistoryPrivacy } from "@/utils/voice/voicePrivacyGuard";
import { getCachedBlacklistStatus, getCachedPrivacyLevel, getCachedUserRow } from "@/utils/cache/userCache";
import { getCachedActiveBlocksForPersona } from "@/utils/cache/personaUserBlockCache";
import { formatBlockedUserNoticeContent } from "@/tools/functionCalls/userBlockToolShared";
import { resolveBlacklistedAuthorIds } from "@/utils/moderation/serverBlacklist";
import { loadEmojiStickerCache } from "@/utils/cache/emojiStickerCache";
import { buildForcedMentionsForUser } from "@/utils/discord/mentionHelper";
import { normalizeMessageFetchLimit } from "@/utils/discord/messageFetchLimit";
import { log } from "@/utils/misc/logger";
import { getGuildMcpManager } from "@/utils/mcp/guildMcpManager";
import {
  type DeliberateToolIntentMatch,
  expandDeliberateToolAllowedNames,
  getAttachmentDeliberateToolIntentResult,
  getAutonomousDeliberateToolNames,
  getDeliberateToolIntentResult,
  getFollowUpToolIntentResult,
  getRecentToolAffordanceNames,
  getRecentTriggeredToolIntentResult,
  matchesLocaleDeliberateToolPack,
  resolveDeliberateToolContextTurns,
  resolveDeliberateToolMode,
} from "@/utils/tools/deliberateToolMode";
import { getEmojiPenaltyDirective } from "@/utils/text/emojiPenalty";
import { buildContext, convertMentions, type SimplifiedMessageForContext } from "@/utils/text/contextBuilder";
import { sliceToRecentSpeakerTurns } from "@/utils/text/context/dialogueHistory";
import { selectTurnPrefillText, type TurnPrefill } from "@/utils/chat/assistantPrefill";
import type { MessageProxyConversationUser } from "@/utils/text/context/types";
import { getCachedChannelPrompt } from "@/utils/cache/channelPromptCache";
import { getCachedChannelContextNote } from "@/utils/cache/channelContextNoteCache";
import { MessageIdMap } from "@/utils/text/messageIdMap";
import { stripBridgePrefix, extractBridgeUserId, isMatrixBridgeWebhookUsername, isBridgeUserId } from "@/utils/bridges";
import { checkTargetEmbed } from "@/utils/discord/embedClassifier";
import { extractTextDisplayContent } from "@/utils/discord/componentNoticeReader";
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
import { getSupersededMessageProxyOriginalMessageIds } from "@/utils/messageProxy/proxyExpectation";
import {
  ensureMessageProxyMessageIdentity,
  resolveCachedMessageProxyIdentity,
  resolveMessageProxyMessageIdentitiesForHistory,
  type MessageProxyHistoryIdentity,
} from "@/utils/messageProxy/historyAttribution";
import {
  buildCombinedTailDirectiveMessage,
  buildReactionContextAnnotation,
  hasContextReactions,
  buildReplyReferenceContextAnnotation,
  findReplyContextTargetInMessage,
  appendInjectedContextItems,
  mergeForcedMentions,
  stripAtPersonaTriggers,
} from "@/utils/chat/contextAnnotations";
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
import { processEmbedsFromMessage } from "@/utils/chat/contextEmbeds";
import { getCachedImpersonatedUserIdForWebhook } from "@/utils/chat/webhookIdentity";
import { normalizeRenderModifierName, resolveRenderModifierSourcePersona } from "@/utils/discord/renderModifierParser";
import { primePersonaSpriteMessageRecords } from "@/utils/cache/personaSpriteMessageCache";
import { type MinimalNoticeBody, resolveMinimalNoticeBodies } from "@/utils/discord/minimalNoticeBodies";
import { isSeededTurnAnchor } from "@/utils/discord/turnAnchor";
import {
  AGENDA_NOTICE_AUTHOR_ID,
  agendaNoticeId,
  formatAgendaNotice,
  loadLatestPersonaAgenda,
} from "@/modules/natural-nudges/runtime/agendas";
import { getCachedPersonaSprites } from "@/utils/cache/personaSpriteCache";
import { resolveSpriteMessageDisplayName } from "@/utils/discord/spriteMessageLabel";
import type { SpokenTurn, StreamingContext } from "@/types/tool/interfaces";
import type { ChatTurn, ChatTurnContext, LockedChatTurn } from "@/utils/chat/types";
import { attachPersonaMentionMapToContextItems, buildPersonaMentionCatalog } from "@/utils/text/personaMentionHandles";
import { resolveReunionNote } from "@/utils/chat/reunionPresence";
import { getCalendarDayWithOffset } from "@/utils/text/timezoneHelper";
import {
  createParticipantRequestScope,
  fetchParticipantMember,
  prepareParticipantContext,
  type ParticipantRequestScope,
  type PreparedParticipantContext,
} from "@/utils/text/participants/preparation";
import { userNamingRepository, userPersonaNamingPairKey } from "@/utils/db/repositories/UserNamingRepository";
import { userRepository } from "@/utils/db/repositories/UserRepository";
import { resolveEffectiveUserNaming } from "@/utils/text/userNaming";
import { createExpressionDeliveryState } from "@/utils/chat/expressionDelivery";
import { CONDITIONING_INTERACTION_RESPONSE_TEMPLATE } from "@/utils/conditioning/conditioningInteractionContext";
import { createToolPromptMacroResolverForState } from "@/utils/tools/toolPromptMacros";
import { resolveToolsEnabled } from "@/utils/tools/toolUseGate";
import { resolveRouteTextModel } from "@/utils/provider/textModelSelection";

import {
  chatTurnContextTimings,
  measureChatTurnStage,
  recordChatTurnConfiguration,
  recordChatTurnFetch,
  recordChatTurnFlags,
  recordChatTurnHistory,
} from "@/utils/chat/turnLatency";

const participantRequestScopes = new WeakMap<LockedChatTurn, ParticipantRequestScope>();

async function buildHistoryNamingProjection(params: {
  messages: SimplifiedMessageForContext[];
  receivingPersona: TomoriState;
  allPersonas: TomoriState[];
  guild: Message["guild"];
  personalizationEnabled: boolean;
  extraUserIds?: string[];
  requestScope: ParticipantRequestScope;
}): Promise<{ userLabels: Map<string, string>; personaMentionLabels: Map<string, string> }> {
  const userLabels = new Map<string, string>();
  const personaMentionLabels = new Map<string, string>();

  const liveNames = new Map<string, string>();
  const discordNames = new Map<string, string>();
  const targetIds = new Set<string>();
  for (const targetId of params.extraUserIds ?? []) targetIds.add(targetId);
  for (const message of params.messages) {
    if (message.authorType === "user" && /^\d+$/u.test(message.authorId)) {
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

// Prompt state must re-narrow has_tools against server and turn switches, because channel or persona model rows
// bypass the narrowing persona cache.
async function resolvePromptPersona(
  turn: ChatTurn,
  effectivePersona: TomoriState,
  disableAllTools: boolean,
): Promise<TomoriState> {
  const incoming = turn.lockedTurn.admission.incoming;
  let llm: TomoriState["llm"];
  try {
    ({ llm } = await resolveRouteTextModel({
      state: effectivePersona,
      route: "planned",
      textCredentialSource: turn.textCredentialSource,
      personalRoutingUserId: turn.personalRoutingUserId,
      channel: incoming.message.channel,
      isUserImpersonation: incoming.isUserImpersonation,
      replyAsPersona: incoming.replyAsPersona,
      hasSceneModelSelection: Boolean(incoming.sceneTurn?.modelSelection),
      llmOverrideCodename: incoming.llmOverrideCodename,
      llmOverrideProvider: incoming.llmOverrideProvider,
    }));
  } catch (error) {
    // Falls back instead of throwing because generation resolves the same route and reports the failure to the user.
    log.warn("Could not resolve the planned text model for context assembly; gating on the persona model.", error);
    return effectivePersona;
  }
  if (llm === effectivePersona.llm) return effectivePersona;
  const hasTools = !disableAllTools && resolveToolsEnabled({ llm, config: effectivePersona.config }, llm.has_tools);
  return { ...effectivePersona, llm: { ...llm, has_tools: hasTools } };
}

const DEFAULT_SPOKEN_REPLY_SPEAKER_TURNS = 6;
const MAX_SPOKEN_REPLY_SPEAKER_TURNS = 24;

// Clamped because the column can also be edited with SQL.
function spokenReplySpeakerTurns(value: number | undefined, isFromQueue: boolean): number {
  if (typeof value !== "number" || !Number.isFinite(value) || (isFromQueue && value === 0)) {
    return DEFAULT_SPOKEN_REPLY_SPEAKER_TURNS;
  }
  return Math.min(Math.max(Math.trunc(value), 1), MAX_SPOKEN_REPLY_SPEAKER_TURNS);
}

export async function buildChatTurnContext(turn: ChatTurn): Promise<ChatTurnContext> {
  recordChatTurnConfiguration(turn.persona.llm.llm_provider, turn.persona.config);
  const incoming = turn.lockedTurn.admission.incoming;
  // Attribution-only impersonation (spoken turns) keeps the speaker's user row and history naming, while every
  // identity-bearing branch below treats the turn as a plain persona reply because the bot answers as itself.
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
    const deliberateToolIntentResult = getDeliberateToolIntentResult(
      deliberateToolIntentText,
      turn.persona.config.deliberate_tool_triggers,
      spokenTurn !== undefined,
      channelLookGuild && channelLookSpeaker
        ? (name) => {
            const normalizedName = normalizeSpokenChannelName(name);
            if (!normalizedName) return false;
            return channelLookGuild.channels.cache.some((candidate) => {
              if (!isSpokenChannelTarget(candidate) || normalizeSpokenChannelName(candidate.name) !== normalizedName) {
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
    );
    const attachmentToolIntentResult = getAttachmentDeliberateToolIntentResult(
      history.simplifiedMessages.find((entry) => entry.id === message.id),
    );
    const deliberateToolAllowedNames = [
      ...deliberateToolIntentResult.allowedToolNames,
      ...attachmentToolIntentResult.allowedToolNames,
    ];
    const deliberateToolTriggerMatches: DeliberateToolIntentMatch[] = [
      ...deliberateToolIntentResult.matches,
      ...attachmentToolIntentResult.matches,
    ];
    if (
      !spokenTurn &&
      (deliberateToolAllowedNames.includes("fetch_url") || deliberateToolAllowedNames.includes("web_search"))
    ) {
      const serverId = Number(turn.persona.server_id);
      if (Number.isFinite(serverId)) {
        try {
          const { routes } = await getGuildMcpManager().getGuildMCPRouting(serverId);
          const families = Object.fromEntries(
            [...routes].map(([name, route]) => [name, route.config.server_type ?? "general"]),
          );
          for (const toolName of expandDeliberateToolAllowedNames(deliberateToolAllowedNames, families) ?? []) {
            if (deliberateToolAllowedNames.includes(toolName)) continue;
            const canonical = families[toolName] === "url_fetcher" ? "fetch_url" : "web_search";
            const match = deliberateToolTriggerMatches.find((entry) => entry.toolName === canonical);
            deliberateToolAllowedNames.push(toolName);
            if (match) deliberateToolTriggerMatches.push({ ...match, toolName });
          }
        } catch {
          // An unreadable selection cannot admit remote intent; dispatch will refuse it too.
        }
      }
    }

    const followUpToolIntentResult = getFollowUpToolIntentResult(
      deliberateToolIntentText,
      getRecentToolAffordanceNames(
        history.rawMessages,
        message.id,
        turn.persona.config.deliberate_tool_triggers,
        client.user?.id,
      ),
    );
    deliberateToolAllowedNames.push(...followUpToolIntentResult.allowedToolNames);
    deliberateToolAllowedNames.push(...(streamingContext.endTurnAfterTools ?? []));
    deliberateToolTriggerMatches.push(...followUpToolIntentResult.matches);

    const recentTriggeredToolIntentResult = getRecentTriggeredToolIntentResult(
      history.rawMessages,
      message.id,
      turn.persona.config.deliberate_tool_triggers,
      deliberateToolContextTurns,
      client.user?.id,
    );
    if (deliberateToolModeActive) {
      deliberateToolAllowedNames.push(...recentTriggeredToolIntentResult.allowedToolNames);
      deliberateToolTriggerMatches.push(...recentTriggeredToolIntentResult.matches);
    }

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

    if (deliberateToolModeActive && !turn.isDMChannel && !assets.isRpChannel && !turn.isUserImpersonation) {
      deliberateToolAllowedNames.push(...getAutonomousDeliberateToolNames(turn.persona));
    }

    const allowedToolNames = spokenTurn
      ? spokenTurn.toolNames.filter(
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

  // Zero RP emoji/sticker flags before `has_tools=false` so context builders skip DB fallbacks and the sticker
  // tool stays unregistered.
  const rpBasePersona = assets.isRpChannel
    ? {
        ...turn.persona,
        config: { ...turn.persona.config, emoji_usage_enabled: false, sticker_usage_enabled: false },
      }
    : turn.persona;
  const effectivePersona =
    streamingContext.disableAllTools && rpBasePersona.llm.has_tools
      ? { ...rpBasePersona, llm: { ...rpBasePersona.llm, has_tools: false } }
      : rpBasePersona;
  // Generation re-resolves the route from `effectivePersona` and swaps credentials when the
  // provider changes, so only the prompt state carries the planned model.
  const promptPersona = await resolvePromptPersona(turn, effectivePersona, !!streamingContext.disableAllTools);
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
        requestScope: participantRequestScope,
      }),
    );
  }
  if (incoming.impersonatedUserId) {
    impersonatedUserNickname = historyNaming?.userLabels.get(incoming.impersonatedUserId) ?? impersonatedUserNickname;
    streamingContext.impersonatedSpeakerLabel = impersonatedUserNickname;
  }

  // Negative prompt overrides are cached, so DM lookups stay cheap without an `isDMChannel` branch.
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
      authorId:
        (triggerEntry && history.messageProxyUsers.get(triggerEntry.authorId)?.senderDiscId) ??
        getBlockComparableAuthorId(message),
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
      parentChannelId: channel.isThread() ? channel.parentId : null,
      client,
      triggererName: turn.triggererName,
      triggererFormattedName: turn.triggererFormattedName,
      triggererAddressTerm: turn.triggererAddressTerm,
      historyUserLabels: historyNaming?.userLabels,
      historyPersonaMentionLabels: historyNaming?.personaMentionLabels,
      triggererUserId: turn.userRow.user_id,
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
    const resolver = createToolPromptMacroResolverForState(promptPersona, streamingContext.deliberateToolAllowedNames);
    const hint = ["hug", "kiss"].includes(incoming.conditioningInteraction.action)
      ? await resolver.expand(CONDITIONING_INTERACTION_RESPONSE_TEMPLATE)
      : "";
    injectedContextItems = await Promise.all(
      (injectedContextItems ?? []).map(async (item) => {
        if (item.messageId !== message.id) return item;
        const historyItem = builtContextItems.find((entry) => entry.messageId === message.id);
        const parts = await Promise.all(
          (historyItem?.parts ?? item.parts).map(async (part, index) => {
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
        return { ...item, parts, completionText };
      }),
    );
    builtContextItems = builtContextItems.filter((item) => item.messageId !== message.id);
  }

  const contextItems = attachPersonaMentionMapToContextItems(
    appendTailDirectives({
      turn,
      simplifiedMessages: history.simplifiedMessages,
      contextItems: appendInjectedContextItems(builtContextItems, injectedContextItems),
      lowerPriorityTailDirectives: contextBuild.lowerPriorityTailDirectives,
      tailDirectives: contextBuild.tailDirectives,
      uncensorDirective: contextBuild.uncensorDirective,
      memoryInjectionItems: contextBuild.memoryInjectionItems,
      memoryInjectionDepth: contextBuild.memoryInjectionDepth,
      messageIdMap,
      allowSpriteLabel,
      proxiedSpeakerName,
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
  const assistantPrefill = await resolveTurnAssistantPrefill(turn, effectivePersona);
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
    // Full-privacy authors are skipped here because the context loop drops them only after this upload would run.
    if ((await getCachedPrivacyLevel(msg.author.id)) === PrivacyLevel.FULL) continue;
    const author = await getCachedUserRow(msg.author.id);
    const result = await transcribeMessageAudioAttachment(msg, serverId, author?.user_id ?? null);
    if (!result.transcriptText) {
      // Without this marker every later turn re-downloads and re-bills the attachment, waiting up to the STT timeout.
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
): Promise<{
  simplifiedMessages: SimplifiedMessageForContext[];
  fetchedHistoryOldestTimestamp: number | undefined;
  resetMessageId?: string;
  oldestQueuedMessageTimestamp: number | undefined;
  userIds: Set<string>;
  matrixUsers: Map<string, string>;
  syntheticUsers: Map<string, { displayName: string; type: "persona" | "webhook" }>;
  messageProxyUsers: Map<string, MessageProxyConversationUser>;
  rawMessages: Message[];
  reactedMessages: Message[];
  activeUserBlocks: PersonaUserBlockRow[];
}> {
  const { channel, incoming, message: trigger } = turn.lockedTurn.admission;
  if (spokenTurn) {
    const { history } = spokenTurn;
    const activeUserBlocks = await loadActivePersonaUserBlocks(turn);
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
      rawMessages: [],
      reactedMessages: [],
      activeUserBlocks,
    };
  }
  const fetchLimit = normalizeMessageFetchLimit(turn.persona.config.message_fetch_limit);
  let messages =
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
  const botUserId = turn.lockedTurn.admission.client.user?.id;
  messages = messages.filter((message) => !isReplyControlMessage(message, botUserId));
  const oldestQueuedMessageTimestamp = oldestMessageAwaitingOwnTurn(
    channel.id,
    turn.lockedTurn.admission.message.id,
    turn.allPersonas,
  );
  const fetchedMessages = messages;
  const fetchedMessagesById = new Map<string, Message | null>(fetchedMessages.map((message) => [message.id, message]));
  await Promise.all(messages.map(verifyMessageWebhook));
  messages = excludeMessagesAwaitingOwnTurn(
    messages,
    turn.lockedTurn.channelId,
    turn.lockedTurn.admission.message.id,
    turn.allPersonas,
  );

  // Drop superseded proxy originals because a confirmed repost can appear alongside its pending deletion in
  // history.
  const supersededOriginalIds = getSupersededMessageProxyOriginalMessageIds(channel.id);
  if (supersededOriginalIds.size > 0) {
    messages = messages.filter((message) => !supersededOriginalIds.has(message.id));
  }

  // "compact_refresh" retains its summary embed at index, whereas "reset" slices strictly after the marker.
  let resetIndex = -1;
  let resetType: "reset" | "compact_refresh" | null = null;
  let resetMessageId: string | undefined;
  for (let i = messages.length - 1; i >= 0; i--) {
    for (const embed of messages[i].embeds) {
      const embedCheck = checkTargetEmbed(embed);
      if (embedCheck.isTarget && (embedCheck.type === "reset" || embedCheck.type === "compact_refresh")) {
        resetIndex = i;
        resetType = embedCheck.type === "compact_refresh" ? "compact_refresh" : "reset";
        break;
      }
    }
    if (resetIndex !== -1) break;
  }
  if (resetIndex !== -1) {
    resetMessageId = messages[resetIndex].id;
    const startIndex = resetType === "compact_refresh" ? resetIndex : resetIndex + 1;
    log.info(`Reset marker at index ${resetIndex} (${resetType}). History starts from index ${startIndex}.`);
    messages = messages.slice(startIndex);
  }
  messages = selectAnchoredHistory(
    channel.id,
    messages,
    fetchLimit,
    resetMessageId,
    turn.lockedTurn.admission.message.id,
  );

  const activeUserBlocks = await loadActivePersonaUserBlocks(turn);
  // Index only 'block' rows for notice rendering, because 'mute' blocks suppress triggering rather than dialogue
  // context.
  const blockedContextBlocksById = new Map<string, PersonaUserBlockRow>();
  for (const block of activeUserBlocks) {
    if (block.block_type === "block") {
      blockedContextBlocksById.set(block.user_disc_id, block);
    }
  }
  const blockedContextUserIds = new Set(blockedContextBlocksById.keys());
  const blacklistedAuthorIds = turn.isDMChannel
    ? new Set<string>()
    : await resolveBlacklistedAuthorIds(
        turn.serverDiscId,
        messages.flatMap((msg) => {
          const candidateId = getBlacklistCandidateAuthorId(msg);
          return candidateId ? [candidateId] : [];
        }),
      );
  const hiddenAuthorIds = new Set([...blockedContextUserIds, ...blacklistedAuthorIds]);
  // Exclude hidden authors from `visibleRawMessages` (preventing STT/tool/sprite leaks) while the simplify
  // loop still renders block notices from `messages`.
  const visibleRawMessages =
    hiddenAuthorIds.size > 0
      ? messages.filter((msg) => !hiddenAuthorIds.has(getBlockComparableAuthorId(msg)))
      : messages;

  // Warm historical STT transcripts before simplifyMessage() when chat mode is off so context lookups stay
  // synchronous.
  if (!(turn.persona.config.voice_transcript_chat_mode ?? false)) {
    await warmHistoryVoiceTranscripts(visibleRawMessages, turn.persona.server_id);
  }

  // Prime the sprite message cache with one batched query so per-message
  // "Name (sprite):" label lookups inside simplifyMessage() are cache hits.
  const [messageProxyIdentitiesByMessageId, , minimalNoticeBodies, latestAgenda] = await Promise.all([
    resolveMessageProxyMessageIdentitiesForHistory(messages),
    primePersonaSpriteMessageRecords(visibleRawMessages.filter((msg) => msg.webhookId).map((msg) => msg.id)),
    resolveMinimalNoticeBodies(visibleRawMessages),
    incoming.naturalNudge?.opensIdleNudge && (incoming.sceneTurn?.turnIndex ?? 0) === 0
      ? null
      : loadLatestPersonaAgenda(
          turn.persona.persona_id,
          visibleRawMessages.map((msg) => msg.id),
        ),
  ]);

  const missingReplyTargets = new Map<string, Message>();
  for (const msg of visibleRawMessages) {
    const referenceMessageId = getReplyContextReferenceMessageId(msg);
    if (
      !referenceMessageId ||
      (msg.reference?.channelId && msg.reference.channelId !== msg.channel.id) ||
      fetchedMessagesById.has(referenceMessageId) ||
      (await getCachedPrivacyLevel(messageProxyIdentitiesByMessageId.get(msg.id)?.senderDiscId ?? msg.author.id)) ===
        PrivacyLevel.FULL
    )
      continue;
    const cached = msg.channel.messages.cache.get(referenceMessageId);
    if (cached) fetchedMessagesById.set(referenceMessageId, cached);
    else missingReplyTargets.set(referenceMessageId, msg);
  }
  await mapWithConcurrency([...missingReplyTargets], REPLY_TARGET_FETCH_CONCURRENCY, async ([id, msg]) => {
    try {
      recordChatTurnFetch("reply");
      fetchedMessagesById.set(id, await msg.channel.messages.fetch(id));
    } catch (error) {
      fetchedMessagesById.set(id, null);
      log.warn(`Could not fetch referenced message ${id} for context`, error);
    }
  });

  const simplifiedMessages: SimplifiedMessageForContext[] = [];
  const userIds = new Set<string>();
  const matrixUsers = new Map<string, string>();
  const syntheticUsers = new Map<string, { displayName: string; type: "persona" | "webhook" }>();
  const messageProxyUsers = new Map<string, MessageProxyConversationUser>();
  const personaByName = new Map(
    turn.allPersonas.map((persona) => [normalizeRenderModifierName(persona.persona_nickname), persona]),
  );
  const reactedMessages: Message[] = [];

  // Separate `$:` debug messages from normal messages by the same authorId so they never merge into one turn.
  let previousEntryWasDebug = false;
  // Collapse consecutive messages from the same blocked author into one notice (reset on normal entries) so
  // blocked spam cannot flood context.
  let previousBlockNoticeAuthorId: string | null = null;
  // Iterate the full message list (not visibleRawMessages): blocked authors are
  // rendered as notices here rather than dropped.
  for (const msg of messages) {
    const messageProxyIdentity = messageProxyIdentitiesByMessageId.get(msg.id);
    if ((await getCachedPrivacyLevel(messageProxyIdentity?.senderDiscId ?? msg.author.id)) === PrivacyLevel.FULL) {
      continue;
    }

    const blockComparableId = getBlockComparableAuthorId(msg);
    // Drop blacklisted authors silently without a notice because the persona did not impose and cannot lift
    // server blacklists.
    if (blacklistedAuthorIds.has(blockComparableId)) {
      continue;
    }

    const activeContextBlock = blockedContextBlocksById.get(blockComparableId);
    if (activeContextBlock) {
      if (previousBlockNoticeAuthorId === blockComparableId) {
        continue;
      }
      const blockedLabel = await resolveBlockedAuthorLabel(msg, blockComparableId);
      simplifiedMessages.push({
        id: `synthetic-user-block-${msg.id}`,
        authorId: blockComparableId,
        authorName: "System",
        authorType: "user",
        isSystemNotice: true,
        personaName: null,
        content: formatBlockedUserNoticeContent(blockedLabel, activeContextBlock.expires_at),
        completionContent: "",
        createdAt: msg.createdTimestamp,
        imageAttachments: [],
        videoAttachments: [],
      });
      previousBlockNoticeAuthorId = blockComparableId;
      previousEntryWasDebug = false;
      continue;
    }

    const result = await simplifyMessage(
      turn,
      msg,
      personaByName,
      messageIdMap,
      syntheticUsers,
      matrixUsers,
      messageProxyIdentitiesByMessageId,
      messageProxyUsers,
      hiddenAuthorIds,
      minimalNoticeBodies,
      fetchedMessagesById,
    );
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
        content: formatAgendaNotice(turn.persona.persona_nickname, agenda),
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
      (simplified.mediaSourceMessageIds?.length ?? 0) > 0;
    const previousHasMedia =
      !!previousEntry &&
      (previousEntry.imageAttachments.length > 0 ||
        previousEntry.videoAttachments.length > 0 ||
        (previousEntry.documentAttachments?.length ?? 0) > 0 ||
        (previousEntry.mediaSourceMessageIds?.length ?? 0) > 0);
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
      turn.persona.config.time_awareness_enabled !== false &&
      previousEntry?.createdAt !== undefined &&
      simplified.createdAt !== undefined &&
      getCalendarDayWithOffset(previousEntry.createdAt, turn.persona.config.timezone_offset ?? 0) !==
        getCalendarDayWithOffset(simplified.createdAt, turn.persona.config.timezone_offset ?? 0);

    if (
      previousEntry &&
      !(
        turn.lockedTurn.admission.incoming.conditioningInteraction &&
        (previousEntry.id === turn.lockedTurn.admission.message.id ||
          simplified.id === turn.lockedTurn.admission.message.id)
      ) &&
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

  if (turn.lockedTurn.admission.client.user?.id && !turn.isUserImpersonation) {
    userIds.add(turn.lockedTurn.admission.client.user.id);
  }

  const reminder = buildReminderHistoryEntry(incoming);
  if (reminder) simplifiedMessages.push(reminder);

  const includedIds = new Set(
    simplifiedMessages.flatMap((message) => [message.id, ...(message.combinedMessageIds ?? [])]),
  );
  recordChatContextHistory(
    fetchedMessages.map((message) => ({
      id: message.id,
      authorId: message.author.id,
      isBot: message.author.bot || Boolean(message.webhookId),
      createdAt: message.createdTimestamp,
    })),
    includedIds,
  );

  return {
    simplifiedMessages,
    fetchedHistoryOldestTimestamp,
    oldestQueuedMessageTimestamp,
    userIds,
    matrixUsers,
    syntheticUsers,
    messageProxyUsers,
    rawMessages: visibleRawMessages,
    resetMessageId,
    reactedMessages,
    activeUserBlocks,
  };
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
    tagNewMediaWithSource(imageAttachments, firstImage, videoAttachments, firstVideo, mediaMessage.id);
  }

  return { ...utterance, content, imageAttachments, videoAttachments };
}

async function simplifyMessage(
  turn: ChatTurn,
  msg: Message,
  personaByName: Map<string, ChatTurn["persona"]>,
  messageIdMap: MessageIdMap,
  syntheticUsers: Map<string, { displayName: string; type: "persona" | "webhook" }>,
  matrixUsers: Map<string, string>,
  messageProxyIdentitiesByMessageId: Map<string, MessageProxyHistoryIdentity>,
  messageProxyUsers: Map<string, MessageProxyConversationUser>,
  blockedContextUserIds: Set<string>,
  minimalNoticeBodies: ReadonlyMap<string, MinimalNoticeBody>,
  fetchedMessagesById: ReadonlyMap<string, Message | null>,
): Promise<{ message: SimplifiedMessageForContext; isDebug: boolean } | null> {
  const isJoin = msg.type === MessageType.UserJoin;
  const isWebhook = Boolean(msg.webhookId);
  const isManagedWebhook = isManagedWebhookMessage(msg);
  const isDebug = !isJoin && (!isWebhook || isManagedWebhook) && msg.content.startsWith("$:");
  let content = isJoin
    ? `[System: <@${msg.author.id}> has just joined ${turn.serverName}]`
    : isDebug
      ? msg.content.slice(2)
      : msg.content;
  if (!content && messageProxyIdentitiesByMessageId.get(msg.id)?.serviceId === "pluralbuddy") {
    content = extractTextDisplayContent(msg.components);
  }
  let completionContent = isJoin ? `*<@${msg.author.id}> joined ${turn.serverName}.*` : content;
  const replyContext = await withReplyContext(
    turn,
    msg,
    content,
    messageIdMap,
    personaByName,
    blockedContextUserIds,
    messageProxyIdentitiesByMessageId,
    fetchedMessagesById,
  );
  content = replyContext.content;
  content = withReactionContext(msg, content);

  const imageAttachments: SimplifiedMessageForContext["imageAttachments"] = [];
  const videoAttachments: SimplifiedMessageForContext["videoAttachments"] = [];
  const documentAttachments: NonNullable<SimplifiedMessageForContext["documentAttachments"]> = [];
  const mediaSourceMessageIds: string[] = [];
  let remoteMediaSourceKind: SimplifiedMessageForContext["remoteMediaSourceKind"];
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
      clientUserId: turn.lockedTurn.admission.client.user?.id,
      tomoriNickname: turn.persona.persona_nickname,
      selfDebugEnabled: turn.persona.config.self_debug_enabled ?? false,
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
      tagNewMediaWithSource(
        imageAttachments,
        preRefImageCount,
        videoAttachments,
        preRefVideoCount,
        mediaSourceMessageId,
      );
      mediaSourceMessageIds.push(mediaSourceMessageId);
      remoteMediaSourceKind = "reply";
    }
  }

  let authorId = msg.author.id;
  let authorName = `<@${msg.author.id}>`;
  let authorType: "user" | "persona" = "user";
  let personaName: string | null = null;
  let authorPersonaId: number | null = null;
  let authorPersonaLineageId: number | null = null;

  if (msg.author.id === turn.lockedTurn.admission.client.user?.id || isDebug) {
    authorName = turn.mainPersona?.persona_nickname ?? turn.persona.persona_nickname;
    authorType = "persona";
    personaName = authorName;
    authorPersonaId = turn.mainPersona?.persona_id ?? turn.persona.persona_id ?? null;
    authorPersonaLineageId = turn.mainPersona?.persona_lineage_id ?? turn.persona.persona_lineage_id;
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

  const isTomoriAuthoredMessage =
    msg.author.id === turn.lockedTurn.admission.client.user?.id || authorType === "persona";
  if (content && !isTomoriAuthoredMessage) {
    content = stripAtPersonaTriggers(content, turn.allPersonas);
    completionContent = stripAtPersonaTriggers(completionContent, turn.allPersonas);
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
    clientUserId: turn.lockedTurn.admission.client.user?.id,
    tomoriNickname: turn.persona.persona_nickname,
    selfDebugEnabled: turn.persona.config.self_debug_enabled ?? false,
  });
  content = forwardContext.content;
  completionContent = forwardContext.completionContent;
  if (imageAttachments.length > preForwardImageCount || videoAttachments.length > preForwardVideoCount) {
    tagNewMediaWithSource(imageAttachments, preForwardImageCount, videoAttachments, preForwardVideoCount, msg.id);
  }
  mediaSourceMessageIds.push(...forwardContext.mediaSourceMessageIds);
  remoteMediaSourceKind = forwardContext.remoteMediaSourceKind ?? remoteMediaSourceKind;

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
    selfDebugEnabled: turn.persona.config.self_debug_enabled ?? false,
    tomoriNickname: turn.persona.persona_nickname,
  });
  content = embedResult.content;
  completionContent = embedResult.completionContent;
  hasProcessedEmbed = embedResult.processedSystemEmbed;

  appendDirectMediaFromMessage({
    message: msg,
    imageAttachments,
    videoAttachments,
    documentAttachments,
    voiceTranscriptChatMode: turn.persona.config.voice_transcript_chat_mode ?? false,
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

  if (!content && imageAttachments.length === 0 && videoAttachments.length === 0 && documentAttachments.length === 0) {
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
      remoteMediaSourceKind: !hasLocalMedia && mediaSourceMessageIds.length > 0 ? remoteMediaSourceKind : undefined,
      imageAttachments,
      videoAttachments,
      ...(documentAttachments.length > 0 && { documentAttachments }),
    },
    isDebug,
  };
}

function tagNewMediaWithSource(
  imageAttachments: SimplifiedMessageForContext["imageAttachments"],
  imageStartIndex: number,
  videoAttachments: SimplifiedMessageForContext["videoAttachments"],
  videoStartIndex: number,
  sourceMessageId: string,
): void {
  for (let index = imageStartIndex; index < imageAttachments.length; index++) {
    const attachment = imageAttachments[index];
    if (attachment) attachment.sourceMessageId = sourceMessageId;
  }
  for (let index = videoStartIndex; index < videoAttachments.length; index++) {
    const attachment = videoAttachments[index];
    if (attachment) attachment.sourceMessageId = sourceMessageId;
  }
}

const REPLY_TARGET_FETCH_CONCURRENCY = 4;

function getReplyContextReferenceMessageId(msg: Message): string | undefined {
  if (msg.reference?.type === MessageReferenceType.Forward || !msg.channel || !("messages" in msg.channel)) {
    return undefined;
  }
  const embedTarget = !msg.reference?.messageId ? findReplyContextTargetInMessage(msg) : null;
  if (embedTarget && embedTarget.channelId !== msg.channel.id) return undefined;
  return msg.reference?.messageId ?? embedTarget?.messageId;
}

async function withReplyContext(
  turn: ChatTurn,
  msg: Message,
  content: string,
  messageIdMap: MessageIdMap,
  personaByNickname: Map<string, ChatTurn["persona"]>,
  blockedContextUserIds: Set<string>,
  messageProxyIdentitiesByMessageId: Map<string, MessageProxyHistoryIdentity>,
  fetchedMessagesById: ReadonlyMap<string, Message | null>,
): Promise<{ content: string; referencedMessage?: Message }> {
  const referenceMessageId = getReplyContextReferenceMessageId(msg);
  if (!referenceMessageId || fetchedMessagesById.get(referenceMessageId) === null) return { content };
  try {
    // Check the fetched window before the capped message cache because large fetches evict the newest cached
    // messages.
    let referenced = fetchedMessagesById.get(referenceMessageId) ?? msg.channel.messages.cache.get(referenceMessageId);
    if (!referenced) {
      recordChatTurnFetch("reply");
      referenced = await (msg.reference?.channelId && msg.reference.channelId !== msg.channel.id
        ? msg.fetchReference()
        : msg.channel.messages.fetch(referenceMessageId));
    }
    // Hydrate proxy attribution on out-of-window references so annotations name the member and active persona
    // blocks still apply.
    await verifyMessageWebhook(referenced);
    await ensureMessageProxyMessageIdentity(referenced, messageProxyIdentitiesByMessageId);
    if (blockedContextUserIds.has(getBlockComparableAuthorId(referenced, messageProxyIdentitiesByMessageId))) {
      return { content };
    }
    const annotation = await buildReplyReferenceContextAnnotation({
      replyMessage: msg,
      referencedMessage: referenced,
      clientUserId: turn.lockedTurn.admission.client.user?.id,
      botDisplayName: turn.persona.persona_nickname,
      personaByNickname,
      serverDiscId: turn.serverDiscId,
      serverPersonalizationDisabled: turn.persona.config.personal_memories_enabled === false,
      messageIdMap,
      messageProxyIdentitiesByMessageId,
    });
    return { content: content ? `${annotation}\n${content}` : annotation, referencedMessage: referenced };
  } catch (error) {
    log.warn(`Could not fetch referenced message ${referenceMessageId} for context`, error);
    return { content };
  }
}

async function loadActivePersonaUserBlocks(turn: ChatTurn): Promise<PersonaUserBlockRow[]> {
  if (turn.isDMChannel || !turn.persona.server_id || typeof turn.persona.persona_id !== "number") {
    return [];
  }

  return getCachedActiveBlocksForPersona(turn.persona.server_id, turn.persona.persona_id);
}

function getBlockComparableAuthorId(
  msg: Message,
  messageProxyIdentitiesByMessageId?: Map<string, MessageProxyHistoryIdentity>,
): string {
  const messageProxyIdentity = messageProxyIdentitiesByMessageId?.get(msg.id);
  if (messageProxyIdentity) {
    return messageProxyIdentity.senderDiscId;
  }
  if (msg.webhookId) {
    return (
      (isManagedWebhookMessage(msg) ? getCachedImpersonatedUserIdForWebhook(msg.webhookId) : null) ?? msg.author.id
    );
  }
  // A slash-command reply is authored by the bot but speaks for its invoker, so a blocked user's
  // /reward or /punish embed would otherwise reach the persona that blocked them.
  if (msg.author.bot && msg.interactionMetadata) {
    return msg.interactionMetadata.user.id;
  }
  return msg.author.id;
}

function getBlacklistCandidateAuthorId(msg: Message): string | null {
  if (msg.webhookId) {
    return (isManagedWebhookMessage(msg) ? getCachedImpersonatedUserIdForWebhook(msg.webhookId) : null) ?? null;
  }
  return msg.author.bot ? null : msg.author.id;
}

async function resolveBlockedAuthorLabel(msg: Message, comparableId: string): Promise<string> {
  const row = await getCachedUserRow(comparableId);
  if (row?.user_nickname) {
    return row.user_nickname;
  }
  if (comparableId === msg.author.id) {
    return msg.member?.displayName || msg.author.globalName || msg.author.username;
  }
  return `<@${comparableId}>`;
}

function withReactionContext(msg: Message, content: string): string {
  const annotation = buildReactionContextAnnotation(msg);
  if (!annotation) return content;
  return content ? `${content}\n${annotation}` : annotation;
}

// Prefill receives turn.triggererName instead of "User" (unlike the system prompt) because it sits at the tail of
// this specific exchange.
async function resolveTurnAssistantPrefill(turn: ChatTurn, persona: TomoriState): Promise<TurnPrefill | null> {
  const selected = selectTurnPrefillText(turn.lockedTurn.admission.incoming, persona.config.response_prefill);
  if (!selected) return null;
  const text = await convertMentions(
    selected.text,
    turn.lockedTurn.admission.client,
    turn.serverDiscId,
    turn.triggererName,
    persona.persona_nickname,
    persona.config.personal_memories_enabled,
    { ...turn.requestSnapshot, tomoriState: persona },
    selected.source === "server" ? "template" : "resolve",
  );
  return text.trim() ? { text: text.trim(), source: selected.source } : null;
}

function appendTailDirectives(args: {
  turn: ChatTurn;
  simplifiedMessages: SimplifiedMessageForContext[];
  contextItems: ChatTurnContext["contextItems"];
  lowerPriorityTailDirectives: string[];
  tailDirectives: string[];
  uncensorDirective?: string;
  memoryInjectionItems?: ChatTurnContext["contextItems"];
  memoryInjectionDepth?: number;
  messageIdMap?: MessageIdMap;
  allowSpriteLabel?: boolean;
  proxiedSpeakerName?: string | null;
}): ChatTurnContext["contextItems"] {
  const incoming = args.turn.lockedTurn.admission.incoming;
  const contextItems = [...args.contextItems];
  const lowerPriority = [...args.lowerPriorityTailDirectives];
  const tail = [...args.tailDirectives];
  // replyAsPersona keeps the persona's identity, so its emoji habits still apply.
  const identityImpersonation = isIdentityImpersonation(incoming);
  const emojiPenalty = getEmojiPenaltyDirective(
    contextItems,
    identityImpersonation ? null : args.turn.persona.persona_nickname,
  );
  if (emojiPenalty) lowerPriority.push(emojiPenalty);
  if (incoming.reasoningQuery)
    tail.push(`The user has activated reasoning mode with the following query: "${incoming.reasoningQuery}".`);
  if (incoming.manualSystemPrompt?.trim()) tail.push(normalizeTailDirective(incoming.manualSystemPrompt));

  // When the selected persona was the last speaker, a manual trigger should continue that message
  // rather than repeat it.
  if (
    incoming.isManuallyTriggered &&
    !incoming.sceneTurn &&
    !identityImpersonation &&
    !incoming.reasoningQuery &&
    !incoming.reminderRecipientID &&
    !incoming.reminderData?.self_reminder &&
    !incoming.naturalNudge &&
    args.simplifiedMessages.length > 0
  ) {
    const lastMsg = args.simplifiedMessages[args.simplifiedMessages.length - 1];
    const isFromSelectedPersona =
      lastMsg.authorType === "persona" &&
      !!args.turn.persona.persona_nickname &&
      lastMsg.personaName?.toLowerCase() === args.turn.persona.persona_nickname.toLowerCase();
    const isEmbedMessage =
      lastMsg.content?.includes("[System: The following content came from a system-produced embed]") ?? false;

    if (incoming.fastRegeneration?.action === "continue" || (isFromSelectedPersona && !isEmbedMessage)) {
      log.info(
        `Manual trigger (${args.turn.persona.persona_nickname} as last speaker): injecting continuation directive`,
      );
      tail.push("[Continue your last message without repeating it]");
    }
  }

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

  const queuedDirective = answersQueuedTriggerMessage(incoming)
    ? buildQueuedReplyDirective(
        args.turn.lockedTurn.admission.message,
        queuedReplyTargetName,
        args.turn.persona.persona_nickname,
        args.messageIdMap,
        args.allowSpriteLabel ?? false,
      )
    : null;

  const lowerPriorityTailMessage = buildCombinedTailDirectiveMessage(lowerPriority);
  const combinedTailMessage = buildCombinedTailDirectiveMessage(tail);
  const queuedItem = buildTailDirectiveItem(queuedDirective);
  const uncensorItem = buildTailDirectiveItem(args.uncensorDirective);
  applyPromptLayoutInserts(contextItems, [
    { tag: "lower_priority_tail", items: lowerPriorityTailMessage ? [lowerPriorityTailMessage] : [] },
    { tag: "stm_content", items: args.memoryInjectionItems ?? [], depth: args.memoryInjectionDepth },
    { tag: "combined_tail", items: combinedTailMessage ? [combinedTailMessage] : [] },
    { tag: "queued_reply", items: queuedItem ? [queuedItem] : [] },
    { tag: "uncensor", items: uncensorItem ? [uncensorItem] : [] },
  ]);

  return contextItems;
}

function buildTailDirectiveItem(directive: string | null | undefined): ChatTurnContext["contextItems"][number] | null {
  if (!directive?.trim()) return null;
  return {
    role: "user",
    parts: [{ type: "text", text: `[System: ${normalizeTailDirective(directive)}]` }],
    metadataTag: ContextItemTag.DIALOGUE_HISTORY,
  };
}
