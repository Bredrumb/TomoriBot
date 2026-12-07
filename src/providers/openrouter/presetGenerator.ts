import { log } from "@/utils/misc/logger";
import { normalizeProviderUsage } from "@/utils/text/tokenEstimate";
import { readOpenRouterLimitError } from "@/providers/openrouter/openrouterLimit";
import type { GeneratePresetParams, PresetGenerationResult } from "@/types/provider/featureInterfaces";
import type { ToolContext } from "@/types/tool/interfaces";
import { executeTool } from "@/tools/toolRegistry";
import { getOpenRouterSupportedParameters } from "@/utils/cache/openrouterCapabilityCache";
import { buildOpenRouterAttributionHeaders } from "@/utils/provider/openrouterAttribution";
import { resolvePresetGenerationMaxOutputTokens } from "@/utils/provider/maxOutputTokens";
import { fetchWithProviderRequest } from "@/utils/provider/providerRequestHook";
import { readProviderErrorBody, reportProviderFailure } from "@/utils/provider/providerErrorMetrics";
import { isOperatorActionableProviderError } from "@/utils/provider/providerErrorClassification";
import { classifyOpenAICompatibleStatus } from "@/providers/openaiCompatible/openaiCompatibleErrorFormatter";
import { getOpenrouterToolAdapter } from "./openrouterToolAdapter";
import { buildOpenrouterProviderRouting } from "./providerRouting";
import {
  buildPresetResponseSchema,
  buildPresetPrompt,
  extractResponseText,
  extractPresetGenerationFields,
  buildToolErrorResult,
  stripAnthropicUnsupportedConstraints,
  PRESET_ATTRIBUTE_COUNT,
  PRESET_DIALOGUE_PAIR_COUNT,
  PRESET_SCHEMA_MISS_CODES,
  presetGenerationFailureErrorType,
  presetGenerationFailureMessage,
  type PresetContentPart,
  type PresetMessage,
  type PresetToolCall,
} from "@/providers/utils/presetCommon";

interface OpenrouterPresetGenerationOptions {
  model: string;
  temperature?: number;
  tools?: Array<Record<string, unknown>>;
  toolContext?: ToolContext;
  maxToolRounds?: number;
  onUsage?: (usage: import("@/utils/text/tokenEstimate").TokenUsage) => void;
}

export async function generatePresetFromPromptOpenrouter(
  apiKey: string,
  params: GeneratePresetParams,
  _locale: string,
  options: OpenrouterPresetGenerationOptions,
): Promise<PresetGenerationResult> {
  if (!apiKey || apiKey.trim().length < 10) {
    return {
      error: "Invalid OpenRouter API key",
      errorType: "API_KEY",
    };
  }

  const openrouterAdapter = getOpenrouterToolAdapter();
  const tools = options.tools ?? [];
  const toolContext = options.toolContext;
  const toolsEnabled = tools.length > 0 && toolContext;

  const sharedPresetSchema = buildPresetResponseSchema();
  const rawPresetSchema = {
    ...sharedPresetSchema,
    additionalProperties: false,
    properties: {
      attribute_list: {
        ...sharedPresetSchema.properties.attribute_list,
        minItems: PRESET_ATTRIBUTE_COUNT,
        maxItems: PRESET_ATTRIBUTE_COUNT,
      },
      sample_dialogues_in: {
        ...sharedPresetSchema.properties.sample_dialogues_in,
        minItems: PRESET_DIALOGUE_PAIR_COUNT,
        maxItems: PRESET_DIALOGUE_PAIR_COUNT,
      },
      sample_dialogues_out: {
        ...sharedPresetSchema.properties.sample_dialogues_out,
        minItems: PRESET_DIALOGUE_PAIR_COUNT,
        maxItems: PRESET_DIALOGUE_PAIR_COUNT,
      },
    },
  };
  const presetSchema = options.model.startsWith("anthropic/")
    ? stripAnthropicUnsupportedConstraints(rawPresetSchema)
    : rawPresetSchema;

  const responseFormat = {
    type: "json_schema" as const,
    json_schema: {
      name: "preset_export_data",
      description: "Structured persona preset data",
      strict: true,
      schema: presetSchema,
    },
  };

  const contentParts: PresetContentPart[] = [{ type: "text", text: buildPresetPrompt(params) }];

  if (params.imageBase64 && params.imageMimeType) {
    contentParts.push({
      type: "image_url",
      image_url: {
        url: `data:${params.imageMimeType};base64,${params.imageBase64}`,
      },
    });
    log.info("OpenRouter preset generation: image included in prompt");
  }

  const userContent =
    contentParts.length === 1 && contentParts[0].type === "text" ? contentParts[0].text : contentParts;

  const messages: PresetMessage[] = [
    {
      role: "user",
      content: userContent,
    },
  ];

  const maxToolRounds = options.maxToolRounds ?? 3;
  let toolRounds = 0;
  const maxOutputTokens = resolvePresetGenerationMaxOutputTokens({ configured: params.maxOutputTokens });

  while (true) {
    const body: Record<string, unknown> = {
      ...(options.model !== "other-model" ? { model: options.model } : {}),
      messages,
      temperature: options.temperature ?? 1.0,
      max_tokens: maxOutputTokens,
      response_format: responseFormat,
      plugins: [{ id: "response-healing" }],
      stream: false,
      provider: buildOpenrouterProviderRouting({ requiresParameterSupport: true }),
    };

    if (toolsEnabled) {
      body.tools = tools;

      // Send tool_choice only when advertised because OpenRouter defaults to auto when omitted.
      const supportedParameters =
        options.model !== "other-model" ? getOpenRouterSupportedParameters(options.model) : undefined;
      if (supportedParameters?.has("tool_choice")) {
        body.tool_choice = "auto";
      }
    }

    const response = await fetchWithProviderRequest("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        ...buildOpenRouterAttributionHeaders(),
      },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const errorBody = await readProviderErrorBody(response, apiKey);
      const cause = readOpenRouterLimitError(response.status, response.headers, errorBody) ?? undefined;
      const detail = `HTTP ${response.status}: ${errorBody}`;
      const classification = classifyOpenAICompatibleStatus(response.status, detail);
      await reportProviderFailure({
        summary: "OpenRouter preset generation request failed",
        errorType: "OpenrouterPresetHttpError",
        error: cause,
        expected: !isOperatorActionableProviderError({ ...classification, message: detail }),
        detail,
        dimensions: { provider: "openrouter", operation: "preset-generation", status: response.status },
        metadata: { model: options.model, limitSource: cause?.limitSource },
      });
      return {
        error: `OpenRouter request failed (HTTP ${response.status}).`,
        errorType: "CONNECTION",
        cause,
      };
    }

    const result = (await response.json()) as {
      choices?: Array<{
        message?: {
          content?: unknown;
          tool_calls?: PresetToolCall[];
        };
      }>;
      usage?: unknown;
    };
    const usage = normalizeProviderUsage(result.usage);
    if (usage) options.onUsage?.(usage);

    const message = result.choices?.[0]?.message;
    if (!message) {
      return {
        error: "OpenRouter returned an empty response.",
        errorType: "EMPTY_RESPONSE",
      };
    }

    const toolCalls = message.tool_calls ?? [];
    if (toolCalls.length > 0) {
      if (!toolsEnabled || !toolContext) {
        return {
          error: "OpenRouter requested tool calls but tools are not available.",
          errorType: "MODEL_ERROR",
        };
      }

      toolRounds += 1;
      if (toolRounds > maxToolRounds) {
        return {
          error: "OpenRouter tool call loop exceeded limit.",
          errorType: "TIMEOUT",
        };
      }

      const normalizedToolCalls = toolCalls.map((toolCall, index) => ({
        ...toolCall,
        id: toolCall.id ?? `tool_call_${toolRounds}_${index}`,
      }));

      messages.push({
        role: "assistant",
        content: typeof message.content === "string" ? message.content : null,
        tool_calls: normalizedToolCalls,
      });

      for (const toolCall of normalizedToolCalls) {
        const functionName = toolCall.function?.name;
        const rawArgs = toolCall.function?.arguments ?? "";

        let toolResult: import("@/types/tool/interfaces").ToolResult | undefined;
        let parsedArgs: Record<string, unknown> = {};

        if (!functionName) {
          toolResult = buildToolErrorResult("Tool call missing function name");
        } else {
          if (rawArgs) {
            try {
              parsedArgs = JSON.parse(rawArgs);
            } catch (parseError) {
              log.warn(`OpenRouter tool call args parse failed for ${functionName}: ${rawArgs}`, parseError as Error);
              toolResult = buildToolErrorResult(`Invalid tool arguments for ${functionName}`);
            }
          }

          if (!toolResult) {
            log.info(`Executing OpenRouter tool call: ${functionName} with args: ${JSON.stringify(parsedArgs)}`);
            toolResult = await executeTool(functionName, parsedArgs, toolContext);
          }
        }

        if (!toolResult?.success) {
          return { error: "Persona web search failed.", errorType: "MODEL_ERROR", failureStage: "web_search" };
        }

        const convertedResult = openrouterAdapter.convertResult(toolResult);
        const resultContent =
          typeof convertedResult.content === "string"
            ? convertedResult.content
            : JSON.stringify(convertedResult.content);
        const toolCallId = toolCall.id ?? "tool_call_unknown";

        messages.push({
          role: "tool",
          tool_call_id: toolCallId,
          content: resultContent,
        });
      }

      continue;
    }

    const responseText = extractResponseText(message.content);
    if (!responseText || responseText.trim() === "") {
      return {
        error: "OpenRouter returned an empty response.",
        errorType: "EMPTY_RESPONSE",
      };
    }

    const decoded = extractPresetGenerationFields(responseText, JSON.parse, (parseError) =>
      log.error("OpenRouter preset generation response could not be parsed", parseError),
    );
    if (!decoded.ok) {
      log.error("OpenRouter preset generation rejected", undefined, {
        errorType: "OpenrouterPresetValidationError",
        metadata: { reason: decoded.failure.code, received: decoded.failure.received },
      });
      return {
        error: PRESET_SCHEMA_MISS_CODES.includes(decoded.failure.code)
          ? presetGenerationFailureMessage(decoded.failure)
          : "Invalid JSON response from OpenRouter.",
        errorType: presetGenerationFailureErrorType(decoded.failure),
      };
    }

    const preset = {
      tomori_nickname: params.characterName,
      trigger_words: [params.characterName],
      ...decoded.preset,
    };

    log.success(`OpenRouter preset generation successful for ${params.characterName}`);
    return { preset };
  }
}
