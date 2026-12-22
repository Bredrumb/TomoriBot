import { GoogleStreamAdapter } from "@/providers/google/googleStreamAdapter";
import {
  formatProviderErrorCodeForDisplay,
  isOperatorActionableProviderError,
} from "@/utils/provider/providerErrorClassification";
import { redactProviderDetail, reportProviderFailure } from "@/utils/provider/providerErrorMetrics";
import { readCompactEmptyResponseDiagnostics } from "@/providers/utils/compactDiagnostics";
import {
  GoogleGenAI,
  type Content,
  type GenerateContentConfig,
  type GoogleGenAI as GoogleGenAIType,
  type Part,
} from "@google/genai";
import type {
  CompactConversationResult,
  CompactRoleplayResult,
  ProviderCompactSummaryRequest as CompactSummaryRequest,
} from "@/types/provider/featureInterfaces";
import { log } from "@/utils/misc/logger";
import { omitGeminiSampling } from "@/utils/provider/samplingControl";
import { fetchAndOptimizeImage } from "@/utils/image/imageProcessor";
import type { CompactRoleplaySummary } from "@/types/misc/compact";
export type {
  CompactConversationResult,
  CompactRoleplayResult,
  ProviderCompactSummaryRequest as CompactSummaryRequest,
} from "@/types/provider/featureInterfaces";

async function buildUserParts(userPrompt: string, images?: Array<{ url: string; mimeType?: string }>): Promise<Part[]> {
  const parts: Part[] = [{ text: userPrompt }];

  if (!images || images.length === 0) {
    return parts;
  }

  for (const image of images) {
    try {
      const optimized = await fetchAndOptimizeImage(image.url);
      parts.push({
        inlineData: {
          data: optimized.data,
          mimeType: optimized.mimeType,
        },
      });
    } catch (error) {
      log.warn(`Compact summary: failed to process image ${image.url}`, error as Error);
    }
  }

  return parts;
}

// Optional client parameter stays exported because the Vertex provider reuses this helper with its own pre-built
// GoogleGenAI client.
export async function generateConversationSummaryGoogle(
  request: CompactSummaryRequest,
  client?: GoogleGenAIType,
): Promise<CompactConversationResult> {
  try {
    if (!client && (!request.apiKey || request.apiKey.trim().length < 10)) {
      return { error: "Invalid Google API key" };
    }

    const genAI = client ?? new GoogleGenAI({ apiKey: request.apiKey });
    const prompt = request.systemPrompt ? `${request.systemPrompt}\n\n${request.userPrompt}` : request.userPrompt;

    const parts = await buildUserParts(prompt, request.images);
    const contents: Content = { role: "user", parts };

    const maxOutputTokens = 4096;
    const generationConfig: GenerateContentConfig = omitGeminiSampling(request.model, {
      temperature: request.temperature ?? 0.7,
      maxOutputTokens,
    });

    const result = await genAI.models.generateContent({
      model: request.model,
      contents: [contents],
      config: generationConfig,
    });

    const responseText = result.text;
    if (!responseText || responseText.trim() === "") {
      return {
        error: "Empty response from Google",
        emptyResponse: true,
        diagnostics: readCompactEmptyResponseDiagnostics(
          {
            id: result.responseId,
            choices: result.candidates?.map((candidate) => ({ finish_reason: candidate.finishReason })),
            stop_reason: result.promptFeedback?.blockReason,
            usage: {
              prompt_tokens: result.usageMetadata?.promptTokenCount,
              completion_tokens: result.usageMetadata?.candidatesTokenCount,
              completion_tokens_details: { reasoning_tokens: result.usageMetadata?.thoughtsTokenCount },
            },
          },
          maxOutputTokens,
          request.apiKey,
        ),
      };
    }

    return { summary: responseText.trim() };
  } catch (error) {
    if (!request.deferFailureReport) {
      const failure = new GoogleStreamAdapter().handleProviderError(error);
      await reportProviderFailure({
        summary: "Compact summary (Google) failed",
        errorType: "GoogleCompactSummaryError",
        error,
        expected: !isOperatorActionableProviderError(failure),
        detail: redactProviderDetail(failure.message, request.apiKey),
        dimensions: {
          api: "google",
          operation: "compact-summary",
          code: formatProviderErrorCodeForDisplay(failure.code),
        },
        metadata: { model: request.model },
        redactValues: [request.apiKey],
      });
    }
    return {
      cause: error instanceof Error ? error : undefined,
      error: error instanceof Error ? error.message : "Unknown Google error",
    };
  }
}

function buildRoleplaySchema() {
  return {
    type: "object" as const,
    properties: {
      overall_scene_summary: {
        type: "string" as const,
      },
      characters: {
        type: "array" as const,
        items: {
          type: "object" as const,
          properties: {
            name: { type: "string" as const },
            current_goals: { type: "string" as const },
            emotional_status: { type: "string" as const },
            physical_status: { type: "string" as const },
            appearance_clothing: { type: "string" as const },
            inventory: { type: "string" as const },
          },
          required: [
            "name",
            "current_goals",
            "emotional_status",
            "physical_status",
            "appearance_clothing",
            "inventory",
          ],
        },
      },
    },
    required: ["overall_scene_summary", "characters"],
  };
}

// Optional client parameter only exists for Vertex reuse.
export async function generateRoleplaySummaryGoogle(
  request: CompactSummaryRequest,
  client?: GoogleGenAIType,
): Promise<CompactRoleplayResult> {
  try {
    if (!client && (!request.apiKey || request.apiKey.trim().length < 10)) {
      return { error: "Invalid Google API key" };
    }

    const genAI = client ?? new GoogleGenAI({ apiKey: request.apiKey });
    const prompt = request.systemPrompt ? `${request.systemPrompt}\n\n${request.userPrompt}` : request.userPrompt;

    const parts = await buildUserParts(prompt, request.images);
    const contents: Content = { role: "user", parts };

    const generationConfig: GenerateContentConfig = omitGeminiSampling(request.model, {
      temperature: request.temperature ?? 0.7,
      maxOutputTokens: 4096,
      responseMimeType: "application/json",
      responseJsonSchema: buildRoleplaySchema(),
    });

    const result = await genAI.models.generateContent({
      model: request.model,
      contents: [contents],
      config: generationConfig,
    });

    const responseText = result.text;
    if (!responseText || responseText.trim() === "") {
      return { error: "Empty response from Google" };
    }

    let parsed: CompactRoleplaySummary;
    try {
      parsed = JSON.parse(responseText) as CompactRoleplaySummary;
    } catch (parseError) {
      return {
        error: parseError instanceof Error ? parseError.message : "Invalid JSON response from Google",
      };
    }

    if (!parsed || typeof parsed.overall_scene_summary !== "string") {
      return { error: "Invalid roleplay summary format from Google" };
    }

    return { summary: parsed };
  } catch (error) {
    log.error("Roleplay compact summary (Google) failed", error as Error);
    return {
      error: error instanceof Error ? error.message : "Unknown Google error",
    };
  }
}
