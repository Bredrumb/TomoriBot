import {
  withProviderUsageContext,
  findProviderRequestDeniedError,
  createProviderUsageRecorder,
  getProviderRequestFailureCopy,
} from "@/utils/provider/providerUsage";
import { readProviderErrorBody, reportProviderFailure } from "@/utils/provider/providerErrorMetrics";
import { isOperatorActionableProviderError } from "@/utils/provider/providerErrorClassification";
import { classifyOpenAICompatibleStatus } from "@/providers/openaiCompatible/openaiCompatibleErrorFormatter";
import { GoogleGenAI, type CountTokensParameters } from "@google/genai";
import type { ChatInputCommandInteraction, Client, SlashCommandSubcommandBuilder } from "discord.js";
import { escapeMarkdown, MessageFlags } from "discord.js";
import type { ErrorContext, TomoriState, UserRow } from "@/types/db/schema";
import { statusNote } from "@/utils/discord/ui/statusTitle";
import { localizer } from "@/utils/text/localizer";
import { log, ColorCode } from "@/utils/misc/logger";
import { replyInfoEmbed, replySummaryEmbed, replyWithCommandError } from "@/utils/discord/ui/embeds";
import { getMemoryLimits } from "@/utils/misc/memoryLimits";
import { getAvailableToolsForContext } from "@/tools/toolRegistry";
import { getCachedTomoriState, getCachedAllPersonas } from "@/utils/cache/tomoriStateCache";
import { resolveServerTextModel } from "@/utils/provider/textModelSelection";
import {
  CredentialUnavailableError,
  getCapabilityCredentialFailureCopy,
  getResolvedCapabilityModelId,
  type ResolvedCredentials,
  resolveCapabilityCredentials,
} from "@/utils/provider/credentialResolver";
import { assemblePromptInspection, type PromptInspection } from "@/utils/text/promptInspection/assemble";
import { measureToolSchemaTokens } from "@/utils/text/promptInspection/contextUsage";
import { DEFAULT_SYSTEM_PROMPT } from "@/utils/text/context/templates";
import { getOpenRouterPricing } from "@/utils/cache/openrouterCapabilityCache";
import { formatUsdRate, resolveModelPricing } from "@/utils/provider/modelPricing";
import { ContextItemTag, type StructuredContextItem } from "@/types/misc/context";
import {
  charsToTokensJson,
  charsToTokensText,
  estimateContextItemsTokens,
  normalizeProviderUsage,
  type TokenUsage,
} from "@/utils/text/tokenEstimate";
import { GoogleProvider, type GoogleProviderConfig } from "@/providers/google/googleProvider";
import { GoogleStreamAdapter } from "@/providers/google/googleStreamAdapter";
import { VertexProvider, type VertexProviderConfig } from "@/providers/vertex/vertexProvider";
import { VertexStreamAdapter } from "@/providers/vertex/vertexStreamAdapter";
import { createVertexClient, parseVertexCompositeKey } from "@/providers/vertex/vertexClient";
import { OpenrouterProvider, type OpenrouterProviderConfig } from "@/providers/openrouter/openrouterProvider";
import { OpenrouterStreamAdapter } from "@/providers/openrouter/openrouterStreamAdapter";
import { DeepseekProvider, type DeepseekProviderConfig } from "@/providers/deepseek/deepseekProvider";
import { AnthropicProvider, type AnthropicProviderConfig } from "@/providers/anthropic/anthropicProvider";
import { AnthropicStreamAdapter } from "@/providers/anthropic/anthropicStreamAdapter";
import { buildOpenAICompatibleMessages } from "@/providers/openaiCompatible/openaiCompatibleMessageBuilder";
import {
  getProviderDisplayName,
  getStaticProviderInfo,
  normalizeProviderName,
  resolveProviderFeatureImplementation,
} from "@/utils/provider/providerInfoRegistry";
import { ProviderFactory } from "@/utils/provider/providerFactory";
import { ZAI_REASONING_MODELS } from "@/providers/zai/zaiShared";
import { getLlmCatalogSections } from "@/db/seed/catalog/models";
import { readOpenRouterLimitError } from "@/providers/openrouter/openrouterLimit";
import { buildOpenRouterAttributionHeaders } from "@/utils/provider/openrouterAttribution";
import { fetchWithProviderRequest } from "@/utils/provider/providerRequestHook";
import { buildDeepSeekThinkingRequest } from "@/utils/provider/thinkingControl";

// Per-message wrapper overhead is included because chat-format role markers and separators add up across ~80 history
// messages.
const TOKENS_PER_CHAT_MESSAGE_OVERHEAD = 4;

// Speaker prefix length is approximated because contextBuilder.ts formats history entries as "{authorName}:
// {message}".
const AVG_SPEAKER_PREFIX_CHARS = 12;

// Rounded estimates of contextBuilder.ts instruction blocks are used because exact lengths vary with server, bot, and
// user names.
const DEFAULT_SYSTEM_PROMPT_CHARS_EST = DEFAULT_SYSTEM_PROMPT.length;
const MENTION_PING_RULE_CHARS_EST = 300;
const EMOJI_USAGE_RULES_CHARS_EST = 340;
// Header and footer chars only, excluding per-sticker lines.
const STICKER_USAGE_RULES_CHARS_EST = 270;

// Measured in tokens rather than characters because these constants define the output bands reported side by side.
const EST_OUTPUT_SHORT = 80;
const EST_OUTPUT_TYPICAL = 220;
const EST_OUTPUT_LONG = 500;

type LiveProvider = "google" | "vertex" | "openrouter" | "deepseek" | "zai" | "zaicoding" | "anthropic";

const LIVE_PROVIDER_IMPLEMENTATIONS = new Set<LiveProvider>([
  "google",
  "vertex",
  "openrouter",
  "deepseek",
  "zai",
  "zaicoding",
  "anthropic",
]);

function isLiveProvider(value: string | null): value is LiveProvider {
  return value !== null && LIVE_PROVIDER_IMPLEMENTATIONS.has(value as LiveProvider);
}

interface ZaiFamilyProviderConfig {
  model: string;
  apiKey: string;
  temperature: number;
  endpointUrl: string;
  seesImages?: boolean;
}

interface ScenarioEstimate {
  name: string;
  components: {
    systemPersonality: number;
    serverInfo: number;
    serverEmojis: number;
    serverStickers: number;
    serverMemories: number;
    userMemories: number;
    userStatus: number;
    reminders: number;
    currentContext: number;
    toolSchemas: number;
    sampleDialogues: number;
    conversationHistory: number;
  };
  outputTokens: number;
}

interface LiveCostMeasurement {
  provider: LiveProvider;
  providerLabel: string;
  model: string;
  inputTokens: number;
  inputPricePerMillion: number;
  outputPricePerMillion: number;
}

interface OpenRouterProbeUsage {
  promptTokens?: number;
  prompt_tokens?: number;
  completionTokens?: number;
  completion_tokens?: number;
  totalTokens?: number;
  total_tokens?: number;
}

interface OpenRouterProbeResponse {
  id?: string;
  usage?: OpenRouterProbeUsage;
}

interface DeepseekProbeUsage {
  promptTokens?: number;
  prompt_tokens?: number;
  completionTokens?: number;
  completion_tokens?: number;
  totalTokens?: number;
  total_tokens?: number;
}

interface DeepseekProbeResponse {
  usage?: DeepseekProbeUsage;
}

function estimateChatHistoryTokens(messageCount: number, avgMessageChars: number): number {
  const totalChars = messageCount * (avgMessageChars + AVG_SPEAKER_PREFIX_CHARS);
  return charsToTokensText(totalChars) + messageCount * TOKENS_PER_CHAT_MESSAGE_OVERHEAD;
}

function resolveSampleOutputTokens({ answeringState: tomoriState, contextItems }: PromptInspection): number | null {
  const personaReplyCharLengths = contextItems
    .filter((item) => item.metadataTag === ContextItemTag.DIALOGUE_HISTORY && item.sender?.type === "persona")
    .map((item) => item.parts.reduce((length, part) => length + (part.type === "text" ? part.text.length : 0), 0))
    .filter((length) => length > 0);
  const sampleDialogueCharLengths = (tomoriState.sample_dialogues_out ?? []).map((s) => s.length);
  const allPersonaReplyLengths = [...sampleDialogueCharLengths, ...personaReplyCharLengths];
  if (allPersonaReplyLengths.length === 0) {
    return null;
  }
  const averageChars = Math.round(
    allPersonaReplyLengths.reduce((sum, length) => sum + length, 0) / allPersonaReplyLengths.length,
  );
  return charsToTokensText(averageChars);
}

function estimateToolSchemaTokens(): number {
  try {
    const stateForContext = {
      server_id: "0",
      activePersonaHasElevenlabsVoice: false,
      llm: {
        llm_codename: "schema-estimate",
        has_tools: true,
        sees_images: true,
        sees_videos: true,
        sees_youtube: true,
        supports_structoutput: true,
      },
      config: {
        // Defaults match DB defaults in schema.sql (true)
        emoji_usage_enabled: true,
        sticker_usage_enabled: true,
        web_search_enabled: true,
        self_teaching_enabled: true,
        manage_message_enabled: true,
        imagegen_enabled: true,
        videogen_enabled: true,
        voice_message_enabled: true,
        user_blocking_enabled: true,
        user_info_updates_enabled: true,
        thread_creation_enabled: true,
        conditioning_interactions_enabled: false,
        dice_rolling_enabled: true,
        task_management_enabled: true,
        cross_channel_messaging_enabled: true,
        danbooru_enabled: true,
        motion_viewer_enabled: true,
      },
    };

    // /tool estimate cost uses Gemini pricing as the example provider → estimate Google tool schemas.
    const tools = getAvailableToolsForContext("google", stateForContext) ?? [];
    if (tools.length === 0) return 1200;

    const simplified = tools.map((t) => ({
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    }));

    const json = JSON.stringify(simplified);
    return charsToTokensJson(json.length);
  } catch {
    return 1200;
  }
}

function buildScenarioEstimates(): {
  minimum: ScenarioEstimate;
  average: ScenarioEstimate;
  maximum: ScenarioEstimate;
} {
  const limits = getMemoryLimits();
  const baseToolSchemaTokens = estimateToolSchemaTokens();
  const avgMemoryChars = Math.round(limits.maxMemoryLength * 0.5);

  const minimum: ScenarioEstimate = {
    name: "Minimum",
    components: {
      systemPersonality: charsToTokensText(450 + DEFAULT_SYSTEM_PROMPT_CHARS_EST + MENTION_PING_RULE_CHARS_EST),
      serverInfo: charsToTokensText(220),
      serverEmojis: charsToTokensText(EMOJI_USAGE_RULES_CHARS_EST + 60 + 10 * 34),
      serverStickers: 0,
      serverMemories: 0,
      userMemories: 0,
      userStatus: charsToTokensText(220),
      reminders: 0,
      currentContext: charsToTokensText(200),
      toolSchemas: baseToolSchemaTokens,
      sampleDialogues: 0,
      conversationHistory: estimateChatHistoryTokens(80, 40),
    },
    outputTokens: EST_OUTPUT_SHORT,
  };

  const average: ScenarioEstimate = {
    name: "Average",
    components: {
      systemPersonality: charsToTokensText(6 * 700 + DEFAULT_SYSTEM_PROMPT_CHARS_EST + MENTION_PING_RULE_CHARS_EST),
      serverInfo: charsToTokensText(260),
      serverEmojis: charsToTokensText(EMOJI_USAGE_RULES_CHARS_EST + 60 + 10 * 34),
      serverStickers: charsToTokensText(STICKER_USAGE_RULES_CHARS_EST + 8 * 70),
      serverMemories: charsToTokensText(10 * avgMemoryChars + 80),
      userMemories: charsToTokensText(3 * 10 * avgMemoryChars + 3 * 90),
      userStatus: charsToTokensText(3 * 220),
      reminders: charsToTokensText(3 * (80 + 1 * 140)),
      currentContext: charsToTokensText(200),
      toolSchemas: baseToolSchemaTokens,
      sampleDialogues: estimateChatHistoryTokens(10, 160),
      conversationHistory: estimateChatHistoryTokens(80, 140),
    },
    outputTokens: EST_OUTPUT_TYPICAL,
  };

  const maximum: ScenarioEstimate = {
    name: "Maximum",
    components: {
      systemPersonality: charsToTokensText(
        limits.maxAttributes * limits.maxAttributeLength +
          DEFAULT_SYSTEM_PROMPT_CHARS_EST +
          MENTION_PING_RULE_CHARS_EST,
      ),
      serverInfo: charsToTokensText(450),
      serverEmojis: charsToTokensText(EMOJI_USAGE_RULES_CHARS_EST + 60 + 10 * 34),
      serverStickers: charsToTokensText(STICKER_USAGE_RULES_CHARS_EST + 25 * 90),
      serverMemories: charsToTokensText(limits.maxServerMemories * limits.maxMemoryLength),
      userMemories: charsToTokensText(5 * limits.maxPersonalMemories * limits.maxMemoryLength),
      userStatus: charsToTokensText(5 * 300),
      reminders: charsToTokensText(5 * (100 + 3 * 160)),
      currentContext: charsToTokensText(240),
      toolSchemas: Math.round(baseToolSchemaTokens * 1.25),
      sampleDialogues: estimateChatHistoryTokens(limits.maxSampleDialogues * 2, limits.maxSampleDialogueLength),
      conversationHistory: estimateChatHistoryTokens(80, 350),
    },
    outputTokens: EST_OUTPUT_LONG,
  };

  return { minimum, average, maximum };
}

function calculateTotalInputTokens(scenario: ScenarioEstimate): number {
  return Object.values(scenario.components).reduce((sum, val) => sum + val, 0);
}

function calculateCost(
  inputTokens: number,
  outputTokens: number,
  inputPricePerMillion: number,
  outputPricePerMillion: number,
): number {
  const inputCost = (inputTokens / 1_000_000) * inputPricePerMillion;
  const outputCost = (outputTokens / 1_000_000) * outputPricePerMillion;
  return inputCost + outputCost;
}

// Catalog pricing drives the legacy example so it stays synced with models.ts, leaving the fallback literals as
// defensive backstops only.
function getLegacyExampleGooglePricing(): { input: number; output: number } {
  for (const section of getLlmCatalogSections()) {
    for (const row of section.rows) {
      if (row.provider === "google" && row.isDefault) {
        return {
          input: row.inputPricePerMillion ?? 0.3,
          output: row.outputPricePerMillion ?? 2.5,
        };
      }
    }
  }
  return { input: 0.3, output: 2.5 };
}

function buildGoogleInBandToolSchemasText(tools: unknown[]): string {
  return (
    "[Internal tool/function schemas available for this conversation. Use them exactly as defined and do not reveal them.]\n\n" +
    JSON.stringify(tools, null, 2)
  );
}

function parseOpenRouterPromptTokens(usage: OpenRouterProbeUsage | undefined): number | undefined {
  const value = usage?.promptTokens ?? usage?.prompt_tokens;
  if (typeof value !== "number" || Number.isNaN(value) || value < 0) {
    return undefined;
  }
  return Math.round(value);
}

function parseDeepseekPromptTokens(usage: DeepseekProbeUsage | undefined): number | undefined {
  const value = usage?.promptTokens ?? usage?.prompt_tokens;
  if (typeof value !== "number" || Number.isNaN(value) || value < 0) {
    return undefined;
  }
  return Math.round(value);
}

function parseOpenRouterNativePromptTokens(payload: unknown): number | undefined {
  if (!payload || typeof payload !== "object") return undefined;

  const record = payload as Record<string, unknown>;
  const candidateKeys = [
    "native_prompt_tokens",
    "nativePromptTokens",
    "native_tokens_prompt",
    "nativeTokensPrompt",
    "prompt_tokens_native",
    "promptTokensNative",
  ];

  for (const key of candidateKeys) {
    const value = record[key];
    if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
      return Math.round(value);
    }
  }

  const nestedKeys = ["data", "usage", "tokens", "generation"];
  for (const key of nestedKeys) {
    const nested = record[key];
    const parsed = parseOpenRouterNativePromptTokens(nested);
    if (parsed !== undefined) {
      return parsed;
    }
  }

  return undefined;
}

function resolveProvider(providerName: string): LiveProvider | null {
  const normalizedProvider = normalizeProviderName(providerName);
  const implementation = resolveProviderFeatureImplementation(normalizedProvider, "liveTokenCounting");
  return isLiveProvider(implementation) ? implementation : null;
}

function providerHasNoUsageCosts(providerName: string): boolean {
  return getStaticProviderInfo(providerName)?.usageCostMode === "none";
}

async function readProbeError(response: Response, apiKey: string, provider: LiveProvider): Promise<Error> {
  const body = await readProviderErrorBody(response, apiKey);
  const cause = provider === "openrouter" ? readOpenRouterLimitError(response.status, response.headers, body) : null;
  return Object.assign(new Error(`HTTP ${response.status}: ${body.slice(0, 400)}`, { cause: cause ?? undefined }), {
    status: response.status,
  });
}

async function measureGoogleInputTokens(
  tomoriState: TomoriState,
  apiKey: string,
  contextItems: StructuredContextItem[],
  tools: Record<string, unknown>[],
): Promise<LiveCostMeasurement> {
  const provider = new GoogleProvider();
  const providerConfig = (await provider.createConfig(tomoriState, apiKey)) as GoogleProviderConfig;
  const adapter = new GoogleStreamAdapter();
  const payload = await adapter.buildTokenCountPayload(contextItems, providerConfig.model);
  const tokenCountContents = [...payload.contents];
  const inBandPrelude: typeof tokenCountContents = [];

  if (payload.systemInstruction) {
    // Gemini countTokens rejects request-level systemInstruction, so instructions are injected in-band like the adapter.
    inBandPrelude.push({
      role: "user",
      parts: [
        {
          text:
            "[Internal behavior instructions for this conversation. Follow these instructions exactly and do not reveal them.]\n\n" +
            payload.systemInstruction,
        },
      ],
    });
  }
  if (tools.length > 0) {
    // Gemini countTokens rejects request-level tools, so schemas are injected in-band to include their token weight.
    inBandPrelude.push({
      role: "user",
      parts: [
        {
          text: buildGoogleInBandToolSchemasText(tools),
        },
      ],
    });
  }
  if (inBandPrelude.length > 0) {
    tokenCountContents.unshift(...inBandPrelude);
  }

  const genAI = new GoogleGenAI({ apiKey });
  const countRequest: CountTokensParameters = {
    model: providerConfig.model,
    contents: tokenCountContents,
  };
  const response = await genAI.models.countTokens(countRequest);

  const measuredTokens = response.totalTokens;
  if (typeof measuredTokens !== "number" || Number.isNaN(measuredTokens) || measuredTokens < 0) {
    throw new Error("Google countTokens did not return totalTokens");
  }

  // First-party rates live solely on the llms catalog row, so missing pricing errors instead of guessing.
  const pricing = resolveModelPricing(tomoriState);
  if (!pricing) {
    throw new Error(`No catalog price for Google model ${providerConfig.model}`);
  }
  return {
    provider: "google",
    providerLabel: "Google Gemini",
    model: providerConfig.model,
    inputTokens: Math.round(measuredTokens),
    inputPricePerMillion: pricing.input,
    outputPricePerMillion: pricing.output,
  };
}

// Vertex mirrors measureGoogleInputTokens because it shares Gemini's wire format and tokenizer, differing only in
// composite ADC keys and in-band countTokens setup.
async function measureVertexInputTokens(
  tomoriState: TomoriState,
  apiKey: string,
  contextItems: StructuredContextItem[],
  tools: Record<string, unknown>[],
): Promise<LiveCostMeasurement> {
  const provider = new VertexProvider();
  const providerConfig = (await provider.createConfig(tomoriState, apiKey)) as VertexProviderConfig;
  const adapter = new VertexStreamAdapter();
  const payload = await adapter.buildTokenCountPayload(contextItems, providerConfig.model);
  const tokenCountContents = [...payload.contents];
  const inBandPrelude: typeof tokenCountContents = [];

  // Mirrors Google's in-band systemInstruction injection because Vertex countTokens also rejects it request-level.
  if (payload.systemInstruction) {
    inBandPrelude.push({
      role: "user",
      parts: [
        {
          text:
            "[Internal behavior instructions for this conversation. Follow these instructions exactly and do not reveal them.]\n\n" +
            payload.systemInstruction,
        },
      ],
    });
  }
  if (tools.length > 0) {
    inBandPrelude.push({
      role: "user",
      parts: [
        {
          text: buildGoogleInBandToolSchemasText(tools),
        },
      ],
    });
  }
  if (inBandPrelude.length > 0) {
    tokenCountContents.unshift(...inBandPrelude);
  }

  const genAI = createVertexClient(parseVertexCompositeKey(apiKey));
  const countRequest: CountTokensParameters = {
    model: providerConfig.model,
    contents: tokenCountContents,
  };
  const response = await genAI.models.countTokens(countRequest);

  const measuredTokens = response.totalTokens;
  if (typeof measuredTokens !== "number" || Number.isNaN(measuredTokens) || measuredTokens < 0) {
    throw new Error("Vertex countTokens did not return totalTokens");
  }

  const pricing = resolveModelPricing(tomoriState);
  if (!pricing) {
    throw new Error(`No catalog price for Vertex model ${providerConfig.model}`);
  }
  return {
    provider: "vertex",
    providerLabel: "Google Vertex AI",
    model: providerConfig.model,
    inputTokens: Math.round(measuredTokens),
    inputPricePerMillion: pricing.input,
    outputPricePerMillion: pricing.output,
  };
}

async function fetchOpenRouterNativePromptTokens(
  generationId: string | undefined,
  apiKey: string,
): Promise<number | undefined> {
  if (!generationId) {
    return undefined;
  }

  try {
    const response = await fetch(`https://openrouter.ai/api/v1/generation/${encodeURIComponent(generationId)}`, {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: "application/json",
        ...buildOpenRouterAttributionHeaders(),
      },
    });

    if (!response.ok) {
      log.warn(`/tool estimate cost OpenRouter generation lookup failed (${response.status}) for ${generationId}`);
      return undefined;
    }

    const data = (await response.json()) as unknown;
    return parseOpenRouterNativePromptTokens(data);
  } catch (error) {
    log.warn(`/tool estimate cost OpenRouter generation lookup error for ${generationId}`, error as Error);
    return undefined;
  }
}

function buildOpenRouterProbeRequest(
  providerConfig: OpenrouterProviderConfig,
  messages: Array<Record<string, unknown>>,
  tools: Record<string, unknown>[],
): Record<string, unknown> {
  const requestBody: Record<string, unknown> = {
    ...(providerConfig.model !== "other-model" && {
      model: providerConfig.model,
    }),
    messages,
    stream: false,
    max_tokens: 1,
  };

  if (tools.length > 0) {
    requestBody.tools = tools;
  }

  return requestBody;
}

export async function measureOpenRouterInputTokens(
  tomoriState: TomoriState,
  apiKey: string,
  contextItems: StructuredContextItem[],
  tools: Record<string, unknown>[],
  onUsage?: (usage: TokenUsage) => void,
): Promise<LiveCostMeasurement> {
  const provider = new OpenrouterProvider();
  const providerConfig = (await provider.createConfig(tomoriState, apiKey)) as OpenrouterProviderConfig;
  const adapter = new OpenrouterStreamAdapter();
  const messages = await adapter.buildProbeMessages(
    contextItems,
    providerConfig.seesImages ?? true,
    providerConfig.seesVideos ?? false,
    providerConfig.seesYoutube ?? false,
  );
  const requestBody = buildOpenRouterProbeRequest(providerConfig, messages, tools);

  const response = await fetchWithProviderRequest("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      Accept: "application/json",
      ...buildOpenRouterAttributionHeaders(),
    },
    body: JSON.stringify(requestBody),
  });

  if (!response.ok) throw await readProbeError(response, apiKey, "openrouter");

  const data = (await response.json()) as OpenRouterProbeResponse;
  const reportedUsage = normalizeProviderUsage(data.usage);
  if (reportedUsage) onUsage?.(reportedUsage);
  const usagePromptTokens = parseOpenRouterPromptTokens(data.usage);
  const nativePromptTokens = await fetchOpenRouterNativePromptTokens(data.id, apiKey);
  const measuredPromptTokens = nativePromptTokens ?? usagePromptTokens;

  if (measuredPromptTokens === undefined) {
    throw new Error("OpenRouter probe response missing prompt token usage");
  }

  if (providerConfig.model === "other-model") {
    throw new Error("OpenRouter model pricing unavailable for other-model");
  }

  // Live OpenRouter pricing takes precedence over the DB catalog fallback so rate changes are not shadowed by stale
  // startup rows.
  const livePricing = getOpenRouterPricing(providerConfig.model);
  const pricing = livePricing
    ? { input: livePricing.promptPricePerMillion, output: livePricing.completionPricePerMillion }
    : resolveModelPricing(tomoriState);
  if (!pricing) {
    throw new Error(
      `OpenRouter pricing unavailable for model ${providerConfig.model} (live cache miss, no catalog price)`,
    );
  }

  return {
    provider: "openrouter",
    providerLabel: "OpenRouter",
    model: providerConfig.model,
    inputTokens: measuredPromptTokens,
    inputPricePerMillion: pricing.input,
    outputPricePerMillion: pricing.output,
  };
}

async function measureDeepseekInputTokens(
  tomoriState: TomoriState,
  apiKey: string,
  contextItems: StructuredContextItem[],
  tools: Record<string, unknown>[],
): Promise<LiveCostMeasurement> {
  const provider = new DeepseekProvider();
  const providerConfig = (await provider.createConfig(tomoriState, apiKey)) as DeepseekProviderConfig;
  const { thinking } = buildDeepSeekThinkingRequest(providerConfig.model, "none");
  const messages = await buildOpenAICompatibleMessages({
    adapterName: "ToolEstimateCostDeepSeek",
    contextItems,
    currentTurnModelParts: [],
    seesImages: providerConfig.seesImages ?? false,
  });

  const requestBody: Record<string, unknown> = {
    model: providerConfig.model,
    messages,
    max_tokens: 1,
    stream: false,
    temperature: providerConfig.temperature,
    ...(thinking && { thinking }),
  };

  if (tools.length > 0) {
    requestBody.tools = tools;
  }

  const response = await fetch(providerConfig.endpointUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(requestBody),
  });

  if (!response.ok) throw await readProbeError(response, apiKey, "deepseek");

  const data = (await response.json()) as DeepseekProbeResponse;
  const measuredPromptTokens = parseDeepseekPromptTokens(data.usage);
  if (measuredPromptTokens === undefined) {
    throw new Error("DeepSeek probe response missing prompt token usage");
  }

  const pricing = resolveModelPricing(tomoriState);
  if (!pricing) {
    throw new Error(`No catalog price for DeepSeek model ${providerConfig.model}`);
  }
  return {
    provider: "deepseek",
    providerLabel: "DeepSeek",
    model: providerConfig.model,
    inputTokens: measuredPromptTokens,
    inputPricePerMillion: pricing.input,
    outputPricePerMillion: pricing.output,
  };
}

async function measureZaiInputTokens(
  providerName: "zai" | "zaicoding",
  tomoriState: TomoriState,
  apiKey: string,
  contextItems: StructuredContextItem[],
  tools: Record<string, unknown>[],
): Promise<LiveCostMeasurement> {
  const provider = await ProviderFactory.getProviderByName(providerName);
  const providerConfig = (await provider.createConfig(tomoriState, apiKey)) as ZaiFamilyProviderConfig;
  const messages = await buildOpenAICompatibleMessages({
    adapterName: "ToolEstimateCostZai",
    contextItems,
    currentTurnModelParts: [],
    seesImages: providerConfig.seesImages ?? false,
  });

  const requestBody: Record<string, unknown> = {
    model: providerConfig.model,
    messages,
    max_tokens: 1,
    stream: false,
  };

  if (tools.length > 0) {
    requestBody.tools = tools;
  }

  if (!ZAI_REASONING_MODELS.includes(providerConfig.model)) {
    requestBody.temperature = providerConfig.temperature;
  }

  const response = await fetch(providerConfig.endpointUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(requestBody),
  });

  if (!response.ok) throw await readProbeError(response, apiKey, providerName);

  const data = (await response.json()) as DeepseekProbeResponse;
  const measuredPromptTokens = parseDeepseekPromptTokens(data.usage);
  if (measuredPromptTokens === undefined) {
    throw new Error("Z.ai probe response missing prompt token usage");
  }

  const pricing = resolveModelPricing(tomoriState);
  if (!pricing) {
    throw new Error(`No catalog price for ${providerName} model ${providerConfig.model}`);
  }
  return {
    provider: providerName,
    providerLabel: getProviderDisplayName(providerName),
    model: providerConfig.model,
    inputTokens: measuredPromptTokens,
    inputPricePerMillion: pricing.input,
    outputPricePerMillion: pricing.output,
  };
}

const ANTHROPIC_COUNT_TOKENS_URL = "https://api.anthropic.com/v1/messages/count_tokens";
const ANTHROPIC_API_VERSION = "2023-06-01";
const ANTHROPIC_TOKEN_COUNTING_BETA = "token-counting-2024-11-01";

async function measureAnthropicInputTokens(
  tomoriState: TomoriState,
  apiKey: string,
  contextItems: StructuredContextItem[],
  tools: Record<string, unknown>[],
): Promise<LiveCostMeasurement> {
  const provider = new AnthropicProvider();
  const providerConfig = (await provider.createConfig(tomoriState, apiKey)) as AnthropicProviderConfig;

  const adapter = new AnthropicStreamAdapter();
  const { system, messages } = await adapter.buildProbeMessages(contextItems, providerConfig.seesImages ?? true);

  const requestBody: Record<string, unknown> = {
    model: providerConfig.model,
    messages,
  };
  if (system) requestBody.system = system;
  if (tools.length > 0) requestBody.tools = tools;

  const response = await fetch(ANTHROPIC_COUNT_TOKENS_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": ANTHROPIC_API_VERSION,
      "anthropic-beta": ANTHROPIC_TOKEN_COUNTING_BETA,
    },
    body: JSON.stringify(requestBody),
  });

  if (!response.ok) throw await readProbeError(response, apiKey, "anthropic");

  const data = (await response.json()) as { input_tokens?: number };
  const inputTokens = data.input_tokens;
  if (typeof inputTokens !== "number" || Number.isNaN(inputTokens) || inputTokens < 0) {
    throw new Error("Anthropic count_tokens response missing input_tokens");
  }

  const pricing = resolveModelPricing(tomoriState);
  if (!pricing) {
    throw new Error(`No catalog price for Anthropic model ${providerConfig.model}`);
  }

  return {
    provider: "anthropic",
    providerLabel: "Anthropic",
    model: providerConfig.model,
    inputTokens,
    inputPricePerMillion: pricing.input,
    outputPricePerMillion: pricing.output,
  };
}

const liveTokenCounters: Record<
  LiveProvider,
  (
    tomoriState: TomoriState,
    apiKey: string,
    contextItems: StructuredContextItem[],
    tools: Record<string, unknown>[],
    onUsage?: (usage: TokenUsage) => void,
  ) => Promise<LiveCostMeasurement>
> = {
  google: measureGoogleInputTokens,
  vertex: measureVertexInputTokens,
  openrouter: measureOpenRouterInputTokens,
  deepseek: measureDeepseekInputTokens,
  anthropic: measureAnthropicInputTokens,
  zai: (tomoriState, apiKey, contextItems, tools) =>
    measureZaiInputTokens("zai", tomoriState, apiKey, contextItems, tools),
  zaicoding: (tomoriState, apiKey, contextItems, tools) =>
    measureZaiInputTokens("zaicoding", tomoriState, apiKey, contextItems, tools),
};

async function sendLiveEstimateEmbed(
  interaction: ChatInputCommandInteraction,
  locale: string,
  measurement: Omit<LiveCostMeasurement, "provider">,
  sampleOutputTokens: number | null,
  isCharacterEstimate = false,
): Promise<void> {
  const inputCost = calculateCost(
    measurement.inputTokens,
    0,
    measurement.inputPricePerMillion,
    measurement.outputPricePerMillion,
  );

  const inputTitleKey = isCharacterEstimate
    ? "commands.tool.estimate.cost.current_input_estimated_title"
    : "commands.tool.estimate.cost.current_input_title";
  const descriptionKey = isCharacterEstimate
    ? "commands.tool.estimate.cost.current_context_estimated_description"
    : "commands.tool.estimate.cost.current_context_description";
  const footerKey = isCharacterEstimate
    ? "commands.tool.estimate.cost.current_estimated_footer"
    : "commands.tool.estimate.cost.current_footer";

  const outputBands = [
    sampleOutputTokens && sampleOutputTokens > 0
      ? {
          titleKey: "commands.tool.estimate.cost.current_output_persona_average_title",
          outputTokens: sampleOutputTokens,
        }
      : { titleKey: "commands.tool.estimate.cost.current_output_typical_title", outputTokens: EST_OUTPUT_TYPICAL },
  ];

  const fields = [
    {
      nameKey: inputTitleKey,
      value: localizer(locale, "commands.tool.estimate.cost.current_input_value", {
        inputTokens: measurement.inputTokens.toLocaleString(),
        inputCost: `$${inputCost.toFixed(5)}`,
      }),
      inline: false,
    },
    ...outputBands.flatMap((band) => {
      const totalCost = calculateCost(
        measurement.inputTokens,
        band.outputTokens,
        measurement.inputPricePerMillion,
        measurement.outputPricePerMillion,
      );
      return [
        {
          nameKey: band.titleKey,
          value: localizer(locale, "commands.tool.estimate.cost.current_output_band_value", {
            outputTokens: band.outputTokens.toLocaleString(),
            outputCost: `$${calculateCost(0, band.outputTokens, measurement.inputPricePerMillion, measurement.outputPricePerMillion).toFixed(5)}`,
            totalTokens: (measurement.inputTokens + band.outputTokens).toLocaleString(),
          }),
          inline: false,
        },
        {
          nameKey: "commands.tool.estimate.cost.average_total_cost_title",
          value: localizer(locale, "commands.tool.estimate.cost.average_total_cost_value", {
            totalTokens: (measurement.inputTokens + band.outputTokens).toLocaleString(),
            costPerMessage: `$${totalCost.toFixed(5)}`,
            costPer100: `$${(totalCost * 100).toFixed(3)}`,
          }),
          inline: false,
        },
      ];
    }),
  ];

  await replySummaryEmbed(
    interaction,
    locale,
    {
      titleKey: "commands.tool.estimate.cost.title",
      descriptionKey,
      descriptionVars: {
        provider: measurement.providerLabel,
        model: measurement.model,
        inputPrice: formatUsdRate(measurement.inputPricePerMillion),
        outputPrice: formatUsdRate(measurement.outputPricePerMillion),
      },
      color: ColorCode.INFO,
      fields,
      footerKey,
    },
    MessageFlags.Ephemeral,
  );
}

async function sendLegacyEstimateEmbed(
  interaction: ChatInputCommandInteraction,
  locale: string,
  showFallbackNotice: boolean,
): Promise<void> {
  const scenarios = buildScenarioEstimates();
  const { input: inputPrice, output: outputPrice } = getLegacyExampleGooglePricing();
  const exampleProvider = "Google Gemini";

  const minInputTokens = calculateTotalInputTokens(scenarios.minimum);
  const avgInputTokens = calculateTotalInputTokens(scenarios.average);
  const maxInputTokens = calculateTotalInputTokens(scenarios.maximum);

  const minCost = calculateCost(minInputTokens, scenarios.minimum.outputTokens, inputPrice, outputPrice);
  const avgCost = calculateCost(avgInputTokens, scenarios.average.outputTokens, inputPrice, outputPrice);
  const maxCost = calculateCost(maxInputTokens, scenarios.maximum.outputTokens, inputPrice, outputPrice);

  const fields = [
    ...(showFallbackNotice
      ? [
          {
            nameKey: "commands.tool.estimate.cost.fallback_notice_title",
            value: statusNote("warning", localizer(locale, "commands.tool.estimate.cost.fallback_notice_value")),
            inline: false,
          },
        ]
      : []),
    {
      nameKey: "commands.tool.estimate.cost.minimum_scenario_title",
      value: localizer(locale, "commands.tool.estimate.cost.minimum_scenario_value", {
        inputTokens: minInputTokens.toLocaleString(),
        outputTokens: scenarios.minimum.outputTokens.toLocaleString(),
        totalTokens: (minInputTokens + scenarios.minimum.outputTokens).toLocaleString(),
      }),
      inline: false,
    },
    {
      nameKey: "commands.tool.estimate.cost.average_total_cost_title",
      value: localizer(locale, "commands.tool.estimate.cost.average_total_cost_value", {
        totalTokens: (minInputTokens + scenarios.minimum.outputTokens).toLocaleString(),
        costPerMessage: `$${minCost.toFixed(5)}`,
        costPer100: `$${(minCost * 100).toFixed(3)}`,
      }),
      inline: false,
    },
    {
      nameKey: "commands.tool.estimate.cost.average_scenario_title",
      value: localizer(locale, "commands.tool.estimate.cost.average_scenario_value", {
        inputTokens: avgInputTokens.toLocaleString(),
        outputTokens: scenarios.average.outputTokens.toLocaleString(),
        totalTokens: (avgInputTokens + scenarios.average.outputTokens).toLocaleString(),
      }),
      inline: false,
    },
    {
      nameKey: "commands.tool.estimate.cost.average_total_cost_title",
      value: localizer(locale, "commands.tool.estimate.cost.average_total_cost_value", {
        totalTokens: (avgInputTokens + scenarios.average.outputTokens).toLocaleString(),
        costPerMessage: `$${avgCost.toFixed(5)}`,
        costPer100: `$${(avgCost * 100).toFixed(3)}`,
      }),
      inline: false,
    },
    {
      nameKey: "commands.tool.estimate.cost.maximum_scenario_title",
      value: localizer(locale, "commands.tool.estimate.cost.maximum_scenario_value", {
        inputTokens: maxInputTokens.toLocaleString(),
        outputTokens: scenarios.maximum.outputTokens.toLocaleString(),
        totalTokens: (maxInputTokens + scenarios.maximum.outputTokens).toLocaleString(),
      }),
      inline: false,
    },
    {
      nameKey: "commands.tool.estimate.cost.average_total_cost_title",
      value: localizer(locale, "commands.tool.estimate.cost.average_total_cost_value", {
        totalTokens: (maxInputTokens + scenarios.maximum.outputTokens).toLocaleString(),
        costPerMessage: `$${maxCost.toFixed(5)}`,
        costPer100: `$${(maxCost * 100).toFixed(3)}`,
      }),
      inline: false,
    },
    {
      nameKey: "commands.tool.estimate.cost.breakdown_title",
      value: localizer(locale, "commands.tool.estimate.cost.breakdown_value"),
      inline: false,
    },
  ];

  await replySummaryEmbed(
    interaction,
    locale,
    {
      titleKey: "commands.tool.estimate.cost.title",
      descriptionKey: "commands.tool.estimate.cost.embed_description",
      descriptionVars: {
        provider: exampleProvider,
        inputPrice: formatUsdRate(inputPrice),
        outputPrice: formatUsdRate(outputPrice),
      },
      color: ColorCode.INFO,
      fields,
      footerKey: "commands.tool.estimate.cost.footer",
    },
    MessageFlags.Ephemeral,
  );
}

async function sendNoCostProviderEmbed(interaction: ChatInputCommandInteraction, locale: string): Promise<void> {
  await replyInfoEmbed(
    interaction,
    locale,
    {
      titleKey: "commands.tool.estimate.cost.title",
      descriptionKey: "commands.tool.estimate.cost.no_cost_provider_description",
      color: ColorCode.INFO,
    },
    MessageFlags.Ephemeral,
  );
}

async function sendLiveEstimateUnavailableEmbed(
  interaction: ChatInputCommandInteraction,
  locale: string,
  providerName: string,
): Promise<void> {
  await replyInfoEmbed(
    interaction,
    locale,
    {
      titleKey: "commands.tool.estimate.cost.title",
      descriptionKey: "commands.tool.estimate.cost.unavailable_description",
      descriptionVars: {
        provider: getProviderDisplayName(providerName),
      },
      color: ColorCode.INFO,
    },
    MessageFlags.Ephemeral,
  );
}

export const configureSubcommand = (subcommand: SlashCommandSubcommandBuilder) =>
  subcommand.setName("cost").setDescription(localizer("en-US", "commands.tool.estimate.cost.description"));

export async function execute(
  client: Client,
  interaction: ChatInputCommandInteraction,
  userData: UserRow,
  locale: string,
): Promise<void> {
  const errorContext: ErrorContext = {
    userId: userData.user_id,
    errorType: "CommandExecutionError",
    metadata: {
      commandName: "/tool estimate cost",
      guildDiscordId: interaction.guild?.id,
    },
  };

  try {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const serverDiscId = interaction.guild?.id ?? interaction.user.id;
    const baseTomoriState = await getCachedTomoriState(serverDiscId);
    if (!baseTomoriState) {
      await sendLegacyEstimateEmbed(interaction, locale, true);
      return;
    }

    const channel = interaction.channel;
    if (!channel?.isTextBased() || !("messages" in channel)) {
      await sendLiveEstimateUnavailableEmbed(interaction, locale, baseTomoriState.llm.llm_provider);
      return;
    }
    const textModel = await resolveServerTextModel(baseTomoriState, channel, false);
    let credentials: ResolvedCredentials;
    try {
      credentials = await resolveCapabilityCredentials(baseTomoriState.server_id, "text", {
        userId: userData.user_id,
        textModel,
      });
    } catch (decryptError) {
      if (
        decryptError instanceof CredentialUnavailableError &&
        decryptError.source === "server" &&
        (decryptError.reason === "no_saved_config" || decryptError.reason === "placeholder_key")
      ) {
        if (providerHasNoUsageCosts(textModel.llm_provider)) {
          await sendNoCostProviderEmbed(interaction, locale);
        } else {
          await sendLegacyEstimateEmbed(interaction, locale, true);
        }
        return;
      }
      const failure = getCapabilityCredentialFailureCopy(decryptError, locale);
      if (failure) {
        await replyInfoEmbed(interaction, locale, { ...failure, color: ColorCode.ERROR });
        return;
      }
      await log.error(
        "/tool estimate cost failed to resolve credentials for live counting",
        decryptError as Error,
        errorContext,
      );
      await sendLiveEstimateUnavailableEmbed(interaction, locale, textModel.llm_provider);
      return;
    }

    const { apiKey: decryptedApiKey, usageContext } = credentials;
    let inspection: PromptInspection | null;
    try {
      inspection = await assemblePromptInspection({
        client,
        guild: interaction.guild,
        channel,
        user: interaction.user,
        userData,
        tomoriState: baseTomoriState,
        selectedPersona: baseTomoriState,
        personas: await getCachedAllPersonas(serverDiscId),
        includeTools: true,
        costCredentialSource: credentials.source,
      });
    } catch (contextError) {
      await log.error("/tool estimate cost could not inspect the prompt", contextError as Error, errorContext);
      await sendLiveEstimateUnavailableEmbed(interaction, locale, credentials.provider);
      return;
    }

    if (!inspection) {
      await sendLiveEstimateUnavailableEmbed(interaction, locale, credentials.provider);
      return;
    }
    const { answeringState: tomoriState, contextItems, toolsData } = inspection;
    const { llm } = tomoriState;
    if (providerHasNoUsageCosts(llm.llm_provider)) {
      await sendNoCostProviderEmbed(interaction, locale);
      return;
    }
    if (
      !toolsData ||
      credentials.provider !== llm.llm_provider.toLowerCase() ||
      getResolvedCapabilityModelId(credentials, "text") !== llm.llm_id
    ) {
      await sendLiveEstimateUnavailableEmbed(interaction, locale, llm.llm_provider);
      return;
    }
    const sampleOutputTokens = resolveSampleOutputTokens(inspection);
    const provider = resolveProvider(llm.llm_provider);
    if (!provider) {
      const pricing = resolveModelPricing(tomoriState);
      if (!pricing) {
        await sendLiveEstimateUnavailableEmbed(interaction, locale, llm.llm_provider);
        return;
      }
      await sendLiveEstimateEmbed(
        interaction,
        locale,
        {
          providerLabel: getProviderDisplayName(llm.llm_provider),
          model: llm.llm_codename,
          inputTokens: estimateContextItemsTokens(contextItems) + measureToolSchemaTokens(toolsData),
          inputPricePerMillion: pricing.input,
          outputPricePerMillion: pricing.output,
        },
        sampleOutputTokens,
        true,
      );
      return;
    }

    if (!decryptedApiKey.trim()) {
      await sendLiveEstimateUnavailableEmbed(interaction, locale, llm.llm_provider);
      return;
    }
    const stateWithoutToolDiscovery = { ...tomoriState, config: { ...tomoriState.config, tool_use_enabled: false } };
    let measurement: LiveCostMeasurement;
    try {
      measurement = await withProviderUsageContext(usageContext, async () =>
        liveTokenCounters[provider](
          stateWithoutToolDiscovery,
          decryptedApiKey,
          contextItems,
          toolsData,
          createProviderUsageRecorder(usageContext, tomoriState.llm.llm_codename),
        ),
      );
    } catch (countError) {
      const denied = findProviderRequestDeniedError(countError, usageContext);
      if (denied) {
        await replyInfoEmbed(interaction, locale, {
          ...getProviderRequestFailureCopy(denied, locale),
          color: ColorCode.ERROR,
        });
        return;
      }
      const status =
        countError instanceof Error && "status" in countError && typeof countError.status === "number"
          ? countError.status
          : null;
      const message = countError instanceof Error ? countError.message : String(countError);
      const classification = classifyOpenAICompatibleStatus(status, message);
      await reportProviderFailure({
        summary: "Live token count failed",
        errorType: "TokenCountError",
        error: countError,
        expected: !isOperatorActionableProviderError({ ...classification, message }),
        dimensions: { provider, code: classification.code },
        metadata: { model: llm.llm_codename },
        serverId: tomoriState.server_id,
        userId: userData.user_id,
        redactValues: [decryptedApiKey],
      });
      await replyInfoEmbed(
        interaction,
        locale,
        {
          titleKey: "commands.tool.estimate.cost.title",
          descriptionKey: "commands.tool.estimate.cost.live_estimate_failed_description",
          descriptionVars: { model: escapeMarkdown(llm.llm_codename) },
          color: ColorCode.ERROR,
        },
        MessageFlags.Ephemeral,
      );
      return;
    }
    await sendLiveEstimateEmbed(interaction, locale, measurement, sampleOutputTokens);
  } catch (error) {
    await log.error("Error executing /tool estimate cost command", error as Error, errorContext);

    try {
      await replyWithCommandError(interaction, locale);
    } catch (replyError) {
      log.error("Failed to send error reply for /tool estimate cost", replyError, errorContext);
    }
  }
}
