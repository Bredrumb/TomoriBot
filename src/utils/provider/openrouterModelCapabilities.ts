import {
  getOpenRouterCapabilities,
  isOpenRouterCapabilityCacheReady,
  type ModelCapabilities,
} from "@/utils/cache/openrouterCapabilityCache";
import type { TomoriState } from "@/types/db/schema";

export function resolveEffectiveOpenRouterModelCodename(tomoriState: TomoriState): string {
  if (tomoriState.llm.llm_provider !== "openrouter") {
    return tomoriState.llm.llm_codename;
  }

  if (tomoriState.llm.llm_codename === "other-model" && tomoriState.config.other_model_codename) {
    return tomoriState.config.other_model_codename;
  }

  return tomoriState.llm.llm_codename;
}

export function isOpenRouterGeminiModelCodename(modelCodename: string): boolean {
  return modelCodename.toLowerCase().startsWith("google/gemini");
}

export function resolveEffectiveOpenRouterSeesYouTube(tomoriState: TomoriState): boolean {
  if (tomoriState.llm.llm_provider !== "openrouter") {
    return tomoriState.llm.sees_youtube;
  }

  if (tomoriState.llm.sees_youtube) {
    return true;
  }

  return isOpenRouterGeminiModelCodename(resolveEffectiveOpenRouterModelCodename(tomoriState));
}

const OTHER_MODEL_CAPABILITY_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function getCachedOpenRouterModelCapabilities(state: TomoriState): ModelCapabilities | undefined {
  if (state.llm.llm_codename !== "other-model") {
    return isOpenRouterCapabilityCacheReady() ? getOpenRouterCapabilities(state.llm.llm_codename) : undefined;
  }
  const fetchedAt = state.config.other_model_capabilities_fetched_at;
  if (!fetchedAt || Date.now() - fetchedAt.getTime() >= OTHER_MODEL_CAPABILITY_TTL_MS) return undefined;
  return state.config.other_model_capabilities ?? undefined;
}
