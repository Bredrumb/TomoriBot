import { findProviderRequestDeniedError } from "@/utils/provider/providerUsage";
import type { StreamResult } from "@/types/provider/interfaces";
import type {
  StreamOrchestrator as IStreamOrchestrator,
  ProcessedChunk,
  ProviderError,
  StreamConfig,
  StreamContext,
  StreamProvider,
} from "@/types/stream/interfaces";
import {
  type StreamMetrics,
  type StreamState,
  type TextProcessingConfig,
  type TypingSimulationConfig,
  createDefaultStreamMetrics,
  createDefaultStreamState,
  createTypingSimulationConfig,
  VisibleDeliveryMode,
} from "@/types/stream/types";
import { StreamBufferFlusher } from "@/utils/discord/stream/bufferFlusher";
import { StreamErrorUi } from "@/utils/discord/stream/errorUi";
import { StreamMessageDelivery } from "@/utils/discord/stream/messageDelivery";
import { classifySendFailure, wasSendFailureLogged } from "@/utils/discord/stream/sendFailureCache";
import { StreamSegmentProcessor } from "@/utils/discord/stream/segmentProcessor";
import {
  cleanupOldStopRequests,
  clearStopRequest,
  deleteStopRequest,
  getStopReason,
  hasExternalStopRequest,
  hasStopRequest,
  INTERNAL_STOP_REQUESTER_IDS,
  isFollowUpRequest,
  isSilentSpeakerGuardStop,
  peekStopRequest,
  requestFollowUp,
  requestStop,
} from "@/utils/discord/stream/stopRequests";
import { isUserImpersonationStreamContext, StreamUiUpdater } from "@/utils/discord/stream/uiUpdater";
import { createStreamTextProcessingConfig } from "@/utils/discord/stream/textConfig";
import { normalizeProviderUsage } from "@/utils/text/tokenEstimate";
import { appendChunkThoughts, buildThoughtLogPayload, wasEmptyStreamResponse } from "@/utils/discord/stream/thoughtLog";
import { log } from "@/utils/misc/logger";
import { reportStreamProviderFailure } from "@/utils/provider/providerErrorMetrics";
import { isStreamInterruption } from "@/utils/provider/providerErrorClassification";

export class StreamOrchestrator implements IStreamOrchestrator {
  private readonly uiUpdater = new StreamUiUpdater({
    hasStopRequest: (channelId) => hasStopRequest(channelId),
    requestStop: (channelId, requesterId) => requestStop(channelId, requesterId),
    notifyStreamProgress: (context) => this.notifyStreamProgress(context),
  });

  private readonly delivery = new StreamMessageDelivery({
    hasStopRequest: (channelId) => hasStopRequest(channelId),
    uiUpdater: this.uiUpdater,
  });

  private readonly segmentProcessor = new StreamSegmentProcessor({
    delivery: this.delivery,
    requestStop: (channelId, requesterId) => requestStop(channelId, requesterId),
  });

  private readonly bufferFlusher = new StreamBufferFlusher({
    hasStopRequest: (channelId) => hasStopRequest(channelId),
    delivery: this.delivery,
    segmentProcessor: this.segmentProcessor,
  });

  private readonly errorUi = new StreamErrorUi();

  public static requestStop(channelId: string, requesterId?: string): boolean {
    return requestStop(channelId, requesterId);
  }

  public static hasStopRequest(channelId: string): boolean {
    return hasStopRequest(channelId);
  }

  public static clearStopRequest(channelId: string): void {
    clearStopRequest(channelId);
  }

  public static requestFollowUp(channelId: string, requesterId: string): boolean {
    return requestFollowUp(channelId, requesterId);
  }

  public static isFollowUpRequest(channelId: string): boolean {
    return isFollowUpRequest(channelId);
  }

  public static cleanupOldStopRequests(maxAgeMs?: number): void {
    cleanupOldStopRequests(maxAgeMs);
  }

  async streamToDiscord(provider: StreamProvider, config: StreamConfig, context: StreamContext): Promise<StreamResult> {
    if (context.providerProbe) return this.probeProvider(provider, config, context);
    log.section("Universal Stream Orchestrator Started");
    log.info(
      `Starting stream to channel ${context.channel.id} (server: ${"guild" in context.channel ? context.channel.guild.id : "DM"}) using provider: ${provider.getProviderInfo().name}`,
    );

    const result = await this.executeStream(provider, config, context);
    const isEmpty = context.suppressTextOutput
      ? !!context.spokenTextTap && !result.accumulatedText?.trim()
      : wasEmptyStreamResponse(result);
    // An empty prefix at the held ceiling is not an empty reply: rescheduling would regenerate the
    // same oversized output.
    if (
      result.status === "completed" &&
      !result.pendingResponse?.truncation &&
      !result.pendingResponse?.text.trim() &&
      isEmpty
    ) {
      log.info("Empty response detected. Returning empty_response status for retry at tomoriChat level.");
      return {
        ...result,
        status: "empty_response",
      };
    }

    return result;
  }

  private async probeProvider(
    provider: StreamProvider,
    config: StreamConfig,
    context: StreamContext,
  ): Promise<StreamResult> {
    let usage: StreamResult["usage"];
    let answered = false;
    let streamError: ProviderError | undefined;
    try {
      context.abortSignal?.throwIfAborted();
      for await (const raw of provider.startStream(config, context)) {
        context.abortSignal?.throwIfAborted();
        const chunk = provider.processChunk(raw);
        if (chunk.metadata?.usage) usage = normalizeProviderUsage(chunk.metadata.usage) ?? usage;
        if (chunk.type === "error" && chunk.error) {
          streamError = chunk.error;
          throw streamError;
        }
        if (chunk.type === "text" && chunk.content) context.providerProbe?.onText?.(chunk.content);
        if (chunk.type === "text" || chunk.type === "done") answered = true;
      }
      return { status: answered ? "completed" : "empty_response", usage };
    } catch (error) {
      const providerError = streamError ?? provider.handleProviderError(error);
      const denied = findProviderRequestDeniedError(error, context.usageContext);
      void reportStreamProviderFailure({
        providerError,
        providerName: provider.getProviderInfo().name,
        context,
        requestApiKey: config.apiKey,
        denied: denied !== null,
        surfaced: false,
      });
      return {
        status: "error",
        data: denied ?? error,
        usage,
        answeredBeforeStop: answered,
        providerFailureReported: true,
      };
    }
  }

  private async executeStream(
    provider: StreamProvider,
    config: StreamConfig,
    context: StreamContext,
  ): Promise<StreamResult & { messageSentCount?: number }> {
    const metrics = createDefaultStreamMetrics();
    const state = createDefaultStreamState();
    const textConfig = createStreamTextProcessingConfig(config, context);
    const typingConfig = createTypingSimulationConfig(config.humanizer);
    let terminalDoneMetadata: Record<string, unknown> | undefined;
    let lastError: Error | undefined;

    try {
      await this.segmentProcessor.prepareOutputPrefill(context, textConfig, state);

      const streamGenerator = provider.startStream(config, context);
      const preStreamStop = await this.tryResolvePreStreamStop(context);
      if (preStreamStop) {
        return preStreamStop;
      }

      for await (const rawChunk of streamGenerator) {
        const stopResult = await this.tryResolveLoopStop(state, config, context, textConfig, metrics);
        if (stopResult) {
          return stopResult;
        }

        if (context.abortSignal?.aborted) {
          log.warn(`Stream loop breaking due to external abort signal for channel ${context.channel.id}.`);
          return {
            status: "error",
            data: new Error("Stream aborted by SDK call timeout"),
            ...this.collectDeliveredOutput(state),
          };
        }

        this.notifyStreamProgress(context);
        metrics.totalChunks++;

        const processedChunk = provider.processChunk(rawChunk);
        appendChunkThoughts(state, processedChunk.thoughts);
        // Record the OpenRouter serving backend (first non-empty wins) for the thought log.
        if (processedChunk.servingProvider && !state.servingProvider) {
          state.servingProvider = processedChunk.servingProvider;
        }
        if (processedChunk.type === "done" && processedChunk.metadata) {
          terminalDoneMetadata = processedChunk.metadata;
        }
        // Capture usage from any chunk (latest non-null wins) because OpenAI trailing chunks and Anthropic
        // metadata can drop it from terminal done.
        if (processedChunk.metadata?.usage) {
          const normalizedUsage = normalizeProviderUsage(processedChunk.metadata.usage);
          if (normalizedUsage) {
            state.usage = normalizedUsage;
          }
        }

        const result = await this.handleProcessedChunk(
          processedChunk,
          provider,
          config,
          context,
          textConfig,
          typingConfig,
          state,
          metrics,
        );

        if (result.status !== "continue") {
          return result;
        }

        // Check delivery stops immediately after each chunk so we avoid awaiting one more provider chunk.
        const deliveryStopResult = await this.tryResolveLoopStop(state, config, context, textConfig, metrics);
        if (deliveryStopResult) {
          return deliveryStopResult;
        }
      }

      return await this.completeStreamAfterProviderEnd(
        state,
        config,
        textConfig,
        typingConfig,
        context,
        metrics,
        terminalDoneMetadata,
      );
    } catch (error) {
      lastError = error as Error;
      clearStopRequest(context.channel.id);
      const sendFailureReason = classifySendFailure(lastError);
      const orchestratorMetadata = {
        serverId: context.tomoriState.server_id,
        errorType: "StreamOrchestrator",
        metadata: {
          channelId: context.channel.id,
          provider: provider.getProviderInfo().name,
          ...(sendFailureReason ? { sendFailureReason } : {}),
        },
      };
      if (sendFailureReason || wasSendFailureLogged(lastError)) {
        log.warn(`Stream orchestrator failed: ${lastError.message}`, lastError, orchestratorMetadata, {
          redactValues: [config.apiKey],
        });
      } else {
        log.error(`Stream orchestrator failed: ${lastError.message}`, lastError, orchestratorMetadata, {
          redactValues: [config.apiKey],
        });
      }

      const deferredDenialNotice =
        findProviderRequestDeniedError(lastError, context.usageContext)?.deferNotice ?? false;
      if (
        !context.deliveryState?.unconfirmed &&
        !context.suppressUserErrors &&
        !deferredDenialNotice &&
        !isUserImpersonationStreamContext(context)
      ) {
        await this.errorUi.handleStreamError(lastError, context);
      } else {
        log.warn("Stream: Suppressing stream error embed", lastError, undefined, { redactValues: [config.apiKey] });
      }

      return { status: "error", data: lastError, ...this.collectDeliveredOutput(state) };
    }
  }

  private async tryResolvePreStreamStop(context: StreamContext): Promise<StreamResult | null> {
    if (!hasStopRequest(context.channel.id)) {
      return null;
    }

    if (isFollowUpRequest(context.channel.id)) {
      log.info(
        `Follow-up interrupt detected before stream started for channel ${context.channel.id}. Returning immediately.`,
      );
      deleteStopRequest(context.channel.id);
      return { status: "follow_up_interrupt" };
    }

    log.info(`Kill request detected before stream started for channel ${context.channel.id}. Aborting stream.`);
    const preStreamStopRequest = peekStopRequest(context.channel.id);
    const preStreamStopReason = getStopReason(preStreamStopRequest);
    clearStopRequest(context.channel.id);
    return { status: "stopped_by_user", stopReason: preStreamStopReason };
  }

  private async tryResolveLoopStop(
    state: StreamState,
    config: StreamConfig,
    context: StreamContext,
    textConfig: TextProcessingConfig,
    metrics: StreamMetrics,
  ): Promise<StreamResult | null> {
    if (!hasStopRequest(context.channel.id)) {
      return null;
    }

    if (isFollowUpRequest(context.channel.id)) {
      log.info(`Stream interrupted by follow-up message for channel ${context.channel.id}. Skipping buffer flush.`);
      deleteStopRequest(context.channel.id);
      return { status: "follow_up_interrupt", usage: state.usage };
    }

    log.info(`Stream loop breaking due to stop request for channel ${context.channel.id}.`);
    const stopRequest = peekStopRequest(context.channel.id);
    const stopReason = getStopReason(stopRequest);
    // Skip flushing on internal delivery stops because clearStopRequest runs first and a subsequent flush would
    // issue a rejected send that re-registers a sticky stop.
    const shouldSkipBufferFlush =
      context.holdResponseText ||
      stopRequest?.requesterId === "flush_limit" ||
      stopRequest?.requesterId === "speaker_guard" ||
      stopRequest?.requesterId === "channel_deleted" ||
      stopRequest?.requesterId === "missing_access" ||
      stopRequest?.requesterId === "send_message_limit";

    clearStopRequest(context.channel.id);
    if ((state.buffer.length > 0 || this.delivery.hasPendingAggregatedText(state)) && !shouldSkipBufferFlush) {
      await this.bufferFlusher.flushPendingBuffer(
        state,
        createStreamTextProcessingConfig(config, context),
        createTypingSimulationConfig(config.humanizer),
        context,
      );
    } else if (
      stopRequest?.requesterId === "speaker_guard" &&
      this.delivery.hasPendingAggregatedText(state) &&
      textConfig.visibleDeliveryMode === VisibleDeliveryMode.AGGREGATED_PHASE
    ) {
      await this.delivery.flushAggregatedTextBuffer(textConfig, context, state);
    } else if (shouldSkipBufferFlush) {
      log.info("Stream: Skipping buffer flush due to internal no-flush stop");
    }

    if (isSilentSpeakerGuardStop(stopRequest?.requesterId, state)) {
      log.warn("Stream: Silent speaker-guard stop produced no user-visible output; treating as empty response.");
      return { status: "empty_response", data: { emptyResponseReason: "speaker_guard" }, usage: state.usage };
    }

    // A held speaker-guard or ceiling stop leaves a valid prefix for review, the same text ordinary
    // streaming would already have sent before stopping.
    const completesHeldPrefix =
      context.holdResponseText && (stopReason === "speaker_guard" || stopReason === "pending_response_limit");
    // Return the full post-turn payload here because early loop exits otherwise drop delivered text, usage, and
    // sprite stats.
    return {
      status: completesHeldPrefix ? "completed" : "stopped_by_user",
      pendingResponse: completesHeldPrefix
        ? this.collectPendingResponse(state, textConfig, context, createTypingSimulationConfig(config.humanizer))
        : undefined,
      stopReason,
      accumulatedText: state.accumulatedText,
      firstMessageId: state.firstMessageId,
      detailsContent: state.detailsSegments.length > 0 ? state.detailsSegments.join("\n\n") : undefined,
      thoughtLog: buildThoughtLogPayload(state, Date.now() - metrics.startTime),
      spritesShown: state.spritesShown.length > 0 ? [...state.spritesShown] : undefined,
      usage: state.usage,
    };
  }

  private async handleProcessedChunk(
    chunk: ProcessedChunk,
    provider: StreamProvider,
    config: StreamConfig,
    context: StreamContext,
    textConfig: TextProcessingConfig,
    typingConfig: TypingSimulationConfig,
    state: StreamState,
    metrics: StreamMetrics,
  ): Promise<StreamResult | { status: "continue" }> {
    switch (chunk.type) {
      case "error":
        return await this.handleChunkError(chunk, provider, config, context, textConfig, typingConfig, state);
      case "function_call":
        if (chunk.functionCall) {
          if (state.buffer.length > 0 || this.delivery.hasPendingAggregatedText(state)) {
            await this.bufferFlusher.flushPendingBuffer(state, textConfig, typingConfig, context, true);
            if (hasStopRequest(context.channel.id)) {
              const stopped = await this.tryResolveLoopStop(state, config, context, textConfig, metrics);
              if (stopped) return stopped;
            }
          }
          return {
            status: "function_call",
            data: chunk.functionCall,
            pendingResponse: this.collectPendingResponse(state, textConfig, context, typingConfig),
            accumulatedText: state.accumulatedText,
            firstMessageId: state.firstMessageId,
            detailsContent: state.detailsSegments.length > 0 ? state.detailsSegments.join("\n\n") : undefined,
            thoughtLog: buildThoughtLogPayload(state, Date.now() - metrics.startTime),
            spritesShown: state.spritesShown.length > 0 ? [...state.spritesShown] : undefined,
            usage: state.usage,
          };
        }
        break;
      case "text":
        if (chunk.content) {
          await this.bufferFlusher.processTextChunk(
            chunk.content,
            config,
            context,
            textConfig,
            typingConfig,
            state,
            metrics,
          );
        }
        break;
      case "done": {
        const terminalFinishReason =
          typeof chunk.metadata?.finishReason === "string" ? chunk.metadata.finishReason : null;
        if (terminalFinishReason === "length") {
          log.warn(
            `Stream ended with finish_reason=length (output token cap). messageSentCount=${state.messageSentCount}, bufferChars=${state.buffer.length}, accumulatedChars=${state.accumulatedText.length}`,
          );
        }
        break;
      }
    }

    return { status: "continue" };
  }

  private async handleChunkError(
    chunk: ProcessedChunk,
    provider: StreamProvider,
    config: StreamConfig,
    context: StreamContext,
    textConfig: TextProcessingConfig,
    typingConfig: TypingSimulationConfig,
    state: StreamState,
  ): Promise<StreamResult | { status: "continue" }> {
    if (!chunk.error) {
      return { status: "continue" };
    }

    const suppressed =
      context.suppressUserErrors === true ||
      (context.retryStreamInterruption === true && isStreamInterruption(chunk.error));
    // A suppressed error may be retried by an attempt that continues the delivered text, so flushing
    // an unfinished clause here would post a fragment the continuation then repeats.
    if (!suppressed && (state.buffer.length > 0 || this.delivery.hasPendingAggregatedText(state))) {
      log.info(
        `Stream: Flushing ${state.buffer.length} chars of buffered text before error handling` +
          `${this.delivery.hasPendingAggregatedText(state) ? ` (queued aggregate: ${state.pendingAggregatedText.length})` : ""}`,
      );
      await this.bufferFlusher.flushPendingBuffer(state, textConfig, typingConfig, context);
      if (hasStopRequest(context.channel.id)) {
        return {
          status: "stopped_by_user",
          stopReason: getStopReason(peekStopRequest(context.channel.id)),
        };
      }
    }

    const denied = findProviderRequestDeniedError(chunk.error, context.usageContext);
    const surfaced = !suppressed && !denied?.deferNotice && !isUserImpersonationStreamContext(context);
    // Not awaited: an incident record persists to the database, and an unacknowledged
    // initialInteraction must still be replied to within Discord's window.
    void reportStreamProviderFailure({
      providerError: chunk.error,
      providerName: provider.getProviderInfo().name,
      context,
      requestApiKey: config.apiKey,
      denied: denied !== null,
      surfaced,
    });
    if (surfaced) {
      await this.errorUi.handleProviderError(chunk.error, provider, context, config.apiKey);
    }
    return { status: "error", data: chunk.error, providerFailureReported: true, ...this.collectDeliveredOutput(state) };
  }

  // Error results include already-posted output so the next retry attempt continues from it instead of regenerating.
  private collectDeliveredOutput(
    state: StreamState,
  ): Pick<StreamResult, "accumulatedText" | "detailsContent" | "spritesShown" | "usage"> {
    return {
      accumulatedText: state.accumulatedText,
      detailsContent: state.detailsSegments.length > 0 ? state.detailsSegments.join("\n\n") : undefined,
      spritesShown: state.spritesShown.length > 0 ? [...state.spritesShown] : undefined,
      usage: state.usage,
    };
  }

  private async completeStreamAfterProviderEnd(
    state: StreamState,
    config: StreamConfig,
    textConfig: TextProcessingConfig,
    typingConfig: TypingSimulationConfig,
    context: StreamContext,
    metrics: StreamMetrics,
    terminalDoneMetadata: Record<string, unknown> | undefined,
  ): Promise<StreamResult & { messageSentCount?: number }> {
    if (hasExternalStopRequest(context.channel.id)) {
      const stopped = await this.tryResolveLoopStop(state, config, context, textConfig, metrics);
      if (stopped) return stopped;
    }
    await this.bufferFlusher.flushFinalBuffer(state, textConfig, typingConfig, context);
    if (hasExternalStopRequest(context.channel.id)) {
      const stopped = await this.tryResolveLoopStop(state, config, context, textConfig, metrics);
      if (stopped) return stopped;
    }
    // Clear internal stop IDs tripped by flushFinalBuffer so they cannot abort the next stream.
    if (INTERNAL_STOP_REQUESTER_IDS.has(peekStopRequest(context.channel.id)?.requesterId ?? "")) {
      clearStopRequest(context.channel.id);
    }

    metrics.endTime = Date.now();
    log.success(
      `Stream to channel ${context.channel.id} completed. Messages sent: ${state.messageSentCount}, Duration: ${metrics.endTime - metrics.startTime}ms`,
    );

    return {
      status: "completed",
      pendingResponse: this.collectPendingResponse(state, textConfig, context, typingConfig),
      messageSentCount: state.messageSentCount,

      accumulatedText: state.accumulatedText,
      firstMessageId: state.firstMessageId,
      detailsContent: state.detailsSegments.length > 0 ? state.detailsSegments.join("\n\n") : undefined,
      thoughtLog: buildThoughtLogPayload(state, metrics.endTime - metrics.startTime),
      data: terminalDoneMetadata,
      spritesShown: state.spritesShown.length > 0 ? [...state.spritesShown] : undefined,
      usage: state.usage,
    };
  }

  private collectPendingResponse(
    collected: StreamState,
    textConfig: TextProcessingConfig,
    context: StreamContext,
    typingConfig: TypingSimulationConfig,
  ): StreamResult["pendingResponse"] {
    if (!context.holdResponseText) return undefined;
    const segments = collected.pendingResponseSegments ?? [];
    let consumed = false;
    return {
      text: collected.pendingResponseText ?? "",
      retainedBytes: collected.pendingResponseBytes ?? 0,
      segments: segments.length,
      truncation: collected.pendingResponseTruncation,
      deliver: async (abortSignal) => {
        if (consumed) return { status: "completed" };
        consumed = true;
        const state = createDefaultStreamState();
        const deliveryContext = { ...context, holdResponseText: false, abortSignal };
        await this.segmentProcessor.prepareOutputPrefill(deliveryContext, textConfig, state);
        for (const segment of segments) {
          if (abortSignal?.aborted || hasStopRequest(context.channel.id)) break;
          state.isInsideCodeBlock = segment.codeBlock;
          await this.segmentProcessor.sendBufferSegment(
            segment.text,
            segment.boundary,
            textConfig,
            typingConfig,
            deliveryContext,
            state,
          );
        }
        // The reviewed prefix remains deliverable when replay reaches the same foreign-speaker boundary.
        const replayStop = peekStopRequest(context.channel.id);
        if (replayStop?.requesterId === "speaker_guard") clearStopRequest(context.channel.id);
        if (!abortSignal?.aborted && !hasStopRequest(context.channel.id)) {
          await this.segmentProcessor.flushHeldOrphanPunctuation(
            "final",
            textConfig,
            typingConfig,
            deliveryContext,
            state,
          );
          if (textConfig.visibleDeliveryMode === VisibleDeliveryMode.AGGREGATED_PHASE) {
            await this.delivery.flushAggregatedTextBuffer(textConfig, deliveryContext, state);
          }
        }
        const stop = peekStopRequest(context.channel.id);
        const status = abortSignal?.aborted || stop ? "stopped_by_user" : "completed";
        const stopReason = stop ? getStopReason(stop) : undefined;
        if (stop && INTERNAL_STOP_REQUESTER_IDS.has(stop.requesterId)) clearStopRequest(context.channel.id);
        return {
          status,
          stopReason,
          accumulatedText: state.accumulatedText,
          firstMessageId: state.firstMessageId,
          spritesShown: state.spritesShown.length ? state.spritesShown : undefined,
        };
      },
    };
  }

  private notifyStreamProgress(context: StreamContext): void {
    context.onStreamProgress?.();
  }
}
