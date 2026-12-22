import type { AnyThreadChannel, Guild } from "discord.js";
import { isDraining } from "@/utils/misc/shutdownState";
import { BaseGuildTextChannel, ChannelType, DMChannel, EmbedBuilder, MessageReferenceType } from "discord.js";
import type { TomoriState } from "@/types/db/schema";
import { PrivacyLevel } from "@/types/db/schema";
import { getCachedBlacklistStatus, getCachedPrivacyLevel, getCachedUserRow } from "@/utils/cache/userCache";
import { getCachedAllPersonas } from "@/utils/cache/tomoriStateCache";
import { setCachedVoiceTranscript } from "@/utils/audio/voiceTranscriptCache";
import { transcribeMessageAudioAttachment } from "@/utils/audio/audioAttachmentTranscription";
import { formatVoiceMessageTranscript } from "@/utils/chat/contextMedia";
import { extractBridgeUserId } from "@/utils/bridges";
import { createStandardEmbed, sendStandardEmbed } from "@/utils/discord/embedHelper";
import { logDiscordErrorNotice } from "@/utils/discord/ui/errorNotice";
import { extractTextDisplayContent } from "@/utils/discord/componentNoticeReader";
import { sendUserTranscriptViaWebhook } from "@/utils/discord/webhook/webhookCore";
import { resolveBotSendBlock } from "@/utils/discord/botSendBlock";
import { ColorCode, log } from "@/utils/misc/logger";
import {
  doesMessageMatchTrigger,
  isMatrixRelayMessage,
  isRealUserLikeMessage,
  isSelfTriggerMessage,
} from "@/utils/chat/triggerProcessor";
import { getCachedImpersonatedUserIdForWebhook } from "@/utils/chat/webhookIdentity";
import { escapeRegExp, isUnspacedScriptText, wrapWithWordBoundary } from "@/utils/text/processors/regexUtils";
import {
  interruptNudgeScene,
  getActiveNaturalStopTurnSignal,
  getChannelTurnAbortSignal,
  isNudgeOutputActive,
  isSuppressedTurnOutputActive,
  selfReplySuppressionUntil,
} from "@/utils/chat/channelQueue";
import { cleanupTextQuotaTriggerStates } from "@/utils/chat/textQuotaState";
import { evaluateAdmissionQueueAndTriggerGate, mightTriggerVoicePersona } from "@/utils/chat/admissionQueue";
import { applyWelcomeHandoff } from "@/utils/chat/welcomeHandoff";
import { inheritWelcomeReplyFromOriginal, observeWelcomeReply } from "@/utils/chat/welcomeReply";
import {
  applyMessageProxyReference,
  cancelPendingMessageProxyExpectation,
  createMessageProxyExpectation,
  consumeVerifiedRepostExpectation,
  getMessageProxyMessageRecord,
  getLiveMessageProxyExpectationInstances,
  hasLiveMessageProxyExpectations,
  markMessageProxyExpectationProxied,
  rememberMessageProxyMessage,
  waitForMessageProxyExpectation,
  type MessageProxyMessageRecord,
} from "@/utils/messageProxy/proxyExpectation";
import {
  getSelfReplyChainOriginUser,
  resetSelfReplyChainBudget,
  updateSelfReplyChainState,
} from "@/utils/chat/selfReplyState";
import type { ChatAdmission, ChatIncoming, NonRunnableChatAdmission, TomoriChatInput } from "@/utils/chat/types";
import { resolveConfiguredProxyService } from "@/utils/messageProxy/registry";
import { formatMessageProxyIdentityUserId } from "@/utils/messageProxy/identityUserId";
import { MAX_CANDIDATE_INSTANCES, routeMessageProxyMessage } from "@/utils/messageProxy/router";
import { persistMessageProxyAttestationIdentity } from "@/utils/messageProxy/persistence";
import { messageProxyInstanceRepository } from "@/utils/db/repositories/MessageProxyInstanceRepository";
import { isMessageProxyInstanceBotPresent } from "@/utils/messageProxy/guildPresence";
import type { Message } from "discord.js";
import { getVoiceSession, isVoiceCallParticipant } from "@/utils/voice/voiceSession";
import { verifyMessageWebhook, isManagedWebhookMessage } from "@/utils/chat/webhookIdentity";

function resolveAdmissionNoticeLocale(incoming: ChatIncoming, languagePreference?: string): string {
  return (
    languagePreference ?? incoming.manualTriggerInvoker?.locale ?? incoming.message.guild?.preferredLocale ?? "en-US"
  );
}

export function normalizeChatInvocation(input: TomoriChatInput): ChatIncoming {
  return {
    client: input.client,
    message: input.message,
    isFromQueue: input.isFromQueue,
    isManuallyTriggered: input.isManuallyTriggered,
    isDirectChat: input.isDirectChat,
    forceReason: input.forceReason,
    reasoningQuery: input.reasoningQuery,
    llmOverrideCodename: input.llmOverrideCodename,
    llmOverrideProvider: input.llmOverrideProvider,
    retryCount: input.retryCount ?? 0,
    skipLock: input.skipLock ?? false,
    reminderRecipientID: input.reminderRecipientID,
    reminderData: input.reminderData,
    selectedPersonaId: input.selectedPersonaId,
    triggeredPersonaIds: input.triggeredPersonaIds,
    personaAnsweredInVoiceId: input.personaAnsweredInVoiceId,
    isPersonaJob: input.isPersonaJob ?? false,
    isUserImpersonation: input.isUserImpersonation ?? false,
    impersonatedUserId: input.impersonatedUserId,
    replyAsPersona: input.replyAsPersona,
    textQuotaSource: input.textQuotaSource ?? "user",
    textQuotaTriggerKey: input.textQuotaTriggerKey,
    textQuotaUserDiscId: input.textQuotaUserDiscId,
    manualSystemPrompt: input.manualSystemPrompt,
    manualSkill: input.manualSkill,
    manualPrefill: input.manualPrefill,
    emptyResponseFinishReason: input.emptyResponseFinishReason,
    shouldSurfaceUserErrors: input.shouldSurfaceUserErrors,
    injectedContextItems: input.injectedContextItems,
    forcedMentions: input.forcedMentions,
    manualTriggerInvoker: input.manualTriggerInvoker,
    systemTriggerIdentity: input.systemTriggerIdentity,
    manualStreamingContextOverrides: input.manualStreamingContextOverrides,
    sceneTurn: input.sceneTurn,
    naturalNudge: input.naturalNudge,
    conditioningInteraction: input.conditioningInteraction,
    nudgeSceneCatcherPersonaId: input.nudgeSceneCatcherPersonaId,
    borrowsTriggerMessage: input.borrowsTriggerMessage,
    suppressSelfReply: input.suppressSelfReply,
    restartsPersonaChain: input.restartsPersonaChain,
    fastRegeneration: input.fastRegeneration,
    carriedExpressionDelivery: input.carriedExpressionDelivery,
    onGenerationResult: input.onGenerationResult,
    onQueueDiscard: input.onQueueDiscard,
  };
}

const BASE_TRIGGER_WORDS = process.env.BASE_TRIGGER_WORDS?.split(",").map((word) => word.trim()) || [
  "tomori",
  "tomo",
  "トモリ",
  "ともり",
];
const audioTranscriptionHandledMessages = new WeakSet<Message>();
// A queued or retried persona post is admitted again, possibly after another member's turn took over the channel.
const personaChainOrigins = new WeakMap<Message, string>();

export async function evaluateChatAdmission(incoming: ChatIncoming): Promise<ChatAdmission> {
  if (isDraining()) {
    const signal = incoming.skipLock ? getChannelTurnAbortSignal(incoming.message.channelId) : undefined;
    if (!signal || signal.aborted) {
      return { incoming, disposition: "ignore", locale: "en-US", reason: "shutdown" };
    }
  }
  cleanupTextQuotaTriggerStates();

  const { client, message } = incoming;
  const channel = message.channel;
  // discord.js resolves message.channel from the cache on every access, so a delayed retry or queue replay
  // sees null once the channel is deleted or no longer visible, despite the non-null typing.
  if (!channel) {
    return { incoming, disposition: "ignore", locale: "en-US", reason: "channel_unavailable" };
  }
  const isWebhookMessage = Boolean(message.webhookId);
  const proxyResolution = verifyMessageWebhook(message).then(() =>
    resolveMessageProxyRecord(message, isWebhookMessage, isMatrixRelayMessage(message)),
  );
  const welcomeObservation =
    !incoming.isManuallyTriggered && !incoming.isFromQueue ? observeWelcomeReply(message, proxyResolution) : undefined;
  const [messageProxyRecord] = await Promise.all([proxyResolution, welcomeObservation]);
  let referencedMessagePromise: Promise<Message | null> | undefined;
  const getReferencedMessage = () => (referencedMessagePromise ??= resolveReferencedMessage(message));
  const isBotAuthor = message.author.bot;
  const isInteractionResponse = Boolean(message.interaction);
  const isFromClientUser = Boolean(client.user && message.author.id === client.user.id);
  const isMatrixRelay = isMatrixRelayMessage(message);
  const isMessageProxy = Boolean(messageProxyRecord);
  const isLikelySelfMessage =
    !isMatrixRelay && !isMessageProxy && (isFromClientUser || isManagedWebhookMessage(message));
  const isRealUserMessage = isRealUserLikeMessage(message);
  // Webhook authors cannot stop a turn because a Matrix bridge webhook shares one author ID across its users.
  const speakerTurnSignal =
    !incoming.isManuallyTriggered && !incoming.isFromQueue && !incoming.skipLock && !isBotAuthor && !isWebhookMessage
      ? getActiveNaturalStopTurnSignal(channel.id, message.author.id)
      : undefined;

  const ignored = (reason: string): NonRunnableChatAdmission => ({
    incoming,
    disposition: "ignore",
    locale: "en-US",
    reason,
  });

  const blocked = (reason: string): NonRunnableChatAdmission => ({
    incoming,
    disposition: "blocked",
    locale: "en-US",
    reason,
  });

  if (isWebhookMessage && !isManagedWebhookMessage(message) && !isMessageProxy && !incoming.isManuallyTriggered) {
    return ignored("untrusted_webhook");
  }

  const isSeedPlaceholderMessage =
    isFromClientUser &&
    !isWebhookMessage &&
    message.content === "\u2800" &&
    message.embeds.length === 0 &&
    message.attachments.size === 0;
  if (isSeedPlaceholderMessage && !incoming.isManuallyTriggered) {
    updateSelfReplyChainState(channel.id, false);
    return ignored("seed_placeholder");
  }

  if (!incoming.isManuallyTriggered && isLikelySelfMessage && isSuppressedTurnOutputActive(channel.id)) {
    updateSelfReplyChainState(channel.id, false);
    return ignored("self_reply_suppressed");
  }

  const suppressionUntil = selfReplySuppressionUntil.get(channel.id);
  if (
    !incoming.isManuallyTriggered &&
    isLikelySelfMessage &&
    typeof suppressionUntil === "number" &&
    Date.now() < suppressionUntil
  ) {
    selfReplySuppressionUntil.delete(channel.id);
    updateSelfReplyChainState(channel.id, false);
    return ignored("self_reply_suppressed");
  }

  if (!incoming.isManuallyTriggered && isLikelySelfMessage && isNudgeOutputActive(channel.id)) {
    return ignored("nudge_output");
  }

  if (!incoming.isManuallyTriggered && isLikelySelfMessage && message.reference?.messageId) {
    const referencedMessage = await getReferencedMessage();
    if (
      referencedMessage &&
      (referencedMessage.author.id === client.user?.id || isManagedWebhookMessage(referencedMessage))
    ) {
      updateSelfReplyChainState(channel.id, false);
      return ignored("self_reply_reference");
    }
  }

  if (isRealUserMessage && !incoming.isPersonaJob) {
    resetSelfReplyChainBudget(channel.id);
    // Before every gate below, so a member the trigger checks would ignore still ends the scene.
    if (!incoming.isManuallyTriggered && !incoming.isFromQueue) {
      incoming.nudgeSceneCatcherPersonaId = interruptNudgeScene(channel.id);
    }
  }

  if (channel.type === ChannelType.DM && isBotAuthor && !incoming.isManuallyTriggered) {
    updateSelfReplyChainState(channel.id, false);
    return ignored("bot_dm_message");
  }

  if (isBotAuthor && !incoming.isManuallyTriggered) {
    if (isInteractionResponse) {
      updateSelfReplyChainState(channel.id, false);
      return ignored("bot_interaction_response");
    }
    if (!isFromClientUser && !isWebhookMessage) {
      updateSelfReplyChainState(channel.id, false);
      return ignored("other_bot_message");
    }
  }

  if (isLikelySelfMessage && !incoming.isManuallyTriggered) {
    incoming.isPersonaJob = true;
  }

  if (message.content === "$whoami" && "send" in channel) {
    const whoAmIEmbed = new EmbedBuilder()
      .setTitle("トモリですよ！")
      .setURL("https://github.com/Bredrumb/TomoriBot/")
      .setColor(ColorCode.INFO);

    await channel.send({
      embeds: [whoAmIEmbed],
    });
    return ignored("whoami_easter_egg");
  }

  const chainOriginUserDiscId =
    isLikelySelfMessage && incoming.isPersonaJob && !incoming.borrowsTriggerMessage
      ? (personaChainOrigins.get(message) ?? getSelfReplyChainOriginUser(channel.id))
      : null;
  if (chainOriginUserDiscId) personaChainOrigins.set(message, chainOriginUserDiscId);
  if (!incoming.isManuallyTriggered && isLikelySelfMessage && !chainOriginUserDiscId) {
    // No person is behind this chain to credit, and late gateway echoes of nudge output also land here.
    return ignored("persona_chain_without_origin");
  }
  // System turns in DMs often pass a bot-authored message as trigger, so prefer the DM recipient over author to
  // avoid resolving the DM owner to the bot.
  const dmOwnerDiscId = channel instanceof DMChannel ? (channel.recipientId ?? null) : null;
  // A webhook's author ID is never a person (persona webhooks are even pooled per channel), so a system turn
  // anchored on one is credited to the bot account; Matrix relays keep their bridge webhook identity.
  const authorFallbackDiscId =
    dmOwnerDiscId && message.author.id === client.user?.id
      ? dmOwnerDiscId
      : isWebhookMessage && !isMatrixRelay
        ? (client.user?.id ?? message.author.id)
        : message.author.id;
  // A system turn borrows an arbitrary channel message as its trigger, so its declared
  // identity outranks a proxy sender that only happens to own that message.
  const userDiscId =
    incoming.manualTriggerInvoker?.userDiscId ??
    incoming.systemTriggerIdentity?.userDiscId ??
    messageProxyRecord?.senderDiscId ??
    chainOriginUserDiscId ??
    authorFallbackDiscId;
  const matrixRelayUserId = isMatrixRelay ? extractBridgeUserId(message.author.username) : undefined;
  const cooldownUserDiscId = matrixRelayUserId ?? userDiscId;

  if (!incoming.isManuallyTriggered && !incoming.reminderRecipientID && !incoming.reminderData?.self_reminder) {
    const userPrivacyLevel = await getCachedPrivacyLevel(userDiscId);
    if (userPrivacyLevel === PrivacyLevel.FULL) {
      return blocked("full_privacy_user");
    }
  }

  const channelScope = await resolveAdmissionChannelScope(incoming, userDiscId);
  if (!channelScope) {
    return blocked("unsupported_channel");
  }

  incoming.isManuallyTriggered = channelScope.isManuallyTriggered;

  // Rejected here rather than in the trigger gate because audio admission below spends STT quota
  // and can echo the transcript through a webhook before the trigger gate ever runs.
  if (
    !channelScope.isDMChannel &&
    !incoming.borrowsTriggerMessage &&
    (await getCachedBlacklistStatus(channelScope.serverDiscId, userDiscId))
  ) {
    return blocked("server_blacklisted_user");
  }

  const session =
    !channelScope.isDMChannel &&
    !incoming.isFromQueue &&
    !incoming.isManuallyTriggered &&
    !incoming.isPersonaJob &&
    !incoming.naturalNudge &&
    !incoming.borrowsTriggerMessage &&
    !incoming.reminderRecipientID &&
    !incoming.reminderData?.self_reminder &&
    (!isBotAuthor || isMessageProxy)
      ? getVoiceSession(channelScope.serverDiscId)
      : undefined;
  const maySpeak = session?.onTurn && isVoiceCallParticipant(session, userDiscId);
  const checkTextSendBlock = () => {
    if (channelScope.isDMChannel || !("permissionsFor" in channel)) return null;
    const sendBlock = resolveBotSendBlock(channel, channel.guild.members.me);
    return sendBlock ? blocked(sendBlock.reason) : null;
  };
  if (!maySpeak) {
    const sendBlock = checkTextSendBlock();
    if (sendBlock) return sendBlock;
  }

  const messageProxyOriginalDisposition = await evaluateMessageProxyOriginalSpeedbump({
    incoming,
    userDiscId,
    isRealUserMessage,
    ignored,
  });
  if (messageProxyOriginalDisposition) {
    return messageProxyOriginalDisposition;
  }

  const { earlyTomoriState, earlyAllPersonas } = await loadEarlyTomoriState(channelScope.serverDiscId, channel.id);

  let referencedMessage = await getReferencedMessage();
  if (
    !referencedMessage &&
    maySpeak &&
    message.reference?.channelId &&
    message.reference.channelId !== message.channelId
  ) {
    referencedMessage = await message.fetchReference().catch(() => null);
    if (referencedMessage) await verifyMessageWebhook(referencedMessage);
  }
  const botReplyBlockReason = await shouldBlockReplyToOtherBot({
    incoming,
    earlyAllPersonas,
    isBotAuthor,
    referencedMessage,
  });
  if (botReplyBlockReason) {
    updateSelfReplyChainState(channel.id, false);
    return ignored(botReplyBlockReason);
  }

  const evaluateTextInput = async () =>
    (maySpeak ? checkTextSendBlock() : null) ??
    (await evaluateAudioTranscriptionAdmission({
      incoming,
      earlyTomoriState,
      isWebhookMessage,
      isBotAuthor,
      userDiscId,
    }));

  const queueArgs = {
    incoming,
    channelScope,
    earlyTomoriState,
    earlyAllPersonas,
    userDiscId,
    cooldownUserDiscId,
    speakerTurnSignal,
    messageProxyRecord,
    referencedMessage,
  };
  const voiceSession = maySpeak && mightTriggerVoicePersona(queueArgs) ? session : undefined;
  if (!voiceSession) {
    const textDisposition = await evaluateTextInput();
    if (textDisposition) return textDisposition;
  }
  const queueDisposition = await evaluateAdmissionQueueAndTriggerGate({
    ...queueArgs,
    voiceSession,
    beforeTextFallback: voiceSession ? evaluateTextInput : undefined,
  });
  if (queueDisposition) {
    return queueDisposition;
  }

  if (!applyWelcomeHandoff(incoming, userDiscId)) {
    return ignored("answered_by_welcome");
  }

  return {
    incoming,
    disposition: "run",
    locale: resolveAdmissionNoticeLocale(incoming),
    client: incoming.client,
    message: incoming.message,
    channel: incoming.message.channel,
    guild: channelScope.guild,
    serverDiscId: channelScope.serverDiscId,
    userDiscId,
    isDMChannel: channelScope.isDMChannel,
    tomoriState: earlyTomoriState ?? undefined,
    allPersonas: earlyAllPersonas,
    cooldownUserDiscId,
    referencedMessage,
  };
}

async function resolveMessageProxyRecord(
  message: Message,
  isWebhookMessage: boolean,
  isMatrixRelay: boolean,
): Promise<MessageProxyMessageRecord | null> {
  const knownRecord = getMessageProxyMessageRecord(message.id);
  if (knownRecord) {
    applyMessageProxyReference(message);
    return knownRecord;
  }

  if (!isWebhookMessage || isMatrixRelay || !hasLiveMessageProxyExpectations(message.channelId)) {
    return null;
  }

  // Skip client-owned webhooks to avoid proxy transport retries, because managed webhook ownership is verified
  // beforehand so proxy members can safely share persona names.
  if (getCachedImpersonatedUserIdForWebhook(message.webhookId)) {
    return null;
  }
  if (message.guildId) {
    const allPersonas = await getCachedAllPersonas(message.guildId);
    if (isSelfTriggerMessage(message, allPersonas)) {
      return null;
    }
  }

  const liveInstances = getLiveMessageProxyExpectationInstances(message.channelId);
  if (liveInstances.length > MAX_CANDIDATE_INSTANCES) return null;
  const enabledInstances = await Promise.all(
    liveInstances.map((instance) => messageProxyInstanceRepository.getEnabled(instance.serviceId, instance.instanceId)),
  );
  const route = await routeMessageProxyMessage({
    message,
    candidateInstances: enabledInstances.filter((instance) => instance !== null),
  });
  if (route.status !== "matched_trigger_only" && route.status !== "matched_stable_identity") {
    return null;
  }

  const senderRow = await getCachedUserRow(route.attestation.senderDiscordId);
  const selectedService = resolveConfiguredProxyService(senderRow?.message_proxy_service);
  if (
    selectedService !== route.attestation.serviceId ||
    (senderRow?.message_proxy_instance_id ?? `${selectedService}:official`) !== route.attestation.instanceId
  )
    return null;

  await persistMessageProxyAttestationIdentity({
    messageDiscId: message.id,
    attestation: route.attestation,
    serverDiscId: message.guildId ?? null,
    avatarUrl: message.author.avatar ? message.author.displayAvatarURL() : null,
  });

  markMessageProxyExpectationProxied(route.expectation);
  const record = rememberMessageProxyMessage({
    messageDiscId: message.id,
    channelId: message.channelId,
    expectation: route.expectation,
    identityUserDiscId: route.attestation.identity
      ? formatMessageProxyIdentityUserId(
          route.attestation.serviceId,
          route.attestation.identity.externalKey,
          route.attestation.identity.instanceId,
        )
      : null,
    verifiedRepostOnly: route.attestation.originalMessageId === null,
    verifiedRepostReference: route.attestation.replyTarget
      ? {
          channelId: route.attestation.replyTarget.channelId,
          guildId: message.guildId ?? undefined,
          messageId: route.attestation.replyTarget.messageId,
          type: MessageReferenceType.Default,
        }
      : null,
  });
  if (route.attestation.originalMessageId === null) {
    if (record.originalSuppressed) inheritWelcomeReplyFromOriginal(message, route.expectation.originalMessage);
    consumeVerifiedRepostExpectation(route.expectation);
  }
  applyMessageProxyReference(message);
  if (route.attestation.serviceId === "pluralbuddy" && !message.content.trim()) {
    const text = extractTextDisplayContent(message.components);
    if (text) {
      Object.defineProperty(message, "content", { value: text, configurable: true, writable: true });
    }
  }

  log.info(
    `Confirmed ${route.attestation.serviceId} message-proxy message ${message.id} in channel ${message.channelId}`,
  );
  return record;
}

export async function evaluateMessageProxyOriginalSpeedbump(args: {
  incoming: ChatIncoming;
  userDiscId: string;
  isRealUserMessage: boolean;
  ignored: (reason: string) => NonRunnableChatAdmission;
}): Promise<NonRunnableChatAdmission | null> {
  const { incoming, userDiscId, isRealUserMessage, ignored } = args;
  const { message } = incoming;
  if (
    incoming.isFromQueue ||
    incoming.isManuallyTriggered ||
    incoming.reminderRecipientID ||
    incoming.reminderData?.self_reminder ||
    incoming.isPersonaJob ||
    !isRealUserMessage ||
    message.author.bot ||
    message.webhookId ||
    !message.guild
  ) {
    return null;
  }

  const userRow = await getCachedUserRow(userDiscId);
  const serviceId = resolveConfiguredProxyService(userRow?.message_proxy_service);
  if (!serviceId) return null;
  const instance = await messageProxyInstanceRepository.getEnabled(serviceId, userRow?.message_proxy_instance_id);
  if (!instance) return null;

  const expectation = createMessageProxyExpectation({
    instance,
    channelId: message.channelId,
    originalMessageId: message.id,
    senderDiscId: userDiscId,
    originalMessage: message,
    originalReference: message.reference,
  });
  void isMessageProxyInstanceBotPresent(message.guild, instance).then((present) => {
    if (!present) cancelPendingMessageProxyExpectation(expectation);
  });

  const waitResult = await waitForMessageProxyExpectation(expectation);
  if (waitResult === "proxied") {
    return ignored("message_proxy_proxied");
  }

  return null;
}

async function evaluateAudioTranscriptionAdmission(args: {
  incoming: ChatIncoming;
  earlyTomoriState: TomoriState | null;
  isWebhookMessage: boolean;
  isBotAuthor: boolean;
  userDiscId: string;
}): Promise<NonRunnableChatAdmission | null> {
  const { incoming, earlyTomoriState, isWebhookMessage, isBotAuthor, userDiscId } = args;
  const { message } = incoming;
  if (hasHandledAudioTranscription(message) || !earlyTomoriState || isWebhookMessage || isBotAuthor) {
    return null;
  }

  const sender = await getCachedUserRow(message.author.id);
  const transcriptionResult = await transcribeMessageAudioAttachment(
    message,
    earlyTomoriState.server_id,
    sender?.user_id ?? null,
  );
  if (!transcriptionResult.hasAudio) {
    return null;
  }

  markAudioTranscriptionHandled(message);
  if (transcriptionResult.transcriptText) {
    const isChatMode = earlyTomoriState.config?.voice_transcript_chat_mode ?? false;
    const supportsTranscriptWebhook =
      message.channel instanceof BaseGuildTextChannel ||
      message.channel.type === ChannelType.PublicThread ||
      message.channel.type === ChannelType.PrivateThread ||
      message.channel.type === ChannelType.AnnouncementThread;
    if (isChatMode && supportsTranscriptWebhook) {
      const displayName = message.member?.displayName ?? message.author.displayName;
      const avatarUrl = (message.member ?? message.author).displayAvatarURL({
        size: 256,
        extension: "png",
        forceStatic: true,
      });
      await sendUserTranscriptViaWebhook(
        message.channel as BaseGuildTextChannel | AnyThreadChannel,
        displayName,
        avatarUrl,
        transcriptionResult.transcriptText,
      );
      log.info(
        `[VoiceChat] Posted transcript webhook | msg=${message.id} | chars=${transcriptionResult.transcriptText.length}`,
      );
    } else {
      setCachedVoiceTranscript(message.id, transcriptionResult.transcriptText, "user_stt");
      log.info(`[VoiceCache] SET user_stt | msg=${message.id} | chars=${transcriptionResult.transcriptText.length}`);
    }

    const existingText = message.content.trim();
    const voiceTranscript = formatVoiceMessageTranscript(transcriptionResult.transcriptText);
    applyEffectiveMessageContent(message, existingText ? `${existingText}\n${voiceTranscript}` : voiceTranscript);
    return null;
  }

  log.warn(
    `Audio transcription failed for message ${message.id}: ${transcriptionResult.failureReason ?? "unknown"}${transcriptionResult.failureDetails ? ` (${transcriptionResult.failureDetails})` : ""}`,
  );
  const hasVisualMedia = message.attachments
    ? [...message.attachments.values()].some((att) => {
        const mime = att.contentType?.toLowerCase() ?? "";
        if (mime.startsWith("video/") || mime.startsWith("image/")) {
          return true;
        }
        return /\.(png|jpe?g|webp|gif|heic|heif|mp4|webm|mov|mpeg|avi)$/i.test(att.name ?? "");
      })
    : false;
  if (message.content.trim().length === 0 && !hasVisualMedia) {
    const shouldSurfaceTranscriptionFailure =
      incoming.shouldSurfaceUserErrors ??
      (Boolean(incoming.manualTriggerInvoker || incoming.reminderRecipientID || incoming.reminderData?.self_reminder) ||
        message.channel.type === ChannelType.DM);
    if (
      shouldSurfaceTranscriptionFailure &&
      transcriptionResult.failureReason !== "no_endpoint" &&
      transcriptionResult.failureReason !== "missing_api_key"
    ) {
      const triggerUser = userDiscId === message.author.id ? sender : await getCachedUserRow(userDiscId);
      await sendStandardEmbed(
        message.channel as Parameters<typeof sendStandardEmbed>[0],
        resolveAdmissionNoticeLocale(incoming, triggerUser?.language_pref),
        {
          color: ColorCode.WARN,
          titleKey: "general.errors.voice_transcription_failed_title",
          descriptionKey: "general.errors.voice_transcription_failed_description",
        },
      );
    }
    return {
      incoming,
      disposition: "ignore",
      locale: "en-US",
      reason: "voice_transcription_failed",
    };
  }

  return null;
}

function markAudioTranscriptionHandled(message: Message): void {
  audioTranscriptionHandledMessages.add(message);
}

function hasHandledAudioTranscription(message: Message): boolean {
  return audioTranscriptionHandledMessages.has(message);
}

function applyEffectiveMessageContent(message: Message, content: string): void {
  try {
    Object.defineProperty(message, "content", {
      value: content,
      configurable: true,
      writable: true,
    });
  } catch (error) {
    log.warn(`Failed to override message.content for voice transcript on message ${message.id}`, error);
  }

  try {
    Object.defineProperty(message, "cleanContent", {
      value: content,
      configurable: true,
      writable: true,
    });
  } catch (error) {
    log.warn(`Failed to override message.cleanContent for voice transcript on message ${message.id}`, error);
  }
}

export async function handleChatDisposition(admission: NonRunnableChatAdmission): Promise<void> {
  const { client, message, isManuallyTriggered } = admission.incoming;
  // Only direct addresses count because every message in a channel the bot can read but not post in is blocked.
  const isDirectAddress = isManuallyTriggered || (client.user !== null && message.mentions.users.has(client.user.id));
  if (admission.disposition === "blocked" && isDirectAddress) {
    log.metric("chat_admission_blocked", {
      reason: admission.reason,
      guildId: message.guildId ?? "dm",
      channelId: message.channelId,
    });
  }

  if (admission.error) {
    log.warn(`Chat admission ended with ${admission.disposition}: ${admission.reason}`, admission.error);
    return;
  }

  log.info(`Chat admission ended with ${admission.disposition}: ${admission.reason}`);
}

export async function resolveAdmissionChannelScope(
  incoming: ChatIncoming,
  userDiscId: string,
): Promise<{
  guild: Guild | null;
  serverDiscId: string;
  isDMChannel: boolean;
  isManuallyTriggered?: boolean;
} | null> {
  const { client, message } = incoming;
  const channel = message.channel;
  const isThreadChannel =
    channel.type === ChannelType.PublicThread ||
    channel.type === ChannelType.PrivateThread ||
    channel.type === ChannelType.AnnouncementThread;
  const isVoiceChannel = channel.type === ChannelType.GuildVoice || channel.type === ChannelType.GuildStageVoice;

  if (channel instanceof BaseGuildTextChannel || isThreadChannel || isVoiceChannel) {
    return {
      guild: message.guild,
      serverDiscId: message.guild?.id ?? userDiscId,
      isDMChannel: false,
      isManuallyTriggered: incoming.isManuallyTriggered,
    };
  }

  if (channel instanceof DMChannel) {
    // Key DMs on the human recipient rather than message author so bot-authored system triggers do not resolve the
    // DM to the bot itself.
    const serverDiscId = incoming.systemTriggerIdentity?.serverDiscId ?? channel.recipientId ?? userDiscId;
    log.info(`Processing DM from user ${userDiscId} in channel ${channel.id}`);
    return {
      guild: null,
      serverDiscId,
      isDMChannel: true,
      isManuallyTriggered: true,
    };
  }

  const hasExplicitErrorVisibility = typeof incoming.shouldSurfaceUserErrors === "boolean";
  let shouldShowError =
    incoming.shouldSurfaceUserErrors ??
    Boolean(incoming.manualTriggerInvoker || incoming.reminderRecipientID || incoming.reminderData?.self_reminder);
  if (!hasExplicitErrorVisibility && !shouldShowError && message.content) {
    shouldShowError = BASE_TRIGGER_WORDS.some((baseWord) => {
      if (isUnspacedScriptText(baseWord)) {
        return message.content.includes(baseWord);
      }
      return new RegExp(wrapWithWordBoundary(escapeRegExp(baseWord)), "iu").test(message.content);
    });
  }
  if (!hasExplicitErrorVisibility && !shouldShowError && client.user && message.mentions.users.has(client.user.id)) {
    shouldShowError = true;
  }
  if (shouldShowError && "send" in channel && message.author.id !== client.user?.id) {
    const user = await getCachedUserRow(userDiscId);
    const locale = resolveAdmissionNoticeLocale(incoming, user?.language_pref);
    const options = {
      color: ColorCode.ERROR,
      titleKey: "general.errors.channel_not_supported_title",
      descriptionKey: "general.errors.channel_not_supported_description",
    };
    const errorEmbed = createStandardEmbed(locale, options);

    try {
      await channel.send({ embeds: [errorEmbed] });
      logDiscordErrorNotice(locale, options, { channelDiscId: channel.id });
    } catch (sendError) {
      log.error("Failed to send unsupported channel type message", sendError);
    }
  }

  return null;
}

async function loadEarlyTomoriState(
  serverDiscId: string,
  channelId: string,
): Promise<{
  earlyTomoriState: TomoriState | null;
  earlyAllPersonas: TomoriState[];
}> {
  try {
    const earlyAllPersonas = await getCachedAllPersonas(serverDiscId);
    return {
      earlyAllPersonas,
      earlyTomoriState: earlyAllPersonas.find((persona) => !persona.is_alter) ?? null,
    };
  } catch (error) {
    await log.error(`Failed to load TomoriState early for server ${serverDiscId} in chat admission.`, error, {
      errorType: "EarlyStateLoadingError",
      metadata: { serverDiscId, channelId },
    });
    return {
      earlyAllPersonas: [],
      earlyTomoriState: null,
    };
  }
}

// Downstream callers must reuse this returned Message instead of channel cache, because cache eviction drops it and
// webhook trust lives per object.
export async function resolveReferencedMessage(message: Message): Promise<Message | null> {
  const referenceId = message.reference?.messageId;
  if (!referenceId || !("messages" in message.channel)) {
    return null;
  }

  let referencedMessage = message.channel.messages.cache.get(referenceId) ?? null;
  // A cached partial has a null author, so it is fetched to hydrate it before any author check.
  if (!referencedMessage || referencedMessage.partial) {
    referencedMessage = await message.channel.messages.fetch(referenceId).catch(() => null);
  }
  if (referencedMessage) await verifyMessageWebhook(referencedMessage);
  return referencedMessage;
}

export async function shouldBlockReplyToOtherBot(args: {
  incoming: ChatIncoming;
  earlyAllPersonas: TomoriState[];
  isBotAuthor: boolean;
  referencedMessage: Message | null;
}): Promise<string | null> {
  const { incoming, earlyAllPersonas, isBotAuthor, referencedMessage } = args;
  const { client, message } = incoming;

  if (incoming.isManuallyTriggered || isBotAuthor || !referencedMessage) {
    return null;
  }

  const referencedAuthor = referencedMessage.author;
  if (!referencedAuthor?.bot || referencedAuthor.id === client.user?.id || referencedMessage.webhookId) {
    return null;
  }

  const isBotDirectlyAddressed =
    (client.user && message.mentions.users.has(client.user.id)) ||
    BASE_TRIGGER_WORDS.some((word) => {
      if (/[\u3040-\u30FF\u4E00-\u9FFF]/.test(word)) {
        return message.content.includes(word);
      }
      return new RegExp(wrapWithWordBoundary(escapeRegExp(word)), "iu").test(message.content);
    }) ||
    earlyAllPersonas.some((persona) => {
      const triggers = persona.trigger_words ?? [];

      return triggers.some((trigger: string) => doesMessageMatchTrigger(message, trigger));
    });

  return isBotDirectlyAddressed ? null : "reply_to_other_bot";
}
