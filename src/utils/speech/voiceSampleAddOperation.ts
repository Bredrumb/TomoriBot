import { convertAudioWithFfmpeg } from "@/utils/audio/ffmpegConvert";
import { parseBuffer } from "music-metadata";
import { deleteVoiceSample, insertVoiceSample, updateVoiceSamplePath } from "@/utils/db/repositories/SpeechRepository";
import { log } from "@/utils/misc/logger";
import { safeDownload, type SafeDownloadResult } from "@/utils/security/safeDownload";
import { deleteStoredVoiceSample, storeVoiceSample } from "@/utils/storage/voiceSampleStorage";

export const SPEECH_SAMPLE_MAX_MB = Math.max(1, Number.parseInt(process.env.SPEECH_SAMPLE_MAX_MB ?? "10", 10) || 10);

// Looser than any single clone engine limit because engines differ on conditioning length and enforce their own caps
// at send time.
export const SPEECH_SAMPLE_MAX_DURATION_SECS = (() => {
  const parsed = Number.parseInt(process.env.SPEECH_SAMPLE_MAX_DURATION_SECS ?? "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 130;
})();

const VOICE_SAMPLE_RATE_HZ = 22050;
const VOICE_SAMPLE_BYTES_PER_SECOND = VOICE_SAMPLE_RATE_HZ * 2;
const WAV_HEADER_BYTES = 44;

const ACCEPTED_MIME_TYPES = new Set([
  "audio/wav",
  "audio/wave",
  "audio/x-wav",
  "audio/mpeg",
  "audio/mp3",
  "audio/ogg",
  "audio/opus",
  "audio/flac",
  "audio/x-flac",
  "audio/m4a",
  "audio/mp4",
  "audio/aac",
]);
const ACCEPTED_EXTENSION_REGEX = /\.(wav|mp3|ogg|opus|flac|m4a|aac)$/i;

export interface VoiceSampleUpload {
  url: string;
  filename: string | null | undefined;
  contentType: string | null | undefined;
  size: number;
}

export type VoiceSampleUploadValidation = "ok" | "invalid-format" | "too-large";

function isAcceptedAudioFile(mimeType: string | null | undefined, filename: string | null | undefined): boolean {
  const mime = mimeType?.toLowerCase().split(";")[0].trim() ?? "";
  if (ACCEPTED_MIME_TYPES.has(mime)) return true;
  return ACCEPTED_EXTENSION_REGEX.test(filename ?? "");
}

export function validateVoiceSampleUpload(upload: VoiceSampleUpload): VoiceSampleUploadValidation {
  if (!isAcceptedAudioFile(upload.contentType, upload.filename)) return "invalid-format";
  if (upload.size > SPEECH_SAMPLE_MAX_MB * 1024 * 1024) return "too-large";
  return "ok";
}

export function normalizeVoiceSampleToWav(
  inputBuffer: Buffer,
  signal?: AbortSignal,
  maxBytes?: number,
): Promise<Buffer> {
  return convertAudioWithFfmpeg(
    inputBuffer,
    { args: ["-ar", String(VOICE_SAMPLE_RATE_HZ), "-ac", "1", "-c:a", "pcm_s16le", "-f", "wav"], extension: "wav" },
    { signal, maxBytes },
  );
}

export interface VoiceSampleAddDependencies {
  safeDownload: (url: string, options: Parameters<typeof safeDownload>[1]) => Promise<SafeDownloadResult>;
  parseDuration: (buffer: Buffer, mimeType: string | null | undefined) => Promise<number>;
  normalizeToWav: (buffer: Buffer) => Promise<Buffer>;
  insertVoiceSample: typeof insertVoiceSample;
  storeVoiceSample: typeof storeVoiceSample;
  updateVoiceSamplePath: typeof updateVoiceSamplePath;
  deleteVoiceSample: typeof deleteVoiceSample;
}

const defaultDependencies: VoiceSampleAddDependencies = {
  safeDownload,
  parseDuration: async (buffer, mimeType) => {
    const metadata = await parseBuffer(buffer, { mimeType: mimeType ?? undefined });
    return metadata.format.duration ?? 0;
  },
  normalizeToWav: (buffer) =>
    normalizeVoiceSampleToWav(
      buffer,
      undefined,
      Math.ceil(SPEECH_SAMPLE_MAX_DURATION_SECS * VOICE_SAMPLE_BYTES_PER_SECOND) + 64 * 1024,
    ),
  insertVoiceSample,
  storeVoiceSample,
  updateVoiceSamplePath,
  deleteVoiceSample,
};

export type VoiceSampleAddResult =
  | { status: "invalid-format" }
  | { status: "too-large" }
  | { status: "download-failed" }
  | { status: "too-long"; limitSecs: number }
  | { status: "normalization-failed" }
  | { status: "write-failed" }
  | {
      status: "success";
      sampleId: number;
      durationSecs: number;
      durationMs: number;
      refText: string | null;
    };

export interface VoiceSampleAddInput {
  serverId: number;
  upload: VoiceSampleUpload;
  sampleName: string;
  refText: string | null;
}

export async function addVoiceSample(
  input: VoiceSampleAddInput,
  deps: VoiceSampleAddDependencies = defaultDependencies,
): Promise<VoiceSampleAddResult> {
  const validation = validateVoiceSampleUpload(input.upload);
  if (validation !== "ok") return { status: validation };

  const downloadResult = await deps.safeDownload(input.upload.url, {
    maxSizeMB: SPEECH_SAMPLE_MAX_MB,
    timeoutMs: 30_000,
    knownSize: input.upload.size,
  });
  if (!downloadResult.success || !downloadResult.buffer) {
    // Log the download failure reason here because the user receipt only shows a generic failure.
    log.error("Voice sample attachment download failed", undefined, {
      errorType: "VoiceSampleDownloadFailed",
      metadata: {
        serverId: input.serverId,
        contentType: input.upload.contentType,
        sizeBytes: input.upload.size,
        reason: downloadResult.error ?? "no-buffer",
      },
    });
    return { status: "download-failed" };
  }

  return addVoiceSampleAudio(
    {
      serverId: input.serverId,
      sampleName: input.sampleName,
      refText: input.refText,
      clips: [{ buffer: downloadResult.buffer, contentType: input.upload.contentType }],
    },
    undefined,
    deps,
  );
}

function mergeVoiceSampleClips(wavs: Buffer[]): Buffer {
  const audio = wavs.map((wav) => {
    for (let offset = 12; offset + 8 <= wav.length; ) {
      const size = wav.readUInt32LE(offset + 4);
      const end = offset + 8 + size;
      if (end > wav.length) break;
      if (wav.toString("ascii", offset, offset + 4) === "data" && size > 0 && size % 2 === 0) {
        return wav.subarray(offset + 8, end);
      }
      offset = end + (size % 2);
    }
    throw new Error("Normalized WAV is missing audio");
  });
  const bytes = audio.reduce((sum, clip) => sum + clip.length, 0);
  const header = Buffer.alloc(WAV_HEADER_BYTES);
  header.write("RIFF", 0);
  header.writeUInt32LE(bytes + 36, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(VOICE_SAMPLE_RATE_HZ, 24);
  header.writeUInt32LE(VOICE_SAMPLE_BYTES_PER_SECOND, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(bytes, 40);
  return Buffer.concat([header, ...audio]);
}

export async function addVoiceSampleAudio(
  input: Omit<VoiceSampleAddInput, "upload"> & {
    clips: { buffer: Buffer; contentType: string | null | undefined }[];
  },
  publish?: (sampleId: number, filePath: string) => Promise<number>,
  deps: VoiceSampleAddDependencies = defaultDependencies,
): Promise<VoiceSampleAddResult> {
  if (!input.clips.length) return { status: "invalid-format" };
  if (input.clips.reduce((bytes, clip) => bytes + clip.buffer.length, 0) > SPEECH_SAMPLE_MAX_MB * 1024 * 1024) {
    return { status: "too-large" };
  }
  const wavs: Buffer[] = [];
  let durationSecs = 0;
  for (const clip of input.clips) {
    try {
      durationSecs += await deps.parseDuration(clip.buffer, clip.contentType);
    } catch {
      log.warn("[VoiceAdd] music-metadata failed to parse duration");
    }
    if (durationSecs > SPEECH_SAMPLE_MAX_DURATION_SECS) {
      return { status: "too-long", limitSecs: SPEECH_SAMPLE_MAX_DURATION_SECS };
    }
    try {
      const wav = await deps.normalizeToWav(clip.buffer);
      if (wav.subarray(0, 4).toString("ascii") !== "RIFF") return { status: "normalization-failed" };
      wavs.push(wav);
    } catch (error) {
      log.warn("[VoiceAdd] WAV normalization failed", error);
      return { status: "normalization-failed" };
    }
  }
  let wavBuffer: Buffer;
  try {
    wavBuffer = wavs.length === 1 ? wavs[0] : mergeVoiceSampleClips(wavs);
    if (wavs.length > 1) durationSecs = (wavBuffer.length - WAV_HEADER_BYTES) / VOICE_SAMPLE_BYTES_PER_SECOND;
  } catch {
    return { status: "normalization-failed" };
  }
  if (durationSecs > SPEECH_SAMPLE_MAX_DURATION_SECS) {
    return { status: "too-long", limitSecs: SPEECH_SAMPLE_MAX_DURATION_SECS };
  }

  const durationMs = Math.round(durationSecs * 1000);
  const sampleId = await deps.insertVoiceSample(input.serverId, input.sampleName, input.refText, durationMs);
  if (!sampleId) {
    log.error("Voice sample row could not be inserted", undefined, {
      errorType: "DatabaseInsertError",
      metadata: { serverId: input.serverId, durationMs },
    });
    return { status: "write-failed" };
  }

  const storedReference = await deps.storeVoiceSample({
    serverId: input.serverId,
    sampleId,
    buffer: wavBuffer,
  });
  if (!storedReference) {
    // Storage failed, not cleanup, so this is the line that explains the missing sample.
    log.error("Voice sample audio could not be stored", undefined, {
      errorType: "VoiceSampleStorageFailed",
      metadata: { serverId: input.serverId, sampleId },
    });
    await deps
      .deleteVoiceSample(sampleId)
      .catch((err: unknown) => log.warn("[VoiceAdd] Failed to delete voice sample record after storage failure", err));
    return { status: "write-failed" };
  }

  let publishedId: number | null = null;
  try {
    if (publish) {
      publishedId = await publish(sampleId, storedReference);
    } else {
      await deps.updateVoiceSamplePath(sampleId, storedReference);
      publishedId = sampleId;
    }
  } catch (error) {
    log.error("Voice sample publication failed", error, { metadata: { sampleId } });
  }
  if (publishedId !== sampleId) {
    const cleanup = await Promise.allSettled([
      deps.deleteVoiceSample(sampleId),
      deleteStoredVoiceSample(storedReference),
    ]);
    for (const result of cleanup) {
      if (result.status === "rejected") {
        log.warn("Voice sample publication cleanup failed", result.reason, { metadata: { sampleId } });
      }
    }
  }
  return publishedId === null
    ? { status: "write-failed" }
    : { status: "success", sampleId: publishedId, durationSecs, durationMs, refText: input.refText };
}
