import { readCompactEmptyResponseDiagnostics } from "@/providers/utils/compactDiagnostics";
import {
  buildCustomMessages,
  callCustomText,
  extractCustomResponseText,
} from "@/providers/custom/customOpenAICompatibleUtils";
import { callCustomStructuredJSON } from "@/providers/custom/customStructuredOutput";
import type {
  CompactConversationResult,
  CompactRoleplayResult,
  ProviderCompactSummaryRequest as CompactSummaryRequest,
} from "@/types/provider/featureInterfaces";
import { buildRoleplaySchema, CompactRoleplaySummarySchema } from "@/providers/utils/compactCommon";
import { normalizeOpenAICompatibleProviderError } from "@/providers/openaiCompatible/openaiCompatibleErrorFormatter";
import { isOperatorActionableProviderError } from "@/utils/provider/providerErrorClassification";
import { redactProviderDetail, reportProviderFailure } from "@/utils/provider/providerErrorMetrics";

export async function generateConversationSummaryCustom(
  request: CompactSummaryRequest,
): Promise<CompactConversationResult> {
  try {
    const messages = await buildCustomMessages({
      systemPrompt: request.systemPrompt,
      userPrompt: request.userPrompt,
      images: request.images,
    });

    const maxOutputTokens = 4096;
    const body: Record<string, unknown> = {
      ...(request.model !== "other-model" ? { model: request.model } : {}),
      messages,
      temperature: request.temperature ?? 0.7,
      max_tokens: maxOutputTokens,
      stream: false,
    };

    const response = await callCustomText({
      textRequestFormat: request.textRequestFormat,
      onUsage: request.onUsage,
      endpointUrl: request.endpointUrl,
      apiKey: request.apiKey,
      body,
      logLabel: "Custom compact summary",
      privateOutput: "summary",
    });

    if (!response.success) {
      if (!request.deferFailureReport) {
        await reportCustomSummaryFailure(
          request,
          new Error(`HTTP ${response.error.status}: ${response.error.errorBody}`),
          response.error.status,
        );
      }
      return {
        cause: Object.assign(new Error("Provider request failed"), {
          status: response.error.status,
          responseBody: response.error.errorBody.replaceAll(request.apiKey, "[REDACTED]"),
        }),
        error:
          response.error.status === 0
            ? response.error.errorBody
            : `Custom endpoint request failed (${response.error.status}): ${response.error.statusText}`,
      };
    }

    const responseText = extractCustomResponseText(response.data.choices?.[0]?.message?.content);
    if (!responseText) {
      return {
        error: "Custom endpoint returned an empty response.",
        emptyResponse: true,
        diagnostics: readCompactEmptyResponseDiagnostics(response.data, maxOutputTokens, request.apiKey),
      };
    }

    return {
      summary: responseText,
    };
  } catch (error) {
    if (!request.deferFailureReport) await reportCustomSummaryFailure(request, error);
    return {
      cause: error instanceof Error ? error : undefined,
      error: error instanceof Error ? error.message : "Unknown custom endpoint error",
    };
  }
}

async function reportCustomSummaryFailure(
  request: CompactSummaryRequest,
  error: unknown,
  status?: number,
): Promise<void> {
  const providerError = normalizeOpenAICompatibleProviderError(error, { errorMessagePrefix: "Custom compact summary" });
  await reportProviderFailure({
    summary: "Custom compact summary request failed",
    errorType: "CustomCompactSummaryHttpError",
    error,
    expected: !request.endpointUrl?.trim() || !isOperatorActionableProviderError(providerError),
    detail: redactProviderDetail(error instanceof Error ? error.message : String(error), request.apiKey),
    dimensions: { operation: "compact-summary", provider: "custom", status: status ?? "none" },
    metadata: { model: request.model },
    redactValues: [request.apiKey],
  });
}

export async function generateRoleplaySummaryCustom(request: CompactSummaryRequest): Promise<CompactRoleplayResult> {
  const result = await callCustomStructuredJSON(
    {
      ...request,
      systemPrompt: request.systemPrompt ?? "",
      schemaName: "roleplay_summary",
    },
    buildRoleplaySchema(),
    CompactRoleplaySummarySchema,
  );

  if (!result.success) {
    return {
      error: result.error,
    };
  }

  return {
    summary: result.data,
  };
}
