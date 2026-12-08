import { describe, expect, it } from "bun:test";
import { encodeVoicePcmToOpusFrames } from "@/utils/voice/audio";
import { OPUS_SILENCE_FRAME, TurnEndpointer, type VoiceSegment } from "@/utils/voice/turnEndpointer";

const [frame] = encodeVoicePcmToOpusFrames(new Int16Array(960 * 2));

function createHarness() {
  let now = 0;
  const segments: VoiceSegment[] = [];
  const short: string[] = [];
  const endpointer = new TurnEndpointer(
    { onSegment: (segment) => segments.push(segment), onShortSegment: (userId) => short.push(userId) },
    () => now,
  );
  return {
    segments,
    short,
    endpointer,
    feed(userId: string, count: number, packet = frame) {
      for (let i = 0; i < count; i++) {
        endpointer.onPacket(userId, packet);
        now += 20;
      }
    },
  };
}

describe("TurnEndpointer", () => {
  it("keeps the first packet duration above 150 ms and drops a shorter blip despite trailing silence", () => {
    const { segments, short, endpointer, feed } = createHarness();
    feed("u1", 7);
    feed("u1", 5, OPUS_SILENCE_FRAME);
    endpointer.onSpeakingEnd("u1");
    feed("u1", 8);
    feed("u1", 5, OPUS_SILENCE_FRAME);
    expect(segments).toHaveLength(0);
    endpointer.onSpeakingEnd("u1");
    expect(short).toEqual(["u1"]);
    expect(segments).toEqual([
      {
        userId: "u1",
        frames: Array(8).fill(frame),
        durationMs: 160,
        firstPacketAt: 240,
        lastPacketAt: 480,
        trailingSilenceFrames: 5,
      },
    ]);
  });

  it("splits continuous speech at 120 seconds and keeps receiving the same speaker", () => {
    const { segments, endpointer, feed } = createHarness();
    feed("u1", 6_000);
    expect(endpointer.hasActiveSegment("u1")).toBe(false);
    feed("u1", 10);
    endpointer.onSpeakingEnd("u1");
    expect(segments.map(({ durationMs }) => durationMs)).toEqual([120_000, 200]);
  });

  it("ends each speaker's segment independently and drops buffered audio on reset", () => {
    const { segments, endpointer, feed } = createHarness();
    feed("u1", 15);
    feed("u2", 20);
    endpointer.onSpeakingEnd("u2");
    expect(endpointer.hasActiveSegment("u1")).toBe(true);
    endpointer.reset();
    endpointer.onSpeakingEnd("u1");
    expect(segments.map(({ userId }) => userId)).toEqual(["u2"]);
  });
});
