import type { CustomEndpointRow, SpeechModelRow } from "@/types/db/schema";
import { readSpeechEndpointSettings } from "@/utils/provider/customSpeechEndpointSettings";

export type VoiceSourceTarget =
  | Pick<CustomEndpointRow, "api_style" | "extra_config" | "model_name" | "behavior">
  | SpeechModelRow;

export function isZonosEndpoint(endpoint: VoiceSourceTarget | null | undefined): boolean {
  return (
    !!endpoint &&
    "api_style" in endpoint &&
    endpoint.api_style === "openai-compatible-tts" &&
    (endpoint.behavior?.zonos_model === undefined
      ? endpoint.model_name?.trim() === "zonos3"
      : endpoint.behavior.zonos_model !== null)
  );
}

export function isZonosDefaultSpeaker(id: string | null | undefined): boolean {
  return /^default_[a-f0-9]{16}$/.test(id ?? "");
}

const zonosMoodAxes = new Map<string, [valence: number, arousal: number]>([
  ["excited", [3.2, 3.2]],
  ["happy", [3.2, 1.6]],
  ["calm", [1.6, -2.4]],
  ["sad", [-3.2, -2.4]],
  ["angry", [-3.2, 3.2]],
]);

export const ZONOS_MOODS = [...zonosMoodAxes.keys()];

export function supportsZonosMoodSteering(endpoint: VoiceSourceTarget | null | undefined): boolean {
  return Boolean(
    endpoint && "api_style" in endpoint && isZonosEndpoint(endpoint) && endpoint.behavior?.zonos_mood_steering,
  );
}

export function zonosMoodControls(endpoint: VoiceSourceTarget, direction?: string) {
  const axes = direction && supportsZonosMoodSteering(endpoint) && zonosMoodAxes.get(direction.trim().toLowerCase());
  return axes ? { "mood.valence": axes[0], "mood.arousal": axes[1] } : undefined;
}

export type VoiceSourceMode = "design" | "clone";

export function supportsSpeechMode(endpoint: VoiceSourceTarget, mode: VoiceSourceMode): boolean {
  const capabilities = resolveVoiceSourceCapabilities(endpoint);
  return mode === "design"
    ? capabilities.acceptsDesignShape
    : capabilities.acceptsCloneShape || ("api_style" in endpoint && endpoint.api_style === "openai-compatible-tts");
}

export function supportsVoiceSourceShape(
  target: VoiceSourceTarget,
  shape: "design" | "clone" | "clone-buffer" | "server-voice",
): boolean {
  if (shape === "server-voice") return "api_style" in target && target.api_style === "openai-compatible-tts";
  const capabilities = resolveVoiceSourceCapabilities(target);
  return shape === "design" ? capabilities.acceptsDesignShape : capabilities.acceptsCloneShape;
}

export interface VoiceSourceCapabilities {
  acceptsCloneShape: boolean;
  acceptsDesignShape: boolean;
  cloneInstructionsAvailable: boolean;
}

function getVoiceMode(
  endpoint: Pick<CustomEndpointRow, "api_style" | "extra_config"> | null | undefined,
): "clone" | "voice-design" | "auto" {
  const rawMode = endpoint?.extra_config.voice_mode;
  return rawMode === "voice-design" || rawMode === "auto" ? rawMode : "clone";
}

export function resolveVoiceSourceCapabilities(
  endpoint: VoiceSourceTarget | null | undefined,
): VoiceSourceCapabilities {
  if (endpoint && "speech_model_id" in endpoint) {
    return {
      acceptsCloneShape: endpoint.voice_mode !== "design",
      acceptsDesignShape: endpoint.voice_mode !== "clone",
      cloneInstructionsAvailable: endpoint.voice_mode !== "design" && endpoint.provider !== "elevenlabs",
    };
  }
  if (isZonosEndpoint(endpoint)) {
    return {
      acceptsCloneShape: true,
      acceptsDesignShape: false,
      cloneInstructionsAvailable: supportsZonosMoodSteering(endpoint),
    };
  }
  if (endpoint?.api_style !== "tts-clone" && endpoint?.api_style !== "breeze-tts-2") {
    return { acceptsCloneShape: false, acceptsDesignShape: false, cloneInstructionsAvailable: false };
  }

  const breeze = endpoint.api_style === "breeze-tts-2";
  const mode = breeze ? readSpeechEndpointSettings(endpoint).voiceMode : getVoiceMode(endpoint);
  const acceptsCloneShape = mode === "clone" || mode === "auto";
  const acceptsDesignShape = mode === "voice-design" || mode === "auto";
  return {
    acceptsCloneShape,
    acceptsDesignShape,
    cloneInstructionsAvailable: acceptsCloneShape && (breeze || endpoint.extra_config.supports_instruct === true),
  };
}
