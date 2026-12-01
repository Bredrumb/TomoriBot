import { log } from "@/utils/misc/logger";
import type { CustomEndpointRow } from "@/types/db/schema";
import { getEndpointRemotePolicy } from "@/utils/security/remoteUrlSecurity";
import { fetchUserRemoteUrl } from "@/utils/security/userRemoteFetch";

// Voice turns carry short clips, so a minute bounds stalled transcription requests.
const PARAKEET_STT_TIMEOUT_MS = 60_000;

type ParakeetTranscriptionErrorKind = "request_failed" | "timeout" | "empty_transcript" | "invalid_response";

export interface ParakeetTranscriptionResult {
  success: boolean;
  transcriptText?: string | null;
  errorKind?: ParakeetTranscriptionErrorKind;
  details?: string;
}

export interface ParakeetTranscriptionRequest {
  endpoint: CustomEndpointRow;
  apiKey: string;
  audioBuffer: Buffer;
  filename: string;
  mimeType?: string | null;
}

// Parakeet detects WAV by header, so it accepts the same mono WAV as the OpenAI transcription adapter.
export async function transcribeViaParakeetAdapter(
  request: ParakeetTranscriptionRequest,
): Promise<ParakeetTranscriptionResult> {
  const { endpoint, apiKey, audioBuffer } = request;

  const baseUrl = endpoint.endpoint_url.replace(/\/+$/, "");
  const targetUrl = `${baseUrl}/transcribe`;

  const headers: Record<string, string> = { "Content-Type": "application/octet-stream" };
  if (endpoint.requires_auth && apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  let response: Response;
  try {
    const abortController = new AbortController();
    const timer = setTimeout(() => abortController.abort(), PARAKEET_STT_TIMEOUT_MS);
    try {
      response = await fetchUserRemoteUrl(
        targetUrl,
        {
          method: "POST",
          headers,
          body: new Uint8Array(audioBuffer),
          signal: abortController.signal,
        },
        getEndpointRemotePolicy(),
      );
    } finally {
      clearTimeout(timer);
    }
  } catch (error) {
    const isTimeout = error instanceof Error && error.name === "AbortError";
    log.warn(`[ParakeetSTT] Request to ${targetUrl} ${isTimeout ? "timed out" : "failed"}`, error);
    return {
      success: false,
      errorKind: isTimeout ? "timeout" : "request_failed",
      details: error instanceof Error ? error.message : String(error),
    };
  }

  if (!response.ok) {
    let errorDetails = `HTTP ${response.status}`;
    try {
      const errorBody = (await response.json()) as { detail?: unknown; error?: unknown };
      const detail = typeof errorBody.detail === "string" ? errorBody.detail : null;
      if (detail) errorDetails += `: ${detail}`;
    } catch {}
    log.warn(`[ParakeetSTT] Transcription endpoint returned error: ${errorDetails}`);
    return { success: false, errorKind: "request_failed", details: errorDetails };
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    return {
      success: false,
      errorKind: "invalid_response",
      details: "Could not parse JSON from transcription response.",
    };
  }

  const text = (data as { text?: string })?.text?.trim() ?? null;
  if (!text) {
    return { success: false, errorKind: "empty_transcript" };
  }

  return { success: true, transcriptText: text };
}
