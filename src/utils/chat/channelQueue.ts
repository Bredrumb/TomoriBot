import { Routes, type Client, type Message } from "discord.js";
import { isDraining } from "@/utils/misc/shutdownState";
import { getShardTopology } from "@/utils/discord/shardOwnership";
import { getOwnerWorkSignal, hasShardLeaseOwnership } from "@/utils/cluster/shardLeases";
import type { ForcedMention } from "@/types/discord/mentions";
import type { TomoriState } from "@/types/db/schema";
import type { StructuredContextItem } from "@/types/misc/context";
import type { StreamingContext } from "@/types/tool/interfaces";
import { getCachedAllPersonas } from "@/utils/cache/tomoriStateCache";
import { StreamOrchestrator } from "@/utils/discord/streamOrchestrator";
import { log } from "@/utils/misc/logger";
import { isSelfTriggerMessage } from "@/utils/chat/triggerProcessor";
import type {
  ChatGenerationResultHandler,
  ChatReminderData,
  LockedChatTurn,
  ManualTriggerInvoker,
  NaturalNudgeTurn,
  QueuedMessageDiscardHandler,
  QueuedMessageDiscardReason,
  RunnableChatAdmission,
  SceneTurnMetadata,
  SystemTriggerIdentity,
  TextQuotaSource,
  TomoriChatInput,
} from "@/utils/chat/types";
import { parseIntegerEnvFlag } from "@/utils/misc/envFlags";
import { getMessageProxyMessageRecord } from "@/utils/messageProxy/proxyExpectation";
import type { ChannelHistoryWindow } from "@/utils/chat/historyWindow";
import { recordChatDiagnostic } from "@/utils/chat/diagnosticTimeline";

export const CHANNEL_LOCK_TIMEOUT_MS = parseIntegerEnvFlag(process.env.CHANNEL_LOCK_TIMEOUT_MS, 180000, 10000);
const DISCORD_TYPING_KEEPALIVE_INTERVAL_MS = 8000;
const DISCORD_TYPING_REQUEST_TIMEOUT_MS = 1000;
const MAX_FOLLOW_UP_INTERRUPTS = Number.parseInt(process.env.MAX_FOLLOW_UP_INTERRUPTS || "3", 10);
const SELF_REPLY_SUPPRESSION_TTL_MS = 5000;

export type QueuedMessage = {
  message: Message;
  isManuallyTriggered?: boolean;
  forceReason?: boolean;
  reasoningQuery?: string;
  llmOverrideCodename?: string;
  isStopResponse?: boolean;
  // Stored separately from message.author.id because verified proxy reposts are authored by the proxy service
  // webhook.
  followUpUserDiscId?: string;
  selectedPersonaId?: number;
  triggeredPersonaIds?: number[];
  isPersonaJob?: boolean;
  isUserImpersonation?: boolean;
  impersonatedUserId?: string;
  textQuotaSource?: TextQuotaSource;
  textQuotaTriggerKey?: string;
  textQuotaUserDiscId?: string;
  manualSystemPrompt?: string;
  manualPrefill?: string;
  shouldSurfaceUserErrors?: boolean;
  injectedContextItems?: StructuredContextItem[];
  forcedMentions?: ForcedMention[];
  manualTriggerInvoker?: ManualTriggerInvoker;
  systemTriggerIdentity?: SystemTriggerIdentity;
  borrowsTriggerMessage?: boolean;
  suppressSelfReply?: boolean;
  manualStreamingContextOverrides?: Pick<
    StreamingContext,
    "disableCrossChannelMessage" | "disableRecentMessageReplyTool" | "disableReminderTool"
  >;
  sceneTurn?: SceneTurnMetadata;
  naturalNudge?: NaturalNudgeTurn;
  conditioningInteraction?: TomoriChatInput["conditioningInteraction"];
  nudgeSceneCatcherPersonaId?: number;
  reminderRecipientID?: string;
  reminderData?: ChatReminderData;
  onGenerationResult?: ChatGenerationResultHandler;
  onQueueDiscard?: QueuedMessageDiscardHandler;
};

export interface ChannelLockEntry {
  historyWindow?: ChannelHistoryWindow;
  pendingHistoryReplay?: QueuedMessage;
  isLocked: boolean;
  lockedAt: number;
  currentMessageId?: string;
  serverDiscId: string;
  userDiscId?: string;
  activeProxyIdentityUserDiscId?: string | null;
  activeMessageWasProxy?: boolean;
  currentIsPersonaJob?: boolean;
  activePersonaId?: number;
  activeTriggeredPersonaIds?: number[];
  // Active during Natural Nudges turns so gateway echoes cannot schedule duplicate persona replies.
  activeNaturalNudge?: "single" | "scene";
  activeSuppressSelfReply?: boolean;
  nudgeInterrupted?: boolean;
  activeIsUserImpersonation?: boolean;
  activeImpersonatedUserId?: string;
  followUpEligible?: boolean;
  isInToolCallChain?: boolean;
  activeToolName?: string;
  isCommandTriggered?: boolean;
  typingRequested: boolean;
  typingChannel?: Message["channel"];
  typingStart?: Promise<void>;
  typingKeepaliveTimer: NodeJS.Timeout | null;
  handleStopResponse?: (originalStopMessage: Message, client: Client) => Promise<void>;
  followUpCount: number;
  messageQueue: QueuedMessage[];
  activeStreamKill?: ((reason: Error) => void) | null;
  // Separate progress timestamp because lockedAt must remain the turn's start time.
  lastProgressAt?: number;
  activeWatchdogs?: Set<symbol>;
  activeTurnAbortController: AbortController | null;
}

export const channelLocks = new Map<string, ChannelLockEntry>();
export const selfReplySuppressionUntil = new Map<string, number>();
// A nudge turn's last message can reach the gateway after its lock releases, so its output stays ignored briefly.
const nudgeOutputQuietUntil = new Map<string, number>();
const suppressedTurnQuietUntil = new Map<string, number>();

function ownsMessage(message: Message): boolean {
  return (
    hasShardLeaseOwnership() && getShardTopology().ownsServer(message.guildId ?? message.channelId, !message.guildId)
  );
}

export function hasPendingChannelWork(entry: ChannelLockEntry): boolean {
  return entry.isLocked || entry.messageQueue.length > 0 || Boolean(entry.pendingHistoryReplay);
}

export async function runWithChannelLock<T>(
  admission: RunnableChatAdmission,
  callback: (lockedTurn: LockedChatTurn) => Promise<T>,
  options: {
    handleStopResponse: (originalStopMessage: Message, client: Client) => Promise<void>;
    processQueuedMessage: (queuedMessage: QueuedMessage) => Promise<void>;
  },
): Promise<T | undefined> {
  const channelId = admission.message.channel.id;
  if (!ownsMessage(admission.message)) {
    discardQueuedMessages([admission.incoming], "admission_rejected");
    return;
  }
  if (isDraining()) {
    const signal = admission.incoming.skipLock ? getChannelTurnAbortSignal(channelId) : undefined;
    if (!signal || signal.aborted) {
      discardQueuedMessages([admission.incoming], "admission_rejected");
      return;
    }
  }
  const skipLock = admission.incoming.skipLock;

  if (skipLock) {
    const lockEntry = channelLocks.get(channelId);
    if (!lockEntry?.activeTurnAbortController || lockEntry.activeTurnAbortController.signal.aborted) return;
    return await callback({
      admission,
      channelId,
      lockedAt: lockEntry.lockedAt,
      queueDepth: lockEntry.messageQueue.length,
      skipLock: true,
    });
  }

  const serverDiscId = admission.serverDiscId ?? channelId;
  const lockEntry = getOrCreateChannelLockEntry(channelId, serverDiscId);
  if (admission.incoming.fastRegeneration && hasPendingChannelWork(lockEntry)) return;
  releaseStaleChannelLockIfExpired(channelId, lockEntry);

  const userDiscId = admission.userDiscId ?? admission.message.author.id;
  if (!admission.incoming.isFromQueue || lockEntry.pendingHistoryReplay?.message.id !== admission.message.id) {
    lockEntry.historyWindow = undefined;
  }
  lockEntry.pendingHistoryReplay = undefined;
  acquireChannelLockForTurn(lockEntry, {
    messageId: admission.message.id,
    userDiscId,
    isPersonaJob: admission.incoming.isPersonaJob,
    selectedPersonaId: admission.incoming.selectedPersonaId,
    triggeredPersonaIds: admission.incoming.triggeredPersonaIds,
    isCommandTriggered: admission.incoming.isManuallyTriggered ?? false,
    naturalNudge: admission.incoming.naturalNudge ? (admission.incoming.sceneTurn ? "scene" : "single") : undefined,
    suppressSelfReply: admission.incoming.suppressSelfReply,
  });
  lockEntry.typingChannel = admission.message.channel;
  lockEntry.handleStopResponse = options.handleStopResponse;
  // The quiet window only bridges to the next nudge turn; any other turn's persona output is real.
  if (!admission.incoming.naturalNudge) nudgeOutputQuietUntil.delete(channelId);
  if (!admission.incoming.suppressSelfReply) suppressedTurnQuietUntil.delete(channelId);

  const turnController = lockEntry.activeTurnAbortController;
  const ownerSignal = getShardTopology().ownsAllShards() ? undefined : getOwnerWorkSignal();
  const abortOwnerTurn = () => {
    if (lockEntry.activeTurnAbortController === turnController) abortChannelTurn(channelId, lockEntry);
  };
  ownerSignal?.addEventListener("abort", abortOwnerTurn, { once: true });
  if (ownerSignal?.aborted) abortOwnerTurn();

  try {
    if (turnController?.signal.aborted) return;
    return await callback({
      admission,
      channelId,
      lockedAt: lockEntry.lockedAt,
      queueDepth: lockEntry.messageQueue.length,
      skipLock: false,
    });
  } finally {
    ownerSignal?.removeEventListener("abort", abortOwnerTurn);
    if (lockEntry.activeTurnAbortController === turnController) {
      releaseChannelLockAndReplayQueue({
        channelId,
        lockEntry,
        completedMessageId: admission.message.id,
        handleStopResponse: options.handleStopResponse,
        processQueuedMessage: options.processQueuedMessage,
      });
    }
  }
}

export function isActiveNaturalStopTurn(channelId: string, userDiscId: string): boolean {
  const lockEntry = channelLocks.get(channelId);
  return Boolean(lockEntry?.isLocked && !isChannelLockExpired(lockEntry) && lockEntry.userDiscId === userDiscId);
}

export function getOrCreateChannelLockEntry(channelId: string, serverDiscId: string): ChannelLockEntry {
  const existing = channelLocks.get(channelId);
  if (existing) {
    return existing;
  }

  const fresh: ChannelLockEntry = {
    isLocked: false,
    lockedAt: 0,
    currentMessageId: undefined,
    serverDiscId,
    userDiscId: undefined,
    currentIsPersonaJob: false,
    typingRequested: false,
    typingKeepaliveTimer: null,
    followUpCount: 0,
    messageQueue: [],
    activeTurnAbortController: null,
  };
  channelLocks.set(channelId, fresh);
  return fresh;
}

// Watchdog phases stay exempt because stream and tool budgets intentionally exceed CHANNEL_LOCK_TIMEOUT_MS, while
// unguarded work still needs this fallback.
function isChannelLockExpired(lockEntry: ChannelLockEntry): boolean {
  if (!lockEntry.isLocked || (lockEntry.activeWatchdogs?.size ?? 0) > 0) {
    return false;
  }
  return Date.now() - (lockEntry.lastProgressAt ?? lockEntry.lockedAt) > CHANNEL_LOCK_TIMEOUT_MS;
}

export function touchChannelLock(channelId: string): void {
  const lockEntry = channelLocks.get(channelId);
  if (lockEntry?.isLocked) {
    lockEntry.lastProgressAt = Date.now();
  }
}

// Per-phase tokens stop stale /kill cleanup from clearing a new turn's exemption, and callers must bound work because
// stale-lock recovery is disabled.
export async function runUnderWatchdog<T>(channelId: string, work: () => Promise<T>): Promise<T> {
  const lockEntry = channelLocks.get(channelId);
  const token = Symbol("watchdog");
  if (lockEntry) {
    lockEntry.activeWatchdogs ??= new Set();
    lockEntry.activeWatchdogs.add(token);
  }
  touchChannelLock(channelId);
  try {
    return await work();
  } finally {
    lockEntry?.activeWatchdogs?.delete(token);
    touchChannelLock(channelId);
  }
}

export function releaseStaleChannelLockIfExpired(channelId: string, lockEntry: ChannelLockEntry): boolean {
  if (!isChannelLockExpired(lockEntry)) {
    return false;
  }

  log.warn(
    `Channel ${channelId} lock is stale (locked since ${new Date(lockEntry.lockedAt).toISOString()}, last progress ${new Date(lockEntry.lastProgressAt ?? lockEntry.lockedAt).toISOString()}, for message ${lockEntry.currentMessageId}). Forcibly releasing. Previous queue length: ${lockEntry.messageQueue.length}`,
  );
  finishChannelStopRequest(channelId, lockEntry.handleStopResponse);
  lockEntry.handleStopResponse = undefined;
  lockEntry.activeTurnAbortController?.abort();
  lockEntry.activeTurnAbortController = null;
  lockEntry.activeStreamKill?.(new Error("SDK_CALL_TIMEOUT: stale lock forcibly released"));
  lockEntry.activeStreamKill = null;
  resetChannelTyping(channelId, lockEntry, "stale_lock_release");
  lockEntry.historyWindow = undefined;
  lockEntry.pendingHistoryReplay = undefined;
  lockEntry.isLocked = false;
  lockEntry.userDiscId = undefined;
  lockEntry.activeProxyIdentityUserDiscId = undefined;
  lockEntry.activeMessageWasProxy = false;
  lockEntry.currentIsPersonaJob = false;
  lockEntry.activePersonaId = undefined;
  lockEntry.activeTriggeredPersonaIds = undefined;
  lockEntry.activeNaturalNudge = undefined;
  lockEntry.activeSuppressSelfReply = undefined;
  lockEntry.activeIsUserImpersonation = undefined;
  lockEntry.activeImpersonatedUserId = undefined;
  lockEntry.followUpEligible = false;
  lockEntry.isInToolCallChain = false;
  lockEntry.activeToolName = undefined;
  lockEntry.isCommandTriggered = false;
  discardQueuedMessages(lockEntry.messageQueue, "stale_lock_release");
  lockEntry.messageQueue = [];
  for (const notify of channelTurnWaiters) notify();
  return true;
}

export function acquireChannelLockForTurn(
  lockEntry: ChannelLockEntry,
  args: {
    messageId: string;
    userDiscId: string;
    isPersonaJob: boolean;
    selectedPersonaId?: number;
    triggeredPersonaIds?: number[];
    isCommandTriggered: boolean;
    naturalNudge?: "single" | "scene";
    suppressSelfReply?: boolean;
  },
): void {
  lockEntry.isLocked = true;
  lockEntry.lockedAt = Date.now();
  lockEntry.lastProgressAt = lockEntry.lockedAt;
  lockEntry.activeWatchdogs?.clear();
  lockEntry.currentMessageId = args.messageId;
  lockEntry.userDiscId = args.userDiscId;
  const activeProxyRecord = getMessageProxyMessageRecord(args.messageId);
  lockEntry.activeMessageWasProxy = Boolean(activeProxyRecord);
  lockEntry.activeProxyIdentityUserDiscId = activeProxyRecord?.identityUserDiscId ?? null;
  lockEntry.currentIsPersonaJob = args.isPersonaJob;
  lockEntry.activePersonaId = args.selectedPersonaId;
  lockEntry.activeTriggeredPersonaIds = args.triggeredPersonaIds;
  lockEntry.activeNaturalNudge = args.naturalNudge;
  lockEntry.activeSuppressSelfReply = args.suppressSelfReply;
  lockEntry.nudgeInterrupted = false;
  lockEntry.activeIsUserImpersonation = undefined;
  lockEntry.activeImpersonatedUserId = undefined;
  lockEntry.followUpEligible = false;
  lockEntry.isInToolCallChain = false;
  lockEntry.activeToolName = undefined;
  lockEntry.isCommandTriggered = args.isCommandTriggered;
  lockEntry.activeTurnAbortController?.abort();
  lockEntry.activeTurnAbortController = new AbortController();
  lockEntry.typingRequested = false;
  lockEntry.typingStart = undefined;
}

export function setActiveChannelTurnState(
  lockEntry: ChannelLockEntry,
  args: {
    activePersonaId?: number;
    triggeredPersonaIds?: number[];
    followUpEligible: boolean;
    isUserImpersonation?: boolean;
    impersonatedUserId?: string;
  },
): void {
  lockEntry.activePersonaId = args.activePersonaId;
  lockEntry.activeTriggeredPersonaIds = args.triggeredPersonaIds;
  lockEntry.followUpEligible = args.followUpEligible;
  lockEntry.activeIsUserImpersonation = args.isUserImpersonation || undefined;
  lockEntry.activeImpersonatedUserId = args.impersonatedUserId;
}

export function resetChannelFollowUpCount(channelId: string): void {
  const lockEntry = channelLocks.get(channelId);
  if (lockEntry) {
    lockEntry.followUpCount = 0;
  }
}

export function incrementChannelFollowUpCount(channelId: string): void {
  const lockEntry = channelLocks.get(channelId);
  if (lockEntry) {
    lockEntry.followUpCount++;
  }
}

export function setChannelToolCallChainActive(lockEntry: ChannelLockEntry | undefined, isActive: boolean): void {
  if (lockEntry) {
    lockEntry.isInToolCallChain = isActive;
  }
}

export function setChannelActiveToolName(channelId: string, toolName: string | undefined): void {
  const lockEntry = channelLocks.get(channelId);
  if (lockEntry) {
    lockEntry.activeToolName = toolName;
  }
}

export function getChannelActiveToolName(channelId: string): string | undefined {
  return channelLocks.get(channelId)?.activeToolName;
}

export function queuePersonaJobsAtFront(args: {
  lockEntry: ChannelLockEntry;
  message: Message;
  personaJobs: Array<{ personaName: string; selectedPersonaId: number }>;
  triggeredPersonaIds: number[];
  forceReason?: boolean;
  reasoningQuery?: string;
  llmOverrideCodename?: string;
  textQuotaSource: TextQuotaSource;
  textQuotaTriggerKey: string;
  textQuotaUserDiscId: string;
  shouldSurfaceUserErrors?: boolean;
  injectedContextItems?: StructuredContextItem[];
  forcedMentions?: ForcedMention[];
  naturalNudge?: NaturalNudgeTurn;
  borrowsTriggerMessage?: boolean;
  manualSystemPrompt?: string;
}): void {
  if (isDraining() || !ownsMessage(args.message)) return;
  for (let i = args.personaJobs.length - 1; i >= 0; i--) {
    const queuedPersona = args.personaJobs[i];
    args.lockEntry.messageQueue.unshift({
      message: args.message,
      isManuallyTriggered: true,
      forceReason: args.forceReason,
      reasoningQuery: args.reasoningQuery,
      llmOverrideCodename: args.llmOverrideCodename,
      selectedPersonaId: queuedPersona.selectedPersonaId,
      triggeredPersonaIds: args.triggeredPersonaIds,
      isPersonaJob: true,
      textQuotaSource: args.textQuotaSource,
      textQuotaTriggerKey: args.textQuotaTriggerKey,
      textQuotaUserDiscId: args.textQuotaUserDiscId,
      shouldSurfaceUserErrors: args.shouldSurfaceUserErrors,
      injectedContextItems: args.injectedContextItems,
      forcedMentions: args.forcedMentions,
      naturalNudge: args.naturalNudge,
      borrowsTriggerMessage: args.borrowsTriggerMessage,
      manualSystemPrompt: args.manualSystemPrompt,
    });
  }

  log.info(
    `Queued ${args.personaJobs.length} persona job(s) for message ${args.message.id}: ${args.personaJobs
      .map((personaJob) => personaJob.personaName)
      .join(", ")}`,
  );
}

export function queueScenePersonaJobsAtFront(args: {
  lockEntry: ChannelLockEntry;
  message: Message;
  sceneJobs: Array<{
    personaName: string;
    selectedPersonaId: number;
    sceneTurn: SceneTurnMetadata;
    manualSystemPrompt: string;
    textQuotaTriggerKey: string;
    injectedContextItems?: StructuredContextItem[];
  }>;
  triggeredPersonaIds: number[];
  forceReason?: boolean;
  reasoningQuery?: string;
  llmOverrideCodename?: string;
  textQuotaSource: TextQuotaSource;
  textQuotaUserDiscId: string;
  shouldSurfaceUserErrors?: boolean;
  forcedMentions?: ForcedMention[];
  manualTriggerInvoker?: ManualTriggerInvoker;
  manualStreamingContextOverrides?: QueuedMessage["manualStreamingContextOverrides"];
  naturalNudge?: NaturalNudgeTurn;
  borrowsTriggerMessage?: boolean;
}): void {
  if (isDraining() || !ownsMessage(args.message)) return;
  for (let i = args.sceneJobs.length - 1; i >= 0; i--) {
    const queuedSceneJob = args.sceneJobs[i];
    args.lockEntry.messageQueue.unshift({
      message: args.message,
      isManuallyTriggered: true,
      forceReason: args.forceReason,
      reasoningQuery: args.reasoningQuery,
      llmOverrideCodename: args.llmOverrideCodename,
      selectedPersonaId: queuedSceneJob.selectedPersonaId,
      triggeredPersonaIds: args.triggeredPersonaIds,
      isPersonaJob: true,
      textQuotaSource: args.textQuotaSource,
      textQuotaTriggerKey: queuedSceneJob.textQuotaTriggerKey,
      textQuotaUserDiscId: args.textQuotaUserDiscId,
      manualSystemPrompt: queuedSceneJob.manualSystemPrompt,
      shouldSurfaceUserErrors: args.shouldSurfaceUserErrors,
      injectedContextItems: queuedSceneJob.injectedContextItems,
      forcedMentions: args.forcedMentions,
      manualTriggerInvoker: args.manualTriggerInvoker,
      manualStreamingContextOverrides: args.manualStreamingContextOverrides,
      sceneTurn: queuedSceneJob.sceneTurn,
      naturalNudge: args.naturalNudge,
      borrowsTriggerMessage: args.borrowsTriggerMessage,
    });
  }

  log.info(
    `Queued ${args.sceneJobs.length} scene persona job(s) for message ${args.message.id}: ${args.sceneJobs
      .map((sceneJob) => sceneJob.personaName)
      .join(", ")}`,
  );
}

export function queueStopResponseAtFront(args: {
  channelId: string;
  message: Message;
  llmOverrideCodename?: string;
  selectedPersonaId?: number;
  textQuotaTriggerKey: string;
  shouldSurfaceUserErrors?: boolean;
}): void {
  if (isDraining() || !ownsMessage(args.message)) return;
  const lockEntry = channelLocks.get(args.channelId);
  if (!lockEntry) {
    return;
  }

  lockEntry.messageQueue.unshift({
    message: args.message,
    isManuallyTriggered: true,
    forceReason: false,
    llmOverrideCodename: args.llmOverrideCodename,
    isStopResponse: true,
    selectedPersonaId: args.selectedPersonaId,
    textQuotaSource: "system",
    textQuotaTriggerKey: args.textQuotaTriggerKey,
    shouldSurfaceUserErrors: args.shouldSurfaceUserErrors,
  });

  log.info(
    `Stop response queued after stream completion for channel ${args.channelId}. Queue size: ${lockEntry.messageQueue.length}`,
  );
}

export async function requestNaturalStopForLockedTurn(args: {
  channelId: string;
  serverDiscId: string;
  lockEntry: ChannelLockEntry;
  message: Message;
  client: Client;
}): Promise<void> {
  if (isDraining() || !ownsMessage(args.message)) return;
  const signal = args.lockEntry.activeTurnAbortController?.signal;
  let clearedPersonaJobCount = 0;
  let clearedSelfTriggerCount = 0;

  try {
    const allPersonas = await getCachedAllPersonas(args.serverDiscId);
    ({ clearedPersonaJobCount, clearedSelfTriggerCount } = clearQueuedSelfReplyWork(args.channelId, allPersonas));
  } catch (error) {
    log.warn(`Failed to clear queued self-reply work for natural stop in channel ${args.channelId}`, error);
  }

  log.info(
    `Stop message detected in channel ${args.channelId} while processing message ${args.lockEntry.currentMessageId}. ` +
      `Signaling graceful stop after clearing queued self-reply work ` +
      `(personaJobs=${clearedPersonaJobCount}, selfTriggers=${clearedSelfTriggerCount}).`,
  );

  if (signal?.aborted || isDraining() || !ownsMessage(args.message)) return;
  StreamOrchestrator.requestStop(args.channelId, args.message.author.id, {
    originalStopMessage: args.message,
    client: args.client,
  });

  log.info(`Stop signal sent for channel ${args.channelId}. Stop response will be generated after stream completes.`);
}

// verifiedProxySenderDiscId must come only from an attested proxy repost whose original never ran, so unrelated
// webhooks cannot interrupt or spoof the user.
export function queueFollowUpForLockedTurn(args: {
  lockEntry: ChannelLockEntry;
  channelId: string;
  userDiscId: string;
  message: Message;
  verifiedProxySenderDiscId?: string;
  isUserImpersonation?: boolean;
  impersonatedUserId?: string;
  textQuotaSource: TextQuotaSource;
  textQuotaTriggerKey: string;
  textQuotaUserDiscId: string;
  manualStreamingContextOverrides: QueuedMessage["manualStreamingContextOverrides"];
  isNaturalStopMessage: boolean;
  shouldSurfaceUserErrors?: boolean;
  onGenerationResult?: ChatGenerationResultHandler;
  onQueueDiscard?: QueuedMessageDiscardHandler;
}): boolean {
  if (isDraining() || !ownsMessage(args.message) || args.lockEntry.activeTurnAbortController?.signal.aborted)
    return false;
  const isVerifiedProxyRepost = args.verifiedProxySenderDiscId === args.userDiscId;
  const incomingProxyIdentityUserDiscId = isVerifiedProxyRepost
    ? getMessageProxyMessageRecord(args.message.id)?.identityUserDiscId
    : null;
  const sameSpeaker =
    args.lockEntry.activeMessageWasProxy || isVerifiedProxyRepost
      ? Boolean(
          args.lockEntry.activeProxyIdentityUserDiscId &&
            incomingProxyIdentityUserDiscId === args.lockEntry.activeProxyIdentityUserDiscId,
        )
      : true;
  if (
    !args.lockEntry.isLocked ||
    !sameSpeaker ||
    (!isVerifiedProxyRepost && (args.message.author.bot || args.message.webhookId)) ||
    args.lockEntry.followUpEligible !== true ||
    args.lockEntry.isCommandTriggered ||
    args.lockEntry.userDiscId !== args.userDiscId ||
    args.isNaturalStopMessage ||
    args.lockEntry.followUpCount >= MAX_FOLLOW_UP_INTERRUPTS
  ) {
    return false;
  }

  const followUp: QueuedMessage = {
    message: args.message,
    isManuallyTriggered: true,
    forceReason: false,
    followUpUserDiscId: args.userDiscId,
    selectedPersonaId: args.lockEntry.activePersonaId,
    triggeredPersonaIds: args.lockEntry.activeTriggeredPersonaIds,
    isUserImpersonation: args.isUserImpersonation || args.lockEntry.activeIsUserImpersonation,
    impersonatedUserId: args.isUserImpersonation ? args.impersonatedUserId : args.lockEntry.activeImpersonatedUserId,
    textQuotaSource: args.textQuotaSource,
    textQuotaTriggerKey: args.textQuotaTriggerKey,
    textQuotaUserDiscId: args.textQuotaUserDiscId,
    shouldSurfaceUserErrors: args.shouldSurfaceUserErrors,
    manualStreamingContextOverrides: args.manualStreamingContextOverrides,
    onGenerationResult: args.onGenerationResult,
    onQueueDiscard: args.onQueueDiscard,
  };

  if (args.lockEntry.isInToolCallChain) {
    const removedSupersededFollowUps = enqueueLatestFollowUp(args.lockEntry, args.userDiscId, followUp);

    log.info(
      `Follow-up message during tool-call chain in channel ${args.channelId} from user ${args.userDiscId}. ` +
        `Queued latest without interrupt to preserve tool progress. ` +
        `Superseded follow-ups: ${removedSupersededFollowUps}. Queue size: ${args.lockEntry.messageQueue.length}`,
    );
    return true;
  }

  StreamOrchestrator.requestFollowUp(args.channelId, args.userDiscId);
  const removedSupersededFollowUps = enqueueLatestFollowUp(args.lockEntry, args.userDiscId, followUp);

  log.info(
    `Follow-up message detected in channel ${args.channelId} from user ${args.userDiscId}. ` +
      `Interrupt requested. Follow-up count: ${args.lockEntry.followUpCount + 1}/${MAX_FOLLOW_UP_INTERRUPTS}. ` +
      `Superseded follow-ups: ${removedSupersededFollowUps}. Queue size: ${args.lockEntry.messageQueue.length}`,
  );
  return true;
}

export function enqueueBusyChannelMessage(args: {
  lockEntry: ChannelLockEntry;
  channelId: string;
  queuedMessage: QueuedMessage;
  simulatedAutochatCounterReset: boolean;
}): void {
  if (isDraining() || !ownsMessage(args.queuedMessage.message)) {
    discardQueuedMessages([args.queuedMessage], "channel_queue_cleared");
    return;
  }
  args.lockEntry.messageQueue.push(args.queuedMessage);
  log.info(
    `Channel ${args.channelId} is busy (msg ${args.lockEntry.currentMessageId}). ` +
      `Enqueued message ${args.queuedMessage.message.id}. Queue: ${args.lockEntry.messageQueue.length}. ` +
      `Tomori would reply${args.simulatedAutochatCounterReset ? " (autoch_counter simulated as 0 for this check)" : ""}.`,
  );
}

export function releaseChannelLockAndReplayQueue(args: {
  channelId: string;
  lockEntry: ChannelLockEntry;
  completedMessageId: string;
  handleStopResponse: (originalStopMessage: Message, client: Client) => Promise<void>;
  processQueuedMessage: (queuedMessage: QueuedMessage) => Promise<void>;
}): void {
  args.lockEntry.isLocked = false;
  args.lockEntry.lockedAt = 0;
  args.lockEntry.lastProgressAt = undefined;
  args.lockEntry.activeWatchdogs?.clear();
  args.lockEntry.currentMessageId = undefined;
  args.lockEntry.userDiscId = undefined;
  args.lockEntry.activeProxyIdentityUserDiscId = undefined;
  args.lockEntry.activeMessageWasProxy = false;
  args.lockEntry.currentIsPersonaJob = false;
  args.lockEntry.activePersonaId = undefined;
  if (args.lockEntry.activeNaturalNudge) {
    nudgeOutputQuietUntil.set(args.channelId, Date.now() + SELF_REPLY_SUPPRESSION_TTL_MS);
  }
  args.lockEntry.activeNaturalNudge = undefined;
  if (args.lockEntry.activeSuppressSelfReply) {
    suppressedTurnQuietUntil.set(args.channelId, Date.now() + SELF_REPLY_SUPPRESSION_TTL_MS);
  }
  args.lockEntry.activeSuppressSelfReply = undefined;
  args.lockEntry.activeIsUserImpersonation = undefined;
  args.lockEntry.activeImpersonatedUserId = undefined;
  args.lockEntry.followUpEligible = false;
  args.lockEntry.isInToolCallChain = false;
  args.lockEntry.activeToolName = undefined;
  args.lockEntry.isCommandTriggered = false;
  args.lockEntry.activeStreamKill = null;
  args.lockEntry.activeTurnAbortController?.abort();
  args.lockEntry.activeTurnAbortController = null;
  args.lockEntry.handleStopResponse = undefined;
  resetChannelTyping(args.channelId, args.lockEntry, "lock_released");
  log.info(`Channel ${args.channelId} lock released for message ${args.completedMessageId}.`);

  for (const notify of channelTurnWaiters) notify();
  finishChannelStopRequest(args.channelId, args.handleStopResponse);
  if (isDraining() || !hasShardLeaseOwnership()) {
    clearChannelProcessingQueue(args.channelId);
    return;
  }

  const nextMessageData = args.lockEntry.messageQueue.shift();
  if (!nextMessageData) {
    args.lockEntry.historyWindow = undefined;
    args.lockEntry.pendingHistoryReplay = undefined;
    return;
  }
  args.lockEntry.pendingHistoryReplay = nextMessageData;

  log.info(
    `Processing next message ${nextMessageData.message.id} from queue for channel ${args.channelId}. ` +
      `Queue size: ${args.lockEntry.messageQueue.length}`,
  );

  setImmediate(() => {
    if (isDraining() || !ownsMessage(nextMessageData.message)) {
      args.lockEntry.pendingHistoryReplay = undefined;
      args.lockEntry.historyWindow = undefined;
      discardQueuedMessages([nextMessageData], "channel_queue_cleared");
      clearChannelProcessingQueue(args.channelId);
      return;
    }
    void args
      .processQueuedMessage(nextMessageData)
      .catch((error) => {
        log.error(`Error processing queued message ${nextMessageData.message.id}:`, error);
        discardQueuedMessages([nextMessageData], "queued_processing_failed");
      })
      .finally(() => {
        if (args.lockEntry.pendingHistoryReplay === nextMessageData) {
          args.lockEntry.historyWindow = undefined;
          args.lockEntry.pendingHistoryReplay = undefined;
        }
      });
  });
}

export function suppressNextSelfReply(channelId: string, ttlMs = SELF_REPLY_SUPPRESSION_TTL_MS): void {
  selfReplySuppressionUntil.set(channelId, Date.now() + ttlMs);
}

function finishChannelStopRequest(channelId: string, handleStopResponse: ChannelLockEntry["handleStopResponse"]): void {
  const stopContext = StreamOrchestrator.getAndClearStopContext(channelId);
  if (!stopContext) {
    StreamOrchestrator.clearStopRequest(channelId);
    return;
  }
  if (!handleStopResponse || isDraining() || !hasShardLeaseOwnership()) return;
  log.info(`Found stop context for channel ${channelId}. Triggering stop response after lock release.`);

  setImmediate(async () => {
    if (isDraining() || !ownsMessage(stopContext.originalStopMessage)) return;
    try {
      await handleStopResponse(stopContext.originalStopMessage, stopContext.client);
    } catch (error) {
      log.error("Failed to generate stop response after lock release:", error);
    }
  });
}

async function refreshDiscordTypingIndicator(
  channel: Message["channel"],
  reason: string,
  turnSignal: AbortSignal,
): Promise<boolean> {
  if (!("sendTyping" in channel) || typeof channel.sendTyping !== "function" || turnSignal.aborted) return false;
  const signal = AbortSignal.any([turnSignal, AbortSignal.timeout(DISCORD_TYPING_REQUEST_TIMEOUT_MS)]);
  // Discord's REST client can stay in a rate-limit wait after the request signal aborts.
  const cancelled = Promise.withResolvers<false>();
  const onAbort = () => cancelled.resolve(false);
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    const request = channel.client.rest.post(Routes.channelTyping(channel.id), { signal });
    return await Promise.race([request.then(() => !signal.aborted), cancelled.promise]);
  } catch (error) {
    if (!signal.aborted) log.warn(`Discord typing refresh failed for channel ${channel.id} (${reason})`, error);
    return false;
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

export function stopDiscordTypingKeepalive(channelId: string, lockEntry: ChannelLockEntry, reason: string): void {
  if (!lockEntry.typingKeepaliveTimer) {
    return;
  }

  clearInterval(lockEntry.typingKeepaliveTimer);
  lockEntry.typingKeepaliveTimer = null;
  log.info(`Discord typing keepalive stopped for channel ${channelId} (${reason}).`);
}

function resetChannelTyping(channelId: string, lockEntry: ChannelLockEntry, reason: string): void {
  stopDiscordTypingKeepalive(channelId, lockEntry, reason);
  lockEntry.typingRequested = false;
  lockEntry.typingStart = undefined;
  lockEntry.typingChannel = undefined;
}

export async function requestChannelTyping(
  channelId: string,
  reason: "eager" | "text" | "tool",
  turnSignal: AbortSignal | undefined,
): Promise<void> {
  const entry = channelLocks.get(channelId);
  if (
    !entry?.isLocked ||
    !entry.typingChannel ||
    !entry.currentMessageId ||
    !turnSignal ||
    turnSignal.aborted ||
    entry.activeTurnAbortController?.signal !== turnSignal ||
    !hasShardLeaseOwnership()
  ) {
    return;
  }
  if (!entry.typingRequested) {
    entry.typingRequested = true;
    entry.typingStart = startDiscordTypingKeepalive(entry.typingChannel, entry, entry.currentMessageId, reason);
  }
  await entry.typingStart;
}

export async function startDiscordTypingKeepalive(
  channel: Message["channel"],
  lockEntry: ChannelLockEntry,
  messageId: string,
  reason = "eager",
): Promise<void> {
  const controller = lockEntry.activeTurnAbortController;
  if (!controller) return;
  const ownsTurn = () =>
    lockEntry.isLocked &&
    lockEntry.currentMessageId === messageId &&
    lockEntry.activeTurnAbortController === controller &&
    hasShardLeaseOwnership() &&
    !controller.signal.aborted;
  if (!ownsTurn()) return;
  stopDiscordTypingKeepalive(channel.id, lockEntry, "restart");
  if (!(await refreshDiscordTypingIndicator(channel, `lock_scope_${reason}`, controller.signal))) return;
  recordChatDiagnostic({ kind: "typing_started" });
  if (!ownsTurn()) {
    return;
  }
  const timer = setInterval(() => {
    // Not gated on stop requests: internal and follow-up stops are cleared while the turn keeps the lock.
    if (!ownsTurn()) {
      clearInterval(timer);
      if (lockEntry.typingKeepaliveTimer === timer) lockEntry.typingKeepaliveTimer = null;
      return;
    }

    void refreshDiscordTypingIndicator(channel, "lock_scope_keepalive", controller.signal);
  }, DISCORD_TYPING_KEEPALIVE_INTERVAL_MS);
  lockEntry.typingKeepaliveTimer = timer;

  log.info(
    `Discord typing keepalive started for channel ${channel.id} (message ${messageId}, interval ${DISCORD_TYPING_KEEPALIVE_INTERVAL_MS}ms).`,
  );
}

export function isChannelProcessingLocked(channelId: string): boolean {
  const lockEntry = channelLocks.get(channelId);
  return lockEntry ? lockEntry.isLocked && !isChannelLockExpired(lockEntry) : false;
}

export function setChannelStreamKill(channelId: string, fn: ((reason: Error) => void) | null): void {
  const lockEntry = channelLocks.get(channelId);
  if (lockEntry) {
    lockEntry.activeStreamKill = fn;
  }
}

export function getChannelTurnAbortSignal(channelId: string): AbortSignal | undefined {
  return channelLocks.get(channelId)?.activeTurnAbortController?.signal;
}

export function forceKillChannelStream(channelId: string): boolean {
  const lockEntry = channelLocks.get(channelId);
  if (!lockEntry) return false;
  lockEntry.historyWindow = undefined;
  lockEntry.pendingHistoryReplay = undefined;
  let killed = false;
  if (lockEntry.activeTurnAbortController) {
    lockEntry.activeTurnAbortController.abort();
    killed = true;
  }
  if (lockEntry.activeStreamKill) {
    lockEntry.activeStreamKill(new Error("SDK_CALL_TIMEOUT: killed by /kill"));
    killed = true;
  }
  return killed;
}

export function clearChannelProcessingQueue(channelId: string): number {
  suppressedTurnQuietUntil.delete(channelId);
  const lockEntry = channelLocks.get(channelId);
  if (lockEntry) {
    lockEntry.historyWindow = undefined;
    lockEntry.pendingHistoryReplay = undefined;
  }
  if (!lockEntry || lockEntry.messageQueue.length === 0) {
    return 0;
  }

  const clearedCount = lockEntry.messageQueue.length;
  discardQueuedMessages(lockEntry.messageQueue, "channel_queue_cleared");
  lockEntry.messageQueue = [];

  log.info(`Cleared ${clearedCount} queued message(s) for channel ${channelId}.`);

  return clearedCount;
}

function enqueueLatestFollowUp(lockEntry: ChannelLockEntry, userDiscId: string, followUp: QueuedMessage): number {
  const previousLength = lockEntry.messageQueue.length;
  const removedMessages: QueuedMessage[] = [];
  lockEntry.messageQueue = lockEntry.messageQueue.filter((queuedMessage) => {
    const shouldRemove =
      queuedMessage.followUpUserDiscId === userDiscId && !queuedMessage.isPersonaJob && !queuedMessage.isStopResponse;
    if (shouldRemove) {
      removedMessages.push(queuedMessage);
      return false;
    }
    return true;
  });
  const removedCount = previousLength - lockEntry.messageQueue.length;
  discardQueuedMessages(removedMessages, "superseded_follow_up");
  lockEntry.messageQueue.unshift(followUp);
  return removedCount;
}

// Exclusion prevents earlier turns from answering queued messages twice, while keeping triggerMessageId (for persona
// jobs) and all persona messages.
export function excludeMessagesAwaitingOwnTurn(
  messages: Message[],
  channelId: string,
  triggerMessageId: string,
  allPersonas: TomoriState[],
): Message[] {
  const queue = channelLocks.get(channelId)?.messageQueue;
  if (!queue || queue.length === 0) {
    return messages;
  }

  const pendingMessageIds = new Set(queue.map((queuedMessage) => queuedMessage.message.id));
  pendingMessageIds.delete(triggerMessageId);
  if (pendingMessageIds.size === 0) {
    return messages;
  }

  return messages.filter((message) => !pendingMessageIds.has(message.id) || isSelfTriggerMessage(message, allPersonas));
}

export function oldestMessageAwaitingOwnTurn(
  channelId: string,
  triggerMessageId: string,
  allPersonas: TomoriState[],
): number | undefined {
  const messages = channelLocks.get(channelId)?.messageQueue.map((queued) => queued.message) ?? [];
  const included = new Set(excludeMessagesAwaitingOwnTurn(messages, channelId, triggerMessageId, allPersonas));
  const excluded = messages.filter((message) => !included.has(message));
  return excluded.length > 0 ? Math.min(...excluded.map((message) => message.createdTimestamp)) : undefined;
}

function clearQueuedSelfReplyWork(
  channelId: string,
  allPersonas: TomoriState[],
): { clearedPersonaJobCount: number; clearedSelfTriggerCount: number } {
  const lockEntry = channelLocks.get(channelId);
  if (!lockEntry || lockEntry.messageQueue.length === 0) {
    return {
      clearedPersonaJobCount: 0,
      clearedSelfTriggerCount: 0,
    };
  }

  let clearedPersonaJobCount = 0;
  let clearedSelfTriggerCount = 0;
  const removedMessages: QueuedMessage[] = [];

  lockEntry.messageQueue = lockEntry.messageQueue.filter((queuedMsg) => {
    if (queuedMsg.isPersonaJob) {
      clearedPersonaJobCount++;
      removedMessages.push(queuedMsg);
      return false;
    }

    if (!queuedMsg.isManuallyTriggered && isSelfTriggerMessage(queuedMsg.message, allPersonas)) {
      clearedSelfTriggerCount++;
      removedMessages.push(queuedMsg);
      return false;
    }

    return true;
  });

  const clearedTotal = clearedPersonaJobCount + clearedSelfTriggerCount;
  if (clearedTotal > 0) {
    log.info(
      `Cleared ${clearedTotal} queued self-reply item(s) for channel ${channelId} ` +
        `(personaJobs=${clearedPersonaJobCount}, selfTriggers=${clearedSelfTriggerCount}).`,
    );
    discardQueuedMessages(removedMessages, "self_reply_work_cleared");
  }

  return {
    clearedPersonaJobCount,
    clearedSelfTriggerCount,
  };
}

export function clearQueuedNudgeWork(channelId: string): QueuedMessage[] {
  const lockEntry = channelLocks.get(channelId);
  if (!lockEntry || lockEntry.messageQueue.length === 0) {
    return [];
  }

  const removedMessages: QueuedMessage[] = [];
  lockEntry.messageQueue = lockEntry.messageQueue.filter((queuedMsg) => {
    if (!queuedMsg.naturalNudge) {
      return true;
    }
    removedMessages.push(queuedMsg);
    return false;
  });

  if (removedMessages.length > 0) {
    log.info(`Dropped ${removedMessages.length} queued Natural Nudges turn(s) in channel ${channelId}.`);
    discardQueuedMessages(removedMessages, "scene_interrupted");
  }
  return removedMessages;
}

export function interruptNudgeScene(channelId: string): number | undefined {
  const lockEntry = channelLocks.get(channelId);
  if (lockEntry?.isLocked && lockEntry.activeNaturalNudge) lockEntry.nudgeInterrupted = true;
  const [nextSpeaker] = clearQueuedNudgeWork(channelId);
  if (nextSpeaker) return nextSpeaker.selectedPersonaId;
  return lockEntry?.isLocked && lockEntry.activeNaturalNudge === "scene" ? lockEntry.activePersonaId : undefined;
}

export function isNudgeOutputActive(channelId: string): boolean {
  const lockEntry = channelLocks.get(channelId);
  if (lockEntry?.isLocked && lockEntry.activeNaturalNudge) return true;
  if (lockEntry?.messageQueue.some((queuedMsg) => queuedMsg.naturalNudge)) return true;
  return Date.now() < (nudgeOutputQuietUntil.get(channelId) ?? 0);
}

export function isSuppressedTurnOutputActive(channelId: string): boolean {
  const lockEntry = channelLocks.get(channelId);
  if (lockEntry?.isLocked && lockEntry.activeSuppressSelfReply) return true;
  return Date.now() < (suppressedTurnQuietUntil.get(channelId) ?? 0);
}

function discardQueuedMessages(messages: QueuedMessage[], reason: QueuedMessageDiscardReason): void {
  for (const queuedMessage of messages) {
    const entry = channelLocks.get(queuedMessage.message.channelId);
    if (entry && !entry.isLocked && entry.messageQueue.length === 0 && !entry.pendingHistoryReplay) {
      entry.historyWindow = undefined;
    }
    if (!queuedMessage.onQueueDiscard) {
      continue;
    }

    Promise.resolve()
      .then(() => queuedMessage.onQueueDiscard?.(reason))
      .catch((error) => {
        log.warn(`Queued message discard callback failed for message ${queuedMessage.message.id} (${reason})`, error);
      });
  }
}

const channelTurnWaiters = new Set<() => void>();

export function waitForChannelTurns(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const check = () => {
      if (!signal.aborted && [...channelLocks.values()].some((entry) => entry.isLocked)) return;
      signal.removeEventListener("abort", check);
      channelTurnWaiters.delete(check);
      resolve();
    };
    channelTurnWaiters.add(check);
    signal.addEventListener("abort", check, { once: true });
    check();
  });
}

export function abortChannelTurns(): void {
  for (const [channelId, entry] of channelLocks) {
    abortChannelTurn(channelId, entry);
  }
}

function abortChannelTurn(channelId: string, entry: ChannelLockEntry): void {
  // The terminal stop path suppresses timeout notices and retries after owner cancellation.
  if (entry.isLocked) StreamOrchestrator.requestStop(channelId);
  const kill = entry.activeStreamKill;
  entry.activeStreamKill = null;
  entry.activeTurnAbortController?.abort();
  stopDiscordTypingKeepalive(channelId, entry, "shutdown");
  clearChannelProcessingQueue(channelId);
  try {
    kill?.(new Error("SDK_CALL_TIMEOUT: owner work cancelled"));
  } catch (error) {
    log.warn("Failed to abort a channel stream during shutdown", error);
  }
}
