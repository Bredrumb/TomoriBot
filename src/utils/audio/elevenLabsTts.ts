import {
  ELEVENLABS_API_BASE_URL,
  elevenLabsErrorCode,
  elevenLabsScriptMarkup,
  getElevenLabsTtsConfig,
  readElevenLabsErrorDetail,
  sanitizeElevenLabsTaggedScript,
} from "@/utils/audio/elevenLabsShared";

export type ElevenLabsTtsErrorKind =
  | "missing_api_key"
  | "invalid_request"
  | "timeout"
  | "request_failed"
  | "invalid_response"
  | "voice_not_found"
  | "elevenlabs_voice_plan_required"
  | "elevenlabs_verification_required";

export interface ElevenLabsTtsRequest {
  apiKey: string;
  voiceId: string;
  script: string;
  modelId: string;
  voiceSettings?: Record<string, unknown>;
  abortSignal?: AbortSignal;
}

export interface ElevenLabsTtsResult {
  success: boolean;
  audioBuffer?: Buffer;
  contentType?: string;
  extension?: string;
  cleanedCaptionText?: string;
  modelUsed?: string;
  voiceId?: string;
  errorKind?: ElevenLabsTtsErrorKind;
  statusCode?: number;
  details?: string;
  // Raw status and scrubbed body belong only in operator logs and the gated error modal so provider text stays out of
  // public replies.
  providerDetail?: string;
}

function inferAudioOutputMetadata(outputFormat: string): {
  contentType: string;
  extension: string;
} {
  const normalized = outputFormat.trim().toLowerCase();
  if (normalized.startsWith("pcm")) {
    return {
      contentType: "audio/wav",
      extension: "wav",
    };
  }

  if (normalized.startsWith("ogg") || normalized.startsWith("opus")) {
    return {
      contentType: "audio/ogg",
      extension: "ogg",
    };
  }

  return {
    contentType: "audio/mpeg",
    extension: "mp3",
  };
}

export async function synthesizeSpeechWithElevenLabs(request: ElevenLabsTtsRequest): Promise<ElevenLabsTtsResult> {
  if (!request.apiKey.trim()) {
    return {
      success: false,
      errorKind: "missing_api_key",
      details: "Missing ElevenLabs API key.",
    };
  }

  if (!request.voiceId.trim()) {
    return {
      success: false,
      errorKind: "invalid_request",
      details: "Missing ElevenLabs voice ID.",
    };
  }

  const config = getElevenLabsTtsConfig();
  const { rawScript, captionText } = sanitizeElevenLabsTaggedScript(
    request.script,
    config.maxChars,
    config.stripUnsupportedTags,
    elevenLabsScriptMarkup(request.modelId),
  );
  if (!rawScript || !captionText) {
    return {
      success: false,
      errorKind: "invalid_request",
      details: "Voice script was empty after normalization.",
    };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), config.timeoutMs);
  const outputMetadata = inferAudioOutputMetadata(config.outputFormat);

  try {
    const response = await fetch(
      `${ELEVENLABS_API_BASE_URL}/v1/text-to-speech/${encodeURIComponent(request.voiceId)}?output_format=${encodeURIComponent(config.outputFormat)}`,
      {
        method: "POST",
        redirect: "error",
        headers: {
          Accept: outputMetadata.contentType,
          "Content-Type": "application/json",
          "xi-api-key": request.apiKey,
        },
        body: JSON.stringify({
          text: rawScript,
          model_id: request.modelId,
          ...(request.voiceSettings ? { voice_settings: request.voiceSettings } : {}),
        }),
        signal: request.abortSignal ? AbortSignal.any([controller.signal, request.abortSignal]) : controller.signal,
      },
    );

    if (!response.ok) {
      const providerDetail = await readElevenLabsErrorDetail(response, request.apiKey);
      const code = elevenLabsErrorCode(providerDetail);
      // Details reach the command reply and the voice tool's result to the model, so ElevenLabs'
      // own message travels only in providerDetail.
      return {
        success: false,
        errorKind:
          code === "voice_not_found"
            ? "voice_not_found"
            : code === "paid_plan_required"
              ? "elevenlabs_voice_plan_required"
              : code === "voice_not_verified" || code === "voice_requires_verification"
                ? "elevenlabs_verification_required"
                : "request_failed",
        statusCode: response.status,
        details: `HTTP ${response.status}`,
        providerDetail,
      };
    }

    const audioBuffer = Buffer.from(await response.arrayBuffer());
    if (audioBuffer.length === 0) {
      return {
        success: false,
        errorKind: "invalid_response",
        statusCode: response.status,
        details: "ElevenLabs returned an empty audio payload.",
      };
    }

    return {
      success: true,
      audioBuffer,
      contentType: response.headers.get("content-type") ?? outputMetadata.contentType,
      extension: outputMetadata.extension,
      cleanedCaptionText: captionText,
      modelUsed: request.modelId,
      voiceId: request.voiceId,
    };
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError" && !request.abortSignal?.aborted) {
      return {
        success: false,
        errorKind: "timeout",
        details: `ElevenLabs TTS request timed out after ${config.timeoutMs}ms.`,
      };
    }

    return {
      success: false,
      errorKind: "request_failed",
      details: error instanceof Error ? error.message : String(error),
    };
  } finally {
    clearTimeout(timeoutId);
  }
}
