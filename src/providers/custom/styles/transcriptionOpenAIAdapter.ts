import { getOpenAITranscriptionModel } from "@/utils/provider/customProviderUtils";
import type { CustomEndpointRow } from "@/types/db/schema";
import { fetchUserRemoteUrl } from "@/utils/security/userRemoteFetch";
import { readBoundedResponse } from "@/utils/security/boundedResponse";
import { redactProviderDetail } from "@/utils/provider/providerErrorMetrics";
import { getEndpointRemotePolicy } from "@/utils/security/remoteUrlSecurity";

const OPENAI_STT_TIMEOUT_MS =
  Number.parseInt(process.env.OPENAI_STT_TIMEOUT_MS ?? "", 10) > 0
    ? Number.parseInt(process.env.OPENAI_STT_TIMEOUT_MS ?? "", 10)
    : 60_000;

type OpenAITranscriptionErrorKind = "request_failed" | "timeout" | "invalid_response";

export interface OpenAITranscriptionResult {
  success: boolean;
  transcriptText?: string | null;
  detectedLanguage?: string;
  errorKind?: OpenAITranscriptionErrorKind;
  details?: string;
  statusCode?: number;
}

export interface OpenAITranscriptionRequest {
  endpoint: CustomEndpointRow;
  // Empty string acts as the sentinel for unauthenticated endpoints because apiKey is required.
  apiKey: string;
  audioBuffer: Buffer;
  filename: string;
  mimeType?: string | null;
  abortSignal?: AbortSignal;
}

export async function transcribeViaOpenAIAdapter(
  request: OpenAITranscriptionRequest,
): Promise<OpenAITranscriptionResult> {
  const { endpoint, apiKey, audioBuffer, filename, mimeType } = request;

  const modelName = getOpenAITranscriptionModel(endpoint);
  const languageHint = (endpoint.extra_config.language as string | undefined) ?? null;
  const baseUrl = endpoint.endpoint_url.replace(/\/+$/, "");
  // Legacy endpoints or custom paths can omit /v1 while new ones include it, so only prepend /v1 when absent.
  const targetUrl = /\/v1$/i.test(baseUrl) ? `${baseUrl}/audio/transcriptions` : `${baseUrl}/v1/audio/transcriptions`;

  const form = new FormData();
  form.append(
    "file",
    new Blob([new Uint8Array(audioBuffer)], { type: mimeType ?? "application/octet-stream" }),
    filename,
  );
  form.append("model", modelName);
  form.append("response_format", "json");
  if (languageHint) {
    form.append("language", languageHint);
  }

  const headers: Record<string, string> = {};
  if (endpoint.requires_auth && apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const timeout = AbortSignal.timeout(OPENAI_STT_TIMEOUT_MS);
  const signal = request.abortSignal ? AbortSignal.any([timeout, request.abortSignal]) : timeout;
  let response: Response;
  let data: unknown;
  try {
    response = await fetchUserRemoteUrl(
      targetUrl,
      { method: "POST", headers, body: form, signal },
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

  const { text, language } = (data as { text?: unknown; language?: unknown } | null) ?? {};
  if (typeof text !== "string") {
    return { success: false, errorKind: "invalid_response", statusCode: response.status };
  }

  return {
    success: true,
    transcriptText: text.trim(),
    detectedLanguage: typeof language === "string" ? language : undefined,
  };
}
