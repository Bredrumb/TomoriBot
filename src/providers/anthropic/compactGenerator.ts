import { readCompactEmptyResponseDiagnostics } from "@/providers/utils/compactDiagnostics";
import { log } from "@/utils/misc/logger";
import type {
  CompactConversationResult,
  CompactRoleplayResult,
  ProviderCompactSummaryRequest,
} from "@/types/provider/featureInterfaces";
import { callAnthropicStructuredJSON } from "@/providers/anthropic/anthropicStructuredOutput";
import { buildRoleplaySchema, CompactRoleplaySummarySchema } from "@/providers/utils/compactCommon";

const ANTHROPIC_MESSAGES_URL = "https://api.anthropic.com/v1/messages";
const ANTHROPIC_API_VERSION = "2023-06-01";

export async function generateConversationSummaryAnthropic(
  request: ProviderCompactSummaryRequest,
): Promise<CompactConversationResult> {
  try {
    if (!request.apiKey || request.apiKey.trim().length < 10) {
      return { error: "Invalid Anthropic API key" };
    }

    const messages: Array<Record<string, unknown>> = [{ role: "user", content: request.userPrompt }];

    const maxOutputTokens = 4096;
    const body: Record<string, unknown> = {
      model: request.model,
      max_tokens: maxOutputTokens,
      messages,
      stream: false,
      temperature: request.temperature ?? 0.7,
    };

    if (request.systemPrompt) {
      body.system = request.systemPrompt;
    }

    const response = await fetch(ANTHROPIC_MESSAGES_URL, {
      method: "POST",
      headers: {
        "x-api-key": request.apiKey,
        "anthropic-version": ANTHROPIC_API_VERSION,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const errorBody = await response.text();
      if (!request.deferFailureReport) {
        log.error("Anthropic compact summary request failed", new Error(errorBody), {
          errorType: "AnthropicCompactHttpError",
          metadata: {
            model: request.model,
            status: response.status,
            errorBody,
          },
        });
      }
      return {
        error: `Anthropic request failed (${response.status}): ${response.statusText}`,
        cause: Object.assign(new Error("Provider request failed"), {
          status: response.status,
          responseBody: errorBody.replaceAll(request.apiKey, "[REDACTED]"),
        }),
      };
    }

    const result = (await response.json()) as {
      content?: Array<{ type: string; text?: string }>;
      id?: unknown;
      stop_reason?: unknown;
      usage?: { input_tokens?: unknown; output_tokens?: unknown };
    };

    const textBlocks = result.content?.filter((b) => b.type === "text") ?? [];
    const responseText = textBlocks
      .map((b) => b.text ?? "")
      .join("")
      .trim();

    if (!responseText) {
      return {
        error: "Anthropic returned an empty response.",
        emptyResponse: true,
        diagnostics: readCompactEmptyResponseDiagnostics(
          {
            id: result.id,
            choices: result.content?.length ? [{}] : [],
            stop_reason: result.stop_reason,
            usage: { prompt_tokens: result.usage?.input_tokens, completion_tokens: result.usage?.output_tokens },
          },
          maxOutputTokens,
          request.apiKey,
        ),
      };
    }

    return { summary: responseText };
  } catch (error) {
    if (!request.deferFailureReport) log.error("Anthropic compact summary failed", error as Error);
    return {
      cause: error instanceof Error ? error : undefined,
      error: error instanceof Error ? error.message : "Unknown Anthropic error",
    };
  }
}

export async function generateRoleplaySummaryAnthropic(
  request: ProviderCompactSummaryRequest,
): Promise<CompactRoleplayResult> {
  const result = await callAnthropicStructuredJSON(
    {
      apiKey: request.apiKey,
      model: request.model,
      systemPrompt: request.systemPrompt ?? "",
      userPrompt: request.userPrompt,
      temperature: request.temperature,
    },
    buildRoleplaySchema(),
    CompactRoleplaySummarySchema,
  );

  if (!result.success) {
    return { error: result.error };
  }

  return { summary: result.data };
}
