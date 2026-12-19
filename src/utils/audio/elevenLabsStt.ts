import { z } from "zod";
import {
  ELEVENLABS_API_BASE_URL,
  getElevenLabsSttConfig,
  normalizeTranscriptText,
  readElevenLabsErrorDetail,
} from "@/utils/audio/elevenLabsShared";
import { readBoundedResponse } from "@/utils/security/boundedResponse";

type ElevenLabsSttErrorKind = "missing_api_key" | "timeout" | "request_failed" | "invalid_response";
const transcriptWordsSchema = z.array(z.object({ text: z.string(), type: z.enum(["word", "spacing", "audio_event"]) }));

export interface ElevenLabsSttRequest {
  apiKey: string;
  audioBuffer: Buffer;
  filename: string;
  mimeType?: string | null;
  modelId: string;
  abortSignal?: AbortSignal;
}

export interface ElevenLabsSttResult {
  success: boolean;
  transcriptText?: string;
  modelUsed?: string;
  detectedLanguage?: string | null;
  words?: z.infer<typeof transcriptWordsSchema>;
  errorKind?: ElevenLabsSttErrorKind;
  statusCode?: number;
  details?: string;
  // Kept in operator logs so ElevenLabs STT details never leak to replies.
  providerDetail?: string;
}

export async function transcribeWithElevenLabs(request: ElevenLabsSttRequest): Promise<ElevenLabsSttResult> {
  if (!request.apiKey.trim()) {
    return {
      success: false,
      errorKind: "missing_api_key",
      details: "Missing ElevenLabs API key.",
    };
  }

  const config = getElevenLabsSttConfig();
  const timeout = AbortSignal.timeout(config.timeoutMs);
  const signal = request.abortSignal ? AbortSignal.any([timeout, request.abortSignal]) : timeout;

  try {
    const formData = new FormData();
    formData.append(
      "file",
      new Blob([new Uint8Array(request.audioBuffer)], {
        type: request.mimeType ?? "application/octet-stream",
      }),
      request.filename,
    );
    formData.append("model_id", request.modelId);
    formData.append("tag_audio_events", "true");
    formData.append("no_verbatim", "false");

    const response = await fetch(`${ELEVENLABS_API_BASE_URL}/v1/speech-to-text`, {
      method: "POST",
      headers: {
        "xi-api-key": request.apiKey,
      },
      body: formData,
      signal,
      redirect: "error",
    });

    if (!response.ok) {
      return {
        success: false,
        errorKind: "request_failed",
        statusCode: response.status,
        details: `HTTP ${response.status}`,
        providerDetail: await readElevenLabsErrorDetail(response, request.apiKey, signal),
      };
    }

    let responseJson: Record<string, unknown> | null = null;
    try {
      responseJson = JSON.parse((await readBoundedResponse(response, 1024 * 1024, signal)).toString("utf8"));
    } catch {
      signal.throwIfAborted();
    }

    const rawTranscript =
      typeof responseJson?.text === "string"
        ? responseJson.text
        : typeof responseJson?.transcript === "string"
          ? responseJson.transcript
          : null;

    if (rawTranscript === null) {
      return {
        success: false,
        errorKind: "invalid_response",
        statusCode: response.status,
        details: "ElevenLabs STT response did not include transcript text.",
      };
    }

    const transcriptText = normalizeTranscriptText(rawTranscript, config.maxTranscriptChars);
    const words = transcriptWordsSchema.safeParse(responseJson?.words).data;
    let remaining = config.maxTranscriptChars;
    const boundedWords = words?.flatMap(({ text, type }) => {
      if (remaining <= 0) return [];
      const boundedText = text.slice(0, remaining);
      remaining -= boundedText.length;
      return [{ text: boundedText, type }];
    });
    return {
      success: true,
      transcriptText,
      words: boundedWords,
      modelUsed: typeof responseJson?.model_id === "string" ? responseJson.model_id : request.modelId,
      detectedLanguage:
        typeof responseJson?.language_code === "string"
          ? responseJson.language_code
          : typeof responseJson?.language === "string"
            ? responseJson.language
            : null,
    };
  } catch (error) {
    if (signal.aborted) {
      return {
        success: false,
        errorKind: "timeout",
        details: `ElevenLabs STT request timed out after ${config.timeoutMs}ms.`,
      };
    }

    return {
      success: false,
      errorKind: "request_failed",
      details: error instanceof Error ? error.message : String(error),
    };
  }
}
