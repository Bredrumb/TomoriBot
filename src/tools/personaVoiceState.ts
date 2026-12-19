import type { TomoriState } from "@/types/db/schema";

export function buildPersonaVoiceToolState(persona: TomoriState) {
  return {
    activePersonaHasElevenlabsVoice: Boolean(
      persona.speech_voice_sample_id ||
        persona.speech_voice_preset_reference ||
        persona.speech_voice_design_prompt?.trim() ||
        persona.speech_voice_id?.trim(),
    ),
    activePersonaVoiceDesignPrompt: persona.speech_voice_design_prompt?.trim() || null,
    activePersonaVoiceSampleId: persona.speech_voice_sample_id,
    activePersonaPresetVoiceReference: persona.speech_voice_preset_reference,
    activePersonaVoiceId: persona.speech_voice_id,
    activePersonaVoiceSourcePriority: persona.voice_source_priority,
  };
}
