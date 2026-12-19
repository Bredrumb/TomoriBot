import { DEFAULT_VOICE_SOURCE_PRIORITY } from "@/constants/speech";
import type { TomoriState } from "@/types/db/schema";
import { safeSelectOptionText } from "@/utils/discord/ui/interactionCore";
import { loadVoiceSampleById } from "@/utils/db/repositories/SpeechRepository";
import {
  resolveVoiceSourceCapabilities,
  supportsVoiceSourceShape,
  isZonosEndpoint,
  isZonosDefaultSpeaker,
  type VoiceSourceTarget,
} from "@/utils/speech/voiceSourceCapabilities";

import {
  speechTargetForSource,
  speechTargetSource,
  type SpeechTargetResult,
  type SpeechTargets,
} from "@/utils/provider/speechEndpointResolver";
import type { ResolvedVoiceSource } from "@/utils/speech/voiceMessageSynthesis";

export { resolveVoiceSourceCapabilities } from "@/utils/speech/voiceSourceCapabilities";

export type VoiceSourceId =
  | "upload"
  | "typed-design"
  | "persona-sample"
  | "preset-sample"
  | "persona-design"
  | "server-voice"
  | "elevenlabs";

type VoiceSourceShape = "clone" | "design" | "server-voice" | "elevenlabs";

// Discord select and radio option limit per field, so labels and descriptions exceeding 100 chars are rejected.
export const VOICE_SOURCE_OPTION_TEXT_LIMIT = 100;

export interface VoiceSourceCandidate {
  id: VoiceSourceId;
  shape: VoiceSourceShape;
  sampleId?: number;
  presetReference?: NonNullable<TomoriState["speech_voice_preset_reference"]>;
  designPrompt?: string;
  voiceId?: string;
  displayText?: string;
}

// Narrowed to only the persona fields read here so tests and callers can pass plain partial objects.
export interface VoiceSourcePersona {
  speech_voice_sample_id?: number | null;
  speech_voice_preset_reference?: TomoriState["speech_voice_preset_reference"];
  speech_voice_design_prompt?: string | null;
  speech_voice_id?: string | null;
  speech_voice_name?: string | null;
  voice_source_priority?: "design" | "clone";
}

export interface VoiceSourceResolutionInput {
  targets: { design: VoiceSourceTarget | null; clone: VoiceSourceTarget | null };
  elevenLabsAvailable?: boolean;
  persona: VoiceSourcePersona;
  personaSampleName?: string | null;
  personaSampleRefText?: string | null;
  uploadFilename?: string | null;
  typedDesignPrompt?: string | null;
}

export function formatVoiceSourceOptionDescription(modePrefix: string, text: string): string {
  const fullPrefix = `${modePrefix} | `;
  return `${fullPrefix}${safeSelectOptionText(text, VOICE_SOURCE_OPTION_TEXT_LIMIT - fullPrefix.length)}`;
}

export function requiresVoiceCloneTranscript(target: VoiceSourceTarget | null): boolean {
  return target !== null && "api_style" in target && target.api_style === "breeze-tts-2";
}

export function resolveVoiceSourceCandidates(input: VoiceSourceResolutionInput): VoiceSourceCandidate[] {
  const { targets, persona } = input;
  const { acceptsCloneShape } = resolveVoiceSourceCapabilities(targets.clone);
  const { acceptsDesignShape } = resolveVoiceSourceCapabilities(targets.design);
  const candidates: VoiceSourceCandidate[] = [];
  const elevenLabsClone =
    targets.clone && "speech_model_id" in targets.clone && targets.clone.provider === "elevenlabs";

  const uploadFilename = input.uploadFilename?.trim() ?? "";
  if (uploadFilename && acceptsCloneShape && !elevenLabsClone) {
    candidates.push({ id: "upload", shape: "clone", displayText: uploadFilename });
  }

  const typedDesignPrompt = input.typedDesignPrompt?.trim() ?? "";
  if (typedDesignPrompt && acceptsDesignShape) {
    candidates.push({ id: "typed-design", shape: "design", designPrompt: typedDesignPrompt });
  }

  const stored: VoiceSourceCandidate[] = [];
  const personaSampleId = persona.speech_voice_sample_id ?? null;
  const zonos = isZonosEndpoint(targets.clone);
  const legacySpeaker = !personaSampleId && isZonosDefaultSpeaker(persona.speech_voice_id);
  if (
    personaSampleId &&
    acceptsCloneShape &&
    (!requiresVoiceCloneTranscript(targets.clone) || input.personaSampleRefText?.trim())
  ) {
    stored.push({
      id: "persona-sample",
      shape: "clone",
      sampleId: personaSampleId,
      displayText: input.personaSampleName?.trim() || undefined,
    });
  }
  const personaDesignPrompt = persona.speech_voice_design_prompt?.trim() ?? "";
  if (personaDesignPrompt && acceptsDesignShape) {
    stored.push({ id: "persona-design", shape: "design", designPrompt: personaDesignPrompt });
  }

  // Gate named voices on style because the same column carries an ElevenLabs voice id on other endpoints.
  const serverVoiceName = persona.speech_voice_id?.trim() ?? "";
  if (
    serverVoiceName &&
    (!zonos || legacySpeaker) &&
    targets.clone &&
    supportsVoiceSourceShape(targets.clone, "server-voice")
  ) {
    stored.push({
      id: "server-voice",
      shape: "server-voice",
      voiceId: serverVoiceName,
      displayText: zonos ? undefined : serverVoiceName,
    });
  }

  const elevenLabsVoiceId = persona.speech_voice_id?.trim() ?? "";
  const elevenLabsVoice: VoiceSourceCandidate | null =
    elevenLabsVoiceId && !isZonosDefaultSpeaker(elevenLabsVoiceId)
      ? {
          id: "elevenlabs",
          shape: "elevenlabs",
          voiceId: elevenLabsVoiceId,
          displayText: persona.speech_voice_name?.trim() || undefined,
        }
      : null;
  const presetReference = acceptsCloneShape && !elevenLabsClone ? persona.speech_voice_preset_reference : null;
  const presetCandidate: VoiceSourceCandidate | null = presetReference
    ? { id: "preset-sample", shape: "clone", presetReference }
    : null;
  const standaloneElevenLabs = !zonos && !elevenLabsClone && elevenLabsVoice && input.elevenLabsAvailable;
  if (presetCandidate && !standaloneElevenLabs) stored.push(presetCandidate);
  const priority = persona.voice_source_priority ?? DEFAULT_VOICE_SOURCE_PRIORITY;
  stored.sort(
    (left, right) =>
      Number((left.shape === "design" ? "design" : "clone") !== priority) -
      Number((right.shape === "design" ? "design" : "clone") !== priority),
  );
  if (elevenLabsClone && elevenLabsVoice) candidates.push(elevenLabsVoice);
  candidates.push(...stored);
  if (standaloneElevenLabs) {
    candidates.push(elevenLabsVoice);
    if (presetCandidate) candidates.push(presetCandidate);
  }

  return candidates;
}

export function selectDefaultVoiceSource(candidates: readonly VoiceSourceCandidate[]): VoiceSourceCandidate | null {
  return candidates[0] ?? null;
}

export async function resolveAutomaticVoiceSource(
  input: VoiceSourceResolutionInput,
): Promise<VoiceSourceCandidate | null> {
  const sampleId = input.persona.speech_voice_sample_id;
  if (!sampleId || !requiresVoiceCloneTranscript(input.targets.clone)) {
    return selectDefaultVoiceSource(resolveVoiceSourceCandidates(input));
  }
  const sample = await loadVoiceSampleById(sampleId);
  return selectDefaultVoiceSource(resolveVoiceSourceCandidates({ ...input, personaSampleRefText: sample?.ref_text }));
}

export async function resolveStoredVoiceSource(
  targets: SpeechTargets,
  persona: VoiceSourcePersona & { persona_id: number },
): Promise<{ target: SpeechTargetResult | undefined; source: ResolvedVoiceSource } | null> {
  const candidate = await resolveAutomaticVoiceSource({
    targets: { design: speechTargetSource(targets.design), clone: speechTargetSource(targets.clone) },
    elevenLabsAvailable: Boolean(targets.elevenLabs),
    persona,
  });
  if (!candidate) return null;
  const source = resolveVoiceCandidateSource(candidate, persona.persona_id);
  return source ? { target: speechTargetForSource(targets, candidate.shape) ?? undefined, source } : null;
}

export function resolveVoiceCandidateSource(
  candidate: VoiceSourceCandidate,
  personaId?: number,
): ResolvedVoiceSource | null {
  if (candidate.shape === "design" && candidate.designPrompt) {
    return {
      kind: "design",
      designPrompt: candidate.designPrompt,
      ...(candidate.id === "persona-design" ? { personaId } : {}),
    };
  }
  if (candidate.id === "preset-sample" && candidate.presetReference) {
    return { kind: "preset-clone", reference: candidate.presetReference };
  }
  if (candidate.shape === "clone" && candidate.sampleId) {
    return { kind: "clone", voiceSampleId: candidate.sampleId };
  }
  if (candidate.shape === "server-voice" && candidate.voiceId) {
    return { kind: "server-voice", voiceName: candidate.voiceId };
  }
  if (candidate.shape === "elevenlabs" && candidate.voiceId) {
    return { kind: "elevenlabs", voiceId: candidate.voiceId };
  }
  return null;
}
