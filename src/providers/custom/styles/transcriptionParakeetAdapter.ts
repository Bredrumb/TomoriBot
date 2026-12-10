import type { CustomEndpointRow } from "@/types/db/schema";
import { getEndpointRemotePolicy } from "@/utils/security/remoteUrlSecurity";
import { fetchUserRemoteUrl } from "@/utils/security/userRemoteFetch";
import { readBoundedResponse } from "@/utils/security/boundedResponse";
import { redactProviderDetail } from "@/utils/provider/providerErrorMetrics";

// Voice turns carry short clips, so a minute bounds stalled transcription requests.
const PARAKEET_STT_TIMEOUT_MS = 60_000;

type ParakeetTranscriptionErrorKind = "request_failed" | "timeout" | "invalid_response";

export interface ParakeetTranscriptionResult {
  success: boolean;
  transcriptText?: string | null;
  errorKind?: ParakeetTranscriptionErrorKind;
  details?: string;
  statusCode?: number;
}

export interface ParakeetTranscriptionRequest {
  endpoint: CustomEndpointRow;
  apiKey: string;
  audioBuffer: Buffer;
  filename: string;
  mimeType?: string | null;
  abortSignal?: AbortSignal;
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

  const timeout = AbortSignal.timeout(PARAKEET_STT_TIMEOUT_MS);
  const signal = request.abortSignal ? AbortSignal.any([timeout, request.abortSignal]) : timeout;
  let response: Response;
  let data: unknown;
  try {
    response = await fetchUserRemoteUrl(
      targetUrl,
      { method: "POST", headers, body: new Uint8Array(audioBuffer), signal },
      getEndpointRemotePolicy(),
    );
    try {
      data = JSON.parse((await readBoundedResponse(response, 1024 * 1024, signal)).toString("utf8"));
    } catch {
      signal.throwIfAborted();
    }
  } catch (error) {
    const isTimeout = signal.aborted;
    const details = redactProviderDetail(error instanceof Error ? error.message : String(error), apiKey);
    return {
      success: false,
      errorKind: isTimeout ? "timeout" : "request_failed",
      details,
    };
  }

  if (!response.ok) {
    return {
      success: false,
      errorKind: "request_failed",
      statusCode: response.status,
      details: redactProviderDetail(data === undefined ? `HTTP ${response.status}` : JSON.stringify(data), apiKey),
    };
  }

  const text = (data as { text?: unknown } | null)?.text;
  if (typeof text !== "string") {
    return { success: false, errorKind: "invalid_response", statusCode: response.status };
  }

  return { success: true, transcriptText: text.trim() };
}
