import { normalizeOpenAICompatibleProviderError } from "@/providers/openaiCompatible/openaiCompatibleErrorFormatter";
import { isOperatorActionableProviderError } from "@/utils/provider/providerErrorClassification";
import { z } from "zod";
import { fetchWithProviderRequest } from "@/utils/provider/providerRequestHook";
import { customTextUrl, type TextRequestFormat } from "@/utils/provider/customTextEndpointSupport";
import type { PresetMessage, PresetToolCall } from "@/providers/utils/presetCommon";
import {
  decodeResponsesOutput,
  responsePart,
  responseReasoning,
  responsesErrorDetail,
  ResponsesRefusal,
  responseTools,
} from "@/providers/custom/customResponses";
import { normalizeProviderUsage, type TokenUsage } from "@/utils/text/tokenEstimate";
import { buildExampleJsonFromSchema } from "@/providers/utils/structuredOutput";
import { createParameterRecovery } from "@/providers/utils/paramDegradation";
import { readStructuredResponse } from "@/providers/utils/structuredReview";
import { CUSTOM_PROVIDER_PLACEHOLDER_API_KEY } from "@/providers/custom/customStreamAdapter";
import { logSanitizedOpenAICompatibleRequest } from "@/providers/openaiCompatible/openaiCompatibleMessageBuilder";
import type { ProviderImageInput } from "@/types/provider/featureInterfaces";
import { fetchAndOptimizeImage } from "@/utils/image/imageProcessor";
import { log } from "@/utils/misc/logger";
import { fetchUserRemoteUrl } from "@/utils/security/userRemoteFetch";
import { tryRepairIncompleteJson } from "@/utils/text/jsonRepair";
import {
  readProviderErrorBody,
  redactProviderDetail,
  reportProviderFailure,
} from "@/utils/provider/providerErrorMetrics";
import { getEndpointRemotePolicy } from "@/utils/security/remoteUrlSecurity";

type CustomContentPart = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };

export type CustomMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string | CustomContentPart[] };

export interface CustomChatCompletionResponse {
  usage?: unknown;
  choices?: Array<{
    finish_reason?: string;
    message?: {
      content?: unknown;
      refusal?: unknown;
      tool_calls?: PresetToolCall[];
    };
  }>;
}

export interface CustomChatCompletionError {
  status: number;
  statusText: string;
  errorBody: string;
}

export async function reportCustomTextFailure(
  failure: CustomChatCompletionError,
  operation: "structured-json" | "preset-generation",
  model: string,
  apiKey: string,
) {
  const detail = `HTTP ${failure.status}: ${failure.errorBody}`;
  const error = normalizeOpenAICompatibleProviderError(new Error(detail), { errorMessagePrefix: "Custom endpoint" });
  await reportProviderFailure({
    summary: "Custom text request failed",
    errorType: operation === "structured-json" ? "CustomStructuredJSONHttpError" : "CustomPresetGenerationHttpError",
    error: undefined,
    detail,
    expected: !isOperatorActionableProviderError(error),
    dimensions: { provider: "custom", operation, status: failure.status },
    metadata: { model },
    redactValues: [apiKey],
  });
}

export function buildCustomHeaders(apiKey: string): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };

  if (apiKey.trim() !== "" && apiKey !== CUSTOM_PROVIDER_PLACEHOLDER_API_KEY) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  return headers;
}

async function buildCustomUserContent(
  userPrompt: string,
  images?: ProviderImageInput[],
): Promise<string | CustomContentPart[]> {
  if (!images || images.length === 0) {
    return userPrompt;
  }

  const contentParts: CustomContentPart[] = [{ type: "text", text: userPrompt }];

  for (const image of images) {
    try {
      const optimized = await fetchAndOptimizeImage(image.url);
      contentParts.push({
        type: "image_url",
        image_url: {
          url: `data:${optimized.mimeType};base64,${optimized.data}`,
        },
      });
    } catch (fetchError) {
      log.error(`Error fetching custom provider image ${image.name ?? image.url}`, fetchError as Error, {
        errorType: "CustomProviderImageFetchError",
        metadata: {
          imageName: image.name ?? null,
          imageUrl: image.url,
        },
      });
    }
  }

  return contentParts.length === 1 ? userPrompt : contentParts;
}

export async function buildCustomMessages(params: {
  systemPrompt?: string;
  userPrompt: string;
  images?: ProviderImageInput[];
}): Promise<CustomMessage[]> {
  const messages: CustomMessage[] = [];

  if (params.systemPrompt?.trim()) {
    messages.push({
      role: "system",
      content: params.systemPrompt,
    });
  }

  messages.push({
    role: "user",
    content: await buildCustomUserContent(params.userPrompt, params.images),
  });

  return messages;
}

const CUSTOM_REQUEST_TIMEOUT_MS = 120000;

const responseEnvelope = z.object({
  status: z.string(),
  output: z.array(z.object({ type: z.string() }).passthrough()).optional(),
  incomplete_details: z.object({ reason: z.string() }).nullish(),
  usage: z.unknown().optional(),
  error: z.unknown().nullish(),
});

function responsesBody(body: Record<string, unknown>, replay?: Map<string, unknown[]>, thinkingLevel?: string) {
  const input: unknown[] = [];
  for (const message of body.messages as PresetMessage[]) {
    if (message.role === "tool") {
      input.push({ type: "function_call_output", call_id: message.tool_call_id, output: message.content });
    } else if (message.role === "assistant") {
      const id = message.tool_calls?.[0]?.id;
      const items = id && replay?.get(id);
      if (!items) throw new Error("Missing Responses tool history");
      input.push(...items);
    } else {
      input.push({
        role: message.role,
        content: typeof message.content === "string" ? message.content : message.content.map(responsePart),
      });
    }
  }
  const format = body.response_format as { type: string; json_schema?: Record<string, unknown> } | undefined;
  return {
    input,
    model: body.model,
    store: false,
    stream: false,
    max_output_tokens: body.max_tokens,
    temperature: body.temperature,
    ...(format && {
      text: { format: format.json_schema ? { type: "json_schema", ...format.json_schema, strict: false } : format },
    }),
    ...responseTools(body.tools as Array<Record<string, unknown>> | undefined),
    ...(thinkingLevel !== undefined && responseReasoning(thinkingLevel)),
  };
}

export async function callCustomText(params: {
  textRequestFormat?: TextRequestFormat;
  thinkingLevel?: string;
  replay?: Map<string, unknown[]>;
  onUsage?: (usage: TokenUsage) => void;
  endpointUrl?: string;
  apiKey: string;
  body: Record<string, unknown>;
  logLabel: string;
  messagesForLog?: Array<Record<string, unknown>>;
  abortSignal?: AbortSignal;
  privateOutput?: "structured" | "summary";
}): Promise<
  { success: true; data: CustomChatCompletionResponse } | { success: false; error: CustomChatCompletionError }
> {
  if (!params.endpointUrl?.trim()) {
    return {
      success: false,
      error: {
        status: 0,
        statusText: "Missing endpoint URL",
        errorBody: "Custom endpoint URL is not configured.",
      },
    };
  }

  const format = params.textRequestFormat ?? "chat-completions";
  if (format === "chat-completions" && params.messagesForLog) {
    logSanitizedOpenAICompatibleRequest(params.logLabel, params.messagesForLog);
  }

  const requestController = new AbortController();
  const requestTimer = setTimeout(() => requestController.abort(), CUSTOM_REQUEST_TIMEOUT_MS);
  const signal = params.abortSignal
    ? AbortSignal.any([requestController.signal, params.abortSignal])
    : requestController.signal;
  let usage: TokenUsage | null = null;
  try {
    const responses = format === "responses" ? responsesBody(params.body, params.replay, params.thinkingLevel) : null;
    const endpoint = customTextUrl(params.endpointUrl, format);
    const { max_tokens, ...chatBody } = params.body;
    const recovery = responses
      ? undefined
      : createParameterRecovery(
          { max_tokens },
          { provider: "custom", model: String(chatBody.model ?? "other-model"), endpoint, apiKey: params.apiKey },
          new Set(),
        );
    const initialLimit =
      recovery?.initialBody.max_completion_tokens !== undefined ? recovery.initialBody : { max_tokens };
    let limit = initialLimit;
    let response: Response;
    while (true) {
      response = await fetchWithProviderRequest(
        endpoint,
        {
          method: "POST",
          headers: buildCustomHeaders(params.apiKey),
          body: JSON.stringify(responses ?? { ...chatBody, ...limit }),
          signal,
        },
        (input, init) => fetchUserRemoteUrl(input, init, getEndpointRemotePolicy()),
      );
      if (response.ok) break;
      const detail = await readProviderErrorBody(response, params.apiKey);
      if (
        recovery &&
        limit === initialLimit &&
        params.privateOutput !== "structured" &&
        (response.status === 400 || response.status === 422)
      ) {
        const retry = recovery.retry(limit, { statusCode: response.status, message: detail });
        if (retry && (retry.body.max_completion_tokens !== undefined || retry.body.max_tokens !== undefined)) {
          limit = retry.body;
          continue;
        }
      }
      return {
        success: false,
        error: {
          status: response.status,
          statusText: responses
            ? "Responses API request failed"
            : redactProviderDetail(response.statusText, params.apiKey),
          errorBody: responses ? responsesErrorDetail(detail, params.apiKey, responses.input) : detail,
        },
      };
    }

    const raw = await readStructuredResponse(
      {
        apiKey: params.apiKey,
        model: "",
        systemPrompt: "",
        userPrompt: "",
        privateOutput: Boolean(params.privateOutput),
      },
      response,
    );
    usage = normalizeProviderUsage(raw);
    if (usage) params.onUsage?.(usage);
    if (!responses) {
      const data = raw as CustomChatCompletionResponse;
      if (usage || (Array.isArray(data?.choices) && data.choices[0]?.message)) recovery?.commit(limit);
      return { success: true, data };
    }
    const envelope = responseEnvelope.safeParse(raw);
    if (!envelope.success) throw new Error("Malformed Responses envelope");
    const { status, output, incomplete_details } = envelope.data;
    const truncated = status === "incomplete" && incomplete_details?.reason === "max_output_tokens";
    if (status === "incomplete" && incomplete_details?.reason === "content_filter") throw new ResponsesRefusal();
    if ((!truncated && status !== "completed") || envelope.data.error) {
      return {
        success: false,
        error: {
          status: response.status,
          statusText: "Incomplete Responses result",
          errorBody: responsesErrorDetail(
            JSON.stringify(envelope.data.error ?? "Incomplete Responses result"),
            params.apiKey,
            responses.input,
          ),
        },
      };
    }
    const batch = decodeResponsesOutput(
      truncated ? output?.filter((item) => item.type !== "function_call") : output,
      responses.tools,
    );
    const tool_calls = batch.calls.map((call) => ({
      id: call.id,
      type: "function",
      function: { name: call.name, arguments: JSON.stringify(call.args) },
    }));
    if (tool_calls.length) {
      if (!params.replay) throw new Error("Unexpected Responses tool round");
      for (const call of batch.calls) {
        if (!call.id || params.replay.has(call.id)) throw new Error("Repeated function call ID");
        params.replay.set(call.id, batch.output);
      }
    }
    return {
      success: true,
      data: {
        usage,
        choices: [{ ...(truncated && { finish_reason: "length" }), message: { content: batch.text, tool_calls } }],
      },
    };
  } catch (error) {
    if (error instanceof ResponsesRefusal) {
      return { success: true, data: { usage, choices: [{ message: { refusal: true } }] } };
    }
    const timedOut = error instanceof Error && error.name === "AbortError" && !params.abortSignal?.aborted;
    const errorBody =
      params.privateOutput || error instanceof SyntaxError
        ? "Request failed"
        : timedOut
          ? `Custom endpoint did not respond within ${CUSTOM_REQUEST_TIMEOUT_MS}ms.`
          : redactProviderDetail(error instanceof Error ? error.message : String(error), params.apiKey);
    return {
      success: false,
      error: {
        status: 0,
        statusText: timedOut ? "Request timed out" : "Request failed",
        errorBody,
      },
    };
  } finally {
    clearTimeout(requestTimer);
  }
}

export function extractCustomResponseText(messageContent: unknown): string {
  if (typeof messageContent === "string") {
    return messageContent.trim();
  }

  if (!Array.isArray(messageContent)) {
    return "";
  }

  return messageContent
    .filter(
      (part): part is { type: "text"; text: string } =>
        typeof part === "object" &&
        part !== null &&
        "type" in part &&
        (part as { type?: string }).type === "text" &&
        "text" in part &&
        typeof (part as { text?: unknown }).text === "string",
    )
    .map((part) => part.text)
    .join("")
    .trim();
}

export function buildSchemaSteeredSystemPrompt(
  systemPrompt: string,
  responseSchema: Record<string, unknown>,
  schemaName?: string,
): string {
  const schemaLabel = schemaName ?? "structured_output_result";
  const exampleObject = buildExampleJsonFromSchema(responseSchema);

  return [
    systemPrompt.trim(),
    "Return a valid JSON object only.",
    `Target JSON schema for ${schemaLabel}:`,
    JSON.stringify(responseSchema, null, 2),
    "Example JSON object:",
    JSON.stringify(exampleObject, null, 2),
    "Do not include <think> tags, reasoning summaries, or any text outside the JSON.",
    "Do not wrap the JSON in markdown fences and do not add extra prose.",
  ]
    .filter((section) => section.length > 0)
    .join("\n\n");
}

export function shouldFallbackStructuredMode(status: number, errorBody: string): boolean {
  if (status !== 400 && status !== 422) {
    return false;
  }

  const normalized = errorBody.toLowerCase();
  const mentionsStructuredOutput =
    normalized.includes("response_format") ||
    normalized.includes("json_schema") ||
    normalized.includes("json_object") ||
    normalized.includes("schema");
  const indicatesUnsupportedParam =
    normalized.includes("unsupported") ||
    normalized.includes("unknown") ||
    normalized.includes("invalid") ||
    normalized.includes("not allowed") ||
    normalized.includes("unrecognized");

  return mentionsStructuredOutput && indicatesUnsupportedParam;
}

function stripThinkBlocks(text: string): string {
  return text
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/<\/?think>/gi, "")
    .trim();
}

export function parseCustomJsonResponse(text: string): unknown {
  const cleanedText = stripThinkBlocks(text);

  try {
    return JSON.parse(cleanedText);
  } catch {}

  const fencedMatch = cleanedText.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fencedMatch?.[1]) {
    // Not every candidate below is valid JSON, so each is tried in turn rather than
    // returning (and throwing past the remaining candidates) on the first match.
    try {
      return JSON.parse(fencedMatch[1]);
    } catch {}
  }

  const firstBracket = cleanedText.indexOf("[");
  const lastBracket = cleanedText.lastIndexOf("]");
  if (firstBracket !== -1 && lastBracket > firstBracket) {
    try {
      return JSON.parse(cleanedText.slice(firstBracket, lastBracket + 1));
    } catch {}
  }

  const firstBrace = cleanedText.indexOf("{");
  const lastBrace = cleanedText.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    try {
      return JSON.parse(cleanedText.slice(firstBrace, lastBrace + 1));
    } catch {}
  }

  // Truncated max_tokens output never reaches a closing brace, so repair from the first brace to recover finished fields.
  if (firstBrace !== -1) {
    const repaired = tryRepairIncompleteJson(cleanedText.slice(firstBrace));
    if (repaired) {
      return repaired;
    }
  }

  throw new Error("Invalid JSON response from custom endpoint.");
}
