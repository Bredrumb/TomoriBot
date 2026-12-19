import { DEFAULT_VOICE_SOURCE_PRIORITY } from "@/constants/speech";
import { hasLiveCredential } from "@/providers/google/geminiLive";
import { isZonosEndpoint } from "@/utils/speech/voiceSourceCapabilities";
import type { CustomEndpointRow, SpeechModelRow } from "@/types/db/schema";
import { isSupporterBillingEnabled } from "@/modules/supporter-billing/config";
import { resolveEnvironment } from "@/types/config";
import { resolveVoiceSourceCandidates } from "@/utils/speech/voiceSourceResolution";
import type { CustomEndpointApiStyle, TomoriState, VoiceSampleRow } from "@/types/db/schema";
import {
  loadActiveEndpoint,
  loadHostedSpeechSelection,
  loadVoiceSamples,
} from "@/utils/db/repositories/SpeechRepository";
import { resolveRegisteredElevenLabsTarget } from "@/utils/provider/speechEndpointResolver";
import { log } from "@/utils/misc/logger";

export interface ConfigPersonaVoiceCapabilityView {
  apiStyle: CustomEndpointApiStyle | null;
  assignable: boolean;
  supportsVoiceDesign: boolean;
}

type ConfigPersonaVoiceSampleView = Pick<VoiceSampleRow, "sample_id" | "name" | "ref_text" | "duration_ms">;

export interface ConfigPersonaVoiceView {
  capability: ConfigPersonaVoiceCapabilityView;
  samples: ConfigPersonaVoiceSampleView[];
  liveVoiceAvailable: boolean | null;
  elevenLabsAvailable?: boolean;
  effectiveSource?: "design" | "clone" | null;
  effectiveTarget?: string | null;
  zonos?: boolean;
  hasTargets?: boolean;
  preferredUnavailableReason?: "target" | "input";
}

export interface ConfigPersonaVoiceResolverDependencies {
  loadActiveEndpoint: (
    serverId: number,
    capability: "design" | "clone",
  ) => Promise<CustomEndpointRow | SpeechModelRow | null>;
}

export interface ConfigPersonaVoiceLoaderDependencies extends ConfigPersonaVoiceResolverDependencies {
  hasLiveCredential: (serverId: number, userId: number) => Promise<boolean>;
  hasRegisteredElevenLabs?: (serverId: number) => Promise<boolean>;
  loadVoiceSamples: (serverId: number) => Promise<VoiceSampleRow[]>;
}

const defaultResolverDependencies: ConfigPersonaVoiceResolverDependencies = {
  loadActiveEndpoint: async (serverId, capability) =>
    (await loadHostedSpeechSelection(serverId, capability, undefined, isSupporterBillingEnabled(resolveEnvironment())))
      ?.model ?? (await loadActiveEndpoint(serverId, capability)),
};

const defaultLoaderDependencies: ConfigPersonaVoiceLoaderDependencies = {
  ...defaultResolverDependencies,
  hasLiveCredential,
  hasRegisteredElevenLabs: async (serverId) =>
    Boolean(await resolveRegisteredElevenLabsTarget({ kind: "server", ownerId: serverId })),
  loadVoiceSamples,
};

function unavailableCapability(): ConfigPersonaVoiceCapabilityView {
  return {
    apiStyle: null,
    assignable: false,
    supportsVoiceDesign: true,
  };
}

export async function resolveActiveSpeechCapability(
  serverId: number,
  deps: ConfigPersonaVoiceResolverDependencies = defaultResolverDependencies,
): Promise<ConfigPersonaVoiceCapabilityView> {
  let endpoint: CustomEndpointRow | SpeechModelRow | null;
  try {
    endpoint = await deps.loadActiveEndpoint(serverId, "clone");
  } catch {
    log.warn(`[PersonaVoice] Failed to resolve speech capability for server ${serverId}`);
    return unavailableCapability();
  }

  if (endpoint) {
    const apiStyle = "api_style" in endpoint ? endpoint.api_style : "tts-clone";
    return {
      apiStyle,
      assignable: true,
      supportsVoiceDesign: true,
    };
  }

  return unavailableCapability();
}

function projectVoiceSample(sample: VoiceSampleRow): ConfigPersonaVoiceSampleView {
  return {
    sample_id: sample.sample_id,
    name: sample.name,
    ref_text: sample.ref_text,
    duration_ms: sample.duration_ms,
  };
}

export async function loadConfigPersonaVoiceView(
  state: TomoriState,
  userId: number,
  deps: ConfigPersonaVoiceLoaderDependencies = defaultLoaderDependencies,
): Promise<ConfigPersonaVoiceView> {
  const capability = await resolveActiveSpeechCapability(state.server_id, deps);
  const [design, clone, liveVoiceAvailable] = await Promise.all([
    deps.loadActiveEndpoint(state.server_id, "design"),
    deps.loadActiveEndpoint(state.server_id, "clone"),
    deps.hasLiveCredential(state.server_id, userId).catch(() => {
      log.warn(`[PersonaVoice] Failed to check Gemini Live credentials for server ${state.server_id}`);
      return null;
    }),
  ]);
  const elevenLabsAvailable =
    (clone !== null && "speech_model_id" in clone && clone.provider === "elevenlabs") ||
    (await deps.hasRegisteredElevenLabs?.(state.server_id)) === true;
  const zonos = isZonosEndpoint(clone);
  let samples: VoiceSampleRow[] = [];
  try {
    samples = await deps.loadVoiceSamples(state.server_id);
  } catch {
    log.warn(`[PersonaVoice] Failed to load voice samples for server ${state.server_id}`);
  }
  const source = resolveVoiceSourceCandidates({
    elevenLabsAvailable,
    targets: { design, clone },
    persona: state,
    personaSampleRefText: samples.find((sample) => sample.sample_id === state.speech_voice_sample_id)?.ref_text,
  })[0];
  const effectiveSource = source ? (source.shape === "design" ? "design" : "clone") : null;
  const effectiveTarget = !effectiveSource
    ? null
    : effectiveSource === "design"
      ? design && "speech_model_id" in design
        ? design.codename
        : design?.label
      : source?.id === "elevenlabs"
        ? "ElevenLabs"
        : clone && "speech_model_id" in clone
          ? clone.codename
          : clone?.label;
  const priority = state.voice_source_priority ?? DEFAULT_VOICE_SOURCE_PRIORITY;
  const preferredTarget = priority === "design" ? design : clone;
  const hasTargets = Boolean(design || clone || elevenLabsAvailable);
  const preferredUnavailableReason = preferredTarget ? ("input" as const) : ("target" as const);
  return {
    capability,
    liveVoiceAvailable,
    elevenLabsAvailable,
    samples: samples.map(projectVoiceSample),
    effectiveSource,
    zonos,
    effectiveTarget,
    hasTargets,
    preferredUnavailableReason,
  };
}
