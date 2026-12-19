import { stripIrodoriMarkup } from "@/utils/speech/irodoriMarkup";
import { PCM_STREAM_MIME, readLocalSpeechAudio, type SpeechAudioConsumer } from "@/utils/speech/speechAudioResponse";
import type { CustomEndpointRow } from "@/types/db/schema";
import { stripElevenLabsExpressionTags } from "@/utils/audio/elevenLabsShared";
import { fetchUserRemoteUrl } from "@/utils/security/userRemoteFetch";
import { stripTtsUnsupportedEmojiAttempts } from "@/utils/text/emojiHelper";
import { log } from "@/utils/misc/logger";
import { readProviderErrorBody } from "@/utils/provider/providerErrorMetrics";
import type { TtsCloneErrorKind, TtsCloneResult } from "@/providers/custom/styles/ttsCloningAdapter";
import { resolveTtsSynthesizeTimeoutMs } from "@/providers/custom/styles/ttsSynthesizeTimeout";
import { getEndpointRemotePolicy } from "@/utils/security/remoteUrlSecurity";
import { synthesizeSpeechViaBreeze } from "@/providers/custom/styles/breezeSpeechAdapter";

function isEnabledEnv(value: string | undefined): boolean {
  return value === "true" || value === "1";
}

const TTS_SYNTHESIZE_TIMEOUT_MS = resolveTtsSynthesizeTimeoutMs();
const TTS_VOICE_DESIGN_LOG_PAYLOADS = isEnabledEnv(process.env.TTS_VOICE_DESIGN_LOG_PAYLOADS);
const TTS_VOICE_DESIGN_LOG_PREVIEW_CHARS = 240;

const ANY_BRACKET_TAG_REGEX = /\[([^\]\r\n]{1,40})\]/g;

export interface TtsVoiceDesignRequest {
  endpoint: CustomEndpointRow;
  script: string;
  designPrompt: string;
  voiceInstructions?: string;
  // Empty string indicates auth is omitted locally (no header).
  apiKey: string;
  abortSignal?: AbortSignal;
  consumeAudio?: SpeechAudioConsumer;
}

function resolveExtensionFromContentType(contentType: string): string {
  const bare = contentType.split(";")[0].trim().toLowerCase();
  if (bare === "audio/wav" || bare === "audio/wave" || bare === "audio/x-wav") return "wav";
  if (bare === "audio/ogg" || bare === "audio/opus") return "ogg";
  return "mp3";
}

function normalizeTtsWhitespace(text: string): string {
  return text
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[^\S\n]+/g, " ")
    .trim();
}

function previewForLog(text: string): string {
  const escaped = text.replace(/\r/g, "\\r").replace(/\n/g, "\\n");
  if (TTS_VOICE_DESIGN_LOG_PAYLOADS || escaped.length <= TTS_VOICE_DESIGN_LOG_PREVIEW_CHARS) return escaped;
  return `${escaped.slice(0, TTS_VOICE_DESIGN_LOG_PREVIEW_CHARS)}...`;
}

function prepareVoiceDesignText(
  script: string,
  scriptMarkup: string,
): { processedScript: string; captionText: string } {
  const preserveUnicodeEmojis = scriptMarkup === "emoji";
  const withoutBracketTags =
    scriptMarkup === "bracket-tags" || scriptMarkup === "irodori-v5"
      ? script
      : normalizeTtsWhitespace(script.replace(ANY_BRACKET_TAG_REGEX, ""));

  const processedScript = stripTtsUnsupportedEmojiAttempts(withoutBracketTags, { preserveUnicodeEmojis });
  const captionText = stripTtsUnsupportedEmojiAttempts(
    scriptMarkup === "irodori-v5"
      ? stripIrodoriMarkup(withoutBracketTags)
      : stripElevenLabsExpressionTags(withoutBracketTags),
    {
      preserveUnicodeEmojis,
    },
  );

  return { processedScript, captionText };
}

// Voice-design synthesis stays separate from ttsCloningAdapter so persona prompts go as instruct without polluting
// /config reference samples.
export async function synthesizeSpeechViaTtsVoiceDesign(request: TtsVoiceDesignRequest): Promise<TtsCloneResult> {
  const { endpoint, script, designPrompt, voiceInstructions, apiKey, abortSignal, consumeAudio } = request;
  if (endpoint.api_style === "breeze-tts-2") return synthesizeSpeechViaBreeze(request);
  const scriptMarkup = (endpoint.extra_config.script_markup as string | undefined) ?? "plain";
  const { processedScript, captionText } = prepareVoiceDesignText(script, scriptMarkup);
  const cleanedDesignPrompt = designPrompt.trim();
  const cleanedVoiceInstructions = voiceInstructions?.trim() ?? "";

  if (!processedScript) {
    return {
      success: false,
      errorKind: "invalid_request",
      details: "Voice script was empty after removing unsupported markup.",
    };
  }

  if (!cleanedDesignPrompt) {
    return {
      success: false,
      errorKind: "invalid_request",
      details: "Voice design prompt is empty.",
    };
  }

  const instruct =
    cleanedVoiceInstructions && scriptMarkup !== "irodori-v5"
      ? `${cleanedDesignPrompt}\n\nFor this message only: ${cleanedVoiceInstructions}`
      : cleanedDesignPrompt;
  const body: Record<string, unknown> = {
    text: processedScript,
    // Omit ref_audio and ref_text because FastAPI wrappers can reject null strings and rely on their absence for auto
    // mode.
    instruct,
    ...(scriptMarkup === "irodori-v5" && cleanedVoiceInstructions ? { style_caption: cleanedVoiceInstructions } : {}),
  };

  const endpointUrl = endpoint.endpoint_url.replace(/\/+$/, "");
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (consumeAudio) headers.Accept = PCM_STREAM_MIME;
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  let response: Response;
  const requestStartedAt = Date.now();
  log.info(
    `[TtsVoiceDesign] Sending /synthesize | endpoint="${endpoint.model_name || endpoint.label}" label="${endpoint.label}" url="${endpointUrl}" mode=${endpoint.extra_config.voice_mode ?? "clone"} scriptChars=${processedScript.length} instructChars=${instruct.length} oneOffInstructionChars=${cleanedVoiceInstructions.length} timeoutMs=${TTS_SYNTHESIZE_TIMEOUT_MS} payloadLog=${TTS_VOICE_DESIGN_LOG_PAYLOADS ? "full" : "preview"}`,
  );
  log.info(
    `[TtsVoiceDesign] Script ${TTS_VOICE_DESIGN_LOG_PAYLOADS ? "full" : "preview"}: ${previewForLog(processedScript)}`,
  );
  log.info(
    `[TtsVoiceDesign] Instruct ${TTS_VOICE_DESIGN_LOG_PAYLOADS ? "full" : "preview"}: ${previewForLog(instruct)}`,
  );

  const timeout = AbortSignal.timeout(TTS_SYNTHESIZE_TIMEOUT_MS);
  const signal = abortSignal ? AbortSignal.any([abortSignal, timeout]) : timeout;
  try {
    response = await fetchUserRemoteUrl(
      `${endpointUrl}/synthesize`,
      {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal,
      },
      getEndpointRemotePolicy(),
    );
  } catch (error) {
    const isTimeout = timeout.aborted && !abortSignal?.aborted;
    const elapsedMs = Date.now() - requestStartedAt;
    log.warn(
      `[TtsVoiceDesign] Request to ${endpointUrl}/synthesize ${isTimeout ? "timed out" : "failed"} after ${elapsedMs}ms`,
      error,
      undefined,
      { redactValues: [apiKey] },
    );
    return {
      success: false,
      errorKind: (isTimeout ? "timeout" : "request_failed") satisfies TtsCloneErrorKind,
      details: error instanceof Error ? error.message : String(error),
    };
  }

  if (!response.ok) {
    const detail = await readProviderErrorBody(response, apiKey, signal);
    log.warn(`[TtsVoiceDesign] ${endpointUrl}/synthesize returned HTTP ${response.status}: ${detail.slice(0, 2000)}`);
    return {
      success: false,
      errorKind: "request_failed",
      providerStatus: response.status,
      details: `HTTP ${response.status}`,
    };
  }
  log.info(
    `[TtsVoiceDesign] /synthesize responded status=${response.status} contentType="${response.headers.get("content-type") ?? "unknown"}" elapsedMs=${Date.now() - requestStartedAt}`,
  );

  const rawContentType = response.headers.get("content-type") ?? "audio/wav";
  const contentType = rawContentType.split(";")[0].trim().toLowerCase();

  if (!contentType.startsWith("audio/") && !(consumeAudio && contentType === PCM_STREAM_MIME)) {
    await response.body?.cancel();
    log.warn(`[TtsVoiceDesign] Unexpected content-type from /synthesize: ${rawContentType}`);
    return {
      success: false,
      errorKind: "invalid_response",
      details: "The TTS server did not return audio.",
    };
  }

  let audioBuffer: Buffer | undefined;
  try {
    audioBuffer = await readLocalSpeechAudio(response, contentType, signal, consumeAudio);
  } catch (error) {
    log.warn("Could not read synthesized audio", error);
    return { success: false, errorKind: "invalid_response" };
  }
  if (audioBuffer?.length === 0) {
    return { success: false, errorKind: "invalid_response", details: "Empty audio response from TTS server." };
  }

  return {
    success: true,
    audioBuffer,
    contentType,
    extension: resolveExtensionFromContentType(contentType),
    cleanedCaptionText: captionText,
  };
}
