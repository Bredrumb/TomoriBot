import { describe, expect, it } from "bun:test";
import { humanizerSettingsFromDegree } from "@/constants/humanizer";
import type { StreamConfig, StreamContext } from "@/types/stream/interfaces";
import {
  createDefaultStreamMetrics,
  createDefaultStreamState,
  createTypingSimulationConfig,
  type TextProcessingConfig,
  VisibleDeliveryMode,
} from "@/types/stream/types";
import { StreamBufferFlusher } from "@/utils/discord/stream/bufferFlusher";
import type { StreamMessageDelivery } from "@/utils/discord/stream/messageDelivery";
import type { StreamSegmentProcessor } from "@/utils/discord/stream/segmentProcessor";
import { createSpokenReplyPlayback } from "@/utils/voice/spokenReplyPlayback";

const humanizer = humanizerSettingsFromDegree(0);
const config: StreamConfig = {
  model: "fixture",
  apiKey: "",
  temperature: 1,
  maxMessageLength: 2000,
  flushBufferSize: 1000,
  flushBufferSizeCodeBlock: 15000,
  inactivityTimeoutMs: 10000,
  baseTypeSpeedMsPerChar: 0,
  maxTypingTimeMs: 0,
  minVisibleTypingDurationMs: 0,
  humanizer,
  emojiUsageEnabled: false,
};
const textConfig: TextProcessingConfig = {
  humanizer,
  visibleDeliveryMode: VisibleDeliveryMode.STREAMING,
  emojiUsageEnabled: false,
  emojiStrings: [],
  botName: "Mirri",
  botNameAliases: [],
  registeredSpeakerNamesLower: new Set(),
  maxMessageLength: 2000,
};

describe("buffer flusher speech delivery", () => {
  it.each(["think", "details"])("keeps %s boundaries and visible suffixes in the speech stream", async (tag) => {
    const prefix = "The lantern is ready, ";
    const suffix = "bring the map home.";
    const block = `<${tag}>PRIVATE. ${"PRIVATE. ".repeat(10)}</${tag}>`;
    for (const chunks of [
      [prefix + block + suffix],
      [prefix, `<${tag}>PRIVATE. `, "PRIVATE.", `</${tag}>${suffix}`],
      [prefix, `<${tag}>PRIVATE. `, `</${tag.slice(0, 2)}`, `${tag.slice(2)}>${suffix}`],
      [...(prefix + block + suffix)],
    ]) {
      const spoken: string[] = [];
      const playback = createSpokenReplyPlayback(async (clause) => {
        spoken.push(clause);
        return { frames: [Buffer.from(clause)], audible: { start: 0, end: 1 } };
      }, 2000);
      const context = {
        channel: { id: "speech_fixture" },
        holdResponseText: true,
        spokenTextTap: (chunk: string) => playback.push(chunk),
      } as unknown as StreamContext;
      const flusher = new StreamBufferFlusher({
        hasStopRequest: () => false,
        delivery: {} as StreamMessageDelivery,
        segmentProcessor: {
          sendBufferSegment: async () => {},
          exceedsHeldRetention: () => false,
        } as unknown as StreamSegmentProcessor,
      });
      const state = createDefaultStreamState();
      const metrics = createDefaultStreamMetrics();
      for (const chunk of chunks) {
        await flusher.processTextChunk(
          chunk,
          config,
          context,
          textConfig,
          createTypingSimulationConfig(humanizer),
          state,
          metrics,
        );
      }
      playback.end();
      for await (const _frame of playback) {
      }
      expect(spoken.join(" ")).toBe((prefix + suffix).trim());
    }
  });
});
