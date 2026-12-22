import { MessageType, type Client, type Message } from "discord.js";
import { evaluateChatAdmission, handleChatDisposition, normalizeChatInvocation } from "@/utils/chat/admission";
import {
  clearChannelProcessingQueue,
  clearQueuedNudgeWork,
  getChannelTurnAbortSignal,
  isChannelProcessingLocked,
  type QueuedMessage,
  requestChannelTyping,
  runWithChannelLock,
  suppressNextSelfReply,
} from "@/utils/chat/channelQueue";
import { buildChatTurnContext } from "@/utils/chat/contextPipeline";
import {
  recordChatDiagnostic,
  runWithChatDiagnostic,
  runWithChatDiagnosticStage,
  sourceOf,
} from "@/utils/chat/diagnosticTimeline";
import { createChatLatencyInvocation, measureChatTurnStage, runWithChatTurnLatency } from "@/utils/chat/turnLatency";
import { runGenerationTurn } from "@/utils/chat/generationTurn";
import type {
  ChatAdmissionDisposition,
  ChatIncoming,
  NonRunnableChatAdmission,
  TomoriChatInput,
} from "@/utils/chat/types";
import { installUserImpersonationCompletion } from "@/utils/chat/userImpersonationCompletion";
import { enrichErrorContext, runWithErrorContext } from "@/utils/misc/errorContextStore";
import {
  isDeliveredTurnResult,
  runPostTurnEffects,
  shouldRetryEmptyResponse,
  writeShortTermMemory,
} from "@/utils/chat/postTurnEffects";
import { createChatResponseSink } from "@/utils/chat/responseEmitter";
import { recordReunionPresence } from "@/utils/chat/reunionPresence";
import { shouldBotReply } from "@/utils/chat/replyDecision";
import { releaseTextQuotaForTrigger } from "@/utils/chat/textQuotaState";
import {
  observeReplyControlMessage,
  offerFastRegeneration,
  prepareFastRegeneration,
} from "@/utils/discord/fastRegeneration";
import { isReplyControlMessage } from "@/utils/discord/replyControlMessage";
import { planChatTurns } from "@/utils/chat/turnPlanner";
import { clearTextLookupResults } from "@/utils/chat/recentLookupResults";
import { isRefreshMarkerEmbed } from "@/utils/discord/embedDetection";

export { clearChannelProcessingQueue, isChannelProcessingLocked, shouldBotReply, suppressNextSelfReply };

// Only event registration belongs in this directory because the shallow event dispatcher auto-registers every file
// here as a messageCreate handler.
export async function tomoriChat(input: TomoriChatInput): Promise<ChatAdmissionDisposition> {
  const startedAt = performance.now();
  const receivedAt = Date.now();
  const incoming = normalizeChatInvocation(input);
  const latencyInvocation = createChatLatencyInvocation(
    incoming.isManuallyTriggered ? null : incoming.message.createdTimestamp,
    sourceOf(incoming).source,
    startedAt,
    receivedAt,
  );
  const userImpersonationCompletion = installUserImpersonationCompletion(incoming);

  const runTurn = async () => {
    try {
      return await runAdmittedChatTurn(incoming, latencyInvocation);
    } finally {
      if (incoming.manualStreamingContextOverrides?.abortSignal?.aborted) {
        await releaseTextQuotaForTrigger(incoming.textQuotaTriggerKey ?? incoming.message.id);
      }
    }
  };
  const disposition = await runWithErrorContext(
    {
      source: "chat",
      userDiscId: incoming.message.author.id,
      serverDiscId: incoming.message.guildId,
      channelDiscId: incoming.message.channelId,
    },
    () =>
      incoming.manualStreamingContextOverrides?.spokenTurn?.waitForCommit
        ? runTurn()
        : runWithChatDiagnostic(incoming, runTurn),
  );

  // Wait for impersonation completion so non-throwing error/timeout dispositions and queued turns remain attached to
  // the slash interaction.
  if (userImpersonationCompletion) {
    await userImpersonationCompletion;
  }

  return disposition;
}

async function runAdmittedChatTurn(
  incoming: ChatIncoming,
  latencyInvocation: ReturnType<typeof createChatLatencyInvocation>,
): Promise<ChatAdmissionDisposition> {
  const voiceSignal = incoming.manualStreamingContextOverrides?.abortSignal;
  if (voiceSignal?.aborted) {
    await incoming.onQueueDiscard?.("admission_rejected");
    return "ignore";
  }
  const admissionStartedAt = performance.now();
  const admission = await evaluateChatAdmission(incoming);
  const admissionMs = performance.now() - admissionStartedAt;
  recordChatDiagnostic({ kind: "admission", disposition: admission.disposition });

  const isNudgeTurn = Boolean(incoming.naturalNudge);
  const finishWithoutTurn = async (admission: NonRunnableChatAdmission) => {
    // The queue only advances when a lock is released, so a rejected nudge turn would strand the rest.
    if (isNudgeTurn) clearQueuedNudgeWork(incoming.message.channelId);
    await handleChatDisposition(admission);
    // Queued turns copy callbacks into QueuedMessage and settle later, so only non-queued rejections fire
    // onQueueDiscard.
    if (admission.disposition !== "queued") {
      await incoming.onQueueDiscard?.("admission_rejected");
    }
    recordChatDiagnostic({ kind: "invocation_finished", disposition: admission.disposition });
    return admission.disposition;
  };
  if (admission.disposition !== "run") return finishWithoutTurn(admission);

  // Admission is where the Discord snowflakes become database rows, so upgrade the ambient
  // identity here: everything downstream (providers, tools, humanizer) logs with real IDs.
  enrichErrorContext({
    serverId: admission.tomoriState?.server_id,
    personaId: admission.tomoriState?.persona_id,
    userId: admission.userRow?.user_id,
    userDiscId: admission.userDiscId,
  });

  const replyControls = await runWithChannelLock(
    admission,
    async (lockedTurn) => {
      const turnSignal = getChannelTurnAbortSignal(lockedTurn.channelId);
      const planStartedAt = performance.now();
      const turnPlan = await planChatTurns(lockedTurn);
      const planMs = performance.now() - planStartedAt;
      recordChatDiagnostic({ kind: "turns_planned", count: turnPlan.turns.length });
      let generationResultCount = 0;
      let nudgeContinues = false;
      let offerLatestReplyControls: (() => Promise<void>) | undefined;

      if (turnPlan.turns.length > 0) {
        try {
          for (const turn of turnPlan.turns) {
            const spokenTurn = incoming.manualStreamingContextOverrides?.spokenTurn;
            if (spokenTurn && !spokenTurn.waitForCommit && !(await spokenTurn.admit())) {
              await releaseTextQuotaForTrigger(turn.textQuotaTriggerKey);
              continue;
            }
            if (incoming.fastRegeneration) {
              const preparation = await prepareFastRegeneration(turn, incoming.fastRegeneration);
              if (preparation !== "ready") {
                await releaseTextQuotaForTrigger(turn.textQuotaTriggerKey);
                incoming.fastRegeneration.onDecline?.(preparation);
                continue;
              }
            }
            await runWithChatTurnLatency(latencyInvocation, admissionMs, planMs, async () => {
              const deferTyping = incoming.shouldSurfaceUserErrors === false;
              const typingPromise =
                !deferTyping && turn === turnPlan.turns[0]
                  ? requestChannelTyping(lockedTurn.channelId, "eager", turnSignal)
                  : undefined;
              recordChatDiagnostic({ kind: "turn_started", ordinal: turn.personaIndex + 1, total: turn.totalPersonas });
              if (deferTyping) recordChatDiagnostic({ kind: "typing_deferred" });
              const [context] = await Promise.all([
                measureChatTurnStage("context_ms", () => buildChatTurnContext(turn)),
                typingPromise,
              ]);
              const releaseTurnClaims = async () => {
                await recordReunionPresence(context.reunionPresence, {
                  status: "skipped",
                  streamResults: [],
                  personaResponses: [],
                });
                await releaseTextQuotaForTrigger(turn.textQuotaTriggerKey);
              };
              if (voiceSignal?.aborted) {
                await releaseTurnClaims();
                return;
              }
              if (deferTyping && !spokenTurn?.waitForCommit) {
                context.streamingContext.requestTyping = async (reason) => {
                  if (!voiceSignal?.aborted) await requestChannelTyping(lockedTurn.channelId, reason, turnSignal);
                };
              }
              const responseSink = createChatResponseSink(context);
              const result = await runWithChatDiagnosticStage({ turn: turn.personaIndex + 1 }, () =>
                runGenerationTurn(context, responseSink),
              );
              const listened = spokenTurn?.finishListening && (await spokenTurn.finishListening());
              const committed = listened || (await (spokenTurn?.waitForCommit?.() ?? true));
              if (listened) result.status = "skipped";
              if (!committed || voiceSignal?.aborted) {
                if (committed && spokenTurn) void writeShortTermMemory(context, result);
                await releaseTurnClaims();
                return;
              }
              recordChatDiagnostic({
                kind: "turn_finished",
                status: result.status,
                responseCount: result.personaResponses.length,
              });
              const willRetryEmptyResponse = shouldRetryEmptyResponse(
                context.turn.lockedTurn.admission.incoming,
                result,
              );

              await runPostTurnEffects(context, result);
              if (context.streamingContext?.deliveredMessageRefs?.length) {
                offerLatestReplyControls = () => offerFastRegeneration(context, result);
              }
              generationResultCount++;
              // A pending retry decides for itself, because clearing here would drop nudge turns the retry could still save.
              nudgeContinues ||= willRetryEmptyResponse || isDeliveredTurnResult(result);

              if (!willRetryEmptyResponse) {
                await incoming.onGenerationResult?.(result, context.streamingContext.deliveryReceipts);
              }
            });
          }
        } catch (error) {
          // A throw between planning and settlement must not leave a reserved text unit held.
          for (const turn of turnPlan.turns) {
            await releaseTextQuotaForTrigger(turn.textQuotaTriggerKey);
          }
          throw error;
        }
      }

      // Before the lock releases, so the next speaker never answers a turn that posted nothing.
      if (isNudgeTurn && !nudgeContinues) {
        clearQueuedNudgeWork(lockedTurn.channelId);
      }

      if (generationResultCount === 0) {
        await incoming.onGenerationResult?.({
          status: "skipped",
          streamResults: [],
          personaResponses: [],
        });
      }
      return { publication: offerLatestReplyControls?.() };
    },
    {
      processQueuedMessage: (queued: QueuedMessage) =>
        tomoriChat({
          client: incoming.client,
          message: queued.message,
          isFromQueue: true,
          isManuallyTriggered: queued.isManuallyTriggered,
          forceReason: queued.forceReason,
          reasoningQuery: queued.reasoningQuery,
          llmOverrideCodename: queued.llmOverrideCodename,
          llmOverrideProvider: queued.llmOverrideProvider,
          reminderRecipientID: queued.reminderRecipientID,
          reminderData: queued.reminderData,
          selectedPersonaId: queued.selectedPersonaId,
          triggeredPersonaIds: queued.triggeredPersonaIds,
          personaAnsweredInVoiceId: queued.personaAnsweredInVoiceId,
          isPersonaJob: queued.isPersonaJob,
          isUserImpersonation: queued.isUserImpersonation,
          impersonatedUserId: queued.impersonatedUserId,
          replyAsPersona: queued.replyAsPersona,
          textQuotaSource: queued.textQuotaSource,
          textQuotaTriggerKey: queued.textQuotaTriggerKey,
          textQuotaUserDiscId: queued.textQuotaUserDiscId,
          manualSystemPrompt: queued.manualSystemPrompt,
          manualSkill: queued.manualSkill,
          manualPrefill: queued.manualPrefill,
          shouldSurfaceUserErrors: queued.shouldSurfaceUserErrors,
          injectedContextItems: queued.injectedContextItems,
          forcedMentions: queued.forcedMentions,
          manualTriggerInvoker: queued.manualTriggerInvoker,
          systemTriggerIdentity: queued.systemTriggerIdentity,
          borrowsTriggerMessage: queued.borrowsTriggerMessage,
          suppressSelfReply: queued.suppressSelfReply,
          restartsPersonaChain: queued.restartsPersonaChain,
          manualStreamingContextOverrides: queued.manualStreamingContextOverrides,
          sceneTurn: queued.sceneTurn,
          naturalNudge: queued.naturalNudge,
          conditioningInteraction: queued.conditioningInteraction,
          nudgeSceneCatcherPersonaId: queued.nudgeSceneCatcherPersonaId,
          autochatCounterSnapshot: queued.autochatCounterSnapshot,
          onGenerationResult: queued.onGenerationResult,
          onQueueDiscard: queued.onQueueDiscard,
        }).then(() => {}),
    },
  );

  if (replyControls && "disposition" in replyControls) return finishWithoutTurn(replyControls);
  await replyControls?.publication;
  recordChatDiagnostic({ kind: "invocation_finished", disposition: "run" });
  return "run";
}

export default async function messageCreateHandler(client: Client, message: Message): Promise<void> {
  if (message.embeds.some(isRefreshMarkerEmbed)) clearTextLookupResults(message.channelId);
  if (isReplyControlMessage(message, client.user?.id)) return;
  observeReplyControlMessage(message);
  // Discord's ChannelPinnedMessage carries a context messageReference rather than a conversational reply, so skip it
  // before triggering.
  if (message.type === MessageType.ChannelPinnedMessage) {
    return;
  }

  await tomoriChat({ client, message, isFromQueue: false });
}
