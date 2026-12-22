import type { CustomEndpointApiStyle, CustomEndpointRow } from "@/types/db/schema";

export const SPEECH_VOICE_MODES = ["clone", "voice-design", "auto"] as const;
export const SPEECH_SCRIPT_MARKUPS = ["plain", "bracket-tags", "paired-tags", "emoji"] as const;

type SpeechVoiceMode = (typeof SPEECH_VOICE_MODES)[number];
export type SpeechScriptMarkup = (typeof SPEECH_SCRIPT_MARKUPS)[number];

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

export function getDefaultSpeechEndpointSettings(apiStyle?: CustomEndpointApiStyle): SpeechEndpointSettings {
  return apiStyle === "breeze-tts-2"
    ? { voiceMode: "auto", scriptMarkup: "bracket-tags", supportsInstruct: true }
    : { ...DEFAULT_SPEECH_ENDPOINT_SETTINGS };
}

function readVoiceMode(value: unknown, fallback: SpeechVoiceMode): SpeechVoiceMode {
  const candidate = typeof value === "string" ? value.trim().toLowerCase() : "";
  return SPEECH_VOICE_MODES.find((mode) => mode === candidate) ?? fallback;
}

function readScriptMarkup(value: unknown, fallback: SpeechScriptMarkup): SpeechScriptMarkup {
  const candidate = typeof value === "string" ? value.trim().toLowerCase() : "";
  return SPEECH_SCRIPT_MARKUPS.find((markup) => markup === candidate) ?? fallback;
}

export function readSpeechEndpointSettings(
  endpoint: Pick<CustomEndpointRow, "extra_config"> & Partial<Pick<CustomEndpointRow, "api_style">>,
): SpeechEndpointSettings {
  const extraConfig = endpoint.extra_config as Record<string, unknown>;
  if (endpoint.api_style === "breeze-tts-2") {
    const defaults = getDefaultSpeechEndpointSettings(endpoint.api_style);
    return { ...defaults, voiceMode: readVoiceMode(extraConfig.voice_mode, defaults.voiceMode) };
  }
  const voiceMode = readVoiceMode(extraConfig.voice_mode, DEFAULT_SPEECH_ENDPOINT_SETTINGS.voiceMode);

  return {
    voiceMode,
    scriptMarkup: readScriptMarkup(extraConfig.script_markup, DEFAULT_SPEECH_ENDPOINT_SETTINGS.scriptMarkup),
    supportsInstruct: deriveSupportsInstruct(voiceMode, extraConfig.supports_instruct === true),
  };
}

export function isIrodoriTtsEndpoint(endpoint: CustomEndpointRow): boolean {
  if (endpoint.extra_config.irodori_v5 === true) return true;
  return [endpoint.label, endpoint.model_name, endpoint.endpoint_url].some((value) =>
    value?.toLowerCase().includes("irodori"),
  );
}

export function isIrodoriV5Endpoint(endpoint: CustomEndpointRow): boolean {
  return endpoint.extra_config.script_markup === "paired-tags" && isIrodoriTtsEndpoint(endpoint);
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
  apiStyle?: CustomEndpointApiStyle,
): SpeechEndpointSettings {
  if (apiStyle === "breeze-tts-2") {
    return readSpeechEndpointSettings({ api_style: apiStyle, extra_config: { voice_mode: submittedVoiceMode } });
  }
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
