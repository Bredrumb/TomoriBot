import { describe, expect, it } from "bun:test";
import { TurnEndpointer, type CommittedVoiceTurn } from "@/utils/voice/turnEndpointer";

function createVirtualClock() {
  let currentMs = 0;
  let nextTimerId = 1;
  const timers = new Map<number, { dueMs: number; callback: () => void }>();

  return {
    now: () => currentMs,
    schedule: (callback: () => void, delayMs: number) => {
      const id = nextTimerId;
      nextTimerId += 1;
      timers.set(id, { dueMs: currentMs + delayMs, callback });
      return () => {
        timers.delete(id);
      };
    },
    advance: (ms: number) => {
      const targetMs = currentMs + ms;
      for (;;) {
        const due = [...timers.entries()]
          .filter(([, timer]) => timer.dueMs <= targetMs)
          .sort((a, b) => a[1].dueMs - b[1].dueMs)[0];
        if (!due) break;
        currentMs = due[1].dueMs;
        timers.delete(due[0]);
        due[1].callback();
      }
      currentMs = targetMs;
    },
  };
}

function createHarness(options?: { trailingMs?: number; minTurnMs?: number; maxTurnMs?: number }) {
  const clock = createVirtualClock();
  const committed: CommittedVoiceTurn[] = [];
  const discarded: Array<{ userId: string; reason: string }> = [];
  const endpointer = new TurnEndpointer(
    {
      ...(options?.trailingMs !== undefined ? { trailingMs: options.trailingMs } : {}),
      ...(options?.minTurnMs !== undefined ? { minTurnMs: options.minTurnMs } : {}),
      ...(options?.maxTurnMs !== undefined ? { maxTurnMs: options.maxTurnMs } : {}),
      onCommit: (turn) => committed.push(turn),
      onDiscard: (userId, reason) => discarded.push({ userId, reason }),
    },
    { now: clock.now, schedule: clock.schedule },
  );
  return { clock, committed, discarded, endpointer };
}

function speak(
  endpointer: TurnEndpointer,
  clock: { now: () => number; advance: (ms: number) => void },
  frameCount: number,
  userId = "u1",
) {
  endpointer.onSpeakingStart(userId);
  for (let i = 0; i < frameCount; i += 1) {
    endpointer.onPacket(userId, Buffer.from([i % 251]));
    clock.advance(20);
  }
  endpointer.onSpeakingEnd(userId);
}

describe("TurnEndpointer", () => {
  it("commits a turn once the trailing window passes after the client stops transmitting", () => {
    const { clock, committed, endpointer } = createHarness({ trailingMs: 700 });

    speak(endpointer, clock, 25);
    expect(committed).toHaveLength(0);

    clock.advance(699);
    expect(committed).toHaveLength(0);

    clock.advance(2);
    expect(committed).toHaveLength(1);
    expect(committed[0]?.userId).toBe("u1");
    expect(committed[0]?.frames).toHaveLength(25);
    expect(committed[0]?.durationMs).toBe(500);
  });

  it("merges a pause shorter than the trailing window into one turn", () => {
    const { clock, committed, endpointer } = createHarness({ trailingMs: 700 });

    speak(endpointer, clock, 20);
    clock.advance(400);
    endpointer.onSpeakingStart("u1");
    for (let i = 0; i < 20; i += 1) {
      endpointer.onPacket("u1", Buffer.from([i]));
      clock.advance(20);
    }
    endpointer.onSpeakingEnd("u1");
    clock.advance(1000);

    expect(committed).toHaveLength(1);
    expect(committed[0]?.frames).toHaveLength(40);
  });

  it("splits transmissions separated by more than the trailing window into separate turns", () => {
    const { clock, committed, endpointer } = createHarness({ trailingMs: 700 });

    speak(endpointer, clock, 20);
    clock.advance(2000);
    speak(endpointer, clock, 20);
    clock.advance(1000);

    expect(committed).toHaveLength(2);
  });

  it("discards turns shorter than the minimum without committing", () => {
    const { clock, committed, discarded, endpointer } = createHarness({ minTurnMs: 300 });

    speak(endpointer, clock, 10);
    clock.advance(1000);

    expect(committed).toHaveLength(0);
    expect(discarded).toEqual([{ userId: "u1", reason: "too-short" }]);
  });

  it("commits immediately when a stuck transmission reaches the maximum length", () => {
    const { clock, committed, endpointer } = createHarness({ maxTurnMs: 2000 });

    endpointer.onSpeakingStart("u1");
    for (let i = 0; i < 100; i += 1) {
      endpointer.onPacket("u1", Buffer.from([i % 251]));
      clock.advance(20);
    }

    expect(committed).toHaveLength(1);
    expect(committed[0]?.frames).toHaveLength(100);
    expect(endpointer.hasActiveTurn("u1")).toBe(false);
  });

  it("keeps turns from different users independent", () => {
    const { clock, committed, endpointer } = createHarness({ trailingMs: 700 });

    speak(endpointer, clock, 25, "u1");
    speak(endpointer, clock, 25, "u2");
    clock.advance(1000);

    expect(committed.map((turn) => turn.userId).sort()).toEqual(["u1", "u2"]);
  });

  it("reset drops buffered audio without committing", () => {
    const { clock, committed, discarded, endpointer } = createHarness();

    endpointer.onSpeakingStart("u1");
    endpointer.onPacket("u1", Buffer.from([1]));
    endpointer.onSpeakingEnd("u1");
    endpointer.reset();
    clock.advance(5000);

    expect(committed).toHaveLength(0);
    expect(discarded).toEqual([{ userId: "u1", reason: "reset" }]);
  });

  it("a packet arriving inside the trailing window extends the turn instead of committing", () => {
    const { clock, committed, endpointer } = createHarness({ trailingMs: 700 });

    speak(endpointer, clock, 25);
    clock.advance(300);
    endpointer.onPacket("u1", Buffer.from([9]));
    clock.advance(500);
    expect(committed).toHaveLength(0);
    endpointer.onSpeakingEnd("u1");
    clock.advance(1000);

    expect(committed).toHaveLength(1);
    expect(committed[0]?.frames).toHaveLength(26);
  });
});
