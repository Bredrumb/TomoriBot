import { decodeOpusFramesToMonoPcm, downsample48To16 } from "@/utils/voice/audio";
import { DISCORD_FRAME_MS, type VoiceSegment } from "@/utils/voice/turnEndpointer";

const MAX_AUDIO_MS = 8_000;
const SAMPLES_PER_MS = 16;
const MAX_FRAMES = MAX_AUDIO_MS / DISCORD_FRAME_MS;
const SAMPLES_PER_FRAME = DISCORD_FRAME_MS * SAMPLES_PER_MS;

type AudioSegment = Pick<VoiceSegment, "firstPacketAt" | "lastSpeechPacketAt" | "frames"> & { admitted: boolean };

function recentSegments(segments: AudioSegment[]): AudioSegment[] {
  let first = segments.length;
  let frames = 0;
  while (first > 0 && frames < MAX_FRAMES) frames += segments[--first].frames.length;
  return segments.slice(first);
}

async function rebuildAudio(segments: AudioSegment[]): Promise<Buffer<ArrayBuffer>> {
  const pcm = new Int16Array(MAX_AUDIO_MS * SAMPLES_PER_MS);
  let offset = pcm.length;
  let nextStart: number | undefined;
  for (const { frames, firstPacketAt, lastSpeechPacketAt, admitted } of segments.toReversed()) {
    if (!admitted) continue;
    if (nextStart !== undefined) {
      const gapMs = Math.max(0, nextStart - lastSpeechPacketAt - DISCORD_FRAME_MS);
      offset = Math.max(0, offset - Math.round(gapMs * SAMPLES_PER_MS));
    }
    if (offset === 0) break;
    const frameCount = Math.min(frames.length, Math.ceil(offset / SAMPLES_PER_FRAME));
    const decoded = downsample48To16(await decodeOpusFramesToMonoPcm(frames.slice(-frameCount)));
    const samples = Math.min(offset, frameCount * SAMPLES_PER_FRAME);
    offset -= samples;
    const audio = decoded.subarray(Math.max(0, decoded.length - samples));
    pcm.set(audio, offset + samples - audio.length);
    nextStart = firstPacketAt;
  }
  return Buffer.from(pcm.buffer, offset * Int16Array.BYTES_PER_ELEMENT);
}

export class TurnModelAudio {
  private segments: AudioSegment[] = [];

  append({ frames, firstPacketAt, lastSpeechPacketAt }: VoiceSegment) {
    const segment = { frames: frames.slice(-MAX_FRAMES), firstPacketAt, lastSpeechPacketAt, admitted: false };
    const snapshot = recentSegments([...this.segments, segment]);
    this.segments = snapshot;
    return {
      admit: () => {
        segment.admitted = true;
        return () => rebuildAudio(snapshot);
      },
      discard: () => {
        segment.admitted = false;
        this.segments = this.segments.filter((entry) => entry !== segment);
      },
    };
  }

  prepend(previous: TurnModelAudio): void {
    this.segments = recentSegments([...previous.segments, ...this.segments]);
  }
}
