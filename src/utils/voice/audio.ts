import ffmpegPath from "ffmpeg-static";
import OpusScript from "opusscript";

// Discord voice requires 48 kHz stereo audio.
export const VOICE_SAMPLE_RATE = 48_000;
export const VOICE_CHANNELS = 2;
// Discord voice frames contain 20 ms of audio per channel.
export const VOICE_FRAME_SAMPLES = VOICE_SAMPLE_RATE / 50;

// Whisper-style endpoints expect 16 kHz mono audio.
export const STT_SAMPLE_RATE = 16_000;

export function decodeOpusFramesToMonoPcm(frames: Buffer[]): Int16Array {
  if (frames.length === 0) return new Int16Array(0);
  const decoder = new OpusScript(VOICE_SAMPLE_RATE, VOICE_CHANNELS, OpusScript.Application.VOIP);
  const pcmChunks: Int16Array[] = [];
  try {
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
  } finally {
    decoder.delete();
  }

  const total = pcmChunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const mono = new Int16Array(total / VOICE_CHANNELS);
  let sample = 0;
  for (const chunk of pcmChunks) {
    for (let i = 0; i + 1 < chunk.length; i += 2) {
      mono[sample] = ((chunk[i] ?? 0) + (chunk[i + 1] ?? 0)) >> 1;
      sample += 1;
    }
  }
  return mono;
}

export function downsample48To16(pcm48: Int16Array): Int16Array {
  const factor = VOICE_SAMPLE_RATE / STT_SAMPLE_RATE;
  const out = new Int16Array(Math.floor(pcm48.length / factor));
  for (let i = 0; i < out.length; i += 1) {
    out[i] = pcm48[i * factor];
  }
  return out;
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

export async function decodeAudioToVoicePcm(audioBuffer: Buffer): Promise<Int16Array> {
  if (!ffmpegPath) {
    throw new Error("ffmpeg-static binary is not available in this deployment");
  }

  // TTS backends return different containers, so let ffmpeg probe the stream instead of supplying a format hint.
  const args = ["-hide_banner", "-loglevel", "error"];
  args.push("-i", "pipe:0", "-f", "s16le", "-ac", String(VOICE_CHANNELS), "-ar", String(VOICE_SAMPLE_RATE), "pipe:1");

  const proc = Bun.spawn([ffmpegPath, ...args], {
    stdin: new Blob([new Uint8Array(audioBuffer)]),
    stdout: "pipe",
    stderr: "pipe",
  });

  const exitPromise = proc.exited.then(async () => {
    const out = new Uint8Array(await new Response(proc.stdout).arrayBuffer());
    const err = new TextDecoder().decode(new Uint8Array(await new Response(proc.stderr).arrayBuffer()));
    return { out, err };
  });
  const timeoutPromise = new Promise<null>((resolve) => setTimeout(() => resolve(null), 30_000));

  const result = await Promise.race([exitPromise, timeoutPromise]);
  if (!result) {
    proc.kill();
    throw new Error("ffmpeg timed out while decoding TTS audio for playback");
  }
  if (result.out.length < 4) {
    throw new Error(`ffmpeg produced no PCM output for TTS audio: ${result.err.slice(0, 200)}`);
  }
  return new Int16Array(result.out.buffer, result.out.byteOffset, Math.floor(result.out.length / 2));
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
