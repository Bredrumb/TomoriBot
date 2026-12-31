import type { ToolAssemblyState, ToolAvailabilityLlmState } from "@/types/tool/interfaces";
import { getOpenRouterCapabilities, isOpenRouterCapabilityCacheReady } from "@/utils/cache/openrouterCapabilityCache";
import { providerUsesApiFamily } from "@/utils/provider/providerInfoRegistry";

export function resolveEffectiveMediaCapabilities(provider: string, llm: ToolAvailabilityLlmState) {
  const baseCapabilities = {
    seesImages: llm.sees_images,
    seesVideos: llm.sees_videos && !providerUsesApiFamily(provider, "openai-compatible"),
  };

  if (provider !== "openrouter" || llm.llm_codename === "other-model" || !isOpenRouterCapabilityCacheReady()) {
    return baseCapabilities;
  }

  const apiCapabilities = getOpenRouterCapabilities(llm.llm_codename);
  if (!apiCapabilities) {
    return baseCapabilities;
  }

  return {
    seesImages: apiCapabilities.seesImages,
    seesVideos: apiCapabilities.seesVideos,
  };
}

export function motionViewerRoute(provider: string, state: Pick<ToolAssemblyState, "llm" | "vision_llm">) {
  if (resolveEffectiveMediaCapabilities(provider, state.llm).seesImages) return "direct";
  return state.vision_llm?.sees_images ? "vision" : null;
}
