import { createHash } from "node:crypto";
import { buildInteractionRouteId, type ParsedInteractionRoute } from "@/utils/discord/interactions/routeRegistry";
import {
  buildRouteSegments,
  decodeRouteSegments,
  indexCodecsByWireToken,
  imageModelRouteCodecs,
  type ImageModelRoute,
  parseNonNegativeInt,
  parseNonce,
  parsePositiveId,
  personaPageFields,
  type PersonaPageTarget,
  parseSnowflake,
  type RouteCodec,
  type RouteFieldCodec,
} from "@/utils/discord/panelRouteCodec";
import { parseLocale } from "@/utils/discord/panelRouteTokens";
import type { McpsPanelRouteAdapter, McpsPanelRouteInput } from "@/utils/discord/mcpsPanelCatalog";
import type {
  StPresetsAction,
  StPresetsPanelRoute,
  StPresetsPanelRouteAdapter,
} from "@/utils/discord/stPresetsPanelCatalog";
import { normalizeTriggerWord } from "@/utils/text/triggerWords";
import type { RandomTriggerRow } from "@/types/db/schema";
import type { ImageStyleSnippet } from "@/types/imageStyleSnippet";
import type { AddressingStyle } from "@/types/personaNaming";
import { NOTICE_VERBOSITY_LEVELS, type NoticeVerbosity } from "@/constants/toolNotices";
import {
  NATURAL_NUDGE_CATEGORIES,
  PERSONA_AUTHORED_IDLE_NUDGE_ID_PATTERN,
  type NaturalNudgeCategory,
} from "@/modules/natural-nudges/db/types";

export const CONFIG_ROUTE_NAMESPACE = "config";
export const CONFIG_ROUTE_VERSION = "v2";

export type ConfigCategory = "persona" | "behavior" | "plugins" | "channels" | "models";

type PersonaPage =
  | "general"
  | "triggers"
  | "memories"
  | "appearance"
  | "sprites"
  | "advanced"
  | "overrides"
  | "voice"
  | "naming"
  | "nudges";
type BehaviorPage = "general" | "trigger" | "trigger-access" | "experimental" | "notices" | "memory";
type PluginsPage =
  | "response-drafting"
  | "natural-nudges"
  | "available-tools"
  | "motion-viewer"
  | "context-additions"
  | "mcp-servers"
  | "sillytavern-presets"
  | "nsfw-jailbreaks";
type ChannelsPage = "destinations" | "auto-trigger" | "rules" | "overrides";
type ModelsPage = "switch" | "parameters" | "fallbacks" | "image" | "voices";

export type ConfigPage = PersonaPage | BehaviorPage | PluginsPage | ChannelsPage | ModelsPage;

// Page IDs are namespaced by category (such as `general`), so the category field must precede the page field in every
// custom ID codec for decoding.
export const CONFIG_PAGES_BY_CATEGORY: Record<ConfigCategory, readonly ConfigPage[]> = {
  persona: [
    "general",
    "triggers",
    "memories",
    "naming",
    "sprites",
    "appearance",
    "voice",
    "nudges",
    "overrides",
    "advanced",
  ],
  behavior: ["general", "trigger", "trigger-access", "notices", "experimental", "memory"],
  plugins: [
    "available-tools",
    "motion-viewer",
    "context-additions",
    "response-drafting",
    "natural-nudges",
    "mcp-servers",
    "sillytavern-presets",
    "nsfw-jailbreaks",
  ],
  channels: ["destinations", "auto-trigger", "rules", "overrides"],
  models: ["switch", "parameters", "image", "fallbacks", "voices"],
};

export const CONFIG_CATEGORY_ORDER: readonly ConfigCategory[] = [
  "persona",
  "behavior",
  "plugins",
  "channels",
  "models",
];

export const DEFAULT_PAGE_FOR_CONFIG_CATEGORY: Record<ConfigCategory, ConfigPage> = {
  persona: "general",
  behavior: "general",
  plugins: "available-tools",
  channels: "destinations",
  models: "switch",
};

export const CONFIG_LANDING_CATEGORY: ConfigCategory = "persona";
export const CONFIG_LANDING_PAGE: ConfigPage = "general";

// Capped at 25 because Discord rejects a String Select carrying more than 25 options.
export const CONFIG_PERSONA_SELECT_PAGE_SIZE = 25;

// Page size is 24 because collection selectors reserve one of Discord's 25 String Select options for the add action
// so every page keeps it first.
export const CONFIG_PERSONA_COLLECTION_PAGE_SIZE = 24;

// Page size is 24 because one option is reserved for adding a sprite, and routes use position plus fingerprint to
// stay under the 100-char custom-ID limit.
export const CONFIG_PERSONA_SPRITE_PAGE_SIZE = 24;

// Discord modals hold five checkbox groups of 10 (50 total), and no String Select overflow is used because a select
// caps at 25 options.
export const CONFIG_TRIGGER_CHECKBOX_GROUP_SIZE = 10;
const CONFIG_TRIGGER_CHECKBOX_GROUP_COUNT = 5;
export const CONFIG_TRIGGER_CHECKBOX_CAPACITY =
  CONFIG_TRIGGER_CHECKBOX_GROUP_SIZE * CONFIG_TRIGGER_CHECKBOX_GROUP_COUNT;

export const CONFIG_CONDITIONING_CHECKBOX_GROUP_SIZE = 10;
const CONFIG_CONDITIONING_CHECKBOX_GROUP_COUNT = 5;
export const CONFIG_CONDITIONING_CHECKBOX_CAPACITY =
  CONFIG_CONDITIONING_CHECKBOX_GROUP_SIZE * CONFIG_CONDITIONING_CHECKBOX_GROUP_COUNT;

export const CONFIG_RANDOM_TRIGGER_CHECKBOX_GROUP_SIZE = 10;
const CONFIG_RANDOM_TRIGGER_CHECKBOX_GROUP_COUNT = 5;
export const CONFIG_RANDOM_TRIGGER_CHECKBOX_CAPACITY =
  CONFIG_RANDOM_TRIGGER_CHECKBOX_GROUP_SIZE * CONFIG_RANDOM_TRIGGER_CHECKBOX_GROUP_COUNT;

// Unchecked-means-remove derives deletions from list positions, so concurrent changes must invalidate this
// fingerprint rather than delete a different word.
export function computeTriggerRemoveFingerprint(personaId: number, triggerWords: readonly string[]): string {
  const normalized = triggerWords.map((word) => normalizeTriggerWord(word)).join("\u0000");
  return createHash("sha256")
    .update(`config-trigger-remove:${personaId}:${normalized}`)
    .digest("base64url")
    .slice(0, 8);
}

// Persisted fields are hashed alongside trigger IDs because IDs alone would miss a concurrent edit that reused an
// existing ID.
export function computeRandomTriggerRemoveFingerprint(
  serverId: number,
  triggers: readonly (RandomTriggerRow & { trigger_id: number })[],
): string {
  const fingerprintRows = triggers.map((trigger) => ({
    triggerId: trigger.trigger_id,
    channelDiscId: trigger.channel_disc_id,
    personaId: trigger.persona_id ?? null,
    timerHours: trigger.timer_hours,
    randomOffsetRange: trigger.random_offset_range ?? null,
    chancePercent: trigger.chance_percent,
    silenceThresholdHours: trigger.silence_threshold_hours ?? null,
    respondToSelf: trigger.respond_to_self,
    customPrompt: trigger.custom_prompt ?? null,
    failureThreshold: trigger.failure_threshold ?? null,
  }));
  return createHash("sha256")
    .update(`config-random-trigger-remove:${serverId}:${JSON.stringify(fingerprintRows)}`)
    .digest("base64url")
    .slice(0, 8);
}

export function computeAutoTriggerFingerprint(
  serverId: number,
  availableChannelIds: readonly string[],
  enabledChannelIds: readonly string[],
  personaOverrides: readonly { channel_disc_id: string; persona_id: number }[],
): string {
  const orderedAvailableChannelIds = [...availableChannelIds];
  const sortedEnabledChannelIds = [...enabledChannelIds].sort();
  const sortedOverrides = [...personaOverrides]
    .sort((left, right) => left.channel_disc_id.localeCompare(right.channel_disc_id))
    .map((override) => [override.channel_disc_id, override.persona_id]);
  return createHash("sha256")
    .update(
      `config-auto-trigger:${serverId}:${JSON.stringify(orderedAvailableChannelIds)}:${JSON.stringify(sortedEnabledChannelIds)}:${JSON.stringify(sortedOverrides)}`,
    )
    .digest("base64url")
    .slice(0, 8);
}

export type ConfigChannelRulesCollection = "private" | "roleplay" | "blocklist";

export function computeChannelRulesFingerprint(
  serverId: number,
  collection: ConfigChannelRulesCollection,
  availableChannelIds: readonly string[],
  selectedChannelIds: readonly string[],
): string {
  return createHash("sha256")
    .update(
      `config-channel-rules:${collection}:${serverId}:${JSON.stringify([...availableChannelIds])}:${JSON.stringify([...selectedChannelIds].sort())}`,
    )
    .digest("base64url")
    .slice(0, 8);
}

export function computeChannelOverridesFingerprint(
  serverId: number,
  channelId: string,
  prompt: { prompt: string; mode: string } | null,
  contextNote: { note: string; depth: number } | null,
  channelTextModelId: number | null,
  serverTextModelId: number | null,
): string {
  return createHash("sha256")
    .update(
      `config-channel-overrides:${serverId}:${channelId}:${JSON.stringify({
        prompt,
        contextNote,
        channelTextModelId,
        serverTextModelId,
      })}`,
    )
    .digest("base64url")
    .slice(0, 8);
}

function computePersonaRecordFingerprint(
  personaId: number,
  kind: string,
  index: number,
  values: readonly unknown[],
): string {
  return createHash("sha256")
    .update(`config-${kind}:${personaId}:${index}:${JSON.stringify(values)}`)
    .digest("base64url")
    .slice(0, 8);
}

export function computeAttributeFingerprint(
  personaId: number,
  index: number,
  attributeText: string,
  isPublic: boolean,
): string {
  return computePersonaRecordFingerprint(personaId, "attribute", index, [attributeText, isPublic]);
}

export function computeDialogueFingerprint(personaId: number, index: number, input: string, output: string): string {
  return computePersonaRecordFingerprint(personaId, "dialogue", index, [input, output]);
}

// Position-based sprite routes bind to the rendered `spriteKey` because concurrent edits would otherwise resolve
// `index` to a different sprite.
export function computeSpriteFingerprint(personaId: number, index: number, spriteKey: string): string {
  return computePersonaRecordFingerprint(personaId, "sprite", index, [spriteKey]);
}

// Group order is hashed because conditioning removal derives from checkbox positions, so concurrent conditioning
// events must invalidate the continuation.
export function computeConditioningRemoveFingerprint(
  personaId: number,
  groups: readonly { conditioningType: string; actionKey: string; reasonNormalized: string }[],
): string {
  return createHash("sha256")
    .update(`config-conditioning-remove:${personaId}:${JSON.stringify(groups)}`)
    .digest("base64url")
    .slice(0, 8);
}

// Wire capability separates image and nai-image because deriving from featureSupport would write custom NovelAI-slot
// picks to the standard column.
export type ConfigModelCapability =
  | "text"
  | "vision"
  | "embedding"
  | "decision"
  | "image"
  | "nai-image"
  | "video"
  | "tts-design"
  | "tts-clone"
  | "stt";

export const CONFIG_MODEL_CAPABILITY_ORDER: readonly ConfigModelCapability[] = [
  "text",
  "vision",
  "embedding",
  "decision",
  "video",
  "tts-design",
  "tts-clone",
  "stt",
];

// Text, embedding, and video are excluded because their /model commands offer no clear path, so allowing clear here
// would widen the command surface.
export const CONFIG_CLEARABLE_MODEL_CAPABILITIES: ReadonlySet<ConfigModelCapability> = new Set([
  "vision",
  "decision",
  "image",
  "nai-image",
  "tts-design",
  "tts-clone",
  "stt",
]);

export const CONFIG_MODEL_CLEAR_VALUE = "__clear__";

// Discord rejects any String Select carrying more than 25 options, so model pages cap at 25.
export const CONFIG_MODEL_PAGE_SIZE = 25;

// Preset pages cap at 23 instead of Discord's 25-option limit because two slots are reserved for previous and next
// entries in the same String Select.
export const CONFIG_NAI_PRESET_PAGE_SIZE = 23;
export const CONFIG_NAI_PRESET_PREVIOUS_VALUE = "__nai-preset-prev__";
export const CONFIG_NAI_PRESET_NEXT_VALUE = "__nai-preset-next__";

export function computeNaiPresetFingerprint(
  target: "kayra" | "erato" | "xialong",
  presetNames: readonly string[],
): string {
  return createHash("sha256")
    .update(`config-nai-preset:${target}:${JSON.stringify([...presetNames])}`)
    .digest("base64url")
    .slice(0, 8);
}

// Discord limits a select to 25 options, so the renderer must subtract one before slicing when a clearable slot adds
// its None entry.
export const CONFIG_MODEL_PROVIDER_DIRECT_LIMIT = 25;

// Paged at 24 because one of Discord's 25 options is reserved for clearing, and the range is picked before opening
// since all five slots share one list.
export const CONFIG_FALLBACK_PAGE_SIZE = 24;

export const CONFIG_FALLBACK_SLOT_COUNT = 5;

export const CONFIG_LOGIT_BIAS_CHECKBOX_GROUP_SIZE = 10;
const CONFIG_LOGIT_BIAS_CHECKBOX_GROUP_COUNT = 5;
export const CONFIG_LOGIT_BIAS_PAGE_SIZE =
  CONFIG_LOGIT_BIAS_CHECKBOX_GROUP_SIZE * CONFIG_LOGIT_BIAS_CHECKBOX_GROUP_COUNT;

export const CONFIG_STOP_STRING_CHECKBOX_GROUP_SIZE = 10;
const CONFIG_STOP_STRING_CHECKBOX_GROUP_COUNT = 4;
export const CONFIG_STOP_STRING_CAPACITY =
  CONFIG_STOP_STRING_CHECKBOX_GROUP_SIZE * CONFIG_STOP_STRING_CHECKBOX_GROUP_COUNT;

// List fingerprint prevents deleting the wrong string on concurrent adds because unchecked-means-remove derives
// removals by position.
export function computeStopStringFingerprint(serverId: number, stopStrings: readonly string[]): string {
  return createHash("sha256")
    .update(`config-stop-strings:${serverId}:${JSON.stringify(stopStrings)}`)
    .digest("base64url")
    .slice(0, 8);
}

export function computeImageStyleFingerprint(serverId: number, styles: readonly ImageStyleSnippet[]): string {
  return createHash("sha256")
    .update(`config-image-styles:${serverId}:${JSON.stringify(styles)}`)
    .digest("base64url")
    .slice(0, 8);
}

export function computeLogitBiasFingerprint(serverId: number, entryIds: readonly string[]): string {
  return createHash("sha256")
    .update(`config-logit-bias:${serverId}:${JSON.stringify(entryIds)}`)
    .digest("base64url")
    .slice(0, 8);
}

export type ConfigPanelRoute =
  | { action: "nudge-talk-select"; locale: string; personaId: number }
  | { action: "nudge-interest-select"; locale: string; personaId: number }
  | { action: "nudge-interest-add-submit"; locale: string; personaId: number; nonce: string }
  | {
      action: "nudge-interest-edit-submit";
      locale: string;
      personaId: number;
      index: number;
      fp: string;
      nonce: string;
    }
  | { action: "nudge-interest-remove-open"; locale: string; personaId: number }
  | { action: "nudge-interest-generate"; locale: string; personaId: number }
  | { action: "nudge-interest-remove-submit"; locale: string; personaId: number; fp: string; nonce: string }
  | { action: "nudge-persona-select"; locale: string; personaId: number }
  | {
      action: "nudge-persona-add-submit";
      locale: string;
      personaId: number;
      category: NaturalNudgeCategory;
      nonce: string;
    }
  | {
      action: "nudge-persona-edit-submit";
      locale: string;
      personaId: number;
      id: string;
      fp: string;
      nonce: string;
    }
  | { action: "nudge-persona-availability-select"; locale: string; personaId: number }
  | {
      action: "nudge-persona-availability-submit";
      locale: string;
      personaId: number;
      id: string;
      nonce: string;
    }
  | { action: "nudge-persona-remove-open"; locale: string; personaId: number }
  | { action: "nudge-persona-remove-submit"; locale: string; personaId: number; fp: string; nonce: string }
  | { action: "nudge-persona-restore-view"; locale: string; personaId: number }
  | { action: "nudge-persona-restore-confirm"; locale: string; personaId: number; nonce: string }
  | { action: "nudge-persona-restore-cancel"; locale: string; personaId: number }
  | { action: "nudge-idle-nudges-set"; locale: string; enabled: boolean }
  | { action: "nudge-heat-adjust"; locale: string; direction: "up" | "down" }
  | { action: "nudge-weights-open"; locale: string }
  | { action: "nudge-weights-submit"; locale: string; nonce: string }
  | { action: "nudge-channels-select"; locale: string }
  | { action: "nudge-provider"; locale: string }
  | { action: "nudge-model-submit"; locale: string; provider: string; nonce: string }
  | { action: "nudge-checker-provider"; locale: string }
  | { action: "nudge-checker-model-submit"; locale: string; provider: string; nonce: string }
  | { action: "nudge-checker-decision-submit"; locale: string; provider: string; nonce: string }
  | { action: "nudge-idle-nudges-frequency-select"; locale: string }
  | { action: "nudge-active-nudges-set"; locale: string; enabled: boolean }
  | { action: "nudge-active-nudges-frequency-select"; locale: string }
  | { action: "draft-set"; locale: string; enabled: boolean }
  | { action: "draft-items-open"; locale: string }
  | { action: "draft-items-submit"; locale: string; nonce: string }
  | { action: "draft-prompt-open"; locale: string }
  | { action: "draft-default"; locale: string }
  | { action: "draft-prompt-submit"; locale: string; nonce: string }
  | { action: "draft-provider"; locale: string }
  | { action: "draft-model-submit"; locale: string; provider: string; nonce: string }
  | { action: "draft-checker-select"; locale: string; start: number; fp: string }
  | { action: "category"; locale: string; category: ConfigCategory; page: ConfigPage }
  | { action: "page"; locale: string; category: ConfigCategory; page: ConfigPage }
  | { action: "persona-page-select"; locale: string; category: "persona"; page: ConfigPage; personaId: number }
  | { action: "persona-select"; locale: string; personaId: number; page?: ConfigPage }
  | { action: "persona-page"; locale: string; personaId: number; start: number; page?: ConfigPage }
  | { action: "voice-select"; locale: string; personaId: number }
  | { action: "voice-provider-open"; locale: string; personaId: number }
  | { action: "voice-provider-page"; locale: string; personaId: number; start: number }
  | { action: "voice-page"; locale: string; personaId: number; start: number }
  | { action: "voice-chooser-cancel"; locale: string; personaId: number }
  | { action: "voice-priority-design" | "voice-priority-clone"; locale: string; personaId: number }
  | { action: "voice-provider-clear"; locale: string; personaId: number }
  | { action: "voice-live-open"; locale: string; personaId: number }
  | { action: "voice-live-submit"; locale: string; personaId: number; nonce: string }
  | { action: "voice-name-open"; locale: string; personaId: number }
  | { action: "voice-name-submit"; locale: string; personaId: number; nonce: string }
  | { action: "voice-design-open"; locale: string; personaId: number }
  | { action: "voice-design-submit"; locale: string; personaId: number; nonce: string }
  | { action: "voice-design-remove"; locale: string; personaId: number }
  | { action: "voice-sample-assign-submit"; locale: string; personaId: number; nonce: string }
  | { action: "avatar-open"; locale: string; personaId: number }
  | { action: "avatar-submit"; locale: string; personaId: number; nonce: string }
  | { action: "rename-open"; locale: string; personaId: number }
  | { action: "rename-submit"; locale: string; personaId: number; nonce: string }
  | { action: "naming-open"; locale: string; personaId: number; style: AddressingStyle }
  | { action: "naming-submit"; locale: string; personaId: number; style: AddressingStyle; nonce: string }
  | { action: "trigger-add-open"; locale: string; personaId: number }
  | { action: "trigger-add-submit"; locale: string; personaId: number; nonce: string }
  | { action: "trigger-remove-open"; locale: string; personaId: number }
  | { action: "trigger-remove-submit"; locale: string; personaId: number; fp: string; nonce: string }
  | { action: "attribute-select"; locale: string; personaId: number }
  | { action: "attribute-page"; locale: string; personaId: number; start: number }
  | { action: "attribute-add-submit"; locale: string; personaId: number; nonce: string }
  | { action: "attribute-edit-open"; locale: string; personaId: number; index: number; fp: string }
  | { action: "attribute-edit-submit"; locale: string; personaId: number; index: number; fp: string; nonce: string }
  | { action: "attribute-remove"; locale: string; personaId: number; index: number; fp: string }
  | { action: "dialogue-select"; locale: string; personaId: number }
  | { action: "dialogue-page"; locale: string; personaId: number; start: number }
  | { action: "dialogue-add-submit"; locale: string; personaId: number; nonce: string }
  | { action: "dialogue-edit-open"; locale: string; personaId: number; index: number; fp: string }
  | { action: "dialogue-edit-submit"; locale: string; personaId: number; index: number; fp: string; nonce: string }
  | { action: "dialogue-remove"; locale: string; personaId: number; index: number; fp: string }
  | { action: "promote-view"; locale: string; personaId: number }
  | { action: "promote-confirm"; locale: string; personaId: number; nonce: string }
  | { action: "promote-cancel"; locale: string; personaId: number }
  | { action: "resync-view"; locale: string; personaId: number }
  | { action: "resync-confirm"; locale: string; personaId: number; nonce: string }
  | { action: "resync-cancel"; locale: string; personaId: number }
  | { action: "server-memory-open"; locale: string; personaId: number }
  | { action: "personal-memory-open"; locale: string; personaId: number }
  | { action: "stm-edit-open"; locale: string; personaId: number }
  | { action: "stm-edit-submit"; locale: string; personaId: number; nonce: string }
  | { action: "conditioning-open"; locale: string; personaId: number }
  | { action: "conditioning-submit"; locale: string; personaId: number; fp: string; nonce: string }
  | { action: "image-tags-open"; locale: string; personaId: number }
  | { action: "image-tags-submit"; locale: string; personaId: number; nonce: string }
  | { action: "attg-open"; locale: string; personaId: number }
  | { action: "attg-submit"; locale: string; personaId: number; nonce: string }
  | { action: "attg-clear-all"; locale: string; personaId: number }
  | { action: "character-reference-open"; locale: string; personaId: number }
  | { action: "character-reference-submit"; locale: string; personaId: number; nonce: string }
  | { action: "character-reference-clear-view"; locale: string; personaId: number }
  | { action: "character-reference-clear-confirm"; locale: string; personaId: number; nonce: string }
  | { action: "character-reference-clear-cancel"; locale: string; personaId: number }
  | { action: "prompt-open"; locale: string; personaId: number }
  | { action: "prompt-submit"; locale: string; personaId: number; nonce: string }
  | { action: "prompt-remove"; locale: string; personaId: number }
  | { action: "context-note-open"; locale: string; personaId: number }
  | { action: "context-note-submit"; locale: string; personaId: number; nonce: string }
  | { action: "humanizer-open"; locale: string; personaId: number }
  | { action: "humanizer-submit"; locale: string; personaId: number; nonce: string }
  | { action: "humanizer-clear"; locale: string; personaId: number }
  | { action: "text-override-open"; locale: string; personaId: number }
  | { action: "text-override-provider-select"; locale: string; personaId: number }
  | { action: "text-override-model-select"; locale: string; personaId: number; provider: string }
  | { action: "text-override-model-submit"; locale: string; personaId: number; provider: string; nonce: string }
  | { action: "text-override-model-page"; locale: string; personaId: number; provider: string; start: number }
  | { action: "text-override-clear"; locale: string; personaId: number }
  | { action: "sprite-select"; locale: string; personaId: number }
  | { action: "sprite-page"; locale: string; personaId: number; start: number }
  | { action: "sprite-add-submit"; locale: string; personaId: number; nonce: string }
  | { action: "sprite-edit-open"; locale: string; personaId: number; index: number; fp: string }
  | { action: "sprite-edit-submit"; locale: string; personaId: number; index: number; fp: string; nonce: string }
  | { action: "sprite-remove-view"; locale: string; personaId: number; index: number; fp: string }
  | {
      action: "sprite-remove-confirm";
      locale: string;
      personaId: number;
      index: number;
      fp: string;
      nonce: string;
    }
  | { action: "sprite-remove-cancel"; locale: string; personaId: number }
  | { action: "sprite-import-open"; locale: string; personaId: number }
  | { action: "sprite-import-submit"; locale: string; personaId: number; nonce: string }
  | { action: "sprite-export"; locale: string; personaId: number }
  | ImageModelRoute
  | { action: "model-provider-select"; locale: string; capability: ConfigModelCapability }
  | {
      action: "model-modal-submit";
      locale: string;
      capability: ConfigModelCapability;
      provider: string;
      nonce: string;
    }
  | { action: "parameters-provider-select"; locale: string }
  | { action: "nai-preset-select"; locale: string; start: number; fp: string }
  | { action: "sampling-open"; locale: string; provider: string }
  | { action: "sampling-submit"; locale: string; provider: string; nonce: string }
  | { action: "generation-open"; locale: string; provider: string }
  | { action: "generation-submit"; locale: string; provider: string; nonce: string }
  | { action: "stop-add-open"; locale: string }
  | { action: "stop-add-submit"; locale: string; nonce: string }
  | { action: "stop-manage-open"; locale: string }
  | { action: "stop-manage-submit"; locale: string; fp: string; nonce: string }
  | { action: "logit-add-open"; locale: string }
  | { action: "logit-add-submit"; locale: string; nonce: string }
  | { action: "logit-upload-open"; locale: string }
  | { action: "logit-upload-submit"; locale: string; nonce: string }
  | { action: "logit-manage-select"; locale: string }
  | { action: "logit-manage-open"; locale: string; start: number }
  | { action: "logit-manage-submit"; locale: string; start: number; fp: string; nonce: string }
  | { action: "fallback-provider-select"; locale: string }
  | { action: "fallback-provider-page"; locale: string; provider: string; start: number }
  | { action: "fallback-provider-range"; locale: string; start: number }
  | { action: "fallback-submit"; locale: string; provider: string; start: number; nonce: string }
  | { action: "randomizer-set"; locale: string; enabled: boolean }
  | { action: "image-tags-default-open"; locale: string; negative: boolean }
  | { action: "image-tags-default-submit"; locale: string; negative: boolean; nonce: string }
  | { action: "image-style-select"; locale: string; fp: string }
  | { action: "image-style-submit"; locale: string; index: number; fp: string; nonce: string }
  | { action: "image-style-default-open"; locale: string; fp: string }
  | { action: "image-style-default-submit"; locale: string; fp: string; nonce: string }
  | { action: "image-style-delete"; locale: string }
  | { action: "image-style-delete-select"; locale: string; fp: string }
  | { action: "image-style-delete-confirm"; locale: string; index: number; fp: string }
  | { action: "nai-parameters-open"; locale: string }
  | { action: "nai-parameters-submit"; locale: string; nonce: string }
  | { action: "tts-parameters-open"; locale: string }
  | { action: "tts-parameters-submit"; locale: string; nonce: string }
  | { action: "voice-reply-speaker-turns-select"; locale: string }
  | { action: "voice-sample-import-page"; locale: string; start: number }
  | { action: "voice-sample-import-select"; locale: string; start: number }
  | { action: "voice-sample-select"; locale: string; start: number }
  | { action: "voice-sample-page"; locale: string; start: number }
  | { action: "voice-sample-add-open"; locale: string }
  | { action: "voice-sample-add-submit"; locale: string; nonce: string }
  | { action: "voice-sample-remove-view"; locale: string; index: number; fp: string }
  | { action: "voice-sample-remove-confirm"; locale: string; index: number; fp: string; nonce: string }
  | { action: "voice-sample-remove-cancel"; locale: string }
  | { action: "behavior-prompt-open"; locale: string }
  | { action: "behavior-prompt-submit"; locale: string; nonce: string }
  | { action: "behavior-preset-open"; locale: string }
  | { action: "behavior-preset-submit"; locale: string; nonce: string }
  | { action: "behavior-prompt-remove"; locale: string }
  | { action: "behavior-prefill-open"; locale: string }
  | { action: "behavior-prefill-submit"; locale: string; nonce: string }
  | { action: "behavior-context-open"; locale: string }
  | { action: "behavior-context-submit"; locale: string; nonce: string }
  | { action: "behavior-humanizer-open"; locale: string }
  | { action: "behavior-humanizer-submit"; locale: string; nonce: string }
  | { action: "behavior-fetch-open"; locale: string }
  | { action: "behavior-fetch-submit"; locale: string; nonce: string }
  | { action: "behavior-timezone-open"; locale: string }
  | { action: "behavior-timezone-submit"; locale: string; nonce: string }
  | { action: "behavior-random-add-open"; locale: string }
  | ({ action: "behavior-random-add-page-open"; locale: string } & PersonaPageTarget)
  | { action: "behavior-random-add-submit"; locale: string; nonce: string }
  | { action: "behavior-random-remove-open"; locale: string; start?: number }
  | { action: "behavior-random-remove-select"; locale: string }
  | { action: "behavior-random-remove-page"; locale: string; start: number }
  | { action: "behavior-random-remove-cancel"; locale: string; start?: number }
  | { action: "behavior-random-remove-submit"; locale: string; start: number; fp: string; nonce: string }
  | { action: "behavior-limits-open"; locale: string }
  | { action: "behavior-limits-submit"; locale: string; nonce: string }
  | { action: "behavior-dtm-set"; locale: string; enabled: boolean }
  | { action: "behavior-always-set"; locale: string; enabled: boolean }
  | { action: "behavior-retry-set" | "behavior-continue-set"; locale: string; enabled: boolean }
  | { action: "behavior-cooldown-open"; locale: string }
  | { action: "behavior-cooldown-submit"; locale: string; nonce: string }
  | { action: "behavior-tool-mode-set"; locale: string; enabled: boolean }
  | { action: "behavior-tool-context-open"; locale: string }
  | { action: "behavior-tool-context-submit"; locale: string; nonce: string }
  | { action: "behavior-tool-trigger-add-open"; locale: string }
  | { action: "behavior-tool-trigger-add-submit"; locale: string; nonce: string }
  | { action: "behavior-tool-trigger-remove-open"; locale: string }
  | { action: "behavior-tool-trigger-remove-submit"; locale: string; nonce: string }
  | { action: "behavior-send-limit-open"; locale: string }
  | { action: "behavior-send-limit-submit"; locale: string; nonce: string }
  | { action: "behavior-self-debug-set"; locale: string; enabled: boolean }
  | { action: "behavior-notice-visibility-open"; locale: string }
  | { action: "behavior-notice-visibility-submit"; locale: string; nonce: string }
  | { action: "behavior-notice-verbosity-set"; locale: string; verbosity: NoticeVerbosity }
  | { action: "behavior-speech-transcripts-set"; locale: string; enabled: boolean }
  | { action: "behavior-memory-tagging-open"; locale: string }
  | { action: "behavior-memory-tagging-submit"; locale: string; nonce: string }
  | { action: "behavior-stm-enabled-set"; locale: string; enabled: boolean }
  | { action: "behavior-stm-parameters-open"; locale: string }
  | { action: "behavior-stm-parameters-submit"; locale: string; nonce: string }
  | { action: "behavior-stm-categories-open"; locale: string }
  | { action: "behavior-stm-categories-submit"; locale: string; nonce: string }
  | { action: "behavior-stm-prompt-open"; locale: string }
  | { action: "behavior-stm-prompt-submit"; locale: string; nonce: string }
  | { action: "motion-viewer-open"; locale: string }
  | { action: "motion-viewer-submit"; locale: string; nonce: string }
  | { action: "permissions-tool-use-set"; locale: string; enabled: boolean }
  | { action: "permissions-manage-open"; locale: string; page: "available-tools" | "context-additions" }
  | {
      action: "permissions-manage-submit";
      locale: string;
      page: "available-tools" | "context-additions";
      includeElevenLabs: boolean;
      nonce: string;
    }
  | { action: "permissions-privacy-bypass-set"; locale: string; enabled: boolean }
  | { action: "mcp-range"; locale: string; rangeIndex: number }
  | { action: "mcp-retry"; locale: string; selectedId: number | "none" }
  | { action: "mcp-add-open"; locale: string }
  | { action: "mcp-add-submit"; locale: string; nonce: string }
  | { action: "mcp-set-enabled"; locale: string; entityId: number; enabled: boolean }
  | { action: "mcp-reconnect"; locale: string; entityId: number }
  | { action: "mcp-remove-prompt" | "mcp-remove-cancel" | "mcp-remove-confirm"; locale: string; entityId: number }
  | {
      action:
        | "st-presets-select"
        | "st-presets-retry"
        | "st-presets-none"
        | "st-presets-disable"
        | "st-presets-add-open";
      locale: string;
    }
  | { action: "st-presets-range"; locale: string; rangeIndex: number }
  | { action: "st-presets-add-submit"; locale: string; nonce: string }
  | {
      action:
        | "st-presets-nodes-open"
        | "st-presets-delete-prompt"
        | "st-presets-delete-cancel"
        | "st-presets-delete-confirm";
      locale: string;
      presetId: number;
    }
  | { action: "st-presets-nodes-range"; locale: string; presetId: number; rangeIndex: number }
  | { action: "st-presets-nodes-range-select"; locale: string; presetId: number }
  | { action: "st-presets-nodes-page"; locale: string; presetId: number; chooserPage: number }
  | { action: "st-presets-nodes-submit"; locale: string; presetId: number; nonce: string }
  | { action: "channels-log-open"; locale: string }
  | { action: "channels-log-submit"; locale: string; nonce: string }
  | { action: "channels-log-clear"; locale: string; channelId?: string }
  | { action: "channels-welcome-open"; locale: string }
  | ({ action: "channels-welcome-page-open"; locale: string } & PersonaPageTarget)
  | { action: "channels-welcome-submit"; locale: string; nonce: string }
  | { action: "channels-welcome-clear"; locale: string; channelId?: string }
  | { action: "channels-autoch-manage-open"; locale: string; start?: number }
  | { action: "channels-autoch-submit"; locale: string; start: number; fp: string; nonce: string }
  | { action: "channels-autoch-page"; locale: string; start: number }
  | { action: "channels-autoch-configure-open"; locale: string }
  | ({ action: "channels-autoch-page-open"; locale: string } & PersonaPageTarget)
  | { action: "channels-autoch-configure-submit"; locale: string; fp: string; nonce: string }
  | { action: "channels-autoch-threshold-open"; locale: string }
  | { action: "channels-autoch-threshold-submit"; locale: string; fp: string; nonce: string }
  | { action: "channels-private-manage-open"; locale: string; start?: number }
  | { action: "channels-private-submit"; locale: string; start: number; fp: string; nonce: string }
  | { action: "channels-private-page"; locale: string; start: number }
  | { action: "channels-rp-manage-open"; locale: string; start?: number }
  | { action: "channels-rp-submit"; locale: string; start: number; fp: string; nonce: string }
  | { action: "channels-rp-page"; locale: string; start: number }
  | { action: "channels-blocklist-manage-open"; locale: string; start?: number }
  | { action: "channels-blocklist-submit"; locale: string; start: number; fp: string; nonce: string }
  | { action: "channels-blocklist-page"; locale: string; start: number }
  | { action: "channels-overrides-select"; locale: string }
  | { action: "channels-overrides-prompt-open"; locale: string; channelId: string }
  | { action: "channels-overrides-prompt-submit"; locale: string; channelId: string; fp: string; nonce: string }
  | { action: "channels-overrides-prompt-clear"; locale: string; channelId: string; fp: string }
  | { action: "channels-overrides-context-note-open"; locale: string; channelId: string }
  | {
      action: "channels-overrides-context-note-submit";
      locale: string;
      channelId: string;
      fp: string;
      nonce: string;
    }
  | { action: "channels-overrides-text-open"; locale: string; channelId: string }
  | { action: "channels-overrides-text-provider-select"; locale: string; channelId: string; fp: string }
  | {
      action: "channels-overrides-text-model-range-select";
      locale: string;
      channelId: string;
      provider: string;
      fp: string;
    }
  | {
      action: "channels-overrides-text-model-submit";
      locale: string;
      channelId: string;
      provider: string;
      fp: string;
      nonce: string;
    }
  | { action: "channels-overrides-text-clear"; locale: string; channelId: string; fp: string }
  | {
      action: "retry";
      locale: string;
      category: ConfigCategory;
      page: ConfigPage;
      personaId?: number;
    };

type ConfigAction = ConfigPanelRoute["action"];

type ConfigRouteForAction<A extends ConfigAction> = ConfigPanelRoute extends infer R
  ? R extends { action: string }
    ? A extends R["action"]
      ? R & { action: A }
      : never
    : never
  : never;

export type ConfigRouteCodecs = {
  [A in ConfigAction]: RouteCodec<ConfigRouteForAction<A>>;
};

function parseConfigCategory(value: string | undefined): ConfigCategory | null {
  return CONFIG_CATEGORY_ORDER.includes(value as ConfigCategory) ? (value as ConfigCategory) : null;
}

function parseConfigPage(category: ConfigCategory, value: string | undefined): ConfigPage | null {
  if (!value) return null;
  return CONFIG_PAGES_BY_CATEGORY[category].includes(value as ConfigPage) ? (value as ConfigPage) : null;
}

function parseAddressingStyle(value: string | undefined): AddressingStyle | null {
  if (value === "masculine" || value === "feminine" || value === "neutral") return value;
  return null;
}

function parseFingerprint(value: string | undefined): string | null {
  return value && /^[A-Za-z0-9_-]{8}$/.test(value) ? value : null;
}

const categoryField: RouteFieldCodec<"category", ConfigCategory> = {
  key: "category",
  encode: (v) => String(v),
  decode: (v) => parseConfigCategory(v),
};

const personaCategoryField: RouteFieldCodec<"category", "persona"> = {
  key: "category",
  encode: (v) => String(v),
  decode: (v) => (v === "persona" ? v : null),
};

const naturalNudgeCategoryField: RouteFieldCodec<"category", NaturalNudgeCategory> = {
  key: "category",
  encode: (v) => String(v),
  decode: (v) =>
    (NATURAL_NUDGE_CATEGORIES as readonly string[]).includes(v ?? "") ? (v as NaturalNudgeCategory) : null,
};

const personaIdleNudgeIdField: RouteFieldCodec<"id", string> = {
  key: "id",
  encode: (v) => String(v),
  decode: (v) => (v && PERSONA_AUTHORED_IDLE_NUDGE_ID_PATTERN.test(v) ? v : null),
};

const pageField: RouteFieldCodec<"page", ConfigPage> = {
  key: "page",
  encode: (v) => String(v),
  decode: (v, r) => (r.category ? parseConfigPage(r.category as ConfigCategory, v) : null),
};

// Optional because selectors rendered before this field existed may still be open in Discord clients and must default
// to the first page.
const optionalPersonaPageField: RouteFieldCodec<"page", ConfigPage> = {
  key: "page",
  optional: true,
  encode: (v) => String(v),
  decode: (v) => parseConfigPage("persona", v),
};

const pluginsPageField: RouteFieldCodec<"page", "available-tools" | "context-additions"> = {
  key: "page",
  encode: (v) => String(v),
  decode: (v) => (v === "available-tools" || v === "context-additions" ? v : null),
};

const noticeVerbosityField: RouteFieldCodec<"verbosity", NoticeVerbosity> = {
  key: "verbosity",
  encode: (v) => String(v),
  decode: (v) => NOTICE_VERBOSITY_LEVELS.find((level) => level === v) ?? null,
};

const mcpRangeIndexField: RouteFieldCodec<"rangeIndex", number> = {
  key: "rangeIndex",
  encode: (v) => String(v),
  decode: (v) => parseNonNegativeInt(v),
};

const mcpSelectedIdField: RouteFieldCodec<"selectedId", number | "none"> = {
  key: "selectedId",
  encode: (v) => String(v),
  decode: (v) => (v === "none" ? "none" : parsePositiveId(v)),
};

const mcpEntityIdField: RouteFieldCodec<"entityId", number> = {
  key: "entityId",
  encode: (v) => String(v),
  decode: (v) => parsePositiveId(v),
};

const stPresetIdField: RouteFieldCodec<"presetId", number> = {
  key: "presetId",
  encode: (v) => String(v),
  decode: (v) => parsePositiveId(v),
};

const stRangeIndexField: RouteFieldCodec<"rangeIndex", number> = {
  key: "rangeIndex",
  encode: (v) => String(v),
  decode: (v) => parseNonNegativeInt(v),
};

const stChooserPageField: RouteFieldCodec<"chooserPage", number> = {
  key: "chooserPage",
  encode: (v) => String(v),
  decode: (v) => parseNonNegativeInt(v),
};

const personaIdField: RouteFieldCodec<"personaId", number> = {
  key: "personaId",
  encode: (v) => String(v),
  decode: (v) => parsePositiveId(v),
};

const optionalPersonaIdField: RouteFieldCodec<"personaId", number> = {
  key: "personaId",
  optional: true,
  encode: (v) => String(v),
  decode: (v) => parsePositiveId(v),
};

const startField: RouteFieldCodec<"start", number> = {
  key: "start",
  encode: (v) => String(v),
  decode: (v) => parseNonNegativeInt(v),
};

const optionalStartField: RouteFieldCodec<"start", number> = {
  key: "start",
  optional: true,
  encode: (v) => String(v),
  decode: (v) => parseNonNegativeInt(v),
};

const indexField: RouteFieldCodec<"index", number> = {
  key: "index",
  encode: (v) => String(v),
  decode: (v) => parseNonNegativeInt(v),
};

const styleField: RouteFieldCodec<"style", AddressingStyle> = {
  key: "style",
  encode: (v) => String(v),
  decode: (v) => parseAddressingStyle(v),
};

const fpField: RouteFieldCodec<"fp", string> = {
  key: "fp",
  encode: (v) => String(v),
  decode: (v) => parseFingerprint(v),
};

const nonceField: RouteFieldCodec<"nonce", string> = {
  key: "nonce",
  encode: (v) => String(v),
  decode: (v) => parseNonce(v),
};

function parseModelCapability(value: string | undefined): ConfigModelCapability | null {
  return CONFIG_MODEL_CAPABILITY_ORDER.includes(value as ConfigModelCapability)
    ? (value as ConfigModelCapability)
    : null;
}

const capabilityField: RouteFieldCodec<"capability", ConfigModelCapability> = {
  key: "capability",
  encode: (v) => String(v),
  decode: (v) => parseModelCapability(v),
};

const negativeField: RouteFieldCodec<"negative", boolean> = {
  key: "negative",
  encode: (v) => (v ? "1" : "0"),
  decode: (v) => (v === "1" ? true : v === "0" ? false : null),
};

const enabledField: RouteFieldCodec<"enabled", boolean> = {
  key: "enabled",
  encode: (v) => (v ? "1" : "0"),
  decode: (v) => (v === "1" ? true : v === "0" ? false : null),
};

const includeElevenLabsField: RouteFieldCodec<"includeElevenLabs", boolean> = {
  key: "includeElevenLabs",
  encode: (v) => (v ? "1" : "0"),
  decode: (v) => (v === "1" ? true : v === "0" ? false : null),
};

const providerField: RouteFieldCodec<"provider", string> = {
  key: "provider",
  encode: (v) => String(v).replace(/:/g, "~"),
  decode: (v) => (v ? v.replace(/~/g, ":") : null),
};

const channelIdField: RouteFieldCodec<"channelId", string> = {
  key: "channelId",
  optional: true,
  encode: (v) => String(v),
  decode: (v) => parseSnowflake(v),
};

const requiredChannelIdField: RouteFieldCodec<"channelId", string> = {
  key: "channelId",
  encode: (v) => String(v),
  decode: (v) => parseSnowflake(v),
};

export const CONFIG_ROUTE_CODECS: ConfigRouteCodecs = {
  "nudge-talk-select": { wireToken: "nn-talk", fields: [personaIdField] },
  "nudge-interest-select": { wireToken: "nn-int-select", fields: [personaIdField] },
  "nudge-interest-add-submit": { wireToken: "nn-int-add", fields: [personaIdField, nonceField] },
  "nudge-interest-edit-submit": {
    wireToken: "nn-int-edit",
    fields: [personaIdField, indexField, fpField, nonceField],
  },
  "nudge-interest-remove-open": { wireToken: "nn-int-rem-open", fields: [personaIdField] },
  "nudge-interest-generate": { wireToken: "nn-int-gen", fields: [personaIdField] },
  "nudge-interest-remove-submit": { wireToken: "nn-int-rem", fields: [personaIdField, fpField, nonceField] },
  "nudge-persona-select": { wireToken: "nnp-sel", fields: [personaIdField] },
  "nudge-persona-add-submit": {
    wireToken: "nnp-add",
    fields: [personaIdField, naturalNudgeCategoryField, nonceField],
  },
  "nudge-persona-edit-submit": {
    wireToken: "nnpe",
    fields: [personaIdField, personaIdleNudgeIdField, fpField, nonceField],
  },
  "nudge-persona-availability-select": { wireToken: "nnp-av-sel", fields: [personaIdField] },
  "nudge-persona-availability-submit": {
    wireToken: "nnp-av",
    fields: [personaIdField, personaIdleNudgeIdField, nonceField],
  },
  "nudge-persona-remove-open": { wireToken: "nnp-rm-open", fields: [personaIdField] },
  "nudge-persona-remove-submit": {
    wireToken: "nnp-rm",
    fields: [personaIdField, fpField, nonceField],
  },
  "nudge-persona-restore-view": { wireToken: "nnp-rv", fields: [personaIdField] },
  "nudge-persona-restore-confirm": { wireToken: "nnp-r", fields: [personaIdField, nonceField] },
  "nudge-persona-restore-cancel": { wireToken: "nnp-rc", fields: [personaIdField] },
  "nudge-idle-nudges-set": { wireToken: "nn-idle-set", fields: [enabledField] },
  "nudge-heat-adjust": {
    wireToken: "nn-heat",
    fields: [
      {
        key: "direction",
        encode: (value) => String(value),
        decode: (value) => (value === "up" || value === "down" ? value : null),
      },
    ],
  },
  "nudge-weights-open": { wireToken: "nn-weights-open", fields: [] },
  "nudge-weights-submit": { wireToken: "nn-weights", fields: [nonceField] },
  "nudge-channels-select": { wireToken: "nn-channels", fields: [] },
  "nudge-provider": { wireToken: "nn-provider", fields: [] },
  "nudge-model-submit": { wireToken: "nn-model", fields: [providerField, nonceField] },
  "nudge-checker-provider": { wireToken: "nn-checker", fields: [] },
  "nudge-checker-model-submit": { wireToken: "nn-checker-model", fields: [providerField, nonceField] },
  "nudge-checker-decision-submit": { wireToken: "nn-checker-decision", fields: [providerField, nonceField] },
  "nudge-idle-nudges-frequency-select": { wireToken: "nn-idle-frequency", fields: [] },
  "nudge-active-nudges-set": { wireToken: "nn-active-set", fields: [enabledField] },
  "nudge-active-nudges-frequency-select": { wireToken: "nn-active-frequency", fields: [] },
  "draft-set": { wireToken: "draft-set", fields: [enabledField] },
  "draft-items-open": { wireToken: "draft-items-open", fields: [] },
  "draft-items-submit": { wireToken: "draft-items-submit", fields: [nonceField] },
  "draft-prompt-open": { wireToken: "draft-prompt-open", fields: [] },
  "draft-default": { wireToken: "draft-default", fields: [] },
  "draft-prompt-submit": { wireToken: "draft-prompt-submit", fields: [nonceField] },
  "draft-provider": { wireToken: "draft-provider", fields: [] },
  "draft-model-submit": { wireToken: "draft-model-submit", fields: [providerField, nonceField] },
  "draft-checker-select": { wireToken: "draft-checker-select", fields: [startField, fpField] },
  category: { wireToken: "category", fields: [categoryField, pageField] },
  page: { wireToken: "page", fields: [categoryField, pageField] },
  "persona-page-select": {
    wireToken: "persona-page-select",
    fields: [personaCategoryField, pageField, personaIdField],
  },
  "persona-select": { wireToken: "persona-select", fields: [personaIdField, optionalPersonaPageField] },
  "persona-page": { wireToken: "persona-page", fields: [personaIdField, startField, optionalPersonaPageField] },
  "voice-select": { wireToken: "voice-select", fields: [personaIdField] },
  "voice-provider-open": { wireToken: "voice-provider-open", fields: [personaIdField] },
  "voice-provider-page": { wireToken: "voice-provider-page", fields: [personaIdField, startField] },
  "voice-page": { wireToken: "voice-page", fields: [personaIdField, startField] },
  "voice-chooser-cancel": { wireToken: "voice-choose-cancel", fields: [personaIdField] },
  "voice-priority-design": { wireToken: "voice-priority-design", fields: [personaIdField] },
  "voice-priority-clone": { wireToken: "voice-priority-clone", fields: [personaIdField] },
  "voice-provider-clear": { wireToken: "voice-provider-clear", fields: [personaIdField] },
  "voice-live-open": { wireToken: "voice-live-open", fields: [personaIdField] },
  "voice-live-submit": { wireToken: "voice-live-sub", fields: [personaIdField, nonceField] },
  "voice-name-open": { wireToken: "voice-name-open", fields: [personaIdField] },
  "voice-name-submit": { wireToken: "voice-name-sub", fields: [personaIdField, nonceField] },
  "voice-design-open": { wireToken: "voice-design-open", fields: [personaIdField] },
  "voice-design-submit": { wireToken: "voice-design-sub", fields: [personaIdField, nonceField] },
  "voice-design-remove": { wireToken: "voice-design-rem", fields: [personaIdField] },
  "voice-sample-assign-submit": { wireToken: "voice-sample-assign", fields: [personaIdField, nonceField] },
  "avatar-open": { wireToken: "avatar-open", fields: [personaIdField] },
  "avatar-submit": { wireToken: "avatar-submit", fields: [personaIdField, nonceField] },
  "rename-open": { wireToken: "rename-open", fields: [personaIdField] },
  "rename-submit": { wireToken: "rename-submit", fields: [personaIdField, nonceField] },
  "naming-open": { wireToken: "naming-open", fields: [personaIdField, styleField] },
  "naming-submit": { wireToken: "naming-submit", fields: [personaIdField, styleField, nonceField] },
  "trigger-add-open": { wireToken: "trig-add-open", fields: [personaIdField] },
  "trigger-add-submit": { wireToken: "trig-add-sub", fields: [personaIdField, nonceField] },
  "trigger-remove-open": { wireToken: "trig-rem-open", fields: [personaIdField] },
  "trigger-remove-submit": { wireToken: "trig-rem-sub", fields: [personaIdField, fpField, nonceField] },
  "attribute-select": { wireToken: "attr-select", fields: [personaIdField] },
  "attribute-page": { wireToken: "attr-page", fields: [personaIdField, startField] },
  "attribute-add-submit": { wireToken: "attr-add-sub", fields: [personaIdField, nonceField] },
  "attribute-edit-open": { wireToken: "attr-edit-open", fields: [personaIdField, indexField, fpField] },
  "attribute-edit-submit": {
    wireToken: "attr-edit-sub",
    fields: [personaIdField, indexField, fpField, nonceField],
  },
  "attribute-remove": { wireToken: "attr-remove", fields: [personaIdField, indexField, fpField] },
  "dialogue-select": { wireToken: "dlg-select", fields: [personaIdField] },
  "dialogue-page": { wireToken: "dlg-page", fields: [personaIdField, startField] },
  "dialogue-add-submit": { wireToken: "dlg-add-sub", fields: [personaIdField, nonceField] },
  "dialogue-edit-open": { wireToken: "dlg-edit-open", fields: [personaIdField, indexField, fpField] },
  "dialogue-edit-submit": {
    wireToken: "dlg-edit-sub",
    fields: [personaIdField, indexField, fpField, nonceField],
  },
  "dialogue-remove": { wireToken: "dlg-remove", fields: [personaIdField, indexField, fpField] },
  "promote-view": { wireToken: "promote-view", fields: [personaIdField] },
  "promote-confirm": { wireToken: "promote-confirm", fields: [personaIdField, nonceField] },
  "promote-cancel": { wireToken: "promote-cancel", fields: [personaIdField] },
  "resync-view": { wireToken: "resync-view", fields: [personaIdField] },
  "resync-confirm": { wireToken: "resync-confirm", fields: [personaIdField, nonceField] },
  "resync-cancel": { wireToken: "resync-cancel", fields: [personaIdField] },
  "server-memory-open": { wireToken: "server-memory", fields: [personaIdField] },
  "personal-memory-open": { wireToken: "personal-memory", fields: [personaIdField] },
  "stm-edit-open": { wireToken: "stm-edit-open", fields: [personaIdField] },
  "stm-edit-submit": { wireToken: "stm-edit-submit", fields: [personaIdField, nonceField] },
  "conditioning-open": { wireToken: "conditioning-open", fields: [personaIdField] },
  "conditioning-submit": { wireToken: "conditioning-submit", fields: [personaIdField, fpField, nonceField] },
  "image-tags-open": { wireToken: "image-tags-open", fields: [personaIdField] },
  "image-tags-submit": { wireToken: "image-tags-submit", fields: [personaIdField, nonceField] },
  "attg-open": { wireToken: "attg-open", fields: [personaIdField] },
  "attg-submit": { wireToken: "attg-submit", fields: [personaIdField, nonceField] },
  "attg-clear-all": { wireToken: "attg-clear-all", fields: [personaIdField] },
  "character-reference-open": { wireToken: "char-ref-open", fields: [personaIdField] },
  "character-reference-submit": { wireToken: "char-ref-submit", fields: [personaIdField, nonceField] },
  "character-reference-clear-view": { wireToken: "char-ref-clear-view", fields: [personaIdField] },
  "character-reference-clear-confirm": {
    wireToken: "char-ref-clear-confirm",
    fields: [personaIdField, nonceField],
  },
  "character-reference-clear-cancel": { wireToken: "char-ref-clear-cancel", fields: [personaIdField] },
  "prompt-open": { wireToken: "prompt-open", fields: [personaIdField] },
  "prompt-submit": { wireToken: "prompt-submit", fields: [personaIdField, nonceField] },
  "prompt-remove": { wireToken: "prompt-remove", fields: [personaIdField] },
  "context-note-open": { wireToken: "context-open", fields: [personaIdField] },
  "context-note-submit": { wireToken: "context-submit", fields: [personaIdField, nonceField] },
  "humanizer-open": { wireToken: "humanizer-open", fields: [personaIdField] },
  "humanizer-submit": { wireToken: "humanizer-submit", fields: [personaIdField, nonceField] },
  "humanizer-clear": { wireToken: "humanizer-clear", fields: [personaIdField] },
  "text-override-open": { wireToken: "text-override-open", fields: [personaIdField] },
  "text-override-provider-select": { wireToken: "text-override-provider-select", fields: [personaIdField] },
  "text-override-model-select": {
    wireToken: "text-override-model-select",
    fields: [personaIdField, providerField],
  },
  "text-override-model-submit": {
    wireToken: "text-model-submit",
    fields: [personaIdField, providerField, nonceField],
  },
  "text-override-model-page": {
    wireToken: "text-override-model-page",
    fields: [personaIdField, providerField, startField],
  },
  "text-override-clear": { wireToken: "text-override-clear", fields: [personaIdField] },
  "sprite-select": { wireToken: "sprite-select", fields: [personaIdField] },
  "sprite-page": { wireToken: "sprite-page", fields: [personaIdField, startField] },
  "sprite-add-submit": { wireToken: "sprite-add-sub", fields: [personaIdField, nonceField] },
  "sprite-edit-open": { wireToken: "sprite-edit-open", fields: [personaIdField, indexField, fpField] },
  "sprite-edit-submit": {
    wireToken: "sprite-edit-sub",
    fields: [personaIdField, indexField, fpField, nonceField],
  },
  "sprite-remove-view": { wireToken: "sprite-rem-view", fields: [personaIdField, indexField, fpField] },
  "sprite-remove-confirm": {
    wireToken: "sprite-rem-confirm",
    fields: [personaIdField, indexField, fpField, nonceField],
  },
  "sprite-remove-cancel": { wireToken: "sprite-rem-cancel", fields: [personaIdField] },
  "sprite-import-open": { wireToken: "sprite-import-open", fields: [personaIdField] },
  "sprite-import-submit": { wireToken: "sprite-import-sub", fields: [personaIdField, nonceField] },
  "sprite-export": { wireToken: "sprite-export", fields: [personaIdField] },
  ...imageModelRouteCodecs,
  "model-provider-select": { wireToken: "model-prov-select", fields: [capabilityField] },
  "model-modal-submit": { wireToken: "model-modal", fields: [capabilityField, providerField, nonceField] },
  "parameters-provider-select": { wireToken: "param-prov-select", fields: [] },
  "nai-preset-select": { wireToken: "nai-preset-select", fields: [startField, fpField] },
  "sampling-open": { wireToken: "sampling-open", fields: [providerField] },
  "sampling-submit": { wireToken: "sampling-sub", fields: [providerField, nonceField] },
  "generation-open": { wireToken: "generation-open", fields: [providerField] },
  "generation-submit": { wireToken: "generation-sub", fields: [providerField, nonceField] },
  "stop-add-open": { wireToken: "stop-add-open", fields: [] },
  "stop-add-submit": { wireToken: "stop-add-sub", fields: [nonceField] },
  "stop-manage-open": { wireToken: "stop-man-open", fields: [] },
  "stop-manage-submit": { wireToken: "stop-man-sub", fields: [fpField, nonceField] },
  "logit-add-open": { wireToken: "logit-add-open", fields: [] },
  "logit-add-submit": { wireToken: "logit-add-sub", fields: [nonceField] },
  "logit-upload-open": { wireToken: "logit-up-open", fields: [] },
  "logit-upload-submit": { wireToken: "logit-up-sub", fields: [nonceField] },
  "logit-manage-select": { wireToken: "logit-man-select", fields: [] },
  "logit-manage-open": { wireToken: "logit-man-open", fields: [startField] },
  "logit-manage-submit": { wireToken: "logit-man-sub", fields: [startField, fpField, nonceField] },
  "fallback-provider-select": { wireToken: "fb-prov-select", fields: [] },
  "fallback-provider-page": { wireToken: "fb-prov-page", fields: [providerField, startField] },
  "fallback-provider-range": { wireToken: "fb-prov-rng", fields: [startField] },
  "fallback-submit": { wireToken: "fb-sub", fields: [providerField, startField, nonceField] },
  "randomizer-set": { wireToken: "randomizer-set", fields: [enabledField] },
  "image-tags-default-open": { wireToken: "img-tags-open", fields: [negativeField] },
  "image-tags-default-submit": { wireToken: "img-tags-sub", fields: [negativeField, nonceField] },
  "image-style-select": { wireToken: "img-style", fields: [fpField] },
  "image-style-submit": { wireToken: "img-style-save", fields: [indexField, fpField, nonceField] },
  "image-style-default-open": { wireToken: "img-style-default", fields: [fpField] },
  "image-style-default-submit": { wireToken: "img-style-default-sub", fields: [fpField, nonceField] },
  "image-style-delete": { wireToken: "img-style-delete", fields: [] },
  "image-style-delete-select": { wireToken: "img-style-pick", fields: [fpField] },
  "image-style-delete-confirm": { wireToken: "img-style-confirm", fields: [indexField, fpField] },
  "nai-parameters-open": { wireToken: "nai-params-open", fields: [] },
  "nai-parameters-submit": { wireToken: "nai-params-sub", fields: [nonceField] },
  "tts-parameters-open": { wireToken: "tts-params-open", fields: [] },
  "tts-parameters-submit": { wireToken: "tts-params-sub", fields: [nonceField] },
  "voice-reply-speaker-turns-select": { wireToken: "voice-reply-turns", fields: [] },
  "voice-sample-import-page": { wireToken: "vsample-import-page", fields: [startField] },
  "voice-sample-import-select": { wireToken: "vsample-import-sel", fields: [startField] },
  "voice-sample-select": { wireToken: "vsample-select", fields: [startField] },
  "voice-sample-page": { wireToken: "vsample-page", fields: [startField] },
  "voice-sample-add-open": { wireToken: "vsample-add-open", fields: [] },
  "voice-sample-add-submit": { wireToken: "vsample-add-sub", fields: [nonceField] },
  "voice-sample-remove-view": { wireToken: "vsample-rem-view", fields: [indexField, fpField] },
  "voice-sample-remove-confirm": { wireToken: "vsample-rem-conf", fields: [indexField, fpField, nonceField] },
  "voice-sample-remove-cancel": { wireToken: "vsample-rem-cancel", fields: [] },
  "behavior-prompt-open": { wireToken: "beh-prompt-open", fields: [] },
  "behavior-prompt-submit": { wireToken: "beh-prompt-sub", fields: [nonceField] },
  "behavior-preset-open": { wireToken: "beh-preset-open", fields: [] },
  "behavior-preset-submit": { wireToken: "beh-preset-sub", fields: [nonceField] },
  "behavior-prompt-remove": { wireToken: "beh-prompt-remove", fields: [] },
  "behavior-prefill-open": { wireToken: "beh-prefill-open", fields: [] },
  "behavior-prefill-submit": { wireToken: "beh-prefill-sub", fields: [nonceField] },
  "behavior-context-open": { wireToken: "beh-context-open", fields: [] },
  "behavior-context-submit": { wireToken: "beh-context-sub", fields: [nonceField] },
  "behavior-humanizer-open": { wireToken: "beh-humanizer-open", fields: [] },
  "behavior-humanizer-submit": { wireToken: "beh-humanizer-sub", fields: [nonceField] },
  "behavior-fetch-open": { wireToken: "beh-fetch-open", fields: [] },
  "behavior-fetch-submit": { wireToken: "beh-fetch-sub", fields: [nonceField] },
  "behavior-timezone-open": { wireToken: "beh-timezone-open", fields: [] },
  "behavior-timezone-submit": { wireToken: "beh-timezone-sub", fields: [nonceField] },
  "behavior-random-add-open": { wireToken: "beh-random-add-open", fields: [] },
  "behavior-random-add-page-open": { wireToken: "behavior-random-add-page-open", fields: personaPageFields },
  "behavior-random-add-submit": { wireToken: "beh-random-add-sub", fields: [nonceField] },
  "behavior-random-remove-open": { wireToken: "beh-random-rem-open", fields: [optionalStartField] },
  "behavior-random-remove-select": { wireToken: "beh-random-rem-select", fields: [] },
  "behavior-random-remove-page": { wireToken: "beh-random-rem-page", fields: [startField] },
  "behavior-random-remove-cancel": { wireToken: "beh-random-rem-cancel", fields: [optionalStartField] },
  "behavior-random-remove-submit": { wireToken: "beh-random-rem-sub", fields: [startField, fpField, nonceField] },
  "behavior-limits-open": { wireToken: "beh-limits-open", fields: [] },
  "behavior-limits-submit": { wireToken: "beh-limits-sub", fields: [nonceField] },
  "behavior-dtm-set": { wireToken: "beh-dtm-set", fields: [enabledField] },
  "behavior-always-set": { wireToken: "beh-always-set", fields: [enabledField] },
  "behavior-retry-set": { wireToken: "beh-retry-set", fields: [enabledField] },
  "behavior-continue-set": { wireToken: "beh-continue-set", fields: [enabledField] },
  "behavior-cooldown-open": { wireToken: "beh-cooldown-open", fields: [] },
  "behavior-cooldown-submit": { wireToken: "beh-cooldown-sub", fields: [nonceField] },
  "behavior-tool-mode-set": { wireToken: "beh-tool-mode-set", fields: [enabledField] },
  "behavior-tool-context-open": { wireToken: "beh-tool-context-open", fields: [] },
  "behavior-tool-context-submit": { wireToken: "beh-tool-context-sub", fields: [nonceField] },
  "behavior-tool-trigger-add-open": { wireToken: "beh-tool-trigger-add-open", fields: [] },
  "behavior-tool-trigger-add-submit": { wireToken: "beh-tool-trigger-add-sub", fields: [nonceField] },
  "behavior-tool-trigger-remove-open": { wireToken: "beh-tool-trigger-remove-open", fields: [] },
  "behavior-tool-trigger-remove-submit": { wireToken: "beh-tool-trigger-remove-sub", fields: [nonceField] },
  "behavior-send-limit-open": { wireToken: "beh-send-limit-open", fields: [] },
  "behavior-send-limit-submit": { wireToken: "beh-send-limit-sub", fields: [nonceField] },
  "behavior-self-debug-set": { wireToken: "beh-self-debug-set", fields: [enabledField] },
  "behavior-notice-visibility-open": { wireToken: "beh-notices-open", fields: [] },
  "behavior-notice-visibility-submit": { wireToken: "beh-notices-sub", fields: [nonceField] },
  "behavior-notice-verbosity-set": { wireToken: "beh-notice-verbosity-set", fields: [noticeVerbosityField] },
  "behavior-speech-transcripts-set": { wireToken: "beh-transcripts-set", fields: [enabledField] },
  "behavior-memory-tagging-open": { wireToken: "beh-memory-tag-open", fields: [] },
  "behavior-memory-tagging-submit": { wireToken: "beh-memory-tag-sub", fields: [nonceField] },
  "behavior-stm-enabled-set": { wireToken: "beh-stm-enabled-set", fields: [enabledField] },
  "behavior-stm-parameters-open": { wireToken: "beh-stm-params-open", fields: [] },
  "behavior-stm-parameters-submit": { wireToken: "beh-stm-params-sub", fields: [nonceField] },
  "behavior-stm-categories-open": { wireToken: "beh-stm-categories-open", fields: [] },
  "behavior-stm-categories-submit": { wireToken: "beh-stm-categories-sub", fields: [nonceField] },
  "behavior-stm-prompt-open": { wireToken: "beh-stm-prompt-open", fields: [] },
  "behavior-stm-prompt-submit": { wireToken: "beh-stm-prompt-sub", fields: [nonceField] },
  "motion-viewer-open": { wireToken: "motion-open", fields: [] },
  "motion-viewer-submit": { wireToken: "motion-sub", fields: [nonceField] },
  "permissions-tool-use-set": { wireToken: "perm-tool-use-set", fields: [enabledField] },
  "permissions-manage-open": { wireToken: "perm-manage-open", fields: [pluginsPageField] },
  "permissions-manage-submit": {
    wireToken: "perm-manage-submit",
    fields: [pluginsPageField, includeElevenLabsField, nonceField],
  },
  "permissions-privacy-bypass-set": { wireToken: "perm-privacy-set", fields: [enabledField] },
  "mcp-range": { wireToken: "mcp-range", fields: [mcpRangeIndexField] },
  "mcp-retry": { wireToken: "mcp-retry", fields: [mcpSelectedIdField] },
  "mcp-add-open": { wireToken: "mcp-add-open", fields: [] },
  "mcp-add-submit": { wireToken: "mcp-add-submit", fields: [nonceField] },
  "mcp-set-enabled": { wireToken: "mcp-set-enabled", fields: [mcpEntityIdField, enabledField] },
  "mcp-reconnect": { wireToken: "mcp-reconnect", fields: [mcpEntityIdField] },
  "mcp-remove-prompt": { wireToken: "mcp-remove-prompt", fields: [mcpEntityIdField] },
  "mcp-remove-cancel": { wireToken: "mcp-remove-cancel", fields: [mcpEntityIdField] },
  "mcp-remove-confirm": { wireToken: "mcp-remove-confirm", fields: [mcpEntityIdField] },
  "st-presets-select": { wireToken: "st-presets-select", fields: [] },
  "st-presets-retry": { wireToken: "st-presets-retry", fields: [] },
  "st-presets-none": { wireToken: "st-presets-none", fields: [] },
  "st-presets-disable": { wireToken: "st-presets-disable", fields: [] },
  "st-presets-add-open": { wireToken: "st-presets-add-open", fields: [] },
  "st-presets-range": { wireToken: "st-presets-range", fields: [stRangeIndexField] },
  "st-presets-add-submit": { wireToken: "st-presets-add-submit", fields: [nonceField] },
  "st-presets-nodes-open": { wireToken: "st-presets-nodes-open", fields: [stPresetIdField] },
  "st-presets-delete-prompt": { wireToken: "st-presets-delete-prompt", fields: [stPresetIdField] },
  "st-presets-delete-cancel": { wireToken: "st-presets-delete-cancel", fields: [stPresetIdField] },
  "st-presets-delete-confirm": { wireToken: "st-presets-delete-confirm", fields: [stPresetIdField] },
  "st-presets-nodes-range": {
    wireToken: "st-presets-nodes-range",
    fields: [stPresetIdField, stRangeIndexField],
  },
  "st-presets-nodes-range-select": { wireToken: "st-presets-nodes-range-select", fields: [stPresetIdField] },
  "st-presets-nodes-page": {
    wireToken: "st-presets-nodes-page",
    fields: [stPresetIdField, stChooserPageField],
  },
  "st-presets-nodes-submit": {
    wireToken: "st-presets-nodes-submit",
    fields: [stPresetIdField, nonceField],
  },
  "channels-log-open": { wireToken: "channels-log-open", fields: [] },
  "channels-log-submit": { wireToken: "channels-log-submit", fields: [nonceField] },
  "channels-log-clear": { wireToken: "channels-log-clear", fields: [channelIdField] },
  "channels-welcome-open": { wireToken: "channels-welcome-open", fields: [] },
  "channels-welcome-page-open": { wireToken: "channels-welcome-page-open", fields: personaPageFields },
  "channels-welcome-submit": { wireToken: "channels-welcome-submit", fields: [nonceField] },
  "channels-welcome-clear": { wireToken: "channels-welcome-clear", fields: [channelIdField] },
  "channels-autoch-manage-open": { wireToken: "autoch-manage-open", fields: [optionalStartField] },
  "channels-autoch-submit": { wireToken: "autoch-submit", fields: [startField, fpField, nonceField] },
  "channels-autoch-page": { wireToken: "autoch-page", fields: [startField] },
  "channels-autoch-configure-open": { wireToken: "autoch-config-open", fields: [] },
  "channels-autoch-page-open": { wireToken: "channels-autoch-page-open", fields: personaPageFields },
  "channels-autoch-configure-submit": { wireToken: "autoch-config-submit", fields: [fpField, nonceField] },
  "channels-autoch-threshold-open": { wireToken: "autoch-threshold-open", fields: [] },
  "channels-autoch-threshold-submit": { wireToken: "autoch-threshold-submit", fields: [fpField, nonceField] },
  "channels-private-manage-open": { wireToken: "private-manage-open", fields: [optionalStartField] },
  "channels-private-submit": { wireToken: "private-submit", fields: [startField, fpField, nonceField] },
  "channels-private-page": { wireToken: "private-page", fields: [startField] },
  "channels-rp-manage-open": { wireToken: "rp-manage-open", fields: [optionalStartField] },
  "channels-rp-submit": { wireToken: "rp-submit", fields: [startField, fpField, nonceField] },
  "channels-rp-page": { wireToken: "rp-page", fields: [startField] },
  "channels-blocklist-manage-open": { wireToken: "blocklist-manage-open", fields: [optionalStartField] },
  "channels-blocklist-submit": { wireToken: "blocklist-submit", fields: [startField, fpField, nonceField] },
  "channels-blocklist-page": { wireToken: "blocklist-page", fields: [startField] },
  "channels-overrides-select": { wireToken: "ch-ov-select", fields: [] },
  "channels-overrides-prompt-open": { wireToken: "ch-ov-p-open", fields: [requiredChannelIdField] },
  "channels-overrides-prompt-submit": {
    wireToken: "ch-ov-p-submit",
    fields: [requiredChannelIdField, fpField, nonceField],
  },
  "channels-overrides-prompt-clear": {
    wireToken: "ch-ov-p-clear",
    fields: [requiredChannelIdField, fpField],
  },
  "channels-overrides-context-note-open": { wireToken: "ch-ov-c-open", fields: [requiredChannelIdField] },
  "channels-overrides-context-note-submit": {
    wireToken: "ch-ov-c-submit",
    fields: [requiredChannelIdField, fpField, nonceField],
  },
  "channels-overrides-text-open": { wireToken: "ch-ov-t-open", fields: [requiredChannelIdField] },
  "channels-overrides-text-provider-select": {
    wireToken: "ch-ov-t-provider",
    fields: [requiredChannelIdField, fpField],
  },
  "channels-overrides-text-model-range-select": {
    wireToken: "ch-ov-t-range",
    fields: [requiredChannelIdField, providerField, fpField],
  },
  "channels-overrides-text-model-submit": {
    wireToken: "ch-ov-t-submit",
    fields: [requiredChannelIdField, providerField, fpField, nonceField],
  },
  "channels-overrides-text-clear": {
    wireToken: "ch-ov-t-clear",
    fields: [requiredChannelIdField, fpField],
  },
  retry: { wireToken: "retry", fields: [categoryField, pageField, optionalPersonaIdField] },
};

const CODECS_BY_WIRE_TOKEN = indexCodecsByWireToken<ConfigAction, ConfigPanelRoute>(CONFIG_ROUTE_CODECS);

export function buildConfigRouteSegments(route: ConfigPanelRoute): string[] {
  return buildRouteSegments(CONFIG_ROUTE_CODECS[route.action], route);
}

export function buildConfigRouteId(route: ConfigPanelRoute): string {
  return buildInteractionRouteId(CONFIG_ROUTE_NAMESPACE, CONFIG_ROUTE_VERSION, ...buildConfigRouteSegments(route));
}

export const CONFIG_MCP_PANEL_ROUTE_ADAPTER: McpsPanelRouteAdapter = {
  namespace: CONFIG_ROUTE_NAMESPACE,
  version: CONFIG_ROUTE_VERSION,
  buildRouteId: (route: McpsPanelRouteInput) => {
    switch (route.action) {
      case "range":
        return buildConfigRouteId({ action: "mcp-range", locale: route.locale, rangeIndex: route.rangeIndex });
      case "retry":
        return buildConfigRouteId({ action: "mcp-retry", locale: route.locale, selectedId: route.selectedId });
      case "add-open":
        return buildConfigRouteId({ action: "mcp-add-open", locale: route.locale });
      case "add-submit":
        return buildConfigRouteId({ action: "mcp-add-submit", locale: route.locale, nonce: route.nonce });
      case "set-enabled":
        return buildConfigRouteId({
          action: "mcp-set-enabled",
          locale: route.locale,
          entityId: route.entityId,
          enabled: route.enabled,
        });
      case "reconnect":
        return buildConfigRouteId({ action: "mcp-reconnect", locale: route.locale, entityId: route.entityId });
      case "remove-prompt":
        return buildConfigRouteId({ action: "mcp-remove-prompt", locale: route.locale, entityId: route.entityId });
      case "remove-cancel":
        return buildConfigRouteId({ action: "mcp-remove-cancel", locale: route.locale, entityId: route.entityId });
      case "remove-confirm":
        return buildConfigRouteId({ action: "mcp-remove-confirm", locale: route.locale, entityId: route.entityId });
    }
  },
  buildRangeSegments: (locale, rangeIndex) => buildConfigRouteSegments({ action: "mcp-range", locale, rangeIndex }),
};

type ConfigStPresetsPanelRoute = Extract<ConfigPanelRoute, { action: `st-presets-${string}` }>;

function buildConfigStPresetsRoute(route: StPresetsPanelRoute): ConfigStPresetsPanelRoute {
  switch (route.action) {
    case "select":
    case "retry":
    case "none":
    case "disable":
    case "add-open":
      return { action: `st-presets-${route.action}`, locale: route.locale } as ConfigStPresetsPanelRoute;
    case "range":
      return { action: "st-presets-range", locale: route.locale, rangeIndex: route.rangeIndex };
    case "add-submit":
      return { action: "st-presets-add-submit", locale: route.locale, nonce: route.nonce };
    case "nodes-open":
    case "delete-prompt":
    case "delete-cancel":
    case "delete-confirm":
      return { action: `st-presets-${route.action}`, locale: route.locale, presetId: route.presetId };
    case "nodes-range":
      return {
        action: "st-presets-nodes-range",
        locale: route.locale,
        presetId: route.presetId,
        rangeIndex: route.rangeIndex,
      };
    case "nodes-range-select":
      return { action: "st-presets-nodes-range-select", locale: route.locale, presetId: route.presetId };
    case "nodes-page":
      return {
        action: "st-presets-nodes-page",
        locale: route.locale,
        presetId: route.presetId,
        chooserPage: route.chooserPage,
      };
    case "nodes-submit":
      return {
        action: "st-presets-nodes-submit",
        locale: route.locale,
        presetId: route.presetId,
        nonce: route.nonce,
      };
  }
}

function parseConfigStPresetsRoute(route: ConfigPanelRoute): StPresetsPanelRoute | null {
  switch (route.action) {
    case "st-presets-select":
    case "st-presets-retry":
    case "st-presets-none":
    case "st-presets-disable":
    case "st-presets-add-open":
      return {
        action: route.action.slice("st-presets-".length) as Extract<
          StPresetsAction,
          "select" | "retry" | "none" | "disable" | "add-open"
        >,
        locale: route.locale,
      };
    case "st-presets-range":
      return { action: "range", locale: route.locale, rangeIndex: route.rangeIndex };
    case "st-presets-add-submit":
      return { action: "add-submit", locale: route.locale, nonce: route.nonce };
    case "st-presets-nodes-open":
    case "st-presets-delete-prompt":
    case "st-presets-delete-cancel":
    case "st-presets-delete-confirm":
      return {
        action: route.action.slice("st-presets-".length) as StPresetsAction,
        locale: route.locale,
        presetId: route.presetId,
      } as StPresetsPanelRoute;
    case "st-presets-nodes-range":
      return {
        action: "nodes-range",
        locale: route.locale,
        presetId: route.presetId,
        rangeIndex: route.rangeIndex,
      };
    case "st-presets-nodes-range-select":
      return { action: "nodes-range-select", locale: route.locale, presetId: route.presetId };
    case "st-presets-nodes-page":
      return {
        action: "nodes-page",
        locale: route.locale,
        presetId: route.presetId,
        chooserPage: route.chooserPage,
      };
    case "st-presets-nodes-submit":
      return {
        action: "nodes-submit",
        locale: route.locale,
        presetId: route.presetId,
        nonce: route.nonce,
      };
    default:
      return null;
  }
}

export const CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER: StPresetsPanelRouteAdapter = {
  namespace: CONFIG_ROUTE_NAMESPACE,
  version: CONFIG_ROUTE_VERSION,
  buildRouteId: (route) => buildConfigRouteId(buildConfigStPresetsRoute(route)),
  buildRouteSegments: (route) => buildConfigRouteSegments(buildConfigStPresetsRoute(route)),
  parseRoute: (route) => {
    const parsed = parseConfigPanelRoute(route);
    return parsed ? parseConfigStPresetsRoute(parsed) : null;
  },
};

export function parseConfigPanelRoute(route: ParsedInteractionRoute): ConfigPanelRoute | null {
  if (route.namespace !== CONFIG_ROUTE_NAMESPACE || route.version !== CONFIG_ROUTE_VERSION) {
    return null;
  }

  const [rawWireToken, rawLocale, ...tail] = route.segments;
  if (!rawWireToken || !rawLocale) return null;

  const locale = parseLocale(rawLocale);
  if (!locale) return null;

  const entry = CODECS_BY_WIRE_TOKEN.get(rawWireToken);
  if (!entry) return null;

  return decodeRouteSegments(entry.codec, entry.action, locale, tail);
}
