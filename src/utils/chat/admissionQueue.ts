import type { Guild, Message } from "discord.js";
import type { TomoriState } from "@/types/db/schema";
import { CooldownType } from "@/types/db/schema";
import { getCachedUserRow } from "@/utils/cache/userCache";
import { sendStandardEmbed } from "@/utils/discord/embedHelper";
import { ColorCode, log } from "@/utils/misc/logger";
import {
  hasExplicitCrossPersonaTrigger,
  isAutochatOverrideChannel,
  isSelfTriggerMessage,
} from "@/utils/chat/triggerProcessor";
import {
  cancelNaturalStopTurn,
  enqueueBusyChannelMessage,
  getOrCreateChannelLockEntry,
  hasPendingChannelWork,
  queueFollowUpForLockedTurn,
  releaseStaleChannelLockIfExpired,
} from "@/utils/chat/channelQueue";
import {
  canAdvanceAutochatCounter,
  enforceGlobalRateLimit,
  evaluateChatAccess,
  rejectOnMessageTriggerCooldown,
  updateAutochatCounter,
  type ChatAccessState,
} from "@/utils/chat/admissionGuards";
import { shouldBotReply } from "@/utils/chat/replyDecision";
import { applyWelcomeHandoff } from "@/utils/chat/welcomeHandoff";
import { shouldSurfaceChatUserErrors } from "@/utils/chat/errorVisibility";
import { StreamOrchestrator } from "@/utils/discord/streamOrchestrator";
import type { ChatIncoming, NonRunnableChatAdmission } from "@/utils/chat/types";
import type { MessageProxyMessageRecord } from "@/utils/messageProxy/proxyExpectation";
import { normalizeTriggerWord } from "@/utils/text/triggerWords";
import { MEDIA_GENERATION_TOOL_NAMES } from "@/utils/tools/deliberateToolMode";

type RateLimitedChannel = Parameters<typeof enforceGlobalRateLimit>[0]["channel"];
type SendableChannel = Parameters<typeof sendStandardEmbed>[0];

const LOG_CHANNEL_NOTICE_COOLDOWN_MS = 10 * 60_000;
// One entry per channel ever configured as a log channel, so it stays bounded without a sweeper.
const logChannelNoticeSentAt = new Map<string, number>();

type AdmissionQueueAndTriggerArgs = {
  incoming: ChatIncoming;
  channelScope: {
    guild: Guild | null;
    serverDiscId: string;
    isDMChannel: boolean;
  };
  earlyTomoriState: TomoriState | null;
  earlyAllPersonas: TomoriState[];
  userDiscId: string;
  cooldownUserDiscId: string;
  speakerTurnSignal?: AbortSignal;
  messageProxyRecord?: MessageProxyMessageRecord | null;
  referencedMessage: Message | null;
};

export async function evaluateAdmissionQueueAndTriggerGate(
  args: AdmissionQueueAndTriggerArgs,
): Promise<NonRunnableChatAdmission | null> {
  const { incoming, messageProxyRecord } = args;
  // PluralBuddy can verify a repost after the original's wait ended, so admitting it would answer the same message
  // twice.
  if (
    messageProxyRecord &&
    !messageProxyRecord.originalSuppressed &&
    !incoming.isManuallyTriggered &&
    !incoming.isPersonaJob &&
    !incoming.reminderRecipientID &&
    !incoming.reminderData?.self_reminder
  ) {
    return {
      incoming,
      disposition: "ignore",
      locale: "en-US",
      reason: "proxy_original_already_processed",
    };
  }

  const isStopPhrase = isNaturalStopMessage(
    incoming.message.content,
    collectStopAddressTerms(args.earlyAllPersonas, incoming.client.user?.id),
  );
  if (isStopPhrase && args.speakerTurnSignal) {
    const activeToolName = cancelNaturalStopTurn(incoming.message, args.speakerTurnSignal)?.activeToolName;
    // A stop phrase is otherwise silent, but a killed media generation can still be billed by its provider.
    if (activeToolName && MEDIA_GENERATION_TOOL_NAMES.has(activeToolName)) await sendMediaKillNotice(args);
    return { incoming, disposition: "ignore", locale: "en-US", reason: "locked_natural_stop_requested" };
  }

  const lockDisposition = await evaluateLockedChannelAdmission(args, isStopPhrase);
  if (lockDisposition) {
    return lockDisposition;
  }

  return await evaluatePreLockReplyGate(args);
}

const NATURAL_STOP_PHRASES = new Set([
  "wait",
  "stop",
  "enough",
  "chill",
  "halt",
  "pause",
  "quit",
  "okay stop",
  "okay enough",
  "that's enough",
  "alright stop",
  "please stop",
  "nevermind",
  "never mind",
  "cut it out",
  "tone it down",
  "knock it off",
  "やめて",
  "ストップ",
  "もういい",
  "もういいよ",
  "もう十分",
  "もうやめて",
  "待って",
  "ちょっと待って",
]);

function normalizeStopText(text: string): string {
  return text
    .replace(/[\u2018\u2019]/gu, "'")
    .replace(/\s+/gu, " ")
    .replace(/^[\s,、，:：]+|[\s,、，:：.!?…。！？]+$/gu, "")
    .toLowerCase();
}

function collectStopAddressTerms(allPersonas: readonly TomoriState[], botUserId: string | undefined): string[] {
  const terms = allPersonas.flatMap((persona) =>
    (persona.trigger_words ?? []).map((word) => normalizeTriggerWord(word)),
  );
  if (botUserId) terms.push(`<@${botUserId}>`, `<@!${botUserId}>`);
  return terms.filter((term) => term.length > 0);
}

function isNaturalStopMessage(content: string, addressTerms: readonly string[]): boolean {
  const text = normalizeStopText(content);
  if (NATURAL_STOP_PHRASES.has(text)) return true;
  return addressTerms.some(
    (term) =>
      (text.startsWith(term) && NATURAL_STOP_PHRASES.has(normalizeStopText(text.slice(term.length)))) ||
      (text.endsWith(term) && NATURAL_STOP_PHRASES.has(normalizeStopText(text.slice(0, -term.length)))),
  );
}

async function sendMediaKillNotice(args: AdmissionQueueAndTriggerArgs): Promise<void> {
  const userRow = await getCachedUserRow(args.userDiscId);
  await sendStandardEmbed(
    args.incoming.message.channel as SendableChannel,
    userRow?.language_pref ?? args.channelScope.guild?.preferredLocale ?? "en-US",
    {
      titleKey: "commands.kill.success_title",
      descriptionKey: "commands.kill.success_description",
      color: ColorCode.SUCCESS,
      footerKey: "commands.kill.media_generation_billing_footer",
    },
  ).catch((error) =>
    log.warn(`Failed to send the media kill notice in channel ${args.incoming.message.channelId}`, error),
  );
}

async function evaluateLockedChannelAdmission(
  args: AdmissionQueueAndTriggerArgs,
  isStopPhrase: boolean,
): Promise<NonRunnableChatAdmission | null> {
  const { incoming, channelScope, earlyTomoriState, earlyAllPersonas, userDiscId, cooldownUserDiscId } = args;
  const { client, message } = incoming;
  const triggerMessage = args.messageProxyRecord?.originalMessage ?? message;
  if (incoming.skipLock) {
    return null;
  }
  const shouldSurfaceUserErrors = shouldSurfaceChatUserErrors({
    incoming,
    client,
    message,
    isDMChannel: channelScope.isDMChannel,
    allPersonas: earlyAllPersonas,
    referencedMessage: args.referencedMessage,
  });

  const channelId = message.channel.id;
  const lockEntry = getOrCreateChannelLockEntry(channelId, channelScope.serverDiscId);
  if (incoming.fastRegeneration && hasPendingChannelWork(lockEntry)) {
    return { incoming, disposition: "ignore", locale: "en-US", reason: "locked_fast_regeneration" };
  }
  releaseStaleChannelLockIfExpired(channelId, lockEntry);
  if (!lockEntry.isLocked) {
    return null;
  }

  const ignored = (reason: string): NonRunnableChatAdmission => ({
    incoming,
    disposition: "ignore",
    locale: "en-US",
    reason,
  });

  // A queued nudge would speak after the turn that made the channel busy, so it is dropped instead.
  if (incoming.naturalNudge) {
    return ignored("locked_natural_nudge");
  }

  if (StreamOrchestrator.hasStopRequest(channelId) && !StreamOrchestrator.isFollowUpRequest(channelId)) {
    return ignored("locked_stop_requested");
  }

  const textQuotaTriggerKey = incoming.textQuotaTriggerKey ?? message.id;
  const textQuotaUserDiscId = incoming.textQuotaUserDiscId ?? cooldownUserDiscId;
  const followUpOverrides = {
    ...(incoming.manualStreamingContextOverrides?.disableCrossChannelMessage
      ? { disableCrossChannelMessage: true }
      : {}),
    ...(incoming.manualStreamingContextOverrides?.replyWillBeSpoken ? { replyWillBeSpoken: true } : {}),
    ...(incoming.manualStreamingContextOverrides?.replySpeakerTurns
      ? { replySpeakerTurns: incoming.manualStreamingContextOverrides.replySpeakerTurns }
      : {}),
    ...(incoming.manualStreamingContextOverrides?.spokenHistory !== undefined
      ? { spokenHistory: incoming.manualStreamingContextOverrides.spokenHistory }
      : {}),
    ...(incoming.manualStreamingContextOverrides?.spokenTextTap
      ? { spokenTextTap: incoming.manualStreamingContextOverrides.spokenTextTap }
      : {}),
    disableRecentMessageReplyTool: true,
  };
  // Skip follow-up queuing when targeting another persona, requiring activePersonaId so turn state is established.
  const hasCrossPersonaTrigger =
    lockEntry.activePersonaId !== undefined &&
    hasExplicitCrossPersonaTrigger(triggerMessage, earlyAllPersonas, lockEntry.activePersonaId, args.referencedMessage);

  if (
    !incoming.isPersonaJob &&
    !incoming.isManuallyTriggered &&
    !hasCrossPersonaTrigger &&
    !isStopPhrase &&
    queueFollowUpForLockedTurn({
      lockEntry,
      channelId,
      userDiscId,
      message,
      isUserImpersonation: incoming.isUserImpersonation,
      impersonatedUserId: incoming.impersonatedUserId,
      replyAsPersona: incoming.replyAsPersona,
      verifiedProxySenderDiscId: args.messageProxyRecord?.originalSuppressed
        ? args.messageProxyRecord.senderDiscId
        : undefined,
      textQuotaSource: incoming.textQuotaSource,
      textQuotaTriggerKey,
      textQuotaUserDiscId,
      manualStreamingContextOverrides: followUpOverrides,
      shouldSurfaceUserErrors: true,
      onGenerationResult: incoming.onGenerationResult,
      onQueueDiscard: incoming.onQueueDiscard,
    })
  ) {
    return {
      incoming,
      disposition: "queued",
      locale: "en-US",
      reason: "locked_follow_up_queued",
    };
  }

  if (!earlyTomoriState) {
    log.info(
      `Channel ${channelId} is busy (msg ${lockEntry.currentMessageId}), but Tomori is not set up on this server. Message ${message.id} ignored for queue.`,
    );
    return ignored("locked_no_persona_state");
  }

  const channelIds = resolveMessageChannelScope(triggerMessage);
  const accessState = await evaluateEarlyAccessState({
    incoming,
    channelScope,
    tomoriState: earlyTomoriState,
    allPersonas: earlyAllPersonas,
    userDiscId,
    channelIds,
    isSelfMessage: isSelfTriggerMessage(triggerMessage, earlyAllPersonas),
    triggerMessage,
  });
  if (accessState.rejectedByWhitelist) {
    return ignored("locked_rejected_by_whitelist");
  }

  const stateForQueueCheck: TomoriState = {
    ...earlyTomoriState,
    autoch_counter: 0,
  };
  const wouldReply =
    incoming.isManuallyTriggered ||
    shouldBotReply(triggerMessage, stateForQueueCheck, earlyAllPersonas, {
      personalAutoTriggerPersonaId: accessState.personalSpotlightStatus?.autoTriggerPersonaId ?? null,
      allowedPersonaIds: accessState.allowedPersonaIds,
      personalDtm: accessState.personalDtm,
      referencedMessage: args.referencedMessage,
      nudgeSceneCatcherPersonaId: incoming.nudgeSceneCatcherPersonaId,
    });

  if (!wouldReply) {
    log.info(
      `Channel ${channelId} is busy (msg ${lockEntry.currentMessageId}), but message ${message.id} would not have triggered a reply (autoch_counter simulated as 0 for this check). Ignoring for queue.`,
    );
    return ignored("locked_non_trigger");
  }

  if (!incoming.isPersonaJob) {
    const rateLimitAllowed = await enforceGlobalRateLimit({
      userDiscId,
      serverDiscId: channelScope.serverDiscId,
      channel: message.channel as RateLimitedChannel,
      guild: channelScope.guild,
      client,
      messageId: message.id,
      notifyUser: shouldSurfaceUserErrors,
    });
    if (!rateLimitAllowed) {
      return ignored("locked_rate_limited");
    }
  }

  const spoken = incoming.manualStreamingContextOverrides;
  if (!message.author.bot && !message.webhookId && !(spoken?.replyWillBeSpoken && spoken.continuingSpokenTurn)) {
    const tempUserRow = await getCachedUserRow(userDiscId);
    const cooldownLocale = tempUserRow?.language_pref ?? channelScope.guild?.preferredLocale ?? "en-US";
    const rejectedByCooldown = await rejectOnMessageTriggerCooldown({
      serverDiscId: channelScope.serverDiscId,
      userDiscId: cooldownUserDiscId,
      channelId: message.channelId,
      cooldownType: earlyTomoriState.config.cooldown_type ?? CooldownType.OFF,
      member: message.member,
      isAutochatOverride: isAutochatOverrideChannel(earlyTomoriState.config, channelIds.effectiveChannelId),
      author: message.author,
      locale: cooldownLocale,
      botName: earlyTomoriState.persona_nickname,
      notifyUser: shouldSurfaceUserErrors,
    });
    if (rejectedByCooldown) {
      log.info(`Message ${message.id} rejected before queuing due to cooldown.`);
      return ignored("locked_cooldown");
    }
  }

  if (!applyWelcomeHandoff(incoming, userDiscId)) {
    return ignored("answered_by_welcome");
  }

  enqueueBusyChannelMessage({
    lockEntry,
    channelId,
    simulatedAutochatCounterReset: true,
    queuedMessage: {
      message,
      isManuallyTriggered: incoming.isManuallyTriggered,
      forceReason: incoming.forceReason,
      reasoningQuery: incoming.reasoningQuery,
      llmOverrideCodename: incoming.llmOverrideCodename,
      llmOverrideProvider: incoming.llmOverrideProvider,
      selectedPersonaId: incoming.selectedPersonaId,
      triggeredPersonaIds: incoming.triggeredPersonaIds,
      isPersonaJob: incoming.isPersonaJob,
      isUserImpersonation: incoming.isUserImpersonation || undefined,
      impersonatedUserId: incoming.impersonatedUserId,
      replyAsPersona: incoming.replyAsPersona,
      textQuotaSource: incoming.textQuotaSource,
      textQuotaTriggerKey,
      textQuotaUserDiscId,
      manualSystemPrompt: incoming.manualSystemPrompt,
      manualPrefill: incoming.manualPrefill,
      shouldSurfaceUserErrors,
      injectedContextItems: incoming.injectedContextItems,
      forcedMentions: incoming.forcedMentions,
      manualTriggerInvoker: incoming.manualTriggerInvoker,
      systemTriggerIdentity: incoming.systemTriggerIdentity,
      borrowsTriggerMessage: incoming.borrowsTriggerMessage,
      suppressSelfReply: incoming.suppressSelfReply,
      conditioningInteraction: incoming.conditioningInteraction,
      reminderRecipientID: incoming.reminderRecipientID,
      reminderData: incoming.reminderData,
      onGenerationResult: incoming.onGenerationResult,
      onQueueDiscard: incoming.onQueueDiscard,
      sceneTurn: incoming.sceneTurn,
      nudgeSceneCatcherPersonaId: incoming.nudgeSceneCatcherPersonaId,
      manualStreamingContextOverrides: incoming.manualStreamingContextOverrides
        ? {
            ...(incoming.manualStreamingContextOverrides.disableCrossChannelMessage
              ? { disableCrossChannelMessage: true }
              : {}),
            ...(incoming.manualStreamingContextOverrides.disableRecentMessageReplyTool
              ? { disableRecentMessageReplyTool: true }
              : {}),
            ...(incoming.manualStreamingContextOverrides.disableReminderTool ? { disableReminderTool: true } : {}),
            ...(incoming.manualStreamingContextOverrides.replyWillBeSpoken ? { replyWillBeSpoken: true } : {}),
            ...(incoming.manualStreamingContextOverrides.replySpeakerTurns
              ? { replySpeakerTurns: incoming.manualStreamingContextOverrides.replySpeakerTurns }
              : {}),
            ...(incoming.manualStreamingContextOverrides.spokenHistory !== undefined
              ? { spokenHistory: incoming.manualStreamingContextOverrides.spokenHistory }
              : {}),
            ...(incoming.manualStreamingContextOverrides.spokenTextTap
              ? { spokenTextTap: incoming.manualStreamingContextOverrides.spokenTextTap }
              : {}),
            ...(incoming.manualStreamingContextOverrides.canPublishSpokenText
              ? { canPublishSpokenText: incoming.manualStreamingContextOverrides.canPublishSpokenText }
              : {}),
            ...(incoming.manualStreamingContextOverrides.spokenReplyStarted
              ? { spokenReplyStarted: incoming.manualStreamingContextOverrides.spokenReplyStarted }
              : {}),
            ...(incoming.manualStreamingContextOverrides.abortSignal
              ? { abortSignal: incoming.manualStreamingContextOverrides.abortSignal }
              : {}),
            ...(incoming.manualStreamingContextOverrides.admitSpokenTurn
              ? { admitSpokenTurn: incoming.manualStreamingContextOverrides.admitSpokenTurn }
              : {}),
            ...(incoming.manualStreamingContextOverrides.continuingSpokenTurn ? { continuingSpokenTurn: true } : {}),
            ...(incoming.manualStreamingContextOverrides.suppressTextOutput ? { suppressTextOutput: true } : {}),
            ...(incoming.manualStreamingContextOverrides.disableConditioningInteraction
              ? { disableConditioningInteraction: true }
              : {}),
          }
        : undefined,
    },
  });

  return {
    incoming,
    disposition: "queued",
    locale: "en-US",
    reason: "locked_busy_queued",
  };
}

async function evaluatePreLockReplyGate(args: AdmissionQueueAndTriggerArgs): Promise<NonRunnableChatAdmission | null> {
  const { incoming, channelScope, earlyTomoriState, earlyAllPersonas, userDiscId } = args;
  const message = incoming.message;
  const triggerMessage = args.messageProxyRecord?.originalMessage ?? message;
  if (
    incoming.isManuallyTriggered ||
    incoming.isFromQueue ||
    incoming.reminderRecipientID ||
    incoming.reminderData?.self_reminder ||
    incoming.isPersonaJob ||
    !earlyTomoriState
  ) {
    return null;
  }

  if (!channelScope.isDMChannel && earlyTomoriState.config.thought_log_channel_disc_id === message.channel.id) {
    log.info(`Skipping normal chat trigger in configured thought-log channel ${message.channel.id}.`);
    await noticeMentionInLogChannel(incoming, channelScope.guild, userDiscId);
    return {
      incoming,
      disposition: "ignore",
      locale: "en-US",
      reason: "thought_log_channel",
    };
  }

  const channelIds = resolveMessageChannelScope(triggerMessage);
  const isSelfMessage = isSelfTriggerMessage(triggerMessage, earlyAllPersonas);
  const accessState = await evaluateEarlyAccessState({
    incoming,
    channelScope,
    tomoriState: earlyTomoriState,
    allPersonas: earlyAllPersonas,
    userDiscId,
    channelIds,
    isSelfMessage,
    triggerMessage,
  });
  if (accessState.rejectedByWhitelist) {
    return {
      incoming,
      disposition: "ignore",
      locale: "en-US",
      reason: "rejected_by_whitelist_pre_lock",
    };
  }

  let stateForReplyCheck = earlyTomoriState;
  if (
    canAdvanceAutochatCounter({
      message: triggerMessage,
      tomoriState: earlyTomoriState,
      allPersonas: earlyAllPersonas,
      effectiveChannelId: channelIds.effectiveChannelId,
      isSelfMessage,
      personalAutoTriggerPersonaId: accessState.personalSpotlightStatus?.autoTriggerPersonaId ?? null,
      allowedPersonaIds: accessState.allowedPersonaIds,
    })
  ) {
    const snapshot = await updateAutochatCounter(triggerMessage, earlyTomoriState, channelScope.serverDiscId);
    if (snapshot) {
      incoming.autochatCounterSnapshot = snapshot;
      stateForReplyCheck = { ...earlyTomoriState, ...snapshot };
    }
  }

  if (
    shouldBotReply(triggerMessage, stateForReplyCheck, earlyAllPersonas, {
      personalAutoTriggerPersonaId: accessState.personalSpotlightStatus?.autoTriggerPersonaId ?? null,
      allowedPersonaIds: accessState.allowedPersonaIds,
      personalDtm: accessState.personalDtm,
      referencedMessage: args.referencedMessage,
      nudgeSceneCatcherPersonaId: incoming.nudgeSceneCatcherPersonaId,
    })
  ) {
    return null;
  }

  return {
    incoming,
    disposition: "ignore",
    locale: "en-US",
    reason: "non_trigger_pre_lock",
  };
}

// Sending this notice prevents a silent channel drop that admins misread as a Discord permission failure when slash
// commands still work.
async function noticeMentionInLogChannel(
  incoming: ChatIncoming,
  guild: Guild | null,
  userDiscId: string,
): Promise<void> {
  const { client, message } = incoming;
  if (message.author.bot || !client.user || !message.mentions.users.has(client.user.id)) {
    return;
  }

  const lastNoticeAt = logChannelNoticeSentAt.get(message.channelId);
  if (lastNoticeAt !== undefined && Date.now() - lastNoticeAt < LOG_CHANNEL_NOTICE_COOLDOWN_MS) {
    return;
  }
  // Claimed before the send so a burst of mentions cannot each pass the check while the first is in flight.
  logChannelNoticeSentAt.set(message.channelId, Date.now());

  const userRow = await getCachedUserRow(userDiscId);
  const locale = userRow?.language_pref ?? guild?.preferredLocale ?? "en-US";
  try {
    await sendStandardEmbed(message.channel as SendableChannel, locale, {
      color: ColorCode.WARN,
      titleKey: "genai.log_channel_chat_notice_title",
      descriptionKey: "genai.log_channel_chat_notice_description",
    });
  } catch (error) {
    log.warn(`Failed to send log channel notice to channel ${message.channelId}`, error);
  }
}

async function evaluateEarlyAccessState(args: {
  incoming: ChatIncoming;
  channelScope: {
    guild: Guild | null;
    serverDiscId: string;
    isDMChannel: boolean;
  };
  tomoriState: TomoriState;
  allPersonas: TomoriState[];
  userDiscId: string;
  channelIds: { effectiveChannelId: string; parentChannelId?: string };
  isSelfMessage: boolean;
  triggerMessage: Message;
}): Promise<ChatAccessState> {
  const cachedTriggerUser =
    !args.channelScope.isDMChannel && args.tomoriState.server_id ? await getCachedUserRow(args.userDiscId) : null;
  const personalDtm = (cachedTriggerUser?.personal_dtm as "off" | "follow" | "on" | undefined) ?? "follow";

  if (!args.channelScope.guild) {
    return {
      whitelistStatus: null,
      personalSpotlightStatus: null,
      allowedPersonaIds: null,
      blockedPersonaIds: new Set(),
      rejectedByWhitelist: false,
      personalDtm,
    };
  }

  const accessState = await evaluateChatAccess({
    isDMChannel: args.channelScope.isDMChannel,
    isManuallyTriggered: args.incoming.isManuallyTriggered,
    isSelfMessage: args.isSelfMessage,
    isAutochatOverride: isAutochatOverrideChannel(args.tomoriState.config, args.channelIds.effectiveChannelId),
    guildDiscId: args.channelScope.serverDiscId,
    fallbackUserDiscId: args.userDiscId,
    message: args.triggerMessage,
    memberRoleDiscIds: args.incoming.manualTriggerInvoker?.member
      ? args.incoming.manualTriggerInvoker.member.roles.cache.map((role) => role.id)
      : (args.triggerMessage.member?.roles.cache.map((role) => role.id) ?? undefined),
    parentChannelId: args.channelIds.parentChannelId,
    effectiveChannelId: args.channelIds.effectiveChannelId,
    serverId: args.tomoriState.server_id,
    userId: cachedTriggerUser?.user_id,
    allPersonas: args.allPersonas,
  });
  return { ...accessState, personalDtm };
}

function resolveMessageChannelScope(message: Message): { effectiveChannelId: string; parentChannelId?: string } {
  const isThread =
    "isThread" in message.channel && typeof message.channel.isThread === "function" && message.channel.isThread();
  const parentChannelId = isThread && "parent" in message.channel ? message.channel.parent?.id : undefined;
  return {
    effectiveChannelId: parentChannelId ?? message.channelId,
    parentChannelId,
  };
}
