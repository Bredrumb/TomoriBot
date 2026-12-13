export interface VoiceSegment {
  userId: string;
  frames: Buffer[];
  durationMs: number;
  firstPacketAt: number;
  lastPacketAt: number;
  lastSpeechPacketAt: number;
  trailingSilenceFrames: number;
}

interface ActiveSegment {
  frames: Buffer[];
  speechFrames: number;
  firstPacketAt: number;
  lastPacketAt: number;
  lastSpeechPacketAt: number;
  trailingSilenceFrames: number;
}

const MIN_SEGMENT_MS = 150;
const EARLY_BATCH_SILENCE_FRAMES = 3;
const MAX_SEGMENT_MS = 120_000;
export const DISCORD_FRAME_MS = 20;
export const OPUS_SILENCE_FRAME = Buffer.from([0xf8, 0xff, 0xfe]);

export class TurnEndpointer {
  private readonly active = new Map<string, ActiveSegment>();

  constructor(
    private readonly options: {
      onSegment: (segment: VoiceSegment) => void;
      onTrailingSilence?: (userId: string, frames: Buffer[], speechEnd: number) => void;
      onShortSegment?: (userId: string) => void;
      onSpeechPacket?: (userId: string, frames: Buffer[], longEnough: boolean) => void;
    },
    private readonly now = () => performance.now(),
  ) {}

  onPacket(userId: string, frame: Buffer): void {
    const silent = frame.equals(OPUS_SILENCE_FRAME);
    const now = this.now();
    let segment = this.active.get(userId);
    if (!segment) {
      if (silent) return;
      segment = {
        frames: [],
        speechFrames: 0,
        firstPacketAt: now,
        lastPacketAt: now,
        lastSpeechPacketAt: now,
        trailingSilenceFrames: 0,
      };
      this.active.set(userId, segment);
    }

    segment.frames.push(frame);
    segment.lastPacketAt = now;
    if (silent) {
      segment.trailingSilenceFrames++;
      if (
        segment.trailingSilenceFrames === EARLY_BATCH_SILENCE_FRAMES &&
        segment.speechFrames * DISCORD_FRAME_MS >= MIN_SEGMENT_MS
      ) {
        this.options.onTrailingSilence?.(userId, segment.frames, segment.frames.length - segment.trailingSilenceFrames);
      }
    } else {
      segment.speechFrames++;
      segment.lastSpeechPacketAt = now;
      segment.trailingSilenceFrames = 0;
      this.options.onSpeechPacket?.(userId, segment.frames, segment.speechFrames * DISCORD_FRAME_MS >= MIN_SEGMENT_MS);
    }
    if (segment.frames.length * DISCORD_FRAME_MS >= MAX_SEGMENT_MS) this.onSpeakingEnd(userId);
  }

  onSpeakingEnd(userId: string): void {
    const segment = this.active.get(userId);
    if (!segment) return;
    this.active.delete(userId);

    const durationMs = segment.speechFrames * DISCORD_FRAME_MS;
    if (durationMs < MIN_SEGMENT_MS) {
      this.options.onShortSegment?.(userId);
      return;
    }
    const { frames, firstPacketAt, lastPacketAt, lastSpeechPacketAt, trailingSilenceFrames } = segment;
    frames.length -= trailingSilenceFrames;
    this.options.onSegment({
      userId,
      frames,
      durationMs,
      firstPacketAt,
      lastPacketAt,
      lastSpeechPacketAt,
      trailingSilenceFrames,
    });
  }

  reset(): void {
    this.active.clear();
  }

  discard(userId: string): void {
    this.active.delete(userId);
  }

  hasActiveSegment(userId: string): boolean {
    return this.active.has(userId);
  }
}
