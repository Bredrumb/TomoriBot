import { describe, expect, it } from "bun:test";
import { encodeVoicePcmToOpusFrames } from "@/utils/voice/audio";
import { OPUS_SILENCE_FRAME, TurnEndpointer, type VoiceSegment } from "@/utils/voice/turnEndpointer";
import { TurnModelAudio } from "@/utils/voice/turnModelAudio";

const [frame] = await encodeVoicePcmToOpusFrames(new Int16Array(960 * 2));
const [speech] = await encodeVoicePcmToOpusFrames(
  Int16Array.from({ length: 960 * 2 }, (_, i) => 15000 * Math.sin(i / 10)),
);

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
    advance(ms: number) {
      now += ms;
    },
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
        lastSpeechPacketAt: 380,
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

describe("Turn model audio", () => {
  it("removes trailing Opus silence and restores the gap from the last speech packet", async () => {
    const { segments, feed, advance, endpointer } = createHarness();
    const timeline = new TurnModelAudio();
    feed("u1", 8, speech);
    feed("u1", 5, OPUS_SILENCE_FRAME);
    endpointer.onSpeakingEnd("u1");
    const first = await timeline.append(segments[0]).admit()();
    advance(100);
    feed("u1", 8, speech);
    feed("u1", 5, OPUS_SILENCE_FRAME);
    endpointer.onSpeakingEnd("u1");
    const pcm = await timeline.append(segments[1]).admit()();

    const speechBytes = 160 * 16 * 2;
    const gapBytes = 200 * 16 * 2;
    expect(first.length).toBe(speechBytes);
    expect(first.some((byte) => byte !== 0)).toBe(true);
    expect(pcm.length).toBe(2 * speechBytes + gapBytes);
    expect(pcm.subarray(0, speechBytes).equals(first)).toBe(true);
    expect(pcm.subarray(speechBytes, speechBytes + gapBytes).equals(Buffer.alloc(gapBytes))).toBe(true);
    expect(pcm.subarray(-speechBytes).equals(first)).toBe(true);
  });

  it("limits a long turn to the most recent eight seconds", async () => {
    const { segments, feed, endpointer } = createHarness();
    const timeline = new TurnModelAudio();
    feed("u1", 8, speech);
    endpointer.onSpeakingEnd("u1");
    timeline.append(segments[0]).admit();
    feed("u1", 40, speech);
    feed("u1", 400);
    endpointer.onSpeakingEnd("u1");
    const pcm = await timeline.append(segments[1]).admit()();

    expect(pcm.equals(Buffer.alloc(8 * 16_000 * 2))).toBe(true);
  });
});
