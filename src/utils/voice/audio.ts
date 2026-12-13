import OpusScript from "opusscript";
import { spawn } from "node:child_process";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import ffmpegPath from "ffmpeg-static";
import { convertAudioWithFfmpeg } from "@/utils/audio/ffmpegConvert";
import { streamBoundedResponse } from "@/utils/security/boundedResponse";
import type { SpeechAudioConsumer, SpeechAudioFormat } from "@/utils/speech/speechAudioResponse";

// Discord voice requires 48 kHz stereo audio.
const VOICE_SAMPLE_RATE = 48_000;
const VOICE_CHANNELS = 2;
// Discord voice frames contain 20 ms of audio per channel.
const VOICE_FRAME_SAMPLES = VOICE_SAMPLE_RATE / 50;

// Whisper-style endpoints expect 16 kHz mono audio.
const STT_SAMPLE_RATE = 16_000;
const VOICE_DECODE_TIMEOUT_MS = 30_000;
const VOICE_PCM_ARGS = ["-vn", "-f", "s16le", "-ac", String(VOICE_CHANNELS), "-ar", String(VOICE_SAMPLE_RATE)];
export const VOICE_FRAME_BYTES = VOICE_FRAME_SAMPLES * VOICE_CHANNELS * 2;
const MAX_DECODED_VOICE_BYTES = VOICE_FRAME_BYTES * 50 * 240;
const SILENT_FRAME_PEAK = 64;

export interface VoicePcmAudibleRange {
  start: number;
  end: number;
}

function isAudiblePcmFrame(frame: Buffer): boolean {
  for (let offset = 0; offset < frame.length; offset += 2) {
    if (Math.abs(frame.readInt16LE(offset)) > SILENT_FRAME_PEAK) return true;
  }
  return false;
}

export function voicePcmAudibleRange(pcm: Int16Array): VoicePcmAudibleRange | undefined {
  const bytes = Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  const isAudible = (frame: number) =>
    isAudiblePcmFrame(bytes.subarray(frame * VOICE_FRAME_BYTES, (frame + 1) * VOICE_FRAME_BYTES));
  let start = 0;
  let end = Math.ceil(bytes.length / VOICE_FRAME_BYTES);
  while (start < end && !isAudible(start)) start++;
  if (start === end) return;
  while (!isAudible(end - 1)) end--;
  return { start, end };
}

export function decodeOpusFramesToMonoPcm(frames: Buffer[]): Int16Array {
  if (frames.length === 0) return new Int16Array(0);
  const decoder = createVoiceOpusDecoder();
  try {
    return decoder.decode(frames);
  } finally {
    decoder.close();
  }
}

export function createVoiceOpusDecoder() {
  const decoder = new OpusScript(VOICE_SAMPLE_RATE, VOICE_CHANNELS, OpusScript.Application.VOIP);
  return {
    decode(frames: Buffer[]): Int16Array {
      const pcmChunks: Int16Array[] = [];
      for (const frame of frames) {
        try {
          // opusscript can return an Int16Array heap view despite declaring Buffer, so read its underlying bytes.
          const raw = decoder.decode(frame) as unknown as Int16Array | Buffer;
          // Copy the heap view because the next decode overwrites it.
          const bytes = new Uint8Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
          if (bytes.length >= 2) {
            pcmChunks.push(new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.length / 2)));
          }
        } catch {
          // Preserve the rest of the turn when a single packet is corrupt.
        }
      }

      const total = pcmChunks.reduce((sum, chunk) => sum + chunk.length, 0);
      const mono = new Int16Array(total / VOICE_CHANNELS);
      let sample = 0;
      for (const chunk of pcmChunks) {
        for (let i = 0; i + 1 < chunk.length; i += 2) {
          mono[sample++] = ((chunk[i] ?? 0) + (chunk[i + 1] ?? 0)) >> 1;
        }
      }
      return mono;
    },
    close: () => decoder.delete(),
  };
}

export function downsampleVoicePcm(pcm48: Int16Array, sampleRate: 16_000 | 24_000): Int16Array {
  const factor = VOICE_SAMPLE_RATE / sampleRate;
  const out = new Int16Array(Math.floor(pcm48.length / factor));
  for (let i = 0; i < out.length; i += 1) {
    out[i] = pcm48[i * factor];
  }
  return out;
}

export function downsample48To16(pcm48: Int16Array): Int16Array {
  return downsampleVoicePcm(pcm48, STT_SAMPLE_RATE);
}

export function encodeWavMono(pcm: Int16Array, sampleRate: number): Buffer {
  const dataSize = pcm.byteLength;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(dataSize, 40);
  return Buffer.concat([header, Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength)]);
}

export function opusFramesToSttWav(frames: Buffer[]): Buffer {
  const pcm48 = decodeOpusFramesToMonoPcm(frames);
  const pcm16 = downsample48To16(pcm48);
  return encodeWavMono(pcm16, STT_SAMPLE_RATE);
}

export async function decodeAudioToVoicePcm(audioBuffer: Buffer, abortSignal?: AbortSignal): Promise<Int16Array> {
  const timeout = AbortSignal.timeout(VOICE_DECODE_TIMEOUT_MS);
  const bytes = await convertAudioWithFfmpeg(
    audioBuffer,
    { args: VOICE_PCM_ARGS, extension: "pcm" },
    { signal: abortSignal ? AbortSignal.any([abortSignal, timeout]) : timeout, maxBytes: MAX_DECODED_VOICE_BYTES },
  );
  if (bytes.length < 4 || bytes.length % 4 !== 0) throw new Error("Invalid PCM output for TTS audio");
  return new Int16Array(bytes.buffer, bytes.byteOffset, bytes.length / 2);
}

// Zero-pad a partial final frame because Discord playback expects complete 20 ms frames.
export function encodeVoicePcmToOpusFrames(pcmStereo: Int16Array): Buffer[] {
  if (pcmStereo.length === 0) return [];
  const encoder = new OpusScript(VOICE_SAMPLE_RATE, VOICE_CHANNELS, OpusScript.Application.VOIP);
  const frames: Buffer[] = [];
  try {
    const frameLength = VOICE_FRAME_SAMPLES * VOICE_CHANNELS;
    for (let offset = 0; offset < pcmStereo.length; offset += frameLength) {
      let chunk: Int16Array;
      if (offset + frameLength <= pcmStereo.length) {
        chunk = pcmStereo.subarray(offset, offset + frameLength);
      } else {
        chunk = new Int16Array(frameLength);
        chunk.set(pcmStereo.subarray(offset));
      }
      // opusscript derives the encoded frame size from buffer.length in bytes and declares Buffer,
      // so an Int16Array view of samples instead of bytes makes libopus emit a wrong-sized frame.
      const pcmBytes = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
      const encoded = encoder.encode(pcmBytes, VOICE_FRAME_SAMPLES);
      if (encoded && encoded.length > 0) frames.push(Buffer.from(encoded));
    }
  } finally {
    encoder.delete();
  }
  return frames;
}

async function openVoiceDecoder(format: SpeechAudioFormat, signal: AbortSignal) {
  const input =
    format.codec === "mp3"
      ? ["-f", "mp3"]
      : ["-f", format.codec === "pcm16" ? "s16le" : "f32le", "-ar", String(format.sampleRate), "-ac", "1"];
  const args = [
    "-hide_banner",
    "-loglevel",
    "error",
    "-xerror",
    "-probesize",
    "4096",
    "-analyzeduration",
    "1",
    ...input,
    "-i",
    "pipe:0",
    ...VOICE_PCM_ARGS,
    "-flush_packets",
    "1",
    "pipe:1",
  ];
  const start = async (binary: string) => {
    signal.throwIfAborted();
    const child = spawn(binary, args, { signal, stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
    const closed = new Promise<number | null>((resolve) => child.once("close", resolve));
    await new Promise<void>((resolve, reject) => {
      child.on("error", reject);
      child.once("spawn", resolve);
    });
    return { child, closed };
  };
  if (ffmpegPath) {
    try {
      return await start(ffmpegPath);
    } catch (error) {
      if (signal.aborted || (error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  return start("ffmpeg");
}

async function* voiceAudioInput(
  response: Response,
  format: SpeechAudioFormat,
  maxBytes: number,
  signal: AbortSignal,
  onFirstAudio?: () => void,
) {
  let bytes = 0;
  for await (const chunk of streamBoundedResponse(response, maxBytes, signal)) {
    if (bytes === 0 && chunk.byteLength > 0) onFirstAudio?.();
    bytes += chunk.byteLength;
    yield chunk;
  }
  if (format.codec !== "mp3" && bytes % (format.codec === "pcm16" ? 2 : 4) !== 0) {
    throw new Error("Stream ended with a partial PCM sample");
  }
}

export function createVoiceAudioConsumer(
  emit: (frame: Buffer, signal: AbortSignal, audible: boolean) => Promise<void>,
  onFirstAudio?: () => void,
): SpeechAudioConsumer {
  return async (response, format, maxBytes, signal) => {
    const stop = new AbortController();
    const decodeSignal = AbortSignal.any([signal, stop.signal]);
    let decoder: Awaited<ReturnType<typeof openVoiceDecoder>>;
    try {
      decoder = await openVoiceDecoder(format, decodeSignal);
    } catch (error) {
      await response.body?.cancel().catch(() => undefined);
      throw error;
    }
    const { child, closed } = decoder;
    const input = Readable.from(voiceAudioInput(response, format, maxBytes, decodeSignal, onFirstAudio), {
      objectMode: false,
    });
    const write = pipeline(input, child.stdin, { signal: decodeSignal });
    const encoder = new OpusScript(VOICE_SAMPLE_RATE, VOICE_CHANNELS, OpusScript.Application.VOIP);
    const emitPcm = (pcm: Buffer) =>
      emit(Buffer.from(encoder.encode(pcm, VOICE_FRAME_SAMPLES)), decodeSignal, isAudiblePcmFrame(pcm));
    const read = (async () => {
      let pending = Buffer.alloc(0);
      let total = 0;
      for await (const bytes of child.stdout as AsyncIterable<Buffer>) {
        decodeSignal.throwIfAborted();
        total += bytes.length;
        if (total > MAX_DECODED_VOICE_BYTES) throw new Error("Decoded speech exceeds the playback limit");
        const pcm = pending.length ? Buffer.concat([pending, bytes]) : bytes;
        let offset = 0;
        for (; offset + VOICE_FRAME_BYTES <= pcm.length; offset += VOICE_FRAME_BYTES) {
          await emitPcm(pcm.subarray(offset, offset + VOICE_FRAME_BYTES));
        }
        pending = Buffer.from(pcm.subarray(offset));
      }
      return { pending, total };
    })();
    try {
      const [, { pending, total }, code] = await Promise.all([write, read, closed]);
      decodeSignal.throwIfAborted();
      if (code !== 0 || total === 0 || total % (VOICE_CHANNELS * 2) !== 0) {
        throw new Error("Could not decode streamed speech");
      }
      if (pending.length) {
        const tail = Buffer.alloc(VOICE_FRAME_BYTES);
        pending.copy(tail);
        await emitPcm(tail);
      }
    } finally {
      stop.abort();
      await Promise.allSettled([write, read, closed]);
      encoder.delete();
    }
  };
}
