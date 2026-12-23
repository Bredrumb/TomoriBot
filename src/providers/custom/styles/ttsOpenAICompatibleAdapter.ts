import { createHash } from "node:crypto";
import { resolveZonosReference, ZONOS_PREPARATION_MS } from "@/providers/custom/styles/zonosReference";
import { z } from "zod";
import {
  resolveZonosSampleSpeaker,
  VoiceSampleUnavailableError,
  type ZonosSampleSpeaker,
} from "@/utils/db/repositories/SpeechRepository";
import { withStoredCredentialRequestsInTransaction } from "@/utils/security/apiKeyRetention";
import { HostedSpeechError, HOSTED_SPEECH_LIMITS } from "@/utils/speech/hostedSpeech";
import { isZonosEndpoint, zonosMoodControls } from "@/utils/speech/voiceSourceCapabilities";
import { loadStoredVoiceSampleBuffer } from "@/utils/storage/voiceSampleStorage";
import { readBoundedResponse } from "@/utils/security/boundedResponse";
import { readLocalSpeechAudio, type SpeechAudioConsumer } from "@/utils/speech/speechAudioResponse";
import type { CustomEndpointRow } from "@/types/db/schema";
import { stripElevenLabsExpressionTags } from "@/utils/audio/elevenLabsShared";
import { fetchUserRemoteUrl } from "@/utils/security/userRemoteFetch";
import { getEndpointRemotePolicy } from "@/utils/security/remoteUrlSecurity";
import { stripTtsUnsupportedEmojiAttempts } from "@/utils/text/emojiHelper";
import { log } from "@/utils/misc/logger";
import {
  readProviderErrorBody,
  redactProviderDetail,
  reportProviderFailure,
} from "@/utils/provider/providerErrorMetrics";
import type { TtsCloneResult } from "@/providers/custom/styles/ttsCloningAdapter";
import { resolveTtsSynthesizeTimeoutMs } from "@/providers/custom/styles/ttsSynthesizeTimeout";

function resolveSpeechUrl(endpointUrl: string): string {
  const base = endpointUrl.replace(/\/+$/, "");
  return /\/v1$/i.test(base) ? `${base}/audio/speech` : `${base}/v1/audio/speech`;
}

function resolveExtensionFromContentType(contentType: string): string {
  const bare = contentType.split(";")[0].trim().toLowerCase();
  if (bare === "audio/wav" || bare === "audio/wave" || bare === "audio/x-wav") return "wav";
  if (bare === "audio/ogg" || bare === "audio/opus") return "ogg";
  if (bare === "audio/mpeg") return "mp3";
  if (bare === "audio/flac") return "flac";
  if (bare === "audio/pcm" || bare === "audio/L16") return "wav";
  return "mp3";
}

interface SpeechRequest {
  endpoint: CustomEndpointRow;
  endpointApiKey: string;
  script: string;
  abortSignal?: AbortSignal;
  consumeAudio?: SpeechAudioConsumer;
  voiceInstructions?: string;
  onReferencePreparation?: (active: boolean) => Promise<void>;
}

export type TtsOpenAICompatibleSynthesisRequest = SpeechRequest & { speakerMode?: "embedding" | "reference" | null } & (
    | { voiceName: string; sessionId?: string }
    | { refAudio: Buffer }
    | { referenceCodes: number[][] }
  );

const zonosSpeaker = z.object({
  id: z.string().min(1).max(128),
  speaker_modes: z.array(z.enum(["reference", "embedding"])).nonempty(),
});

async function registerZonosSpeaker(
  endpoint: CustomEndpointRow,
  apiKey: string,
  signal: AbortSignal,
  audio: Buffer,
  sessionId: string,
) {
  const headers = new Headers();
  if (apiKey) headers.set("Authorization", `Bearer ${apiKey}`);
  headers.set("X-TTS-Session-ID", sessionId);
  headers.set("Content-Type", "application/json");
  const base = endpoint.endpoint_url.replace(/\/+$/, "").replace(/\/v1$/i, "");
  const response = await fetchUserRemoteUrl(
    `${base}/v2/speakers`,
    {
      method: "POST",
      headers,
      signal,
      redirect: "error",
      body: JSON.stringify({
        speaker_audio_base64: audio.toString("base64"),
        speaker_audio_name: "reference.wav",
      }),
    },
    getEndpointRemotePolicy(),
  );
  if (!response.ok) {
    const body = await readProviderErrorBody(response, apiKey, signal);
    throw new HostedSpeechError(
      "provider_error",
      response.status,
      body.replaceAll(sessionId, "[redacted]").replace(/[A-Za-z0-9+/=]{80,}/g, "[redacted]"),
    );
  }
  const body = await readBoundedResponse(response, 64 * 1024, signal);
  const speaker = zonosSpeaker.parse(JSON.parse(body.toString()));
  return { speaker_id: speaker.id, speaker_mode: speaker.speaker_modes.length === 1 ? speaker.speaker_modes[0] : null };
}

export async function synthesizeZonosSample(
  request: SpeechRequest,
  sampleId: number,
  serverId: number,
): Promise<TtsCloneResult> {
  const { endpoint, endpointApiKey } = request;
  const useHelper = endpoint.behavior?.zonos_reference_helper === true;
  let signal = request.abortSignal;
  let timeoutSignal: AbortSignal | undefined;
  if (!signal || !useHelper || !request.onReferencePreparation) {
    timeoutSignal = AbortSignal.timeout(useHelper ? ZONOS_PREPARATION_MS : resolveTtsSynthesizeTimeoutMs());
    signal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
  }
  const endpointKey = createHash("sha256")
    .update(JSON.stringify([endpoint.endpoint_url, endpointApiKey]))
    .digest("hex");
  const resolveSpeaker = (expired?: string) =>
    resolveZonosSampleSpeaker(
      serverId,
      sampleId,
      endpoint.connection_id,
      endpointKey,
      expired,
      async (path, sessionId, tx) => {
        const audio = await loadStoredVoiceSampleBuffer(path, signal);
        if (!audio?.length) throw new VoiceSampleUnavailableError("Zonos reference audio is unavailable");
        return withStoredCredentialRequestsInTransaction(endpointApiKey, tx, () =>
          registerZonosSpeaker(endpoint, endpointApiKey, signal, audio, sessionId),
        );
      },
    );
  const speak = (speaker: ZonosSampleSpeaker) =>
    synthesizeSpeechViaOpenAICompatibleTts(
      {
        ...request,
        voiceName: speaker.speaker_id,
        sessionId: speaker.session_id,
        speakerMode: speaker.speaker_mode,
      },
      timeoutSignal,
    );
  try {
    if (useHelper) {
      const codes = await resolveZonosReference(
        endpoint,
        endpointApiKey,
        serverId,
        sampleId,
        signal,
        request.onReferencePreparation,
      );
      if (!codes) return { success: false, errorKind: "voice_sample_unavailable" };
      return await synthesizeSpeechViaOpenAICompatibleTts({
        ...request,
        referenceCodes: codes,
        speakerMode: "reference",
      });
    }
    const saved = await resolveSpeaker();
    if (!saved) return { success: false, errorKind: "voice_sample_unavailable" };
    const result = await speak(saved);
    if (!result.unknownVoice || signal.aborted) return result;
    const replacement = await resolveSpeaker(saved.speaker_id);
    return replacement ? await speak(replacement) : { success: false, errorKind: "voice_sample_unavailable" };
  } catch (error) {
    if (error instanceof VoiceSampleUnavailableError && !signal.aborted)
      return { success: false, errorKind: "voice_sample_unavailable" };
    const status = error instanceof HostedSpeechError ? error.providerStatus : undefined;
    const errorKind = request.abortSignal?.aborted
      ? "cancelled"
      : signal.aborted || (error instanceof Error && error.name === "TimeoutError")
        ? "timeout"
        : "request_failed";
    await reportProviderFailure({
      summary: "Could not resolve Zonos reference speaker",
      errorType: "ProviderError",
      error,
      expected: errorKind !== "request_failed" || (status !== undefined && status < 500),
      serverId,
      userId: endpoint.user_id,
      detail: error instanceof HostedSpeechError ? error.providerDetail : undefined,
      redactValues: [endpointApiKey],
      dimensions: {
        provider: "zonos",
        operation: useHelper ? "prepare_reference" : "register",
        status: status ?? "unknown",
      },
    });
    return {
      success: false,
      errorKind,
      providerStatus: status,
      providerDetail: error instanceof HostedSpeechError ? error.providerDetail : undefined,
    };
  }
}

export async function synthesizeSpeechViaOpenAICompatibleTts(
  request: TtsOpenAICompatibleSynthesisRequest,
  timeoutSignal?: AbortSignal,
): Promise<TtsCloneResult & { unknownVoice?: boolean }> {
  const { endpoint, endpointApiKey, script, abortSignal, consumeAudio } = request;

  const cleanedScript = stripTtsUnsupportedEmojiAttempts(stripElevenLabsExpressionTags(script), {
    preserveUnicodeEmojis: false,
  }).trim();
  if (!cleanedScript) {
    return {
      success: false,
      errorKind: "invalid_request",
      details: "Script is empty after removing markup.",
      cleanedCaptionText: "",
    };
  }

  const modelName = endpoint.behavior?.zonos_model ?? endpoint.model_name?.trim();
  const payload: Record<string, unknown> = {
    input: cleanedScript,
    controls: zonosMoodControls(endpoint, request.voiceInstructions),
    ...("voiceName" in request
      ? { voice: request.voiceName }
      : "referenceCodes" in request
        ? { speaker_reference_codes: request.referenceCodes }
        : { speaker_audio_base64: request.refAudio.toString("base64") }),
    ...(request.speakerMode && { speaker_mode: request.speakerMode }),
    response_format: isZonosEndpoint(endpoint) && consumeAudio ? "pcm" : "wav",
  };
  // Servers default to their loaded model and reject unknown names, so only send an explicitly selected model.
  if (modelName) payload.model = modelName;

  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if ("sessionId" in request && request.sessionId) headers["X-TTS-Session-ID"] = request.sessionId;
  if (endpointApiKey) headers.Authorization = `Bearer ${endpointApiKey}`;

  timeoutSignal ??= AbortSignal.timeout(resolveTtsSynthesizeTimeoutMs());
  const signal = abortSignal ? AbortSignal.any([abortSignal, timeoutSignal]) : timeoutSignal;

  const sessionId = "sessionId" in request ? (request.sessionId ?? "") : "";
  const requestStartedAt = Date.now();
  let response: Response;
  try {
    response = await fetchUserRemoteUrl(
      resolveSpeechUrl(endpoint.endpoint_url),
      {
        method: "POST",
        ...(("sessionId" in request || "refAudio" in request || "referenceCodes" in request) && {
          redirect: "error" as const,
        }),
        headers,
        body: JSON.stringify(payload),
        signal,
      },
      getEndpointRemotePolicy(),
    );
  } catch (error) {
    const errorKind = abortSignal?.aborted ? "cancelled" : timeoutSignal.aborted ? "timeout" : "request_failed";
    await reportProviderFailure({
      summary: "OpenAI-compatible speech request failed",
      errorType: "CustomSpeechError",
      error,
      expected: errorKind !== "request_failed",
      serverId: endpoint.server_id,
      userId: endpoint.user_id,
      redactValues: [endpointApiKey, sessionId],
      dimensions: { provider: "custom", operation: "speech", errorKind },
    });
    return { success: false, errorKind, cleanedCaptionText: cleanedScript };
  }

  log.info(
    `[TtsOpenAICompatible] /v1/audio/speech responded status=${response.status} contentType="${response.headers.get("content-type") ?? "unknown"}" elapsedMs=${Date.now() - requestStartedAt}`,
  );

  const rawContentType = response.headers.get("content-type") ?? "audio/wav";
  const contentType = rawContentType.split(";")[0].trim();

  if (!response.ok || !contentType.startsWith("audio/")) {
    const errorText = await readProviderErrorBody(response, endpointApiKey, signal);
    const detail = redactProviderDetail(errorText, sessionId).replace(/[A-Za-z0-9+/=]{80,}/g, "[redacted]");
    if (
      response.status === 400 &&
      "refAudio" in request &&
      !request.speakerMode &&
      errorText.includes("reference-mode cloning of audio requires")
    ) {
      return synthesizeSpeechViaOpenAICompatibleTts({ ...request, speakerMode: "embedding" }, timeoutSignal);
    }
    const unknownVoice =
      response.status === 400 && "sessionId" in request && errorText.includes(`unknown voice '${request.voiceName}'`);
    if (!unknownVoice)
      await reportProviderFailure({
        summary: "OpenAI-compatible speech request failed",
        errorType: "ProviderError",
        error: undefined,
        expected: !response.ok && response.status < 500,
        serverId: endpoint.server_id,
        userId: endpoint.user_id,
        detail,
        redactValues: [endpointApiKey, sessionId],
        dimensions: { provider: "custom", operation: "speech", status: response.status },
      });
    return {
      success: false,
      unknownVoice,
      errorKind: response.ok ? "malformed_response" : response.status === 404 ? "invalid_request" : "request_failed",
      providerStatus: response.status,
      providerDetail: `HTTP ${response.status}: ${detail}`,
      details: `HTTP ${response.status}`,
      cleanedCaptionText: cleanedScript,
    };
  }

  let audioBuffer: Buffer | undefined;
  try {
    audioBuffer = consumeAudio
      ? await readLocalSpeechAudio(response, contentType, signal, consumeAudio)
      : await readBoundedResponse(response, HOSTED_SPEECH_LIMITS.outputBytes, signal);
    if (audioBuffer?.byteLength === 0) throw new Error("Received empty audio response");
  } catch (error) {
    await reportProviderFailure({
      summary: "Could not read synthesized audio",
      errorType: "CustomSpeechError",
      error,
      expected: signal.aborted,
      serverId: endpoint.server_id,
      userId: endpoint.user_id,
      redactValues: [endpointApiKey, sessionId],
      dimensions: { provider: "custom", operation: "speech", status: response.status },
    });
    return { success: false, errorKind: audioBuffer?.byteLength === 0 ? "malformed_response" : "invalid_response" };
  }

  return {
    success: true,
    audioBuffer,
    contentType,
    extension: resolveExtensionFromContentType(contentType),
    cleanedCaptionText: cleanedScript,
  };
}
