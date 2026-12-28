import { ThinkingLevel, type ThinkingConfig } from "@google/genai";
import { toDeepseekApiModelName } from "@/providers/deepseek/deepseekShared";
import { toZaiApiModelName } from "@/providers/zai/zaiShared";
import {
  getOpenRouterMinimumReasoningEffort,
  type OpenRouterReasoningEffort,
} from "@/utils/cache/openrouterCapabilityCache";
import {
  DEFAULT_THINKING_LEVEL,
  THINKING_LEVEL_LOCALIZER_KEYS,
  type ThinkingLevelValue,
  isThinkingLevelValue,
} from "@/constants/thinkingLevels";

const DEFAULT_LOW_BUDGET_TOKENS = 1024;
const DEFAULT_MEDIUM_BUDGET_TOKENS = 4096;
const DEFAULT_HIGH_BUDGET_TOKENS = 8192;
const GOOGLE_GEMINI_25_PRO_MIN_BUDGET = 128;
const GOOGLE_GEMINI_25_FLASH_LITE_MIN_BUDGET = 512;

export interface AnthropicThinkingRequest {
  thinking?: {
    type: "adaptive" | "disabled" | "between_tools";
  };
  output_config?: {
    effort: "low" | "medium" | "high" | "xhigh" | "max";
  };
  omitSampling: boolean;
}

export interface OpenRouterReasoningRequest {
  reasoning?: {
    effort: OpenRouterReasoningEffort;
  };
}

interface ThinkingModeRequest {
  thinking?: {
    type: "enabled" | "disabled";
  };
  omitSampling: boolean;
}

export interface DeepSeekThinkingRequest extends ThinkingModeRequest {
  reasoning_effort?: "low" | "medium" | "high" | "max";
}

export interface CustomThinkingRequest {
  think?: boolean;
  reasoning_effort?: "none" | "low" | "medium" | "high" | "xhigh";
}

export interface NvidiaThinkingRequest {
  chat_template_kwargs?: {
    enable_thinking: boolean;
    thinking: boolean;
  };
  reasoning_effort?: "low" | "medium" | "high";
}

type ProviderEffortLevel = "low" | "medium" | "high";
type ProviderReasoningEffortLevel = "none" | ProviderEffortLevel | "xhigh";

function getLevelBudget(level: Exclude<ThinkingLevelValue, "auto" | "none">): number {
  switch (level) {
    case "minimal":
      return 1;
    case "low":
      return DEFAULT_LOW_BUDGET_TOKENS;
    case "medium":
      return DEFAULT_MEDIUM_BUDGET_TOKENS;
    case "high":
    case "xhigh":
      return DEFAULT_HIGH_BUDGET_TOKENS;
  }
}

function normalizeModel(model: string): string {
  return model.trim().toLowerCase();
}

function isGemini25Model(model: string): boolean {
  return normalizeModel(model).startsWith("gemini-2.5");
}

function isGemini3FamilyModel(model: string): boolean {
  const normalized = normalizeModel(model);
  return normalized.startsWith("gemini-3") || normalized.startsWith("gemini-3.1");
}

function isGeminiFlashLiteModel(model: string): boolean {
  return normalizeModel(model).includes("flash-lite");
}

function isGeminiProModel(model: string): boolean {
  return normalizeModel(model).includes("pro");
}

// Allow-list MINIMAL only for confirmed Gemini 3 Flash releases because Pro and 3.7+ reject it with 400 unlike LOW.
const GEMINI_MINIMAL_THINKING_PREFIXES = [
  "gemini-3-flash",
  "gemini-3.1-flash-lite",
  "gemini-3.5-flash",
  "gemini-3.6-flash",
];

function supportsGeminiMinimalThinking(model: string): boolean {
  const normalized = normalizeModel(model);
  return GEMINI_MINIMAL_THINKING_PREFIXES.some((prefix) => normalized.startsWith(prefix));
}

interface AnthropicThinkingProfile {
  // Null sentinel means the model always thinks, so "none" falls back to low effort instead of disabling thinking.
  off: "disabled" | "between_tools" | null;
  // API rejects top_p or non-1 temperature with 400 even when thinking is off, so sampling must stay omitted.
  samplingLocked: boolean;
  extraHighEffort: "xhigh" | "max";
}

// Live-verified profiles ordered longest-prefix-first so unlisted releases fall back safely without 400s from
// mismatched switches or sampling fields.
const ANTHROPIC_THINKING_PROFILES: ReadonlyArray<readonly [prefix: string, profile: AnthropicThinkingProfile]> = [
  ["claude-fable-", { off: null, samplingLocked: true, extraHighEffort: "xhigh" }],
  ["claude-opus-5-6", { off: null, samplingLocked: true, extraHighEffort: "xhigh" }],
  ["claude-sonnet-5-6", { off: null, samplingLocked: true, extraHighEffort: "xhigh" }],
  ["claude-opus-5-5", { off: null, samplingLocked: true, extraHighEffort: "xhigh" }],
  ["claude-sonnet-5-5", { off: "between_tools", samplingLocked: true, extraHighEffort: "xhigh" }],
  ["claude-haiku-5-5", { off: "disabled", samplingLocked: true, extraHighEffort: "xhigh" }],
  ["claude-opus-5", { off: "disabled", samplingLocked: true, extraHighEffort: "xhigh" }],
  ["claude-sonnet-5", { off: "disabled", samplingLocked: true, extraHighEffort: "xhigh" }],
  ["claude-opus-4-8", { off: "disabled", samplingLocked: true, extraHighEffort: "xhigh" }],
  ["claude-opus-4-7", { off: "disabled", samplingLocked: true, extraHighEffort: "xhigh" }],
  ["claude-opus-4-6", { off: "disabled", samplingLocked: false, extraHighEffort: "max" }],
  ["claude-sonnet-4-6", { off: "disabled", samplingLocked: false, extraHighEffort: "max" }],
  ["claude-mythos-preview", { off: "disabled", samplingLocked: false, extraHighEffort: "max" }],
];

function resolveAnthropicThinkingProfile(model: string): AnthropicThinkingProfile | undefined {
  const normalized = normalizeModel(model);
  return ANTHROPIC_THINKING_PROFILES.find(([prefix]) => normalized.startsWith(prefix))?.[1];
}

// API names (after `toDeepseekApiModelName`) that accept the `thinking` switch.
const DEEPSEEK_THINKING_TOGGLE_MODELS = new Set(["deepseek-flash", "deepseek-v4-pro"]);
const ZAI_MANDATORY_REASONING_MODELS = new Set(["glm-5.3", "glm-5.3-flash", "glm-5.3-flashx", "glm-5.4"]);

function looksLikeOllamaEndpoint(endpointUrl: string): boolean {
  try {
    const { hostname, port } = new URL(endpointUrl);
    const normalizedHost = hostname.toLowerCase();
    return normalizedHost.includes("ollama") || port === "11434";
  } catch {
    return endpointUrl.toLowerCase().includes("ollama");
  }
}

function toProviderEffortLevel(level: Exclude<ThinkingLevelValue, "auto" | "none">): ProviderEffortLevel {
  if (level === "minimal") {
    return "low";
  }
  return level === "xhigh" ? "high" : level;
}

function toProviderReasoningEffortLevel(level: Exclude<ThinkingLevelValue, "auto">): ProviderReasoningEffortLevel {
  return level === "none" || level === "xhigh" ? level : toProviderEffortLevel(level);
}

function resolveConfiguredThinkingLevel(value: string | null | undefined): ThinkingLevelValue {
  return value && isThinkingLevelValue(value) ? value : DEFAULT_THINKING_LEVEL;
}

function resolveEffectiveThinkingLevel(
  configuredLevel: string | null | undefined,
  forceReason?: boolean,
): ThinkingLevelValue {
  const resolved = resolveConfiguredThinkingLevel(configuredLevel);
  if (forceReason && (resolved === "auto" || resolved === "none")) {
    return "high";
  }
  return resolved;
}

export function getThinkingLevelLocalizerKey(value: string | null | undefined): string {
  return THINKING_LEVEL_LOCALIZER_KEYS[resolveConfiguredThinkingLevel(value)];
}

export function buildGoogleThinkingConfig(
  model: string,
  configuredLevel: string | null | undefined,
  forceReason?: boolean,
): ThinkingConfig | undefined {
  const effectiveLevel = resolveEffectiveThinkingLevel(configuredLevel, forceReason);

  if (isGemini25Model(model)) {
    if (effectiveLevel === "auto") {
      return { thinkingBudget: -1 };
    }

    if (effectiveLevel === "none") {
      if (isGeminiProModel(model)) {
        return { thinkingBudget: GOOGLE_GEMINI_25_PRO_MIN_BUDGET };
      }
      return { thinkingBudget: 0 };
    }

    const requestedBudget = getLevelBudget(effectiveLevel);
    const minimumBudget = isGeminiProModel(model)
      ? GOOGLE_GEMINI_25_PRO_MIN_BUDGET
      : isGeminiFlashLiteModel(model)
        ? GOOGLE_GEMINI_25_FLASH_LITE_MIN_BUDGET
        : 1;

    return {
      thinkingBudget: Math.max(requestedBudget, minimumBudget),
    };
  }

  if (!isGemini3FamilyModel(model)) {
    return undefined;
  }

  if (effectiveLevel === "auto") {
    return undefined;
  }

  if (effectiveLevel === "none" || effectiveLevel === "minimal") {
    return {
      thinkingLevel: supportsGeminiMinimalThinking(model) ? ThinkingLevel.MINIMAL : ThinkingLevel.LOW,
    };
  }

  if (effectiveLevel === "low") {
    return { thinkingLevel: ThinkingLevel.LOW };
  }

  if (effectiveLevel === "medium") {
    return { thinkingLevel: ThinkingLevel.MEDIUM };
  }

  return { thinkingLevel: ThinkingLevel.HIGH };
}

export function serializeGoogleThinkingConfig(thinkingConfig?: ThinkingConfig): Record<string, unknown> | undefined {
  if (!thinkingConfig) {
    return undefined;
  }

  const out: Record<string, unknown> = {};
  if (thinkingConfig.thinkingBudget !== undefined) {
    out.thinking_budget = thinkingConfig.thinkingBudget;
  }
  if (thinkingConfig.thinkingLevel !== undefined) {
    out.thinking_level = thinkingConfig.thinkingLevel;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function buildAnthropicThinkingRequest(
  model: string,
  configuredLevel: string | null | undefined,
  forceReason?: boolean,
): AnthropicThinkingRequest {
  const effectiveLevel = resolveEffectiveThinkingLevel(configuredLevel, forceReason);
  const profile = resolveAnthropicThinkingProfile(model);
  if (!profile) {
    return { omitSampling: false };
  }

  if (effectiveLevel === "none") {
    if (profile.off === null) {
      return {
        thinking: { type: "adaptive" },
        output_config: { effort: "low" },
        omitSampling: true,
      };
    }
    return {
      thinking: { type: profile.off },
      omitSampling: profile.samplingLocked,
    };
  }

  if (effectiveLevel === "auto") {
    return {
      thinking: { type: "adaptive" },
      omitSampling: true,
    };
  }

  return {
    thinking: { type: "adaptive" },
    output_config: {
      effort: effectiveLevel === "xhigh" ? profile.extraHighEffort : toProviderEffortLevel(effectiveLevel),
    },
    omitSampling: true,
  };
}

export function buildOpenRouterReasoningRequest(
  model: string,
  configuredLevel: string | null | undefined,
  forceReason?: boolean,
): OpenRouterReasoningRequest {
  const effectiveLevel = resolveEffectiveThinkingLevel(configuredLevel, forceReason);
  if (effectiveLevel === "auto") {
    return {};
  }

  const effort =
    effectiveLevel === "none"
      ? getOpenRouterMinimumReasoningEffort(model)
      : toProviderReasoningEffortLevel(effectiveLevel);
  return effort ? { reasoning: { effort } } : {};
}

export function buildDeepSeekThinkingRequest(
  model: string,
  configuredLevel: string | null | undefined,
  forceReason?: boolean,
): DeepSeekThinkingRequest {
  const effectiveLevel = resolveEffectiveThinkingLevel(configuredLevel, forceReason);
  const apiModel = normalizeModel(toDeepseekApiModelName(model));
  if (!DEEPSEEK_THINKING_TOGGLE_MODELS.has(apiModel) || effectiveLevel === "auto") {
    return { omitSampling: false };
  }

  // V4 models think at high effort when the switch is omitted, so `none` has to send it.
  if (effectiveLevel === "none") {
    return {
      thinking: { type: "disabled" },
      omitSampling: false,
    };
  }

  // DeepSeek maps native xhigh to high, so the extra-high setting must request max.
  return {
    thinking: { type: "enabled" },
    reasoning_effort: effectiveLevel === "xhigh" ? "max" : toProviderEffortLevel(effectiveLevel),
    omitSampling: true,
  };
}

export function applyZaiThinkingRequest(
  body: Record<string, unknown>,
  model: string,
  configuredLevel: string | null | undefined,
  forceReason?: boolean,
): void {
  const effectiveLevel = resolveEffectiveThinkingLevel(configuredLevel, forceReason);
  if (effectiveLevel === "auto") return;

  if (effectiveLevel === "none") {
    if (!ZAI_MANDATORY_REASONING_MODELS.has(normalizeModel(toZaiApiModelName(model)))) {
      body.thinking = { type: "disabled" };
      return;
    }
    body.reasoning_effort = "low";
  }
  body.thinking = { type: "enabled" };
  delete body.temperature;
  delete body.top_p;
  delete body.presence_penalty;
  delete body.frequency_penalty;
}

export function buildCustomThinkingRequest(
  endpointUrl: string | null | undefined,
  configuredLevel: string | null | undefined,
  forceReason?: boolean,
): CustomThinkingRequest {
  const effectiveLevel = resolveEffectiveThinkingLevel(configuredLevel, forceReason);
  if (effectiveLevel === "auto") {
    return {};
  }

  if (effectiveLevel !== "none" && endpointUrl && looksLikeOllamaEndpoint(endpointUrl)) {
    return { think: true };
  }

  return { reasoning_effort: toProviderReasoningEffortLevel(effectiveLevel) };
}

// NIM serves multiple families on one endpoint, so all switches are sent together, "none" maps to "low" to avoid
// 400s, and rejected reasoning_budget is omitted.
export function buildNvidiaThinkingRequest(
  configuredLevel: string | null | undefined,
  forceReason?: boolean,
): NvidiaThinkingRequest {
  const effectiveLevel = resolveEffectiveThinkingLevel(configuredLevel, forceReason);
  if (effectiveLevel === "auto") {
    return {};
  }

  if (effectiveLevel === "none") {
    return {
      chat_template_kwargs: { enable_thinking: false, thinking: false },
      reasoning_effort: "low",
    };
  }

  return {
    chat_template_kwargs: { enable_thinking: true, thinking: true },
    reasoning_effort: toProviderEffortLevel(effectiveLevel),
  };
}

export function getNovelAiThinkingDirective(
  configuredLevel: string | null | undefined,
  forceReason?: boolean,
  thinkingByDefault = true,
): "<think></think>" | "/nothink" {
  const effectiveLevel = resolveEffectiveThinkingLevel(configuredLevel, forceReason);
  if (effectiveLevel === "none") {
    return "/nothink";
  }
  if (effectiveLevel === "auto") {
    return thinkingByDefault ? "<think></think>" : "/nothink";
  }
  return "<think></think>";
}
