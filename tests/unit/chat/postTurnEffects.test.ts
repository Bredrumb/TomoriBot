import * as memoryRecallPersistence from "@/utils/text/context/memoryRecall";
import type { MemoryRecallOutcome } from "@/utils/text/context/memoryRecall";
import { stubAllShardOwnership } from "../../helpers/shardOwnership";
stubAllShardOwnership();
import { afterEach, beforeAll, describe, expect, it, mock, spyOn } from "bun:test";
import { ChannelType, DMChannel, REST } from "discord.js";
import { createExpressionDeliveryState } from "@/utils/chat/expressionDelivery";
import * as chat from "@/events/messageCreate/tomoriChat";
import { evaluateChatAdmission, normalizeChatInvocation } from "@/utils/chat/admission";
import * as stateCache from "@/utils/cache/tomoriStateCache";
import * as userCache from "@/utils/cache/userCache";
import { PrivacyLevel, type TomoriState } from "@/types/db/schema";
import type { ChatIncoming, ChatTurn, ChatTurnContext, GenerationTurnResult } from "@/utils/chat/types";
import { runPostTurnEffects, shouldRetryEmptyResponse } from "@/utils/chat/postTurnEffects";
import { recordReunionPresence, resolveReunionNote, type ReunionPresenceStore } from "@/utils/chat/reunionPresence";
import { initializeLocalizer } from "@/utils/text/localizer";
import { createLlmRow, createPersona, createSpokenTurn } from "../../helpers/fixtures";
import { localizedCopy } from "../../helpers/localeCases";
import { localizedStatusTitle } from "@/utils/discord/ui/statusTitle";
import { ColorCode } from "@/utils/misc/logger";
import { getProviderDisplayName } from "@/utils/provider/providerInfoRegistry";
import {
  acquireChannelLockForTurn,
  channelLocks,
  getOrCreateChannelLockEntry,
  interruptNudgeScene,
} from "@/utils/chat/channelQueue";
import {
  createSelfReplyChain,
  getSelfReplyChainState,
  joinSelfReplyChain,
  startSelfReplyChain,
} from "@/utils/chat/selfReplyState";
import { statRepository } from "@/utils/db/repositories";
import * as shortTermMemory from "@/utils/cache/shortTermMemoryCache";
import * as stmSummarizer from "@/utils/memory/stmSummarizer";
import * as thoughtLogDelivery from "@/utils/discord/thoughtLog";

const emptyResponseResult: GenerationTurnResult = {
  status: "empty_response",
  streamResults: [],
  personaResponses: [],
};

function makeContext(options: {
  shouldSurfaceUserErrors: boolean;
  isUserImpersonation?: boolean;
  textCredentialSource?: "server" | "personal";
}): {
  context: ChatTurnContext;
  send: ReturnType<typeof mock>;
} {
  const collector = {
    on: () => collector,
  };
  const send = mock(async (_payload: unknown) => ({
    id: "sent_msg_1",
    createMessageComponentCollector: () => collector,
  }));
  const channel = {
    id: `channel_${options.shouldSurfaceUserErrors ? "deliberate" : "passive"}`,
    send,
    client: { rest: new REST() },
    isThread: () => false,
  };
  const message = {
    id: `message_${options.shouldSurfaceUserErrors ? "deliberate" : "passive"}`,
    channel,
    createdTimestamp: Date.now(),
  };
  const incoming = {
    client: {
      channels: {
        fetch: async () => null,
      },
    },
    message,
    isFromQueue: false,
    retryCount: 2,
    skipLock: false,
    isPersonaJob: false,
    isUserImpersonation: options.isUserImpersonation ?? false,
    textQuotaSource: "user",
  } as unknown as ChatIncoming;
  const tomoriState = createPersona({
    llm: createLlmRow(),
    config: { thought_log_channel_disc_id: null, private_channel_ids: [] },
  });

  return {
    context: {
      client: incoming.client,
      message,
      channel,
      locale: "en-US",
      turn: {
        lockedTurn: {
          admission: {
            incoming,
          },
        },
      },
      currentPersona: tomoriState,
      tomoriState,
      contextItems: [],
      shouldSurfaceUserErrors: options.shouldSurfaceUserErrors,
      isUserImpersonation: options.isUserImpersonation ?? false,
      textCredentialSource: options.textCredentialSource ?? "server",
      shouldApplyTextQuota: false,
      simplifiedMessages: [],
      isDMChannel: false,
      reunionPresence: null,
      streamingContext: {},
    } as unknown as ChatTurnContext,
    send,
  };
}

describe("post-turn memory persistence", () => {
  it("captures delivered text after provider failures and starts summarization on the next clean reply", async () => {
    const { context } = makeContext({ shouldSurfaceUserErrors: false });
    const serverId = "1400000000000000001";
    const userId = "1400000000000000002";
    const persona = createPersona({ persona_lineage_id: 44, config: { short_term_memory_enabled: true } });
    Object.assign(context, {
      serverDiscId: serverId,
      userDiscId: userId,
      triggererUserId: 77,
      currentPersona: persona,
      tomoriState: persona,
      simplifiedMessages: [
        {
          id: "1400000000000000003",
          authorId: userId,
          authorName: "Juno",
          authorType: "user",
          content: "What should we bring?",
          createdAt: 1700000000000,
          imageAttachments: [],
          videoAttachments: [],
        },
      ] satisfies ChatTurnContext["simplifiedMessages"],
    });
    Object.assign(context.turn, { requestSnapshot: { triggererPrivacyLevel: PrivacyLevel.MINIMAL } });

    const warm = spyOn(shortTermMemory, "preWarmStmEntry").mockResolvedValue(undefined);
    const store = spyOn(shortTermMemory, "storeShortTermMemory").mockResolvedValue(undefined);
    const increment = spyOn(shortTermMemory, "incrementStmTurnCounter").mockResolvedValue(10);
    const summarize = spyOn(stmSummarizer, "startStmSummarizer").mockReturnValue(undefined);
    const stats = spyOn(statRepository, "recordStat").mockImplementation(() => {});
    const text = "I packed a map.";
    try {
      for (const status of ["error", "timeout", "completed", "follow_up_interrupt"] as const) {
        store.mockClear();
        increment.mockClear();
        summarize.mockClear();
        await runPostTurnEffects(context, {
          status,
          streamResults: [{ status, accumulatedText: text }],
          personaResponses: [
            { text, personaName: persona.persona_nickname, personaId: persona.persona_id, personaLineageId: 44 },
          ],
          answeringAttempt: {
            providerName: persona.llm.llm_provider,
            modelCodename: persona.llm.llm_codename,
            providerConfig: { apiKey: "fixture-key", model: persona.llm.llm_codename },
            credentialSource: "server",
          },
        });
        await Bun.sleep(0);
        expect(store.mock.calls[0]?.[2]).toContainEqual(expect.objectContaining({ role: "model", content: text }));
        expect(increment.mock.calls).toEqual([[context.channel.id, serverId, null, persona.persona_id]]);
        if (status === "error" || status === "timeout") {
          expect(summarize).not.toHaveBeenCalled();
        } else {
          expect(summarize).toHaveBeenCalledWith(
            expect.objectContaining({ internalServerId: persona.server_id, triggererUserId: 77, lineageId: 44 }),
          );
        }
      }
    } finally {
      for (const spy of [warm, store, increment, summarize, stats]) spy.mockRestore();
    }
  });

  it("does not wait for cold STM hydration before completing the turn", async () => {
    const { context } = makeContext({ shouldSurfaceUserErrors: false });
    const persona = createPersona({ config: { short_term_memory_enabled: false } });
    Object.assign(context, {
      userDiscId: "1400000000000000002",
      currentPersona: persona,
      tomoriState: persona,
      simplifiedMessages: [
        {
          id: "1400000000000000003",
          authorId: "1400000000000000002",
          authorName: "Juno",
          authorType: "user",
          content: "Hello",
          createdAt: 1700000000000,
          imageAttachments: [],
          videoAttachments: [],
        },
      ],
    });
    Object.assign(context.turn, { requestSnapshot: { triggererPrivacyLevel: PrivacyLevel.MINIMAL } });
    const pending = Promise.withResolvers<void>();
    const warm = spyOn(shortTermMemory, "preWarmStmEntry").mockReturnValue(pending.promise);
    const store = spyOn(shortTermMemory, "storeShortTermMemory").mockResolvedValue(undefined);
    const increment = spyOn(shortTermMemory, "incrementStmTurnCounter").mockResolvedValue(undefined);
    try {
      await runPostTurnEffects(context, {
        status: "completed",
        streamResults: [],
        personaResponses: [{ text: "Hello", personaName: "Mirri", personaId: persona.persona_id }],
      });
      expect(warm).toHaveBeenCalled();
      expect(store).not.toHaveBeenCalled();
      context.simplifiedMessages[0].content = "Next";
      await runPostTurnEffects(context, {
        status: "completed",
        streamResults: [],
        personaResponses: [{ text: "Next reply", personaName: "Mirri", personaId: persona.persona_id }],
      });
      expect(warm).toHaveBeenCalledTimes(1);
      pending.resolve();
      await Bun.sleep(0);
      expect(store).toHaveBeenCalledTimes(2);
      expect(store.mock.calls[0][2]).toContainEqual(expect.objectContaining({ content: "Hello" }));
      expect(store.mock.calls[1][2]).toContainEqual(expect.objectContaining({ content: "Next" }));
      expect(increment).toHaveBeenCalledTimes(2);
    } finally {
      pending.resolve();
      warm.mockRestore();
      store.mockRestore();
      increment.mockRestore();
    }
  });

  it.each([
    "heard",
    "unheard",
    "refreshed",
    "refreshed during hydration",
  ])("keeps playback out of the STM write queue (%s)", async (outcome) => {
    const { context } = makeContext({ shouldSurfaceUserErrors: false });
    const persona = createPersona({ config: { short_term_memory_enabled: true } });
    const serverId = "1400000000000000001";
    const userId = "1400000000000000002";
    const history: ChatTurnContext["simplifiedMessages"] = [
      {
        id: "1400000000000000003",
        authorId: userId,
        authorName: "Juno",
        authorType: "user",
        content: "Which trail?",
        imageAttachments: [],
        videoAttachments: [],
      },
    ];
    Object.assign(context, {
      currentPersona: persona,
      tomoriState: persona,
      serverDiscId: serverId,
      userDiscId: userId,
      simplifiedMessages: history,
    });
    Object.assign(context.turn, { requestSnapshot: { triggererPrivacyLevel: PrivacyLevel.MINIMAL } });
    const playback = Promise.withResolvers<string | null>();
    const stmWrites = new AbortController();
    context.streamingContext.spokenTurn = createSpokenTurn({
      history,
      replyHeard: playback.promise,
      stmWriteSignal: stmWrites.signal,
    });
    const result: GenerationTurnResult = {
      status: "completed",
      streamResults: [],
      personaResponses: [
        { text: "Take the trail to the bridge.", personaName: persona.persona_nickname, personaId: persona.persona_id },
      ],
      answeringAttempt: {
        providerName: persona.llm.llm_provider,
        modelCodename: persona.llm.llm_codename,
        providerConfig: { apiKey: "fixture-key", model: persona.llm.llm_codename },
        credentialSource: "server",
      },
    };
    const warm = spyOn(shortTermMemory, "preWarmStmEntry").mockResolvedValue(undefined);
    const store = spyOn(shortTermMemory, "storeShortTermMemory").mockResolvedValue(undefined);
    const increment = spyOn(shortTermMemory, "incrementStmTurnCounter").mockResolvedValue(20);
    const summarize = spyOn(stmSummarizer, "startStmSummarizer").mockReturnValue(undefined);
    try {
      await runPostTurnEffects(context, result);
      expect(warm).not.toHaveBeenCalled();
      const textReply = "The bridge is closed.";
      await runPostTurnEffects(
        { ...context, streamingContext: { ...context.streamingContext, spokenTurn: undefined } },
        { ...result, personaResponses: [{ ...result.personaResponses[0], text: textReply }] },
      );
      await Bun.sleep(0);
      expect(store).toHaveBeenCalledTimes(1);
      expect(store.mock.calls[0][2].at(-1)?.content).toBe(textReply);
      expect(increment).toHaveBeenCalledTimes(1);
      expect(summarize).toHaveBeenCalledWith(expect.objectContaining({ spoken: false }));
      store.mockClear();
      increment.mockClear();
      summarize.mockClear();

      const heard = "Take the trail\n[System: the speaker interrupted here.]";
      if (outcome === "refreshed") stmWrites.abort();
      if (outcome === "refreshed during hydration") warm.mockImplementationOnce(async () => stmWrites.abort());
      playback.resolve(outcome === "unheard" ? null : heard);
      await Bun.sleep(0);
      if (outcome === "heard") {
        expect(store).toHaveBeenCalledTimes(1);
        const storedReplies = store.mock.calls[0][2].filter((entry) => entry.role === "model");
        expect(storedReplies.map(({ content }) => content)).toEqual([heard]);
        expect(increment.mock.calls).toEqual([[context.channel.id, serverId, null, persona.persona_id]]);
        expect(summarize).toHaveBeenCalledWith(expect.objectContaining({ spoken: true, replies: storedReplies }));
      } else {
        expect(store).not.toHaveBeenCalled();
        expect(increment).not.toHaveBeenCalled();
        expect(summarize).not.toHaveBeenCalled();
      }
    } finally {
      playback.resolve(null);
      for (const spy of [warm, store, increment, summarize]) spy.mockRestore();
    }
  });

  it("starts recall persistence without waiting for its writes or metric", async () => {
    const pending = Promise.withResolvers<void>();
    const persist = spyOn(memoryRecallPersistence, "persistMemoryRecall").mockImplementation(() => pending.promise);
    const { context } = makeContext({ shouldSurfaceUserErrors: false });
    const outcome: MemoryRecallOutcome = {
      outcome: "disabled",
      totalMs: 0,
      candidateCount: 0,
      scored: [],
      reinforced: [],
      recalled: [],
      missing: [],
      queryTimings: { queryTokens: 0 },
      dormantTokens: 0,
      recalledTokens: 0,
    };
    context.memoryRecall = { embeddingResolved: false, outcome: Promise.resolve(outcome) };
    try {
      await runPostTurnEffects(context, { status: "completed", streamResults: [], personaResponses: [] });
      expect(persist).toHaveBeenCalledWith(outcome);
    } finally {
      pending.resolve();
      persist.mockRestore();
    }
  });
});

describe("empty-response post-turn handling", () => {
  beforeAll(async () => {
    await initializeLocalizer();
  });

  it("allows two retries before exhausting the retry budget", () => {
    const incoming = { retryCount: 0 } as ChatIncoming;

    expect(shouldRetryEmptyResponse(incoming, emptyResponseResult)).toBe(true);
    incoming.retryCount = 1;
    expect(shouldRetryEmptyResponse(incoming, emptyResponseResult)).toBe(true);
    incoming.retryCount = 2;
    expect(shouldRetryEmptyResponse(incoming, emptyResponseResult)).toBe(false);
  });

  it("keeps a scheduled DM owner's identity when retrying a borrowed message", async () => {
    const { context } = makeContext({ shouldSurfaceUserErrors: false });
    const incoming = context.turn.lockedTurn.admission.incoming;
    incoming.retryCount = 0;
    incoming.borrowsTriggerMessage = true;
    incoming.systemTriggerIdentity = { serverDiscId: "scheduled-owner", userDiscId: "scheduled-owner" };
    const channel = Object.assign(Object.create(DMChannel.prototype), {
      id: "scheduled-dm",
      type: ChannelType.DM,
      recipientId: "bystander",
    });
    Object.assign(context.message, {
      channel,
      author: { id: "bystander", username: "Mirri", bot: false },
      content: "hello",
      mentions: { users: new Map(), roles: new Map(), everyone: false },
      attachments: new Map(),
      embeds: [],
      webhookId: null,
      reference: null,
    });
    Object.assign(incoming.client, { user: { id: "fixture-bot" } });
    context.isDMChannel = true;
    const states = spyOn(stateCache, "getCachedAllPersonas").mockResolvedValue([context.tomoriState]);
    const privacy = spyOn(userCache, "getCachedPrivacyLevel").mockResolvedValue(PrivacyLevel.MINIMAL);
    const user = spyOn(userCache, "getCachedUserRow").mockResolvedValue(null);
    const admissions: Array<{ userDiscId?: string; serverDiscId?: string }> = [];
    const dispatch = spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
      const admission = await evaluateChatAdmission(normalizeChatInvocation(input));
      expect(admission.disposition).toBe("run");
      if (admission.disposition === "run") admissions.push(admission);
      return admission.disposition;
    });
    try {
      await runPostTurnEffects(context, emptyResponseResult);
      expect(admissions).toMatchObject([{ userDiscId: "scheduled-owner", serverDiscId: "scheduled-owner" }]);
    } finally {
      for (const spy of [dispatch, states, privacy, user]) spy.mockRestore();
    }
  });

  it("keeps the persona reply identity when retrying a spoken turn", async () => {
    const { context } = makeContext({ shouldSurfaceUserErrors: false, isUserImpersonation: true });
    const incoming = context.turn.lockedTurn.admission.incoming;
    incoming.retryCount = 0;
    incoming.impersonatedUserId = "voice-speaker";
    incoming.replyAsPersona = true;
    context.impersonatedUserId = "voice-speaker";
    context.replyAsPersona = true;
    const retries: Array<{ isUserImpersonation?: boolean; impersonatedUserId?: string; replyAsPersona?: boolean }> = [];
    const dispatch = spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
      retries.push(input);
      return "run";
    });
    try {
      await runPostTurnEffects(context, emptyResponseResult);
      expect(retries).toMatchObject([
        { isUserImpersonation: true, impersonatedUserId: "voice-speaker", replyAsPersona: true },
      ]);
    } finally {
      dispatch.mockRestore();
    }
  });

  it("surfaces the localized terminal warning with recovery tips for a deliberate turn", async () => {
    const { context, send } = makeContext({ shouldSurfaceUserErrors: true });

    await runPostTurnEffects(context, emptyResponseResult);

    expect(send).toHaveBeenCalledTimes(1);
    const payload = send.mock.calls[0]?.[0] as
      | {
          embeds?: Array<{ toJSON: () => { title?: string; footer?: { text?: string } } }>;
          components?: Array<{ components?: Array<{ data?: { label?: string } }> }>;
        }
      | undefined;
    expect(payload?.embeds?.[0]?.toJSON().title).toBe(
      localizedStatusTitle("en-US", "genai.empty_response_title", ColorCode.WARN),
    );
    expect(payload?.embeds?.[0]?.toJSON().footer?.text).toBe(
      localizedCopy("en-US", "genai.stream.error_footer_server_provider", {
        provider: getProviderDisplayName(context.tomoriState.llm.llm_provider),
      }),
    );
    expect(payload?.components?.length).toBeGreaterThan(0);
    expect(payload?.components?.[0]?.components?.[0]?.data?.label).toBe(localizedCopy("en-US", "genai.tips.button"));
  });

  it("surfaces the terminal warning even when partial text was already delivered to Discord", async () => {
    const { context, send } = makeContext({ shouldSurfaceUserErrors: true });
    const partiallyDeliveredResult: GenerationTurnResult = {
      ...emptyResponseResult,
      personaResponses: [
        {
          personaName: "Kamila",
          text: "you're a menace",
        },
      ],
    };

    await runPostTurnEffects(context, partiallyDeliveredResult);

    expect(send).toHaveBeenCalledTimes(1);
    const payload = send.mock.calls[0]?.[0] as
      | {
          embeds?: Array<{ toJSON: () => { title?: string } }>;
        }
      | undefined;
    expect(payload?.embeds?.[0]?.toJSON().title).toBe(
      localizedStatusTitle("en-US", "genai.empty_response_title", ColorCode.WARN),
    );
  });

  it("attaches personal-provider recovery guidance when textCredentialSource is personal", async () => {
    const { context, send } = makeContext({ shouldSurfaceUserErrors: true, textCredentialSource: "personal" });

    await runPostTurnEffects(context, emptyResponseResult);

    expect(send).toHaveBeenCalledTimes(1);
    const payload = send.mock.calls[0]?.[0] as
      | {
          components?: Array<{ components?: Array<{ data?: { label?: string } }> }>;
        }
      | undefined;
    expect(payload?.components?.length).toBeGreaterThan(0);
  });

  it("keeps terminal exhaustion silent for a passive turn", async () => {
    const { context, send } = makeContext({ shouldSurfaceUserErrors: false });

    await runPostTurnEffects(context, emptyResponseResult);

    expect(send).not.toHaveBeenCalled();
  });

  it("throws terminal exhaustion back to a user-impersonation flow", async () => {
    const { context, send } = makeContext({
      shouldSurfaceUserErrors: true,
      isUserImpersonation: true,
    });

    await expect(runPostTurnEffects(context, emptyResponseResult)).rejects.toThrow(
      "User impersonation returned an empty response.",
    );
    expect(send).not.toHaveBeenCalled();
  });
});

describe("nudge persona mention handoffs", () => {
  const channelId = "nudge-handoff-channel";
  const restores: Array<{ mockRestore(): void }> = [];
  afterEach(() => {
    channelLocks.delete(channelId);
    for (const restore of restores.splice(0)) restore.mockRestore();
  });

  function nudgeTurn() {
    const { context } = makeContext({ shouldSurfaceUserErrors: false });
    Object.assign(context.channel, { id: channelId });
    const moo = createPersona({ persona_id: 1, persona_nickname: "Moo", trigger_words: ["moo"] });
    context.currentPersona = moo;
    context.tomoriState = moo;
    context.allPersonas = [
      moo,
      createPersona({ persona_id: 2, is_alter: true, persona_nickname: "Juno", trigger_words: ["juno"] }),
      createPersona({ persona_id: 3, is_alter: true, persona_nickname: "Mirri", trigger_words: ["mirri"] }),
      createPersona({ persona_id: 4, is_alter: true, persona_nickname: "Rye", trigger_words: ["rye"] }),
    ];
    context.userDiscId = "fixture-bystander";
    context.triggererUserId = 77;
    context.textQuotaTriggerKey = "fixture-nudge";
    context.simplifiedMessages = [{ content: "earlier human message" }] as ChatTurnContext["simplifiedMessages"];
    const incoming = context.turn.lockedTurn.admission.incoming;
    incoming.isManuallyTriggered = true;
    incoming.borrowsTriggerMessage = true;
    incoming.naturalNudge = { toolNames: ["web_search"], targetUserDiscId: "fixture-target" };
    const lockEntry = getOrCreateChannelLockEntry(channelId, "fixture-server");
    acquireChannelLockForTurn(lockEntry, {
      messageId: context.message.id,
      userDiscId: context.userDiscId,
      isPersonaJob: false,
      isCommandTriggered: true,
      naturalNudge: "single",
    });
    return { context, incoming, lockEntry };
  }

  function delivered(text: string, persona?: TomoriState): GenerationTurnResult {
    return {
      status: "completed",
      streamResults: [{ status: "completed", accumulatedText: text }],
      personaResponses: [
        { personaName: persona?.persona_nickname ?? "Moo", personaId: persona?.persona_id ?? 1, text },
      ],
    };
  }

  it("queues explicit mentions once in text order and preserves system accounting without copying private goals", async () => {
    const { context, incoming, lockEntry } = nudgeTurn();
    const stats = spyOn(statRepository, "recordStat").mockImplementation(() => {});
    const stm = spyOn(shortTermMemory, "storeShortTermMemory").mockResolvedValue(undefined);
    restores.push(stats, stm);
    incoming.injectedContextItems = [{ role: "system", parts: [{ type: "text", text: "private opener goal" }] }];
    getSelfReplyChainState(channelId).triggerCount = 7;

    await runPostTurnEffects(context, delivered("@Mirri, Rye has a point. @Juno, @Mirri, @Moo, what do you think?"));

    expect(lockEntry.messageQueue.map((job) => job.selectedPersonaId)).toEqual([3, 2]);
    for (const job of lockEntry.messageQueue) {
      expect(job).toMatchObject({
        isPersonaJob: true,
        isManuallyTriggered: true,
        borrowsTriggerMessage: true,
        textQuotaSource: "system",
        naturalNudge: { toolNames: [], targetUserDiscId: "fixture-target" },
        shouldSurfaceUserErrors: false,
      });
      expect(job.injectedContextItems).toBeUndefined();
      expect(job.manualSystemPrompt).toBeTruthy();
    }
    expect(getSelfReplyChainState(channelId).triggerCount).toBe(1);
    expect(stm).not.toHaveBeenCalled();
    const metrics = stats.mock.calls.map(([stat]) => stat.metric);
    expect(metrics).toContain("model_used");
    expect(metrics).not.toContain("message_sent");
    expect(metrics).not.toContain("active_hour");
    expect(metrics).not.toContain("channel_turn");
  });

  it("caps explicit co-matches at the server's match limit", async () => {
    const { context, lockEntry } = nudgeTurn();
    context.tomoriState.config.match_limit = 1;
    await runPostTurnEffects(context, delivered("@Mirri and @Juno"));
    expect(lockEntry.messageQueue.map((job) => job.selectedPersonaId)).toEqual([3]);
  });

  it("skips a jailed mention before counting the nudge match limit", async () => {
    const { context, lockEntry } = nudgeTurn();
    context.tomoriState.config.match_limit = 1;
    context.allPersonas[2].jailed_until = new Date(Date.now() + 60_000);
    await runPostTurnEffects(context, delivered("@Mirri and @Juno"));
    expect(lockEntry.messageQueue.map((job) => job.selectedPersonaId)).toEqual([2]);
  });

  it("lets a nudge reply mention another persona while consuming the existing cascade budget", async () => {
    const { context, incoming, lockEntry } = nudgeTurn();
    incoming.isPersonaJob = true;
    context.isPersonaJob = true;
    getSelfReplyChainState(channelId).triggerCount = 1;
    await runPostTurnEffects(context, delivered("@Juno, what do you think?"));
    expect(getSelfReplyChainState(channelId).triggerCount).toBe(2);
    expect(lockEntry.messageQueue.map((job) => job.selectedPersonaId)).toEqual([2]);
    expect(lockEntry.messageQueue[0].naturalNudge).toBeDefined();
  });

  it("does not duplicate pending nudge responders and applies the match limit to newly queued personas", async () => {
    const { context, incoming, lockEntry } = nudgeTurn();
    await runPostTurnEffects(context, delivered("@Juno and @Mirri, what do you think?"));
    expect(lockEntry.messageQueue.map((job) => job.selectedPersonaId)).toEqual([2, 3]);
    const firstReply = lockEntry.messageQueue.shift();
    const juno = context.allPersonas.find((persona) => persona.persona_id === firstReply?.selectedPersonaId);
    if (!juno) throw new Error("Expected the first queued responder");
    context.currentPersona = juno;
    incoming.isPersonaJob = true;
    context.isPersonaJob = true;
    context.tomoriState.config.match_limit = 1;

    await runPostTurnEffects(context, delivered("What about you, @Mirri? @Rye, any ideas?", juno));

    expect(lockEntry.messageQueue.map((job) => job.selectedPersonaId)).toEqual([4, 3]);
    expect(getSelfReplyChainState(channelId).triggerCount).toBe(2);
  });

  it("uses delivered dialogue, excluding scene metadata and unfinished turns", async () => {
    for (const status of ["completed", "empty_response", "stopped_by_user", "error"] as const) {
      const { context, lockEntry } = nudgeTurn();
      const result = delivered(status === "completed" ? "Juno, hello" : "@Juno, hello");
      result.status = status;
      result.personaResponses[0].text += "\n\n[Scene Metadata]\n@Mirri";
      result.streamResults[0].detailsContent = "@Mirri";
      await runPostTurnEffects(context, result);
      expect(lockEntry.messageQueue).toHaveLength(0);
    }
  });

  it("keeps scripted scenes on their planned sequence", async () => {
    const { context, incoming, lockEntry } = nudgeTurn();
    incoming.sceneTurn = { commandId: "fixture-scene", sequence: [], turnIndex: 0, totalTurns: 2 };
    await runPostTurnEffects(context, delivered("@Juno, hello"));
    expect(lockEntry.messageQueue).toHaveLength(0);
  });

  it("does not add replies after a member interrupts and drops pending nudge handoffs", async () => {
    const { context, lockEntry } = nudgeTurn();
    await runPostTurnEffects(context, delivered("@Juno, hello"));
    expect(lockEntry.messageQueue).toHaveLength(1);
    expect(interruptNudgeScene(channelId)).toBe(2);
    expect(lockEntry.messageQueue).toHaveLength(0);
    await runPostTurnEffects(context, delivered("@Mirri, hello"));
    expect(lockEntry.messageQueue).toHaveLength(0);
  });
});

describe("persona chain bookkeeping", () => {
  const restores: Array<{ mockRestore(): void }> = [];
  afterEach(() => {
    for (const restore of restores.splice(0)) restore.mockRestore();
  });

  it("counts a delivered member-requested reply as the first turn of its chain", async () => {
    restores.push(
      spyOn(statRepository, "recordStat").mockImplementation(() => {}),
      spyOn(shortTermMemory, "storeShortTermMemory").mockResolvedValue(undefined),
    );
    for (const restartsPersonaChain of [false, true]) {
      const { context } = makeContext({ shouldSurfaceUserErrors: true });
      const incoming = context.turn.lockedTurn.admission.incoming;
      incoming.isManuallyTriggered = true;
      incoming.restartsPersonaChain = restartsPersonaChain;
      const chain = getSelfReplyChainState(context.channel.id);
      try {
        chain.triggerCount = 0;
        await runPostTurnEffects(context, {
          status: "completed",
          streamResults: [{ status: "completed", accumulatedText: "Hello" }],
          personaResponses: [{ personaName: context.currentPersona.persona_nickname, text: "Hello" }],
        });
        expect(chain.triggerCount).toBe(restartsPersonaChain ? 1 : 0);
      } finally {
        chain.triggerCount = 0;
      }
    }
  });

  it.each(["", "Listen."])("counts a delivered voice reply once with narration %j", async (text) => {
    const { context } = makeContext({ shouldSurfaceUserErrors: false });
    const chain = createSelfReplyChain("fixture-speaker");
    const { admission } = context.turn.lockedTurn;
    admission.selfReplyChain = chain;
    admission.incoming.isPersonaJob = true;
    context.isSelfMessage = true;
    const { persona_id: personaId, persona_nickname: personaName } = context.currentPersona;
    await runPostTurnEffects(context, {
      status: "completed",
      streamResults: [
        {
          status: "function_call",
          data: { name: "generate_voice_message", args: { title: "reply", script: "Hi Juno" } },
          accumulatedText: text,
        },
      ],
      personaResponses: text ? [{ personaName, personaId, text }] : [],
      toolResponseDelivered: true,
    });
    expect(chain).toMatchObject({ triggerCount: 1, lastRespondedPersonaId: personaId });
  });

  it("keeps the gesture tool disabled when retrying after an illustrated gesture", async () => {
    const { context } = makeContext({ shouldSurfaceUserErrors: false });
    const incoming = context.turn.lockedTurn.admission.incoming;
    incoming.retryCount = 0;
    incoming.manualStreamingContextOverrides = { disableCrossChannelMessage: true };
    Object.assign(context.streamingContext, incoming.manualStreamingContextOverrides, {
      disableConditioningInteraction: true,
    });
    const retry = spyOn(chat, "tomoriChat").mockResolvedValue("run");
    restores.push(retry);
    await runPostTurnEffects(context, {
      ...emptyResponseResult,
      streamResults: [
        { status: "function_call", data: { name: "interact_with_target", args: { target: "Juno", action: "hug" } } },
        { status: "empty_response", data: { finishReason: "length" } },
      ],
      toolResponseDelivered: true,
    });
    expect(retry.mock.calls[0][0].manualStreamingContextOverrides).toMatchObject({
      disableCrossChannelMessage: true,
      disableConditioningInteraction: true,
    });
  });

  it("counts a sticker and its retried follow-up as one persona reply", async () => {
    const { context } = makeContext({ shouldSurfaceUserErrors: false });
    const { admission } = context.turn.lockedTurn;
    const chain = createSelfReplyChain("fixture-starter");
    admission.selfReplyChain = chain;
    admission.incoming.isPersonaJob = true;
    admission.incoming.retryCount = 0;
    context.isPersonaJob = true;
    context.expressionDelivery = createExpressionDeliveryState();
    context.expressionDelivery.delivered = { expressionKey: "wave", name: "Wave", messageId: "fixture-sticker" };
    restores.push(
      spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
        expect(input.carriedExpressionDelivery?.state.delivered).toBe(context.expressionDelivery.delivered);
        const retry = makeContext({ shouldSurfaceUserErrors: false }).context;
        retry.turn.lockedTurn.admission.incoming = normalizeChatInvocation(input);
        retry.turn.lockedTurn.admission.selfReplyChain = chain;
        await runPostTurnEffects(retry, {
          status: "completed",
          streamResults: [{ status: "completed", accumulatedText: "Hello" }],
          personaResponses: [{ personaName: retry.currentPersona.persona_nickname, text: "Hello" }],
          toolResponseDelivered: true,
        });
        return "run";
      }),
    );
    await runPostTurnEffects(context, {
      ...emptyResponseResult,
      streamResults: [{ status: "empty_response", data: { finishReason: "length" } }],
      toolResponseDelivered: true,
    });
    expect(chat.tomoriChat).toHaveBeenCalledTimes(1);
    expect(chain.triggerCount).toBe(1);
  });

  it("counts a reply on its own chain when another chain starts in the channel meanwhile", async () => {
    restores.push(
      spyOn(statRepository, "recordStat").mockImplementation(() => {}),
      spyOn(shortTermMemory, "storeShortTermMemory").mockResolvedValue(undefined),
    );
    const { context } = makeContext({ shouldSurfaceUserErrors: true });
    const chain = startSelfReplyChain(context.channel.id, "fixture-starter");
    context.turn.lockedTurn.admission.selfReplyChain = chain;
    const other = startSelfReplyChain(context.channel.id, "fixture-impersonator");
    const messageId = "fixture-late-reply";
    context.streamingContext.deliveryReceipts = [
      { messageId, channelId: context.channel.id, route: "bot", webhookId: null, identity: {}, speaker: null },
    ];
    await runPostTurnEffects(context, {
      status: "completed",
      streamResults: [{ status: "completed", accumulatedText: "Hello" }],
      personaResponses: [{ personaName: context.currentPersona.persona_nickname, text: "Hello" }],
    });
    expect(chain).toMatchObject({ triggerCount: 1, lastRespondedPersonaId: context.currentPersona.persona_id });
    expect(other).toMatchObject({ triggerCount: 0, lastRespondedPersonaId: null });
    const echo = Object.assign(context.message, { id: messageId });
    expect((await joinSelfReplyChain(echo))?.chain).toBe(chain);
  });
});

describe("thought log generation time", () => {
  const restores: Array<{ mockRestore(): void }> = [];
  afterEach(() => {
    for (const restore of restores.splice(0)) restore.mockRestore();
  });

  it("measures from the turn start rather than a borrowed trigger message's age", async () => {
    const sendThoughtLog = spyOn(thoughtLogDelivery, "sendThoughtLogEmbed").mockResolvedValue(undefined);
    restores.push(
      sendThoughtLog,
      spyOn(statRepository, "recordStat").mockImplementation(() => {}),
      spyOn(shortTermMemory, "storeShortTermMemory").mockResolvedValue(undefined),
    );
    const { context } = makeContext({ shouldSurfaceUserErrors: false });
    const turnMs = 5_000;
    const borrowedMessageAgeMs = 2 * 60 * 60 * 1000;
    Object.assign(context.message, { createdTimestamp: Date.now() - borrowedMessageAgeMs });
    context.turn.lockedTurn.lockedAt = Date.now() - turnMs;
    context.tomoriState.config.thought_log_channel_disc_id = "thought_log_channel";

    await runPostTurnEffects(context, {
      status: "completed",
      streamResults: [{ status: "completed", accumulatedText: "Hello" }],
      personaResponses: [{ personaName: context.currentPersona.persona_nickname, text: "Hello" }],
      thoughtLog: { raw: "planning the opener" },
    });

    const duration = sendThoughtLog.mock.calls[0]?.[0].thoughtLog.generationDurationMs;
    expect(duration).toBeGreaterThanOrEqual(turnMs);
    expect(duration).toBeLessThan(borrowedMessageAgeMs);
  });
});

describe("reunion presence post-turn phase", () => {
  beforeAll(async () => {
    await initializeLocalizer();
  });

  const presenceStore: ReunionPresenceStore = {
    isTrackingEnabled: true,
    getUserPersonaReunionInfo: async () => ({ lastPreviousDayAt: null, seenToday: false }),
    recordPresenceSeen: async () => true,
  };
  const resolveArgs = {
    turn: { userRow: { user_id: 4101, timezone_offset: 0 }, triggererName: "Alice" } as ChatTurn,
    effectivePersona: {
      server_id: 5,
      persona_lineage_id: 4101,
      config: { time_awareness_enabled: true, timezone_offset: 0 },
    } as TomoriState,
    isUserImpersonation: false,
    isPersonaSpeaker: false,
  };

  it("releases the context-build claim when the turn ends without a response", async () => {
    const claimed = await resolveReunionNote(resolveArgs, presenceStore);
    expect(claimed.presence?.mode).toBe("claimed");

    const { context } = makeContext({ shouldSurfaceUserErrors: false });
    context.reunionPresence = claimed.presence;
    await runPostTurnEffects(context, emptyResponseResult);

    // Still held, the claim would defer this second build instead of letting it claim again.
    const retry = await resolveReunionNote(resolveArgs, presenceStore);
    expect(retry.presence?.mode).toBe("claimed");
    await recordReunionPresence(retry.presence, emptyResponseResult, presenceStore);
  });
});
