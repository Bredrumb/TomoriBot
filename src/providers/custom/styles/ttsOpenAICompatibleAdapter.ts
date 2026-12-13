import { readLocalSpeechAudio, type SpeechAudioConsumer } from "@/utils/speech/speechAudioResponse";
import type { CustomEndpointRow } from "@/types/db/schema";
import { stripElevenLabsExpressionTags } from "@/utils/audio/elevenLabsShared";
import { fetchUserRemoteUrl } from "@/utils/security/userRemoteFetch";
import { getEndpointRemotePolicy } from "@/utils/security/remoteUrlSecurity";
import { stripTtsUnsupportedEmojiAttempts } from "@/utils/text/emojiHelper";
import { log } from "@/utils/misc/logger";
import { readProviderErrorBody } from "@/utils/provider/providerErrorMetrics";
import type { TtsCloneResult } from "@/providers/custom/styles/ttsCloningAdapter";
import { resolveTtsSynthesizeTimeoutMs } from "@/providers/custom/styles/ttsSynthesizeTimeout";

// Stored endpoints may already include /v1, so probing must avoid duplicating the version prefix.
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

export interface TtsOpenAICompatibleSynthesisRequest {
  endpoint: CustomEndpointRow;
  endpointApiKey: string;
  voiceName: string;
  script: string;
  abortSignal?: AbortSignal;
  consumeAudio?: SpeechAudioConsumer;
}

export async function synthesizeSpeechViaOpenAICompatibleTts(
  request: TtsOpenAICompatibleSynthesisRequest,
): Promise<TtsCloneResult> {
  const { endpoint, endpointApiKey, voiceName, script, abortSignal, consumeAudio } = request;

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

  const modelName = endpoint.model_name?.trim();
  const payload: Record<string, unknown> = {
    input: cleanedScript,
    voice: voiceName,
    response_format: modelName === "zonos3" && consumeAudio ? "pcm" : "wav",
  };
  // Servers default to their loaded model and reject unknown names, so only send an explicitly selected model.
  if (modelName) payload.model = modelName;

  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (endpointApiKey) headers.Authorization = `Bearer ${endpointApiKey}`;

  const timeoutSignal = AbortSignal.timeout(resolveTtsSynthesizeTimeoutMs());
  const signal = abortSignal ? AbortSignal.any([abortSignal, timeoutSignal]) : timeoutSignal;

  const requestStartedAt = Date.now();
  let response: Response;
  try {
    response = await fetchUserRemoteUrl(
      resolveSpeechUrl(endpoint.endpoint_url),
      {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
        signal,
      },
      getEndpointRemotePolicy(),
    );
  } catch (error) {
    const aborted = abortSignal?.aborted === true;
    const timedOut = timeoutSignal.aborted;
    log.warn(
      `OpenAI-compatible TTS request failed (aborted=${aborted} timedOut=${timedOut} elapsedMs=${Date.now() - requestStartedAt})`,
      error,
      undefined,
      { redactValues: [endpointApiKey] },
    );
    return {
      success: false,
      errorKind: aborted ? "timeout" : "request_failed",
      details: error instanceof Error ? error.message : "Unknown error",
      cleanedCaptionText: cleanedScript,
    };
  }

  log.info(
    `[TtsOpenAICompatible] /v1/audio/speech responded status=${response.status} contentType="${response.headers.get("content-type") ?? "unknown"}" elapsedMs=${Date.now() - requestStartedAt}`,
  );

  const rawContentType = response.headers.get("content-type") ?? "audio/wav";
  const contentType = rawContentType.split(";")[0].trim();

  if (!response.ok) {
    const errorText = await readProviderErrorBody(response, endpointApiKey, signal);
    return {
      success: false,
      errorKind: response.status === 404 ? "invalid_request" : "request_failed",
      details: `HTTP ${response.status}: ${errorText.slice(0, 300)}`,
      cleanedCaptionText: cleanedScript,
    };
  }

  if (!contentType.startsWith("audio/")) {
    const errorText = await readProviderErrorBody(response, endpointApiKey, signal);
    return {
      success: false,
      errorKind: "request_failed",
      details: `Expected audio response, got ${contentType}: ${errorText.slice(0, 200)}`,
      cleanedCaptionText: cleanedScript,
    };
  }

  let audioBuffer: Buffer | undefined;
  try {
    audioBuffer = await readLocalSpeechAudio(response, contentType, signal, consumeAudio);
  } catch (error) {
    log.warn("Could not read synthesized audio", error);
    return { success: false, errorKind: "invalid_response" };
  }
  if (audioBuffer?.byteLength === 0) {
    return {
      success: false,
      errorKind: "request_failed",
      details: "Received empty audio response",
      cleanedCaptionText: cleanedScript,
    };
  }

  return {
    success: true,
    audioBuffer,
    contentType,
    extension: resolveExtensionFromContentType(contentType),
    cleanedCaptionText: cleanedScript,
  };
}
