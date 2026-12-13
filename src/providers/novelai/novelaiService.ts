import { z } from "zod";
import { getNovelAIProfile } from "@/providers/novelai/modelProfiles";
import { createParameterRecovery } from "@/providers/utils/paramDegradation";
import { mergeStopStrings } from "@/providers/utils/stopStrings";
import { log, redactLogString } from "@/utils/misc/logger";
import {
  readProviderErrorBody,
  redactProviderDetail,
  reportProviderFailure,
} from "@/utils/provider/providerErrorMetrics";

const NOVELAI_API_BASE_URL = "https://text.novelai.net";
const REQUEST_TIMEOUT = Number.parseInt(process.env.NOVELAI_REQUEST_TIMEOUT_MS || "60000", 10);

// Per-read inactivity timeout prevents hangs when NovelAI stops sending chunks mid-stream without closing.
const STREAM_READ_TIMEOUT_MS = Number.parseInt(process.env.NOVELAI_STREAM_READ_TIMEOUT_MS || "30000", 10);

// Unfinished stream readers must be cancelled rather than released with releaseLock because releaseLock leaves the
// body, buffers, and connection open.
async function cancelUnfinishedReader(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  completed: boolean,
): Promise<void> {
  if (completed) return;
  await reader.cancel().catch(() => undefined);
}

async function* readNovelAISseLines(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let completed = false;
  try {
    while (true) {
      let readTimer: ReturnType<typeof setTimeout> | undefined;
      let result: Awaited<ReturnType<typeof reader.read>>;
      try {
        result = await Promise.race([
          reader.read(),
          new Promise<never>((_, reject) => {
            readTimer = setTimeout(
              () => reject(new Error(`NovelAI stream read timed out after ${STREAM_READ_TIMEOUT_MS}ms of inactivity`)),
              STREAM_READ_TIMEOUT_MS,
            );
          }),
        ]);
      } finally {
        if (readTimer) clearTimeout(readTimer);
      }
      if (result.done) {
        completed = true;
        buffer += decoder.decode();
        if (buffer.trim()) yield buffer.replace(/\r$/, "");
        return;
      }
      buffer += decoder.decode(result.value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) yield line.replace(/\r$/, "");
    }
  } finally {
    await cancelUnfinishedReader(reader, completed);
    reader.releaseLock();
  }
}

export interface NovelAIParameters {
  bad_words_ids?: number[][];
  bracket_ban?: boolean;
  cfg_scale?: number;
  cfg_uc?: string;
  force_emotion?: boolean;
  generate_until_sentence?: boolean;
  logit_bias_exp?: Array<{
    sequence: number[];
    bias: number;
    ensure_sequence_finish: boolean;
    generate_once: boolean;
  }>;
  max_length?: number;
  min_length?: number;
  min_p?: number;
  mirostat_lr?: number | null;
  mirostat_tau?: number | null;
  order?: number[];
  phrase_rep_pen?: "off" | "very_light" | "light" | "medium" | "aggressive" | "very_aggressive";
  prefix?: string;
  repetition_penalty?: number;
  repetition_penalty_frequency?: number;
  repetition_penalty_presence?: number;
  repetition_penalty_range?: number;
  repetition_penalty_slope?: number;
  repetition_penalty_whitelist?: number[];
  stop_sequences?: number[][];
  tail_free_sampling?: number;
  temperature?: number;
  top_a?: number;
  top_g?: number;
  top_k?: number;
  top_p?: number;
  typical_p?: number | null;
  use_string?: boolean;
}

export interface NovelAIGenerationRequest {
  input: string;
  model: string;
  parameters: NovelAIParameters;
  prefix?: string;
  openAIStopStrings?: string[];
}

export interface NovelAIStreamChunk {
  token?: string;
  final?: boolean;
  error?: string;
  finishReason?: string;
  termination?: "stop" | "length" | "eof" | "inactivity";
}

interface OpenAICompletionRequest {
  model: string;
  prompt: string | string[];
  max_tokens?: number;
  temperature?: number;
  top_p?: number;
  top_k?: number;
  frequency_penalty?: number;
  presence_penalty?: number;
  repetition_penalty?: number;
  min_p?: number;
  stop?: string | string[];
  stream?: boolean;
  seed?: number;
}

const openAIStreamChunkSchema = z.object({
  choices: z
    .array(z.object({ text: z.string().optional(), finish_reason: z.string().nullable().optional() }))
    .optional(),
});

export interface ApiRequestConfig {
  apiKey: string;
  timeout?: number;
  signal?: AbortSignal;
}

function convertTemperatureToNovelAI(temperature: number, _model: string): number {
  return temperature;
}

// Neutral DB defaults (topK 0, topP 1.0, minP 0.0) are treated as unset so model preset values stay intact unless the
// user configured them.
export function getParametersForModel(
  model: string,
  temperature?: number,
  topK?: number,
  topP?: number,
  minP?: number,
  presetOverrides?: Partial<NovelAIParameters>,
): NovelAIParameters {
  const params = getNovelAIProfile(model).parameters();

  if (presetOverrides && Object.keys(presetOverrides).length > 0) {
    Object.assign(params, presetOverrides);
  }

  if (temperature !== undefined) {
    params.temperature = convertTemperatureToNovelAI(temperature, model);
  }

  if (topK !== undefined && topK > 0) {
    params.top_k = topK;
  }
  if (topP !== undefined && topP < 1.0) {
    params.top_p = topP;
  }
  if (minP !== undefined && minP > 0) {
    params.min_p = minP;
  }

  return params;
}

export function usesOpenAIEndpoint(model: string): boolean {
  return getNovelAIProfile(model).endpoint === "/oa/v1/completions";
}

export function convertToOpenAIParams(
  naiParams: NovelAIParameters,
  additionalStopStrings?: string[],
): Partial<OpenAICompletionRequest> {
  const mergedStops = mergeStopStrings(undefined, additionalStopStrings);

  return {
    max_tokens: naiParams.max_length,
    temperature: naiParams.temperature,
    top_p: naiParams.top_p,
    top_k: naiParams.top_k,
    min_p: naiParams.min_p,
    frequency_penalty: naiParams.repetition_penalty_frequency,
    presence_penalty: naiParams.repetition_penalty_presence,
    repetition_penalty: naiParams.repetition_penalty,
    stop: mergedStops,
  };
}

async function* novelaiGenerateStreamOpenAI(
  requestBody: OpenAICompletionRequest,
  config: ApiRequestConfig,
): AsyncGenerator<NovelAIStreamChunk, void, unknown> {
  const { apiKey, timeout = REQUEST_TIMEOUT } = config;

  try {
    const url = `${NOVELAI_API_BASE_URL}/oa/v1/completions`;

    log.info("Starting NovelAI streaming generation (OpenAI-compatible API)");

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeout);

    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(requestBody),
      signal: config.signal ? AbortSignal.any([controller.signal, config.signal]) : controller.signal,
    });

    clearTimeout(timeoutId);

    if (!response.ok) {
      const errorText = redactLogString(
        (await response.text().catch(() => "Unknown error")).replaceAll(apiKey, "[REDACTED]"),
      );
      log.warn(`NovelAI OpenAI streaming request failed: ${response.status} ${errorText}`);

      const error: Error & { statusCode?: number } = new Error(
        `NovelAI API request failed with status ${response.status}: ${errorText}`,
        { cause: errorText },
      );
      error.statusCode = response.status;
      throw error;
    }

    if (!response.body) {
      log.warn("NovelAI OpenAI streaming response has no body");
      const error: Error & { statusCode?: number } = new Error("NovelAI response body is null");
      throw error;
    }

    for await (const line of readNovelAISseLines(response.body)) {
      if (!line.trim() || line.startsWith(":")) {
        continue;
      }

      if (line.startsWith("data: ")) {
        const data = line.slice(6);

        if (data === "[DONE]") {
          yield { final: true, termination: "stop" };
          return;
        }

        let parsed: unknown;
        try {
          parsed = JSON.parse(data);
        } catch {
          throw new Error(`Malformed NovelAI stream event: ${redactLogString(data.replaceAll(apiKey, "[REDACTED]"))}`);
        }

        if (parsed && typeof parsed === "object") {
          const record = parsed as Record<string, unknown>;
          if (record.error) {
            const errorPayload = record.error;
            const rawMessage =
              typeof errorPayload === "object" && errorPayload !== null && "message" in errorPayload
                ? String((errorPayload as { message: unknown }).message)
                : String(errorPayload);
            const message = redactLogString(rawMessage.replaceAll(apiKey, "[REDACTED]"));
            log.warn(`NovelAI OpenAI stream returned error: ${message}`);
            throw new Error(message);
          }

          const chunk = openAIStreamChunkSchema.parse(parsed);
          const finishReason = chunk.choices?.[0]?.finish_reason ?? undefined;

          if (chunk.choices?.[0]?.text) {
            yield {
              token: chunk.choices[0].text,
              final: false,
            };
          }

          if (finishReason) {
            yield { final: true, finishReason, termination: finishReason === "length" ? "length" : "stop" };
            return;
          }
        }
      }
    }
    yield { final: true, termination: "eof" };
  } catch (error) {
    if (error instanceof Error) {
      if (error.name === "AbortError") {
        log.warn(`NovelAI OpenAI streaming request timed out after ${timeout}ms`);
        const timeoutError: Error & { statusCode?: number } = new Error("Request timed out");
        timeoutError.statusCode = 504;
        throw timeoutError;
      } else if (error.message.includes("stream read timed out")) {
        // Yield a final chunk on inactivity timeout so the stream adapter flushes any trailing sentence buffer.
        log.warn(`NovelAI OpenAI: ${error.message}; yielding final chunk to flush buffers`);
        yield { final: true, termination: "inactivity" };
      } else {
        log.warn("NovelAI OpenAI streaming error:", error);
        throw error;
      }
    } else {
      throw new Error("Unknown error occurred");
    }
  }
}

async function* novelaiGenerateStreamNative(
  request: NovelAIGenerationRequest,
  config: ApiRequestConfig,
): AsyncGenerator<NovelAIStreamChunk, void, unknown> {
  const { apiKey, timeout = REQUEST_TIMEOUT } = config;

  try {
    const url = `${NOVELAI_API_BASE_URL}/ai/generate-stream`;

    log.info("Starting NovelAI streaming generation");

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeout);

    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(request),
      signal: config.signal ? AbortSignal.any([controller.signal, config.signal]) : controller.signal,
    });

    clearTimeout(timeoutId);

    if (!response.ok) {
      const errorText = redactLogString(
        (await response.text().catch(() => "Unknown error")).replaceAll(apiKey, "[REDACTED]"),
      );
      log.warn(`NovelAI streaming request failed: ${response.status} ${errorText}`);

      const error: Error & { statusCode?: number } = new Error(
        `NovelAI API request failed with status ${response.status}: ${errorText}`,
        { cause: errorText },
      );
      error.statusCode = response.status;
      throw error;
    }

    if (!response.body) {
      log.warn("NovelAI streaming response has no body");
      const error: Error & { statusCode?: number } = new Error("Response body is empty");
      throw error;
    }

    for await (const line of readNovelAISseLines(response.body)) {
      if (!line.trim() || line.startsWith(":")) {
        continue;
      }

      if (line.startsWith("data: ")) {
        const data = line.slice(6);
        if (data === "[DONE]") {
          yield { final: true, termination: "stop" };
          return;
        }

        let parsed: unknown;
        try {
          parsed = JSON.parse(data);
        } catch (_parseError) {
          throw new Error("Malformed NovelAI stream event");
        }

        if (typeof parsed === "string") {
          yield { token: parsed };
        } else if (parsed && typeof parsed === "object") {
          const record = parsed as Record<string, unknown>;
          if (typeof record.token === "string") {
            yield { token: record.token };
          } else if (record.error) {
            const errorMsg = redactLogString(
              (typeof record.error === "string" ? record.error : JSON.stringify(record.error)).replaceAll(
                apiKey,
                "[REDACTED]",
              ),
            );
            log.warn(`NovelAI stream returned error: ${errorMsg}`);
            throw new Error(errorMsg);
          }
        }
      }
    }
    yield { final: true, termination: "eof" };
  } catch (error) {
    if (error instanceof Error) {
      if (error.name === "AbortError") {
        log.warn("NovelAI streaming timed out");
        const timeoutError: Error & { statusCode?: number } = new Error("Request timed out");
        timeoutError.statusCode = 504;
        throw timeoutError;
      } else if (error.message.includes("stream read timed out")) {
        log.warn(`NovelAI Native: ${error.message}; yielding final chunk to flush buffers`);
        yield { final: true, termination: "inactivity" };
      } else {
        log.warn("NovelAI streaming failed:", error);
        throw error;
      }
    } else {
      throw new Error("Unknown error occurred");
    }
  }
}

export async function* novelaiGenerateStream(
  request: NovelAIGenerationRequest,
  config: ApiRequestConfig,
): AsyncGenerator<NovelAIStreamChunk, void, unknown> {
  const openAI = usesOpenAIEndpoint(request.model);
  const recovery = createParameterRecovery(
    openAI ? convertToOpenAIParams(request.parameters, request.openAIStopStrings) : { ...request.parameters },
    {
      provider: "novelai",
      model: request.model,
      apiKey: config.apiKey,
      endpoint: getNovelAIProfile(request.model).endpoint,
    },
    new Set(["max_tokens"]),
  );
  let parameters = recovery.initialBody;
  let committed = false;
  while (true) {
    const stream = openAI
      ? novelaiGenerateStreamOpenAI(
          { model: request.model, prompt: request.input, stream: true, ...parameters },
          config,
        )
      : novelaiGenerateStreamNative({ ...request, parameters }, config);
    try {
      for await (const chunk of stream) {
        if (!committed && chunk.token) {
          recovery.commit(parameters);
          committed = true;
        }
        yield chunk;
      }
      return;
    } catch (error) {
      if (committed || !(error instanceof Error)) throw error;
      const statusCode = "statusCode" in error && typeof error.statusCode === "number" ? error.statusCode : null;
      const message = typeof error.cause === "string" ? error.cause : error.message;
      const attempt = recovery.retry(parameters, { statusCode, message });
      if (!attempt) throw error;
      log.warn("NovelAI request retry with degraded payload", { label: attempt.label, statusCode });
      parameters = attempt.body;
    }
  }
}

// Key validation probes GET /user/information because it works across subscribed, trial, and Anlas-only accounts
// without triggering a generation.
export async function validateNovelAIApiKey(apiKey: string): Promise<void> {
  log.info("Validating NovelAI API key");

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10000);

  try {
    const response = await fetch(`${NOVELAI_ACCOUNT_API_BASE_URL}/user/information`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
      signal: controller.signal,
    });

    if (response.ok) {
      log.success("NovelAI API key is valid");
      return;
    }

    const errorText = await readProviderErrorBody(response, apiKey);
    throw Object.assign(new Error(`API request failed: ${response.statusText}${errorText ? ` - ${errorText}` : ""}`), {
      statusCode: response.status,
    });
  } catch (err) {
    if (err instanceof Error && "statusCode" in err) {
      throw err;
    }
    if (controller.signal.aborted) {
      throw Object.assign(new Error("NovelAI API key validation timed out"), { statusCode: 408 });
    }
    throw new Error(redactProviderDetail(err instanceof Error ? err.message : "Validation request failed", apiKey));
  } finally {
    clearTimeout(timeoutId);
  }
}

export function isNovelAIApiKeyError(error: string, statusCode?: number): boolean {
  const keywordErrors = ["unauthorized", "invalid api key", "authentication", "bearer"];

  return statusCode === 401 || keywordErrors.some((keyword) => error.toLowerCase().includes(keyword));
}

export function isNovelAICreditsError(error: string, statusCode?: number): boolean {
  const creditsKeywords = ["insufficient", "credits", "quota", "billing"];

  return statusCode === 402 || creditsKeywords.some((keyword) => error.toLowerCase().includes(keyword));
}

export function isNovelAIRateLimitError(error: string, statusCode?: number): boolean {
  const rateLimitKeywords = ["rate limit", "too many requests"];

  return statusCode === 429 || rateLimitKeywords.some((keyword) => error.toLowerCase().includes(keyword));
}

// Account routes use text.novelai.net because api.novelai.net rejects third-party /user/* calls with HTTP 400, so
// account and text calls share an origin.
const NOVELAI_ACCOUNT_API_BASE_URL = "https://text.novelai.net";

const novelAISubscriptionSchema = z.object({
  tier: z.number().int().nonnegative(),
  active: z.boolean(),
  usage: z
    .object({
      isNegative: z.boolean(),
      percent: z.number().finite(),
      timeUntilNextPercent: z.number().finite(),
    })
    .optional(),
});

export type NovelAISubscription = z.infer<typeof novelAISubscriptionSchema>;

export async function requestNovelAISubscription(apiKey: string): Promise<NovelAISubscription | null> {
  const url = `${NOVELAI_ACCOUNT_API_BASE_URL}/user/subscription`;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10_000);

  try {
    const response = await fetch(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      const body = redactLogString((await response.text()).replaceAll(apiKey, "[REDACTED]"));
      throw Object.assign(new Error(`NovelAI subscription HTTP ${response.status}: ${body}`), {
        statusCode: response.status,
      });
    }

    const parsed = novelAISubscriptionSchema.safeParse(await response.json());
    if (!parsed.success) {
      log.warn("NovelAI subscription response failed validation; subscription information unavailable.");
      return null;
    }
    return parsed.data;
  } catch (error) {
    const message = redactLogString(
      (error instanceof Error ? error.message : String(error)).replaceAll(apiKey, "[REDACTED]"),
    );
    const statusCode =
      error instanceof Error && error.name === "AbortError"
        ? 504
        : error && typeof error === "object" && "statusCode" in error
          ? error.statusCode
          : undefined;
    throw Object.assign(new Error(message), { statusCode });
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function fetchNovelAISubscription(apiKey: string): Promise<NovelAISubscription | null> {
  try {
    return await requestNovelAISubscription(apiKey);
  } catch (error) {
    await reportProviderFailure({
      summary: "NovelAI subscription lookup failed",
      errorType: "ProviderSubscriptionLookup",
      error,
      expected: true,
      detail: error instanceof Error ? error.message : undefined,
      dimensions: { provider: "novelai", operation: "subscription" },
    });
    return null;
  }
}
