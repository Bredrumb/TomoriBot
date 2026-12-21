import { withProviderUsageContext } from "@/utils/provider/providerUsage";
import type { Attachment, Message } from "discord.js";
import { ZodError } from "zod";
import { safeDownload } from "@/utils/security/safeDownload";
import { ResponseSizeError } from "@/utils/security/boundedResponse";
import {
  getElevenLabsSttConfig,
  normalizeTranscriptText,
  reportElevenLabsFailure,
} from "@/utils/audio/elevenLabsShared";
import { convertAudioToTranscriptionMp3 } from "@/utils/audio/ffmpegConvert";
import { transcribeWithElevenLabs, type ElevenLabsSttResult } from "@/utils/audio/elevenLabsStt";
import { transcribeViaOpenAIAdapter } from "@/providers/custom/styles/transcriptionOpenAIAdapter";
import { transcribeViaParakeetAdapter } from "@/providers/custom/styles/transcriptionParakeetAdapter";
import { createGoogleSpeechTransport } from "@/providers/google/googleSpeech";
import { transcribeOpenRouterAudio } from "@/providers/openrouter/openrouterTranscription";
import { reportProviderFailure } from "@/utils/provider/providerErrorMetrics";
import { resolveTranscriptionTargets, type TranscriptionTarget } from "@/utils/provider/speechEndpointResolver";
import {
  HostedSpeechError,
  isExpectedHostedSpeechFailure,
  type HostedSpeechErrorKind,
  type SpeechOperation,
} from "@/utils/speech/hostedSpeech";
import { recordSpeechRequest, type SpeechSurface } from "@/utils/stats/speechMetrics";

const AUDIO_EXTENSION_REGEX = /\.(aac|flac|m4a|mp3|mpga|oga|ogg|opus|wav)$/i;

// OpenRouter's upstream transcription providers stop at 60 seconds, so waiting longer cannot help.
const HOSTED_TRANSCRIPTION_TIMEOUT_MS = 60_000;
// Limit stays at 24 MiB because OpenRouter rejects inline audio past its 25 MB upload cap on most providers.
const HOSTED_TRANSCRIPTION_MAX_AUDIO_BYTES = 24 * 1024 * 1024;

type AudioAttachmentFailureReason =
  | "no_endpoint"
  | "missing_api_key"
  | "download_failed"
  | "stt_failed"
  | "empty_transcript";

export interface AudioAttachmentTranscriptionResult {
  hasAudio: boolean;
  transcriptText: string | null;
  attachmentName: string | null;
  mimeType: string | null;
  failureReason?: AudioAttachmentFailureReason;
  failureDetails?: string;
}

export function isAudioAttachment(attachment: Pick<Attachment, "contentType" | "name">): boolean {
  const mimeType = attachment.contentType?.toLowerCase() ?? "";
  if (mimeType.startsWith("audio/")) {
    return true;
  }
  if (mimeType.startsWith("video/") || mimeType.startsWith("image/")) {
    return false;
  }

  return AUDIO_EXTENSION_REGEX.test(attachment.name ?? "");
}

function getFirstAudioAttachment(message: Message): Attachment | null {
  for (const attachment of message.attachments.values()) {
    if (isAudioAttachment(attachment)) {
      return attachment;
    }
  }

  return null;
}

type TranscriptMetadata = Pick<ElevenLabsSttResult, "detectedLanguage" | "words">;
type AttemptResult =
  | ({ status: "success"; transcriptText: string } & TranscriptMetadata)
  | ({ status: "empty" } & TranscriptMetadata)
  | { status: "failed"; reason: "missing_api_key" | "stt_failed"; details?: string; providerStatus?: number };

async function transcribeWithEndpoint(
  target: Extract<TranscriptionTarget, { kind: "custom-endpoint" }>,
  source: Pick<Attachment, "name" | "contentType">,
  audio: Buffer,
  serverId: number,
  abortSignal?: AbortSignal,
): Promise<AttemptResult> {
  if (target.endpoint.requires_auth && !target.apiKey) {
    return { status: "failed", reason: "missing_api_key" };
  }
  const apiStyle = target.endpoint.api_style;
  const request = {
    apiKey: target.apiKey,
    audioBuffer: audio,
    filename: source.name ?? "audio",
    mimeType: source.contentType ?? undefined,
    endpoint: target.endpoint,
    abortSignal,
  };
  const result =
    apiStyle === "parakeet-transcription"
      ? await transcribeViaParakeetAdapter(request)
      : await transcribeViaOpenAIAdapter(request);
  if (!result.success) {
    await reportProviderFailure({
      summary: "Custom transcription failed",
      errorType: "TranscriptionOperationFailed",
      error: result.errorKind,
      detail: result.details,
      expected: result.errorKind !== "invalid_response",
      serverId,
      dimensions: { provider: apiStyle, ...(result.statusCode ? { providerStatus: result.statusCode } : {}) },
      redactValues: [target.apiKey],
    });
    return { status: "failed", reason: "stt_failed", details: result.details, providerStatus: result.statusCode };
  }
  return result.transcriptText
    ? {
        status: "success",
        transcriptText: result.transcriptText,
        detectedLanguage:
          "detectedLanguage" in result && typeof result.detectedLanguage === "string"
            ? result.detectedLanguage
            : undefined,
      }
    : { status: "empty" };
}

async function transcribeWithElevenLabsModel(
  target: Extract<TranscriptionTarget, { kind: "hosted-model" }>,
  source: Pick<Attachment, "name" | "contentType">,
  audio: Buffer,
  context: { serverId: number; userId?: number; abortSignal?: AbortSignal },
): Promise<AttemptResult> {
  const result = await transcribeWithElevenLabs({
    apiKey: target.apiKey,
    audioBuffer: audio,
    filename: source.name ?? "audio",
    mimeType: source.contentType ?? undefined,
    modelId: target.model.codename,
    abortSignal: context.abortSignal,
  });
  if (!result.success) {
    await reportElevenLabsFailure("transcription", result, {
      serverId: context.serverId,
      userId: context.userId,
      cancelled: !!context.abortSignal?.aborted,
    });
    return { status: "failed", reason: "stt_failed", details: result.details, providerStatus: result.statusCode };
  }
  const { transcriptText, detectedLanguage, words } = result;
  return transcriptText
    ? { status: "success", transcriptText, detectedLanguage, words }
    : { status: "empty", detectedLanguage, words };
}

async function transcribeWithHostedModel(
  target: Extract<TranscriptionTarget, { kind: "hosted-model" }>,
  mp3: () => Promise<Buffer>,
  context: { serverId: number; userId?: number; abortSignal?: AbortSignal },
): Promise<AttemptResult> {
  const timeout = AbortSignal.timeout(HOSTED_TRANSCRIPTION_TIMEOUT_MS);
  const signal = context.abortSignal ? AbortSignal.any([timeout, context.abortSignal]) : timeout;
  const operations: SpeechOperation[] = [];
  const startedAt = Date.now();
  try {
    if (target.model.provider === "elevenlabs") throw new HostedSpeechError("invalid_request");
    const audio = await mp3();
    signal.throwIfAborted();
    const text =
      target.model.provider === "openrouter"
        ? await transcribeOpenRouterAudio({
            model: target.model.codename,
            apiKey: target.apiKey,
            audio,
            signal,
            operations,
          })
        : await createGoogleSpeechTransport(target.model.provider, target.apiKey).transcribe(
            audio,
            target.model.codename,
            signal,
            operations,
          );
    const transcriptText = normalizeTranscriptText(text, getElevenLabsSttConfig().maxTranscriptChars);
    return transcriptText ? { status: "success", transcriptText } : { status: "empty" };
  } catch (error) {
    const errorKind: HostedSpeechErrorKind = signal.aborted
      ? context.abortSignal?.aborted
        ? "cancelled"
        : "timeout"
      : error instanceof HostedSpeechError
        ? error.kind
        : error instanceof ZodError || error instanceof ResponseSizeError
          ? "malformed_response"
          : operations.length === 0
            ? "invalid_request"
            : "provider_error";
    const providerStatus = error instanceof HostedSpeechError ? error.providerStatus : undefined;
    await reportProviderFailure({
      summary: "Hosted transcription failed",
      errorType: "TranscriptionOperationFailed",
      error,
      expected: isExpectedHostedSpeechFailure(errorKind, providerStatus),
      detail: error instanceof HostedSpeechError ? error.providerDetail : undefined,
      serverId: context.serverId,
      userId: context.userId,
      dimensions: {
        operation: "transcription",
        provider: target.model.provider,
        model: target.model.codename,
        owner: target.owner.kind,
        errorKind,
        origin: providerStatus === undefined ? "local" : "provider",
        ...(providerStatus !== undefined ? { providerStatus } : {}),
      },
      metadata: {
        operations: operations.map(({ operation, status, success }) => ({ operation, status, success })),
        elapsedMs: Date.now() - startedAt,
      },
    });
    return {
      status: "failed",
      reason: "stt_failed",
      details: `Hosted transcription failed: ${errorKind}.`,
      providerStatus,
    };
  }
}

async function transcribeThroughTargets(
  targets: TranscriptionTarget[],
  source: Pick<Attachment, "name" | "contentType">,
  audio: Buffer,
  context: {
    serverId: number;
    userId?: number;
    surface: SpeechSurface;
    mayAttempt?: () => boolean | Promise<boolean>;
    onAttempt?: (target: TranscriptionTarget) => void;
    onAttemptTiming?: (target: TranscriptionTarget, elapsedMs: number) => void;
    abortSignal?: AbortSignal;
  },
): Promise<AttemptResult> {
  let converted: Promise<Buffer> | undefined;
  const mp3 = () => {
    converted ??= convertAudioToTranscriptionMp3(audio, {
      maxBytes: HOSTED_TRANSCRIPTION_MAX_AUDIO_BYTES,
      signal: context.abortSignal,
    });
    return converted;
  };

  let failure: Extract<AttemptResult, { status: "failed" }> = { status: "failed", reason: "stt_failed" };
  for (const target of targets) {
    if (context.abortSignal?.aborted || (context.mayAttempt && !(await context.mayAttempt()))) break;
    if (context.abortSignal?.aborted) break;
    context.onAttempt?.(target);
    const startedAt = performance.now();
    const attempt = await withProviderUsageContext(target.usageContext, async () =>
      target.kind === "custom-endpoint"
        ? await transcribeWithEndpoint(target, source, audio, context.serverId, context.abortSignal)
        : target.model.provider === "elevenlabs"
          ? await transcribeWithElevenLabsModel(target, source, audio, context)
          : await transcribeWithHostedModel(target, mp3, context),
    );
    context.onAttemptTiming?.(target, performance.now() - startedAt);
    if (attempt.status !== "failed") {
      recordSpeechRequest("speech_transcribed", context.surface, target, context);
      return attempt;
    }
    failure = attempt;
  }
  return failure;
}

// Only a failed transcription falls back from the sender's target to the server's target, so empty transcripts are
// final.
export async function transcribeMessageAudioAttachment(
  message: Message,
  serverId: number,
  senderUserId: number | null,
): Promise<AudioAttachmentTranscriptionResult> {
  const attachment = getFirstAudioAttachment(message);
  if (!attachment) {
    return {
      hasAudio: false,
      transcriptText: null,
      attachmentName: null,
      mimeType: null,
    };
  }
  const base = {
    hasAudio: true,
    attachmentName: attachment.name ?? null,
    mimeType: attachment.contentType ?? null,
  };

  const targets = await resolveTranscriptionTargets(serverId, senderUserId);
  if (targets.length === 0) {
    return { ...base, transcriptText: null, failureReason: "no_endpoint" };
  }

  const config = getElevenLabsSttConfig();
  const downloadResult = await safeDownload(attachment.url, {
    maxSizeMB: config.maxSizeMb,
    timeoutMs: config.timeoutMs,
    knownSize: attachment.size,
  });
  if (!downloadResult.success || !downloadResult.buffer) {
    return {
      ...base,
      transcriptText: null,
      failureReason: "download_failed",
      failureDetails: downloadResult.details,
    };
  }
  const attempt = await transcribeThroughTargets(targets, attachment, downloadResult.buffer, {
    serverId,
    userId: senderUserId ?? undefined,
    surface: "text",
  });
  if (attempt.status === "success") return { ...base, transcriptText: attempt.transcriptText };
  if (attempt.status === "empty") return { ...base, transcriptText: null, failureReason: "empty_transcript" };
  return { ...base, transcriptText: null, failureReason: attempt.reason, failureDetails: attempt.details };
}

export interface AudioBufferTranscriptionResult extends TranscriptMetadata {
  transcriptText: string | null;
  failureReason?: AudioAttachmentFailureReason;
  failureDetails?: string;
  providerStatus?: number;
}

export async function transcribeAudioBuffer(params: {
  serverId: number;
  audioBuffer: Buffer;
  filename: string;
  mimeType?: string;
  userId?: number;
  targets: TranscriptionTarget[];
  mayAttempt?: () => boolean | Promise<boolean>;
  onAttempt?: (target: TranscriptionTarget) => void;
  onAttemptTiming?: (target: TranscriptionTarget, elapsedMs: number) => void;
  abortSignal?: AbortSignal;
}): Promise<AudioBufferTranscriptionResult> {
  if (params.targets.length === 0) return { transcriptText: null, failureReason: "no_endpoint" };

  const attempt = await transcribeThroughTargets(
    params.targets,
    { name: params.filename, contentType: params.mimeType ?? null },
    params.audioBuffer,
    { ...params, surface: "voice_call" },
  );
  if (attempt.status === "success") {
    const { transcriptText, detectedLanguage, words } = attempt;
    return { transcriptText, detectedLanguage, words };
  }
  if (attempt.status === "empty") {
    const { detectedLanguage, words } = attempt;
    return { transcriptText: null, failureReason: "empty_transcript", detectedLanguage, words };
  }
  return {
    transcriptText: null,
    failureReason: attempt.reason,
    failureDetails: attempt.details,
    providerStatus: attempt.providerStatus,
  };
}
