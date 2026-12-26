import type { GenerationModelSelection } from "@/types/provider/generationModels";
import { isIdentityImpersonation } from "@/utils/chat/impersonationIdentity";
import { resolveServerTextModel, resolveTextCredentialState } from "@/utils/provider/textModelSelection";
import { GenerationModelUnavailableError } from "@/utils/provider/generationModels";
import type { Guild, GuildMember, Message } from "discord.js";
import type { TomoriState, UserRow } from "@/types/db/schema";
import { PrivacyLevel } from "@/types/db/schema";
import { DatabaseUnavailableError } from "@/types/errors";
import { voiceHistoryPrivacy } from "@/utils/voice/voicePrivacyGuard";
import { isVoicePersona } from "@/utils/voice/voiceRoom";
import { getVoiceSession } from "@/utils/voice/voiceSession";
import { getCachedUserRow, getCachedBlacklistStatus, getCachedPrivacyLevel } from "@/utils/cache/userCache";
import { getCachedAllPersonas } from "@/utils/cache/tomoriStateCache";
import { userRepository, whitelistRepository } from "@/utils/db/repositories";
import { canPersonaSpeak, isCurrentSpeaker, isPersonaAllowedForTrigger } from "@/utils/persona/personaAccess";
import { resolvePreferredDiscordDisplayName } from "@/utils/discord/displayName";
import { sendStandardEmbed } from "@/utils/discord/embedHelper";
import { TOMORIBOT_ERROR_FOOTER_KEY } from "@/utils/discord/stream/errorUi";
import { ColorCode, log } from "@/utils/misc/logger";
import {
  CredentialUnavailableError,
  PersonalProviderRequiredError,
  resolveCapabilityCredentials,
  resolvePersonalCapabilityCredentials,
  type ResolvedCredentials,
  isUnavailablePersonalSubscription,
} from "@/utils/provider/credentialResolver";
import {
  resolveSupporterFunding,
  type SupporterFundingContext,
  type SupporterFundingResult,
} from "@/modules/supporter-billing/runtime";
import { SupporterRequestDeniedError } from "@/modules/supporter-billing/runtime/funding";
import {
  getSupporterFundingFromUsageContext,
  getSupporterUsageContext,
} from "@/modules/supporter-billing/runtime/types";
import { getSupporterRequestFailureCopy } from "@/modules/supporter-billing/discord/requestFailure";
import {
  canAdvanceAutochatCounter,
  checkTextQuotaForAdmission,
  enforceGlobalRateLimit,
  enforceServerTriggerCooldownForAdmission,
  evaluateChatAccess,
  resolveChannelScope,
  shouldApplyServerTextQuota,
  updateAutochatCounter,
  validateDirectChatTrigger,
} from "@/utils/chat/admissionGuards";
import { channelLocks, queueScenePersonaJobsAtFront, setActiveChannelTurnState } from "@/utils/chat/channelQueue";
import { hasDirectChatSignal, shouldSurfaceChatUserErrors } from "@/utils/chat/errorVisibility";
import { readNaturalNudgeGate, recordNaturalNudgeDirectChat } from "@/modules/natural-nudges/runtime/configCache";
import { NUDGE_MENTION_CASCADE_LIMIT } from "@/modules/natural-nudges/runtime/tuning";
import { getMatchLimit, queueAdditionalPersonaTurns } from "@/utils/chat/personaQueue";
import { shouldBotReply } from "@/utils/chat/replyDecision";
import { resolveWelcomeReplyPersona } from "@/utils/chat/welcomeReply";
import { buildSceneTextQuotaTriggerKey, buildSceneTurnDirective } from "@/utils/chat/sceneTurn";
import {
  determineMatchingPersonas,
  getAutochatAssignedPersonaId,
  isAutochatAlwaysReplyChannelActive,
  isAutochatCounterHit,
  isAutochatOverrideChannel,
  isAutochatQualifyingMessage,
  isMatrixRelayMessage,
  isMessageProxyMessage,
  isSelfTriggerMessage,
} from "@/utils/chat/triggerProcessor";
import {
  getSelfReplyChainState,
  resumeSelfReplyChain,
  type SelfReplyChainState,
  startSelfReplyChain,
} from "@/utils/chat/selfReplyState";
import type { TextQuotaTriggerState } from "@/utils/chat/textQuotaState";
import {
  claimCredentialRefusalNotice,
  hasTextQuotaBeenRefused,
  markTextQuotaRefused,
  releaseTextQuotaForTrigger,
} from "@/utils/chat/textQuotaState";
import type { ChatIncoming, ChatTurn, ChatTurnPlan, LockedChatTurn, TextCredentialSource } from "@/utils/chat/types";
import { userNamingRepository, userPersonaNamingPairKey } from "@/utils/db/repositories/UserNamingRepository";
import { resolveEffectiveUserNaming } from "@/utils/text/userNaming";
const DEFAULT_CASCADE_LIMIT = 3;
const MAX_CASCADE_LIMIT = 10;
type SendableChannel = Parameters<typeof sendStandardEmbed>[0];

export async function planChatTurns(lockedTurn: LockedChatTurn): Promise<ChatTurnPlan> {
  const admission = lockedTurn.admission;
  const incoming = admission.incoming;
  const { client, message } = incoming;
  const channel = message.channel;
  const guild = admission.guild ?? message.guild ?? null;
  const serverDiscId = admission.serverDiscId ?? guild?.id ?? message.author.id;
  const userDiscId = admission.userDiscId ?? incoming.manualTriggerInvoker?.userDiscId ?? message.author.id;
  const cooldownUserDiscId = admission.cooldownUserDiscId ?? userDiscId;
  const isDMChannel = admission.isDMChannel ?? !guild;
  const allPersonas = admission.allPersonas?.length ? admission.allPersonas : await getCachedAllPersonas(serverDiscId);
  const mainPersona = allPersonas.find((persona) => !persona.is_alter) ?? null;
  const fallbackPersona = mainPersona ?? allPersonas[0] ?? null;
  const baseTomoriState = admission.tomoriState ?? fallbackPersona;
  let tomoriState =
    baseTomoriState && incoming.autochatCounterSnapshot
      ? { ...baseTomoriState, ...incoming.autochatCounterSnapshot }
      : baseTomoriState;
  if (!tomoriState) {
    const shouldSurfaceNoStateError = shouldSurfaceChatUserErrors({
      incoming,
      client,
      message,
      isDMChannel,
      allPersonas,
      referencedMessage: admission.referencedMessage,
    });
    incoming.shouldSurfaceUserErrors = shouldSurfaceNoStateError;
    if (shouldSurfaceNoStateError) {
      const user = await getCachedUserRow(userDiscId);
      await validateDirectChatTrigger({
        client,
        message,
        referencedMessage: admission.referencedMessage,
        allPersonas,
        tomoriState: null,
        isDMChannel,
        isManuallyTriggered: incoming.isManuallyTriggered,
        userDiscId,
        serverDiscId,
        locale: user?.language_pref ?? admission.locale,
      });
    }
    log.info(`No persona state available for message ${message.id} in server ${serverDiscId}.`);
    return { lockedTurn, turns: [] };
  }

  if (incoming.naturalNudge && !(await readNaturalNudgeGate(serverDiscId))) {
    return { lockedTurn, turns: [] };
  }

  const userRow = await loadOrRegisterTriggerUser(message, userDiscId, admission.locale, incoming.manualTriggerInvoker);
  // A borrowed trigger's author is a bystander, so a guild turn speaks the server's language, not theirs.
  const locale = incoming.borrowsTriggerMessage && guild ? (guild.preferredLocale ?? "en-US") : userRow.language_pref;
  admission.locale = locale;
  admission.userRow = userRow;
  admission.tomoriState = tomoriState;
  admission.allPersonas = allPersonas;

  const isSelfMessage = isSelfTriggerMessage(message, allPersonas);
  const isMessageProxy = isMessageProxyMessage(message);
  if (
    (message.author.bot || message.webhookId) &&
    !isSelfMessage &&
    !incoming.isManuallyTriggered &&
    !isMatrixRelayMessage(message) &&
    !isMessageProxy
  ) {
    return { lockedTurn, turns: [] };
  }

  const directTrigger = await validateDirectChatTrigger({
    client,
    message,
    referencedMessage: admission.referencedMessage,
    allPersonas,
    tomoriState,
    isDMChannel,
    isManuallyTriggered: incoming.isManuallyTriggered,
    userDiscId,
    serverDiscId,
    locale,
  });
  if (!directTrigger.shouldContinue) {
    return { lockedTurn, turns: [] };
  }
  if (directTrigger.isUserImpersonation) {
    incoming.isUserImpersonation = true;
    incoming.impersonatedUserId = directTrigger.impersonatedUserId;
  }
  const shouldSurfaceUserErrors = shouldSurfaceChatUserErrors({
    incoming,
    client,
    message,
    isDMChannel,
    allPersonas,
    referencedMessage: admission.referencedMessage,
    isReplyToBotOrPersona: directTrigger.isReplyToBot || Boolean(directTrigger.replyPersona),
    isBotMentioned: directTrigger.isBotMentioned,
  });
  incoming.shouldSurfaceUserErrors = shouldSurfaceUserErrors;

  if (!isDMChannel && tomoriState.config.thought_log_channel_disc_id === channel.id) {
    log.info(`Skipping normal chat trigger in configured thought-log channel ${channel.id}.`);
    return { lockedTurn, turns: [] };
  }

  const channelIds = resolveChannelScope(message);
  const isAutochatOverride = isAutochatOverrideChannel(tomoriState.config, channelIds.effectiveChannelId);
  const accessState = await evaluateChatAccess({
    isDMChannel,
    isUserImpersonation: incoming.isUserImpersonation,
    isManuallyTriggered: incoming.isManuallyTriggered,
    isSelfMessage,
    isAutochatOverride,
    guildDiscId: serverDiscId,
    fallbackUserDiscId: userDiscId,
    message,
    memberRoleDiscIds: incoming.manualTriggerInvoker?.member
      ? incoming.manualTriggerInvoker.member.roles.cache.map((role) => role.id)
      : (message.member?.roles.cache.map((role) => role.id) ?? undefined),
    parentChannelId: channelIds.parentChannelId,
    effectiveChannelId: channelIds.effectiveChannelId,
    serverId: tomoriState.server_id,
    userId: userRow.user_id,
    allPersonas,
  });
  // System-initiated turns (reminders, borrowed triggers) bypass last-author whitelist rejection because
  // authorization happened when created or configured.
  const isSystemInitiatedTurn = isSystemInitiatedIncoming(incoming);
  if (accessState.rejectedByWhitelist && !isSystemInitiatedTurn) {
    return { lockedTurn, turns: [] };
  }

  if (
    !incoming.autochatCounterSnapshot &&
    !incoming.isManuallyTriggered &&
    !incoming.isPersonaJob &&
    !isSystemInitiatedTurn &&
    canAdvanceAutochatCounter({
      message,
      tomoriState,
      allPersonas,
      effectiveChannelId: channelIds.effectiveChannelId,
      isSelfMessage,
      personalAutoTriggerPersonaId: accessState.personalSpotlightStatus?.autoTriggerPersonaId ?? null,
      allowedPersonaIds: accessState.allowedPersonaIds,
    })
  ) {
    const snapshot = await updateAutochatCounter(message, tomoriState, serverDiscId);
    if (snapshot) {
      incoming.autochatCounterSnapshot = snapshot;
      tomoriState = { ...tomoriState, ...snapshot };
      admission.tomoriState = tomoriState;
    }
  }

  const chain = admission.selfReplyChain ?? getSelfReplyChainState(channel.id);
  if (
    !incoming.isManuallyTriggered &&
    !shouldBotReply(message, tomoriState, allPersonas, {
      personalAutoTriggerPersonaId: accessState.personalSpotlightStatus?.autoTriggerPersonaId ?? null,
      allowedPersonaIds: accessState.allowedPersonaIds,
      personalDtm: (userRow.personal_dtm as "off" | "follow" | "on") ?? "follow",
      referencedMessage: admission.referencedMessage,
      nudgeSceneCatcherPersonaId: incoming.nudgeSceneCatcherPersonaId,
    })
  ) {
    return { lockedTurn, turns: [] };
  }

  let personasToRespond = selectPersonasForTurn({
    lockedTurn,
    serverDiscId,
    allPersonas,
    tomoriState,
    fallbackPersona,
    directTrigger,
    isSelfMessage,
    chain,
    effectiveChannelId: channelIds.effectiveChannelId,
    allowedPersonaIds: accessState.allowedPersonaIds,
    personalAutoTriggerPersonaId: accessState.personalSpotlightStatus?.autoTriggerPersonaId ?? null,
    whitelistStatus: accessState.whitelistStatus,
    personalSpotlightStatus: accessState.personalSpotlightStatus,
    userRow,
  })
    .filter((persona) => incoming.isUserImpersonation || canPersonaSpeak(persona))
    .slice(0, getMatchLimit(tomoriState));
  if (incoming.personaAnsweredInVoiceId !== undefined) {
    personasToRespond = personasToRespond.filter((persona) => persona.persona_id !== incoming.personaAnsweredInVoiceId);
  }

  if (personasToRespond.length === 0) {
    log.info(`No personas matched trigger for message ${message.id} in server ${serverDiscId}`);
    return { lockedTurn, turns: [] };
  }

  if (
    !isDMChannel &&
    !isSystemInitiatedTurn &&
    !incoming.isManuallyTriggered &&
    !incoming.isPersonaJob &&
    !incoming.isUserImpersonation &&
    isRealUserMessage(message) &&
    hasDirectChatSignal({
      client,
      message,
      allPersonas,
      referencedMessage: admission.referencedMessage,
      isReplyToBotOrPersona: directTrigger.isReplyToBot || Boolean(directTrigger.replyPersona),
      isBotMentioned: directTrigger.isBotMentioned,
    })
  ) {
    incoming.isDirectChat = true;
    void recordNaturalNudgeDirectChat(tomoriState.server_id);
  }

  const personaPolicies = new Map<TomoriState, NonNullable<Awaited<ReturnType<typeof resolveTextCredentialPolicy>>>>();
  const personaQuotas = new Map<TomoriState, Awaited<ReturnType<typeof prepareTextQuota>>>();
  const refusalNoticeKey = incoming.textQuotaTriggerKey ?? lockedTurn.admission.message.id;
  for (const persona of personasToRespond) {
    const policy = await resolveTextCredentialPolicy({
      tomoriState: persona,
      isUserImpersonation: incoming.isUserImpersonation,
      borrowsTriggerMessage: incoming.borrowsTriggerMessage === true,
      borrowedTurnOwnerUserId: incoming.reminderData?.created_by_user_id,
      userRow,
      channel,
      locale,
      isDMChannel,
      shouldSurfaceUserErrors,
      llmOverrideCodename: incoming.llmOverrideCodename,
      llmOverrideProvider: incoming.llmOverrideProvider,
      replyAsPersona: incoming.replyAsPersona,
      refusalNoticeKey,
      modelSelection: incoming.sceneTurn?.modelSelection,
    });
    if (!policy) continue;
    const quota = await prepareTextQuota(
      lockedTurn,
      persona,
      policy.supporterFunding?.fundingScope === "server" ? "server" : policy.source,
      userRow,
      shouldSurfaceUserErrors,
    );
    if (!quota.allowed) continue;
    personaPolicies.set(persona, policy);
    personaQuotas.set(persona, quota);
  }
  personasToRespond = personasToRespond.filter((persona) => personaPolicies.has(persona));
  if (personasToRespond.length === 0) {
    await releaseTextQuotaForTrigger(refusalNoticeKey);
    return { lockedTurn, turns: [] };
  }
  const guardSource: TextCredentialSource = personasToRespond.some((persona) => {
    const policy = personaPolicies.get(persona);
    return policy?.source === "server" || policy?.supporterFunding?.fundingScope === "server";
  })
    ? "server"
    : "personal";
  if (
    !(await enforceTurnGuards(
      lockedTurn,
      tomoriState,
      userRow,
      personasToRespond,
      guardSource,
      shouldSurfaceUserErrors,
      chain,
    ))
  ) {
    await releaseTextQuotaForTrigger(refusalNoticeKey);
    return { lockedTurn, turns: [] };
  }
  if (!incoming.isUserImpersonation) {
    const current = await getCachedAllPersonas(serverDiscId);
    personasToRespond = personasToRespond.filter((planned) => isCurrentSpeaker(planned, current));
  }
  const textQuota = personaQuotas.get(personasToRespond[0]);
  if (!textQuota) {
    await releaseTextQuotaForTrigger(refusalNoticeKey);
    return { lockedTurn, turns: [] };
  }
  const chainOwner = incoming.borrowsTriggerMessage ? null : userDiscId;
  admission.selfReplyChain =
    incoming.isPersonaJob && !incoming.restartsPersonaChain
      ? resumeSelfReplyChain(channel.id, chain, chainOwner)
      : startSelfReplyChain(channel.id, chainOwner);

  const triggeredPersonaIds =
    incoming.triggeredPersonaIds ??
    personasToRespond.map((persona) => persona.persona_id).filter((personaId): personaId is number => !!personaId);

  const lockEntry = channelLocks.get(lockedTurn.channelId);
  if (lockEntry) {
    setActiveChannelTurnState(lockEntry, {
      activePersonaId: personasToRespond[0]?.persona_id ?? undefined,
      triggeredPersonaIds,
      followUpEligible: personasToRespond[0]?.persona_id !== undefined,
      isUserImpersonation: incoming.isUserImpersonation,
      impersonatedUserId: incoming.impersonatedUserId,
      replyAsPersona: incoming.replyAsPersona,
    });
  }

  if (
    incoming.sceneTurn &&
    incoming.sceneTurn.turnIndex === 0 &&
    !incoming.skipLock &&
    incoming.retryCount === 0 &&
    lockEntry
  ) {
    const { turnContextItems, ...rootSceneTurn } = incoming.sceneTurn;
    const remainingSceneJobs = rootSceneTurn.sequence.slice(1).map((speaker, offset) => {
      const sceneTurn = {
        ...rootSceneTurn,
        selfReplyChain: admission.selfReplyChain,
        turnIndex: offset + 1,
      };

      return {
        personaName: speaker.personaName,
        selectedPersonaId: speaker.personaId,
        sceneTurn,
        manualSystemPrompt: buildSceneTurnDirective(sceneTurn),
        textQuotaTriggerKey: buildSceneTextQuotaTriggerKey(sceneTurn),
        injectedContextItems: turnContextItems ? turnContextItems[offset + 1] : incoming.injectedContextItems,
      };
    });

    if (remainingSceneJobs.length > 0) {
      queueScenePersonaJobsAtFront({
        lockEntry,
        message,
        sceneJobs: remainingSceneJobs,
        triggeredPersonaIds,
        forceReason: incoming.forceReason,
        reasoningQuery: incoming.reasoningQuery,
        llmOverrideCodename: incoming.llmOverrideCodename,
        llmOverrideProvider: incoming.llmOverrideProvider,
        textQuotaSource: incoming.textQuotaSource,
        textQuotaUserDiscId: incoming.textQuotaUserDiscId ?? cooldownUserDiscId,
        shouldSurfaceUserErrors,
        forcedMentions: incoming.forcedMentions,
        manualTriggerInvoker: incoming.manualTriggerInvoker,
        manualStreamingContextOverrides: incoming.manualStreamingContextOverrides,
        naturalNudge: incoming.naturalNudge,
        borrowsTriggerMessage: incoming.borrowsTriggerMessage,
      });
    }
  }

  if (
    !incoming.isManuallyTriggered &&
    !incoming.reminderRecipientID &&
    !incoming.reminderData?.self_reminder &&
    personasToRespond.length > 1 &&
    lockEntry
  ) {
    personasToRespond = queueAdditionalPersonaTurns({
      lockEntry,
      message,
      personasToRespond,
      triggeredPersonaIds,
      forceReason: incoming.forceReason,
      reasoningQuery: incoming.reasoningQuery,
      llmOverrideCodename: incoming.llmOverrideCodename,
      llmOverrideProvider: incoming.llmOverrideProvider,
      textQuotaSource: incoming.textQuotaSource,
      textQuotaTriggerKey: textQuota.triggerKey,
      textQuotaUserDiscId: incoming.textQuotaUserDiscId ?? cooldownUserDiscId,
      shouldSurfaceUserErrors,
      injectedContextItems: incoming.injectedContextItems,
      forcedMentions: incoming.forcedMentions,
    });
  }

  const invoker = incoming.manualTriggerInvoker?.member;
  const spokenTurn = incoming.manualStreamingContextOverrides?.spokenTurn;
  const triggererPrivacyLevel = spokenTurn
    ? await voiceHistoryPrivacy(serverDiscId, userDiscId)
    : await getCachedPrivacyLevel(userDiscId);
  const requestSnapshot = {
    tomoriState,
    triggererUserRow: userRow,
    isTriggererBlacklisted: await getCachedBlacklistStatus(serverDiscId, userDiscId),
    isTriggererOptedOut: triggererPrivacyLevel === PrivacyLevel.FULL,
    triggererPrivacyLevel,
    preloadedMember:
      invoker?.id === userDiscId && invoker.guild === guild
        ? invoker
        : !isDMChannel && guild
          ? await guild.members.fetch(userDiscId).catch(() => null)
          : null,
  };
  const naming = await resolveNamingSubject({
    incoming,
    message,
    guild,
    serverDiscId,
    userRow,
    preloadedMember: requestSnapshot.preloadedMember,
    isTriggererBlacklisted: requestSnapshot.isTriggererBlacklisted,
  });
  if (!naming) {
    log.warn(`Dropping Ping User turn for message ${message.id}: its target's user row could not be read.`);
    await releaseTextQuotaForTrigger(refusalNoticeKey);
    return { lockedTurn, turns: [] };
  }
  const { displayName, row: namingRow } = naming;
  let triggererName =
    naming.blacklisted || tomoriState.config.personal_memories_enabled === false || !namingRow.user_nickname
      ? displayName
      : namingRow.user_nickname;
  const canUsePersonalizedNaming = !naming.blacklisted && tomoriState.config.personal_memories_enabled !== false;
  const namingPreferences =
    canUsePersonalizedNaming && namingRow.user_id
      ? await userNamingRepository.loadPreferences(
          personasToRespond.map((persona) => ({
            userId: namingRow.user_id as number,
            personaLineageId: persona.persona_lineage_id,
          })),
          spokenTurn ? "voice" : undefined,
        )
      : new Map();

  // After turn 0, resolve {{user}} (`triggererName`) to the previous scene speaker so each persona responds to
  // the prior persona rather than the invoker.
  if (incoming.sceneTurn && incoming.sceneTurn.turnIndex > 0) {
    const previousSpeakerName = incoming.sceneTurn.sequence[incoming.sceneTurn.turnIndex - 1]?.personaName.trim();
    if (previousSpeakerName) {
      triggererName = previousSpeakerName;
    }
  }

  const turns: ChatTurn[] = personasToRespond.map((persona, personaIndex) => {
    const credentialPolicy = personaPolicies.get(persona);
    const quota = personaQuotas.get(persona);
    if (!credentialPolicy || !quota) throw new Error("Persona admission state missing");
    const isPersonaSceneTarget = Boolean(incoming.sceneTurn && incoming.sceneTurn.turnIndex > 0);
    const preference = namingRow.user_id
      ? namingPreferences.get(userPersonaNamingPairKey(namingRow.user_id, persona.persona_lineage_id))
      : undefined;
    const effectiveNaming = resolveEffectiveUserNaming({
      global: {
        userNickname: canUsePersonalizedNaming ? namingRow.user_nickname : null,
        prefixOverride: canUsePersonalizedNaming ? (namingRow.prefix_override ?? null) : null,
        suffixOverride: canUsePersonalizedNaming ? (namingRow.suffix_override ?? null) : null,
        addressingStyle: canUsePersonalizedNaming ? (namingRow.addressing_style ?? null) : null,
      },
      liveDisplayName: displayName,
      persona: canUsePersonalizedNaming ? persona.naming_config : undefined,
      preference: canUsePersonalizedNaming ? preference : null,
    });
    const perPersonaTriggererName = isPersonaSceneTarget ? triggererName : effectiveNaming.nickname;
    const triggererFormattedName = isPersonaSceneTarget ? triggererName : effectiveNaming.formattedName;

    return {
      lockedTurn,
      persona: credentialPolicy.modelState ?? persona,
      personaIndex,
      totalPersonas: personasToRespond.length,
      allPersonas,
      tomoriState: credentialPolicy.modelState ?? persona,
      mainPersona,
      userRow,
      requestSnapshot,
      serverDiscId,
      guild,
      isDMChannel,
      isSelfMessage,
      userDiscId,
      cooldownUserDiscId,
      triggererName: perPersonaTriggererName,
      triggererFormattedName,
      triggererAddressTerm: effectiveNaming.addressTerm,
      channelName: isDMChannel
        ? "Direct Message"
        : "name" in channel
          ? (channel.name ?? "Unknown Channel")
          : "Unknown Channel",
      channelDescription: isDMChannel ? null : "topic" in channel ? channel.topic : null,
      serverName: isDMChannel ? "Direct Message" : (guild?.name ?? "Unknown Server"),
      serverDescription: isDMChannel ? null : (guild?.description ?? null),
      textCredentialSource: credentialPolicy.source,
      personalRoutingUserId: credentialPolicy.personalRoutingUserId,
      personalTextProvider: credentialPolicy.personalTextProvider,
      supporterFunding: credentialPolicy.supporterFunding,
      shouldApplyTextQuota: quota.shouldApply,
      textQuotaTriggerKey: quota.triggerKey,
      textQuotaState: quota.state,
      shouldSurfaceUserErrors,
      forcedMentions: incoming.forcedMentions,
      isUserImpersonation: incoming.isUserImpersonation,
      impersonatedUserId: incoming.impersonatedUserId,
      triggeredPersonaIds,
    };
  });

  log.info(
    `${turns.length} persona(s) will respond to message ${message.id}: ${turns
      .map((turn) => turn.persona.persona_nickname)
      .join(", ")}`,
  );
  return { lockedTurn, turns };
}

// Ping User moves only {user} and triggerer naming to its target, so credentials, quotas, and stats stay with the
// trigger message's author.
async function resolveNamingSubject(params: {
  incoming: ChatIncoming;
  message: Message;
  guild: Guild | null;
  serverDiscId: string;
  userRow: UserRow;
  preloadedMember: GuildMember | null;
  isTriggererBlacklisted: boolean;
}): Promise<{ row: UserRow; displayName: string; blacklisted: boolean } | null> {
  const { incoming, message } = params;
  const targetId = incoming.naturalNudge?.targetUserDiscId;
  if (!targetId) {
    return {
      row: params.userRow,
      blacklisted: params.isTriggererBlacklisted,
      displayName: resolvePreferredDiscordDisplayName({
        memberDisplayName:
          incoming.manualTriggerInvoker?.member?.displayName ??
          params.preloadedMember?.displayName ??
          message.member?.displayName,
        user: incoming.manualTriggerInvoker ? { username: incoming.manualTriggerInvoker.username } : message.author,
        fallback: incoming.manualTriggerInvoker?.username ?? message.author.username,
      }),
    };
  }
  const [row, member, blacklisted] = await Promise.all([
    getCachedUserRow(targetId),
    params.guild ? params.guild.members.fetch(targetId).catch(() => null) : Promise.resolve(null),
    getCachedBlacklistStatus(params.serverDiscId, targetId),
  ]);
  if (!row) return null;
  return {
    row,
    blacklisted,
    displayName: resolvePreferredDiscordDisplayName({ memberDisplayName: member?.displayName, user: member?.user }),
  };
}

async function loadOrRegisterTriggerUser(
  message: Message,
  userDiscId: string,
  locale: string,
  manualTriggerInvoker: LockedChatTurn["admission"]["incoming"]["manualTriggerInvoker"],
): Promise<UserRow> {
  const existing = await getCachedUserRow(userDiscId);
  if (existing) return existing;

  // A persona webhook message is credited to the bot, so the persona's webhook name must not name the bot's row.
  const author = userDiscId === message.client.user?.id ? message.client.user : message.author;
  const displayName = resolvePreferredDiscordDisplayName({
    memberDisplayName: manualTriggerInvoker?.member?.displayName ?? message.member?.displayName,
    user: manualTriggerInvoker ? { username: manualTriggerInvoker.username } : author,
    fallback: manualTriggerInvoker?.username ?? author.username,
  });
  const registered = await userRepository.register(userDiscId, displayName, locale);
  if (!registered) {
    throw new Error(`Failed to register trigger user ${userDiscId}.`);
  }
  return registered;
}

// Borrowed-trigger turns count as system-initiated because admin configuration (random trigger or Natural Nudges
// allow-list) authorizes them like reminders.
function isSystemInitiatedIncoming(incoming: ChatIncoming): boolean {
  return Boolean(
    incoming.reminderRecipientID || incoming.reminderData?.self_reminder || incoming.borrowsTriggerMessage,
  );
}

function isRealUserMessage(message: Message): boolean {
  return (!message.author.bot && !message.webhookId) || isMatrixRelayMessage(message) || isMessageProxyMessage(message);
}

export interface TextCredentialPolicyDependencies {
  resolvePersonalCapabilityCredentials: typeof resolvePersonalCapabilityCredentials;
  resolveCapabilityCredentials: typeof resolveCapabilityCredentials;
  resolveServerTextModel: typeof resolveServerTextModel;
  resolveSupporterFunding: (
    params: Parameters<typeof resolveSupporterFunding>[0],
  ) => Promise<{ ok: true; context: SupporterFundingContext } | Exclude<SupporterFundingResult, { ok: true }>>;
  sendStandardEmbed: typeof sendStandardEmbed;
}

export async function resolveTextCredentialPolicy(params: {
  tomoriState: TomoriState;
  isUserImpersonation: boolean;
  borrowsTriggerMessage: boolean;
  borrowedTurnOwnerUserId?: number | null;
  userRow: UserRow;
  channel: Message["channel"];
  locale: string;
  isDMChannel: boolean;
  shouldSurfaceUserErrors: boolean;
  llmOverrideCodename?: string;
  llmOverrideProvider?: string;
  replyAsPersona?: boolean;
  refusalNoticeKey?: string;
  dependencies?: Partial<TextCredentialPolicyDependencies>;
  modelSelection?: GenerationModelSelection;
}): Promise<{
  source: TextCredentialSource;
  personalRoutingUserId: number | null;
  personalTextProvider: string | null;
  supporterFunding: SupporterFundingContext | null;
  modelState?: TomoriState;
} | null> {
  const dependencies: TextCredentialPolicyDependencies = {
    resolvePersonalCapabilityCredentials,
    resolveCapabilityCredentials,
    resolveServerTextModel,
    resolveSupporterFunding,
    sendStandardEmbed,
    ...params.dependencies,
  };
  // A borrowed trigger's author is whoever spoke last, so a personal key there would bill a bystander.
  const personalRoutingUserId = params.borrowsTriggerMessage
    ? (params.borrowedTurnOwnerUserId ?? null)
    : (params.userRow.user_id ?? null);
  const sendFailureNotice = async (options: Parameters<typeof sendStandardEmbed>[2]): Promise<void> => {
    if (params.refusalNoticeKey && !claimCredentialRefusalNotice(params.refusalNoticeKey)) return;
    await dependencies.sendStandardEmbed(params.channel as SendableChannel, params.locale, options);
  };

  try {
    if (params.replyAsPersona && personalRoutingUserId === null && params.tomoriState.config.user_byok_mode) {
      throw new PersonalProviderRequiredError("text");
    }
    if (params.modelSelection) {
      const textCreds = await dependencies.resolveCapabilityCredentials(params.tomoriState.server_id, "text", {
        userId: personalRoutingUserId,
        modelSelection: params.modelSelection,
      });
      const base = await resolveTextCredentialState(params.tomoriState, textCreds);
      const modelState: TomoriState = {
        ...base,
        fallback_llms: undefined,
        fallback_chain: undefined,
        rotation_keys: undefined,
        config: {
          ...base.config,
          llm_id: params.modelSelection.modelId,
          model_randomizer_enabled: false,
          fallback_llm_ids: [],
        },
      };
      return { ...buildCredentialPolicyFromCredentials(textCreds, personalRoutingUserId), modelState };
    }
    let personalCredentials: ResolvedCredentials | null;
    try {
      personalCredentials =
        personalRoutingUserId !== null
          ? await dependencies.resolvePersonalCapabilityCredentials(personalRoutingUserId, "text")
          : null;
    } catch (error) {
      if (!isUnavailablePersonalSubscription(error)) throw error;
      return { source: "personal", personalRoutingUserId, personalTextProvider: "supporter", supporterFunding: null };
    }
    if (personalCredentials) {
      if (
        params.replyAsPersona ||
        !getSupporterFundingFromUsageContext(personalCredentials.usageContext) ||
        !params.llmOverrideCodename
      ) {
        return buildCredentialPolicyFromCredentials(personalCredentials, personalRoutingUserId);
      }
      const funding = await dependencies.resolveSupporterFunding({
        scope: { kind: "personal", userId: personalRoutingUserId as number },
        capability: "text",
        requestedModelCodename: params.llmOverrideCodename,
      });
      if (!funding.ok) throw new SupporterRequestDeniedError(funding.reason, undefined, "text", "personal");
      return buildCredentialPolicyFromCredentials(
        { ...personalCredentials, usageContext: getSupporterUsageContext(funding.context) },
        personalRoutingUserId,
      );
    }
    const effectiveModel = await dependencies.resolveServerTextModel(
      params.tomoriState,
      params.channel,
      isIdentityImpersonation(params),
      params.llmOverrideCodename,
      params.llmOverrideProvider,
      params.replyAsPersona,
    );
    const textCreds = await dependencies.resolveCapabilityCredentials(params.tomoriState.server_id, "text", {
      userId: personalRoutingUserId,
      textModel: effectiveModel,
    });
    return buildCredentialPolicyFromCredentials(textCreds, personalRoutingUserId);
  } catch (error) {
    if (error instanceof GenerationModelUnavailableError) {
      if (params.shouldSurfaceUserErrors)
        await sendFailureNotice({
          color: ColorCode.WARN,
          titleKey: "commands.generate.model_unavailable_title",
          descriptionKey: "commands.generate.model_unavailable_description",
        });
      return null;
    }
    if (error instanceof SupporterRequestDeniedError) {
      if (
        !params.modelSelection &&
        error.fundingScope === "server" &&
        error.reason !== "billing_unavailable" &&
        !params.tomoriState.config.user_byok_mode &&
        (params.tomoriState.fallback_chain?.length || params.tomoriState.fallback_llms?.length)
      ) {
        return { source: "server", personalRoutingUserId, personalTextProvider: null, supporterFunding: null };
      }
      if (params.shouldSurfaceUserErrors)
        await sendFailureNotice({
          color: ColorCode.ERROR,
          ...getSupporterRequestFailureCopy(error, params.locale),
        });
      return null;
    }
    // Checked ahead of CredentialUnavailableError because an unreadable database used to arrive
    // here as `no_saved_config` and render "API Key Missing", telling an admin to run
    // /config setup during a transient blip. That embed logged 41 times in one cascade.
    if (error instanceof DatabaseUnavailableError) {
      if (params.shouldSurfaceUserErrors) {
        await sendFailureNotice({
          color: ColorCode.ERROR,
          titleKey: "general.errors.database_unavailable_title",
          descriptionKey: "general.errors.database_unavailable_description",
          footerKey: TOMORIBOT_ERROR_FOOTER_KEY,
        });
      } else {
        log.warn("Suppressing database-unavailable embed for non-deliberate chat turn.", error);
      }
      return null;
    }
    if (error instanceof PersonalProviderRequiredError) {
      if (params.shouldSurfaceUserErrors) {
        log.warn(`Personal provider required for deliberate chat turn in channel ${params.channel.id}`, error, {
          serverId: params.tomoriState.server_id,
          personaId: params.tomoriState.persona_id,
          metadata: {
            channelId: params.channel.id,
          },
        });
        await sendFailureNotice({
          color: ColorCode.ERROR,
          titleKey: "general.errors.personal_provider_required_title",
          descriptionKey: "general.errors.personal_provider_required_description",
        });
      } else {
        log.warn("Suppressing personal-provider-required embed for non-deliberate chat turn.", error);
      }
      return null;
    }
    if (error instanceof CredentialUnavailableError) {
      if (
        error.reason === "missing_model_id" &&
        personalRoutingUserId === null &&
        params.tomoriState.config.user_byok_mode
      ) {
        log.info(`Skipping server-initiated turn in BYOK-only mode for server ${params.tomoriState.server_id}.`);
        return null;
      }
      const isPersonalError = error.source === "personal";
      const isMissingConfig = error.reason === "no_saved_config" || error.reason === "missing_model_id";
      if (params.shouldSurfaceUserErrors) {
        log.warn(
          `Credential unavailable for deliberate chat turn in channel ${params.channel.id}: source=${error.source}, reason=${error.reason}`,
          error,
          {
            serverId: params.tomoriState.server_id,
            personaId: params.tomoriState.persona_id,
            metadata: {
              channelId: params.channel.id,
              source: error.source,
              reason: error.reason,
            },
          },
        );
        await sendFailureNotice({
          color: ColorCode.ERROR,
          titleKey: isPersonalError
            ? "general.errors.personal_provider_credentials_error_title"
            : isMissingConfig
              ? "general.errors.api_key_missing_title"
              : "general.errors.api_key_error_title",
          descriptionKey: isPersonalError
            ? "general.errors.personal_provider_credentials_error_description"
            : isMissingConfig
              ? "general.errors.api_key_missing_description"
              : "general.errors.api_key_error_description",
          ...(params.isDMChannel && !isPersonalError ? { footerKey: "general.errors.tomori_not_setup_dm_footer" } : {}),
        });
      } else {
        log.warn("Suppressing credential error embed for non-deliberate chat turn.", error);
      }
      return null;
    }
    throw error;
  }
}

function buildCredentialPolicyFromCredentials(
  textCreds: ResolvedCredentials,
  personalRoutingUserId: number | null,
): {
  source: TextCredentialSource;
  personalRoutingUserId: number | null;
  personalTextProvider: string | null;
  supporterFunding: SupporterFundingContext | null;
} {
  const funding = getSupporterFundingFromUsageContext(textCreds.usageContext);
  return {
    source: funding ? "supporter" : textCreds.source,
    personalRoutingUserId,
    personalTextProvider: textCreds.source === "personal" ? textCreds.provider : null,
    supporterFunding: funding,
  };
}

function selectPersonasForTurn(args: {
  lockedTurn: LockedChatTurn;
  serverDiscId: string;
  allPersonas: TomoriState[];
  tomoriState: TomoriState;
  fallbackPersona: TomoriState | null;
  directTrigger: Awaited<ReturnType<typeof validateDirectChatTrigger>>;
  isSelfMessage: boolean;
  chain: SelfReplyChainState;
  effectiveChannelId: string;
  allowedPersonaIds: Set<number> | null;
  personalAutoTriggerPersonaId: number | null;
  whitelistStatus: Awaited<ReturnType<typeof evaluateChatAccess>>["whitelistStatus"];
  personalSpotlightStatus: Awaited<ReturnType<typeof evaluateChatAccess>>["personalSpotlightStatus"];
  userRow: UserRow;
}): TomoriState[] {
  const incoming = args.lockedTurn.admission.incoming;
  const selectedPersona = incoming.selectedPersonaId
    ? (args.allPersonas.find((persona) => persona.persona_id === incoming.selectedPersonaId) ?? args.fallbackPersona)
    : args.fallbackPersona;
  if (incoming.manualStreamingContextOverrides?.spokenTurn) {
    const session = getVoiceSession(args.serverDiscId);
    if (
      !session ||
      session.personaId !== incoming.selectedPersonaId ||
      !selectedPersona ||
      !isVoicePersona(session, selectedPersona)
    ) {
      return [];
    }
  }
  const isAllowedByAccessState = (persona: TomoriState | null | undefined): persona is TomoriState =>
    Boolean(
      persona &&
        (!args.allowedPersonaIds ||
          (typeof persona.persona_id === "number" && args.allowedPersonaIds.has(persona.persona_id))),
    );

  // System-initiated turns bypass personal spotlight and user blocks while still enforcing the channel
  // whitelist so channel restrictions hold.
  if (isSystemInitiatedIncoming(incoming)) {
    return selectedPersona &&
      whitelistRepository.isPersonaAllowedByWhitelistStatus(args.whitelistStatus, selectedPersona.persona_id)
      ? [selectedPersona]
      : [];
  }
  if (incoming.isManuallyTriggered) {
    return selectedPersona &&
      isPersonaAllowedForTrigger(args.whitelistStatus, args.personalSpotlightStatus, selectedPersona.persona_id) &&
      isAllowedByAccessState(selectedPersona)
      ? [selectedPersona]
      : [];
  }
  const config = args.tomoriState.config;
  const message = args.lockedTurn.admission.message;
  const isAutochatEligible = isAutochatQualifyingMessage(message, args.isSelfMessage);
  const personalAutoTriggerPersonaId = isPersonaAllowedForTrigger(
    args.whitelistStatus,
    args.personalSpotlightStatus,
    args.personalAutoTriggerPersonaId,
  )
    ? (args.personalAutoTriggerPersonaId ?? null)
    : null;
  const isPersonalAutoTriggerActive = personalAutoTriggerPersonaId !== null && isAutochatEligible;
  const personalDtmMode = args.userRow.personal_dtm ?? "follow";
  const isDtmActive =
    (personalDtmMode === "on" || (personalDtmMode === "follow" && config.deliberate_trigger_mode)) &&
    !!message.guild &&
    !isMatrixRelayMessage(message);
  const welcomeReplyPersona = resolveWelcomeReplyPersona(
    message,
    args.tomoriState,
    args.allPersonas,
    args.allowedPersonaIds,
    args.isSelfMessage,
  );
  const isAutoMsgHit =
    !isPersonalAutoTriggerActive &&
    !welcomeReplyPersona &&
    isAutochatEligible &&
    isAutochatCounterHit(args.tomoriState, args.effectiveChannelId);
  const serverAutoTriggerPersonaId = getAutochatAssignedPersonaId(config, args.effectiveChannelId);
  const isScopedAlwaysReplyActive =
    isAutochatAlwaysReplyChannelActive(config, args.effectiveChannelId) && isAutochatEligible;
  const isAlwaysReplyActive =
    (!!config.always_reply_enabled && isAutochatEligible) ||
    isScopedAlwaysReplyActive ||
    isPersonalAutoTriggerActive ||
    welcomeReplyPersona !== undefined;

  let personasToRespond = determineMatchingPersonas(
    message,
    args.allPersonas,
    args.lockedTurn.admission.client,
    args.lockedTurn.admission.referencedMessage,
    args.directTrigger.isReplyToBot,
    args.directTrigger.replyPersona,
    args.directTrigger.isBotMentioned,
    isAutoMsgHit,
    isAlwaysReplyActive,
    personalAutoTriggerPersonaId ?? serverAutoTriggerPersonaId,
    welcomeReplyPersona?.persona_id ??
      (isPersonalAutoTriggerActive
        ? personalAutoTriggerPersonaId
        : isScopedAlwaysReplyActive
          ? serverAutoTriggerPersonaId
          : null),
    isDtmActive,
    args.allowedPersonaIds,
  );

  if (args.isSelfMessage) {
    const lastRespondedId = args.chain.lastRespondedPersonaId;
    if (lastRespondedId !== null) {
      personasToRespond = personasToRespond.filter((persona) => persona.persona_id !== lastRespondedId);
    }
  }

  // The catch only stands in for a missing trigger, because a member who named a persona must get that persona.
  if (personasToRespond.length === 0 && incoming.nudgeSceneCatcherPersonaId !== undefined) {
    const catcher = args.allPersonas.find((persona) => persona.persona_id === incoming.nudgeSceneCatcherPersonaId);
    if (
      catcher &&
      isPersonaAllowedForTrigger(args.whitelistStatus, args.personalSpotlightStatus, catcher.persona_id) &&
      isAllowedByAccessState(catcher)
    ) {
      return [catcher];
    }
  }

  return personasToRespond;
}

async function enforceTurnGuards(
  lockedTurn: LockedChatTurn,
  tomoriState: TomoriState,
  userRow: UserRow,
  personasToRespond: TomoriState[],
  textCredentialSource: TextCredentialSource,
  shouldSurfaceUserErrors: boolean,
  chain: SelfReplyChainState,
): Promise<boolean> {
  const admission = lockedTurn.admission;
  const incoming = admission.incoming;
  const message = admission.message;
  const channel = admission.channel;
  const serverDiscId = admission.serverDiscId ?? message.guild?.id ?? message.author.id;
  const userDiscId = admission.userDiscId ?? userRow.user_disc_id;
  const isSelfMessage = isSelfTriggerMessage(message, admission.allPersonas ?? personasToRespond);

  if (!incoming.skipLock && !incoming.isPersonaJob) {
    const rateLimitAllowed = await enforceGlobalRateLimit({
      userDiscId,
      serverDiscId,
      channel: channel as SendableChannel,
      guild: admission.guild ?? message.guild ?? null,
      client: admission.client,
      messageId: message.id,
      userActiveCountAdjustment: -1,
      serverActiveCountAdjustment: -1,
      notifyUser: shouldSurfaceUserErrors,
    });
    if (!rateLimitAllowed) return false;
  }

  if (
    !incoming.isPersonaJob &&
    !isSelfMessage &&
    textCredentialSource !== "personal" &&
    !incoming.manualStreamingContextOverrides?.spokenTurn?.unprompted &&
    !incoming.manualStreamingContextOverrides?.spokenTurn?.continuing
  ) {
    const spokenSource = incoming.manualStreamingContextOverrides?.spokenTurn?.textSource;
    const cooldownAllowed = await enforceServerTriggerCooldownForAdmission({
      onCooldown: incoming.manualStreamingContextOverrides?.spokenTurn?.onCooldown,
      serverDiscId,
      cooldownUserDiscId: admission.cooldownUserDiscId ?? userDiscId,
      message,
      tomoriState,
      locale: admission.locale,
      notifyUser: shouldSurfaceUserErrors,
      waitForCommit: spokenSource
        ? async () => !spokenSource.hasOtherTextReplies && (await spokenSource.outcome.promise) === "handled"
        : incoming.manualStreamingContextOverrides?.spokenTurn?.waitForCommit,
    });
    if (!cooldownAllowed) return false;
  }

  const cascadeLimit = Math.min(
    Math.max(tomoriState.config.cascade_limit ?? DEFAULT_CASCADE_LIMIT, 0),
    MAX_CASCADE_LIMIT,
    incoming.naturalNudge && !incoming.sceneTurn ? NUDGE_MENTION_CASCADE_LIMIT : MAX_CASCADE_LIMIT,
  );
  if (
    (isSelfMessage || (incoming.isPersonaJob && !incoming.sceneTurn)) &&
    !incoming.restartsPersonaChain &&
    !incoming.reminderRecipientID &&
    !incoming.reminderData?.self_reminder
  ) {
    if (chain.triggerCount >= cascadeLimit + 1) {
      log.info(`Cascade trigger limit reached for message ${message.id} in channel ${channel.id}.`);
      return false;
    }
  }

  return true;
}

async function prepareTextQuota(
  lockedTurn: LockedChatTurn,
  tomoriState: TomoriState,
  textCredentialSource: TextCredentialSource,
  userRow: UserRow,
  shouldSurfaceUserErrors: boolean,
): Promise<{ allowed: boolean; shouldApply: boolean; triggerKey: string; state: TextQuotaTriggerState | null }> {
  const incoming = lockedTurn.admission.incoming;
  const triggerKey = incoming.textQuotaTriggerKey ?? lockedTurn.admission.message.id;
  const shouldTreatAsQuotaSharedPersonaJob = incoming.isPersonaJob && !incoming.sceneTurn;
  // Personal routes skip server quota here because any server fallback admits itself in generationTurn.
  const shouldApply =
    textCredentialSource === "server" && shouldApplyServerTextQuota(incoming, lockedTurn.admission.isDMChannel);

  const quota = await checkTextQuotaForAdmission({
    shouldApplyTextQuota: shouldApply,
    isPersonaJob: shouldTreatAsQuotaSharedPersonaJob,
    triggerKey,
    serverId: tomoriState.server_id,
    userDiscId: incoming.textQuotaUserDiscId ?? lockedTurn.admission.cooldownUserDiscId ?? userRow.user_disc_id,
    channel: lockedTurn.admission.channel as SendableChannel,
    locale: lockedTurn.admission.locale,
    notifyUser: shouldSurfaceUserErrors && !hasTextQuotaBeenRefused(triggerKey),
  });
  if (!quota.allowed) markTextQuotaRefused(triggerKey, quota.reason);

  return {
    allowed: quota.allowed,
    shouldApply,
    triggerKey,
    state: quota.allowed ? quota.state : null,
  };
}
