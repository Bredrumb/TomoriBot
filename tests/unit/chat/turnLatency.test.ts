import { humanizerSettingsFromDegree } from "@/constants/humanizer";
import { stubAllShardOwnership } from "../../helpers/shardOwnership";
stubAllShardOwnership();
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import type { Client, Message } from "discord.js";
import { tomoriChat } from "@/events/messageCreate/tomoriChat";
import * as admission from "@/utils/chat/admission";
import * as channelQueue from "@/utils/chat/channelQueue";
import * as contextPipeline from "@/utils/chat/contextPipeline";
import * as generation from "@/utils/chat/generationTurn";
import * as postTurn from "@/utils/chat/postTurnEffects";
import * as emitter from "@/utils/chat/responseEmitter";
import * as planner from "@/utils/chat/turnPlanner";
import { getChatDiagnostic, recordChatMessageSent, sourceOf } from "@/utils/chat/diagnosticTimeline";
import {
  createChatLatencyInvocation,
  measureChatTurnStage,
  recordChatProviderDispatch,
  recordChatTurnConfiguration,
  recordChatTurnFetch,
  recordChatTurnFlags,
  runWithChatTurnLatency,
} from "@/utils/chat/turnLatency";
import type { ChatAdmission, ChatIncoming, ChatTurn, ChatTurnContext } from "@/utils/chat/types";
import { log } from "@/utils/misc/logger";
import { fetchAndOptimizeImage } from "@/utils/image/imageProcessor";
import * as downloads from "@/utils/security/safeDownload";
import { createPersona } from "../../helpers/fixtures";

const spies: Array<{ mockRestore(): void }> = [];
afterEach(() => {
  for (const spy of spies.splice(0).reverse()) spy.mockRestore();
});

const fields = [
  "gateway_ms",
  "admission_ms",
  "plan_ms",
  "context_ms",
  "dispatch_ms",
  "provider_ttfb_ms",
  "first_message_ms",
  "history_fetch_ms",
  "assets_ms",
  "history_build_ms",
  "participant_ms",
  "participant_candidate_ms",
  "participant_members_ms",
  "participant_proxy_ms",
  "participant_composition_ms",
  "participant_candidate_reads",
  "participant_member_cache_hits",
  "participant_member_fetches",
  "participant_member_misses",
  "participant_nickname_misses",
  "participant_fetched_references",
  "participant_proxy_reads",
  "participant_discovery",
  "naming_ms",
  "reunion_ms",
  "native_ms",
  "reaction_fetches",
  "reply_fetches",
  "image_fetches",
  "image_ms",
  "provider",
  "humanizer",
  "source",
  "rag",
  "history",
  "drafting",
];

describe("chat turn latency", () => {
  test("emits one complete metric per persona without a diagnostic owner, including early failure", async () => {
    const metric = spyOn(log, "metric").mockImplementation(() => {});
    spies.push(metric);
    const message = {
      id: "1750000000000000091",
      channelId: "1750000000000000092",
      guildId: "1750000000000000093",
      createdTimestamp: Date.now() - 100,
      webhookId: "1750000000000000094",
      author: { id: "1750000000000000095", bot: true },
    } as Message;
    const persona = createPersona();
    spies.push(
      spyOn(admission, "evaluateChatAdmission").mockImplementation(
        async (incoming) =>
          ({
            incoming,
            disposition: "run",
            client: incoming.client,
            message,
            locale: "en-US",
          }) as ChatAdmission,
      ),
      spyOn(channelQueue, "runWithChannelLock").mockImplementation(async (admitted, callback) => {
        return await callback({ admission: admitted } as Parameters<typeof callback>[0]);
      }),
      spyOn(planner, "planChatTurns").mockImplementation(async (lockedTurn) => ({
        lockedTurn,
        turns: [0, 1].map((personaIndex) => ({ lockedTurn, persona, personaIndex, totalPersonas: 2 }) as ChatTurn),
      })),
      spyOn(contextPipeline, "buildChatTurnContext").mockImplementation(async (turn) => ({ turn }) as ChatTurnContext),
      spyOn(emitter, "createChatResponseSink").mockReturnValue({} as never),
      spyOn(generation, "runGenerationTurn").mockImplementation(async (context) => {
        if (context.turn.personaIndex === 0) {
          recordChatTurnConfiguration("custom:42", humanizerSettingsFromDegree(2));
          const firstChunk = recordChatProviderDispatch("custom:42");
          firstChunk();
          firstChunk();
          recordChatTurnFetch("reply");
          recordChatTurnFetch("reaction");
          recordChatTurnFetch("image", 7);
          recordChatTurnFlags({ rag: true, drafting: true });
          recordChatMessageSent("1750000000000000096", "webhook");
          recordChatMessageSent("1750000000000000097", "webhook");
        }
        return { status: "completed", streamResults: [], personaResponses: [] };
      }),
      spyOn(postTurn, "runPostTurnEffects").mockResolvedValue(undefined),
    );
    const input = { client: {} as Client, message, isFromQueue: true };
    expect(await tomoriChat(input)).toBe("run");
    const samples = metric.mock.calls.filter(([name]) => name === "chat_turn_latency").map(([, sample]) => sample);
    expect(samples).toHaveLength(2);
    for (const sample of samples) {
      expect(Object.keys(sample).sort()).toEqual([...fields].sort());
      for (const field of fields.filter((field) => field.endsWith("_ms") || field.endsWith("_fetches"))) {
        expect(Number.isFinite(sample[field])).toBe(true);
      }
      expect(sample.source).toBe("queue");
      expect(sample.history).toBe("rest");
      expect(sample.context_ms).toBeGreaterThanOrEqual(0);
    }
    expect(samples[0]).toMatchObject({
      provider: "custom",
      humanizer: "medium",
      rag: "yes",
      drafting: "yes",
      reply_fetches: 1,
      reaction_fetches: 1,
      image_fetches: 1,
      image_ms: 7,
    });
    expect(samples[0].dispatch_ms).toBeGreaterThanOrEqual(0);
    expect(samples[0].provider_ttfb_ms).toBeGreaterThanOrEqual(0);
    expect(samples[0].first_message_ms).toBeGreaterThanOrEqual(0);
    expect(samples[1]).toMatchObject({
      dispatch_ms: -1,
      provider_ttfb_ms: -1,
      first_message_ms: -1,
      history_fetch_ms: -1,
      native_ms: -1,
      reply_fetches: 0,
      reaction_fetches: 0,
      image_fetches: 0,
      image_ms: 0,
    });
    expect(
      getChatDiagnostic({
        ownerId: message.author.id,
        channelId: message.channelId,
        guildId: message.guildId,
        messageId: message.id,
      }),
    ).toBeNull();

    metric.mockClear();
    const failure = new Error("context failed");
    spies.push(spyOn(contextPipeline, "buildChatTurnContext").mockRejectedValue(failure));
    await expect(tomoriChat(input)).rejects.toBe(failure);
    const failed = metric.mock.calls.filter(([name]) => name === "chat_turn_latency");
    expect(failed).toHaveLength(1);
    expect(Object.keys(failed[0][1]).sort()).toEqual([...fields].sort());
    expect(failed[0][1].context_ms).toBeGreaterThanOrEqual(0);
    expect(failed[0][1].dispatch_ms).toBe(-1);
  });

  test("leaves gateway time unmeasured for manual triggers, whose message can be old", async () => {
    const metric = spyOn(log, "metric").mockImplementation(() => {});
    const triggerAgeMs = 2 * 60 * 60 * 1000;
    const message = {
      id: "1750000000000000081",
      channelId: "1750000000000000082",
      guildId: "1750000000000000083",
      createdTimestamp: Date.now() - triggerAgeMs,
      webhookId: "1750000000000000084",
      author: { id: "1750000000000000085", bot: true },
    } as Message;
    const persona = createPersona();
    spies.push(
      metric,
      spyOn(admission, "evaluateChatAdmission").mockImplementation(
        async (incoming) =>
          ({ incoming, disposition: "run", client: incoming.client, message, locale: "en-US" }) as ChatAdmission,
      ),
      spyOn(channelQueue, "runWithChannelLock").mockImplementation(async (admitted, callback) => {
        return await callback({ admission: admitted } as Parameters<typeof callback>[0]);
      }),
      spyOn(planner, "planChatTurns").mockImplementation(async (lockedTurn) => ({
        lockedTurn,
        turns: [{ lockedTurn, persona, personaIndex: 0, totalPersonas: 1 } as ChatTurn],
      })),
      spyOn(contextPipeline, "buildChatTurnContext").mockImplementation(async (turn) => ({ turn }) as ChatTurnContext),
      spyOn(emitter, "createChatResponseSink").mockReturnValue({} as never),
      spyOn(generation, "runGenerationTurn").mockResolvedValue({
        status: "completed",
        streamResults: [],
        personaResponses: [],
      }),
      spyOn(postTurn, "runPostTurnEffects").mockResolvedValue(undefined),
    );

    for (const isManuallyTriggered of [false, true]) {
      metric.mockClear();
      await tomoriChat({ client: {} as Client, message, isFromQueue: false, isManuallyTriggered });
      const [sample] = metric.mock.calls.filter(([name]) => name === "chat_turn_latency").map(([, fields]) => fields);
      if (isManuallyTriggered) expect(sample.gateway_ms).toBe(-1);
      else expect(sample.gateway_ms).toBeGreaterThanOrEqual(triggerAgeMs);
    }
  });

  test("isolates overlapping turns and ignores work that settles after a turn ends", async () => {
    const metric = spyOn(log, "metric").mockImplementation(() => {});
    spies.push(metric);
    const gate = Promise.withResolvers<void>();
    const invocation = createChatLatencyInvocation(Date.now(), "message");
    let lateWrite: Promise<void> | undefined;
    const first = runWithChatTurnLatency(invocation, 1, 2, async () => {
      recordChatTurnFetch("reply");
      lateWrite = gate.promise.then(() => recordChatTurnFetch("image", 99));
      await measureChatTurnStage("native_ms", async () => {
        await Bun.sleep(0);
        recordChatTurnFetch("image", 3);
      });
    });
    await runWithChatTurnLatency(invocation, 1, 2, async () => {
      recordChatTurnFetch("reaction");
      recordChatTurnConfiguration("private-provider", {
        ...humanizerSettingsFromDegree(1),
        humanizer_lowercase_enabled: true,
      });
    });
    await first;
    gate.resolve();
    await lateWrite;
    expect(metric.mock.calls).toHaveLength(2);
    expect(metric.mock.calls[0][1]).toMatchObject({
      reply_fetches: 0,
      reaction_fetches: 1,
      image_fetches: 0,
      provider: "unknown",
      humanizer: "custom",
      native_ms: -1,
    });
    expect(metric.mock.calls[1][1]).toMatchObject({
      reply_fetches: 1,
      reaction_fetches: 0,
      image_fetches: 1,
      image_ms: 3,
    });
    expect(metric.mock.calls[1][1].native_ms).toBeGreaterThanOrEqual(0);
  });

  test("shares diagnostic source precedence", () => {
    expect(sourceOf({ retryCount: 1, isPersonaJob: true, isFromQueue: true } as ChatIncoming).source).toBe("retry");
    for (const [flag, source] of [
      ["isPersonaJob", "persona_job"],
      ["isFromQueue", "queue"],
      ["isManuallyTriggered", "manual"],
    ] as const) {
      expect(sourceOf({ retryCount: 0, [flag]: true } as unknown as ChatIncoming).source).toBe(source);
    }
    expect(sourceOf({ retryCount: 0 } as ChatIncoming).source).toBe("message");
  });

  test("counts network image downloads but skips inline data and policy refusals", async () => {
    const metric = spyOn(log, "metric").mockImplementation(() => {});
    const download = spyOn(downloads, "safeDownload").mockResolvedValue({
      success: true,
      buffer: Buffer.from("89504e470d0a1a0a", "hex"),
    });
    spies.push(metric, download);
    await runWithChatTurnLatency(createChatLatencyInvocation(Date.now(), "message"), 1, 2, async () => {
      await fetchAndOptimizeImage("data:image/png;base64,aW1hZ2U=");
      await fetchAndOptimizeImage("https://cdn.example.com/image.png");
      download.mockResolvedValueOnce({ success: false, error: "blocked_by_policy" });
      await expect(fetchAndOptimizeImage("http://127.0.0.1/image.png")).rejects.toBeInstanceOf(Error);
      download.mockResolvedValueOnce({ success: false, error: "network_error" });
      await expect(fetchAndOptimizeImage("https://cdn.example.com/missing.png")).rejects.toBeInstanceOf(Error);
    });
    expect(metric.mock.calls).toHaveLength(1);
    expect(metric.mock.calls[0][1]).toMatchObject({ image_fetches: 2 });
    expect(metric.mock.calls[0][1].image_ms).toBeGreaterThanOrEqual(0);
  });
});
