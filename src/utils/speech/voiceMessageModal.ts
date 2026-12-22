// Split from the command so the 5-component Discord modal cap is testable, because worst-case fields use all 5 slots
// with zero headroom.

import { TextInputStyle } from "discord.js";
import type { ModalComponent } from "@/types/discord/modal";
import { localizer } from "@/utils/text/localizer";
import {
  formatVoiceSourceOptionDescription,
  selectDefaultVoiceSource,
  type VoiceSourceCandidate,
  type VoiceSourceId,
} from "@/utils/speech/voiceSourceResolution";

export const VOICE_MESSAGE_MODAL_CUSTOM_ID = "generate_voice_message_modal";

export const VOICE_MESSAGE_SCRIPT_INPUT_ID = "voice_message_script";
export const VOICE_MESSAGE_SOURCE_INPUT_ID = "voice_message_source";
export const VOICE_MESSAGE_DIRECTION_INPUT_ID = "voice_message_direction";
export const VOICE_MESSAGE_TRANSCRIPT_INPUT_ID = "voice_message_transcript";
export const VOICE_MESSAGE_EXPRESSIVENESS_INPUT_ID = "voice_message_expressiveness";

// Discord's hard limit on components per modal, so raising this value causes Discord to reject the modal.
export const VOICE_MESSAGE_MODAL_COMPONENT_LIMIT = 5;

const VOICE_MESSAGE_SCRIPT_MAX_LENGTH = 2000;

const VOICE_MESSAGE_SHORT_FIELD_MAX_LENGTH = 300;

const DROP_ORDER = [
  VOICE_MESSAGE_EXPRESSIVENESS_INPUT_ID,
  VOICE_MESSAGE_TRANSCRIPT_INPUT_ID,
  VOICE_MESSAGE_DIRECTION_INPUT_ID,
] as const;

export type ExpressivenessBackend = "chatterbox" | "elevenlabs";

interface ChatterboxDefaults {
  cfgWeight: number;
  exaggeration: number;
}

export interface VoiceMessageModalInput {
  locale: string;
  candidates: readonly VoiceSourceCandidate[];
  scriptMarkup: string | undefined;
  designShapeAvailable: boolean;
  cloneInstructionsAvailable: boolean;
  zonosMood?: boolean;
  uploadShapeSelected: boolean;
  referenceTranscriptRequired?: boolean;
  expressiveness: ExpressivenessBackend | null;
  chatterboxDefaults: ChatterboxDefaults;
}

export interface ExpressivenessPreset {
  value: string;
  labelKey: string;
  descriptionKey: string;
  default?: boolean;
  chatterbox?: ChatterboxDefaults;
  stability?: number;
}

const CHATTERBOX_PRESETS: ExpressivenessPreset[] = [
  {
    value: "subtle",
    labelKey: "commands.generate.voice-message.modal.preset_subtle_label",
    descriptionKey: "commands.generate.voice-message.modal.preset_subtle_description",
    chatterbox: { cfgWeight: 0.7, exaggeration: 0.25 },
  },
  {
    value: "server-default",
    labelKey: "commands.generate.voice-message.modal.preset_server_default_label",
    descriptionKey: "commands.generate.voice-message.modal.preset_server_default_description",
    default: true,
  },
  {
    value: "expressive",
    labelKey: "commands.generate.voice-message.modal.preset_expressive_label",
    descriptionKey: "commands.generate.voice-message.modal.preset_expressive_description",
    chatterbox: { cfgWeight: 0.4, exaggeration: 0.7 },
  },
  {
    value: "very-expressive",
    labelKey: "commands.generate.voice-message.modal.preset_very_expressive_label",
    descriptionKey: "commands.generate.voice-message.modal.preset_very_expressive_description",
    chatterbox: { cfgWeight: 0.3, exaggeration: 1 },
  },
];

const ELEVENLABS_PRESETS: ExpressivenessPreset[] = [
  {
    value: "stable",
    labelKey: "commands.generate.voice-message.modal.preset_stable_label",
    descriptionKey: "commands.generate.voice-message.modal.preset_stable_description",
    stability: 0.75,
  },
  {
    value: "natural",
    labelKey: "commands.generate.voice-message.modal.preset_natural_label",
    descriptionKey: "commands.generate.voice-message.modal.preset_natural_description",
    default: true,
    stability: 0.5,
  },
  {
    value: "creative",
    labelKey: "commands.generate.voice-message.modal.preset_creative_label",
    descriptionKey: "commands.generate.voice-message.modal.preset_creative_description",
    stability: 0.3,
  },
];

export function getExpressivenessPresets(backend: ExpressivenessBackend): ExpressivenessPreset[] {
  return backend === "chatterbox" ? CHATTERBOX_PRESETS : ELEVENLABS_PRESETS;
}

const SOURCE_LABEL_KEYS: Record<VoiceSourceId, string> = {
  upload: "commands.generate.voice-message.modal.source_upload_label",
  "typed-design": "commands.generate.voice-message.modal.source_typed_design_label",
  "persona-sample": "commands.generate.voice-message.modal.source_persona_sample_label",
  "preset-sample": "commands.config.panel.voice_page_preset_reference",
  "persona-design": "commands.generate.voice-message.modal.source_persona_design_label",
  "server-voice": "commands.generate.voice-message.modal.source_server_voice_label",
  elevenlabs: "commands.generate.voice-message.modal.source_elevenlabs_label",
};

function formatSourceDescription(locale: string, candidate: VoiceSourceCandidate): string {
  const modeKey =
    candidate.shape === "design"
      ? "commands.generate.voice-message.modal.mode_design"
      : candidate.shape === "server-voice"
        ? "commands.generate.voice-message.modal.mode_server_voice"
        : "commands.generate.voice-message.modal.mode_clone";
  const modePrefix = localizer(locale, modeKey);
  const body =
    candidate.shape === "design"
      ? (candidate.designPrompt ?? "")
      : (candidate.presetReference?.transcript ??
        candidate.displayText ??
        localizer(
          locale,
          candidate.shape === "elevenlabs"
            ? "commands.generate.voice-message.source_elevenlabs"
            : candidate.shape === "server-voice"
              ? "commands.generate.voice-message.source_server_voice"
              : "commands.generate.voice-message.modal.source_sample_fallback",
        ));
  return formatVoiceSourceOptionDescription(modePrefix, body);
}

function resolveScriptPlaceholderKey(scriptMarkup: string | undefined): string {
  if (scriptMarkup === "irodori") return "commands.generate.voice-message.modal.script_placeholder_irodori_v5";
  if (scriptMarkup === "paired-tags") return "commands.generate.voice-message.modal.script_placeholder_paired_tags";
  if (scriptMarkup === "breeze") return "commands.generate.voice-message.modal.script_placeholder_breeze";
  if (scriptMarkup === "bracket-tags") return "commands.generate.voice-message.modal.script_placeholder_bracket_tags";
  if (scriptMarkup === "emoji") return "commands.generate.voice-message.modal.script_placeholder_emoji";
  return "commands.generate.voice-message.modal.script_placeholder_plain";
}

function buildVoiceSourceField(locale: string, candidates: readonly VoiceSourceCandidate[]): ModalComponent | null {
  // A radio group needs at least two options, so the single-source case renders no control at all.
  if (candidates.length < 2) return null;

  const defaultSource = selectDefaultVoiceSource(candidates);
  return {
    kind: "radioGroup",
    customId: VOICE_MESSAGE_SOURCE_INPUT_ID,
    labelKey: "commands.generate.voice-message.modal.voice_source_label",
    descriptionKey: "commands.generate.voice-message.modal.voice_source_description",
    required: true,
    options: candidates.map((candidate) => ({
      value: candidate.id,
      label: localizer(locale, SOURCE_LABEL_KEYS[candidate.id], { name: candidate.presetReference?.name ?? "" }),
      description: formatSourceDescription(locale, candidate),
      default: candidate.id === defaultSource?.id,
    })),
  };
}

function buildExpressivenessField(locale: string, backend: ExpressivenessBackend): ModalComponent {
  const presets = getExpressivenessPresets(backend);
  return {
    kind: "radioGroup",
    customId: VOICE_MESSAGE_EXPRESSIVENESS_INPUT_ID,
    labelKey:
      backend === "chatterbox"
        ? "commands.generate.voice-message.modal.expressiveness_label"
        : "commands.generate.voice-message.modal.stability_label",
    descriptionKey:
      backend === "chatterbox"
        ? "commands.generate.voice-message.modal.expressiveness_description"
        : "commands.generate.voice-message.modal.stability_description",
    required: true,
    options: presets.map((preset) => {
      return {
        value: preset.value,
        label: localizer(locale, preset.labelKey),
        description: localizer(locale, preset.descriptionKey),
        default: preset.default,
      };
    }),
  };
}

// Exported for budget tests so the component-limit check catches over-budget modals before Discord rejects the
// interaction.
export function buildVoiceMessageModalComponents(input: VoiceMessageModalInput): ModalComponent[] {
  const { locale } = input;
  const components: ModalComponent[] = [];

  components.push({
    customId: VOICE_MESSAGE_SCRIPT_INPUT_ID,
    labelKey: "commands.generate.voice-message.modal.script_label",
    descriptionKey: "commands.generate.voice-message.modal.script_description",
    placeholder: localizer(locale, resolveScriptPlaceholderKey(input.scriptMarkup)),
    required: true,
    style: TextInputStyle.Paragraph,
    maxLength: VOICE_MESSAGE_SCRIPT_MAX_LENGTH,
  });

  const sourceField = buildVoiceSourceField(locale, input.candidates);
  if (sourceField) components.push(sourceField);

  if (input.designShapeAvailable || input.cloneInstructionsAvailable) {
    components.push({
      customId: VOICE_MESSAGE_DIRECTION_INPUT_ID,
      labelKey: "commands.generate.voice-message.modal.direction_label",
      descriptionKey: input.zonosMood
        ? "commands.generate.voice-message.modal.zonos_direction_description"
        : input.cloneInstructionsAvailable
          ? "commands.generate.voice-message.modal.clone_direction_description"
          : "commands.generate.voice-message.modal.direction_description",
      placeholder: input.zonosMood
        ? ZONOS_MOODS.join(", ")
        : localizer(locale, "commands.generate.voice-message.modal.direction_placeholder"),
      required: false,
      style: TextInputStyle.Paragraph,
      maxLength: VOICE_MESSAGE_SHORT_FIELD_MAX_LENGTH,
    });
  }

  if (input.uploadShapeSelected) {
    const required = input.referenceTranscriptRequired === true && input.candidates.length === 1;
    components.push({
      customId: VOICE_MESSAGE_TRANSCRIPT_INPUT_ID,
      labelKey: required
        ? "commands.generate.voice-message.modal.transcript_required_label"
        : "commands.generate.voice-message.modal.transcript_label",
      descriptionKey: input.referenceTranscriptRequired
        ? "commands.generate.voice-message.modal.breeze_transcript_description"
        : "commands.generate.voice-message.modal.transcript_description",
      placeholder: localizer(locale, "commands.generate.voice-message.modal.transcript_placeholder"),
      required,
      style: input.referenceTranscriptRequired ? TextInputStyle.Paragraph : TextInputStyle.Short,
      maxLength: input.referenceTranscriptRequired
        ? VOICE_MESSAGE_SCRIPT_MAX_LENGTH
        : VOICE_MESSAGE_SHORT_FIELD_MAX_LENGTH,
    });
  }

  if (input.expressiveness) {
    components.push(buildExpressivenessField(locale, input.expressiveness));
  }

  // Documented drop order: the delivery knobs go before the delivery prose.
  for (const customId of DROP_ORDER) {
    if (components.length <= VOICE_MESSAGE_MODAL_COMPONENT_LIMIT) break;
    const index = components.findIndex((component) => component.customId === customId);
    if (index >= 0) components.splice(index, 1);
  }

  if (components.length > VOICE_MESSAGE_MODAL_COMPONENT_LIMIT) {
    throw new Error(
      `Voice message modal would exceed Discord's ${VOICE_MESSAGE_MODAL_COMPONENT_LIMIT}-component limit (${components.length} built)`,
    );
  }

  return components;
}
import { ZONOS_MOODS } from "@/utils/speech/voiceSourceCapabilities";
