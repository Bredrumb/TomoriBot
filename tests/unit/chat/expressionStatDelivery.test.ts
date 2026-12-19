import * as stm from "@/utils/cache/shortTermMemoryCache";
import * as quotas from "@/utils/quota/textQuotaManager";
import { afterAll, beforeAll, beforeEach, describe, expect, it, spyOn } from "bun:test";
import type { RecordStatInput } from "@/utils/db/repositories/StatRepository";
import type { ChatIncoming, ChatTurnContext, GenerationTurnResult, SceneTurnMetadata } from "@/utils/chat/types";
import { statRepository } from "@/utils/db/repositories";
import { runPostTurnEffects } from "@/utils/chat/postTurnEffects";
import { flushProseMetrics } from "@/utils/chat/proseMetrics";
import { RULESET_VERSION } from "@/utils/chat/proseRules";
import { ContextItemTag } from "@/types/misc/context";
import { initializeLocalizer } from "@/utils/text/localizer";
import { createPersona } from "../../helpers/fixtures";
import { createResponseReviewState, recordResponseReviewUsage } from "@/utils/chat/responseReview";
import type { TurnUsageEntry } from "@/utils/chat/responseReview";
import { buildSceneTextQuotaTriggerKey } from "@/utils/chat/sceneTurn";
import { discordPresenceRetention } from "@/utils/cache/discordPresenceRetention";
import { log } from "@/utils/misc/logger";
import { metricSampleRepository } from "@/utils/db/repositories/MetricSampleRepository";

const recorded: RecordStatInput[] = [];
const metricSpy = spyOn(log, "metric").mockImplementation(() => {});
const sampleSpy = spyOn(metricSampleRepository, "recordSample").mockResolvedValue(undefined);

// Spy on the live singleton rather than mocking the repositories barrel because Bun's mock.module is
// process-global and breaks spies in later files.
const recordStatSpy = spyOn(statRepository, "recordStat").mockImplementation((input: RecordStatInput) => {
  recorded.push(input);
});

const SERVER_ID = 7;
const USER_ID = 42;
const LINEAGE_ID = 5;

function metricKeys(metric: string): string[] {
  return recorded.filter((entry) => entry.metric === metric).map((entry) => entry.metricKey ?? "");
}

function makeContext(): ChatTurnContext {
  const channel = {
    // Unique per context so the delivered-identity and self-reply channel caches
    // never carry state between cases.
    id: `channel_${Math.random().toString(36).slice(2)}`,
    isThread: () => false,
  };
  const message = { id: "message_1", channel, createdTimestamp: Date.now() };
  const incoming = {
    client: { channels: { fetch: async () => null } },
    message,
    isFromQueue: false,
    retryCount: 0,
    skipLock: false,
    isPersonaJob: false,
    isUserImpersonation: false,
    textQuotaSource: "user",
  } as unknown as ChatIncoming;
  const tomoriState = createPersona({
    server_id: SERVER_ID,
    persona_lineage_id: LINEAGE_ID,
    config: { thought_log_channel_disc_id: null, private_channel_ids: [] },
  });

  return {
    client: incoming.client,
    message,
    channel,
    guild: { id: "123456789012345678" },
    locale: "en-US",
    turn: { lockedTurn: { admission: { incoming } }, personaIndex: 0, totalPersonas: 1 },
    currentPersona: { ...tomoriState, persona_id: 3, persona_nickname: "Tomori" },
    tomoriState,
    triggererUserId: USER_ID,
    contextItems: [],
    streamingContext: { disableYouTubeProcessing: false },
    shouldSurfaceUserErrors: false,
    isUserImpersonation: false,
    isDMChannel: false,
    isFromQueue: false,
    shouldApplyTextQuota: false,
    textCredentialSource: "personal",
    simplifiedMessages: [],
    reunionPresence: null,
  } as unknown as ChatTurnContext;
}

function makeResult(overrides: Partial<GenerationTurnResult>): GenerationTurnResult {
  return {
    status: "completed",
    streamResults: [],
    personaResponses: [{ text: "placeholder", personaName: "Tomori", personaId: 3, personaLineageId: LINEAGE_ID }],
    ...overrides,
  };
}

describe("emoji stats count only what Discord accepted", () => {
  beforeAll(async () => {
    await initializeLocalizer();
  });

  it.each([
    { kind: "text", isDMChannel: false, retained: true },
    { kind: "tool", isDMChannel: false, retained: true },
    { kind: "empty", isDMChannel: false, retained: false },
    { kind: "text", isDMChannel: true, retained: false },
  ])("retains guild presence after $kind delivery with DM=$isDMChannel", async ({ kind, isDMChannel, retained }) => {
    const context = makeContext();
    context.serverDiscId = "100000000000000001";
    context.userDiscId = "200000000000000001";
    context.isDMChannel = isDMChannel;
    const retain = spyOn(discordPresenceRetention, "retain").mockImplementation(() => {});
    try {
      await runPostTurnEffects(
        context,
        makeResult({
          ...(kind === "text" ? {} : { personaResponses: [] }),
          toolResponseDelivered: kind === "tool",
        }),
      );
      if (retained) expect(retain).toHaveBeenCalledWith(context.serverDiscId, context.userDiscId);
      else expect(retain).not.toHaveBeenCalled();
    } finally {
      retain.mockRestore();
    }
  });

  afterAll(() => {
    recordStatSpy.mockRestore();
    metricSpy.mockRestore();
    sampleSpy.mockRestore();
  });

  beforeEach(() => {
    recorded.length = 0;
    metricSpy.mockClear();
    sampleSpy.mockClear();
  });

  it("batches only delivered prose and keeps rewrite outcomes and late usage separate", async () => {
    await flushProseMetrics();
    sampleSpy.mockClear();
    const context = makeContext();
    const text = "Not a gift. A debt. Not a friend. A rival.";
    context.streamingContext = { disableYouTubeProcessing: false };
    const result = makeResult({ personaResponses: [{ text, personaName: "Mirri", personaId: 3 }] });
    await runPostTurnEffects(context, result);
    context.currentPersona.config.response_drafting_enabled = true;
    const review = createResponseReviewState(context);
    if (!review) throw new Error("Missing review fixture");
    context.responseReview = review;
    review.revisions = 1;
    review.revisionDraft = text;
    review.draftMeasurements.push(
      {
        revision: false,
        checker: "built_in",
        status: "report",
        hits: { negation_reframe: 2 },
        omitted: true,
        verdict: "revise",
        categories: ["voice"],
      },
      {
        revision: true,
        checker: "built_in",
        status: "report",
        hits: { negation_reframe: 2 },
        omitted: false,
        verdict: "pass",
      },
    );
    await runPostTurnEffects(context, { ...result, usageEntries: review.usage });
    recordResponseReviewUsage(review, {
      kind: "reviewer",
      model: "reviewer",
      source: "measured",
      usage: { inputTokens: 30, outputTokens: 12 },
    });
    expect(sampleSpy.mock.calls.some(([name]) => name === "response_prose")).toBe(false);
    await flushProseMetrics();
    await flushProseMetrics();
    const samples = sampleSpy.mock.calls.filter(([name]) => name === "response_prose");
    expect(samples).toHaveLength(1);
    expect(samples[0]?.[1]).toMatchObject({
      ruleset_version: RULESET_VERSION,
      groups: [
        {
          model: context.tomoriState.llm.llm_codename,
          locale: "en-US",
          length: "10_to_50",
          delivered: 2,
          delivered_negation_reframe: 2,
          drafting_turns: 1,
          draft_revise: 1,
          draft_finding_voice: 1,
          rewrites: 1,
          revision_pass: 1,
          draft_evidence_omitted: 1,
          draft_built_in_report: 1,
          draft_negation_reframe_revise: 1,
          persisted_negation_reframe: 1,
          reviewer_input_tokens: 30,
          reviewer_output_tokens: 12,
        },
      ],
    });
    const encoded = JSON.stringify(samples);
    for (const value of [text, "Mirri", context.channel.id, context.message.id]) expect(encoded).not.toContain(value);
  });

  it("measures sent replies with drafting off and honors history and word boundaries", async () => {
    await flushProseMetrics();
    sampleSpy.mockClear();
    const context = makeContext();
    context.contextItems = ["Where?", "How?"].map((text) => ({
      role: "model",
      metadataTag: ContextItemTag.DIALOGUE_HISTORY,
      sender: { type: "persona", name: "Mirri", id: "3" },
      parts: [{ type: "text", text: `Mirri: ${text}` }],
    }));
    for (const n of [9, 10, 50, 51]) {
      const text = `${"word ".repeat(n - 1)}really?`;
      context.tomoriState.config.response_review_items = n === 9 ? ["history"] : [];
      await runPostTurnEffects(
        context,
        makeResult({ personaResponses: [{ text, personaName: "Mirri", personaId: 3 }] }),
      );
    }
    await runPostTurnEffects(context, makeResult({ personaResponses: [] }));
    await flushProseMetrics();
    const sample = sampleSpy.mock.calls.find(([name]) => name === "response_prose")?.[1];
    expect(sample?.groups).toMatchObject([
      { length: "under_10", delivered: 1, delivered_question_ending: 1 },
      { length: "10_to_50", delivered: 2 },
      { length: "over_50", delivered: 1 },
    ]);
    expect(JSON.stringify(sample?.groups).match(/delivered_question_ending/g)).toHaveLength(1);
  });

  it("recovers history for delivery when review failed before selecting replies", async () => {
    await flushProseMetrics();
    sampleSpy.mockClear();
    for (const mode of ["unavailable", "disabled", "empty"]) {
      const context = makeContext();
      context.streamingContext = { disableYouTubeProcessing: false };
      context.currentPersona.config.response_drafting_enabled = true;
      context.currentPersona.config.response_review_items = mode === "disabled" ? [] : ["history"];
      context.contextItems = ["Where?", "How?"].map((text) => ({
        role: "model",
        metadataTag: ContextItemTag.DIALOGUE_HISTORY,
        sender: { type: "persona", name: "Mirri", id: "3" },
        parts: [{ type: "text", text: `Mirri: ${text}\n[System: Reactions on this message: 👍]` }],
      }));
      const review = createResponseReviewState(context);
      if (!review) throw new Error("Missing review fixture");
      context.responseReview = review;
      review.unavailable = true;
      if (mode === "empty") review.rules.priorReplies = [];
      await runPostTurnEffects(
        context,
        makeResult({ personaResponses: [{ text: "Who?", personaName: "Mirri", personaId: 3 }] }),
      );
    }
    await flushProseMetrics();
    const sample = sampleSpy.mock.calls.find(([name]) => name === "response_prose")?.[1];
    expect(sample?.groups).toMatchObject([{ delivered: 3, delivered_question_ending: 1 }]);
  });

  it("emits one private-safe turn sample and persists per-model cache stats", async () => {
    const context = makeContext();
    const usage = { inputTokens: 1200, outputTokens: 30, cacheReadTokens: 800, cacheWriteTokens: 200, costUsd: 0.02 };
    await runPostTurnEffects(
      context,
      makeResult({
        streamResults: [
          { status: "completed", usage },
          { status: "completed", usage },
        ],
      }),
    );
    const fields = {
      provider: context.tomoriState.llm.llm_provider,
      model: context.tomoriState.llm.llm_codename,
      credential_source: "personal",
      source: "measured",
      input_tokens: 2400,
      output_tokens: 60,
      cache_read_tokens: 1600,
      cache_write_tokens: 400,
      cost_usd: 0.04,
    };
    expect(metricSpy.mock.calls.filter(([name]) => name === "turn_usage")).toEqual([["turn_usage", fields]]);
    expect(sampleSpy).toHaveBeenCalledWith("turn_usage", fields);
    expect(
      recorded.filter(
        ({ metric }) => metric === "tokens_in" || metric === "cache_read_tokens" || metric === "cache_write_tokens",
      ),
    ).toEqual([
      expect.objectContaining({ metric: "tokens_in", delta: 2400, metricKey: fields.model }),
      expect.objectContaining({ metric: "cache_read_tokens", delta: 1600, metricKey: fields.model }),
      expect.objectContaining({ metric: "cache_write_tokens", delta: 400, metricKey: fields.model }),
    ]);
  });

  it("uses the review ledger once for turn totals and each entry's model for cache stats", async () => {
    const context = makeContext();
    await runPostTurnEffects(
      context,
      makeResult({
        streamResults: [{ status: "completed", usage: { inputTokens: 9999, outputTokens: 999 } }],
        usageEntries: [
          {
            kind: "author",
            source: "measured",
            model: "author",
            usage: { inputTokens: 100, outputTokens: 10, cacheReadTokens: 50, cacheWriteTokens: 0, costUsd: 0.01 },
          },
          {
            kind: "reviewer",
            source: "measured",
            model: "reviewer",
            usage: { inputTokens: 200, outputTokens: 20, cacheReadTokens: 80, cacheWriteTokens: 0, costUsd: 0.02 },
            credentialProvider: "openrouter",
          },
        ],
      }),
    );
    expect(recorded.filter(({ metric }) => metric.startsWith("reviewer_tokens_"))).toEqual([
      expect.objectContaining({ metric: "reviewer_tokens_in", delta: 200, credentialProvider: "openrouter" }),
      expect.objectContaining({ metric: "reviewer_tokens_out", delta: 20, credentialProvider: "openrouter" }),
    ]);
    expect(metricSpy.mock.calls.filter(([name]) => name === "turn_usage")).toEqual([
      [
        "turn_usage",
        {
          provider: context.tomoriState.llm.llm_provider,
          model: context.tomoriState.llm.llm_codename,
          credential_source: "personal",
          source: "measured",
          input_tokens: 300,
          output_tokens: 30,
          cache_read_tokens: 130,
          cache_write_tokens: 0,
          cost_usd: 0.03,
        },
      ],
    ]);
    expect(recorded.filter(({ metric }) => metric === "cache_read_tokens")).toEqual([
      expect.objectContaining({ metricKey: "author", delta: 50 }),
      expect.objectContaining({ metricKey: "reviewer", delta: 80 }),
    ]);
  });

  it("labels estimated review usage and mixed ledgers as estimated without losing measured cache stats", async () => {
    const estimated: TurnUsageEntry = {
      kind: "author",
      model: "author",
      source: "estimated",
      usage: { inputTokens: 30, outputTokens: 4 },
    };
    const measured: TurnUsageEntry = {
      kind: "reviewer",
      model: "reviewer",
      source: "measured",
      usage: { inputTokens: 200, outputTokens: 20, cacheReadTokens: 80, cacheWriteTokens: 0, costUsd: 0.02 },
    };
    for (const entries of [[estimated], [measured, estimated]]) {
      metricSpy.mockClear();
      sampleSpy.mockClear();
      recorded.length = 0;
      const mixed = entries.length > 1;
      await runPostTurnEffects(makeContext(), makeResult({ usageEntries: entries }));
      const calls = metricSpy.mock.calls.filter(([name]) => name === "turn_usage");
      expect(calls).toHaveLength(1);
      expect(calls[0]?.[1]).toMatchObject({
        source: "estimated",
        input_tokens: mixed ? 230 : 30,
        output_tokens: mixed ? 24 : 4,
        cache_read_tokens: "unknown",
        cache_write_tokens: "unknown",
      });
      expect(calls[0]?.[1]).not.toHaveProperty("cost_usd");
      expect(sampleSpy).toHaveBeenCalledWith("turn_usage", calls[0]?.[1]);
      expect(recorded.filter((entry) => entry.metric === "cache_read_tokens")).toEqual(
        mixed ? [expect.objectContaining({ metricKey: "reviewer", delta: 80 })] : [],
      );
    }
  });

  it("emits unknown cache counts for unreported usage, including estimated DM turns", async () => {
    for (const measured of [true, false]) {
      metricSpy.mockClear();
      const context = makeContext();
      context.isDMChannel = !measured;
      await runPostTurnEffects(
        context,
        makeResult({
          streamResults: measured ? [{ status: "completed", usage: { inputTokens: 100, outputTokens: 10 } }] : [],
        }),
      );
      const calls = metricSpy.mock.calls.filter(([name]) => name === "turn_usage");
      expect(calls).toHaveLength(1);
      expect(calls[0]?.[1]).toMatchObject({
        source: measured ? "measured" : "estimated",
        cache_read_tokens: "unknown",
        cache_write_tokens: "unknown",
      });
      expect(calls[0]?.[1]).not.toHaveProperty("cost_usd");
    }
  });

  it("ignores emoji that only exist in the [Scene Metadata] block", async () => {
    const context = makeContext();
    await runPostTurnEffects(
      context,
      makeResult({
        streamResults: [{ status: "completed", accumulatedText: "hey <:Smile:111>" }],
        personaResponses: [
          {
            // Short-term-memory payload: delivered text plus the `<details>` drain, which never reached Discord.
            text: "hey <:Smile:111>\n\n[Scene Metadata]\nshe grins <:Sneaky:222>",
            personaName: "Tomori",
            personaId: 3,
            personaLineageId: LINEAGE_ID,
          },
        ],
      }),
    );

    expect(metricKeys("emoji_used")).toEqual(["Smile"]);
  });

  it("counts emoji delivered before a tool call, not just the final stream segment", async () => {
    const context = makeContext();
    await runPostTurnEffects(
      context,
      makeResult({
        streamResults: [
          { status: "function_call", accumulatedText: "gimme a sec <:Think:111>" },
          { status: "completed", accumulatedText: "found it <:Smile:222> <:Smile:222>" },
        ],
        personaResponses: [
          {
            text: "found it <:Smile:222> <:Smile:222>",
            personaName: "Tomori",
            personaId: 3,
            personaLineageId: LINEAGE_ID,
          },
        ],
      }),
    );

    const emojiStats = recorded.filter((entry) => entry.metric === "emoji_used");
    expect(emojiStats.map((entry) => [entry.metricKey, entry.delta ?? 1])).toEqual([
      ["Think", 1],
      ["Smile", 2],
    ]);
  });

  it("accounts for author attempts and reviewer spend on cancellation without recording dialogue", async () => {
    const context = makeContext();
    await runPostTurnEffects(
      context,
      makeResult({
        status: "stopped_by_user",
        personaResponses: [],
        usageEntries: [
          { kind: "author", source: "measured", model: "first-author", usage: { inputTokens: 11, outputTokens: 7 } },
          { kind: "reviewer", source: "measured", model: "review-model", usage: { inputTokens: 20, outputTokens: 3 } },
          { kind: "author", source: "measured", model: "fallback-author", usage: { inputTokens: 6, outputTokens: 2 } },
        ],
      }),
    );
    expect(
      recorded.filter((entry) => entry.metric === "tokens_in").map((entry) => [entry.metricKey, entry.delta]),
    ).toEqual([
      ["first-author", 11],
      ["review-model", 20],
      ["fallback-author", 6],
    ]);
    expect(recorded.filter((entry) => entry.metric === "reviewer_tokens_out").map((entry) => entry.delta)).toEqual([3]);
    expect(metricKeys("message_sent")).toEqual([]);
    expect(metricKeys("text_generated")).toEqual([]);
  });

  it("records auxiliary usage arriving after post-turn accounting once without dialogue effects", async () => {
    const context = makeContext();
    context.streamingContext = { disableYouTubeProcessing: false };
    context.currentPersona.config.response_drafting_enabled = true;
    const review = createResponseReviewState(context);
    if (!review) throw new Error("Missing review fixture");
    context.responseReview = review;
    recordResponseReviewUsage(review, {
      kind: "author",
      source: "measured",
      model: "author",
      usage: { inputTokens: 11, outputTokens: 2 },
    });
    await runPostTurnEffects(
      context,
      makeResult({ status: "stopped_by_user", personaResponses: [], usageEntries: review.usage }),
    );
    recordResponseReviewUsage(review, {
      kind: "reviewer",
      source: "measured",
      model: "reviewer",
      usage: { inputTokens: 13, outputTokens: 3 },
    });
    expect(
      recorded.filter((entry) => entry.metric === "tokens_in").map((entry) => [entry.metricKey, entry.delta]),
    ).toEqual([
      ["author", 11],
      ["reviewer", 13],
    ]);
    expect(metricKeys("reviewer_tokens_in")).toEqual(["reviewer"]);
    expect(metricKeys("message_sent")).toEqual([]);
    expect(metricKeys("text_generated")).toEqual([]);
  });

  it("writes only delivered prose to memory and consumes one reply quota despite discarded drafts", async () => {
    const context = makeContext();
    context.turn.requestSnapshot = {};
    context.streamingContext = { disableYouTubeProcessing: false };
    context.userDiscId = "fixture_user";
    context.serverDiscId = "fixture_server";
    context.shouldApplyTextQuota = true;
    context.textQuotaTriggerKey = "fixture_trigger";
    context.textQuotaState = {
      serverId: SERVER_ID,
      userDiscId: "fixture_user",
      consumed: false,
      reservation: null,
      reservationReleased: false,
      createdAt: Date.now(),
    };
    context.simplifiedMessages = [
      { authorType: "user", authorName: "Juno", content: "Stay here." },
    ] as ChatTurnContext["simplifiedMessages"];
    const warm = spyOn(stm, "preWarmStmEntry").mockResolvedValue(undefined);
    const memory = spyOn(stm, "storeShortTermMemory").mockResolvedValue(undefined);
    const cadence = spyOn(stm, "incrementStmTurnCounter").mockResolvedValue(undefined);
    try {
      const result = makeResult({
        streamResults: [
          {
            status: "completed",
            accumulatedText: "",
            pendingResponse: {
              text: "discarded draft",
              retainedBytes: 15,
              segments: 1,
              deliver: async () => ({ status: "completed" }),
            },
          },
          { status: "completed", accumulatedText: "delivered reply" },
        ],
        personaResponses: [{ text: "delivered reply", personaName: "Mirri", personaId: 3 }],
        usageEntries: [
          { kind: "author", source: "measured", model: "author", usage: { inputTokens: 10, outputTokens: 6 } },
          { kind: "reviewer", source: "measured", model: "reviewer", usage: { inputTokens: 12, outputTokens: 2 } },
        ],
      });
      await runPostTurnEffects(context, result);
      await Bun.sleep(0);
      expect(memory).toHaveBeenCalledTimes(1);
      const stored = memory.mock.calls[0]?.[2] ?? [];
      expect(stored.filter((entry) => entry.role === "model").map((entry) => entry.content)).toEqual([
        "delivered reply",
      ]);
      expect(context.textQuotaState?.consumed).toBe(true);
      expect(metricKeys("message_sent")).toHaveLength(1);
      expect(
        recorded
          .filter((entry) => entry.metric === "tokens_in")
          .reduce((total, entry) => total + (entry.delta ?? 0), 0),
      ).toBe(22);
    } finally {
      warm.mockRestore();
      memory.mockRestore();
      cadence.mockRestore();
    }
  });

  it("keeps cancelled drafts out of memory/quota and shares one quota across queued persona deliveries", async () => {
    const first = makeContext();
    first.streamingContext = { disableYouTubeProcessing: false };
    first.turn.requestSnapshot = {} as ChatTurnContext["turn"]["requestSnapshot"];
    first.shouldApplyTextQuota = true;
    first.textQuotaTriggerKey = `fixture_${first.channel.id}`;
    first.textQuotaState = {
      serverId: SERVER_ID,
      userDiscId: "fixture_user",
      consumed: false,
      reservation: null,
      reservationReleased: false,
      createdAt: Date.now(),
    };
    first.userDiscId = "fixture_user";
    first.serverDiscId = "fixture_server";
    first.isFromQueue = true;
    first.simplifiedMessages = [
      { authorType: "user", authorName: "Juno", content: "Stay here." },
    ] as ChatTurnContext["simplifiedMessages"];
    const warm = spyOn(stm, "preWarmStmEntry").mockResolvedValue(undefined);
    const memory = spyOn(stm, "storeShortTermMemory").mockResolvedValue(undefined);
    const cadence = spyOn(stm, "incrementStmTurnCounter").mockResolvedValue(undefined);
    try {
      await runPostTurnEffects(
        first,
        makeResult({ status: "stopped_by_user", personaResponses: [], usageEntries: [] }),
      );
      await Bun.sleep(0);
      expect(memory).not.toHaveBeenCalled();
      for (const personaId of [3, 4]) {
        const context = { ...first, currentPersona: createPersona({ persona_id: personaId, server_id: SERVER_ID }) };
        await runPostTurnEffects(
          context,
          makeResult({
            personaResponses: [
              { personaId, personaName: context.currentPersona.persona_nickname, text: `delivered_${personaId}` },
            ],
            usageEntries: [],
          }),
        );
      }
      await Bun.sleep(0);
      expect(first.textQuotaState?.consumed).toBe(true);
      expect(memory).toHaveBeenCalledTimes(2);
      expect(memory.mock.calls.map((call) => call[6])).toEqual([3, 4]);
      const dm = { ...first, isDMChannel: true };
      const before = recorded.length;
      await runPostTurnEffects(
        dm,
        makeResult({
          status: "stopped_by_user",
          personaResponses: [],
          usageEntries: [
            { kind: "reviewer", source: "measured", model: "reviewer", usage: { inputTokens: 9, outputTokens: 1 } },
          ],
        }),
      );
      expect(recorded).toHaveLength(before);
    } finally {
      warm.mockRestore();
      memory.mockRestore();
      cadence.mockRestore();
    }
  });

  it("accounts reviewed scene speakers as separate delivered turns without sharing review state", async () => {
    const first = makeContext();
    first.streamingContext = { disableYouTubeProcessing: false };
    first.turn.requestSnapshot = {} as ChatTurnContext["turn"]["requestSnapshot"];
    first.shouldApplyTextQuota = true;
    first.userDiscId = "fixture_user";
    const scene: SceneTurnMetadata = {
      commandId: "fixture_scene",
      sequence: [
        { personaId: 3, personaName: "Mirri" },
        { personaId: 4, personaName: "Juno" },
      ],
      turnIndex: 0,
      totalTurns: 2,
    };
    const quota = spyOn(quotas, "releaseTextQuota").mockImplementation(async () => {});
    try {
      const reviews = [];
      for (const [turnIndex, speaker] of scene.sequence.entries()) {
        const incoming = { ...first.turn.lockedTurn.admission.incoming, sceneTurn: { ...scene, turnIndex } };
        const context = {
          ...first,
          currentPersona: createPersona({
            persona_id: speaker.personaId,
            persona_nickname: speaker.personaName,
            server_id: SERVER_ID,
            config: { response_drafting_enabled: true },
          }),
          turn: {
            ...first.turn,
            lockedTurn: {
              ...first.turn.lockedTurn,
              admission: { ...first.turn.lockedTurn.admission, incoming },
            },
          },
          textQuotaTriggerKey: buildSceneTextQuotaTriggerKey(incoming.sceneTurn),
          textQuotaState: {
            serverId: SERVER_ID,
            userDiscId: "fixture_user",
            consumed: false,
            reservation: null,
            reservationReleased: false,
            createdAt: Date.now(),
          },
        };
        const review = createResponseReviewState(context);
        if (!review) throw new Error("Missing review fixture");
        reviews.push(review);
        context.responseReview = review;
        recordResponseReviewUsage(review, {
          kind: "reviewer",
          source: "measured",
          model: "fixture_reviewer",
          usage: { inputTokens: 13, outputTokens: 3 },
        });
        await runPostTurnEffects(
          context,
          makeResult({
            personaResponses: [
              { personaId: speaker.personaId, personaName: speaker.personaName, text: `delivered_${turnIndex}` },
            ],
            usageEntries: review.usage,
          }),
        );
        expect(context.textQuotaState.consumed).toBe(true);
      }
      expect(quota).not.toHaveBeenCalled();
      expect(metricKeys("message_sent")).toHaveLength(scene.sequence.length);
      expect(recorded.filter((entry) => entry.metric === "reviewer_tokens_in").map((entry) => entry.delta)).toEqual([
        13, 13,
      ]);
      expect(reviews[0].usage).not.toBe(reviews[1].usage);
      expect(reviews[0].functionHistory).not.toBe(reviews[1].functionHistory);
    } finally {
      quota.mockRestore();
    }
  });
});
