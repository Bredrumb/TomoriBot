import { stubAllShardOwnership } from "../../helpers/shardOwnership";
stubAllShardOwnership();
import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import { REST, Routes, type Client, type Message } from "discord.js";
import { humanizerSettingsFromDegree } from "@/constants/humanizer";
import { tomoriChat } from "@/events/messageCreate/tomoriChat";
import { BlockUserTool } from "@/tools/functionCalls/blockUserTool";
import { GenerateImageTool } from "@/tools/functionCalls/generateImageTool";
import { ManageMessageTool } from "@/tools/functionCalls/manageMessageTool";
import { StickerTool } from "@/tools/functionCalls/stickerTool";
import { UnblockUserTool } from "@/tools/functionCalls/unblockUserTool";
import { ToolRegistry } from "@/tools/toolRegistry";
import type { LLMProvider } from "@/types/provider/interfaces";
import type { ProcessedChunk } from "@/types/stream/interfaces";
import * as admission from "@/utils/chat/admission";
import * as contextPipeline from "@/utils/chat/contextPipeline";
import * as generation from "@/utils/chat/generationTurn";
import * as postTurn from "@/utils/chat/postTurnEffects";
import * as emitter from "@/utils/chat/responseEmitter";
import * as planner from "@/utils/chat/turnPlanner";
import { getChatDiagnostic } from "@/utils/chat/diagnosticTimeline";
import { createExpressionDeliveryState } from "@/utils/chat/expressionDelivery";
import { runToolLoop } from "@/utils/chat/toolLoop";
import type { ChatTurn, ChatTurnContext } from "@/utils/chat/types";
import { log } from "@/utils/misc/logger";
import { createPersona } from "../../helpers/fixtures";
import {
  acquireChannelLockForTurn,
  CHANNEL_LOCK_TIMEOUT_MS,
  type ChannelLockEntry,
  channelLocks,
  forceKillChannelStream,
  releaseStaleChannelLockIfExpired,
  startDiscordTypingKeepalive,
  stopDiscordTypingKeepalive,
} from "@/utils/chat/channelQueue";
import { StreamOrchestrator } from "@/utils/discord/streamOrchestrator";
import type { StreamResult } from "@/types/provider/interfaces";
import { type ChatStreamStep, chatStreamConfig, runChatStream } from "../../helpers/chatStream";

const CHANNEL_ID = "typing-keepalive-test";
const MESSAGE_ID = "typing-keepalive-message";
const spies: Array<{ mockRestore(): void }> = [];
let sequence = 0;

function diagnosticFor(message: Message) {
  return getChatDiagnostic({
    ownerId: message.author.id,
    channelId: message.channelId,
    guildId: message.guildId,
    messageId: message.id,
  });
}

function typingChannel(postTyping: (signal?: AbortSignal) => Promise<void>) {
  const route = Routes.channelTyping(CHANNEL_ID);
  const rest = new REST();
  spies.push(
    spyOn(rest, "post").mockImplementation((receivedRoute, request) => {
      expect(receivedRoute).toBe(route);
      return postTyping(request?.signal);
    }),
  );
  return { id: CHANNEL_ID, client: { rest } as Client, sendTyping: () => rest.post(route) };
}

function chatInput(postTyping: (signal?: AbortSignal) => Promise<void>, shouldSurfaceUserErrors = true) {
  const send = mock(async () => ({
    id: "sent_1",
    channelId: CHANNEL_ID,
    webhookId: null,
    author: { id: "bot_1" },
  }));
  const channel = typingChannel(postTyping);
  const client = channel.client;
  const message = {
    id: `${MESSAGE_ID}-${sequence++}`,
    channelId: CHANNEL_ID,
    channel: { ...channel, send, isThread: () => false },
    guildId: null,
    createdTimestamp: Date.now(),
    author: { id: "fixture-user", bot: false },
  } as unknown as Message;
  const persona = createPersona({ config: humanizerSettingsFromDegree(1) });
  spies.push(
    spyOn(admission, "evaluateChatAdmission").mockImplementation(async (incoming) => ({
      incoming,
      disposition: "run",
      client: incoming.client,
      message,
      channel: message.channel,
      locale: "en-US",
      referencedMessage: null,
    })),
    spyOn(planner, "planChatTurns").mockImplementation(async (lockedTurn) => ({
      lockedTurn,
      turns: [{ lockedTurn, persona, personaIndex: 0, totalPersonas: 1 } as ChatTurn],
    })),
    spyOn(contextPipeline, "buildChatTurnContext").mockImplementation(
      async (turn) =>
        ({
          turn,
          message,
          client,
          channel: message.channel,
          locale: "en-US",
          currentPersona: persona,
          tomoriState: persona,
          contextItems: [],
          expressionDelivery: createExpressionDeliveryState(),
          shouldSurfaceUserErrors,
          streamingContext: { suppressUserErrors: !shouldSurfaceUserErrors },
        }) as unknown as ChatTurnContext,
    ),
    spyOn(emitter, "createChatResponseSink").mockReturnValue({} as never),
    spyOn(generation, "runGenerationTurn").mockResolvedValue({
      status: "completed",
      streamResults: [],
      personaResponses: [],
    }),
    spyOn(postTurn, "runPostTurnEffects").mockResolvedValue(undefined),
    spyOn(log, "info").mockImplementation(() => {}),
    spyOn(log, "warn").mockImplementation(() => {}),
    spyOn(log, "metric").mockImplementation(() => {}),
  );
  return { client, message, isFromQueue: false, shouldSurfaceUserErrors, send };
}

function runFixtureToolLoop(context: ChatTurnContext, steps: ChatStreamStep[][]) {
  const provider = {
    getInfo: () => ({ name: "fixture" }),
    streamToDiscord: async () => {
      const next = steps.shift();
      if (!next) throw new Error("Fixture has no remaining stream");
      return runChatStream(context, next);
    },
  } as unknown as LLMProvider;
  return runToolLoop({ context, provider, providerConfig: chatStreamConfig, tomoriState: context.tomoriState });
}

function heldLock(): ChannelLockEntry {
  const entry: ChannelLockEntry = {
    isLocked: true,
    lockedAt: Date.now(),
    currentMessageId: MESSAGE_ID,
    serverDiscId: "server",
    typingRequested: false,
    typingKeepaliveTimer: null,
    followUpCount: 0,
    messageQueue: [],
    activeTurnAbortController: new AbortController(),
  };
  channelLocks.set(CHANNEL_ID, entry);
  return entry;
}

afterEach(() => {
  const entry = channelLocks.get(CHANNEL_ID);
  if (entry) stopDiscordTypingKeepalive(CHANNEL_ID, entry, "test_cleanup");
  channelLocks.delete(CHANNEL_ID);
  StreamOrchestrator.clearStopRequest(CHANNEL_ID);
  for (const spy of spies.splice(0).reverse()) spy.mockRestore();
});

describe("Discord typing keepalive", () => {
  it("ignores a previous lease's typing completion when the next persona uses the same trigger", async () => {
    const entry = heldLock();
    const acquire = () =>
      acquireChannelLockForTurn(entry, {
        messageId: MESSAGE_ID,
        userDiscId: "fixture-user",
        isPersonaJob: true,
        isCommandTriggered: false,
      });
    const pending = Promise.withResolvers<void>();
    let requests = 0;
    const channel = typingChannel(() =>
      ++requests === 1 ? pending.promise : Promise.resolve(),
    ) as unknown as Message["channel"];
    const interval = spyOn(globalThis, "setInterval");
    spies.push(interval);
    acquire();
    const previousStart = startDiscordTypingKeepalive(channel, entry, MESSAGE_ID);
    entry.isLocked = false;
    entry.activeTurnAbortController?.abort();
    acquire();
    await startDiscordTypingKeepalive(channel, entry, MESSAGE_ID);
    const currentTimer = entry.typingKeepaliveTimer;
    pending.resolve();
    await previousStart;
    try {
      expect(interval).toHaveBeenCalledTimes(1);
      expect(entry.typingKeepaliveTimer).toBe(currentTimer);
      stopDiscordTypingKeepalive(CHANNEL_ID, entry, "test_release");
      expect(entry.typingKeepaliveTimer).toBeNull();
    } finally {
      for (const result of interval.mock.results) {
        if (result.type === "return") clearInterval(result.value);
      }
    }
  });

  it("does not let a queued tick from the previous lease send typing or clear the next timer", async () => {
    const entry = heldLock();
    const acquire = () =>
      acquireChannelLockForTurn(entry, {
        messageId: MESSAGE_ID,
        userDiscId: "fixture-user",
        isPersonaJob: true,
        isCommandTriggered: false,
      });
    let requests = 0;
    const channel = typingChannel(async () => {
      requests++;
    }) as unknown as Message["channel"];
    const interval = spyOn(globalThis, "setInterval");
    spies.push(interval);
    acquire();
    await startDiscordTypingKeepalive(channel, entry, MESSAGE_ID);
    const previousTick = interval.mock.calls[0][0];
    stopDiscordTypingKeepalive(CHANNEL_ID, entry, "test_handoff");
    acquire();
    await startDiscordTypingKeepalive(channel, entry, MESSAGE_ID);
    const currentTimer = entry.typingKeepaliveTimer;
    if (typeof previousTick !== "function") throw new Error("Missing keepalive callback");
    previousTick();
    expect(requests).toBe(2);
    expect(entry.typingKeepaliveTimer).toBe(currentTimer);
  });

  it.each([
    "resolve",
    "reject",
    "new_owner",
  ])("does not arm a late keepalive after context failure (%s)", async (outcome) => {
    const typing = Promise.withResolvers<void>();
    const contextStarted = Promise.withResolvers<void>();
    const failure = new Error("fixture context failure");
    const input = chatInput(() => typing.promise);
    const interval = spyOn(globalThis, "setInterval");
    spies.push(
      interval,
      spyOn(contextPipeline, "buildChatTurnContext").mockImplementation(async () => {
        contextStarted.resolve();
        throw failure;
      }),
    );
    const chat = tomoriChat(input);
    const failed = expect(chat).rejects.toBe(failure);
    await contextStarted.promise;
    await failed;
    const entry = channelLocks.get(CHANNEL_ID);
    expect(entry?.isLocked).toBe(false);
    expect(entry?.typingKeepaliveTimer).toBeNull();
    expect(generation.runGenerationTurn).not.toHaveBeenCalled();

    if (entry && outcome === "new_owner") {
      acquireChannelLockForTurn(entry, {
        messageId: "next-message",
        userDiscId: "fixture-user",
        isPersonaJob: false,
        isCommandTriggered: false,
      });
    }
    if (outcome === "reject") typing.reject(new Error("fixture typing failure"));
    else typing.resolve();
    await Bun.sleep(0);

    expect(interval).not.toHaveBeenCalled();
    expect(entry?.typingKeepaliveTimer).toBeNull();
    if (outcome === "new_owner") expect(entry?.currentMessageId).toBe("next-message");
  });

  it("builds context during deliberate typing but waits for typing completion before generation", async () => {
    const typing = Promise.withResolvers<void>();
    const contextStarted = Promise.withResolvers<void>();
    let now = 0;
    let typingCompleted = false;
    const input = chatInput(async () => {
      await typing.promise;
      typingCompleted = true;
    });
    const diagnostic = () => diagnosticFor(input.message);
    spies.push(
      spyOn(performance, "now").mockImplementation(() => now),
      spyOn(contextPipeline, "buildChatTurnContext").mockImplementation(async (turn) => {
        expect(typingCompleted).toBe(false);
        now = 20;
        contextStarted.resolve();
        return { turn } as ChatTurnContext;
      }),
      spyOn(generation, "runGenerationTurn").mockImplementation(async () => {
        expect(typingCompleted).toBe(true);
        expect(diagnostic()?.events.some(({ event }) => event.kind === "typing_started")).toBe(true);
        return { status: "completed", streamResults: [], personaResponses: [] };
      }),
    );
    const chat = tomoriChat(input);
    try {
      await contextStarted.promise;
      await Bun.sleep(0);
      expect(generation.runGenerationTurn).not.toHaveBeenCalled();
      expect(diagnostic()?.events.some(({ event }) => event.kind === "typing_started")).toBe(false);
      now = 200;
    } finally {
      typing.resolve();
      await chat;
    }
    expect(generation.runGenerationTurn).toHaveBeenCalledTimes(1);
    expect(log.metric).toHaveBeenCalledWith("chat_turn_latency", expect.objectContaining({ context_ms: 20 }));
  });

  const manageMessage = new ManageMessageTool();
  const messageId = "1750000000000000091";
  it.each([
    ["react", manageMessage, { action: "react", message_id: messageId, content: "👍" }],
    ["react after a prefill echo", manageMessage, { action: "react", message_id: messageId, content: "👍" }],
    ["react after a split persona label", manageMessage, { action: "react", message_id: messageId, content: "👍" }],
    ["pin", manageMessage, { action: "pin", message_id: messageId }],
    ["edit", manageMessage, { action: "edit", message_id: messageId, content: "A correction." }],
    ["delete", manageMessage, { action: "delete", message_id: messageId }],
    [
      "block",
      new BlockUserTool(),
      { blocked_user: "Juno", block_type: "mute", block_duration_hours: 1, block_reason: "Spam" },
    ],
    ["unblock", new UnblockUserTool(), { blocked_user: "Juno" }],
    ["sticker", new StickerTool(), { sticker_name: "Wave" }],
  ] as const)("keeps a spontaneous %s call silent", async (action, tool, args) => {
    const sendTyping = mock(async () => {});
    const input = chatInput(sendTyping, false);
    const isReaction = "action" in args && args.action === "react";
    const execute = spyOn(ToolRegistry, "executeTool").mockResolvedValue({
      success: true,
      ...(isReaction && { responseDelivered: true }),
    });
    spies.push(
      execute,
      spyOn(ToolRegistry, "getTool").mockImplementation((name) => (name === tool.name ? tool : undefined)),
      spyOn(ToolRegistry, "requiresFollowUp").mockResolvedValue(false),
      spyOn(generation, "runGenerationTurn").mockImplementation(async (context) => {
        const prefill = action === "react after a prefill echo" ? "Mirri: We already said this." : undefined;
        context.streamingContext.outputPrefill = prefill;
        const discardedText = prefill
          ? ["We already said ", "this."]
          : action === "react after a split persona label"
            ? ["Mir", "ri:"]
            : ["."];
        const result = await runFixtureToolLoop(context, [
          [
            { type: "text", content: "<th" },
            { type: "text", content: "ink>Private reasoning.</think>" },
            ...discardedText.map((content) => ({ type: "text" as const, content })),
            { type: "function_call", functionCall: { name: tool.name, args } },
          ],
          [],
        ]);
        if (isReaction) expect(result).toMatchObject({ status: "completed", toolResponseDelivered: true });
        return result;
      }),
    );
    await tomoriChat(input);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(sendTyping).not.toHaveBeenCalled();
    expect(input.send).not.toHaveBeenCalled();
    const kinds = diagnosticFor(input.message)?.events.map(({ event }) => event.kind);
    expect(kinds).toContain("typing_deferred");
    expect(kinds).not.toContain("typing_started");
  });

  it("waits for spontaneous typing before an immediate Discord post", async () => {
    const typing = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    const input = chatInput(() => {
      started.resolve();
      return typing.promise;
    }, false);
    spies.push(
      spyOn(generation, "runGenerationTurn").mockImplementation(async (context) => {
        const result = await runChatStream(context, [{ type: "text", content: "Ready to go.\n" }]);
        return { status: "completed", streamResults: [result], personaResponses: [] };
      }),
    );
    const chat = tomoriChat(input);
    try {
      await Promise.race([started.promise, chat]);
      expect(input.send).not.toHaveBeenCalled();
      expect(diagnosticFor(input.message)?.events.map(({ event }) => event.kind)).not.toContain("typing_started");
    } finally {
      typing.resolve();
      await chat;
    }
    expect(input.send).toHaveBeenCalledTimes(1);
    expect(diagnosticFor(input.message)?.events.map(({ event }) => event.kind)).toContain("typing_started");
  });

  it("posts a healthy reply when Discord stalls the typing request", async () => {
    const transport = Promise.withResolvers<void>();
    let requestSignal: AbortSignal | undefined;
    const postTyping = mock((signal?: AbortSignal) => {
      requestSignal = signal;
      return transport.promise;
    });
    const input = chatInput(postTyping, false);
    const interval = spyOn(globalThis, "setInterval");
    spies.push(
      interval,
      spyOn(generation, "runGenerationTurn").mockImplementation(async (context) =>
        runFixtureToolLoop(context, [[{ type: "text", content: "The provider answered.\n" }]]),
      ),
    );
    const chat = tomoriChat(input);
    try {
      expect(await Promise.race([chat, Bun.sleep(2500)])).toBe("run");
      expect(requestSignal?.aborted).toBe(true);
      expect(input.send).toHaveBeenCalledTimes(1);
      expect(postTurn.runPostTurnEffects).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ status: "completed" }),
      );
    } finally {
      transport.resolve();
      await chat;
    }
    await Bun.sleep(0);
    expect(diagnosticFor(input.message)?.events.map(({ event }) => event.kind)).not.toContain("typing_started");
    expect(interval.mock.calls.filter(([, delay]) => delay === 8000)).toHaveLength(0);
  });

  it.each(["text", "tool"] as const)("releases the lock when /kill interrupts typing before %s", async (source) => {
    const transport = Promise.withResolvers<void>();
    const started = Promise.withResolvers<AbortSignal | undefined>();
    const input = chatInput((signal) => {
      started.resolve(signal);
      return transport.promise;
    }, false);
    const execute = spyOn(ToolRegistry, "executeTool").mockResolvedValue({ success: true });
    const toolCall: ProcessedChunk = {
      type: "function_call",
      functionCall: { name: "generate_image", args: { prompt: "a green hill" } },
    };
    spies.push(
      execute,
      spyOn(generation, "runGenerationTurn").mockImplementation(async (context) =>
        runFixtureToolLoop(context, [[source === "text" ? { type: "text", content: "Ready.\n" } : toolCall]]),
      ),
    );
    const chat = tomoriChat(input);
    try {
      const requestSignal = await Promise.race([started.promise, chat.then(() => undefined)]);
      StreamOrchestrator.requestStop(CHANNEL_ID, input.message.author.id);
      expect(forceKillChannelStream(CHANNEL_ID)).toBe(true);
      expect(requestSignal?.aborted).toBe(true);
      expect(await Promise.race([chat, Bun.sleep(500)])).toBe("run");
      expect(channelLocks.get(CHANNEL_ID)?.isLocked).toBe(false);
      expect(postTurn.runPostTurnEffects).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ status: "stopped_by_user" }),
      );
      expect(input.send).not.toHaveBeenCalled();
      expect(execute).not.toHaveBeenCalled();
    } finally {
      transport.resolve();
      await chat;
    }
  });

  it.each([false, true])("starts typing on short unbroken prose during generation (drafting: %s)", async (hold) => {
    const sendTyping = mock(async () => {});
    const input = chatInput(sendTyping, false);
    let sawTypingDuringStream = false;
    spies.push(
      spyOn(generation, "runGenerationTurn").mockImplementation(async (context) => {
        context.streamingContext.holdResponseText = hold;
        const result = await runChatStream(context, [
          { type: "text", content: "I think we should" },
          () => {
            sawTypingDuringStream = sendTyping.mock.calls.length === 1;
          },
          { type: "text", content: " get some coffee." },
        ]);
        expect(hold ? result.pendingResponse?.text : result.accumulatedText).toBe("I think we should get some coffee.");
        return { status: "completed", streamResults: [result], personaResponses: [] };
      }),
    );
    await tomoriChat(input);
    expect(sawTypingDuringStream).toBe(true);
    expect(input.send).toHaveBeenCalledTimes(hold ? 0 : 1);
  });

  it.each([
    ["a draft limit", true, `\`\`\`text\n${"a".repeat(2200)}\n\`\`\``],
    ["the final flush", false, "**The kettle is on.**"],
  ] as const)("preserves a natural stop during the typing wait before %s", async (_label, hold, content) => {
    const typing = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    const streamed = Promise.withResolvers<StreamResult>();
    const input = chatInput(() => {
      started.resolve();
      return typing.promise;
    }, false);
    const stopMessage = { ...input.message, id: "1750000000000000095" } as Message;
    const handleStopResponse = spyOn(emitter, "handleStopResponse").mockResolvedValue(undefined);
    spies.push(
      handleStopResponse,
      spyOn(generation, "runGenerationTurn").mockImplementation(async (context) => {
        context.streamingContext.holdResponseText = hold;
        context.tomoriState.config.send_message_limit = 1;
        const result = await runChatStream(context, [{ type: "text", content }]);
        streamed.resolve(result);
        return { status: "stopped_by_user", streamResults: [result], personaResponses: [] };
      }),
    );
    const chat = tomoriChat(input);
    try {
      await Promise.race([started.promise, chat]);
      expect(StreamOrchestrator.hasStopRequest(CHANNEL_ID)).toBe(false);
      StreamOrchestrator.requestStop(CHANNEL_ID, stopMessage.author.id, {
        originalStopMessage: stopMessage,
        client: input.client,
      });
    } finally {
      typing.resolve();
      await chat;
    }
    const result = await streamed.promise;
    expect(result.status).toBe("stopped_by_user");
    expect(result.stopReason).toBe("user_request");
    expect(result.pendingResponse).toBeUndefined();
    expect(input.send).not.toHaveBeenCalled();
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(handleStopResponse).toHaveBeenCalledTimes(1);
    expect(handleStopResponse).toHaveBeenCalledWith(stopMessage, input.client);
  });

  it("consumes an expired turn's natural stop before a new turn starts", async () => {
    const started = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    const input = chatInput(async () => {}, false);
    const stopMessage = { ...input.message, id: "1750000000000000095" } as Message;
    const handleStopResponse = spyOn(emitter, "handleStopResponse").mockResolvedValue(undefined);
    spies.push(
      handleStopResponse,
      spyOn(generation, "runGenerationTurn").mockImplementationOnce(async () => {
        started.resolve();
        await finish.promise;
        return { status: "stopped_by_user", streamResults: [], personaResponses: [] };
      }),
    );
    const expired = tomoriChat(input);
    try {
      await Promise.race([started.promise, expired]);
      const entry = channelLocks.get(CHANNEL_ID);
      if (!entry) throw new Error("Missing channel lock");
      StreamOrchestrator.requestStop(CHANNEL_ID, stopMessage.author.id, {
        originalStopMessage: stopMessage,
        client: input.client,
      });
      entry.lastProgressAt = Date.now() - CHANNEL_LOCK_TIMEOUT_MS - 1000;
      expect(releaseStaleChannelLockIfExpired(CHANNEL_ID, entry)).toBe(true);
      expect(StreamOrchestrator.hasStopRequest(CHANNEL_ID)).toBe(false);
      expect(await tomoriChat(input)).toBe("run");
    } finally {
      finish.resolve();
      await expired;
    }
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(handleStopResponse).toHaveBeenCalledTimes(1);
    expect(handleStopResponse).toHaveBeenCalledWith(stopMessage, input.client);
  });

  it.each([
    ["image before text", false, new GenerateImageTool(), { prompt: "a green hill" }],
    ["image after text", true, new GenerateImageTool(), { prompt: "a green hill" }],
    ["reply action", false, manageMessage, { action: "reply", message_id: messageId, content: "Here you go." }],
  ] as const)("shares one typing start across %s", async (_label, textFirst, tool, args) => {
    const typing = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    const sendTyping = mock(() => {
      started.resolve();
      return typing.promise;
    });
    const input = chatInput(sendTyping, false);
    const isReply = tool === manageMessage;
    const execute = spyOn(ToolRegistry, "executeTool").mockImplementation(async () => {
      if (isReply) await input.send();
      return { success: true, endTurn: isReply };
    });
    const interval = spyOn(globalThis, "setInterval");
    spies.push(
      interval,
      execute,
      spyOn(ToolRegistry, "getTool").mockImplementation((name) => (name === tool.name ? tool : undefined)),
      spyOn(ToolRegistry, "requiresFollowUp").mockResolvedValue(false),
      spyOn(generation, "runGenerationTurn").mockImplementation(async (context) => {
        const text: ProcessedChunk = { type: "text", content: "Here you go.\n" };
        return runFixtureToolLoop(context, [
          [...(textFirst ? [text] : []), { type: "function_call", functionCall: { name: tool.name, args } }],
          textFirst || isReply ? [] : [text],
        ]);
      }),
    );
    const chat = tomoriChat(input);
    try {
      await Promise.race([started.promise, chat]);
      expect(execute).not.toHaveBeenCalled();
    } finally {
      typing.resolve();
      await chat;
    }
    expect(execute).toHaveBeenCalledTimes(1);
    expect(input.send).toHaveBeenCalledTimes(1);
    expect(sendTyping).toHaveBeenCalledTimes(1);
    expect(interval.mock.calls.filter(([, delay]) => delay === 8000)).toHaveLength(1);
  });

  it("makes simultaneous requests wait for the same initial typing send", async () => {
    const typing = Promise.withResolvers<void>();
    const requested = Promise.withResolvers<void>();
    const sendTyping = mock(() => typing.promise);
    const input = chatInput(sendTyping, false);
    const completed: string[] = [];
    spies.push(
      spyOn(generation, "runGenerationTurn").mockImplementation(async (context) => {
        const request = context.streamingContext.requestTyping;
        if (!request) throw new Error("Missing typing request");
        const requests = (["text", "tool"] as const).map(async (reason) => {
          await request(reason);
          completed.push(reason);
        });
        requested.resolve();
        await Promise.all(requests);
        return { status: "completed", streamResults: [], personaResponses: [] };
      }),
    );
    const chat = tomoriChat(input);
    try {
      await Promise.race([requested.promise, chat]);
      await Bun.sleep(0);
      expect(completed).toEqual([]);
    } finally {
      typing.resolve();
      await chat;
    }
    expect(completed).toEqual(["text", "tool"]);
    expect(sendTyping).toHaveBeenCalledTimes(1);
  });

  it("lets a spontaneous empty-response retry start typing on its first text", async () => {
    const sendTyping = mock(async () => {});
    const input = chatInput(sendTyping, false);
    spies.push(
      spyOn(generation, "runGenerationTurn").mockImplementation(async (context) => {
        expect(sendTyping).not.toHaveBeenCalled();
        const result = await runChatStream(
          context,
          context.turn.lockedTurn.skipLock ? [{ type: "text", content: "The retry has an answer." }] : [],
        );
        return {
          status: result.status === "empty_response" ? "empty_response" : "completed",
          streamResults: [result],
          personaResponses: [],
        };
      }),
      spyOn(postTurn, "runPostTurnEffects").mockImplementation(async (_context, result) => {
        if (result.status === "empty_response") await tomoriChat({ ...input, skipLock: true, retryCount: 1 });
      }),
    );
    await tomoriChat(input);
    expect(sendTyping).toHaveBeenCalledTimes(1);
    expect(input.send).toHaveBeenCalledTimes(1);
  });

  it("ignores deferred triggers after abort, release, and a new acquisition", async () => {
    const sendTyping = mock(async () => {});
    const input = chatInput(sendTyping, false);
    const interval = spyOn(globalThis, "setInterval");
    const requests: Array<NonNullable<ChatTurnContext["streamingContext"]["requestTyping"]>> = [];
    spies.push(
      interval,
      spyOn(generation, "runGenerationTurn").mockImplementation(async (context) => {
        const request = context.streamingContext.requestTyping;
        if (!request) throw new Error("Missing typing request");
        const oldRequest = requests.at(-1);
        if (oldRequest) {
          await oldRequest("text");
          expect(sendTyping).not.toHaveBeenCalled();
        } else {
          forceKillChannelStream(CHANNEL_ID);
          await request("tool");
        }
        requests.push(request);
        return { status: "stopped_by_user", streamResults: [], personaResponses: [] };
      }),
    );
    await tomoriChat(input);
    await requests[0]?.("text");
    await tomoriChat(input);
    expect(sendTyping).not.toHaveBeenCalled();
    expect(interval).not.toHaveBeenCalled();
  });

  it("keeps refreshing after an internal stop is raised and cleared within the same turn", async () => {
    const entry = heldLock();
    let typingCalls = 0;
    const channel = typingChannel(async () => {
      typingCalls++;
    }) as unknown as Message["channel"];

    let tick: () => void = () => {};
    const setIntervalSpy = spyOn(globalThis, "setInterval").mockImplementation(((handler: () => void) => {
      tick = handler;
      return 0 as unknown as NodeJS.Timeout;
    }) as unknown as typeof setInterval);
    const clearIntervalSpy = spyOn(globalThis, "clearInterval").mockImplementation(() => {});

    try {
      await startDiscordTypingKeepalive(channel, entry, MESSAGE_ID);
      StreamOrchestrator.requestStop(CHANNEL_ID, "speaker_guard");
      tick();
      StreamOrchestrator.clearStopRequest(CHANNEL_ID);
      tick();
      await Promise.resolve();

      expect(entry.typingKeepaliveTimer).not.toBeNull();
      expect(typingCalls).toBe(3);
    } finally {
      setIntervalSpy.mockRestore();
      clearIntervalSpy.mockRestore();
    }
  });
});
