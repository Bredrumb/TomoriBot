import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import ffmpegPath from "ffmpeg-static";
import { log } from "@/utils/misc/logger";

class FfmpegSpawnError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause));
    this.name = "FfmpegSpawnError";
  }
}

const FFMPEG_SIZE_CHECK_INTERVAL_MS = 100;
// Hosted transcription abandons its audio after 60 seconds, so a longer conversion has no use.
const FFMPEG_TIMEOUT_MS = 60_000;

// Playlists and manifests are excluded because they make ffmpeg open any URL or file they name, past the SSRF gate.
export const AUDIO_INPUT_ARGS = ["-format_whitelist", "aac,aiff,amr,asf,caf,flac,matroska,mov,mp3,ogg,wav"] as const;

async function spawnFfmpeg(
  binary: string,
  tmpIn: string,
  tmpOut: string,
  outputArgs: readonly string[],
  signal: AbortSignal,
  maxBytes?: number,
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    // ffmpeg treats SIGTERM as a request, so a decoder stuck on a malformed file would outlive the deadline.
    const proc = spawn(binary, ["-y", ...AUDIO_INPUT_ARGS, "-i", tmpIn, ...outputArgs, tmpOut], {
      signal,
      killSignal: "SIGKILL",
      stdio: "ignore",
    });
    let oversized = false;
    let spawnError: Error | undefined;
    const sizeWatch = maxBytes
      ? setInterval(() => {
          void fs
            .stat(tmpOut)
            .then((stat) => {
              if (stat.size > maxBytes) {
                oversized = true;
                proc.kill();
              }
            })
            .catch(() => undefined);
        }, FFMPEG_SIZE_CHECK_INTERVAL_MS)
      : undefined;
    proc.on("error", (err) => {
      spawnError = err;
    });
    proc.on("close", (code: number | null) => {
      clearInterval(sizeWatch);
      if (spawnError) reject(new FfmpegSpawnError(spawnError));
      else if (code === 0 && !oversized) resolve();
      else reject(new Error("Audio conversion failed"));
    });
  });
}

export async function convertAudioWithFfmpeg(
  inputBuffer: Buffer,
  output: { args: readonly string[]; extension: string },
  options: { signal?: AbortSignal; maxBytes?: number } = {},
): Promise<Buffer> {
  const { maxBytes } = options;
  const timeout = AbortSignal.timeout(FFMPEG_TIMEOUT_MS);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  signal.throwIfAborted();
  const tmpDir = await fs.mkdtemp(path.resolve(os.tmpdir(), "tomori-audio-"));
  const tmpIn = path.join(tmpDir, "input");
  const tmpOut = path.join(tmpDir, `output.${output.extension}`);

  try {
    await fs.writeFile(tmpIn, inputBuffer, { signal });
    const primaryBinary = ffmpegPath ?? "ffmpeg";
    try {
      await spawnFfmpeg(primaryBinary, tmpIn, tmpOut, output.args, signal, maxBytes);
    } catch (err) {
      if (err instanceof FfmpegSpawnError && primaryBinary !== "ffmpeg" && !signal.aborted) {
        log.warn("[AudioConvert] ffmpeg-static failed to spawn, retrying with system ffmpeg", err);
        await spawnFfmpeg("ffmpeg", tmpIn, tmpOut, output.args, signal, maxBytes);
      } else {
        throw err;
      }
    }

    signal.throwIfAborted();
    if (maxBytes && (await fs.stat(tmpOut)).size > maxBytes) throw new Error("Converted audio exceeds size limit");
    return await fs.readFile(tmpOut, { signal });
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch((err: unknown) => {
      log.warn("[AudioConvert] Failed to delete temporary audio directory", err);
    });
  }
}

// Mono 16 kHz MP3: every hosted transcription model accepts it, and speech needs no more than 16 kHz.
export function convertAudioToTranscriptionMp3(
  inputBuffer: Buffer,
  options: { signal?: AbortSignal; maxBytes?: number } = {},
): Promise<Buffer> {
  return convertAudioWithFfmpeg(
    inputBuffer,
    { args: ["-vn", "-ar", "16000", "-ac", "1", "-c:a", "libmp3lame", "-b:a", "64k", "-f", "mp3"], extension: "mp3" },
    options,
  );
}
