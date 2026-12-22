import * as retention from "@/utils/db/repositories/ApiKeyRetentionRepository";
import { stubAllShardOwnership } from "../../helpers/shardOwnership";
stubAllShardOwnership();
import { REST } from "discord.js";
import { RESPONSE_REVIEW_ITEM_VALUES } from "@/constants/responseReview";
import type { z } from "zod";
import { llmModelRepo, llmProviderRepo } from "@/utils/db/repositories";
import * as capabilityResolver from "@/utils/provider/providerCapabilityResolver";
import * as crypto from "@/utils/security/crypto";
import * as ruleChecks from "@/utils/chat/responseRuleCheck";
import { charsToTokensText } from "@/utils/text/tokenEstimate";
import { savedProviderConfigSchema } from "@/types/db/schema";
import { log } from "@/utils/misc/logger";
import { requestFollowUp, deleteStopRequest } from "@/utils/discord/stream/stopRequests";
import {
  buildReviewerPacket,
  renderReviewerPrompt,
  createResponseReviewState,
  draftReviewResultSchema,
  reviewResponseCandidate,
  MAX_TOOL_REVIEWS,
  MAX_TOOL_CORRECTIONS,
  toolRequestIdentity,
} from "@/utils/chat/responseReview";
import type { ProviderStructuredJsonRequest } from "@/types/provider/featureInterfaces";
import { ContextItemTag } from "@/types/misc/context";
import { beforeEach, describe, expect, it, mock, spyOn } from "bun:test";
// Link-time captures keep real namespaces before mock.module runs so full-surface spreads cannot break
// transitive linking in later files.
import * as realDeliberateToolMode from "@/utils/tools/deliberateToolMode";
import * as realToolRegistry from "@/tools/toolRegistry";
import * as realChannelQueue from "@/utils/chat/channelQueue";
import * as realContextAnnotations from "@/utils/chat/contextAnnotations";
import * as realEmbedHelper from "@/utils/discord/embedHelper";
import * as realStreamOrchestrator from "@/utils/discord/streamOrchestrator";
import * as realToolProgressNotice from "@/utils/discord/toolProgressNotice";
import * as realProviderInfoRegistry from "@/utils/provider/providerInfoRegistry";
import { createScopedModuleMocker, overrideMembers, stubLogMembers } from "../../helpers/mockSurface";
import { createLlmRow, createPersona, createSpokenTurn } from "../../helpers/fixtures";
import type { Sticker } from "discord.js";
import type { LLMProvider, ProviderConfig, StreamResult } from "@/types/provider/interfaces";
import type { StandardEmbedOptions } from "@/types/discord/embed";
import type { StructuredContextItem } from "@/types/misc/context";
import type { ChatTurnContext, ToolHistoryEntry } from "@/utils/chat/types";
import type { ResponseReviewState } from "@/utils/chat/responseReview";
import type { PendingStreamResponse } from "@/types/stream/pendingResponse";
import type { TomoriState } from "@/types/db/schema";
import type { ToolContext, ToolResult } from "@/types/tool/interfaces";
import type { ToolLoopParams } from "@/utils/chat/toolLoop";
import { createExpressionDeliveryState } from "@/utils/chat/expressionDelivery";
import { createProviderToolFailure } from "@/utils/provider/providerToolFailure";
import { notifyProviderToolFailure, ProviderRequestDeniedError } from "@/utils/provider/providerUsage";
import { initializeLocalizer } from "@/utils/text/localizer";
import { localizedCopy } from "../../helpers/localeCases";

let toolExecuteCalls: Array<{
  name: string;
  args: Record<string, unknown>;
  usageContext?: ToolContext["usageContext"];
  memoryEmbeddingResolved?: boolean;
}> = [];
let toolExecuteQueue: ToolResult[] = [];
let requiresFollowUp = false;
let requiresFollowUpCalls: Array<{ name: string; serverId?: number }> = [];
let hasStopRequest = false;
let isFollowUpRequest = false;
let clearStopRequestCalls = 0;
let standardEmbedCalls: StandardEmbedOptions[] = [];
let hiddenToolNotices: string[] = [];
let hiddenToolNoticeColors: unknown[] = [];
let activeStreamKill: ((reason: Error) => void) | null = null;
let turnAbortSignal: AbortSignal | undefined;
let onStopCheck: (() => void) | null = null;

// Module mocks: all must appear before the first lazy import of toolLoop.ts

const scopedMock = createScopedModuleMocker(mock, {
  "@/utils/db/repositories/ApiKeyRetentionRepository": retention,
  "@/utils/discord/embedHelper": realEmbedHelper,
  "@/utils/discord/toolProgressNotice": realToolProgressNotice,
  "@/utils/discord/streamOrchestrator": realStreamOrchestrator,
  "@/utils/provider/providerInfoRegistry": realProviderInfoRegistry,
  "@/utils/tools/deliberateToolMode": realDeliberateToolMode,
  "@/utils/chat/channelQueue": realChannelQueue,
  "@/utils/chat/contextAnnotations": realContextAnnotations,
  "@/tools/toolRegistry": realToolRegistry,
});

scopedMock.module("@/utils/db/repositories/ApiKeyRetentionRepository", () => ({
  ...retention,
  loadCredentialActivityReferences: async () => [],
}));

stubLogMembers({
  error: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  success: () => undefined,
  section: () => undefined,
});

scopedMock.module("@/utils/discord/embedHelper", () => ({
  ...realEmbedHelper,
  sendStandardEmbed: async (_channel: unknown, _locale: string, options: StandardEmbedOptions) => {
    standardEmbedCalls.push(options);
  },
}));

scopedMock.module("@/utils/discord/toolProgressNotice", () => ({
  ...realToolProgressNotice,
  routeHiddenToolNotice: async (_context: unknown, embed: { description?: string; color?: unknown }) => {
    hiddenToolNotices.push(embed.description ?? "");
    hiddenToolNoticeColors.push(embed.color);
  },
}));

scopedMock.module("@/utils/discord/streamOrchestrator", () => ({
  ...realStreamOrchestrator,
  // Statics are non-enumerable, so a spread would drop the whole class surface.
  StreamOrchestrator: overrideMembers(realStreamOrchestrator.StreamOrchestrator, {
    hasStopRequest: (_channelId: string) => {
      onStopCheck?.();
      return hasStopRequest;
    },
    isFollowUpRequest: (_channelId: string) => isFollowUpRequest,
    clearStopRequest: (_channelId: string) => {
      clearStopRequestCalls += 1;
      hasStopRequest = false;
    },
  }),
}));

scopedMock.module("@/utils/provider/providerInfoRegistry", () => ({
  ...realProviderInfoRegistry,
  providerUsesApiFamily: (providerName: string, apiFamily: string) => {
    const families: Record<string, string> = {
      google: "google-genai",
      novelai: "novelai",
      openrouter: "openai-compatible",
    };
    return families[providerName.toLowerCase()] === apiFamily;
  },
}));

// Pass through the link-time namespace because toolLoop reads deliberate-mode data from context and a stub
// would leak into later files.
scopedMock.module("@/utils/tools/deliberateToolMode", () => ({ ...realDeliberateToolMode }));

scopedMock.module("@/utils/chat/channelQueue", () => ({
  ...realChannelQueue,
  channelLocks: new Map(),
  setChannelStreamKill: (_channelId: string, kill: ((reason: Error) => void) | null) => {
    activeStreamKill = kill;
  },
  setChannelToolCallChainActive: () => undefined,
  getChannelTurnAbortSignal: () => turnAbortSignal,
  incrementChannelFollowUpCount: () => undefined,
  resetChannelFollowUpCount: () => undefined,
}));

// Spread realContextAnnotations so unstubbed exports like formatInlineSystemContent still work in later files.
scopedMock.module("@/utils/chat/contextAnnotations", () => ({
  ...realContextAnnotations,
  annotateRecentMessageMetadataInContext: () => ({ annotatedCount: 0, patchedReplyReferenceCount: 0 }),
}));

scopedMock.module("@/tools/toolRegistry", () => ({
  ...realToolRegistry,
  // A class instance: its methods live on the prototype, so delegate rather
  // than spread or the remaining registry methods vanish for later files.
  ToolRegistry: overrideMembers(realToolRegistry.ToolRegistry, {
    executeTool: async (name: string, args: Record<string, unknown>, context: ToolContext, onStart?: () => void) => {
      onStart?.();
      toolExecuteCalls.push({
        name,
        args,
        usageContext: context.usageContext,
        ...(context.memoryEmbeddingResolved === undefined
          ? {}
          : { memoryEmbeddingResolved: context.memoryEmbeddingResolved }),
      });
      const next = toolExecuteQueue.shift();
      return next ?? { success: true, data: { result: "ok" } };
    },
    requiresFollowUp: async (name: string, serverId?: number) => {
      requiresFollowUpCalls.push({ name, serverId });
      return requiresFollowUp;
    },
  }),
}));

function makeTomoriState(): TomoriState {
  return createPersona({
    persona_id: 42,
    persona_lineage_id: 420,
    persona_nickname: "TestBot",
    llm: createLlmRow({
      llm_codename: "test-model",
      has_tools: true,
      sees_images: false,
      sees_videos: false,
      sees_youtube: false,
      supports_structoutput: false,
    }),
    config: {
      // Schema requires api_key as bytes even when the loop reads its credential from providerConfig.
      api_key: Buffer.from("test-key"),
      llm_temperature: 0.7,
    },
  });
}

function makeContext(): ChatTurnContext {
  const channel = { id: "ch_test" };
  const tomoriState = makeTomoriState();
  return {
    channel,
    client: {},
    guild: null,
    locale: "en-US",
    message: { id: "msg_1", channel },
    contextItems: [],
    simplifiedMessages: [],
    reactedMessages: [],
    messageIdMap: new Map(),
    emojiStrings: [],
    loadedEmojis: null,
    loadedStickers: null,
    channelName: "test-channel",
    channelDescription: null,
    serverDiscId: "server_1",
    serverName: "Test Server",
    serverDescription: null,
    userDiscId: "user_1",
    triggererName: "TestUser",
    textCredentialSource: "server",
    personalRoutingUserId: null,
    personalTextProvider: null,
    shouldApplyTextQuota: false,
    textQuotaTriggerKey: "turn_1",
    textQuotaState: null,
    shouldSurfaceUserErrors: false,
    isDMChannel: false,
    isFromQueue: true,
    isPersonaJob: false,
    isSelfMessage: false,
    isUserImpersonation: false,
    allPersonas: [],
    currentPersona: tomoriState,
    tomoriState,
    requestSnapshot: {},
    streamingContext: { disableYouTubeProcessing: false },
    deliberateToolModeActive: false,
    deliberateToolContextTurns: 0,
    deliberateToolTriggerMatchByToolName: new Map(),
    expressionDelivery: createExpressionDeliveryState(),
    responseTarget: undefined,
    turn: {
      mainPersona: null,
      persona: tomoriState,
      lockedTurn: {
        channelId: "ch_test",
        admission: { incoming: { retryCount: 0 } },
        lockedAt: Date.now(),
        queueDepth: 0,
        skipLock: false,
      },
    },
  } as unknown as ChatTurnContext;
}

function makeStickerContext(events: string[]): ChatTurnContext {
  const context = makeContext();
  const send = async () => {
    events.push("send");
    return { id: "900000000000000001", channelId: "ch_test", webhookId: null, author: { username: "Bot" } };
  };
  context.channel = {
    id: "ch_test",
    send,
    client: { rest: new REST() },
    isThread: () => false,
  } as unknown as ChatTurnContext["channel"];
  context.message = { id: "msg_1", channel: context.channel, reply: send } as unknown as ChatTurnContext["message"];
  context.guild = { id: "guild_1" } as unknown as ChatTurnContext["guild"];
  context.client = { user: null } as unknown as ChatTurnContext["client"];
  return context;
}

function makeProviderConfig(): ProviderConfig {
  return { model: "test-model", apiKey: "test-key", temperature: 0.7 };
}

function makeFunctionCallResult(
  name: string,
  args: Record<string, unknown> = {},
  accumulatedText?: string,
): StreamResult {
  return { status: "function_call", data: { name, args }, accumulatedText };
}

function makeProvider(
  results: StreamResult[],
  providerName = "test-provider",
  simulateBufferedTextParts = false,
): {
  provider: LLMProvider;
  capturedHistories: Array<unknown[]>;
  capturedContexts: unknown[];
  capturedModelParts: Array<Array<Record<string, unknown>>>;
} {
  const capturedHistories: Array<unknown[]> = [];
  const capturedContexts: unknown[] = [];
  const capturedModelParts: Array<Array<Record<string, unknown>>> = [];
  const queue = [...results];

  const provider = {
    getInfo: () => ({
      name: providerName,
      displayName: "Test Provider",
      supportedModels: ["test-model"],
      requiresApiKey: false,
      supportsStreaming: true,
      supportsFunctionCalling: true,
      supportsImages: false,
      supportsVideos: false,
      apiFamily: "openai-compatible",
      supportedParams: [],
      featureSupport: {
        imageGeneration: "none",
        videoGeneration: "none",
        embeddings: false,
        structuredOutput: false,
        presetGeneration: false,
        expressionInitialization: false,
        liveTokenCounting: false,
        conversationCompaction: false,
        historyExtraction: false,
      },
    }),
    streamToDiscord: async (
      _ch: unknown,
      _cl: unknown,
      _ts: unknown,
      _cfg: unknown,
      _ctx: unknown,
      modelPartsInput: unknown,
      _emoji: unknown,
      functionHistory: unknown[] | undefined,
    ) => {
      capturedHistories.push(functionHistory ? [...functionHistory] : []);
      capturedContexts.push(JSON.parse(JSON.stringify(_ctx)));
      const modelParts = modelPartsInput as Array<Record<string, unknown>>;
      capturedModelParts.push([...modelParts]);
      const next = queue.shift();
      if (!next) throw new Error("Fake provider: no more queued stream results");
      if (simulateBufferedTextParts && next.accumulatedText?.trim()) {
        modelParts.push({ text: next.accumulatedText });
      }
      return next;
    },
    validateApiKey: async () => ({ valid: true }),
    formatErrorDescription: () => null,
    getTools: async () => [
      {
        functionDeclarations: [
          "lookup",
          "create_long_term_memory",
          "mirror_action",
          "other_action",
          "fetch-url",
          "fetch",
          "brave_web_search",
        ].map((name) => ({
          name,
          description: "Harmless fixture action",
          parameters: { type: "object", properties: { target: { type: "string" }, text: { type: "string" } } },
        })),
      },
    ],
    getDefaultModel: async () => "test-model",
    createConfig: async () => makeProviderConfig(),
  } as unknown as LLMProvider;

  return { provider, capturedHistories, capturedModelParts, capturedContexts };
}

function makeParams(context: ChatTurnContext, provider: LLMProvider): ToolLoopParams {
  return { context, provider, providerConfig: makeProviderConfig(), tomoriState: context.tomoriState };
}

function makeReviewContext(): ChatTurnContext & { responseReview: ResponseReviewState } {
  const context = makeContext();
  context.currentPersona.config.response_drafting_enabled = true;
  context.currentPersona.config.response_review_items = ["persona", "examples", "history", "context", "tools"];
  context.currentPersona.config.response_reviewer_prompt = "Evaluate the character in the admitted scene.";
  context.tomoriState.llm.supports_structoutput = true;
  context.tomoriState.llm.context_window = 64000;
  // Clear stored api_key so the reviewer uses providerConfig instead of triggering a failing background
  // live-limits decrypt.
  context.tomoriState.config.api_key = null;
  context.contextItems = [
    {
      role: "system",
      metadataTag: ContextItemTag.SYSTEM_PERSONALITY,
      parts: [{ type: "text", text: "Mirri is terse, stubborn and speaks softly." }],
    },
    {
      role: "user",
      metadataTag: ContextItemTag.DIALOGUE_HISTORY,
      messageId: context.message.id,
      sender: { id: "fixture-juno", name: "Juno", type: "user" },
      parts: [{ type: "text", text: "Juno: Stay here with me." }],
    },
    {
      role: "user",
      metadataTag: ContextItemTag.DIALOGUE_SAMPLE,
      parts: [{ type: "text", text: "A sample invitation." }],
    },
    {
      role: "model",
      metadataTag: ContextItemTag.DIALOGUE_SAMPLE,
      parts: [{ type: "text", text: "A sample quiet reply." }],
    },
  ];
  const responseReview = createResponseReviewState(context);
  if (!responseReview) throw new Error("Review fixture must be enabled");
  context.streamingContext.holdResponseText = true;
  return Object.assign(context, { responseReview });
}

function packetOf(result: ReturnType<typeof buildReviewerPacket>) {
  if (typeof result === "string") throw new Error(`Expected a reviewer packet, got gap ${result}`);
  return result;
}

function held(
  text: string,
  delivered: string[],
  status: StreamResult["status"] = "completed",
): StreamResult & { pendingResponse: PendingStreamResponse } {
  return {
    status,
    accumulatedText: "",
    usage: { inputTokens: 10, outputTokens: 5 },
    pendingResponse: {
      text,
      retainedBytes: Buffer.byteLength(text, "utf8"),
      segments: 1,
      deliver: async () => {
        delivered.push(text);
        return { status: "completed", accumulatedText: text };
      },
    },
  };
}

describe("runToolLoop — contract tests", () => {
  beforeEach(() => {
    toolExecuteCalls = [];
    toolExecuteQueue = [];
    requiresFollowUp = false;
    requiresFollowUpCalls = [];
    hasStopRequest = false;
    isFollowUpRequest = false;
    clearStopRequestCalls = 0;
    standardEmbedCalls = [];
    hiddenToolNotices = [];
    hiddenToolNoticeColors = [];
    onStopCheck = null;
    activeStreamKill = null;
    turnAbortSignal = undefined;
  });

  it.each([true, false])("dispatches a speculative tool only when the turn commits (%p)", async (committed) => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    const gate = Promise.withResolvers<boolean>();
    const reached = Promise.withResolvers<void>();
    const voice = new AbortController();
    const context = makeContext();
    context.streamingContext.abortSignal = voice.signal;
    context.streamingContext.deliberateToolAllowedNames = ["web_search"];
    const finished = mock(() => {});
    const started = mock((_toolName: string) => finished);
    context.streamingContext.spokenTurn = createSpokenTurn({
      toolNames: ["web_search"],
      waitForCommit: () => {
        reached.resolve();
        return gate.promise;
      },
      onToolStart: started,
    });
    const request = makeFunctionCallResult("web_search", { query: "weather" });
    const recordLookup = mock((_tool: string, _text: string) => {});
    context.recordLookup = recordLookup;
    toolExecuteQueue.push({ success: true, lookupText: "14 mm", data: { summary: "14 mm" } });
    const { provider } = makeProvider([request, { status: "completed", accumulatedText: "It will rain." }]);
    const result = runToolLoop(makeParams(context, provider));

    await reached.promise;
    expect(toolExecuteCalls).toEqual([]);
    expect(started).not.toHaveBeenCalled();
    if (!committed) voice.abort();
    gate.resolve(committed);
    expect((await result).status).toBe(committed ? "completed" : "stopped_by_user");
    expect(toolExecuteCalls.map(({ name, args }) => ({ name, args }))).toEqual(
      committed ? [{ name: "web_search", args: { query: "weather" } }] : [],
    );
    expect(started.mock.calls.map((args) => args[0])).toEqual(committed ? ["web_search"] : []);
    expect(finished).toHaveBeenCalledTimes(committed ? 1 : 0);
    expect(recordLookup.mock.calls).toEqual(committed ? [["web_search", "14 mm"]] : []);
  });

  it("executes tool with correct args and delivers result to next provider call", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");

    const { provider, capturedHistories } = makeProvider([
      makeFunctionCallResult("echo_tool", { text: "hello" }),
      { status: "completed", accumulatedText: "I echoed: hello" },
    ]);
    toolExecuteQueue.push({
      success: true,
      message: "The echo was delivered. Continue without repeating it.",
      data: { echoed: "hello" },
      responseDelivered: true,
    });

    const context = makeContext();
    context.usageContext = { credentialProvider: "test-option", credentialScope: "personal" };
    context.memoryRecall = {
      embeddingResolved: true,
      outcome: Promise.resolve({
        outcome: "provider_error",
        totalMs: 0,
        candidateCount: 1,
        scored: [],
        reinforced: [],
        recalled: [],
        missing: [],
        queryTimings: { queryTokens: 1 },
        dormantTokens: 1,
        recalledTokens: 0,
      }),
    };
    const result = await runToolLoop(makeParams(context, provider));

    expect(result.status).toBe("completed");
    expect(result.personaResponses).toHaveLength(1);
    expect(result.personaResponses[0]?.text).toBe("I echoed: hello");

    expect(toolExecuteCalls).toHaveLength(1);
    expect(toolExecuteCalls[0]?.name).toBe("echo_tool");
    expect(toolExecuteCalls[0]?.args).toEqual({ text: "hello" });
    expect(toolExecuteCalls[0]?.usageContext).toBe(context.usageContext);
    expect(toolExecuteCalls[0]?.memoryEmbeddingResolved).toBe(true);

    expect(capturedHistories).toHaveLength(2);

    expect(capturedHistories[0]).toHaveLength(0);

    const secondHistory = capturedHistories[1] as Array<{
      functionCall: { name: string };
      functionResponse: { functionResponse: { name: string; response: { result: unknown; message?: string } } };
    }>;
    expect(secondHistory).toHaveLength(1);
    expect(secondHistory[0]?.functionCall?.name).toBe("echo_tool");
    expect(secondHistory[0]?.functionResponse?.functionResponse?.name).toBe("echo_tool");

    const response = secondHistory[0]?.functionResponse?.functionResponse?.response;
    expect(response?.result).toEqual({ echoed: "hello" });
    expect(response?.message).toBe("The echo was delivered. Continue without repeating it.");
    expect(response).not.toHaveProperty("responseDelivered");
    expect(response).not.toHaveProperty("endTurn");

    expect(result.streamResults).toHaveLength(2);
  });

  it("keeps an earlier request's reasoning when the tool follow-up reports none", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");

    const { provider } = makeProvider([
      { ...makeFunctionCallResult("echo_tool"), thoughtLog: { raw: "checked the shelf first" } },
      { status: "completed", accumulatedText: "done", thoughtLog: { generationDurationMs: 900 } },
    ]);
    toolExecuteQueue.push({ success: true, data: { ok: true } });

    const result = await runToolLoop(makeParams(makeContext(), provider));

    expect(result.status).toBe("completed");
    expect(result.thoughtLog?.raw).toBe("checked the shelf first");
  });

  it("preserves each request's reasoning and the first reply link across tool calls", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    const { provider } = makeProvider([
      {
        ...makeFunctionCallResult("echo_tool"),
        thoughtLog: { summary: "first summary", raw: "first thought", firstReplyUrl: "https://example.com/first" },
      },
      {
        status: "completed",
        accumulatedText: "done",
        thoughtLog: { raw: "second thought", firstReplyUrl: "https://example.com/second" },
      },
    ]);
    toolExecuteQueue.push({ success: true, data: { ok: true } });

    const result = await runToolLoop(makeParams(makeContext(), provider));

    expect(result.thoughtLog?.iterations).toEqual([
      { summary: "first summary", raw: "first thought" },
      { summary: undefined, raw: "second thought" },
    ]);
    expect(result.thoughtLog?.firstReplyUrl).toBe("https://example.com/first");
  });

  it("preserves message-only, empty, array, scalar and message-bearing payload successes", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    const cases: Array<{ label: string; result: ToolResult; expected: Record<string, unknown> }> = [
      {
        label: "message only",
        result: { success: true, message: "The gesture was delivered. Continue without repeating it." },
        expected: {
          result: { status: "completed" },
          message: "The gesture was delivered. Continue without repeating it.",
        },
      },
      {
        label: "empty",
        result: { success: true },
        expected: { result: { status: "completed" } },
      },
      {
        label: "array",
        result: { success: true, data: ["first", "second"] },
        expected: { result: ["first", "second"] },
      },
      {
        label: "scalar",
        result: { success: true, data: "plain text" },
        expected: { result: "plain text" },
      },
      {
        label: "payload message field",
        result: { success: true, data: { message: "payload field" }, message: "Continue without repeating it." },
        expected: { result: { message: "payload field" }, message: "Continue without repeating it." },
      },
    ];
    const failures: string[] = [];
    for (const testCase of cases) {
      const { provider, capturedHistories } = makeProvider([
        makeFunctionCallResult("outcome_tool", { target: "Juno" }),
        { status: "completed", accumulatedText: "Noted." },
      ]);
      toolExecuteQueue.push(testCase.result);
      await runToolLoop(makeParams(makeContext(), provider));
      const history = capturedHistories[1] as Array<{
        functionResponse: { functionResponse: { response: Record<string, unknown> } };
      }>;
      const response = history[0]?.functionResponse?.functionResponse?.response;
      if (JSON.stringify(response) !== JSON.stringify(testCase.expected))
        failures.push(`${testCase.label}: ${JSON.stringify(response)}`);
    }
    expect(failures).toEqual([]);
  });

  it("preserves direct tool delivery when the tool ends without streamed text", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    const { provider } = makeProvider([makeFunctionCallResult("voice_tool")]);
    toolExecuteQueue.push({ success: true, responseDelivered: true, endTurn: true });

    const result = await runToolLoop(makeParams(makeContext(), provider));

    expect(result.status).toBe("completed");
    expect(result.personaResponses).toHaveLength(0);
    expect(result.toolResponseDelivered).toBe(true);
  });

  it("tool failure: error is represented in the history entry and the loop continues", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");

    const { provider, capturedHistories } = makeProvider([
      makeFunctionCallResult("bad_tool", {}),
      { status: "completed", accumulatedText: "sorry about that" },
    ]);
    toolExecuteQueue.push({
      success: false,
      error: "something broke",
      message: "The workspace refused the write.",
      data: { private: "PRIVATE_FAILURE_DATA" },
    });

    const context = makeContext();
    const result = await runToolLoop(makeParams(context, provider));

    expect(result.status).toBe("completed");
    expect(result.personaResponses[0]?.text).toBe("sorry about that");

    expect(toolExecuteCalls).toHaveLength(1);

    const secondHistory = capturedHistories[1] as Array<{
      functionCall: { name: string };
      functionResponse: { functionResponse: { response: { result: { status: string; tool_name: string } } } };
    }>;
    expect(secondHistory).toHaveLength(1);
    const failResult = secondHistory[0]?.functionResponse?.functionResponse?.response?.result;
    expect(failResult?.status).toBe("tool_execution_failed");
    expect(failResult?.tool_name).toBe("bad_tool");
    expect(JSON.stringify(secondHistory)).toContain("The workspace refused the write.");
    expect(JSON.stringify(secondHistory)).not.toContain("PRIVATE_FAILURE_DATA");
    expect(JSON.stringify(secondHistory)).not.toContain("something broke");

    expect(result.personaResponses[0]?.text).not.toContain("something broke");
  });

  it("returns provider codes and recovery guidance to the next model pass without private failure data", async () => {
    await initializeLocalizer();
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    const { provider, capturedHistories } = makeProvider([
      makeFunctionCallResult("generate_voice_message", {}),
      { status: "completed", accumulatedText: "Failure explained" },
    ]);
    toolExecuteQueue.push({
      ...createProviderToolFailure(
        { code: "PROHIBITED_CONTENT", message: "PRIVATE_PROVIDER_BODY" },
        {
          locale: "en-US",
          provider: "google",
        },
      ),
      message: "Generic notice",
      data: { private: "PRIVATE_FAILURE_DATA" },
    });
    const result = await runToolLoop(makeParams(makeContext(), provider));
    expect(result.status).toBe("completed");
    const history = capturedHistories[1] as Array<{
      functionResponse: { functionResponse: { response: { result: Record<string, unknown> } } };
    }>;
    expect(history[0]?.functionResponse.functionResponse.response.result).toMatchObject({
      status: "tool_execution_failed",
      tool_name: "generate_voice_message",
      code: "PROHIBITED_CONTENT",
      reason: localizedCopy("en-US", "genai.tool_failure.content_blocked"),
    });
    expect(history[0]?.functionResponse.functionResponse.response.result.suggested_actions).not.toEqual([]);
    expect(JSON.stringify(history)).not.toContain("PRIVATE_PROVIDER_BODY");
    expect(JSON.stringify(history)).not.toContain("PRIVATE_FAILURE_DATA");
  });

  it.each([
    "same",
    "mixed causes",
    "mixed tools",
  ])("reports only repeated tool authentication failures (%s)", async (scenario) => {
    await initializeLocalizer();
    const { runToolLoop, MAX_CONSECUTIVE_TOOL_ERRORS } = await import("@/utils/chat/toolLoop");
    const { provider } = makeProvider(
      Array.from({ length: MAX_CONSECUTIVE_TOOL_ERRORS }, (_, index) => {
        const status = index === 1 && scenario === "mixed causes" ? 500 : 401;
        toolExecuteQueue.push(
          createProviderToolFailure({ status, message: "PRIVATE_BODY" }, { locale: "en-US", provider: "google" }),
        );
        return makeFunctionCallResult(index === 1 && scenario === "mixed tools" ? "other" : "lookup");
      }),
    );
    const context = makeContext();
    context.shouldSurfaceUserErrors = true;
    await runToolLoop(makeParams(context, provider));
    const notice = standardEmbedCalls.find((options) => options.titleKey === "genai.tool_error_loop_title");
    expect(notice?.descriptionKey).toBe(
      scenario === "same" ? "genai.tool_failure.authentication" : "genai.tool_error_loop_description",
    );
    expect(notice?.tipKeys).toContain(scenario === "same" ? "genai.tips.check_tool_key" : "genai.tips.refresh_context");
    expect(JSON.stringify(notice)).not.toContain("PRIVATE_BODY");
  });

  it("consecutive tool errors: loop exits with 'error' after MAX_CONSECUTIVE_TOOL_ERRORS failures", async () => {
    const { runToolLoop, MAX_CONSECUTIVE_TOOL_ERRORS } = await import("@/utils/chat/toolLoop");

    const { provider } = makeProvider(Array.from({ length: 20 }, () => makeFunctionCallResult("fail_tool", {})));
    for (let i = 0; i < 20; i++) {
      toolExecuteQueue.push({ success: false, error: "always broken" });
    }

    const context = makeContext();
    const result = await runToolLoop(makeParams(context, provider));

    expect(result.status).toBe("error");
    expect(toolExecuteCalls).toHaveLength(MAX_CONSECUTIVE_TOOL_ERRORS);

    expect(result.personaResponses).toHaveLength(0);
  });

  it("keeps a tool's provider denial out of the chat on a turn that hides its errors, mirroring it to the log", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    const deniedTitleKey = "general.errors.api_key_error_title";
    for (const shouldSurfaceUserErrors of [true, false]) {
      standardEmbedCalls = [];
      hiddenToolNotices = [];
      const context = makeContext();
      context.shouldSurfaceUserErrors = shouldSurfaceUserErrors;
      const { provider } = makeProvider([
        makeFunctionCallResult("lookup"),
        { status: "completed", accumulatedText: "done" },
      ]);
      const execute = spyOn(realToolRegistry.ToolRegistry, "executeTool").mockImplementation(
        (_name, _args, toolContext) =>
          notifyProviderToolFailure(
            toolContext,
            new ProviderRequestDeniedError(undefined, () => ({ titleKey: deniedTitleKey, description: "denied" })),
          ),
      );
      try {
        await runToolLoop(makeParams(context, provider));
      } finally {
        execute.mockRestore();
      }

      expect(standardEmbedCalls.filter((options) => options.titleKey === deniedTitleKey)).toHaveLength(
        shouldSurfaceUserErrors ? 1 : 0,
      );
      expect(hiddenToolNotices.filter((description) => description === "denied")).toHaveLength(
        shouldSurfaceUserErrors ? 0 : 1,
      );
    }
  });

  it("deliberate tool mode: blocked tool is NOT dispatched and gets synthetic failure in history", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");

    const { provider, capturedHistories } = makeProvider([
      makeFunctionCallResult("blocked_tool", { q: "test" }),
      { status: "completed", accumulatedText: "ok got it" },
    ]);

    const context = makeContext();
    context.deliberateToolModeActive = true;
    context.streamingContext.deliberateToolAllowedNames = ["allowed_tool"];

    const result = await runToolLoop(makeParams(context, provider));

    expect(result.status).toBe("completed");

    expect(toolExecuteCalls).toHaveLength(0);

    // Deliberate-mode blocks return success: false, so executeToolCall routes them as status "tool_execution_failed".
    const secondHistory = capturedHistories[1] as Array<{
      functionCall: { name: string };
      functionResponse: {
        functionResponse: {
          response: { result: { status: string; tool_name: string; reason: string } };
        };
      };
    }>;
    expect(secondHistory).toHaveLength(1);
    expect(secondHistory[0]?.functionCall?.name).toBe("blocked_tool");
    const syntheticResult = secondHistory[0]?.functionResponse?.functionResponse?.response?.result;
    expect(syntheticResult?.status).toBe("tool_execution_failed");
    expect(syntheticResult?.tool_name).toBe("blocked_tool");
    expect(syntheticResult?.reason).toContain("not exposed");
  });

  it("loop bound: exits with 'timeout' after MAX_FUNCTION_CALL_ITERATIONS with no final answer", async () => {
    const { runToolLoop, MAX_FUNCTION_CALL_ITERATIONS } = await import("@/utils/chat/toolLoop");

    const { provider } = makeProvider(
      Array.from({ length: MAX_FUNCTION_CALL_ITERATIONS + 5 }, () => makeFunctionCallResult("infinite_tool", {})),
    );
    for (let i = 0; i < MAX_FUNCTION_CALL_ITERATIONS + 5; i++) {
      toolExecuteQueue.push({ success: true, data: { ok: true } });
    }

    const context = makeContext();
    const result = await runToolLoop(makeParams(context, provider));

    expect(result.status).toBe("timeout");
    expect(toolExecuteCalls).toHaveLength(MAX_FUNCTION_CALL_ITERATIONS);
    expect(result.streamResults).toHaveLength(MAX_FUNCTION_CALL_ITERATIONS);
  });

  it("malformed function-call (missing name) aborts with 'error' without dispatching any tool", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");

    const { provider } = makeProvider([{ status: "function_call", data: {} }]);

    const context = makeContext();
    const result = await runToolLoop(makeParams(context, provider));

    expect(result.status).toBe("error");
    expect(toolExecuteCalls).toHaveLength(0);
  });

  it("context-restart response: enriched item injected into contextItems, no history entry for that tool call", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");

    const { provider, capturedHistories } = makeProvider([
      makeFunctionCallResult("reveal_tool", {}),
      { status: "completed", accumulatedText: "here you go" },
    ]);

    const fakeContextItem: StructuredContextItem = {
      role: "user",
      parts: [{ type: "text", text: "YouTube transcript: ..." }],
    };
    toolExecuteQueue.push({
      success: true,
      data: {
        type: "context_restart_youtube",
        enhanced_context_item: fakeContextItem,
      },
    });

    const context = makeContext();
    const result = await runToolLoop(makeParams(context, provider));

    expect(result.status).toBe("completed");
    expect(result.personaResponses[0]?.text).toBe("here you go");

    expect(context.contextItems).toContain(fakeContextItem);

    expect(context.streamingContext.disableYouTubeProcessing).toBe(true);

    expect(capturedHistories).toHaveLength(2);
    expect(capturedHistories[1]).toHaveLength(0);
  });

  it("context-restart response: stashed item injected when the tool returns only a pending_context_key", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    const { stashEnhancedContextItem } = await import("@/utils/chat/pendingEnhancedContext");

    const { provider } = makeProvider([
      makeFunctionCallResult("peek_profile_picture", {}),
      { status: "completed", accumulatedText: "cute pfp" },
    ]);

    // peek_profile_picture keeps its base64 payload out of ToolResult.data (the registry
    // retains results), so the loop must drain the stash to see the image at all.
    const stashedItem = {
      role: "user",
      parts: [{ type: "image", uri: "data:image/png;base64,AAAA" }],
    } as unknown as Parameters<typeof stashEnhancedContextItem>[0];
    const pendingContextKey = stashEnhancedContextItem(stashedItem);

    toolExecuteQueue.push({
      success: true,
      data: {
        type: "context_restart_with_image",
        pending_context_key: pendingContextKey,
      },
    });

    const context = makeContext();
    const result = await runToolLoop(makeParams(context, provider));

    expect(result.status).toBe("completed");
    expect(context.contextItems).toContain(stashedItem);
    expect(context.streamingContext.disableProfilePictureProcessing).toBe(true);
  });

  it("context-restart response: a stashed item is consumed once, so a replayed key injects nothing", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    const { stashEnhancedContextItem } = await import("@/utils/chat/pendingEnhancedContext");

    const { provider } = makeProvider([
      makeFunctionCallResult("peek_profile_picture", {}),
      makeFunctionCallResult("peek_profile_picture", {}),
      { status: "completed", accumulatedText: "done" },
    ]);

    const stashedItem = { role: "user", parts: [{ type: "text", text: "avatar" }] } as unknown as Parameters<
      typeof stashEnhancedContextItem
    >[0];
    const pendingContextKey = stashEnhancedContextItem(stashedItem);

    const restartResult = {
      success: true,
      data: { type: "context_restart_with_image", pending_context_key: pendingContextKey },
    };
    toolExecuteQueue.push(restartResult, restartResult);

    const context = makeContext();
    const initialItemCount = context.contextItems.length;
    await runToolLoop(makeParams(context, provider));

    expect(context.contextItems.length).toBe(initialItemCount + 1);
  });

  it("context-restart review history keeps the control payload and continuation message for the next provider call", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    const context = makeReviewContext();
    const delivered: string[] = [];
    const { provider, capturedHistories } = makeProvider([
      makeFunctionCallResult("lookup", {}),
      held("A quiet look.", delivered),
    ]);
    const fakeContextItem: StructuredContextItem = {
      role: "user",
      parts: [{ type: "text", text: "Profile picture: ..." }],
    };
    const data = { type: "context_restart_with_image", enhanced_context_item: fakeContextItem };
    toolExecuteQueue.push({ success: true, message: "The profile picture is ready.", data });
    Object.assign(provider, { callStructuredJSON: async () => ({ success: true, data: { status: "pass" } }) });

    const result = await runToolLoop(makeParams(context, provider));

    expect(result.status).toBe("completed");
    expect(context.contextItems).toContain(fakeContextItem);
    expect(delivered).toEqual(["A quiet look."]);
    const history = capturedHistories[1] as Array<{
      functionResponse: { functionResponse: { response: { result: unknown; message?: string } } };
    }>;
    expect(history).toHaveLength(1);
    expect(history[0]?.functionResponse?.functionResponse?.response).toEqual({
      result: data,
      message: "The profile picture is ready.",
    });
  });

  it("pre-tool text is preserved in the history entry passed to the follow-up provider call", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    const narration = "Yeah, let me remember that.";
    const followUp = "Saved! Anything else?";
    const { provider, capturedHistories } = makeProvider([
      makeFunctionCallResult("create_long_term_memory", { content: "likes cats" }, narration),
      { status: "completed", accumulatedText: followUp },
    ]);
    toolExecuteQueue.push({ success: true, data: { saved: true } });

    const context = makeContext();
    const result = await runToolLoop(makeParams(context, provider));

    expect(result.status).toBe("completed");
    expect(capturedHistories).toHaveLength(2);
    expect(result.personaResponses[0]?.text).toBe(`${narration}\n${followUp}`);

    const secondHistory = capturedHistories[1] as Array<{
      functionCall: { name: string };
      preToolCallTextParts?: Array<Record<string, unknown>>;
    }>;
    expect(secondHistory).toHaveLength(1);
    expect(secondHistory[0]?.preToolCallTextParts).toEqual([{ type: "text", text: narration }]);
  });

  it("removes pre-tool text from trailing model prefill after moving it into tool history", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    const { provider, capturedModelParts } = makeProvider(
      [
        makeFunctionCallResult("echo_tool", {}, "Let me check that."),
        { status: "completed", accumulatedText: "Here is the result." },
      ],
      "openrouter",
      true,
    );
    toolExecuteQueue.push({ success: true, data: { summary: "Tool result" } });

    const result = await runToolLoop(makeParams(makeContext(), provider));

    expect(result.status).toBe("completed");
    expect(capturedModelParts).toEqual([[], []]);
  });

  it("no pre-tool text: history entry omits preToolCallTextParts", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");

    const { provider, capturedHistories, capturedContexts } = makeProvider([
      makeFunctionCallResult("echo_tool", {}, "   "),
      { status: "completed", accumulatedText: "done" },
    ]);
    toolExecuteQueue.push({ success: true, data: { ok: true } });

    const context = makeContext();
    const result = await runToolLoop(makeParams(context, provider));

    expect(result.status).toBe("completed");
    const secondHistory = capturedHistories[1] as Array<{
      preToolCallTextParts?: Array<Record<string, unknown>>;
    }>;
    expect(secondHistory).toHaveLength(1);
    expect(secondHistory[0]?.preToolCallTextParts).toBeUndefined();
    expect(capturedContexts[1]).toEqual(capturedContexts[0]);
  });

  it("multi-tool chain: each history entry carries only its own iteration's pre-tool text", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    const narration = ["First, let me check something.", "Now one more thing."];
    const followUp = "All done!";
    const { provider, capturedHistories } = makeProvider([
      makeFunctionCallResult("tool_one", {}, narration[0]),
      makeFunctionCallResult("tool_two", {}, narration[1]),
      { status: "completed", accumulatedText: followUp },
    ]);
    toolExecuteQueue.push({ success: true, data: { ok: 1 } });
    toolExecuteQueue.push({ success: true, data: { ok: 2 } });

    const context = makeContext();
    const result = await runToolLoop(makeParams(context, provider));

    expect(result.status).toBe("completed");
    expect(capturedHistories).toHaveLength(3);

    const thirdHistory = capturedHistories[2] as Array<{
      functionCall: { name: string };
      preToolCallTextParts?: Array<Record<string, unknown>>;
    }>;
    expect(thirdHistory).toHaveLength(2);
    expect(thirdHistory[0]?.preToolCallTextParts).toEqual([{ type: "text", text: narration[0] }]);
    expect(thirdHistory[1]?.preToolCallTextParts).toEqual([{ type: "text", text: narration[1] }]);
    expect(result.personaResponses[0]?.text).toBe([...narration, followUp].join("\n"));
  });

  it.each([
    "empty_response",
    "stopped_by_user",
    "follow_up_interrupt",
  ] as const)("retains all delivered tool narration when the final stream returns %s", async (status) => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    const narration = ["First observation.", "Second observation."];
    const { provider } = makeProvider([
      makeFunctionCallResult("lookup", {}, narration[0]),
      makeFunctionCallResult("lookup", { next: true }, narration[1]),
      { status },
    ]);

    const result = await runToolLoop(makeParams(makeContext(), provider));

    expect(result.status).toBe(status === "empty_response" ? "completed" : status);
    expect(result.personaResponses[0]?.text).toBe(narration.join("\n"));
  });

  it("an empty follow-up after delivered text completes only when the model had nothing to add", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    const cases: Array<{ label: string; empty: StreamResult; needsFollowUp: boolean; expected: string }> = [
      { label: "settled", empty: { status: "empty_response" }, needsFollowUp: false, expected: "completed" },
      { label: "lookup tool", empty: { status: "empty_response" }, needsFollowUp: true, expected: "empty_response" },
      {
        label: "token cap",
        empty: { status: "empty_response", data: { finishReason: "length" } },
        needsFollowUp: false,
        expected: "empty_response",
      },
      {
        label: "speaker guard",
        empty: { status: "empty_response", data: { emptyResponseReason: "speaker_guard" } },
        needsFollowUp: false,
        expected: "empty_response",
      },
    ];

    const failures: string[] = [];
    for (const testCase of cases) {
      const { provider } = makeProvider([
        makeFunctionCallResult("echo_tool", {}, "Let me check that."),
        testCase.empty,
      ]);
      toolExecuteQueue.push({ success: true, data: { saved: true } });
      requiresFollowUp = testCase.needsFollowUp;

      const result = await runToolLoop(makeParams(makeContext(), provider));
      if (result.status !== testCase.expected) failures.push(`${testCase.label}: ${result.status}`);
    }
    expect(failures).toEqual([]);
  });

  it.each([
    { label: "reaction only", previousAttemptNeedsToolFollowUp: false, text: undefined, status: "completed" },
    { label: "answer pending", previousAttemptNeedsToolFollowUp: true, text: undefined, status: "empty_response" },
    {
      label: "answer posted",
      previousAttemptNeedsToolFollowUp: true,
      text: "Rain is forecast this afternoon.",
      status: "completed",
    },
  ])("settles a fallback reaction when $label", async (testCase) => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    const { provider } = makeProvider([
      makeFunctionCallResult(
        "manage_message",
        { action: "react", message_id: "123456789012345678", content: "👍" },
        testCase.text,
      ),
      { status: "empty_response" },
    ]);
    toolExecuteQueue.push({ success: true, responseDelivered: true });
    const params = {
      ...makeParams(makeContext(), provider),
      previousAttemptNeedsToolFollowUp: testCase.previousAttemptNeedsToolFollowUp,
    };

    const result = await runToolLoop(params);

    expect(result.status).toBe(testCase.status);
    expect(result.toolResponseDelivered).toBe(true);
    expect(result.personaResponses.map((response) => response.text)).toEqual(testCase.text ? [testCase.text] : []);
  });

  it("an exhausted NovelAI continuation surfaces a provider error without tool execution", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    const { provider } = makeProvider([{ status: "error", data: { code: "continuation_exhausted" } }], "novelai");
    const context = makeContext();
    context.tomoriState.llm = {
      ...context.tomoriState.llm,
      llm_provider: "novelai",
      llm_codename: "glm-4-6",
      has_tools: false,
    };
    const result = await runToolLoop(makeParams(context, provider));

    expect(result.status).toBe("error");
    expect(result.streamResults.at(-1)?.data).toMatchObject({ code: "continuation_exhausted" });
    expect(toolExecuteCalls).toHaveLength(0);
  });

  it("sends a resolved sticker at invocation, after pre-tool text and before continuing text", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    const events: string[] = [];
    const { provider, capturedHistories } = makeProvider([
      makeFunctionCallResult("select_sticker_for_response", { sticker_name: "Wave" }, "Oh hi!"),
      { status: "completed", accumulatedText: "Nice to see you." },
    ]);
    const originalStream = provider.streamToDiscord;
    provider.streamToDiscord = async (...args: Parameters<LLMProvider["streamToDiscord"]>) => {
      const result = await originalStream(...args);
      events.push(`text:${result.accumulatedText ?? ""}`);
      return result;
    };
    const sticker = { id: "sticker_1", name: "Wave", url: "https://cdn.example/s.png", available: true };
    toolExecuteQueue.push({
      success: true,
      data: { sticker_name: "Wave" },
      stickerSelection: { kind: "native", sticker: sticker as unknown as Sticker },
    });
    const context = makeStickerContext(events);

    const result = await runToolLoop(makeParams(context, provider));

    expect(events).toEqual(["text:Oh hi!", "send", "text:Nice to see you."]);
    expect(result.status).toBe("completed");
    expect(JSON.stringify(capturedHistories)).toContain("sticker_sent");
    expect(JSON.stringify(capturedHistories)).not.toContain("sticker_1");
  });

  it("treats a sticker-only reply as delivered output rather than an empty response", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    const { provider } = makeProvider([
      makeFunctionCallResult("select_sticker_for_response", { sticker_name: "Wave" }),
      { status: "empty_response" },
    ]);
    const sticker = { id: "sticker_1", name: "Wave", url: "https://cdn.example/s.png", available: true };
    toolExecuteQueue.push({
      success: true,
      data: { sticker_name: "Wave" },
      stickerSelection: { kind: "native", sticker: sticker as unknown as Sticker },
    });

    const result = await runToolLoop(makeParams(makeStickerContext([]), provider));

    expect(result.status).toBe("completed");
    expect(result.toolResponseDelivered).toBe(true);
    expect(result.personaResponses).toEqual([]);
  });

  it("a stop raised after the tool resolved but before the send prevents the send", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    const events: string[] = [];
    const { provider } = makeProvider([
      makeFunctionCallResult("select_sticker_for_response", { sticker_name: "Wave" }),
    ]);
    const sticker = { id: "sticker_1", name: "Wave", url: "https://cdn.example/s.png", available: true };
    toolExecuteQueue.push({
      success: true,
      data: { sticker_name: "Wave" },
      stickerSelection: { kind: "native", sticker: sticker as unknown as Sticker },
    });
    // The stop lands after the dispatcher's own pre- and post-execution checks, so only the
    // delivery's recheck immediately before the send can observe it.
    let stopChecks = 0;
    onStopCheck = () => {
      stopChecks += 1;
      if (stopChecks === 3) hasStopRequest = true;
    };

    const result = await runToolLoop(makeParams(makeStickerContext(events), provider));

    expect(stopChecks).toBeGreaterThanOrEqual(3);
    expect(result.status).toBe("stopped_by_user");
    expect(events).not.toContain("send");
  });

  it("clears a stale follow-up interrupt and lets the tool chain continue", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    hasStopRequest = true;
    isFollowUpRequest = true;
    const { provider, capturedHistories } = makeProvider([
      makeFunctionCallResult("echo_tool"),
      { status: "completed", accumulatedText: "Done." },
    ]);
    toolExecuteQueue.push({ success: true, data: { ok: true } });

    const result = await runToolLoop(makeParams(makeContext(), provider));

    expect(result.status).toBe("completed");
    expect(toolExecuteCalls).toHaveLength(1);
    expect(capturedHistories).toHaveLength(2);
    expect(clearStopRequestCalls).toBe(1);
  });

  it("attributes a merged message reply to the admitting interaction trigger", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    const { MessageIdMap } = await import("@/utils/text/messageIdMap");
    const context = makeContext();
    context.messageIdMap = new MessageIdMap();
    const messageRef = context.messageIdMap.register("900000000000000001", "ref");
    context.deliberateToolModeActive = true;
    context.streamingContext.deliberateToolAllowedNames = ["manage_message", "interact_with_recent_message"];
    context.deliberateToolTriggerMatchByToolName = new Map([
      ["manage_message", { toolName: "manage_message", trigger: "pin test", source: "custom" }],
      [
        "interact_with_recent_message",
        { toolName: "interact_with_recent_message", trigger: "reply test", source: "built-in" },
      ],
    ]);
    const { provider } = makeProvider([
      makeFunctionCallResult("manage_message", { action: "reply", message_id: messageRef, content: "Test reply." }),
      { status: "completed", accumulatedText: "Done." },
    ]);
    const result = await runToolLoop(makeParams(context, provider));
    expect(result.status).toBe("completed");
    expect(toolExecuteCalls).toHaveLength(1);
    expect(hiddenToolNotices.some((notice) => notice.includes("reply test"))).toBe(true);
    expect(hiddenToolNotices.some((notice) => notice.includes("pin test"))).toBe(false);
    expect(hiddenToolNoticeColors).toEqual([null]);
  });

  it("a plain stop request still aborts before tool execution", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    hasStopRequest = true;
    isFollowUpRequest = false;
    const { provider } = makeProvider([makeFunctionCallResult("echo_tool")]);

    const result = await runToolLoop(makeParams(makeContext(), provider));

    expect(result.status).toBe("stopped_by_user");
    expect(toolExecuteCalls).toHaveLength(0);
    // The abort consumes the request: the stream's own stop check never ran on this path, and a
    // request left behind would abort the channel's next turn at its pre-stream check.
    expect(clearStopRequestCalls).toBe(1);
    expect(hasStopRequest).toBe(false);
  });

  it("does not dispatch a tool whose arguments the provider truncated", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");

    // A tool whose arguments replace stored state would write only the recovered keys and
    // silently drop the rest, so the call is refused outright.
    const truncatedCall: StreamResult = {
      status: "function_call",
      data: { name: "create_thread", args: { thread_name: "Tea break" }, argumentsTruncated: true },
    };
    const { provider, capturedHistories } = makeProvider([
      truncatedCall,
      { status: "completed", accumulatedText: "retried" },
    ]);
    toolExecuteQueue.push({ success: true, data: { saved: true } });

    const context = makeContext();
    const result = await runToolLoop(makeParams(context, provider));

    expect(toolExecuteCalls).toHaveLength(0);
    expect(result.status).toBe("completed");

    const history = capturedHistories[1] as Array<{
      functionCall: { name: string; args?: Record<string, unknown> };
      functionResponse: {
        functionResponse: { response: { result: { status: string; tool_name: string; reason: string } } };
      };
    }>;
    expect(history).toHaveLength(1);
    expect(history[0]?.functionCall?.name).toBe("create_thread");
    // The recovered subset is dropped, so the model is not shown a call it did not make.
    expect(history[0]?.functionCall?.args).toBeUndefined();
    const synthetic = history[0]?.functionResponse?.functionResponse?.response?.result;
    expect(synthetic?.status).toBe("tool_execution_failed");
    expect(synthetic?.tool_name).toBe("create_thread");
    expect(synthetic?.reason).toContain("truncated");

    // The ordinary failure path emits a thought-log notice, so the refusal has to as well or
    // the truncation leaves no trace a user can see.
    expect(hiddenToolNotices).toHaveLength(1);
    expect(hiddenToolNotices[0]).toContain("truncated");
  });

  it("refuses a truncated call before the deliberate-mode allowlist can report it", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");

    // Truncation refusal must precede the deliberate-mode allowlist so the model gets the actionable cause
    // when both fire.
    const truncatedCall: StreamResult = {
      status: "function_call",
      data: { name: "hidden_tool", args: {}, argumentsTruncated: true },
    };
    const { provider, capturedHistories } = makeProvider([
      truncatedCall,
      { status: "completed", accumulatedText: "retried" },
    ]);

    const context = makeContext();
    context.deliberateToolModeActive = true;
    context.streamingContext.deliberateToolAllowedNames = ["allowed_tool"];
    await runToolLoop(makeParams(context, provider));

    const history = capturedHistories[1] as Array<{
      functionResponse: { functionResponse: { response: { result: { reason: string } } } };
    }>;
    const reason = history[0]?.functionResponse?.functionResponse?.response?.result?.reason ?? "";
    expect(reason).toContain("truncated");
    expect(reason).not.toContain("not exposed");
  });

  it("counts a refused truncated call toward the consecutive tool error cap", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");

    const truncatedCall: StreamResult = {
      status: "function_call",
      data: { name: "create_thread", args: {}, argumentsTruncated: true },
    };
    const { provider } = makeProvider(Array.from({ length: 10 }, () => truncatedCall));

    const result = await runToolLoop(makeParams(makeContext(), provider));

    expect(result.status).toBe("error");
    expect(toolExecuteCalls).toHaveLength(0);
  });

  it("marks a /kill as answered only when the provider had already started streaming", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    for (const progressed of [true, false]) {
      hasStopRequest = false;
      const context = makeContext();
      const { provider } = makeProvider([]);
      Object.assign(provider, {
        streamToDiscord: () =>
          new Promise<StreamResult>(() => {
            if (progressed) context.streamingContext.onStreamProgress?.();
            queueMicrotask(() => {
              hasStopRequest = true;
              activeStreamKill?.(new Error("SDK_CALL_TIMEOUT: killed by /kill"));
            });
          }),
      });

      const result = await runToolLoop(makeParams(context, provider));

      expect(result.status).toBe("stopped_by_user");
      expect(result.streamResults[0]?.answeredBeforeStop).toBe(progressed ? true : undefined);
    }
  });

  // Regression: the stream can consume the /kill stop entry first, which turned a kill into a timeout notice.
  it("tells a /kill whose stop request was already consumed apart from a genuine stream timeout", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    for (const killed of [true, false]) {
      standardEmbedCalls = [];
      const turn = new AbortController();
      turnAbortSignal = turn.signal;
      const context = makeContext();
      const { provider } = makeProvider([]);
      Object.assign(provider, {
        streamToDiscord: () =>
          new Promise<StreamResult>((resolve) => {
            context.streamingContext.abortSignal?.addEventListener(
              "abort",
              () => setTimeout(() => resolve({ status: "error" }), 0),
              { once: true },
            );
            queueMicrotask(() => {
              if (killed) turn.abort();
              activeStreamKill?.(new Error("SDK_CALL_TIMEOUT: stream fixture cancelled"));
            });
          }),
      });

      const result = await runToolLoop(makeParams(context, provider));

      expect({ killed, status: result.status, notices: standardEmbedCalls.length }).toEqual({
        killed,
        status: killed ? "stopped_by_user" : "timeout",
        notices: killed ? 0 : 1,
      });
    }
  });

  it("keeps text the stream already posted when /kill cancels it without drafting", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    const context = makeContext();
    const { provider } = makeProvider([]);
    Object.assign(provider, {
      streamToDiscord: () =>
        new Promise<StreamResult>((resolve) => {
          context.streamingContext.onStreamProgress?.();
          context.streamingContext.abortSignal?.addEventListener(
            "abort",
            () => {
              setTimeout(
                () =>
                  resolve({
                    status: "stopped_by_user",
                    accumulatedText: "First half of a reply that was already posted",
                    usage: { inputTokens: 25, outputTokens: 9 },
                  }),
                0,
              );
            },
            { once: true },
          );
          queueMicrotask(() => {
            hasStopRequest = true;
            activeStreamKill?.(new Error("SDK_CALL_TIMEOUT: killed by /kill"));
          });
        }),
    });

    const result = await runToolLoop(makeParams(context, provider));

    expect(result.status).toBe("stopped_by_user");
    expect(result.personaResponses[0]?.text).toContain("First half of a reply that was already posted");
    expect(result.streamResults[0]?.answeredBeforeStop).toBe(true);
  });

  it("retains reported author usage when a held stream settles after cancellation", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    const context = makeReviewContext();
    const { provider } = makeProvider([]);
    const review = mock(async () => ({ success: true, data: { status: "pass" } }));
    Object.assign(provider, {
      callStructuredJSON: review,
      streamToDiscord: () =>
        new Promise<StreamResult>((resolve) => {
          context.streamingContext.abortSignal?.addEventListener(
            "abort",
            () => {
              setTimeout(() => resolve({ status: "stopped_by_user", usage: { inputTokens: 25, outputTokens: 3 } }), 0);
            },
            { once: true },
          );
          queueMicrotask(() => {
            hasStopRequest = true;
            activeStreamKill?.(new Error("Fixture cancellation"));
          });
        }),
    });
    const result = await runToolLoop(makeParams(context, provider));
    expect(result.status).toBe("stopped_by_user");
    expect(result.personaResponses).toEqual([]);
    expect(result.usageEntries).toEqual([
      { kind: "author", model: "test-model", source: "measured", usage: { inputTokens: 25, outputTokens: 3 } },
    ]);
    expect(review).not.toHaveBeenCalled();
  });

  it("keeps Off on the ordinary path without an auxiliary request", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    const context = makeContext();
    const { provider } = makeProvider([{ status: "completed", accumulatedText: "A quiet reply." }]);
    const review = mock(async () => ({ success: true, data: { status: "pass" } }));
    Object.assign(provider, { callStructuredJSON: review });
    const result = await runToolLoop(makeParams(context, provider));
    expect(review).not.toHaveBeenCalled();
    expect(result.personaResponses[0]?.text).toBe("A quiet reply.");
    expect(result.usageEntries).toBeUndefined();
  });

  it("reviews a quiet short reply once, passes without another author request and delivers once", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    const context = makeReviewContext();
    const delivered: string[] = [];
    const { provider, capturedHistories } = makeProvider([held("*nods*", delivered)]);
    const calls: ProviderStructuredJsonRequest[] = [];
    Object.assign(provider, {
      callStructuredJSON: async (request: ProviderStructuredJsonRequest) => {
        calls.push(request);
        request.onUsage?.({ inputTokens: 20, outputTokens: 2 });
        return { success: true, data: { status: "pass" } };
      },
    });
    const result = await runToolLoop(makeParams(context, provider));
    expect(calls).toHaveLength(1);
    expect(capturedHistories).toHaveLength(1);
    expect(delivered).toEqual(["*nods*"]);
    expect(result.personaResponses[0]?.text).toBe("*nods*");
    expect(result.usageEntries?.map((entry) => entry.kind)).toEqual(["author", "reviewer"]);
    expect(calls[0]?.apiKey).toBe(makeProviderConfig().apiKey);
    expect(calls[0]?.systemPrompt).toBe(context.currentPersona.config.response_reviewer_prompt ?? "");
    const prompt = calls[0]?.userPrompt ?? "";
    expect(prompt).toContain('<pending_candidate status="pending">\n*nods*\n</pending_candidate>');
    expect(prompt).toContain("<trigger>\nJuno: Stay here with me.\n</trigger>");
    expect(prompt).toContain("<representative_dialogues>\nA sample invitation.\n\nA sample quiet reply.");
    expect(prompt).toContain("Representative dialogues: 1 of 1 pairs.");
  });

  it("compares both drafts only with the current persona's admitted dialogue", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    for (const history of [true, false]) {
      const context = makeReviewContext();
      if (!history) context.responseReview.reviewItems = [];
      const sender = {
        id: String(context.currentPersona.persona_id),
        name: context.currentPersona.persona_nickname,
        type: "persona" as const,
      };
      const prior: StructuredContextItem = {
        role: "model",
        metadataTag: ContextItemTag.DIALOGUE_HISTORY,
        sender,
        parts: [{ type: "text", text: "Mirri: It wasn't fear. It was hunger." }],
      };
      context.contextItems.unshift(
        prior,
        { ...prior, sender: { ...sender, id: "876" } },
        { ...prior, role: "user", sender: { ...sender, type: "user" } },
        { ...prior, metadataTag: ContextItemTag.DIALOGUE_SAMPLE },
      );
      const delivered: string[] = [];
      const { provider } = makeProvider([
        held("Not a promise. A curse.", delivered),
        held("I'm not angry, I'm tired.", delivered),
      ]);
      const prompts: string[] = [];
      Object.assign(provider, {
        callStructuredJSON: async (request: ProviderStructuredJsonRequest) => {
          prompts.push(request.userPrompt);
          return {
            success: true,
            data:
              prompts.length === 1
                ? { status: "revise", findings: [{ category: "voice", problem: "tone", direction: "soften" }] }
                : { status: "pass" },
          };
        },
      });
      await runToolLoop(makeParams(context, provider));
      expect(prompts).toHaveLength(2);
      for (const prompt of prompts) {
        if (history) expect(prompt).toContain('{"negation_reframe":2}');
        else expect(prompt).not.toContain("<prose_linter_report");
      }
      expect(delivered).toEqual(["I'm not angry, I'm tired."]);
    }
  });

  it("keeps an admitted reply target in order and counts only the speaker's own words", async () => {
    for (const target of ["first", "last", "disabled"]) {
      const context = makeReviewContext();
      context.tomoriState.config.llm_max_output_tokens = 1024;
      context.tomoriState.llm.context_window = 2350;
      if (target === "disabled") context.responseReview.reviewItems = [];
      const message = (messageId: string, text: string): StructuredContextItem => ({
        messageId,
        role: "model",
        metadataTag: ContextItemTag.DIALOGUE_HISTORY,
        sender: { id: String(context.currentPersona.persona_id), name: "Mirri", type: "persona" },
        parts: [{ type: "text", text }],
      });
      const first = message(
        "first",
        "[System: This message (ID: ref_2) by Mirri is referring to a previous message (ID: ref_1) by Juno saying: Not a gift. A loan.]\nMirri: I take the keys?\n[System: Reactions on this message: 👍]",
      );
      first.parts.push({ type: "text", text: "[System: A file named notes.txt is attached.]" });
      context.contextItems.splice(
        1,
        0,
        message("too-large", `Mirri: Not a dream. A warning. ${"x".repeat(1900)}`),
        first,
        message("notice", "[System: An audio file named `note.ogg` was sent here but was not transcribed.]"),
        message(
          "last",
          "[System: This was sent as a voice message.]\nMirri: I take the bag?\n[System: Message metadata: ref=ref_3]",
        ),
      );
      context.message.reference = {
        messageId: target === "first" ? "first" : "last",
      } as typeof context.message.reference;
      context.responseReview.pending = [held("Not a trick. A test. I take the car?", []).pendingResponse];
      const { provider } = makeProvider([]);
      Object.assign(provider, {
        callStructuredJSON: async () => ({ success: true, data: { status: "pass" } }),
      });
      expect(await reviewResponseCandidate(context, provider, makeProviderConfig())).toEqual({ status: "pass" });
      const review = context.responseReview;
      if (target === "disabled") {
        expect(review.rules.priorReplies).toEqual([]);
        expect(review.draftMeasurements[0]?.status).toBe("clean");
      } else {
        expect(review.rules.priorReplies).toEqual(["I take the keys?", "I take the bag?"]);
        expect(review.draftMeasurements[0]?.hits).toEqual({ repeated_opening: 3, question_ending: 3 });
      }
    }
  });

  it("omits only the local report when the reviewer has room for the draft alone", async () => {
    const context = makeReviewContext();
    const text = "Not a mistake. A choice. Not a dream. A warning.";
    context.responseReview.reviewItems = [];
    context.responseReview.pending = [held(text, []).pendingResponse];
    const prompt = renderReviewerPrompt(packetOf(buildReviewerPacket(context, text, 64000)));
    context.tomoriState.config.llm_max_output_tokens = 512;
    context.tomoriState.llm.context_window =
      1024 + 512 + charsToTokensText(context.responseReview.prompt.length) + charsToTokensText(prompt.length);
    const { provider } = makeProvider([]);
    const calls: ProviderStructuredJsonRequest[] = [];
    Object.assign(provider, {
      callStructuredJSON: async (request: ProviderStructuredJsonRequest) => {
        calls.push(request);
        return { success: true, data: { status: "pass" } };
      },
    });
    expect(await reviewResponseCandidate(context, provider, makeProviderConfig())).toEqual({ status: "pass" });
    expect(calls[0]?.userPrompt).toBe(prompt);
    expect(context.responseReview.draftMeasurements[0]).toMatchObject({ omitted: true, hits: { negation_reframe: 2 } });
  });

  it("sends the reviewer the saved thinking level, temperature and chat output budget", async () => {
    const context = makeReviewContext();
    context.tomoriState.config.thinking_level = "high";
    context.tomoriState.config.llm_max_output_tokens = 3000;
    context.tomoriState.config.llm_temperature = 1.4;
    context.responseReview.pending = [held("*nods*", []).pendingResponse];
    const { provider } = makeProvider([]);
    const calls: ProviderStructuredJsonRequest[] = [];
    Object.assign(provider, {
      callStructuredJSON: async (request: ProviderStructuredJsonRequest) => {
        calls.push(request);
        return { success: true, data: { status: "pass" } };
      },
    });
    await reviewResponseCandidate(context, provider, makeProviderConfig());
    expect(calls[0]?.thinkingLevel).toBe("high");
    expect(calls[0]?.maxOutputTokens).toBe(3000);
    expect(calls[0]?.temperature).toBe(1.4);
  });

  it("revises the whole held response once while preserving successful tools and their outcomes", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    const context = makeReviewContext();
    const delivered: string[] = [];
    const preTool = held("I will check.", delivered, "function_call");
    preTool.data = { name: "lookup", args: { query: "scene fact" } };
    toolExecuteQueue.push({ success: true, data: { fact: "The door is closed." } });
    const { provider, capturedHistories } = makeProvider([
      preTool,
      held("Generic assistant answer.", delivered),
      held("*rests against the closed door* I stay.", delivered),
    ]);
    const requests: ProviderStructuredJsonRequest[] = [];
    Object.assign(provider, {
      callStructuredJSON: async (request: ProviderStructuredJsonRequest) => {
        requests.push(request);
        return {
          success: true,
          data:
            request.schemaName === "response_review" &&
            requests.filter((entry) => entry.schemaName === "response_review").length === 1
              ? {
                  status: "revise",
                  findings: [
                    {
                      category: "voice",
                      problem: "The voice is detached.",
                      direction: "Use the character's terse voice and the closed door.",
                    },
                  ],
                }
              : { status: "pass" },
        };
      },
    });
    const result = await runToolLoop(makeParams(context, provider));
    expect(toolExecuteCalls).toHaveLength(1);
    expect(requests).toHaveLength(3);
    const [firstReview, secondReview] = [requests[1]?.userPrompt ?? "", requests[2]?.userPrompt ?? ""];
    expect(firstReview).toContain('<pending_candidate status="pending">\nI will check.');
    expect(secondReview).toContain(
      `Outcome: ${JSON.stringify(context.responseReview?.functionHistory[0]?.functionResponse)}`,
    );
    // A revision changes only the sections after <coverage>, so the provider can reuse the cached prefix.
    expect(secondReview.split("<coverage>")[0]).toBe(firstReview.split("<coverage>")[0]);
    expect(capturedHistories[2]).toHaveLength(1);
    expect(delivered).toEqual(["*rests against the closed door* I stay."]);
    expect(result.personaResponses[0]?.text).not.toContain("Generic");
    expect(context.responseReview?.revisions).toBe(1);
    expect(result.usageEntries?.filter((entry) => entry.kind === "author")).toHaveLength(3);
  });

  it("carries the held-prose ceiling across tool passes", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    const { MAX_PENDING_RESPONSE_BYTES, MAX_PENDING_RESPONSE_SEGMENTS } = await import(
      "@/utils/discord/stream/constants"
    );
    const context = makeReviewContext();
    const delivered: string[] = [];
    const narration = held("I will check the shelf.", delivered, "function_call");
    narration.data = { name: "lookup", args: {} };
    const { provider } = makeProvider([narration, held("It is here.", delivered)]);
    const limits: unknown[] = [];
    const streamToDiscord = provider.streamToDiscord.bind(provider);
    provider.streamToDiscord = (...args: Parameters<LLMProvider["streamToDiscord"]>) => {
      limits.push({ ...context.streamingContext.pendingResponseLimit });
      return streamToDiscord(...args);
    };
    Object.assign(provider, { callStructuredJSON: async () => ({ success: true, data: { status: "pass" } }) });
    await runToolLoop(makeParams(context, provider));
    const narrationBytes = Buffer.byteLength("I will check the shelf.", "utf8");
    expect(limits).toEqual([
      { maxBytes: MAX_PENDING_RESPONSE_BYTES, maxSegments: MAX_PENDING_RESPONSE_SEGMENTS },
      { maxBytes: MAX_PENDING_RESPONSE_BYTES - narrationBytes, maxSegments: MAX_PENDING_RESPONSE_SEGMENTS - 1 },
    ]);
    expect(delivered).toEqual(["I will check the shelf.", "It is here."]);
  });

  it("reviews a reply cut at the held ceiling as cut, then delivers it with usage and the length notice", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    const context = makeReviewContext();
    context.shouldSurfaceUserErrors = true;
    const delivered: string[] = [];
    const cut = held("Mirri keeps talking", delivered);
    cut.usage = undefined;
    cut.stopReason = "pending_response_limit";
    cut.pendingResponse.truncation = "retention_limit";
    const { provider } = makeProvider([cut]);
    const requests: ProviderStructuredJsonRequest[] = [];
    Object.assign(provider, {
      callStructuredJSON: async (request: ProviderStructuredJsonRequest) => {
        requests.push(request);
        expect(delivered).toEqual([]);
        return { success: true, data: { status: "pass" } };
      },
    });
    const result = await runToolLoop(makeParams(context, provider));
    const review = requests.find((request) => request.schemaName === "response_review");
    expect(review?.userPrompt).toContain('<pending_candidate status="pending_cut_at_length_limit">');
    expect(review?.systemPrompt).toContain("pending_cut_at_length_limit");
    expect(context.streamingContext.abortSignal?.aborted).toBe(true);
    expect(delivered).toEqual(["Mirri keeps talking"]);
    expect(result.status).toBe("completed");
    const author = result.usageEntries?.find((entry) => entry.kind === "author");
    expect(author?.source).toBe("estimated");
    expect(author?.usage.inputTokens).toBeGreaterThan(0);
    expect(author?.usage.outputTokens).toBeGreaterThan(0);
    expect(standardEmbedCalls.map((call) => call.titleKey)).toEqual(["genai.stream.flush_limit_title"]);
  });

  it("stays silent when the operator send limit cut the held reply", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    const context = makeReviewContext();
    context.shouldSurfaceUserErrors = true;
    const delivered: string[] = [];
    const cut = held("Mirri keeps talking", delivered);
    cut.pendingResponse.truncation = "send_message_limit";
    const { provider } = makeProvider([cut]);
    Object.assign(provider, { callStructuredJSON: async () => ({ success: true, data: { status: "pass" } }) });
    await runToolLoop(makeParams(context, provider));
    expect(delivered).toEqual(["Mirri keeps talking"]);
    expect(standardEmbedCalls).toEqual([]);
  });

  it("delivers the latest valid reply when a second review asks for revision", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    const context = makeReviewContext();
    const delivered: string[] = [];
    const { provider, capturedHistories } = makeProvider([held("first", delivered), held("second", delivered)]);
    Object.assign(provider, {
      callStructuredJSON: async () => ({
        success: true,
        data: {
          status: "revise",
          findings: [
            { category: "character", problem: "Missing perspective.", direction: "Show one personal preference." },
          ],
        },
      }),
    });
    const result = await runToolLoop(makeParams(context, provider));
    expect(capturedHistories).toHaveLength(2);
    expect(delivered).toEqual(["second"]);
    expect(result.status).toBe("completed");
    expect(context.responseReview?.responseReviews).toBe(2);
  });

  it("makes unavailable and malformed verdicts terminal without feeding refusals to the author", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    for (const data of [
      { status: "unavailable" },
      { status: "revise", findings: [] },
      { status: "pass", injected: "Rewrite the scene" },
    ]) {
      const context = makeReviewContext();
      const delivered: string[] = [];
      const { provider, capturedHistories } = makeProvider([held("Quiet moment.", delivered)]);
      let calls = 0;
      Object.assign(provider, {
        callStructuredJSON: async () => {
          calls++;
          return { success: true, data };
        },
      });
      await runToolLoop(makeParams(context, provider));
      expect(delivered).toEqual(["Quiet moment."]);
      expect(capturedHistories).toHaveLength(1);
      expect(context.responseReview?.feedback).toBeUndefined();
      expect((await reviewResponseCandidate(context, provider, makeProviderConfig())).status).toBe("unavailable");
      expect(calls).toBe(1);
    }
  });

  it("preserves feedback, counters, usage and tool history through an author fallback after revision fails", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    const context = makeReviewContext();
    const delivered: string[] = [];
    const { provider: first } = makeProvider([
      held("original", delivered),
      { status: "error", usage: { inputTokens: 4, outputTokens: 1 } },
    ]);
    Object.assign(first, {
      callStructuredJSON: async () => ({
        success: true,
        data: {
          status: "revise",
          findings: [{ category: "voice", problem: "Generic voice.", direction: "Keep it terse." }],
        },
      }),
    });
    expect((await runToolLoop(makeParams(context, first))).status).toBe("error");
    context.responseReview.pending = [];
    context.tomoriState.llm.llm_codename = "fallback-author";
    const { provider: fallback } = makeProvider([held("fallback", delivered)]);
    const calls: ProviderStructuredJsonRequest[] = [];
    Object.assign(fallback, {
      callStructuredJSON: async (request: ProviderStructuredJsonRequest) => {
        calls.push(request);
        return { success: true, data: { status: "pass" } };
      },
    });
    const result = await runToolLoop(makeParams(context, fallback));
    expect(calls[0]?.model).toBe("fallback-author");
    expect(calls[0]?.userPrompt).toContain('<revision_state revisions="1"');
    expect(result.usageEntries?.filter((entry) => entry.kind === "author")).toHaveLength(3);
    expect(context.responseReview?.responseReviews).toBe(2);
    expect(delivered).toEqual(["fallback"]);
  });

  it("discards a pending response on cancellation during review", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    const context = makeReviewContext();
    const delivered: string[] = [];
    const { provider } = makeProvider([held("never delivered", delivered)]);
    Object.assign(provider, {
      callStructuredJSON: async () => {
        hasStopRequest = true;
        return { success: true, data: { status: "pass" } };
      },
    });
    const result = await runToolLoop(makeParams(context, provider));
    expect(result.status).toBe("stopped_by_user");
    expect(result.personaResponses).toEqual([]);
    expect(delivered).toEqual([]);
  });

  it("requires persona, trigger and full candidate evidence and bounds optional history", () => {
    const context = makeReviewContext();
    context.contextItems.push(
      ...Array.from(
        { length: 50 },
        (_, index): StructuredContextItem => ({
          role: "model",
          metadataTag: ContextItemTag.DIALOGUE_HISTORY,
          messageId: `history_${index}`,
          parts: [{ type: "text", text: "A long historical reply. ".repeat(10) }],
        }),
      ),
    );
    const packet = packetOf(buildReviewerPacket(context, "pending", 750));
    expect(packet.candidate.text).toBe("pending");
    expect(packet.coverage.historyIncluded).toBeLessThan(50);
    expect(packet.coverage.historyIncluded).toBeGreaterThan(0);
    expect(buildReviewerPacket(context, "x".repeat(5000), 750)).toBe("evidence_over_budget");
    context.message.reference = { messageId: "outside_context" } as typeof context.message.reference;
    expect(buildReviewerPacket(context, "pending", 750)).toBe("reply_target_missing");
    context.contextItems = context.contextItems.filter(
      (item) => item.metadataTag !== ContextItemTag.SYSTEM_PERSONALITY,
    );
    expect(buildReviewerPacket(context, "pending", 750)).toBe("persona_missing");
    context.contextItems = [];
    expect(buildReviewerPacket(context, "pending", 750)).toBe("trigger_missing");
    expect(draftReviewResultSchema.safeParse({ status: "revise", findings: [] }).success).toBe(false);
  });

  it("loads only selected review groups while always retaining the draft, trigger and reply target", () => {
    const context = makeReviewContext();
    const evidence: StructuredContextItem[] = [
      {
        role: "system",
        metadataTag: ContextItemTag.SYSTEM_PERSONALITY,
        parts: [{ type: "text", text: "PERSONA_EVIDENCE" }],
      },
      {
        role: "system",
        metadataTag: ContextItemTag.SYSTEM_HUMANIZER_RULES,
        parts: [{ type: "text", text: "SYSTEM_EVIDENCE" }],
      },
      { role: "user", metadataTag: ContextItemTag.DIALOGUE_SAMPLE, parts: [{ type: "text", text: "EXAMPLE_USER" }] },
      { role: "model", metadataTag: ContextItemTag.DIALOGUE_SAMPLE, parts: [{ type: "text", text: "EXAMPLE_MODEL" }] },
      {
        role: "model",
        metadataTag: ContextItemTag.DIALOGUE_HISTORY,
        messageId: "earlier",
        parts: [{ type: "text", text: "HISTORY_EVIDENCE" }],
      },
      {
        role: "system",
        metadataTag: ContextItemTag.KNOWLEDGE_SERVER_MEMORIES,
        parts: [{ type: "text", text: "MEMORY_EVIDENCE" }],
      },
      {
        role: "system",
        metadataTag: ContextItemTag.KNOWLEDGE_SHORT_TERM_MEMORY,
        parts: [{ type: "text", text: "STM_EVIDENCE" }],
      },
      {
        role: "system",
        metadataTag: ContextItemTag.KNOWLEDGE_SERVER_DOCUMENTS,
        parts: [{ type: "text", text: "DOCUMENT_EVIDENCE" }],
      },
      { role: "system", parts: [{ type: "text", text: "OTHER_EVIDENCE" }] },
      {
        role: "user",
        metadataTag: ContextItemTag.DIALOGUE_HISTORY,
        messageId: context.message.id,
        parts: [{ type: "text", text: "TRIGGER_EVIDENCE" }],
      },
      {
        role: "model",
        metadataTag: ContextItemTag.DIALOGUE_HISTORY,
        messageId: "target",
        parts: [{ type: "text", text: "TARGET_EVIDENCE" }],
      },
    ];
    context.contextItems = evidence;
    context.message.reference = { messageId: "target" } as typeof context.message.reference;
    context.responseReview.functionHistory.push({
      functionCall: { name: "lookup", args: {} },
      functionResponse: { text: "TOOL_EVIDENCE" },
    });
    const tools = [
      {
        functionDeclarations: [
          { name: "lookup", description: "CATALOG_EVIDENCE", parameters: { type: "object", properties: {} } },
        ],
      },
    ];
    for (let mask = 0; mask < 2 ** RESPONSE_REVIEW_ITEM_VALUES.length; mask++) {
      const selected = RESPONSE_REVIEW_ITEM_VALUES.filter((_item, index) => mask & (1 << index));
      context.responseReview.reviewItems = selected;
      const packet = packetOf(buildReviewerPacket(context, "DRAFT_EVIDENCE", 64000, tools));
      const prompt = renderReviewerPrompt(packet);
      for (const marker of ["DRAFT_EVIDENCE", "TRIGGER_EVIDENCE", "TARGET_EVIDENCE"]) expect(prompt).toContain(marker);
      const markers = {
        persona: ["PERSONA_EVIDENCE", "SYSTEM_EVIDENCE"],
        examples: ["EXAMPLE_USER", "EXAMPLE_MODEL"],
        history: ["HISTORY_EVIDENCE"],
        context: ["MEMORY_EVIDENCE", "STM_EVIDENCE", "DOCUMENT_EVIDENCE", "OTHER_EVIDENCE"],
        tools: ["TOOL_EVIDENCE", "CATALOG_EVIDENCE"],
      };
      for (const group of RESPONSE_REVIEW_ITEM_VALUES)
        for (const marker of markers[group]) {
          expect(prompt.includes(marker)).toBe(selected.includes(group));
        }
    }
    context.responseReview.reviewItems = [];
    context.contextItems = evidence.filter((item) => item.metadataTag !== ContextItemTag.SYSTEM_PERSONALITY);
    expect(typeof buildReviewerPacket(context, "draft", 64000)).toBe("object");
  });

  it("resolves a reply to a later chunk of a merged persona reply to its prose", () => {
    const context = makeReviewContext();
    const chunkIds = ["persona_chunk_1", "persona_chunk_2", "persona_chunk_3"];
    context.contextItems.splice(
      1,
      0,
      {
        role: "user",
        metadataTag: ContextItemTag.DIALOGUE_HISTORY,
        messageId: chunkIds[0],
        combinedMessageIds: chunkIds,
        parts: [{ type: "text", text: "[System: Sent earlier]" }],
      },
      {
        role: "model",
        metadataTag: ContextItemTag.DIALOGUE_HISTORY,
        messageId: chunkIds[0],
        combinedMessageIds: chunkIds,
        parts: [{ type: "text", text: "Mirri kneels.\nNow. About that favor." }],
      },
    );
    context.message.reference = { messageId: chunkIds[2] } as typeof context.message.reference;
    expect(packetOf(buildReviewerPacket(context, "pending", 64000)).replyTarget?.text).toContain("About that favor");
  });

  it("keeps a packet whose available tools nest array-of-object parameters past the sanitizer depth", () => {
    const context = makeReviewContext();
    const deepParameters = {
      type: "object",
      properties: {
        characters: {
          type: "array",
          items: { type: "object", properties: { prompt: { type: "string" } } },
        },
      },
    };
    const tools = [
      { type: "function", function: { name: "fixture_image", description: "Draw.", parameters: deepParameters } },
      { functionDeclarations: [{ name: "fixture_lookup", parameters: { type: "object", properties: {} } }] },
    ];
    const packet = packetOf(
      buildReviewerPacket(context, "pending", 64000, tools, { name: "fixture_lookup", args: {} }),
    );
    expect(packet.availableTools.map((tool) => tool.name)).toEqual(["fixture_image", "fixture_lookup"]);
    expect(packet.availableTools[0]?.parameters).toEqual(["characters"]);
    expect(buildReviewerPacket(context, "pending", 64000, tools, { name: "fixture_missing", args: {} })).toBe(
      "unknown_tool",
    );
  });

  it("reviews admitted media and tool images as placeholders and blocks decision skipping", () => {
    const context = makeReviewContext();
    context.contextItems.push({
      role: "user",
      metadataTag: ContextItemTag.DIALOGUE_HISTORY,
      messageId: "history_media",
      parts: [{ type: "image", mimeType: "image/png", uri: "https://example.com/fixture.png" }],
    });
    context.responseReview.functionHistory.push({
      functionCall: { name: "lookup", args: {} },
      functionResponse: { fact: "outcome" },
      imageMetadata: {
        imageUrls: [{ url: "https://example.com/tool-image.png", mimeType: "image/png" }],
        totalSent: 1,
        totalValidated: 1,
      },
    });
    const packet = packetOf(buildReviewerPacket(context, "pending", 64000));
    expect(packet.coverage.media).toBe("placeholders");
    expect(packet.tools[0]?.imageOmitted).toBe(true);
    expect(JSON.stringify(packet)).not.toContain("example.com/fixture.png");
    expect(packet.historicalDialogue.some((item) => item.messageId === "history_media" && item.text)).toBe(true);
  });

  it("pins only an owned reviewer and uses its saved credentials independently of the author", async () => {
    const context = makeReviewContext();
    context.responseReview.reviewerId = 88;
    context.responseReview.pending = [held("quiet", []).pendingResponse];
    const reviewer = createLlmRow({
      llm_id: 88,
      llm_provider: "openrouter",
      llm_codename: "review-model",
      context_window: 64000,
      supports_structoutput: true,
    });
    const saved = savedProviderConfigSchema.parse({
      server_id: context.currentPersona.server_id,
      provider: "openrouter",
      api_key: Buffer.from("owned-encrypted"),
      llm_id: 88,
      diffusion_model_id: null,
      embedding_model_id: null,
      nai_diffusion_model_id: null,
      nai_preset_name: null,
      llm_disabled_params: [],
      llm_logit_biases: [],
      fallback_model_refs: [],
      thinking_level: "low",
    });
    const modelSpy = spyOn(llmModelRepo, "loadById").mockResolvedValue(reviewer);
    const availableSpy = spyOn(llmModelRepo, "loadAvailableModelsForProvider").mockResolvedValue([reviewer]);
    const savedSpy = spyOn(llmProviderRepo, "loadSavedProviderConfig").mockResolvedValue(saved);
    const decryptSpy = spyOn(crypto, "decryptApiKey").mockResolvedValue("owned-review-key");
    const { provider } = makeProvider([]);
    const calls: ProviderStructuredJsonRequest[] = [];
    Object.assign(provider, {
      callStructuredJSON: async (request: ProviderStructuredJsonRequest) => {
        calls.push(request);
        return { success: true, data: { status: "pass" } };
      },
    });
    const capabilitySpy = spyOn(capabilityResolver, "resolveStructuredOutputCapability").mockResolvedValue(
      provider as Awaited<ReturnType<typeof capabilityResolver.resolveStructuredOutputCapability>>,
    );
    try {
      expect((await reviewResponseCandidate(context, makeProvider([]).provider, makeProviderConfig())).status).toBe(
        "pass",
      );
      expect(calls[0]?.apiKey).toBe("owned-review-key");
      expect(calls[0]?.model).toBe("review-model");
      expect(calls[0]?.thinkingLevel).toBe("low");
      expect(availableSpy.mock.calls[0]?.[2]).toEqual({ kind: "server", ownerId: context.currentPersona.server_id });
      availableSpy.mockResolvedValue([]);
      const inaccessible = makeReviewContext();
      inaccessible.responseReview.reviewerId = 88;
      inaccessible.responseReview.pending = [held("quiet", []).pendingResponse];
      expect((await reviewResponseCandidate(inaccessible, provider, makeProviderConfig())).status).toBe("unavailable");
      expect(calls).toHaveLength(1);
    } finally {
      modelSpy.mockRestore();
      availableSpy.mockRestore();
      savedSpy.mockRestore();
      decryptSpy.mockRestore();
      capabilitySpy.mockRestore();
    }
  });

  it("reports unsupported inherited reviewers once as configuration warnings without calling the provider", async () => {
    const errors = spyOn(log, "error").mockImplementation(async () => {});
    const warnings = spyOn(log, "warn").mockImplementation(() => {});
    const metrics = spyOn(log, "metric").mockImplementation(() => {});
    try {
      for (const category of ["unsupported_model", "unsupported_provider"] as const) {
        errors.mockClear();
        warnings.mockClear();
        metrics.mockClear();
        const context = makeReviewContext();
        context.tomoriState.llm.supports_structoutput = category !== "unsupported_model";
        context.responseReview.pending = [held("PRIVATE_DRAFT", []).pendingResponse];
        const { provider } = makeProvider([]);
        const call = mock(async () => ({ success: true, data: { status: "pass" } }));
        if (category === "unsupported_model") Object.assign(provider, { callStructuredJSON: call });

        expect(await reviewResponseCandidate(context, provider, makeProviderConfig())).toEqual({
          status: "unavailable",
        });
        await reviewResponseCandidate(context, provider, makeProviderConfig());

        expect(call).not.toHaveBeenCalled();
        expect(errors).not.toHaveBeenCalled();
        expect(metrics).toHaveBeenCalledWith("provider_failure", expect.objectContaining({ category }));
        expect(warnings).toHaveBeenCalledTimes(1);
        expect(warnings.mock.calls[0]?.[2]).toMatchObject({ metadata: { category } });
        expect(warnings.mock.calls[0]?.[3]).toMatchObject({ retain: true });
        expect(JSON.stringify(warnings.mock.calls)).not.toContain("PRIVATE_DRAFT");
      }
    } finally {
      errors.mockRestore();
      warnings.mockRestore();
      metrics.mockRestore();
    }
  });

  it("logs operational reviewer failures once with safe metadata and treats refusal as an ordinary outcome", async () => {
    const errorSpy = spyOn(log, "error").mockImplementation(async () => {});
    const infoSpy = spyOn(log, "info").mockImplementation(() => {});
    errorSpy.mockClear();
    infoSpy.mockClear();
    try {
      const context = makeReviewContext();
      const { provider } = makeProvider([]);
      context.responseReview.pending = [held("PRIVATE_DRAFT", []).pendingResponse];
      Object.assign(provider, {
        callStructuredJSON: async () => {
          throw new Error("PRIVATE_DRAFT PRIVATE_EVIDENCE PRIVATE_KEY https://example.invalid?token=secret");
        },
      });
      expect((await reviewResponseCandidate(context, provider, makeProviderConfig())).status).toBe("unavailable");
      await reviewResponseCandidate(context, provider, makeProviderConfig());
      expect(errorSpy).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(errorSpy.mock.calls)).not.toContain("PRIVATE_");
      // The prompt dump carries the draft at info; the provider's raw error text never reaches it.
      expect(JSON.stringify(infoSpy.mock.calls)).not.toContain("PRIVATE_EVIDENCE");
      expect(JSON.stringify(infoSpy.mock.calls)).not.toContain("token=secret");
      errorSpy.mockClear();
      const refusal = makeReviewContext();
      refusal.responseReview.pending = [held("PRIVATE_DRAFT", []).pendingResponse];
      Object.assign(provider, {
        callStructuredJSON: async () => ({ success: false, error: "PRIVATE_REFUSAL", failure: "refusal" }),
      });
      expect((await reviewResponseCandidate(refusal, provider, makeProviderConfig())).status).toBe("unavailable");
      expect(errorSpy).not.toHaveBeenCalled();
    } finally {
      errorSpy.mockImplementation(async () => {});
      infoSpy.mockImplementation(() => {});
    }
  });

  it("retries a malformed verdict once with reasoning off and accepts a pass that carries stray keys", async () => {
    const errorSpy = spyOn(log, "error").mockImplementation(async () => {});
    try {
      const context = makeReviewContext();
      context.tomoriState.config.thinking_level = "high";
      context.responseReview.pending = [held("*nods*", []).pendingResponse];
      const { provider } = makeProvider([]);
      const calls: ProviderStructuredJsonRequest[] = [];
      Object.assign(provider, {
        callStructuredJSON: async (request: ProviderStructuredJsonRequest, _json: unknown, schema: z.ZodType) => {
          calls.push(request);
          if (calls.length === 1)
            return { success: false, error: "x", failure: "malformed", malformed: { reason: "empty" } };
          const accepted = schema.safeParse({ status: "pass", findings: [] });
          return accepted.success ? { success: true, data: accepted.data } : { success: false, error: "x" };
        },
      });
      expect(await reviewResponseCandidate(context, provider, makeProviderConfig())).toEqual({ status: "pass" });
      expect(calls.map((call) => call.thinkingLevel)).toEqual(["high", "none"]);
      expect(calls[1]?.userPrompt).toContain("<format_retry>");
      expect(context.responseReview.responseReviews).toBe(1);
      expect(errorSpy).not.toHaveBeenCalled();

      const failing = makeReviewContext();
      failing.responseReview.pending = [held("*nods*", []).pendingResponse];
      let attempts = 0;
      Object.assign(provider, {
        callStructuredJSON: async () => {
          attempts++;
          return { success: false, error: "x", failure: "malformed", malformed: { reason: "unparsable" } };
        },
      });
      expect((await reviewResponseCandidate(failing, provider, makeProviderConfig())).status).toBe("unavailable");
      expect(attempts).toBe(2);
      expect(errorSpy).toHaveBeenCalledTimes(1);
    } finally {
      errorSpy.mockImplementation(async () => {});
    }
  });

  it("reports pinned reviewer decryption failure once without raw error or credential content", async () => {
    const context = makeReviewContext();
    context.responseReview.reviewerId = 88;
    context.responseReview.pending = [held("PRIVATE_DRAFT", []).pendingResponse];
    const reviewer = createLlmRow({ llm_id: 88, supports_structoutput: true });
    const saved = savedProviderConfigSchema.parse({
      server_id: context.currentPersona.server_id,
      provider: reviewer.llm_provider,
      api_key: Buffer.from("PRIVATE_KEY"),
      key_version: 2147483647,
      llm_id: 88,
      diffusion_model_id: null,
      embedding_model_id: null,
      nai_diffusion_model_id: null,
      nai_preset_name: null,
      llm_disabled_params: [],
      llm_logit_biases: [],
      fallback_model_refs: [],
    });
    const model = spyOn(llmModelRepo, "loadById").mockResolvedValue(reviewer);
    const available = spyOn(llmModelRepo, "loadAvailableModelsForProvider").mockResolvedValue([reviewer]);
    const registration = spyOn(llmProviderRepo, "loadSavedProviderConfig").mockResolvedValue(saved);
    const { provider } = makeProvider([]);
    const structured = mock(async () => ({ success: true, data: { status: "pass" } }));
    Object.assign(provider, { callStructuredJSON: structured });
    const capability = spyOn(capabilityResolver, "resolveStructuredOutputCapability").mockResolvedValue(
      provider as Awaited<ReturnType<typeof capabilityResolver.resolveStructuredOutputCapability>>,
    );
    const errors = spyOn(log, "error").mockImplementation(async () => {});
    errors.mockClear();
    try {
      expect((await reviewResponseCandidate(context, provider, makeProviderConfig())).status).toBe("unavailable");
      expect(errors).toHaveBeenCalledTimes(1);
      expect(errors.mock.calls[0]?.[2]).toMatchObject({ metadata: { category: "credentials", reviewerId: 88 } });
      const records = JSON.stringify(
        errors.mock.calls.map(([message, cause, metadata]) => ({
          message,
          cause: cause instanceof Error ? { message: cause.message, stack: cause.stack } : cause,
          metadata,
        })),
      );
      expect(records).not.toContain("PRIVATE_");
      expect(structured).not.toHaveBeenCalled();
    } finally {
      for (const spy of [model, available, registration, capability]) spy.mockRestore();
      errors.mockImplementation(async () => {});
    }
  });

  it("bounds a silent reviewer timeout without triggering an author rewrite or another review", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    const actualTimeout = AbortSignal.timeout.bind(AbortSignal);
    const timeoutSpy = spyOn(AbortSignal, "timeout").mockImplementation(() => actualTimeout(5));
    try {
      const context = makeReviewContext();
      const delivered: string[] = [];
      const { provider, capturedHistories } = makeProvider([held("latest valid", delivered)]);
      let calls = 0;
      Object.assign(provider, {
        callStructuredJSON: () => {
          calls++;
          return new Promise(() => {});
        },
      });
      const result = await runToolLoop(makeParams(context, provider));
      expect(result.status).toBe("completed");
      expect(capturedHistories).toHaveLength(1);
      expect(calls).toBe(1);
      expect(delivered).toEqual(["latest valid"]);
      expect(context.responseReview?.unavailable).toBe(true);
    } finally {
      timeoutSpy.mockRestore();
    }
  });

  it("aborts reviewer transport promptly on a follow-up interruption", async () => {
    const context = makeReviewContext();
    context.responseReview.pending = [held("pending", []).pendingResponse];
    const { provider } = makeProvider([]);
    let signal: AbortSignal | undefined;
    Object.assign(provider, {
      callStructuredJSON: (request: ProviderStructuredJsonRequest) => {
        signal = request.abortSignal;
        requestFollowUp(context.channel.id, "fixture_user");
        return new Promise(() => {});
      },
    });
    try {
      expect((await reviewResponseCandidate(context, provider, makeProviderConfig())).status).toBe("cancelled");
      expect(signal?.aborted).toBe(true);
      expect(context.responseReview?.unavailable).toBe(false);
    } finally {
      deleteStopRequest(context.channel.id);
    }
  });

  it("reuses verdicts only for identical evidence and candidate, and excludes optional protocol instructions", async () => {
    const context = makeReviewContext();
    context.responseReview.pending = [held("pending", []).pendingResponse];
    const { provider } = makeProvider([]);
    let calls = 0;
    Object.assign(provider, {
      callStructuredJSON: async () => {
        calls++;
        return { success: true, data: { status: "pass" } };
      },
    });
    await reviewResponseCandidate(context, provider, makeProviderConfig());
    await reviewResponseCandidate(context, provider, makeProviderConfig());
    expect(calls).toBe(1);
    context.responseReview.functionHistory.push({
      functionCall: { name: "lookup", args: { api_key: "PRIVATE_KEY" } },
      functionResponse: { fact: "new outcome" },
    });
    await reviewResponseCandidate(context, provider, makeProviderConfig());
    expect(calls).toBe(2);
    const packet = packetOf(buildReviewerPacket(context, "pending", 64000));
    expect(JSON.stringify(packet.tools)).not.toContain("PRIVATE_KEY");
    expect(packet.candidate.text).toBe("pending");
    expect(buildReviewerPacket(context, `sk-proj-${"a".repeat(30)}`, 64000)).toBe("candidate_credential");
  });

  it("reviews roleplay prose that only resembles log key-value pairs", () => {
    const context = makeReviewContext();
    for (const candidate of [
      "Here's my secret: I never sleep.",
      "The password: swordfish, she whispered.",
      "*hands you a token: a silver coin*",
      "Authorization: denied, traveler. Basic training starts at dawn.",
    ])
      expect(packetOf(buildReviewerPacket(context, candidate, 64000)).candidate.text).toBe(candidate);
    for (const candidate of [
      `Bearer ${"b".repeat(32)}`,
      "postgres://mirri:hunter2@db.example.com/app",
      `https://discord.com/api/webhooks/123/${"w".repeat(40)}`,
    ])
      expect(buildReviewerPacket(context, candidate, 64000)).toBe("candidate_credential");
  });

  it("keeps ordinary reviewer evidence while redacting credential-shaped values", () => {
    const context = makeReviewContext();
    const prose = ["Prefer basic copulatives directly", "a bearer of bad news", "my secret: I never sleep"];
    const trigger = context.contextItems[1];
    if (!trigger) throw new Error("Review fixture requires a trigger");
    trigger.parts = [{ type: "text", text: prose.join(". ") }];
    context.responseReview.functionHistory.push({
      functionCall: { name: "lookup", args: { note: prose[1], api_key: "fixture-secret" } },
      functionResponse: {
        note: prose[2],
        authLine: `Bearer ${"b".repeat(32)}`,
        link: "https://mirri:fixture-secret@host.example/path",
        key: `sk-proj-${"a".repeat(30)}`,
        token: "fixture-secret",
      },
    });
    const packet = packetOf(buildReviewerPacket(context, "pending", 64000));
    for (const line of prose) expect(packet.trigger.text).toContain(line);
    expect(packet.tools[0]?.arguments).toEqual({ note: prose[1], api_key: "[REDACTED]" });
    expect(packet.tools[0]?.outcome).toEqual({
      note: prose[2],
      authLine: "Bearer [REDACTED]",
      link: "https://mirri:[REDACTED]@host.example/path",
      key: "[REDACTED]",
      token: "[REDACTED]",
    });
    const tools = [{ functionDeclarations: [{ name: "lookup", parameters: { type: "object", properties: {} } }] }];
    expect(
      packetOf(
        buildReviewerPacket(context, "pending", 64000, tools, {
          name: "lookup",
          args: { note: prose.join(". ") },
        }),
      ).proposedCall?.arguments,
    ).toEqual({ note: prose.join(". ") });
    expect(
      buildReviewerPacket(context, "pending", 64000, tools, {
        name: "lookup",
        args: { note: `Bearer ${"b".repeat(32)}` },
      }),
    ).toBe("tool_arguments_redacted");
  });

  it("routes linter reports/failures directly to review and keeps diagnostics out of author continuation and accepted dialogue", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    const evidence = { score: 50, advice: ["PRIVATE_RULE_ADVICE"] };
    const rules = spyOn(ruleChecks, "checkResponseRules");
    try {
      for (const status of ["report", "failed"] as const) {
        rules.mockResolvedValue(status === "report" ? { status, evidence } : { status });
        const context = makeReviewContext();
        const delivered: string[] = [];
        const { provider, capturedHistories, capturedContexts } = makeProvider([
          held("first pending reply", delivered),
          held("chosen reply", delivered),
        ]);
        const packets: string[] = [];
        Object.assign(provider, {
          callStructuredJSON: async (request: ProviderStructuredJsonRequest) => {
            packets.push(request.userPrompt);
            return {
              success: true,
              data:
                packets.length === 1
                  ? {
                      status: "revise",
                      findings: [
                        {
                          category: "voice",
                          problem: "The reply contradicts the quiet persona.",
                          direction: "Keep her voice quiet.",
                        },
                      ],
                    }
                  : { status: "pass" },
            };
          },
        });
        const result = await runToolLoop(makeParams(context, provider));
        expect(packets).toHaveLength(2);
        expect(packets[0]?.includes('<prose_linter_report advisory="true">')).toBe(status === "report");
        expect(result.status).toBe("completed");
        expect(delivered).toEqual(["chosen reply"]);
        expect(JSON.stringify(capturedHistories)).not.toContain("PRIVATE_RULE_");
        expect(JSON.stringify(capturedContexts)).not.toContain("PRIVATE_RULE_");
        expect(JSON.stringify(result.personaResponses)).not.toContain("PRIVATE_RULE_");
        expect(JSON.stringify(context.responseReview.functionHistory)).not.toContain("PRIVATE_RULE_");
      }
    } finally {
      rules.mockRestore();
    }
  });

  it("clean/disabled rules cannot approve prose and tool review never checks arbitrary argument JSON", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    const rules = spyOn(ruleChecks, "checkResponseRules");
    try {
      for (const status of ["clean", "disabled"] as const) {
        const text = "A quiet character waits by the door while the rain falls outside.";
        rules.mockResolvedValue({ status });
        const context = makeReviewContext();
        context.responseReview.pending = [held(text, []).pendingResponse];
        const { provider } = makeProvider([]);
        let reviews = 0;
        Object.assign(provider, {
          callStructuredJSON: async () => {
            reviews++;
            return { success: true, data: { status: "pass" } };
          },
        });
        expect((await reviewResponseCandidate(context, provider, makeProviderConfig())).status).toBe("pass");
        expect(reviews).toBe(1);
      }
      rules.mockClear();
      const context = makeReviewContext();
      const first = held("", [], "function_call");
      first.data = { name: "mirror_action", args: { text: "PRIVATE_ARGUMENT_JSON" } };
      const { provider } = makeProvider([first, held("", [])]);
      Object.assign(provider, { callStructuredJSON: async () => ({ success: true, data: { status: "pass" } }) });
      await runToolLoop(makeParams(context, provider));
      expect(rules).not.toHaveBeenCalled();
      expect(context.responseReview.toolReviews).toBeGreaterThan(0);
    } finally {
      rules.mockRestore();
    }
  });
  const rejection = {
    status: "revise" as const,
    findings: [
      { category: "tool_use" as const, problem: "The target is invented.", direction: "Use the admitted target." },
    ],
  };

  it("delivers an approved dice tool while narration remains held for response review", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    const { RollDiceTool } = await import("@/tools/functionCalls/rollDiceTool");
    const { initializeLocalizer } = await import("@/utils/text/localizer");
    const { clearPersonaAppearances } = await import("@/utils/cache/personaAppearanceCacheStore");
    await initializeLocalizer();
    clearPersonaAppearances();
    const context = makeReviewContext();
    context.currentPersona.config.dice_rolling_enabled = true;
    context.streamingContext.deliveryReceipts = [];
    const sent = mock(async (_payload: unknown) => ({
      id: "900000000000000001",
      channelId: "ch_test",
      webhookId: null,
      author: { username: "Bot" },
    }));
    context.channel = {
      id: "ch_test",
      lastMessageId: null,
      send: sent,
      client: { rest: new REST() },
      isThread: () => false,
    } as unknown as ChatTurnContext["channel"];
    const delivered: string[] = [];
    const tool = new RollDiceTool();
    const first = held("I will roll.", delivered, "function_call");
    first.data = { name: tool.name, args: { dice: "d20" } };
    const { provider, capturedHistories } = makeProvider([first, held("A quiet nod.", delivered)]);
    const requests: ProviderStructuredJsonRequest[] = [];
    Object.assign(provider, {
      getTools: async () => [{ functionDeclarations: [tool] }],
      callStructuredJSON: async (request: ProviderStructuredJsonRequest) => {
        requests.push(request);
        expect(context.streamingContext.holdResponseText).toBe(true);
        expect(delivered).toEqual([]);
        expect(sent).toHaveBeenCalledTimes(request.schemaName === "tool_review" ? 0 : 1);
        return { success: true, data: { status: "pass" } };
      },
    });
    const execute = spyOn(realToolRegistry.ToolRegistry, "executeTool").mockImplementation(
      (name, args, toolContext) => {
        expect(name).toBe(tool.name);
        expect(context.streamingContext.holdResponseText).toBe(true);
        return tool.execute(args, toolContext);
      },
    );
    try {
      const result = await runToolLoop(makeParams(context, provider));
      expect(result.status).toBe("completed");
      expect(requests.map((request) => request.schemaName)).toEqual(["tool_review", "response_review"]);
      expect(sent).toHaveBeenCalledTimes(1);
      expect(context.streamingContext.deliveryReceipts).toMatchObject([
        { messageId: "900000000000000001", route: "bot", speaker: { personaId: context.currentPersona.persona_id } },
      ]);
      expect(capturedHistories[1]).toMatchObject([
        { functionResponse: { functionResponse: { response: { result: { message_id: "900000000000000001" } } } } },
      ]);
      expect(delivered).toEqual(["I will roll.", "A quiet nod."]);
    } finally {
      execute.mockRestore();
      clearPersonaAppearances();
    }
  });

  for (const name of ["create_long_term_memory", "mirror_action"]) {
    it(`${name}: approves the exact snapshot once and preserves pending narration until text review`, async () => {
      const { runToolLoop } = await import("@/utils/chat/toolLoop");
      const context = makeReviewContext();
      const delivered: string[] = [];
      const args = { target: "fixture", text: "Quiet fictional note", nested: { count: 2 } };
      const first = held("I will leave a note.", delivered, "function_call");
      first.data = { name, args };
      const { provider } = makeProvider([first, held("Done.", delivered)]);
      const packets: string[] = [];
      Object.assign(provider, {
        callStructuredJSON: async (request: ProviderStructuredJsonRequest) => {
          packets.push(request.userPrompt);
          expect(delivered).toEqual([]);
          if (request.schemaName === "tool_review") {
            expect(toolExecuteCalls).toEqual([]);
            args.text = "Mutation of original provider object";
          }
          request.onUsage?.({ inputTokens: 7, outputTokens: 2 });
          return { success: true, data: { status: "pass" } };
        },
      });
      const result = await runToolLoop(makeParams(context, provider));
      expect(toolExecuteCalls).toEqual([
        { name, args: { target: "fixture", text: "Quiet fictional note", nested: { count: 2 } } },
      ]);
      expect(packets[0]).toContain(
        `<proposed_tool_call status="not_executed">\n${name} ${JSON.stringify(toolExecuteCalls[0]?.args)}\n</proposed_tool_call>`,
      );
      expect(packets[1]).toContain(
        '<pending_candidate status="pending">\nI will leave a note.\nDone.\n</pending_candidate>',
      );
      expect(delivered).toEqual(["I will leave a note.", "Done."]);
      expect(result.usageEntries?.filter((entry) => entry.kind === "reviewer")).toHaveLength(2);
      expect(context.responseReview.toolReviews).toBe(1);
      expect(context.responseReview.responseReviews).toBe(1);
    });

    it(`${name}: pairs rejection, blocks identical retries and executes only the passed correction`, async () => {
      const { runToolLoop } = await import("@/utils/chat/toolLoop");
      const context = makeReviewContext();
      const { provider, capturedHistories } = makeProvider([
        makeFunctionCallResult(name, { target: "invented", text: "note" }),
        makeFunctionCallResult(name, { text: "note", target: "invented" }),
        makeFunctionCallResult(name, { target: "fixture", text: "note" }),
        { status: "completed" },
      ]);
      toolExecuteQueue.push({ success: true, data: { written: true } });
      const review = mock(async () => ({
        success: true,
        data: review.mock.calls.length === 1 ? rejection : { status: "pass" },
      }));
      Object.assign(provider, { callStructuredJSON: review });
      const result = await runToolLoop(makeParams(context, provider));
      expect(result.status).toBe("completed");
      expect(result.personaResponses).toEqual([]);
      expect(toolExecuteCalls).toEqual([{ name, args: { target: "fixture", text: "note" } }]);
      expect(review).toHaveBeenCalledTimes(2);
      const rejectedHistory = capturedHistories[2] as ResponseReviewState["functionHistory"];
      for (const entry of rejectedHistory) {
        expect(entry.functionResponse).toMatchObject({
          functionResponse: {
            name: entry.functionCall.name,
            response: { result: { status: "review_rejected", actionExecuted: false } },
          },
        });
      }
      expect(context.responseReview.toolCorrections).toBe(1);
      expect(context.responseReview.revisions).toBe(0);
      expect(hiddenToolNotices).toEqual([]);
    });

    it(`${name}: bounds changed proposals by the review budget without counting tool failures`, async () => {
      const { runToolLoop } = await import("@/utils/chat/toolLoop");
      const context = makeReviewContext();
      const { provider, capturedHistories } = makeProvider(
        Array.from({ length: MAX_TOOL_REVIEWS + 4 }, (_, index) =>
          makeFunctionCallResult(name, { target: `invented_${index}` }),
        ),
      );
      const review = mock(async () => ({ success: true, data: rejection }));
      Object.assign(provider, { callStructuredJSON: review });
      expect((await runToolLoop(makeParams(context, provider))).status).toBe("completed");
      expect(toolExecuteCalls).toEqual([]);
      expect(review).toHaveBeenCalledTimes(MAX_TOOL_REVIEWS);
      expect(capturedHistories).toHaveLength(MAX_TOOL_REVIEWS + 1);
      expect(context.responseReview.toolCorrections).toBe(MAX_TOOL_CORRECTIONS);
      expect(
        context.responseReview.functionHistory.every((entry) =>
          JSON.stringify(entry.functionResponse).includes("review_rejected"),
        ),
      ).toBe(true);
      expect(standardEmbedCalls).toEqual([]);
    });

    it(`${name}: unavailable permits independent requests but cannot approve a rejected correction`, async () => {
      const { runToolLoop } = await import("@/utils/chat/toolLoop");
      const context = makeReviewContext();
      const { provider } = makeProvider([
        makeFunctionCallResult(name, { target: "invented" }),
        makeFunctionCallResult(name, { target: "fixture" }),
        makeFunctionCallResult("other_action", { target: "fixture" }),
        makeFunctionCallResult(name, { target: "invented" }),
      ]);
      const review = mock(async () => ({
        success: true,
        data: review.mock.calls.length === 1 ? rejection : { status: "unavailable" },
      }));
      Object.assign(provider, { callStructuredJSON: review });
      expect((await runToolLoop(makeParams(context, provider))).status).toBe("completed");
      expect(toolExecuteCalls).toEqual([{ name: "other_action", args: { target: "fixture" } }]);
      expect(context.responseReview.unavailable).toBe(true);
      expect(review).toHaveBeenCalledTimes(2);
      expect(
        [0, 1, 3].every((index) =>
          JSON.stringify(context.responseReview.functionHistory[index]?.functionResponse).includes("review_rejected"),
        ),
      ).toBe(true);
    });

    it(`${name}: exhaustion permits a new request while retaining prior rejection across author fallback`, async () => {
      const { runToolLoop } = await import("@/utils/chat/toolLoop");
      const context = makeReviewContext();
      const { provider: first } = makeProvider([
        makeFunctionCallResult(name, { target: "invented" }),
        { status: "error" },
      ]);
      Object.assign(first, { callStructuredJSON: async () => ({ success: true, data: rejection }) });
      expect((await runToolLoop(makeParams(context, first))).status).toBe("error");
      context.responseReview.toolReviews = MAX_TOOL_REVIEWS;
      const { provider: fallback } = makeProvider([
        makeFunctionCallResult(name, { target: "invented" }),
        makeFunctionCallResult("other_action", { target: "fixture" }),
        makeFunctionCallResult(name, { target: "fixture" }),
      ]);
      const review = mock(async () => ({ success: true, data: { status: "pass" } }));
      Object.assign(fallback, { callStructuredJSON: review });
      await runToolLoop(makeParams(context, fallback));
      expect(toolExecuteCalls).toEqual([{ name: "other_action", args: { target: "fixture" } }]);
      expect(review).not.toHaveBeenCalled();
      expect(context.responseReview.toolReviews).toBe(MAX_TOOL_REVIEWS);
      expect(context.responseReview.unavailable).toBe(true);
    });

    it(`${name}: cancellation and follow-up during or after approval execute nothing`, async () => {
      const { runToolLoop } = await import("@/utils/chat/toolLoop");
      for (const followUp of [false, true]) {
        const context = makeReviewContext();
        const delivered: string[] = [];
        const pending = held("never send", delivered, "function_call");
        pending.data = { name, args: { target: "fixture" } };
        const { provider } = makeProvider([pending]);
        Object.assign(provider, {
          callStructuredJSON: async () => {
            hasStopRequest = true;
            isFollowUpRequest = followUp;
            return { success: true, data: { status: "pass" } };
          },
        });
        const result = await runToolLoop(makeParams(context, provider));
        expect(result.status).toBe(followUp ? "follow_up_interrupt" : "stopped_by_user");
        expect(toolExecuteCalls).toEqual([]);
        expect(delivered).toEqual([]);
        expect(context.responseReview.pending).toEqual([]);
        hasStopRequest = false;
        isFollowUpRequest = false;
      }
    });

    it(`${name}: a repeated successful action during response revision reuses history without replay`, async () => {
      const { runToolLoop } = await import("@/utils/chat/toolLoop");
      const context = makeReviewContext();
      const delivered: string[] = [];
      const args = { target: "fixture" };
      const data = { written: true };
      const message = "The action completed. Continue without repeating it.";
      toolExecuteQueue.push({ success: true, message, data });
      const { provider, capturedHistories } = makeProvider([
        makeFunctionCallResult(name, args),
        held("generic", delivered),
        makeFunctionCallResult(name, args),
        held("quiet", delivered),
      ]);
      let textReviews = 0;
      Object.assign(provider, {
        callStructuredJSON: async (request: ProviderStructuredJsonRequest) => ({
          success: true,
          data: request.schemaName === "response_review" && ++textReviews === 1 ? rejection : { status: "pass" },
        }),
      });
      await runToolLoop(makeParams(context, provider));
      expect(toolExecuteCalls).toEqual([{ name, args }]);
      expect(context.responseReview.functionHistory).toHaveLength(2);
      expect(context.responseReview.functionHistory[0]?.functionResponse).toEqual(
        context.responseReview.functionHistory[1]?.functionResponse,
      );
      expect(context.responseReview.toolReviews).toBe(1);
      expect(delivered).toEqual(["quiet"]);
      expect(capturedHistories).toHaveLength(4);
      const revisedHistory = capturedHistories[3] as Array<{
        functionResponse: { functionResponse: { response: { result: unknown; message?: string } } };
      }>;
      expect(revisedHistory).toHaveLength(2);
      for (const entry of revisedHistory)
        expect(entry.functionResponse.functionResponse.response).toEqual({ result: data, message });
    });

    it(`${name}: Off executes ordinarily without review or same-invocation replay suppression`, async () => {
      const { runToolLoop } = await import("@/utils/chat/toolLoop");
      const { provider } = makeProvider([
        makeFunctionCallResult(name, { target: "fixture" }),
        makeFunctionCallResult(name, { target: "fixture" }),
        { status: "completed" },
      ]);
      const review = mock(async () => ({ success: true, data: rejection }));
      Object.assign(provider, { callStructuredJSON: review });
      await runToolLoop(makeParams(makeContext(), provider));
      expect(toolExecuteCalls).toHaveLength(2);
      expect(review).not.toHaveBeenCalled();
    });
  }

  it("Off reuses a call an earlier invocation finished and tells the replacement model about it", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    const context = makeContext();
    const args = { target: "fixture" };
    const first = makeProvider([makeFunctionCallResult("lookup", args), { status: "error" }]);
    await runToolLoop(makeParams(context, first.provider));
    const fallback = makeProvider([makeFunctionCallResult("lookup", args), { status: "completed" }]);
    await runToolLoop(makeParams(context, fallback.provider));

    expect(toolExecuteCalls).toEqual([{ name: "lookup", args }]);
    const baseItems = (first.capturedContexts[0] as unknown[]).length;
    expect(first.capturedContexts.map((items) => (items as unknown[]).length)).toEqual([baseItems, baseItems]);
    expect((fallback.capturedContexts[0] as unknown[]).length).toBe(baseItems + 1);
    expect(JSON.stringify(fallback.capturedContexts[0])).toContain("lookup");
    expect(fallback.capturedHistories[1]).toHaveLength(1);
  });

  it("ends uncertain tool delivery before review, continuation, or a replacement invocation", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    for (const drafting of [false, true]) {
      toolExecuteCalls.length = 0;
      const context = drafting ? makeReviewContext() : makeContext();
      const delivered: string[] = [];
      if (context.responseReview) context.responseReview.pending = [held("pending", delivered).pendingResponse];
      toolExecuteQueue.push({ success: false, endTurn: true, data: { deliveryStatus: "unconfirmed" } });
      const first = makeProvider([makeFunctionCallResult("lookup", {}), { status: "completed" }]);
      const review = mock(async (_request: ProviderStructuredJsonRequest) => ({
        success: true,
        data: { status: "pass" },
      }));
      Object.assign(first.provider, { callStructuredJSON: review });
      const noticesBefore = hiddenToolNotices.length;
      expect((await runToolLoop(makeParams(context, first.provider))).status).toBe("error");
      const replacement = makeProvider([makeFunctionCallResult("lookup", {})]);
      expect((await runToolLoop(makeParams(context, replacement.provider))).status).toBe("error");
      expect(first.capturedHistories).toHaveLength(1);
      expect(replacement.capturedHistories).toHaveLength(0);
      expect(toolExecuteCalls).toHaveLength(1);
      expect(delivered).toEqual([]);
      expect(hiddenToolNotices.length).toBe(noticesBefore);
      expect(context.streamingContext.deliveryState?.unconfirmed).toBe(true);
      if (context.responseReview) expect(context.responseReview.pending).toEqual([]);
      expect(review.mock.calls.every(([request]) => request.schemaName === "tool_review")).toBe(true);
    }
  });

  it("Off reuse gives the replacement attempt the recorded continuation message and data without executing again", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    const context = makeContext();
    const args = { target: "Juno" };
    const data = { action: "hug", target: "Juno" };
    const message = "The gesture was delivered. Continue without repeating it.";
    toolExecuteQueue.push({ success: true, message, data });
    const first = makeProvider([makeFunctionCallResult("lookup", args), { status: "error" }]);
    await runToolLoop(makeParams(context, first.provider));
    const fallback = makeProvider([makeFunctionCallResult("lookup", args), { status: "completed" }]);
    await runToolLoop(makeParams(context, fallback.provider));

    expect(toolExecuteCalls).toEqual([{ name: "lookup", args }]);
    const history = fallback.capturedHistories[1] as Array<{
      functionResponse: { functionResponse: { response: { result: unknown; message?: string } } };
    }>;
    expect(history).toHaveLength(1);
    expect(history[0]?.functionResponse?.functionResponse?.response).toEqual({ result: data, message });
  });

  it("Off does not reuse a context-restart result, whose injected media a replacement attempt lacks", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    const context = makeContext();
    toolExecuteQueue.push({ success: true, data: { type: "context_restart_message_metadata" } });
    const first = makeProvider([makeFunctionCallResult("reveal_tool", {}), { status: "error" }]);
    await runToolLoop(makeParams(context, first.provider));
    expect(context.completedToolCalls?.size).toBe(0);

    const fallback = makeProvider([makeFunctionCallResult("reveal_tool", {}), { status: "completed" }]);
    await runToolLoop(makeParams(context, fallback.provider));
    expect(toolExecuteCalls).toHaveLength(2);
  });

  it("Off keeps a native prefill as the last item when it adds the earlier-calls notice", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    const context = makeContext();
    const prefill = "Mirri: Okay,";
    context.streamingContext.outputPrefill = prefill;
    context.contextItems.push({ role: "model", parts: [{ type: "text", text: prefill }] });
    const first = makeProvider([makeFunctionCallResult("lookup", { target: "fixture" }), { status: "error" }]);
    await runToolLoop(makeParams(context, first.provider));
    const fallback = makeProvider([{ status: "completed" }]);
    await runToolLoop(makeParams(context, fallback.provider));

    const items = fallback.capturedContexts[0] as Array<{ role: string; parts: Array<{ text: string }> }>;
    expect(items.at(-1)?.parts[0]?.text).toBe(prefill);
    expect(items.at(-2)?.parts[0]?.text).toContain("lookup");
  });

  it.each([
    false,
    true,
  ])("preserves tool history and prefill when adding the narration notice (drafting %s)", async (drafting) => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    const context = drafting ? makeReviewContext() : makeContext();
    const prefill = "Mirri: Okay,";
    context.streamingContext.outputPrefill = prefill;
    context.contextItems.push({ role: "model", parts: [{ type: "text", text: prefill }] });
    const delivered: string[] = [];
    const narration = "Handled that.";
    const toolCall = drafting
      ? { ...held(narration, delivered, "function_call"), data: { name: "lookup", args: { target: "fixture" } } }
      : makeFunctionCallResult("lookup", { target: "fixture" }, narration);
    const { provider, capturedContexts, capturedHistories } = makeProvider([
      toolCall,
      drafting ? held("quiet", delivered) : { status: "completed", accumulatedText: "quiet" },
    ]);
    Object.assign(provider, { callStructuredJSON: async () => ({ success: true, data: { status: "pass" } }) });

    await runToolLoop(makeParams(context, provider));

    const firstContext = capturedContexts[0] as StructuredContextItem[];
    const secondContext = capturedContexts[1] as StructuredContextItem[];
    expect(firstContext.at(-1)?.role).toBe("model");
    expect(secondContext.slice(0, -1)).toEqual(firstContext.slice(0, -1));
    expect(secondContext.at(-1)?.role).toBe("user");
    expect(secondContext.at(-1)?.parts[0]?.type).toBe("text");
    expect(context.contextItems).toEqual(firstContext);
    const secondHistory = capturedHistories[1] as ToolHistoryEntry[];
    expect(secondHistory[0]?.preToolCallTextParts).toEqual([
      { type: "text", text: prefill },
      { type: "text", text: narration },
    ]);
    const { buildOpenAICompatibleMessages } = await import(
      "@/providers/openaiCompatible/openaiCompatibleMessageBuilder"
    );
    const messages = await buildOpenAICompatibleMessages({
      adapterName: "DeepseekStreamAdapter",
      contextItems: secondContext,
      currentTurnModelParts: [],
      functionInteractionHistory: secondHistory,
      requiresReasoningContentReplay: true,
    });
    const notice = secondContext.at(-1)?.parts[0];
    expect(messages.slice(-3).map((message) => message.role)).toEqual(["user", "assistant", "tool"]);
    expect(messages.at(-3)?.content).toBe(notice?.type === "text" ? notice.text : undefined);
    expect(messages.at(-2)).toMatchObject({ content: prefill + narration, reasoning_content: "" });
    expect(messages.at(-1)?.content).toBe(JSON.stringify(secondHistory[0]?.functionResponse));
  });

  it("keeps a native prefill last when a revision instruction is added", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    const context = makeReviewContext();
    const prefill = "Mirri: Okay,";
    context.streamingContext.outputPrefill = prefill;
    context.contextItems.push({ role: "model", parts: [{ type: "text", text: prefill }] });
    const delivered: string[] = [];
    const { provider, capturedContexts } = makeProvider([held("first draft", delivered), held("quiet", delivered)]);
    let textReviews = 0;
    Object.assign(provider, {
      callStructuredJSON: async (request: ProviderStructuredJsonRequest) => ({
        success: true,
        data: request.schemaName === "response_review" && ++textReviews === 1 ? rejection : { status: "pass" },
      }),
    });

    await runToolLoop(makeParams(context, provider));

    const second = capturedContexts[1] as Array<{ parts: Array<{ text?: string }> }>;
    expect(second.at(-1)?.parts[0]?.text).toBe(prefill);
    expect(second.at(-2)?.parts[0]?.text).toContain("Editor notes");
  });

  it("applies the two turn-wide correction opportunities across independent chains and fallback", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    const context = makeReviewContext();
    const { provider: first } = makeProvider([
      makeFunctionCallResult("lookup", { target: "invented" }),
      makeFunctionCallResult("lookup", { target: "fixture" }),
      { status: "error" },
    ]);
    let calls = 0;
    Object.assign(first, {
      callStructuredJSON: async () => ({ success: true, data: ++calls === 1 ? rejection : { status: "pass" } }),
    });
    await runToolLoop(makeParams(context, first));
    const { provider } = makeProvider([
      makeFunctionCallResult("mirror_action", { target: "invented" }),
      makeFunctionCallResult("mirror_action", { target: "fixture" }),
      makeFunctionCallResult("other_action", { target: "invented" }),
      makeFunctionCallResult("other_action", { target: "fixture" }),
      { status: "completed" },
    ]);
    calls = 0;
    Object.assign(provider, {
      callStructuredJSON: async () => ({ success: true, data: ++calls === 2 ? { status: "pass" } : rejection }),
    });
    await runToolLoop(makeParams(context, provider));
    expect(context.responseReview.toolCorrections).toBe(MAX_TOOL_CORRECTIONS);
    expect(toolExecuteCalls.map((call) => call.name)).toEqual(["lookup", "mirror_action"]);
    expect(context.responseReview.toolReviews).toBe(6);
  });

  it("reviews each actual call independently with prior successful effects as evidence", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    const context = makeReviewContext();
    const { provider } = makeProvider([
      makeFunctionCallResult("lookup", { target: "fixture" }),
      makeFunctionCallResult("mirror_action", { target: "invented" }),
      { status: "completed" },
    ]);
    const packets: string[] = [];
    Object.assign(provider, {
      callStructuredJSON: async (request: ProviderStructuredJsonRequest) => {
        packets.push(request.userPrompt);
        return { success: true, data: packets.length === 1 ? { status: "pass" } : rejection };
      },
    });
    await runToolLoop(makeParams(context, provider));
    expect(toolExecuteCalls.map((call) => call.name)).toEqual(["lookup"]);
    expect(packets[1]).toContain("<earlier_tool_calls>\nlookup ");
    expect(packets[1]).toContain('<proposed_tool_call status="not_executed">\nmirror_action ');
    expect(context.responseReview.toolReviews).toBe(2);
  });

  it("reviews a later part of a multi-part request after another call of the same tool was finally rejected", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    const context = makeReviewContext();
    const { provider } = makeProvider([
      makeFunctionCallResult("mirror_action", { target: "fixture_first" }),
      makeFunctionCallResult("mirror_action", { target: "invented" }),
      makeFunctionCallResult("mirror_action", { target: "invented_again" }),
      makeFunctionCallResult("mirror_action", { target: "fixture_second" }),
      { status: "completed" },
    ]);
    const review = mock(async () => ({
      success: true,
      data: [2, 3].includes(review.mock.calls.length) ? rejection : { status: "pass" },
    }));
    Object.assign(provider, { callStructuredJSON: review });
    expect((await runToolLoop(makeParams(context, provider))).status).toBe("completed");
    expect(toolExecuteCalls).toEqual([
      { name: "mirror_action", args: { target: "fixture_first" } },
      { name: "mirror_action", args: { target: "fixture_second" } },
    ]);
    expect(review).toHaveBeenCalledTimes(4);
    expect(context.responseReview.toolCorrections).toBe(1);
  });

  it("ends the turn when a finally rejected request is proposed again instead of iterating to the cap", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    const context = makeReviewContext();
    const delivered: string[] = [];
    const narrated = held("Setting that up.", delivered, "function_call");
    narrated.data = { name: "mirror_action", args: { target: "invented" } };
    const { provider, capturedHistories } = makeProvider([
      narrated,
      makeFunctionCallResult("mirror_action", { target: "invented_again" }),
      ...Array.from({ length: 10 }, () => makeFunctionCallResult("mirror_action", { target: "invented_again" })),
    ]);
    const kinds: Array<string | undefined> = [];
    Object.assign(provider, {
      callStructuredJSON: async (request: ProviderStructuredJsonRequest) => {
        kinds.push(request.schemaName);
        return { success: true, data: request.schemaName === "tool_review" ? rejection : { status: "pass" } };
      },
    });
    expect((await runToolLoop(makeParams(context, provider))).status).toBe("completed");
    expect(capturedHistories).toHaveLength(3);
    expect(kinds).toEqual(["tool_review", "tool_review", "response_review"]);
    expect(toolExecuteCalls).toEqual([]);
    expect(delivered).toEqual(["Setting that up."]);
    expect(standardEmbedCalls).toEqual([]);
  });

  it("reviews spoken scripts without disabling later tool or response reviews and redacts completed speech evidence", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    const context = makeReviewContext();
    const script = "Let the lantern stay lit.";
    const args = { title: "invitation", script, voice_instructions: "Speak softly" };
    const delivered: string[] = [];
    const { provider } = makeProvider([
      makeFunctionCallResult("generate_voice_message", args),
      makeFunctionCallResult("mirror_action", { target: "fixture" }),
      held("I am here.", delivered),
    ]);
    const tools = await provider.getTools(context.tomoriState);
    const packets: Array<{ kind: string | undefined; prompt: string }> = [];
    Object.assign(provider, {
      getTools: async () => [
        ...tools,
        {
          functionDeclarations: [
            {
              name: "generate_voice_message",
              parameters: {
                type: "object",
                properties: {
                  title: { type: "string" },
                  script: { type: "string" },
                  voice_instructions: { type: "string" },
                },
                required: ["title", "script"],
              },
            },
          ],
        },
      ],
      callStructuredJSON: async (request: ProviderStructuredJsonRequest) => {
        packets.push({ kind: request.schemaName, prompt: request.userPrompt });
        return { success: true, data: { status: "pass" } };
      },
    });
    await runToolLoop(makeParams(context, provider));
    expect(packets.map((packet) => packet.kind)).toEqual(["tool_review", "tool_review", "response_review"]);
    expect(packets[0]?.prompt).toContain(JSON.stringify(args));
    expect(packets[1]?.prompt).not.toContain(script);
    expect(packets[1]?.prompt).toContain(
      JSON.stringify({ script_characters: script.length, instruction_characters: args.voice_instructions.length }),
    );
    expect(toolExecuteCalls.map((call) => call.name)).toEqual(["generate_voice_message", "mirror_action"]);
    expect(context.responseReview.unavailable).toBe(false);
    expect(delivered).toEqual(["I am here."]);
    expect(
      buildReviewerPacket(context, "", 64000, await provider.getTools(context.tomoriState), {
        name: "generate_voice_message",
        args: { ...args, script: `sk-proj-${"a".repeat(30)}` },
      }),
    ).toBe("tool_arguments_redacted");
  });

  it("with Tool Calls unchecked, executes calls unreviewed and omits tool evidence from reply review", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    const context = makeReviewContext();
    context.currentPersona.config.response_review_items = ["persona", "examples", "history", "context"];
    context.responseReview.reviewItems = [...context.currentPersona.config.response_review_items];
    const delivered: string[] = [];
    const { provider } = makeProvider([
      makeFunctionCallResult("lookup", { target: "fixture" }),
      held("Found it.", delivered),
    ]);
    const providerConfig = {
      ...makeProviderConfig(),
      tools: [{ functionDeclarations: [{ name: "lookup", parameters: { type: "object", properties: {} } }] }],
    };
    const calls: Array<{ prompt: string; schema: unknown }> = [];
    Object.assign(provider, {
      callStructuredJSON: async (request: ProviderStructuredJsonRequest, schema: unknown) => {
        calls.push({ prompt: request.userPrompt, schema });
        return { success: true, data: { status: "pass" } };
      },
    });
    await runToolLoop({ ...makeParams(context, provider), providerConfig });
    expect(toolExecuteCalls.map((call) => call.name)).toEqual(["lookup"]);
    expect(context.responseReview.toolReviews).toBe(0);
    expect(calls).toHaveLength(1);
    expect(delivered).toEqual(["Found it."]);
    const [review] = calls;
    expect(review?.prompt).not.toContain("<earlier_tool_calls>");
    expect(review?.prompt).not.toContain("<available_tools>");
    expect(review?.prompt).not.toContain("tool_corrections=");
    expect(JSON.stringify(review?.schema)).not.toContain("tool_use");
  });

  it("bounds review calls for independent requests without borrowing the response budget", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    const context = makeReviewContext();
    const { provider } = makeProvider([
      ...Array.from({ length: MAX_TOOL_REVIEWS + 2 }, (_, index) =>
        makeFunctionCallResult("mirror_action", { target: `fixture_${index}` }),
      ),
      { status: "completed" },
    ]);
    const review = mock(async () => ({ success: true, data: { status: "pass" } }));
    Object.assign(provider, { callStructuredJSON: review });
    await runToolLoop(makeParams(context, provider));
    expect(toolExecuteCalls).toHaveLength(MAX_TOOL_REVIEWS + 2);
    expect(review).toHaveBeenCalledTimes(MAX_TOOL_REVIEWS);
    expect(context.responseReview.unavailable).toBe(true);
    expect(context.responseReview.responseReviews).toBe(0);
  });

  it("canonicalizes nested argument order while retaining changed effects", () => {
    const first = { name: "lookup", args: { target: "fixture", nested: { b: 2, a: 1 } } };
    expect(toolRequestIdentity(first)).toBe(
      toolRequestIdentity({ name: "lookup", args: { nested: { a: 1, b: 2 }, target: "fixture" } }),
    );
    expect(toolRequestIdentity(first)).not.toBe(
      toolRequestIdentity({ ...first, args: { ...first.args, target: "other" } }),
    );
  });
  it("tool refusal, malformed output and operation failure end review without injecting refusal feedback", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    for (const failure of ["refusal", "malformed", "throw"] as const) {
      toolExecuteCalls = [];
      const context = makeReviewContext();
      const { provider } = makeProvider([
        makeFunctionCallResult("mirror_action", { target: "fixture" }),
        makeFunctionCallResult("lookup", { target: "fixture" }),
        { status: "completed" },
      ]);
      let calls = 0;
      Object.assign(provider, {
        callStructuredJSON: async () => {
          calls++;
          if (failure === "throw") throw new Error("PRIVATE_REFUSAL");
          return failure === "refusal"
            ? { success: false, failure: "refusal" }
            : { success: true, data: { status: "revise", findings: [] } };
        },
      });
      await runToolLoop(makeParams(context, provider));
      expect(calls).toBe(1);
      expect(toolExecuteCalls).toHaveLength(2);
      expect(context.responseReview.feedback).toBeUndefined();
      expect(JSON.stringify(context.responseReview.functionHistory)).not.toContain("PRIVATE_REFUSAL");
    }
  });

  it("tool reviewer cancellation aborts a pending transport and ignores its late approval", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    const context = makeReviewContext();
    const { provider } = makeProvider([makeFunctionCallResult("mirror_action", { target: "fixture" })]);
    let lateApproval!: (value: unknown) => void;
    let aborted = false;
    Object.assign(provider, {
      callStructuredJSON: (request: ProviderStructuredJsonRequest) => {
        request.abortSignal?.addEventListener(
          "abort",
          () => {
            aborted = true;
          },
          { once: true },
        );
        queueMicrotask(() => requestFollowUp(context.channel.id, "fixture-user"));
        return new Promise((resolve) => {
          lateApproval = resolve;
        });
      },
    });
    try {
      const result = await runToolLoop(makeParams(context, provider));
      expect(result.personaResponses).toEqual([]);
      expect(aborted).toBe(true);
      lateApproval({ success: true, data: { status: "pass" } });
      await Promise.resolve();
      expect(toolExecuteCalls).toEqual([]);
      expect(context.responseReview.unavailable).toBe(false);
    } finally {
      deleteStopRequest(context.channel.id);
    }
  });

  it("tool evidence with redacted effects or a missing definition becomes unavailable", async () => {
    const { runToolLoop } = await import("@/utils/chat/toolLoop");
    for (const mode of ["secret", "definition"] as const) {
      toolExecuteCalls = [];
      const context = makeReviewContext();
      const args = mode === "secret" ? { api_key: "PRIVATE_KEY" } : { target: "fixture" };
      const { provider } = makeProvider([makeFunctionCallResult("mirror_action", args), { status: "completed" }]);
      if (mode === "definition") Object.assign(provider, { getTools: async () => [] });
      const review = mock(async () => ({ success: true, data: { status: "pass" } }));
      Object.assign(provider, { callStructuredJSON: review });
      await runToolLoop(makeParams(context, provider));
      expect(review).not.toHaveBeenCalled();
      expect(context.responseReview.unavailable).toBe(true);
      expect(toolExecuteCalls).toEqual([{ name: "mirror_action", args }]);
    }
  });
});
