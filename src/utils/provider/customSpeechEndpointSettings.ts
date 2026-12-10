import type { CustomEndpointRow } from "@/types/db/schema";

export const SPEECH_VOICE_MODES = ["clone", "voice-design", "auto"] as const;
export const SPEECH_SCRIPT_MARKUPS = ["plain", "bracket-tags", "irodori-v5", "emoji"] as const;

type SpeechVoiceMode = (typeof SPEECH_VOICE_MODES)[number];
type SpeechScriptMarkup = (typeof SPEECH_SCRIPT_MARKUPS)[number];

export interface SpeechEndpointSettings {
  voiceMode: SpeechVoiceMode;
  scriptMarkup: SpeechScriptMarkup;
  supportsInstruct: boolean;
}

// Local tts-clone servers speak bracket tags aloud, so endpoints default to plain markup.
const DEFAULT_SPEECH_ENDPOINT_SETTINGS: SpeechEndpointSettings = {
  voiceMode: "clone",
  scriptMarkup: "plain",
  supportsInstruct: false,
};

export function getDefaultSpeechEndpointSettings(): SpeechEndpointSettings {
  return { ...DEFAULT_SPEECH_ENDPOINT_SETTINGS };
}

function readVoiceMode(value: unknown, fallback: SpeechVoiceMode): SpeechVoiceMode {
  const candidate = typeof value === "string" ? value.trim().toLowerCase() : "";
  return SPEECH_VOICE_MODES.find((mode) => mode === candidate) ?? fallback;
}

function readScriptMarkup(value: unknown, fallback: SpeechScriptMarkup): SpeechScriptMarkup {
  const candidate = typeof value === "string" ? value.trim().toLowerCase() : "";
  return SPEECH_SCRIPT_MARKUPS.find((markup) => markup === candidate) ?? fallback;
}

export function readSpeechEndpointSettings(endpoint: Pick<CustomEndpointRow, "extra_config">): SpeechEndpointSettings {
  const extraConfig = endpoint.extra_config as Record<string, unknown>;
  const voiceMode = readVoiceMode(extraConfig.voice_mode, DEFAULT_SPEECH_ENDPOINT_SETTINGS.voiceMode);

  return {
    voiceMode,
    scriptMarkup: readScriptMarkup(extraConfig.script_markup, DEFAULT_SPEECH_ENDPOINT_SETTINGS.scriptMarkup),
    supportsInstruct: deriveSupportsInstruct(voiceMode, extraConfig.supports_instruct === true),
  };
}

// VoiceDesign and Auto always send the voice prompt as an instruct field, so they imply instruct support regardless
// of explicitlySelected.
function deriveSupportsInstruct(voiceMode: SpeechVoiceMode, explicitlySelected: boolean): boolean {
  return voiceMode === "voice-design" || voiceMode === "auto" || explicitlySelected;
}

export function speechEndpointSettingsFromSubmittedValues(
  submittedVoiceMode: string | undefined,
  submittedScriptMarkup: string | undefined,
  submittedInstructValues: string[] | undefined,
): SpeechEndpointSettings {
  const voiceMode = readVoiceMode(submittedVoiceMode, DEFAULT_SPEECH_ENDPOINT_SETTINGS.voiceMode);

  return {
    voiceMode,
    scriptMarkup: readScriptMarkup(submittedScriptMarkup, DEFAULT_SPEECH_ENDPOINT_SETTINGS.scriptMarkup),
    supportsInstruct: deriveSupportsInstruct(
      voiceMode,
      submittedInstructValues?.includes("supports-instruct") ?? false,
    ),
  };
}
