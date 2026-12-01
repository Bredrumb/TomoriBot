// Discord clients gate transmission, so thinking pauses require a trailing window before committing a turn.

export interface CommittedVoiceTurn {
  userId: string;
  frames: Buffer[];
  durationMs: number;
  mouthStopMs: number;
}

export interface TurnEndpointerOptions {
  trailingMs?: number;
  minTurnMs?: number;
  // Bound buffering so a stuck transmission cannot grow memory indefinitely.
  maxTurnMs?: number;
  // Discord voice packets contain 20 ms of Opus audio.
  frameMs?: number;
  onCommit: (turn: CommittedVoiceTurn) => void;
  onDiscard?: (userId: string, reason: "too-short" | "reset") => void;
}

interface ActiveTurn {
  frames: Buffer[];
  lastPacketMs: number;
  firstPacketMs: number;
}

export const DEFAULT_TRAILING_MS = 700;
export const DEFAULT_MIN_TURN_MS = 300;
export const DEFAULT_MAX_TURN_MS = 120_000;
export const DISCORD_FRAME_MS = 20;

type Scheduler = (callback: () => void, delayMs: number) => () => void;

const realScheduler: Scheduler = (callback, delayMs) => {
  const timer = setTimeout(callback, delayMs);
  return () => clearTimeout(timer);
};

export class TurnEndpointer {
  private readonly trailingMs: number;
  private readonly minTurnMs: number;
  private readonly maxTurnMs: number;
  private readonly frameMs: number;
  private readonly onCommit: (turn: CommittedVoiceTurn) => void;
  private readonly onDiscard?: (userId: string, reason: "too-short" | "reset") => void;
  private readonly now: () => number;
  private readonly schedule: Scheduler;

  private readonly activeTurns = new Map<string, ActiveTurn>();
  private readonly pendingCommits = new Map<string, () => void>();
  private destroyed = false;

  constructor(options: TurnEndpointerOptions, deps?: { now?: () => number; schedule?: Scheduler }) {
    this.trailingMs = options.trailingMs ?? DEFAULT_TRAILING_MS;
    this.minTurnMs = options.minTurnMs ?? DEFAULT_MIN_TURN_MS;
    this.maxTurnMs = options.maxTurnMs ?? DEFAULT_MAX_TURN_MS;
    this.frameMs = options.frameMs ?? DISCORD_FRAME_MS;
    this.onCommit = options.onCommit;
    this.onDiscard = options.onDiscard;
    this.now = deps?.now ?? Date.now;
    this.schedule = deps?.schedule ?? realScheduler;
  }

  onSpeakingStart(userId: string): void {
    if (this.destroyed) return;
    const cancel = this.pendingCommits.get(userId);
    if (cancel) {
      cancel();
      this.pendingCommits.delete(userId);
    }
  }

  onPacket(userId: string, frame: Buffer): void {
    if (this.destroyed) return;
    // Cancel on resumed packets too so a missed start event cannot commit a turn that is still receiving audio.
    const cancel = this.pendingCommits.get(userId);
    if (cancel) {
      cancel();
      this.pendingCommits.delete(userId);
    }
    const now = this.now();
    let turn = this.activeTurns.get(userId);
    if (!turn) {
      turn = { frames: [], firstPacketMs: now, lastPacketMs: now };
      this.activeTurns.set(userId, turn);
    }
    turn.frames.push(frame);
    turn.lastPacketMs = now;

    if (turn.frames.length * this.frameMs >= this.maxTurnMs) {
      this.commit(userId);
    }
  }

  onSpeakingEnd(userId: string): void {
    if (this.destroyed || this.pendingCommits.has(userId)) return;
    const turn = this.activeTurns.get(userId);
    if (!turn) return;

    const lastPacketMs = turn.lastPacketMs;
    const cancel = this.schedule(() => {
      this.pendingCommits.delete(userId);
      this.commit(userId);
    }, this.trailingMs);
    // commit() reads the live turn so a cancelled timer cannot double-commit a merged packet.
    void lastPacketMs;
    this.pendingCommits.set(userId, cancel);
  }

  reset(): void {
    for (const userId of this.activeTurns.keys()) {
      this.onDiscard?.(userId, "reset");
    }
    this.activeTurns.clear();
    for (const cancel of this.pendingCommits.values()) {
      cancel();
    }
    this.pendingCommits.clear();
  }

  destroy(): void {
    this.destroyed = true;
    this.reset();
  }

  hasActiveTurn(userId: string): boolean {
    return this.activeTurns.has(userId);
  }

  private commit(userId: string): void {
    const cancel = this.pendingCommits.get(userId);
    if (cancel) {
      cancel();
      this.pendingCommits.delete(userId);
    }

    const turn = this.activeTurns.get(userId);
    if (!turn) return;
    this.activeTurns.delete(userId);

    const durationMs = turn.frames.length * this.frameMs;
    if (durationMs < this.minTurnMs) {
      this.onDiscard?.(userId, "too-short");
      return;
    }

    this.onCommit({
      userId,
      frames: turn.frames,
      durationMs,
      mouthStopMs: turn.lastPacketMs,
    });
  }
}
