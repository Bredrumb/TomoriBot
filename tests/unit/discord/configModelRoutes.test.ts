import { beforeAll, describe, expect, it, spyOn } from "bun:test";
import type { Client } from "discord.js";
import type { SavedProviderConfigRow, TomoriState } from "@/types/db/schema";
import type { PanelReadStatus } from "@/types/discord/panel";
import { IMAGE_STYLE_LIMIT, type ImageStyleSnippet } from "@/types/imageStyleSnippet";
import * as tomoriStateCache from "@/utils/cache/tomoriStateCache";
import { configRepository, llmModelRepo, llmOverrideRepo, llmProviderRepo } from "@/utils/db/repositories";
import * as ragAvailability from "@/utils/db/ragAvailability";
import { ragRepository, serverMemoryRepository } from "@/utils/db/repositories";
import * as credentialResolver from "@/utils/provider/credentialResolver";
import {
  currentProviderUsageContext,
  ProviderRequestDeniedError,
  registerProviderUsageReporter,
  type ProviderUsageReport,
  withProviderUsageContext,
} from "@/utils/provider/providerUsage";
import {
  buildConfigRouteId,
  CONFIG_MODEL_CLEAR_VALUE,
  CONFIG_MODEL_PAGE_SIZE,
  CONFIG_MODEL_CAPABILITY_ORDER,
  CONFIG_NAI_PRESET_NEXT_VALUE,
  CONFIG_NAI_PRESET_PAGE_SIZE,
  computeNaiPresetFingerprint,
  computeImageStyleFingerprint,
  type ConfigModelCapability,
} from "@/utils/discord/configPanelCatalog";
import {
  filterProvidersForCapability,
  isNaiPipelineProvider,
  configModelOperations,
  loadConfigModelProviders,
  type ConfigModelOperations,
} from "@/utils/discord/interactions/configModelOperations";
import {
  decodeConfigProviderPageValue,
  decodeConfigProviderRangeValue,
  encodeConfigProviderPageValue,
  loadConfigFallbacksView,
  loadConfigImageGenerationView,
  loadConfigParametersView,
  loadConfigSwitchModelsView,
} from "@/utils/discord/interactions/configModelLoaders";
import { createConfigInteractionRoute } from "@/utils/discord/interactions/configRoutes";
import type { ConfigRouteDependencies, ConfigScope } from "@/utils/discord/interactions/configRouteContext";
import type { NaiPresetRow } from "@/types/db/schema";
import { providerPanelOperations } from "@/utils/provider/providerPanelOperations";
import * as speechRepository from "@/utils/db/repositories/SpeechRepository";
import * as transcriptionCatalogue from "@/utils/cache/openrouterTranscriptionModelCache";
import * as imageModels from "@/utils/provider/usableImageModels";
import { imageModelRepo } from "@/utils/db/repositories/ImageModelRepository";
import type { ConfigSwitchModelsProviderPage } from "@/utils/discord/ui/configModelsPanel";
import { InteractionRouteRegistry } from "@/utils/discord/interactions/routeRegistry";
import { buildConfigModalFieldId, type RawModalPayload } from "@/utils/discord/ui/configModals";
import { buildConfigFallbackSlotId } from "@/utils/discord/ui/configModelModals";
import { buildConfigPanelPayload } from "@/utils/discord/ui/configPanel";
import {
  validateComponentsV2MessageLimits,
  type ComponentsV2MessagePayload,
} from "@/utils/discord/ui/componentsV2Limits";
import { initializeLocalizer } from "@/utils/text/localizer";
import { expectForEveryLocale, localizedCopy, localizedProse, RUNTIME_LOCALES } from "../../helpers/localeCases";
import {
  createInteractionRecorder,
  createRouteInteraction,
  type RouteInteraction,
} from "../../helpers/routeInteraction";

beforeAll(async () => initializeLocalizer());

const CLIENT = {} as Client;

type ConfigInteraction = Parameters<ReturnType<typeof createConfigInteractionRoute>["execute"]>[1];
const CATALOG_MODEL_CAPABILITIES: readonly ConfigModelCapability[] = CONFIG_MODEL_CAPABILITY_ORDER;

function makeState({ config, ...overrides }: Record<string, unknown> = {}): TomoriState {
  return {
    server_id: 9,
    persona_id: 55,
    persona_nickname: "Aphel",
    is_alter: false,
    trigger_words: [],
    naming_config: { prefixes: {}, suffixes: {}, addressTerms: {} },
    attribute_list: [],
    sample_dialogues_in: [],
    sample_dialogues_out: [],
    llm: { llm_id: 1, llm_codename: "gemini-2.5-flash", llm_provider: "google", sees_images: true, has_tools: true },
    vision_llm: null,
    fallback_chain: [],
    config: {
      subscription_capabilities: [],
      speech_design_endpoint_id: null,
      speech_clone_endpoint_id: null,
      speech_design_model_id: null,
      speech_clone_model_id: null,
      transcription_model_id: null,
      llm_id: 1,
      vision_llm_id: null,
      embedding_model_id: null,
      diffusion_model_id: null,
      nai_diffusion_model_id: null,
      video_model_id: null,
      imagegen_enabled: true,
      videogen_enabled: false,
      llm_temperature: 1,
      llm_top_p: 0.95,
      llm_top_k: 0,
      llm_frequency_penalty: 0,
      llm_presence_penalty: 0,
      llm_min_p: 0.05,
      llm_max_output_tokens: null,
      thinking_level: "auto",
      llm_stop_strings: [],
      llm_stop_speaker_pattern_enabled: false,
      llm_logit_biases: [],
      fallback_model_refs: [],
      model_randomizer_enabled: false,
      image_default_positive_tags: ["masterpiece"],
      image_default_negative_tags: ["lowres"],
      nai_sampler: null,
      nai_steps: null,
      nai_scale: null,
      nai_noise_schedule: null,
      nai_cfg_rescale: null,
      ...((config as Record<string, unknown>) ?? {}),
    },
    ...overrides,
  } as unknown as TomoriState;
}

function makeSavedProvider(provider: string, overrides: Record<string, unknown> = {}): SavedProviderConfigRow {
  return {
    server_id: 9,
    provider,
    api_key: "key",
    key_version: 1,
    llm_id: 1,
    diffusion_model_id: null,
    embedding_model_id: null,
    nai_diffusion_model_id: null,
    video_model_id: null,
    vision_llm_id: null,
    nai_preset_name: null,
    llm_temperature: 1,
    llm_top_p: 0.95,
    llm_top_k: 0,
    llm_frequency_penalty: 0,
    llm_presence_penalty: 0,
    llm_min_p: 0.05,
    llm_max_output_tokens: null,
    llm_disabled_params: [],
    llm_logit_biases: [],
    thinking_level: "auto",
    fallback_model_refs: [],
    ...overrides,
  } as unknown as SavedProviderConfigRow;
}

function makeNaiPreset(name: string, target: "kayra" | "erato" = "kayra"): NaiPresetRow {
  return {
    nai_preset_id: 1,
    preset_name: name,
    model_target: target,
    is_default: false,
    preset_desc: `Description for ${name}`,
    descriptions: { "en-US": `Description for ${name}`, ja: `Translated description for ${name}` },
    parameters: {},
  };
}

interface HarnessOptions {
  styles?: ImageStyleSnippet[];
  isManager?: boolean;
  inGuild?: boolean;
  unavailable?: boolean;
  readStatus?: PanelReadStatus;
  state?: TomoriState;
  refreshedState?: TomoriState;
  switchProviders?: Record<string, string[]>;
  currentModels?: Partial<Record<ConfigModelCapability, string | null>>;
  currentProviders?: Partial<Record<ConfigModelCapability, string | null>>;
  models?: Array<{ id: number; name: string; description: string | null }>;
  parametersProviders?: string[];
  naiPresets?: NaiPresetRow[];
  selectedConfig?: SavedProviderConfigRow | null;
  fallbackProviderEntries?: Array<{ value: string; label: string }>;
  modelOperationsOverrides?: Partial<ConfigModelOperations>;
}

interface Harness {
  dependencies: Partial<ConfigRouteDependencies>;
  telemetry: string[];
  readonly edits: unknown[];
  readonly replies: unknown[];
  modals: RawModalPayload[];
  checkboxValues: Record<string, string[] | undefined>;
  selectValues: Record<string, string | undefined>;
  record: (interaction: RouteInteraction) => void;
}

function makeHarness(options: HarnessOptions = {}): Harness {
  const telemetry: string[] = [];
  const modals: RawModalPayload[] = [];
  const checkboxValues: Record<string, string[] | undefined> = {};
  const selectValues: Record<string, string | undefined> = {};
  const recorder = createInteractionRecorder();
  const enabledImages = Number(
    Boolean(
      (options.currentModels?.image && options.switchProviders?.image?.length !== 0) ||
        options.currentModels?.["nai-image"],
    ),
  );

  const buildScope = (forceRefresh: boolean): ConfigScope | null => {
    if (options.unavailable) return null;
    return {
      serverDiscId: options.inGuild === false ? "user-1" : "guild-1",
      guildId: options.inGuild === false ? null : "guild-1",
      internalServerId: 9,
      userId: 1,
      actor:
        options.inGuild === false
          ? { workspaceKind: "dm", isManager: true }
          : { workspaceKind: "guild", isManager: options.isManager ?? true },
      personas: [(forceRefresh ? (options.refreshedState ?? options.state) : options.state) ?? makeState()],
      readStatus: options.readStatus ?? "fresh",
    };
  };

  return {
    telemetry,
    get edits() {
      return recorder.edits;
    },
    get replies() {
      return recorder.replies;
    },
    modals,
    checkboxValues,
    selectValues,
    record: recorder.record,
    dependencies: {
      resolveScope: async (_interaction, forceRefresh = false) => buildScope(forceRefresh),
      getPersonaAvatarData: async () => ({ url: null, files: [] }),
      recordAction: (input) => {
        telemetry.push(input.action);
      },
      createNonce: () => "nonce1234567",
      modelOperations: { ...configModelOperations, ...options.modelOperationsOverrides },
      showModal: async (_interaction, payload) => {
        modals.push(payload);
      },
      takeCheckboxValues: (_interactionId, fieldId) => checkboxValues[fieldId],
      takeSelectValue: (_interactionId, fieldId) => selectValues[fieldId],
      takeFileUpload: () => undefined,
      loadSwitchModelsView: async (
        state,
        _workspaceDiscId,
        providerPage: ConfigSwitchModelsProviderPage | undefined,
      ) => ({
        slots: CATALOG_MODEL_CAPABILITIES.map((capability) => ({
          capability,
          currentModelName:
            options.currentModels?.[capability] !== undefined
              ? options.currentModels[capability]
              : capability === "text"
                ? "gemini-2.5-flash"
                : null,
          currentProvider:
            options.currentProviders?.[capability] !== undefined
              ? options.currentProviders[capability]
              : capability === "text"
                ? "google"
                : null,
          eligibleProviders: options.switchProviders?.[capability] ?? ["google"],
          providerPageStart: providerPage?.capability === capability ? providerPage.start : 0,
          expandedProvider: providerPage?.capability === capability ? (providerPage.provider ?? null) : null,
          expandedOptionCount:
            providerPage?.capability === capability && providerPage.provider ? (options.models?.length ?? 1) : 0,
        })),
        channelOverrides: [{ target: "<#111>", model: "gemini-2.5-flash (Google Gemini)" }],
        personaOverrides: [{ target: "**Juno**", model: "claude-sonnet-4 (OpenRouter)" }],
        imageModels: { total: 2, enabled: enabledImages, eligible: enabledImages },
        imageGenerationEnabled: state.config.imagegen_enabled,
        videoGenerationEnabled: state.config.videogen_enabled,
      }),
      loadParametersView: async (_state, requestedProvider, _logitBiasPageStart, naiPresetPageStart = 0) => {
        const providers = options.parametersProviders ?? ["google"];
        const parameterState = options.state ?? makeState();
        const selected = providers.includes(requestedProvider ?? "") ? (requestedProvider as string) : providers[0];
        const naiTarget =
          parameterState.llm.llm_provider.toLowerCase() === "novelai"
            ? parameterState.llm.llm_codename === "kayra-v1"
              ? "kayra"
              : parameterState.llm.llm_codename === "llama-3-erato-v1"
                ? "erato"
                : null
            : null;
        return {
          textProviders: providers,
          selectedProvider: selected ?? null,
          selectedConfig:
            options.selectedConfig !== undefined ? options.selectedConfig : makeSavedProvider(selected ?? "google"),
          stopStrings: options.state?.config.llm_stop_strings ?? [],
          speakerPatternEnabled: options.state?.config.llm_stop_speaker_pattern_enabled ?? false,
          logitBiasEntries: options.state?.config.llm_logit_biases ?? [],
          logitBiasPageStart: 0,
          naiPresetView: options.naiPresets
            ? {
                target: naiTarget,
                compatibility: naiTarget
                  ? "eligible"
                  : parameterState.llm.llm_provider === "novelai"
                    ? "unsupported"
                    : "not-novelai",
                presets: options.naiPresets,
                activePresetName: parameterState.nai_preset?.preset_name ?? null,
                fingerprint: naiTarget
                  ? computeNaiPresetFingerprint(
                      naiTarget,
                      options.naiPresets.map((preset) => preset.preset_name),
                    )
                  : null,
                pageStart: naiPresetPageStart,
              }
            : undefined,
        };
      },
      loadNaiPresets: async (target) => (options.naiPresets ?? []).filter((preset) => preset.model_target === target),
      loadFallbacksView: async (_state, _locale, expandedProvider, entryStart) => ({
        slots: [{ label: null }, { label: null }, { label: null }, { label: null }, { label: null }],
        providerEntries: options.fallbackProviderEntries ?? [
          { value: encodeConfigProviderPageValue("google", 0), label: "Google" },
        ],
        expandedProvider: expandedProvider ?? null,
        entryStart: entryStart ?? 0,
        randomizerEnabled: options.state?.config.model_randomizer_enabled ?? false,
        hasFallbacks: (options.state?.config.fallback_model_refs ?? []).length > 0,
      }),
      loadImageGenerationView: async (state) => ({
        styles: options.styles ?? [],
        styleFingerprint: computeImageStyleFingerprint(state.server_id, options.styles ?? []),
        positiveTags: ["masterpiece"],
        negativeTags: ["lowres"],
        sampler: "k_euler_ancestral",
        steps: "28",
        scale: "5",
        noiseSchedule: "karras",
        cfgRescale: "0",
      }),
      loadModelChoices: async () => options.models ?? [{ id: 7, name: "gemini-2.5-pro", description: "Pro" }],
      loadFallbackOptions: async () => [{ value: "gemini-2.5-pro", label: "gemini-2.5-pro" }],
      loadModelProviders: async (_state, capability) => options.switchProviders?.[capability] ?? ["google"],
    },
  };
}

interface FakeInteractionOptions {
  customId: string;
  kind?: "button" | "select" | "modal";
  values?: string[];
  fields?: Record<string, string>;
  isManager?: boolean;
  inGuild?: boolean;
  harness: Harness;
}

function makeInteraction(options: FakeInteractionOptions): RouteInteraction {
  const kind = options.kind ?? "button";
  const interaction = createRouteInteraction({
    customId: options.customId,
    kind: kind === "select" ? "string-select" : kind,
    guildId: options.inGuild === false ? null : "guild-1",
    isManager: options.isManager ?? true,
    values: options.values,
    fields: options.fields,
  });
  options.harness.record(interaction);
  return interaction;
}

async function dispatch(harness: Harness, interaction: RouteInteraction): Promise<void> {
  const registry = new InteractionRouteRegistry([createConfigInteractionRoute(harness.dependencies)]);
  await registry.dispatch(CLIENT, interaction as unknown as ConfigInteraction);
}

function renderedText(payload: unknown): string {
  return JSON.stringify(payload);
}

function textDisplayContents(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(textDisplayContents);
  if (typeof value !== "object" || value === null) return [];

  const record = value as Record<string, unknown>;
  const content = record.type === 10 && typeof record.content === "string" ? [record.content] : [];
  return [...content, ...Object.values(record).flatMap(textDisplayContents)];
}

function modelModalOptions(payload: unknown): Array<{ value: string }> {
  const parsed = payload as { components?: Array<{ component?: { options?: Array<{ value: string }> } }> } | undefined;
  return parsed?.components?.[0]?.component?.options ?? [];
}

function findComponentByCustomId(value: unknown, customId: string): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object") return undefined;
  if (Array.isArray(value)) {
    for (const entry of value) {
      const match = findComponentByCustomId(entry, customId);
      if (match) return match;
    }
    return undefined;
  }
  const record = value as Record<string, unknown>;
  if (record.customId === customId) return record;
  for (const entry of Object.values(record)) {
    const match = findComponentByCustomId(entry, customId);
    if (match) return match;
  }
  return undefined;
}

function findComponentByCustomIdFragment(value: unknown, fragment: string): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object") return undefined;
  if (Array.isArray(value)) {
    for (const entry of value) {
      const match = findComponentByCustomIdFragment(entry, fragment);
      if (match) return match;
    }
    return undefined;
  }
  const record = value as Record<string, unknown>;
  if (typeof record.customId === "string" && record.customId.includes(fragment)) return record;
  for (const entry of Object.values(record)) {
    const match = findComponentByCustomIdFragment(entry, fragment);
    if (match) return match;
  }
  return undefined;
}

function selectOptionValues(payload: unknown, customId: string): string[] {
  const select = findComponentByCustomId(payload, customId);
  if (!Array.isArray(select?.options)) return [];
  return select.options.flatMap((option) => {
    if (typeof option !== "object" || option === null) return [];
    const value = (option as { value?: unknown }).value;
    return typeof value === "string" ? [value] : [];
  });
}

function expectValidComponentsV2Payload(payload: unknown): void {
  expect(validateComponentsV2MessageLimits(payload as ComponentsV2MessagePayload).valid).toBe(true);
}

describe("config models provider eligibility", () => {
  it("routes a NovelAI-pipeline provider to the NovelAI slot and every other provider to Standard", () => {
    const rows = [makeSavedProvider("novelai"), makeSavedProvider("google"), makeSavedProvider("custom:12")];
    expect(filterProvidersForCapability("nai-image", rows).map((row) => row.provider)).toEqual(["novelai"]);
    expect(filterProvidersForCapability("image", rows).map((row) => row.provider)).toEqual(["google", "custom:12"]);
  });

  it("treats a custom label as a standard-column provider whatever its connection points at", () => {
    expect(isNaiPipelineProvider("custom:12")).toBe(false);
    expect(isNaiPipelineProvider("novelai")).toBe(true);
  });

  it("passes every non-image capability through unfiltered", () => {
    const rows = [makeSavedProvider("novelai"), makeSavedProvider("google")];
    for (const capability of CATALOG_MODEL_CAPABILITIES.filter(
      (candidate) => candidate !== "image" && candidate !== "nai-image",
    )) {
      expect(filterProvidersForCapability(capability, rows).map((row) => row.provider)).toEqual(["novelai", "google"]);
    }
  });
});

describe("config models switch page", () => {
  it("offers a No Model entry on the STT slot only while a target is set", async () => {
    const customId = buildConfigRouteId({ action: "model-provider-select", locale: "en-US", capability: "stt" });
    for (const current of [null, "openai/whisper-large-v3-turbo"]) {
      const harness = makeHarness({
        currentModels: { stt: current },
        currentProviders: { stt: current && "openrouter" },
      });
      await dispatch(
        harness,
        makeInteraction({
          customId: buildConfigRouteId({ action: "page", locale: "en-US", category: "models", page: "switch" }),
          kind: "select",
          values: ["switch"],
          harness,
        }),
      );
      expect(selectOptionValues(harness.edits.at(-1), customId).includes(CONFIG_MODEL_CLEAR_VALUE)).toBe(
        current !== null,
      );
    }
  });

  it("renders every capability slot and the Text-override rows", async () => {
    const harness = makeHarness();
    await dispatch(
      harness,
      makeInteraction({
        customId: buildConfigRouteId({ action: "page", locale: "en-US", category: "models", page: "switch" }),
        kind: "select",
        values: ["switch"],
        harness,
      }),
    );

    const rendered = renderedText(harness.edits.at(-1));
    for (const capability of CATALOG_MODEL_CAPABILITIES) {
      expect(rendered).toContain(buildConfigRouteId({ action: "model-provider-select", locale: "en-US", capability }));
    }
    expect(rendered).toContain(`> **${localizedCopy("en-US", "commands.config.panel.channel_overrides_label")}**: 1`);
    expect(rendered).toContain("> <#111> · gemini-2.5-flash (Google Gemini)");
    expect(rendered).toContain(`> **${localizedCopy("en-US", "commands.config.panel.persona_overrides_label")}**: 1`);
    expect(rendered).toContain("> **Juno** · claude-sonnet-4 (OpenRouter)");
  });

  it("renders an inert selector for a capability with no eligible provider", async () => {
    const harness = makeHarness({ switchProviders: { video: [] } });
    await dispatch(
      harness,
      makeInteraction({
        customId: buildConfigRouteId({ action: "page", locale: "en-US", category: "models", page: "switch" }),
        kind: "select",
        values: ["switch"],
        harness,
      }),
    );

    const payload = JSON.parse(renderedText(harness.edits.at(-1)));
    const rows = payload.components[0].components;
    const videoRow = rows.find(
      (row: { components?: Array<{ customId?: string }> }) =>
        row.components?.[0]?.customId ===
        buildConfigRouteId({ action: "model-provider-select", locale: "en-US", capability: "video" }),
    );
    expect(videoRow.components[0].disabled).toBe(true);
  });

  it("renders only actionable capability warnings", async () => {
    const missing = makeHarness({
      state: makeState({ config: { imagegen_enabled: true, videogen_enabled: true } }),
    });
    await dispatch(
      missing,
      makeInteraction({
        customId: buildConfigRouteId({ action: "page", locale: "en-US", category: "models", page: "switch" }),
        kind: "select",
        values: ["switch"],
        harness: missing,
      }),
    );

    const missingImage = localizedProse("en-US", "commands.config.panel.image_generation_missing_model");
    const missingVideo = localizedProse("en-US", "commands.config.panel.video_generation_missing_model");
    const missingContents = textDisplayContents(missing.edits.at(-1)).join("\n");
    expect(missingContents).toMatch(missingImage);
    expect(missingContents).toMatch(missingVideo);

    const disabled = makeHarness({
      state: makeState({ config: { imagegen_enabled: false, videogen_enabled: false } }),
    });
    await dispatch(
      disabled,
      makeInteraction({
        customId: buildConfigRouteId({ action: "page", locale: "en-US", category: "models", page: "switch" }),
        kind: "select",
        values: ["switch"],
        harness: disabled,
      }),
    );

    const disabledContents = textDisplayContents(disabled.edits.at(-1)).join("\n");
    expect(disabledContents).toMatch(
      localizedProse("en-US", "commands.config.panel.image_generation_disabled_direction"),
    );
    expect(disabledContents).toMatch(
      localizedProse("en-US", "commands.config.panel.video_generation_disabled_direction"),
    );
    expect(disabledContents).not.toMatch(missingImage);
    expect(disabledContents).not.toMatch(missingVideo);

    const healthy = makeHarness({
      state: makeState({ config: { imagegen_enabled: true, videogen_enabled: true } }),
      currentModels: { image: "imagen", video: "veo" },
      currentProviders: { image: "google", video: "google" },
    });
    await dispatch(
      healthy,
      makeInteraction({
        customId: buildConfigRouteId({ action: "page", locale: "en-US", category: "models", page: "switch" }),
        kind: "select",
        values: ["switch"],
        harness: healthy,
      }),
    );

    const healthyContents = textDisplayContents(healthy.edits.at(-1)).join("\n");
    expect(healthyContents).not.toMatch(missingImage);
    expect(healthyContents).not.toMatch(missingVideo);

    const novelAiOnly = makeHarness({
      state: makeState({ config: { imagegen_enabled: true, videogen_enabled: false } }),
      switchProviders: { image: [], "nai-image": ["novelai"] },
      currentModels: { "nai-image": "nai-diffusion" },
      currentProviders: { "nai-image": "novelai" },
    });
    await dispatch(
      novelAiOnly,
      makeInteraction({
        customId: buildConfigRouteId({ action: "page", locale: "en-US", category: "models", page: "switch" }),
        kind: "select",
        values: ["switch"],
        harness: novelAiOnly,
      }),
    );

    expect(textDisplayContents(novelAiOnly.edits.at(-1)).join("\n")).not.toMatch(missingImage);
  });

  it("treats a populated slot with an ineligible provider as unusable", async () => {
    const harness = makeHarness({
      state: makeState({ config: { imagegen_enabled: true, videogen_enabled: false } }),
      switchProviders: { image: [] },
      currentModels: { image: "stale-imagen" },
      currentProviders: { image: "google" },
    });

    await dispatch(
      harness,
      makeInteraction({
        customId: buildConfigRouteId({ action: "page", locale: "en-US", category: "models", page: "switch" }),
        kind: "select",
        values: ["switch"],
        harness,
      }),
    );

    expect(textDisplayContents(harness.edits.at(-1)).join("\n")).toMatch(
      localizedProse("en-US", "commands.config.panel.image_generation_missing_model"),
    );
  });

  it("does not query repositories while rendering capability status", async () => {
    const diffusionLookup = spyOn(llmModelRepo, "loadDiffusionModelById").mockResolvedValue(null);
    const videoLookup = spyOn(llmModelRepo, "loadVideoGenerationModelById").mockResolvedValue(null);
    const harness = makeHarness({
      state: makeState({ config: { imagegen_enabled: true, videogen_enabled: true } }),
    });

    await dispatch(
      harness,
      makeInteraction({
        customId: buildConfigRouteId({ action: "page", locale: "en-US", category: "models", page: "switch" }),
        kind: "select",
        values: ["switch"],
        harness,
      }),
    );

    expect(diffusionLookup).not.toHaveBeenCalled();
    expect(videoLookup).not.toHaveBeenCalled();
    diffusionLookup.mockRestore();
    videoLookup.mockRestore();
  });

  it("offers a clear entry only for populated, clearable slots and disables image settings on stale panels", async () => {
    const clearValues = (payload: unknown, capability: ConfigModelCapability): string[] => {
      const select = findComponentByCustomId(
        payload,
        buildConfigRouteId({ action: "model-provider-select", locale: "en-US", capability }),
      );
      const options = (select?.options ?? []) as Array<{ value: string }>;
      return options.filter((option) => option.value === CONFIG_MODEL_CLEAR_VALUE).map((option) => option.value);
    };

    const populated = makeHarness({
      currentModels: { vision: "vision-model", image: "standard-model", "nai-image": "nai-model" },
    });
    await dispatch(
      populated,
      makeInteraction({
        customId: buildConfigRouteId({ action: "page", locale: "en-US", category: "models", page: "switch" }),
        kind: "select",
        values: ["switch"],
        harness: populated,
      }),
    );

    expect(clearValues(populated.edits.at(-1), "image")).toHaveLength(0);
    expect(clearValues(populated.edits.at(-1), "nai-image")).toHaveLength(0);
    expect(clearValues(populated.edits.at(-1), "vision")).toHaveLength(1);
    // Text has no clear path at all, so its select must never grow one.
    expect(clearValues(populated.edits.at(-1), "text")).toHaveLength(0);
    expect(clearValues(populated.edits.at(-1), "embedding")).toHaveLength(0);
    expect(clearValues(populated.edits.at(-1), "video")).toHaveLength(0);

    const empty = makeHarness({ currentModels: { vision: null, image: null, "nai-image": null } });
    await dispatch(
      empty,
      makeInteraction({
        customId: buildConfigRouteId({ action: "page", locale: "en-US", category: "models", page: "switch" }),
        kind: "select",
        values: ["switch"],
        harness: empty,
      }),
    );

    expect(clearValues(empty.edits.at(-1), "vision")).toHaveLength(0);
    expect(clearValues(empty.edits.at(-1), "image")).toHaveLength(0);
    expect(clearValues(empty.edits.at(-1), "nai-image")).toHaveLength(0);

    const stale = makeHarness({ readStatus: "stale", currentModels: { image: "standard-model" } });
    await dispatch(
      stale,
      makeInteraction({
        customId: buildConfigRouteId({ action: "page", locale: "en-US", category: "models", page: "switch" }),
        kind: "select",
        values: ["switch"],
        harness: stale,
      }),
    );

    expect(
      findComponentByCustomId(
        stale.edits.at(-1),
        buildConfigRouteId({ action: "image-models-open", locale: "en-US", start: 0 }),
      )?.disabled,
    ).toBe(true);
  });

  it("checks image choices against the displayed page and refuses stale or incomplete submissions", async () => {
    const options: imageModels.ImageModelOption[] = Array.from({ length: 51 }, (_, index) => ({
      source: "server",
      kind: index === 0 ? "image-nai" : "image",
      name: index === 0 ? "nai-diffusion-5-curated" : `fixture/image-${index}`,
      modelId: index + 1,
      provider: index === 0 ? "novelai" : "openrouter",
      providerLabel: index === 0 ? "NovelAI" : "OpenRouter",
      purpose: "Scene illustration ".repeat(8),
      imageSupports: { txt2img: true, img2img: false, inpaint: false, negative_prompt: false },
      enabled: index === 0 || index === 50,
      isDefault: index === 0,
    }));
    const choices = spyOn(imageModels, "loadImageModelOptions").mockResolvedValue(options);
    const save = spyOn(imageModelRepo, "setEnabled").mockResolvedValue(true);
    const invalidate = spyOn(tomoriStateCache, "invalidateTomoriStateCache").mockImplementation(() => undefined);
    try {
      const harness = makeHarness();
      const open = makeInteraction({
        harness,
        customId: buildConfigRouteId({ action: "image-models-open", locale: "en-US", start: 0 }),
      });
      await dispatch(harness, open);
      expect(open.calls).toHaveLength(0);
      const modal = harness.modals[0] as {
        custom_id: string;
        components: Array<{
          component: {
            custom_id: string;
            options: Array<{ value: string; default: boolean; label: string; description: string }>;
          };
        }>;
      };
      const groups = modal.components.map((c) => c.component);
      expect(groups.map((group) => group.options.length)).toEqual([10, 10, 10, 10, 10]);
      expect(groups[0].options[0].default).toBe(true);
      expect(groups[0].options[0].label).toBe("NovelAI V5 Curated (NovelAI)");
      expect(groups[0].options[0].description.length).toBeLessThanOrEqual(100);
      const submit = (isManager = true) =>
        dispatch(harness, makeInteraction({ harness, customId: modal.custom_id, kind: "modal", isManager }));
      harness.checkboxValues[groups[0].custom_id] = ["1"];
      await submit();
      for (const group of groups.slice(1)) harness.checkboxValues[group.custom_id] = [];
      await submit(false);
      options[0].enabled = false;
      options[0].isDefault = false;
      options[50].isDefault = true;
      await submit();
      options[0].enabled = true;
      options[0].isDefault = true;
      options[50].isDefault = false;
      options[0].isExplicitDefault = true;
      await submit();
      options[0].isExplicitDefault = false;
      options[0].isDefault = false;
      options[50].isDefault = true;
      options[50].isExplicitDefault = true;
      harness.checkboxValues[groups[0].custom_id] = ["10"];
      await submit();
      expect(save).not.toHaveBeenCalled();
      expect(invalidate).not.toHaveBeenCalled();
      harness.checkboxValues[groups[0].custom_id] = ["1", "2"];
      await submit();
      expect(save).toHaveBeenCalledWith(
        { kind: "server", ownerId: 9 },
        options.slice(1, 3),
        options
          .slice(0, 50)
          .map(({ provider, modelId, enabled }) => ({ provider, modelId, enabled, isExplicitDefault: false })),
      );
      expect(invalidate).toHaveBeenCalledWith("guild-1");
    } finally {
      choices.mockRestore();
      save.mockRestore();
      invalidate.mockRestore();
    }
  });

  it("only pins enabled text-to-image models after rechecking permission and the current default", async () => {
    const options: imageModels.ImageModelOption[] = Array.from({ length: 4 }, (_, index) => ({
      source: "server",
      kind: index === 0 ? "image-nai" : "image",
      name: index === 0 ? "nai-diffusion-5-curated" : `fixture/image-${index}`,
      modelId: index + 1,
      provider: index === 0 ? "novelai" : "openrouter",
      providerLabel: index === 0 ? "NovelAI" : "OpenRouter",
      purpose: "Scene illustration",
      imageSupports: { txt2img: index !== 1, img2img: true, negative_prompt: false, inpaint: false },
      enabled: index !== 2,
      isDefault: index === 0,
      isExplicitDefault: index === 0,
    }));
    const choices = spyOn(imageModels, "loadImageModelOptions").mockResolvedValue(options);
    const save = spyOn(imageModelRepo, "setDefault").mockResolvedValue(true);
    const invalidate = spyOn(tomoriStateCache, "invalidateTomoriStateCache").mockImplementation(() => undefined);
    try {
      const harness = makeHarness();
      const customId = buildConfigRouteId({ action: "image-models-open", locale: "en-US", start: 0, mode: "default" });
      const open = makeInteraction({ harness, customId });
      await dispatch(harness, open);
      expect(open.calls).toHaveLength(0);
      const modal = harness.modals[0];
      const radio = modal.components[0].component;
      if (!radio?.custom_id || !radio.options) throw new Error("Expected the default model radio group");
      const fieldId = radio.custom_id;
      expect(radio.type).toBe(21);
      expect(radio.options.map((option) => [option.value, option.default])).toEqual([
        ["auto", false],
        ["0", true],
        ["1", false],
      ]);
      expect(radio.options[2].label).toContain(options[3].name);
      const submit = (value: string, isManager = true) => {
        harness.selectValues[fieldId] = value;
        return dispatch(harness, makeInteraction({ harness, customId: modal.custom_id, kind: "modal", isManager }));
      };
      await submit("1", false);
      await submit("2");
      await submit("01");
      await submit("0");
      options[0].isExplicitDefault = false;
      await submit("1");
      options[0].isExplicitDefault = true;
      expect(save).not.toHaveBeenCalled();
      expect(invalidate).not.toHaveBeenCalled();
      await submit("1");
      const expected = [
        { provider: "novelai", modelId: 1, enabled: true, isExplicitDefault: true },
        { provider: "openrouter", modelId: 3, enabled: false, isExplicitDefault: false },
        { provider: "openrouter", modelId: 4, enabled: true, isExplicitDefault: false },
      ];
      expect(save).toHaveBeenCalledWith(
        { kind: "server", ownerId: 9 },
        { provider: "openrouter", modelId: 4 },
        expected,
      );
      expect(invalidate).toHaveBeenCalledWith("guild-1");
      expect(harness.telemetry).toContain("server-config.workspace.model.set");
      await submit("auto");
      expect(save).toHaveBeenLastCalledWith({ kind: "server", ownerId: 9 }, null, expected);
    } finally {
      choices.mockRestore();
      save.mockRestore();
      invalidate.mockRestore();
    }
  });

  it("clears the vision slot from its top-level select", async () => {
    const harness = makeHarness({
      state: makeState({ config: { vision_llm_id: 31 } }),
      refreshedState: makeState({ config: { vision_llm_id: null } }),
      currentModels: { vision: "vision-model" },
    });
    const modelUpdate = spyOn(configRepository, "updateModelConfig").mockResolvedValue(true);
    const invalidate = spyOn(tomoriStateCache, "invalidateTomoriStateCache").mockImplementation(() => undefined);

    await dispatch(
      harness,
      makeInteraction({
        customId: buildConfigRouteId({ action: "model-provider-select", locale: "en-US", capability: "vision" }),
        kind: "select",
        values: [CONFIG_MODEL_CLEAR_VALUE],
        harness,
      }),
    );

    expect(modelUpdate).toHaveBeenCalledWith(9, { vision_llm_id: null });
    expect(invalidate).toHaveBeenCalledWith("guild-1");
    expect(harness.telemetry).toContain("server-config.workspace.model.clear");

    modelUpdate.mockRestore();
    invalidate.mockRestore();
  });

  it("offers a None entry only for the slots whose absorbed command can clear", async () => {
    // The clear entry only appears on a slot that has something to clear, so each capability is
    // given an assignment first.
    for (const capability of ["vision", "decision"] as ConfigModelCapability[]) {
      const harness = makeHarness({
        currentModels: { [capability]: "assigned-model" },
        currentProviders: { [capability]: "google" },
      });
      await dispatch(
        harness,
        makeInteraction({
          customId: buildConfigRouteId({ action: "page", locale: "en-US", category: "models", page: "switch" }),
          kind: "select",
          values: ["switch"],
          harness,
        }),
      );
      expect(
        selectOptionValues(
          harness.edits.at(-1),
          buildConfigRouteId({ action: "model-provider-select", locale: "en-US", capability }),
        ),
      ).toContain(CONFIG_MODEL_CLEAR_VALUE);
    }

    for (const capability of ["text", "embedding", "video"] as ConfigModelCapability[]) {
      const harness = makeHarness({ currentModels: { [capability]: null } });
      await dispatch(
        harness,
        makeInteraction({
          customId: buildConfigRouteId({ action: "page", locale: "en-US", category: "models", page: "switch" }),
          kind: "select",
          values: ["switch"],
          harness,
        }),
      );
      expect(
        selectOptionValues(
          harness.edits.at(-1),
          buildConfigRouteId({ action: "model-provider-select", locale: "en-US", capability }),
        ),
      ).not.toContain(CONFIG_MODEL_CLEAR_VALUE);
    }
  });

  it("refuses an empty catalog rather than opening an empty picker", async () => {
    for (const capability of ["vision", "text"] as ConfigModelCapability[]) {
      const harness = makeHarness({ models: [] });
      await dispatch(
        harness,
        makeInteraction({
          customId: buildConfigRouteId({ action: "model-provider-select", locale: "en-US", capability }),
          kind: "select",
          values: ["google"],
          harness,
        }),
      );
      expect(harness.modals).toHaveLength(0);
      expect(harness.edits).toHaveLength(0);
      expect(harness.replies).toHaveLength(1);
    }
  });

  it("opens the picker with one page of models rather than a second panel page", async () => {
    const harness = makeHarness({ models: [{ id: 7, name: "gemini-2.5-pro", description: "Pro" }] });
    const selection = makeInteraction({
      customId: buildConfigRouteId({ action: "model-provider-select", locale: "en-US", capability: "vision" }),
      kind: "select",
      values: [encodeConfigProviderPageValue("google", 0)],
      harness,
    });
    await dispatch(harness, selection);

    // The modal is this interaction's acknowledgement, so any defer before it would make Discord
    // reject the picker.
    expect(selection.calls).toHaveLength(0);
    expect(harness.modals).toHaveLength(1);
    const modal = harness.modals.at(-1) as { custom_id: string };
    expect(modal.custom_id).toContain(":model-modal:");
    expect(modelModalOptions(modal).map((option) => option.value)).toEqual(["7"]);
  });

  it("reads the catalog under the canonical provider name when the selection differs in case", async () => {
    const harness = makeHarness();
    const catalogReads: string[] = [];
    harness.dependencies.loadModelChoices = async (_state, _capability, provider) => {
      catalogReads.push(provider);
      return provider === "google" ? [{ id: 7, name: "gemini-2.5-pro", description: "Pro" }] : [];
    };
    await dispatch(
      harness,
      makeInteraction({
        customId: buildConfigRouteId({ action: "model-provider-select", locale: "en-US", capability: "text" }),
        kind: "select",
        values: ["Google"],
        harness,
      }),
    );

    expect(catalogReads).toEqual(["Google", "google"]);
    expect(modelModalOptions(harness.modals.at(-1)).map((option) => option.value)).toEqual(["7"]);
  });

  it("keeps every eligible provider reachable for zero through sixty providers", async () => {
    const capabilities = CATALOG_MODEL_CAPABILITIES;
    const counts = [0, 1, 25, 26, 60];

    for (const count of counts) {
      const providersByCapability = Object.fromEntries(
        capabilities.map((capability) => [
          capability,
          Array.from({ length: count }, (_unused, index) => `${capability}-provider-${index + 1}`),
        ]),
      ) as Record<ConfigModelCapability, string[]>;

      for (const capability of capabilities) {
        const harness = makeHarness({ switchProviders: providersByCapability });
        await dispatch(
          harness,
          makeInteraction({
            customId: buildConfigRouteId({ action: "page", locale: "en-US", category: "models", page: "switch" }),
            kind: "select",
            values: ["switch"],
            harness,
          }),
        );

        const eligible = providersByCapability[capability];
        const reachable = new Set<string>();
        const selectRoute = buildConfigRouteId({ action: "model-provider-select", locale: "en-US", capability });
        const seenWindows = new Set<string>();
        let advance: string | null = null;

        // Advancing wraps, so the walk stops when it returns to a window it has already read.
        do {
          const panel = harness.edits.at(-1);
          expectValidComponentsV2Payload(panel);
          const values = selectOptionValues(panel, selectRoute);
          const windowKey = values.join("|");
          if (seenWindows.has(windowKey)) break;
          seenWindows.add(windowKey);

          advance = null;
          for (const value of values) {
            const decodedRange = decodeConfigProviderRangeValue(value);
            if (decodedRange) {
              advance = value;
              continue;
            }
            if (value !== CONFIG_MODEL_CLEAR_VALUE && value !== "none") reachable.add(value);
          }

          if (advance) {
            await dispatch(
              harness,
              makeInteraction({ customId: selectRoute, kind: "select", values: [advance], harness }),
            );
          }
        } while (advance);

        expect([...reachable].sort()).toEqual([...eligible].sort());
      }
    }
  });

  it("keeps every model reachable across the expanded provider page entries", async () => {
    const capabilities = CATALOG_MODEL_CAPABILITIES;
    const models = Array.from({ length: 60 }, (_unused, index) => ({
      kind: "custom-endpoint",
      id: index + 1,
      name: `model-${index + 1}`,
      description: null,
    }));

    for (const capability of capabilities) {
      const harness = makeHarness({ models });
      // A provider whose catalog overflows one modal page expands in place rather than opening a
      // picker that could only ever present its first 25 models.
      const selection = makeInteraction({
        customId: buildConfigRouteId({ action: "model-provider-select", locale: "en-US", capability }),
        kind: "select",
        values: ["google"],
        harness,
      });
      await dispatch(harness, selection);
      expect(harness.modals).toHaveLength(0);
      expect(selection.calls.map((call) => call.method)).toEqual(["deferUpdate", "editReply"]);
      const expanded = harness.edits.at(-1);
      expectValidComponentsV2Payload(expanded);

      const pageValues = selectOptionValues(
        expanded,
        buildConfigRouteId({ action: "model-provider-select", locale: "en-US", capability }),
      ).filter((value) => decodeConfigProviderPageValue(value) !== null);
      expect(pageValues).toHaveLength(Math.ceil(models.length / CONFIG_MODEL_PAGE_SIZE));

      const reachable = new Set<string>();
      for (const value of pageValues) {
        const pageHarness = makeHarness({ models });
        await dispatch(
          pageHarness,
          makeInteraction({
            customId: buildConfigRouteId({ action: "model-provider-select", locale: "en-US", capability }),
            kind: "select",
            values: [value],
            harness: pageHarness,
          }),
        );
        for (const option of modelModalOptions(pageHarness.modals.at(-1))) reachable.add(option.value);
      }

      expect([...reachable].sort()).toEqual(models.map((model) => String(model.id)).sort());
    }
  });

  it("keeps receipt, retry, stale, and unavailable Models repaints within their intended paths", async () => {
    const initial = makeHarness();
    await dispatch(
      initial,
      makeInteraction({
        customId: buildConfigRouteId({ action: "page", locale: "en-US", category: "models", page: "switch" }),
        kind: "select",
        values: ["switch"],
        harness: initial,
      }),
    );
    expectValidComponentsV2Payload(initial.edits.at(-1));

    const stale = makeHarness();
    await dispatch(
      stale,
      makeInteraction({
        customId: buildConfigRouteId({ action: "model-provider-select", locale: "en-US", capability: "text" }),
        kind: "select",
        values: ["retired-provider"],
        harness: stale,
      }),
    );
    // A retired provider is refused before the panel is touched, so it answers ephemerally rather
    // than repainting a page whose selector never changed.
    expect(stale.edits).toHaveLength(0);
    expect(stale.replies.at(-1)).toBeDefined();

    const staleRead = makeHarness({ readStatus: "stale" });
    await dispatch(
      staleRead,
      makeInteraction({
        customId: buildConfigRouteId({ action: "page", locale: "en-US", category: "models", page: "switch" }),
        kind: "select",
        values: ["switch"],
        harness: staleRead,
      }),
    );
    expectValidComponentsV2Payload(staleRead.edits.at(-1));

    const retry = makeHarness();
    await dispatch(
      retry,
      makeInteraction({
        customId: buildConfigRouteId({ action: "retry", locale: "en-US", category: "models", page: "switch" }),
        harness: retry,
      }),
    );
    expectValidComponentsV2Payload(retry.edits.at(-1));

    const unavailable = makeHarness({ unavailable: true });
    await dispatch(
      unavailable,
      makeInteraction({
        customId: buildConfigRouteId({ action: "page", locale: "en-US", category: "models", page: "switch" }),
        kind: "select",
        values: ["switch"],
        harness: unavailable,
      }),
    );
    if (unavailable.edits.length > 0) {
      expectValidComponentsV2Payload(unavailable.edits.at(-1));
    } else {
      expect(unavailable.replies).toHaveLength(1);
    }

    const resultCases = [
      { status: "already-selected" as const, modelName: "model-7" },
      { status: "success" as const, modelName: "model-7", reembedded: false },
      { status: "openrouter-moved" as const },
      { status: "write-failed" as const },
    ];
    for (const result of resultCases) {
      const harness = makeHarness({
        modelOperationsOverrides: {
          setCapabilityModel: async () => result,
        },
      });
      harness.selectValues[buildConfigModalFieldId("model_choice", "nonce1234567")] = "7";
      await dispatch(
        harness,
        makeInteraction({
          customId: buildConfigRouteId({
            action: "model-modal-submit",
            locale: "en-US",
            capability: "vision",
            provider: "google",
            nonce: "nonce1234567",
          }),
          kind: "modal",
          harness,
        }),
      );
      expectValidComponentsV2Payload(harness.edits.at(-1));
    }
  });
});

describe("config models capability writes", () => {
  it("renders a rejected Xialong selection by locale key", async () => {
    const harness = makeHarness({
      modelOperationsOverrides: {
        setCapabilityModel: async () => ({
          status: "novelai-unavailable",
          descriptionKey: "genai.novelai.xialong_opus",
        }),
      },
    });
    harness.selectValues[buildConfigModalFieldId("model_choice", "nonce1234567")] = "7";
    await dispatch(
      harness,
      makeInteraction({
        customId: buildConfigRouteId({
          action: "model-modal-submit",
          locale: "en-US",
          capability: "text",
          provider: "novelai",
          nonce: "nonce1234567",
        }),
        kind: "modal",
        harness,
      }),
    );
    expect(renderedText(harness.edits.at(-1))).toMatch(localizedProse("en-US", "genai.novelai.xialong_opus"));
  });

  it("renders provider-owned denial copy on the acknowledged model route in every locale", async () => {
    const denied = new ProviderRequestDeniedError(undefined, (locale) => ({
      titleKey: "general.errors.api_key_error_title",
      description: localizedCopy(locale, "general.errors.api_key_error_description"),
    }));
    const rendered = new Map<string, string>();
    for (const locale of RUNTIME_LOCALES) {
      const harness = makeHarness({
        modelOperationsOverrides: { setCapabilityModel: async () => ({ status: "provider-denied", denied }) },
      });
      harness.selectValues[buildConfigModalFieldId("model_choice", "nonce1234567")] = "7";
      await dispatch(
        harness,
        makeInteraction({
          customId: buildConfigRouteId({
            action: "model-modal-submit",
            locale,
            capability: "vision",
            provider: "google",
            nonce: "nonce1234567",
          }),
          kind: "modal",
          harness,
        }),
      );
      rendered.set(locale, JSON.stringify(harness.edits.at(-1)));
    }
    expectForEveryLocale((locale) => {
      expect(rendered.get(locale)).toMatch(localizedProse(locale, "general.errors.api_key_error_description"));
      expect(rendered.get(locale)).toContain(localizedCopy(locale, "general.errors.api_key_error_title"));
    });
  });

  it("lists hosted and endpoint transcription providers and writes each through its own target", async () => {
    const saved = spyOn(llmProviderRepo, "loadSavedProviderConfigs").mockResolvedValue([
      makeSavedProvider("openrouter"),
      makeSavedProvider("novelai"),
    ]);
    const endpoints = spyOn(llmProviderRepo, "loadCustomEndpointsForServer").mockResolvedValue([
      {
        custom_endpoint_id: 41,
        connection_id: 12,
        server_id: 9,
        capability: "transcription",
        api_style: "openai-compatible-transcription",
        label: "whisper-local",
        model_name: "large-v3",
        extra_config: {},
      },
    ] as never);
    const transcriptionModels = spyOn(llmModelRepo, "loadAvailableTranscriptionModels").mockImplementation(
      async (provider) =>
        provider === "openrouter"
          ? ([
              {
                transcription_model_id: 6,
                provider,
                codename: "openai/whisper-large-v3-turbo",
                descriptions: null,
                is_default: true,
                is_deprecated: false,
                is_scoped_registration: false,
              },
            ] as never)
          : [],
    );
    const activation = spyOn(providerPanelOperations, "activateWorkspaceEndpoint").mockResolvedValue({
      status: "success",
      identity: "whisper-local (transcription)",
    });
    const catalogue = spyOn(transcriptionCatalogue, "validateOpenRouterTranscriptionModel").mockResolvedValue(true);
    const selection = spyOn(speechRepository, "setHostedTranscriptionSelection").mockResolvedValue(true);
    const hasSelection = spyOn(speechRepository, "hasTranscriptionSelection").mockResolvedValue(true);
    try {
      expect(await loadConfigModelProviders(9, "stt")).toEqual(["openrouter", "custom:12"]);

      const endpointResult = await configModelOperations.setCapabilityModel({
        tomoriState: makeState(),
        serverDiscId: "guild-1",
        capability: "stt",
        provider: "custom:12",
        modelId: 41,
      });
      expect(endpointResult.status).toBe("success");
      expect(activation).toHaveBeenCalledWith(
        expect.objectContaining({ capability: "transcription", customEndpointId: 41 }),
      );

      const hostedResult = await configModelOperations.setCapabilityModel({
        tomoriState: makeState(),
        serverDiscId: "guild-1",
        capability: "stt",
        provider: "openrouter",
        modelId: 6,
      });
      expect(hostedResult.status).toBe("success");
      expect(selection).toHaveBeenCalledWith({ kind: "server", ownerId: 9 }, 6);

      const clearResult = await configModelOperations.clearCapabilityModel({
        tomoriState: makeState(),
        serverDiscId: "guild-1",
        capability: "stt",
      });
      expect(clearResult.status).toBe("success");
      expect(selection).toHaveBeenLastCalledWith({ kind: "server", ownerId: 9 }, null);

      hasSelection.mockResolvedValue(false);
      const alreadyClear = await configModelOperations.clearCapabilityModel({
        tomoriState: makeState(),
        serverDiscId: "guild-1",
        capability: "stt",
      });
      expect(alreadyClear.status).toBe("already-clear");
    } finally {
      for (const spy of [saved, endpoints, transcriptionModels, activation, catalogue, selection, hasSelection]) {
        spy.mockRestore();
      }
    }
  });

  it("offers only providers with a model for the speech mode and activates a speech connection", async () => {
    const saved = spyOn(llmProviderRepo, "loadSavedProviderConfigs").mockResolvedValue([
      makeSavedProvider("google"),
      makeSavedProvider("openrouter"),
    ]);
    const endpoints = spyOn(llmProviderRepo, "loadCustomEndpointsForServer").mockResolvedValue([
      {
        custom_endpoint_id: 31,
        connection_id: 12,
        server_id: 9,
        capability: "speech",
        api_style: "tts-clone",
        label: "Juno Clone",
        model_name: null,
        extra_config: { voice_mode: "clone" },
      },
      {
        custom_endpoint_id: 32,
        connection_id: 13,
        server_id: 9,
        capability: "speech",
        api_style: "tts-clone",
        label: "Mirri Voice",
        model_name: null,
        extra_config: { voice_mode: "voice-design" },
      },
    ] as never);
    const speechModels = spyOn(llmModelRepo, "loadAvailableSpeechModels").mockImplementation(async (provider) =>
      provider === "openrouter"
        ? ([
            { speech_model_id: 5, provider, codename: "fish-audio/s2.1-pro", voice_mode: "clone", descriptions: null },
          ] as never)
        : [],
    );
    const activation = spyOn(providerPanelOperations, "activateWorkspaceEndpoint").mockResolvedValue({
      status: "success",
      identity: "Juno Clone (speech)",
    });
    try {
      expect(await loadConfigModelProviders(9, "tts-clone")).toEqual(["openrouter", "custom:12"]);
      expect(await loadConfigModelProviders(9, "tts-design")).toEqual(["custom:13"]);

      const result = await configModelOperations.setCapabilityModel({
        tomoriState: makeState(),
        serverDiscId: "guild-1",
        capability: "tts-clone",
        provider: "custom:12",
        modelId: 31,
      });
      expect(result).toMatchObject({ status: "success" });
      expect(activation).toHaveBeenCalledWith(
        expect.objectContaining({ capability: "speech", mode: "clone", customEndpointId: 31 }),
      );
    } finally {
      saved.mockRestore();
      endpoints.mockRestore();
      speechModels.mockRestore();
      activation.mockRestore();
    }
  });

  it("writes the vision column and invalidates the workspace cache after success", async () => {
    const providers = spyOn(llmProviderRepo, "loadSavedProviderConfigs").mockResolvedValue([
      makeSavedProvider("google"),
    ]);
    const models = spyOn(llmModelRepo, "loadAvailableModelsForProvider").mockResolvedValue([
      { llm_id: 7, llm_codename: "gemini-vision", llm_provider: "google", sees_images: true },
    ] as never);
    const update = spyOn(configRepository, "updateModelConfig").mockResolvedValue(true);

    const state = makeState();
    const result = await configModelOperations.setCapabilityModel({
      tomoriState: state,
      serverDiscId: "guild-1",
      capability: "vision",
      provider: "google",
      modelId: 7,
    });

    expect(result.status).toBe("success");
    expect(update).toHaveBeenCalledWith(9, { vision_llm_id: 7 });
    providers.mockRestore();
    models.mockRestore();
    update.mockRestore();
  });

  it("writes and clears the Decision column only for an owned registration", async () => {
    const providers = spyOn(llmProviderRepo, "loadSavedProviderConfigs").mockResolvedValue([
      makeSavedProvider("openrouter"),
      makeSavedProvider("google"),
    ]);
    const decisions = spyOn(llmModelRepo, "loadDecisionModelOptions").mockResolvedValue([
      { model: { decision_model_id: 4, provider: "openrouter", codename: "fixture-decision", descriptions: null } },
    ] as never);
    const update = spyOn(configRepository, "updateModelConfig").mockResolvedValue(true);
    try {
      expect(await loadConfigModelProviders(9, "decision")).toEqual(["openrouter"]);
      const pick = (modelId: number) =>
        configModelOperations.setCapabilityModel({
          tomoriState: makeState(),
          serverDiscId: "guild-1",
          capability: "decision",
          provider: "openrouter",
          modelId,
        });
      expect((await pick(5)).status).toBe("not-found");
      expect(update).not.toHaveBeenCalled();
      expect((await pick(4)).status).toBe("success");
      expect(update).toHaveBeenLastCalledWith(9, { decision_model_id: 4 });

      const selected = makeState();
      selected.config.decision_model_id = 4;
      const cleared = await configModelOperations.clearCapabilityModel({
        tomoriState: selected,
        serverDiscId: "guild-1",
        capability: "decision",
      });
      expect(cleared.status).toBe("success");
      expect(update).toHaveBeenLastCalledWith(9, { decision_model_id: null });
    } finally {
      providers.mockRestore();
      decisions.mockRestore();
      update.mockRestore();
    }
  });

  it("sends a NovelAI image pick to the NovelAI column and a standard pick to the standard column", async () => {
    const providers = spyOn(llmProviderRepo, "loadSavedProviderConfigs").mockResolvedValue([
      makeSavedProvider("novelai", { diffusion_model_id: 4 }),
      makeSavedProvider("google", { diffusion_model_id: 5 }),
    ]);
    const diffusion = spyOn(llmModelRepo, "loadAvailableDiffusionModels").mockImplementation(
      async (provider: string) =>
        provider === "novelai"
          ? ([{ diffusion_model_id: 4, codename: "nai-diffusion-4", provider: "novelai" }] as never)
          : ([{ diffusion_model_id: 5, codename: "imagen", provider: "google" }] as never),
    );
    const modelUpdate = spyOn(configRepository, "updateModelConfig").mockResolvedValue(true);
    const naiUpdate = spyOn(configRepository, "updateNovelaiImagegenConfig").mockResolvedValue(true);

    const state = makeState();
    await configModelOperations.setCapabilityModel({
      tomoriState: state,
      serverDiscId: "guild-1",
      capability: "nai-image",
      provider: "novelai",
      modelId: 4,
    });
    expect(naiUpdate).toHaveBeenCalledWith(9, { nai_diffusion_model_id: 4 });

    await configModelOperations.setCapabilityModel({
      tomoriState: state,
      serverDiscId: "guild-1",
      capability: "image",
      provider: "google",
      modelId: 5,
    });
    expect(modelUpdate).toHaveBeenCalledWith(9, { diffusion_model_id: 5 });

    providers.mockRestore();
    diffusion.mockRestore();
    modelUpdate.mockRestore();
    naiUpdate.mockRestore();
  });

  it("refuses a NovelAI provider offered under the Standard Image slot", async () => {
    const providers = spyOn(llmProviderRepo, "loadSavedProviderConfigs").mockResolvedValue([
      makeSavedProvider("novelai", { diffusion_model_id: 4 }),
    ]);
    const update = spyOn(configRepository, "updateModelConfig").mockResolvedValue(true);

    const result = await configModelOperations.setCapabilityModel({
      tomoriState: makeState(),
      serverDiscId: "guild-1",
      capability: "image",
      provider: "novelai",
      modelId: 4,
    });

    expect(result.status).toBe("not-found");
    expect(update).not.toHaveBeenCalled();
    providers.mockRestore();
    update.mockRestore();
  });

  it("re-embeds stored documents when the embedding family changes", async () => {
    const providers = spyOn(llmProviderRepo, "loadSavedProviderConfigs").mockResolvedValue([
      makeSavedProvider("google", { embedding_model_id: 3 }),
    ]);
    const embeddings = spyOn(llmModelRepo, "loadAvailableEmbeddingModels").mockResolvedValue([
      { embedding_model_id: 3, codename: "text-embedding-004", provider: "google", model_family: "gemini" },
    ] as never);
    const byId = spyOn(llmModelRepo, "loadEmbeddingModelById").mockImplementation(async (id: number) =>
      id === 3
        ? ({ embedding_model_id: 3, codename: "text-embedding-004", model_family: "gemini" } as never)
        : ({ embedding_model_id: 2, codename: "old-model", model_family: "openai" } as never),
    );
    const update = spyOn(configRepository, "updateModelConfig").mockResolvedValue(true);
    const ragAvailable = spyOn(ragAvailability, "isRagAvailable").mockReturnValue(true);
    const countDocuments = spyOn(serverMemoryRepository, "countDocuments").mockResolvedValue(4);
    const context = {};
    const otherContext = {};
    const denied = new ProviderRequestDeniedError(context, (locale) => ({
      titleKey: "general.errors.api_key_error_title",
      description: localizedCopy(locale, "general.errors.api_key_error_description"),
    }));
    const reports: ProviderUsageReport[] = [];
    const dispose = registerProviderUsageReporter((owner, report) => {
      expect(owner).toBe(context);
      reports.push(report);
    });
    const credentials = spyOn(credentialResolver, "resolveCapabilityCredentials").mockResolvedValue({
      apiKey: "key",
      usageContext: context,
    } as never);
    const reembed = spyOn(ragRepository, "reembedServerDocuments").mockImplementation(async (request) => {
      expect(currentProviderUsageContext()).toBe(context);
      request.onUsage?.({ inputTokens: 10, outputTokens: 0, costUsd: 0.01 });
      request.onUsage?.({ inputTokens: 20, outputTokens: 0, costUsd: 0.02 });
    });

    const result = await configModelOperations.setCapabilityModel({
      tomoriState: makeState({ config: { embedding_model_id: 2 } }),
      serverDiscId: "guild-1",
      capability: "embedding",
      provider: "google",
      modelId: 3,
    });

    expect(result).toMatchObject({ status: "success", reembedded: true });
    expect(reembed).toHaveBeenCalledTimes(1);
    expect(reports.map((report) => [report.inputTokens, report.costUsd])).toEqual([
      [10, 0.01],
      [20, 0.02],
    ]);
    const input = {
      tomoriState: makeState({ config: { embedding_model_id: 2 } }),
      serverDiscId: "guild-1",
      capability: "embedding" as const,
      provider: "google",
      modelId: 3,
    };
    reembed.mockRejectedValue(new Error("wrapped", { cause: denied }));
    expect(await withProviderUsageContext(otherContext, () => configModelOperations.setCapabilityModel(input))).toEqual(
      { status: "provider-denied", denied },
    );
    const incomplete = new Error("Document re-embedding incomplete");
    reembed.mockRejectedValue(incomplete);
    await expect(configModelOperations.setCapabilityModel(input)).rejects.toBe(incomplete);
    const foreign = new ProviderRequestDeniedError(otherContext, denied.render);
    reembed.mockRejectedValue(new Error("wrapped", { cause: foreign }));
    await expect(configModelOperations.setCapabilityModel(input)).rejects.toMatchObject({ cause: foreign });
    credentials.mockRejectedValue(new Error("wrapped", { cause: denied }));
    expect(await configModelOperations.setCapabilityModel(input)).toEqual({ status: "provider-denied", denied });
    dispose();

    for (const spy of [providers, embeddings, byId, update, ragAvailable, countDocuments, credentials, reembed]) {
      spy.mockRestore();
    }
  });

  it("re-embeds when re-selecting the already configured embedding model if mismatched chunks remain", async () => {
    const providers = spyOn(llmProviderRepo, "loadSavedProviderConfigs").mockResolvedValue([
      makeSavedProvider("google", { embedding_model_id: 3 }),
    ]);
    const embeddings = spyOn(llmModelRepo, "loadAvailableEmbeddingModels").mockResolvedValue([
      { embedding_model_id: 3, codename: "text-embedding-004", provider: "google", model_family: "gemini" },
    ] as never);
    const byId = spyOn(llmModelRepo, "loadEmbeddingModelById").mockResolvedValue({
      embedding_model_id: 3,
      codename: "text-embedding-004",
      model_family: "gemini",
    } as never);
    const update = spyOn(configRepository, "updateModelConfig").mockResolvedValue(true);
    const ragAvailable = spyOn(ragAvailability, "isRagAvailable").mockReturnValue(true);
    const countMismatched = spyOn(serverMemoryRepository, "countMismatchedEmbeddingDocuments").mockResolvedValue(2);
    const context = {};
    const credentials = spyOn(credentialResolver, "resolveCapabilityCredentials").mockResolvedValue({
      apiKey: "key",
      usageContext: context,
    } as never);
    const reembed = spyOn(ragRepository, "reembedServerDocuments").mockImplementation(async () => {
      expect(currentProviderUsageContext()).toBe(context);
    });

    try {
      const recovered = await configModelOperations.setCapabilityModel({
        tomoriState: makeState({ config: { embedding_model_id: 3 } }),
        serverDiscId: "guild-1",
        capability: "embedding",
        provider: "google",
        modelId: 3,
      });

      expect(recovered).toMatchObject({ status: "success", modelName: "text-embedding-004", reembedded: true });
      expect(countMismatched).toHaveBeenCalledWith(9, "gemini");
      expect(update).not.toHaveBeenCalled();
      expect(reembed).toHaveBeenCalledTimes(1);

      countMismatched.mockResolvedValueOnce(0);
      const upToDate = await configModelOperations.setCapabilityModel({
        tomoriState: makeState({ config: { embedding_model_id: 3 } }),
        serverDiscId: "guild-1",
        capability: "embedding",
        provider: "google",
        modelId: 3,
      });

      expect(upToDate).toEqual({ status: "already-selected", modelName: "text-embedding-004" });
      expect(update).not.toHaveBeenCalled();
      expect(reembed).toHaveBeenCalledTimes(1);
    } finally {
      for (const spy of [providers, embeddings, byId, update, ragAvailable, countMismatched, credentials, reembed]) {
        spy.mockRestore();
      }
    }
  });

  it("re-embeds on a same-family embedding switch only when mismatched chunks remain", async () => {
    const providers = spyOn(llmProviderRepo, "loadSavedProviderConfigs").mockResolvedValue([
      makeSavedProvider("google", { embedding_model_id: 2 }),
    ]);
    const embeddings = spyOn(llmModelRepo, "loadAvailableEmbeddingModels").mockResolvedValue([
      { embedding_model_id: 3, codename: "text-embedding-005", provider: "google", model_family: "gemini" },
    ] as never);
    const byId = spyOn(llmModelRepo, "loadEmbeddingModelById").mockImplementation(async (id: number) =>
      id === 3
        ? ({ embedding_model_id: 3, codename: "text-embedding-005", model_family: "gemini" } as never)
        : ({ embedding_model_id: 2, codename: "text-embedding-004", model_family: "gemini" } as never),
    );
    const update = spyOn(configRepository, "updateModelConfig").mockResolvedValue(true);
    const ragAvailable = spyOn(ragAvailability, "isRagAvailable").mockReturnValue(true);
    const countMismatched = spyOn(serverMemoryRepository, "countMismatchedEmbeddingDocuments").mockResolvedValue(3);
    const credentials = spyOn(credentialResolver, "resolveCapabilityCredentials").mockResolvedValue({
      apiKey: "key",
      usageContext: {},
    } as never);
    const reembed = spyOn(ragRepository, "reembedServerDocuments").mockResolvedValue(undefined);

    try {
      const withMismatch = await configModelOperations.setCapabilityModel({
        tomoriState: makeState({ config: { embedding_model_id: 2 } }),
        serverDiscId: "guild-1",
        capability: "embedding",
        provider: "google",
        modelId: 3,
      });

      expect(withMismatch).toMatchObject({ status: "success", modelName: "text-embedding-005", reembedded: true });
      expect(update).toHaveBeenCalledTimes(1);
      expect(reembed).toHaveBeenCalledTimes(1);

      countMismatched.mockResolvedValueOnce(0);
      const cleanSwitch = await configModelOperations.setCapabilityModel({
        tomoriState: makeState({ config: { embedding_model_id: 2 } }),
        serverDiscId: "guild-1",
        capability: "embedding",
        provider: "google",
        modelId: 3,
      });

      expect(cleanSwitch).toMatchObject({ status: "success", modelName: "text-embedding-005", reembedded: false });
      expect(update).toHaveBeenCalledTimes(2);
      expect(reembed).toHaveBeenCalledTimes(1);
    } finally {
      for (const spy of [providers, embeddings, byId, update, ragAvailable, countMismatched, credentials, reembed]) {
        spy.mockRestore();
      }
    }
  });

  it("refuses to clear a slot whose absorbed command has no clear path", async () => {
    const update = spyOn(configRepository, "updateModelConfig").mockResolvedValue(true);
    for (const capability of CATALOG_MODEL_CAPABILITIES.filter(
      (candidate) => candidate === "text" || candidate === "embedding" || candidate === "video",
    )) {
      const result = await configModelOperations.clearCapabilityModel({
        tomoriState: makeState(),
        serverDiscId: "guild-1",
        capability,
      });
      expect(result.status).toBe("not-clearable");
    }
    expect(update).not.toHaveBeenCalled();
    update.mockRestore();
  });

  it("reports an unchanged slot as no change rather than writing it again", async () => {
    const update = spyOn(configRepository, "updateModelConfig").mockResolvedValue(true);
    const result = await configModelOperations.clearCapabilityModel({
      tomoriState: makeState(),
      serverDiscId: "guild-1",
      capability: "vision",
    });
    expect(result.status).toBe("already-clear");
    expect(update).not.toHaveBeenCalled();
    update.mockRestore();
  });

  it("acknowledges the interaction before the model write reaches the repository", async () => {
    const providers = spyOn(llmProviderRepo, "loadSavedProviderConfigs").mockResolvedValue([
      makeSavedProvider("google"),
    ]);
    const models = spyOn(llmModelRepo, "loadAvailableModelsForProvider").mockResolvedValue([
      { llm_id: 7, llm_codename: "gemini-vision", llm_provider: "google", sees_images: true },
    ] as never);

    let acknowledgedAtWrite: boolean | null = null;
    const harness = makeHarness();
    harness.selectValues[buildConfigModalFieldId("model_choice", "nonce1234567")] = "7";
    const interaction = makeInteraction({
      customId: buildConfigRouteId({
        action: "model-modal-submit",
        locale: "en-US",
        capability: "vision",
        provider: "google",
        nonce: "nonce1234567",
      }),
      kind: "modal",
      harness,
    });
    const update = spyOn(configRepository, "updateModelConfig").mockImplementation(async () => {
      acknowledgedAtWrite = (interaction as unknown as { deferred: boolean }).deferred;
      return true;
    });

    await dispatch(harness, interaction);

    expect<boolean | null>(acknowledgedAtWrite).toBe(true);
    expect(harness.telemetry).toContain("server-config.workspace.model.set");
    providers.mockRestore();
    models.mockRestore();
    update.mockRestore();
  });
});

describe("config models authorization", () => {
  it("writes nothing when a guild member replays a manager-owned model select", async () => {
    const update = spyOn(configRepository, "updateModelConfig").mockResolvedValue(true);
    const naiUpdate = spyOn(configRepository, "updateNovelaiImagegenConfig").mockResolvedValue(true);
    const harness = makeHarness({ isManager: false });

    await dispatch(
      harness,
      makeInteraction({
        customId: buildConfigRouteId({
          action: "model-modal-submit",
          locale: "en-US",
          capability: "vision",
          provider: "google",
          nonce: "nonce1234567",
        }),
        kind: "modal",
        isManager: false,
        harness,
      }),
    );

    expect(update).not.toHaveBeenCalled();
    expect(naiUpdate).not.toHaveBeenCalled();
    expect(renderedText(harness.replies.at(-1))).toContain(
      localizedCopy("en-US", "commands.config.panel.denied_heading"),
    );
    update.mockRestore();
    naiUpdate.mockRestore();
  });

  it("writes nothing when a guild member replays a manager-owned randomizer toggle", async () => {
    const update = spyOn(configRepository, "updateChatConfig").mockResolvedValue(true);
    // The chain is non-empty so the operation's own precondition would let the write through: the
    // route gate has to be the only thing stopping it, or this test would pass without one.
    const harness = makeHarness({
      isManager: false,
      state: makeState({ config: { fallback_model_refs: [{ type: "llm", id: 7 }] } }),
    });

    await dispatch(
      harness,
      makeInteraction({
        customId: buildConfigRouteId({ action: "randomizer-set", locale: "en-US", enabled: true }),
        isManager: false,
        harness,
      }),
    );

    expect(update).not.toHaveBeenCalled();
    expect(renderedText(harness.replies.at(-1))).toContain(
      localizedCopy("en-US", "commands.config.panel.denied_heading"),
    );
    update.mockRestore();
  });

  it("denies Image Generation to a DM workspace owner while allowing the other three pages", async () => {
    const update = spyOn(configRepository, "updateNovelaiImagegenConfig").mockResolvedValue(true);
    const harness = makeHarness({ inGuild: false });

    await dispatch(
      harness,
      makeInteraction({
        customId: buildConfigRouteId({ action: "nai-parameters-open", locale: "en-US" }),
        inGuild: false,
        harness,
      }),
    );

    expect(harness.modals).toHaveLength(0);
    expect(update).not.toHaveBeenCalled();
    update.mockRestore();
  });
});

describe("config models parameters page", () => {
  it("builds the sampling modal with four Text Inputs and the generation modal with a String Select", async () => {
    const harness = makeHarness();
    await dispatch(
      harness,
      makeInteraction({
        customId: buildConfigRouteId({ action: "sampling-open", locale: "en-US", provider: "google" }),
        harness,
      }),
    );
    const sampling = harness.modals.at(-1) as { components: Array<{ component: { type: number } }> };
    expect(sampling.components).toHaveLength(4);
    expect(sampling.components.map((field) => field.component.type)).toEqual([4, 4, 4, 4]);

    await dispatch(
      harness,
      makeInteraction({
        customId: buildConfigRouteId({ action: "generation-open", locale: "en-US", provider: "google" }),
        harness,
      }),
    );
    const generation = harness.modals.at(-1) as { components: Array<{ component: { type: number } }> };
    expect(generation.components.map((field) => field.component.type)).toEqual([4, 4, 4, 3]);
  });

  it("refuses to prefill a sampling modal for a provider the workspace no longer has", async () => {
    const harness = makeHarness({ parametersProviders: ["google"] });
    await dispatch(
      harness,
      makeInteraction({
        customId: buildConfigRouteId({ action: "sampling-open", locale: "en-US", provider: "openrouter" }),
        harness,
      }),
    );
    expect(harness.modals).toHaveLength(0);
    expect(harness.replies).toHaveLength(1);
  });

  it("rejects an out-of-range sampler value instead of storing it", async () => {
    const providers = spyOn(llmProviderRepo, "loadSavedProviderConfigs").mockResolvedValue([
      makeSavedProvider("google"),
    ]);
    const upsert = spyOn(llmProviderRepo, "upsertSavedProviderConfig").mockResolvedValue(true);

    const result = await configModelOperations.setProviderParameters({
      tomoriState: makeState(),
      serverDiscId: "guild-1",
      provider: "google",
      patch: { temperature: 5 },
    });

    expect(result.status).toBe("invalid-value");
    expect(upsert).not.toHaveBeenCalled();
    providers.mockRestore();
    upsert.mockRestore();
  });

  it("mirrors a saved parameter change into the split config tables for the active provider only", async () => {
    const providers = spyOn(llmProviderRepo, "loadSavedProviderConfigs").mockResolvedValue([
      makeSavedProvider("google"),
      makeSavedProvider("openrouter"),
    ]);
    const upsert = spyOn(llmProviderRepo, "upsertSavedProviderConfig").mockResolvedValue(true);
    const modelUpdate = spyOn(configRepository, "updateModelConfig").mockResolvedValue(true);
    const chatUpdate = spyOn(configRepository, "updateChatConfig").mockResolvedValue(true);

    await configModelOperations.setProviderParameters({
      tomoriState: makeState(),
      serverDiscId: "guild-1",
      provider: "google",
      patch: { temperature: 0.6 },
    });
    expect(modelUpdate).toHaveBeenCalledTimes(1);
    expect(chatUpdate).toHaveBeenCalledTimes(1);

    modelUpdate.mockClear();
    chatUpdate.mockClear();
    await configModelOperations.setProviderParameters({
      tomoriState: makeState(),
      serverDiscId: "guild-1",
      provider: "openrouter",
      patch: { temperature: 0.6 },
    });
    expect(modelUpdate).not.toHaveBeenCalled();
    expect(chatUpdate).not.toHaveBeenCalled();

    providers.mockRestore();
    upsert.mockRestore();
    modelUpdate.mockRestore();
    chatUpdate.mockRestore();
  });

  it("dispatches a compatible preset selection through the deferred real route", async () => {
    const presets = [makeNaiPreset("preset-1"), makeNaiPreset("preset-2")];
    const state = makeState({
      llm: { llm_id: 1, llm_codename: "kayra-v1", llm_provider: "novelai" },
      nai_preset: presets[0],
    });
    const harness = makeHarness({ state, naiPresets: presets, parametersProviders: ["novelai"] });
    let interaction: ReturnType<typeof makeInteraction>;
    let acknowledgedAtCatalogRead: boolean | null = null;
    harness.dependencies.loadNaiPresets = async (target) => {
      acknowledgedAtCatalogRead = interaction.deferred;
      return presets.filter((preset) => preset.model_target === target);
    };
    interaction = makeInteraction({
      customId: buildConfigRouteId({
        action: "nai-preset-select",
        locale: "en-US",
        start: 0,
        fp: computeNaiPresetFingerprint(
          "kayra",
          presets.map((preset) => preset.preset_name),
        ),
      }),
      kind: "select",
      values: ["1"],
      harness,
    });
    let acknowledgedAtWrite = false;
    const apply = spyOn(configRepository, "applyNaiPreset").mockImplementation(async () => {
      acknowledgedAtWrite = interaction.deferred || interaction.replied;
      return true;
    });
    await dispatch(harness, interaction);
    expect<boolean | null>(acknowledgedAtCatalogRead).toBe(true);
    expect(acknowledgedAtWrite).toBe(true);
    expect(apply).toHaveBeenCalledTimes(1);
    expect(apply.mock.calls[0]?.[1]?.preset_name).toBe("preset-2");
    expectValidComponentsV2Payload(harness.edits.at(-1));
    apply.mockRestore();
  });

  it("denies the preset route to a guild member and a DM owner before any repository write", async () => {
    const presets = [makeNaiPreset("preset-1"), makeNaiPreset("preset-2")];
    const state = makeState({
      llm: { llm_id: 1, llm_codename: "kayra-v1", llm_provider: "novelai" },
      nai_preset: presets[0],
    });
    const fingerprint = computeNaiPresetFingerprint(
      "kayra",
      presets.map((preset) => preset.preset_name),
    );
    const apply = spyOn(configRepository, "applyNaiPreset").mockResolvedValue(true);

    for (const context of [{ isManager: false }, { inGuild: false }]) {
      const harness = makeHarness({ state, naiPresets: presets, parametersProviders: ["novelai"] });
      const interaction = makeInteraction({
        customId: buildConfigRouteId({ action: "nai-preset-select", locale: "en-US", start: 0, fp: fingerprint }),
        kind: "select",
        values: ["1"],
        ...context,
        harness,
      });

      await dispatch(harness, interaction);

      expect(interaction.deferred).toBe(context.isManager !== false);
    }

    expect(apply).not.toHaveBeenCalled();
    apply.mockRestore();
  });

  it("rejects malformed, out-of-range, and stale preset selections without a repository write", async () => {
    const presets = [makeNaiPreset("preset-1"), makeNaiPreset("preset-2")];
    const state = makeState({ llm: { llm_id: 1, llm_codename: "kayra-v1", llm_provider: "novelai" } });
    const apply = spyOn(configRepository, "applyNaiPreset").mockResolvedValue(true);
    const fingerprint = computeNaiPresetFingerprint(
      "kayra",
      presets.map((preset) => preset.preset_name),
    );
    const cases = [
      { value: "not-a-position", fp: fingerprint },
      { value: "99", fp: fingerprint },
      { value: "1", fp: "deadbeef" },
    ];
    for (const testCase of cases) {
      const harness = makeHarness({ state, naiPresets: presets, parametersProviders: ["novelai"] });
      await dispatch(
        harness,
        makeInteraction({
          customId: buildConfigRouteId({ action: "nai-preset-select", locale: "en-US", start: 0, fp: testCase.fp }),
          kind: "select",
          values: [testCase.value],
          harness,
        }),
      );
    }
    expect(apply).not.toHaveBeenCalled();
    apply.mockRestore();
  });

  it("uses in-select navigation to reach presets beyond the first 25 options", async () => {
    const presets = Array.from({ length: 50 }, (_entry, index) => makeNaiPreset(`preset-${index + 1}`));
    const state = makeState({ llm: { llm_id: 1, llm_codename: "kayra-v1", llm_provider: "novelai" } });
    const harness = makeHarness({ state, naiPresets: presets, parametersProviders: ["novelai"] });
    const fingerprint = computeNaiPresetFingerprint(
      "kayra",
      presets.map((preset) => preset.preset_name),
    );
    await dispatch(
      harness,
      makeInteraction({
        customId: buildConfigRouteId({ action: "nai-preset-select", locale: "en-US", start: 0, fp: fingerprint }),
        kind: "select",
        values: [CONFIG_NAI_PRESET_NEXT_VALUE],
        harness,
      }),
    );
    const nextPageSelect = findComponentByCustomIdFragment(harness.edits.at(-1), "nai-preset-select") as
      | { options?: Array<{ value: string }>; customId?: string }
      | undefined;
    expect(nextPageSelect?.options?.some((option) => option.value === String(CONFIG_NAI_PRESET_PAGE_SIZE))).toBe(true);
    expect(nextPageSelect?.customId).toContain(":23:");
  });
});

describe("config models stop strings", () => {
  it("removes only the unchecked strings and keeps the speaker pattern the modal reported", async () => {
    const update = spyOn(configRepository, "updateChatConfig").mockResolvedValue(true);
    const result = await configModelOperations.manageStopStrings({
      tomoriState: makeState({ config: { llm_stop_strings: ["User:", "Assistant:", "System:"] } }),
      serverDiscId: "guild-1",
      presentedStopStrings: ["User:", "Assistant:", "System:"],
      keptIndices: [0, 2],
      speakerPatternEnabled: true,
    });

    expect(result).toMatchObject({ status: "success", removedCount: 1 });
    expect(update).toHaveBeenCalledWith(9, {
      llm_stop_strings: ["User:", "System:"],
      llm_stop_speaker_pattern_enabled: true,
    });
    update.mockRestore();
  });

  it("refuses a submission whose presented list no longer matches the stored list", async () => {
    const update = spyOn(configRepository, "updateChatConfig").mockResolvedValue(true);
    const result = await configModelOperations.manageStopStrings({
      tomoriState: makeState({ config: { llm_stop_strings: ["User:", "Narrator:"] } }),
      serverDiscId: "guild-1",
      presentedStopStrings: ["User:", "Assistant:"],
      keptIndices: [0],
      speakerPatternEnabled: false,
    });

    expect(result.status).toBe("stale");
    expect(update).not.toHaveBeenCalled();
    update.mockRestore();
  });

  it("treats a submit that carried no checkbox payload as stale rather than as removing everything", async () => {
    const state = makeState({ config: { llm_stop_strings: ["User:", "Assistant:"] } });
    const harness = makeHarness({ state });
    const update = spyOn(configRepository, "updateChatConfig").mockResolvedValue(true);
    const { computeStopStringFingerprint } = await import("@/utils/discord/configPanelCatalog");

    await dispatch(
      harness,
      makeInteraction({
        customId: buildConfigRouteId({
          action: "stop-manage-submit",
          locale: "en-US",
          fp: computeStopStringFingerprint(9, ["User:", "Assistant:"]),
          nonce: "nonce1234567",
        }),
        kind: "modal",
        harness,
      }),
    );

    expect(update).not.toHaveBeenCalled();
    expect(renderedText(harness.edits.at(-1))).toContain(localizedCopy("en-US", "commands.config.panel.stale_heading"));
    update.mockRestore();
  });
});

describe("config models logit bias", () => {
  it("keeps the entries a checkbox group reported and removes the rest of that page", async () => {
    const entries = [
      { id: "a", text: "delve", value: -3, kind: "text", tokenizations: [] },
      { id: "b", text: "moreover", value: -3, kind: "text", tokenizations: [] },
    ];
    const update = spyOn(configRepository, "updateChatConfig").mockResolvedValue(true);
    const result = await configModelOperations.removeLogitBias({
      tomoriState: makeState({ config: { llm_logit_biases: entries } }),
      serverDiscId: "guild-1",
      presentedIds: ["a", "b"],
      keptIds: ["a"],
    });

    expect(result).toMatchObject({ status: "success", removedCount: 1 });
    expect(update).toHaveBeenCalledWith(9, { llm_logit_biases: [entries[0]] });
    update.mockRestore();
  });

  it("refuses a removal naming an entry the workspace no longer holds", async () => {
    const update = spyOn(configRepository, "updateChatConfig").mockResolvedValue(true);
    const result = await configModelOperations.removeLogitBias({
      tomoriState: makeState({ config: { llm_logit_biases: [] } }),
      serverDiscId: "guild-1",
      presentedIds: ["a"],
      keptIds: [],
    });
    expect(result.status).toBe("stale");
    expect(update).not.toHaveBeenCalled();
    update.mockRestore();
  });

  it("rejects an uploaded list whose entries are not text and value pairs", async () => {
    const update = spyOn(configRepository, "updateChatConfig").mockResolvedValue(true);
    const result = await configModelOperations.uploadLogitBias({
      tomoriState: makeState(),
      serverDiscId: "guild-1",
      payload: [{ nope: 1 }],
    });
    expect(result.status).toBe("invalid-file");
    expect(update).not.toHaveBeenCalled();
    update.mockRestore();
  });
});

describe("config models fallbacks and randomizer", () => {
  it("keeps an untouched slot and clears only the slot that asked to be cleared", async () => {
    const providers = spyOn(llmProviderRepo, "loadSavedProviderConfigs").mockResolvedValue([
      makeSavedProvider("google"),
    ]);
    const endpoints = spyOn(llmProviderRepo, "loadCustomEndpointsForServer").mockResolvedValue([]);
    const models = spyOn(llmModelRepo, "loadAvailableModelsForProvider").mockResolvedValue([
      { llm_id: 7, llm_codename: "gemini-2.5-pro", llm_provider: "google" },
    ] as never);
    const write = spyOn(llmOverrideRepo, "setFallbackModelRefs").mockResolvedValue(true);

    const result = await configModelOperations.setFallbackChain({
      tomoriState: makeState({
        config: {
          llm_id: 1,
          fallback_model_refs: [
            { type: "llm", id: 7 },
            { type: "llm", id: 8 },
          ],
        },
      }),
      serverDiscId: "guild-1",
      provider: "google",
      slotValues: ["", "__none__", "", "", ""],
    });

    expect(result).toMatchObject({ status: "success" });
    expect(write).toHaveBeenCalledWith(9, [{ type: "llm", id: 7 }], { serverDiscId: "guild-1" });

    providers.mockRestore();
    endpoints.mockRestore();
    models.mockRestore();
    write.mockRestore();
  });

  it("drops only the slot whose pick no longer resolves and still writes the rest of the chain", async () => {
    const providers = spyOn(llmProviderRepo, "loadSavedProviderConfigs").mockResolvedValue([
      makeSavedProvider("google"),
    ]);
    const endpoints = spyOn(llmProviderRepo, "loadCustomEndpointsForServer").mockResolvedValue([]);
    const models = spyOn(llmModelRepo, "loadAvailableModelsForProvider").mockResolvedValue([
      { llm_id: 7, llm_codename: "gemini-2.5-pro", llm_provider: "google" },
    ] as never);
    const write = spyOn(llmOverrideRepo, "setFallbackModelRefs").mockResolvedValue(true);

    const result = await configModelOperations.setFallbackChain({
      tomoriState: makeState({ config: { llm_id: 1, fallback_model_refs: [{ type: "llm", id: 9 }] } }),
      serverDiscId: "guild-1",
      provider: "google",
      // Slot two names a model the catalog no longer offers, which is what the legacy command
      // silently skips rather than treating as a failure of the whole submission.
      slotValues: ["gemini-2.5-pro", "retired-model", "", "", ""],
    });

    expect(result).toMatchObject({ status: "success" });
    expect(write).toHaveBeenCalledWith(9, [{ type: "llm", id: 7 }], { serverDiscId: "guild-1" });

    providers.mockRestore();
    endpoints.mockRestore();
    models.mockRestore();
    write.mockRestore();
  });

  it("drops a custom-endpoint pick the selected provider does not own instead of writing it", async () => {
    const providers = spyOn(llmProviderRepo, "loadSavedProviderConfigs").mockResolvedValue([
      makeSavedProvider("google"),
    ]);
    const endpoints = spyOn(llmProviderRepo, "loadCustomEndpointsForServer").mockResolvedValue([
      { custom_endpoint_id: 5, connection_id: 99, capability: "text", label: "other" },
    ] as never);
    const models = spyOn(llmModelRepo, "loadAvailableModelsForProvider").mockResolvedValue([] as never);
    const write = spyOn(llmOverrideRepo, "setFallbackModelRefs").mockResolvedValue(true);

    const result = await configModelOperations.setFallbackChain({
      tomoriState: makeState(),
      serverDiscId: "guild-1",
      provider: "google",
      slotValues: ["ce:5", "", "", "", ""],
    });

    expect(result.status).toBe("no-changes");
    expect(write).not.toHaveBeenCalled();

    providers.mockRestore();
    endpoints.mockRestore();
    models.mockRestore();
    write.mockRestore();
  });

  it("refuses a fallback pick that is already the primary model", async () => {
    const providers = spyOn(llmProviderRepo, "loadSavedProviderConfigs").mockResolvedValue([
      makeSavedProvider("google"),
    ]);
    const endpoints = spyOn(llmProviderRepo, "loadCustomEndpointsForServer").mockResolvedValue([]);
    const models = spyOn(llmModelRepo, "loadAvailableModelsForProvider").mockResolvedValue([
      { llm_id: 1, llm_codename: "gemini-2.5-flash", llm_provider: "google" },
    ] as never);
    const write = spyOn(llmOverrideRepo, "setFallbackModelRefs").mockResolvedValue(true);

    const result = await configModelOperations.setFallbackChain({
      tomoriState: makeState(),
      serverDiscId: "guild-1",
      provider: "google",
      slotValues: ["gemini-2.5-flash", "", "", "", ""],
    });

    expect(result.status).toBe("primary-conflict");
    expect(write).not.toHaveBeenCalled();

    providers.mockRestore();
    endpoints.mockRestore();
    models.mockRestore();
    write.mockRestore();
  });

  it("refuses to enable the randomizer while the fallback chain is empty", async () => {
    const update = spyOn(configRepository, "updateChatConfig").mockResolvedValue(true);
    const result = await configModelOperations.setModelRandomizer({
      tomoriState: makeState(),
      serverDiscId: "guild-1",
      enabled: true,
    });
    expect(result.status).toBe("requires-fallbacks");
    expect(update).not.toHaveBeenCalled();
    update.mockRestore();
  });

  it("disables the randomizer On button while the precondition is unmet", async () => {
    const harness = makeHarness();
    await dispatch(
      harness,
      makeInteraction({
        customId: buildConfigRouteId({ action: "page", locale: "en-US", category: "models", page: "fallbacks" }),
        kind: "select",
        values: ["fallbacks"],
        harness,
      }),
    );

    const payload = JSON.parse(renderedText(harness.edits.at(-1)));
    const buttons = payload.components[0].components
      .flatMap((row: { components?: Array<{ customId?: string; disabled?: boolean }> }) => row.components ?? [])
      .filter((component: { customId?: string }) => component.customId?.includes("randomizer-set"));
    const enableButton = buttons.find((button: { customId: string }) => button.customId.endsWith(":1"));
    expect(enableButton.disabled).toBe(true);
  });

  it("opens the fallback modal on the option page the provider entry named", async () => {
    const harness = makeHarness();
    await dispatch(
      harness,
      makeInteraction({
        customId: buildConfigRouteId({ action: "fallback-provider-select", locale: "en-US" }),
        kind: "select",
        values: [encodeConfigProviderPageValue("google", 0)],
        harness,
      }),
    );

    const modal = harness.modals.at(-1) as { custom_id: string; components: unknown[] };
    expect(modal.components).toHaveLength(5);
    expect(modal.custom_id).toBe(
      buildConfigRouteId({
        action: "fallback-submit",
        locale: "en-US",
        provider: "google",
        start: 0,
        nonce: "nonce1234567",
      }),
    );
  });

  it("round-trips a fallback provider page value including a custom label", () => {
    expect(decodeConfigProviderPageValue(encodeConfigProviderPageValue("custom:12", 48))).toEqual({
      provider: "custom:12",
      start: 48,
    });
    expect(decodeConfigProviderPageValue("google")).toBeNull();
  });

  it("reads every fallback slot the modal submitted through its own field id", async () => {
    const state = makeState();
    const harness = makeHarness({ state });
    for (let slot = 0; slot < 5; slot += 1) {
      harness.selectValues[buildConfigFallbackSlotId(slot, "nonce1234567")] = slot === 0 ? "gemini-2.5-pro" : undefined;
    }
    const providers = spyOn(llmProviderRepo, "loadSavedProviderConfigs").mockResolvedValue([
      makeSavedProvider("google"),
    ]);
    const endpoints = spyOn(llmProviderRepo, "loadCustomEndpointsForServer").mockResolvedValue([]);
    const models = spyOn(llmModelRepo, "loadAvailableModelsForProvider").mockResolvedValue([
      { llm_id: 7, llm_codename: "gemini-2.5-pro", llm_provider: "google" },
    ] as never);
    const write = spyOn(llmOverrideRepo, "setFallbackModelRefs").mockResolvedValue(true);

    await dispatch(
      harness,
      makeInteraction({
        customId: buildConfigRouteId({
          action: "fallback-submit",
          locale: "en-US",
          provider: "google",
          start: 0,
          nonce: "nonce1234567",
        }),
        kind: "modal",
        harness,
      }),
    );

    expect(write).toHaveBeenCalledWith(9, [{ type: "llm", id: 7 }], { serverDiscId: "guild-1" });
    expect(harness.telemetry).toContain("server-config.workspace.fallbacks.set");

    const select = findComponentByCustomId(
      harness.edits.at(-1),
      buildConfigRouteId({ action: "fallback-provider-select", locale: "en-US" }),
    );
    const selectOptions = (select?.options ?? []) as Array<{ value?: string; default?: boolean }>;
    expect(selectOptions.length).toBeGreaterThan(0);
    expect(selectOptions.every((option) => option.default !== true)).toBe(true);

    providers.mockRestore();
    endpoints.mockRestore();
    models.mockRestore();
    write.mockRestore();
  });

  it("does not pre-select any option in the Fallbacks provider dropdown when expanded", async () => {
    const harness = makeHarness({
      fallbackProviderEntries: [
        { value: encodeConfigProviderPageValue("openrouter", 0), label: "OpenRouter (Page 1)" },
        { value: encodeConfigProviderPageValue("openrouter", 24), label: "OpenRouter (Page 2)" },
        { value: encodeConfigProviderPageValue("google", 0), label: "Google" },
      ],
    });

    await dispatch(
      harness,
      makeInteraction({
        customId: buildConfigRouteId({
          action: "fallback-provider-page",
          locale: "en-US",
          provider: "openrouter",
          start: 0,
        }),
        harness,
      }),
    );

    const select = findComponentByCustomId(
      harness.edits.at(-1),
      buildConfigRouteId({ action: "fallback-provider-select", locale: "en-US" }),
    );
    const selectOptions = (select?.options ?? []) as Array<{ value?: string; default?: boolean }>;
    expect(selectOptions).toHaveLength(3);
    expect(selectOptions.every((option) => option.default !== true)).toBe(true);
    expect(select?.placeholder).toBe(
      localizedCopy("en-US", "commands.config.panel.fallback_provider_page_placeholder", { provider: "OpenRouter" }),
    );
  });
});

describe("config models image generation", () => {
  const style = {
    name: "Rainy Afternoon",
    purpose: "Misty city scenes",
    prompt: "watercolor, {soft shading}\nKeep the paper texture.",
  };
  const locale = "en-US";

  it("adds, reopens and renames a mixed-case style without changing the prompt", async () => {
    const styles: ImageStyleSnippet[] = [];
    const harness = makeHarness({ styles });
    const save = spyOn(configRepository, "replaceImageStyleSnippets").mockImplementation(
      async (_id, _previous, next) => {
        styles.splice(0, styles.length, ...next);
        return "success";
      },
    );
    try {
      for (const [value, name] of [
        ["add", style.name],
        ["0", "rainy afternoon"],
      ]) {
        const customId = buildConfigRouteId({
          action: "image-style-select",
          locale,
          fp: computeImageStyleFingerprint(9, styles),
        });
        const select = makeInteraction({ customId, kind: "select", values: [value], harness });
        await dispatch(harness, select);
        expect(select.deferred).toBe(false);
        const modal = harness.modals.at(-1) as {
          custom_id: string;
          components: Array<{ description: string; component: { value?: string; placeholder: string } }>;
        };
        for (const field of modal.components) {
          expect(field.description.length).toBeGreaterThan(0);
          expect(field.component.placeholder.length).toBeGreaterThan(0);
        }
        if (value === "0")
          expect(modal.components.map(({ component }) => component.value)).toEqual([
            style.name,
            style.purpose,
            style.prompt,
          ]);
        const fields = Object.fromEntries(
          Object.entries({ ...style, name }).map(([key, value]) => [
            buildConfigModalFieldId(key, "nonce1234567"),
            value,
          ]),
        );
        await dispatch(harness, makeInteraction({ customId: modal.custom_id, kind: "modal", fields, harness }));
        expect(styles).toEqual([{ ...style, name }]);
        const panel = harness.edits.at(-1);
        const picker = buildConfigRouteId({
          action: "image-style-select",
          locale,
          fp: computeImageStyleFingerprint(9, styles),
        });
        expect(selectOptionValues(panel, picker)).toEqual(["add", "0"]);
        expect(renderedText(panel)).toContain(name);
        expect(renderedText(panel)).not.toContain("watercolor");
      }
    } finally {
      save.mockRestore();
    }
  });

  it("moves the default between snippets and keeps it through a rename until cleared", async () => {
    const dusk = { ...style, name: "Dusk" };
    const styles: ImageStyleSnippet[] = [{ ...style, isDefault: true }, dusk];
    const harness = makeHarness({ styles });
    const save = spyOn(configRepository, "replaceImageStyleSnippets").mockImplementation(
      async (_id, _previous, next) => {
        styles.splice(0, styles.length, ...next);
        return "success";
      },
    );
    try {
      const open = async () => {
        const fp = computeImageStyleFingerprint(9, styles);
        const customId = buildConfigRouteId({ action: "image-style-default-open", locale, fp });
        const click = makeInteraction({ customId, harness });
        await dispatch(harness, click);
        expect(click.deferred).toBe(false);
        const modal = harness.modals.at(-1);
        const field = modal?.components[0].component;
        if (!modal || !field?.custom_id) throw new Error("Missing default style picker");
        expect(field.type).toBe(21);
        expect(renderedText(modal)).not.toContain("watercolor");
        const choices = field.options?.filter((option) => option.default);
        expect(choices?.map((option) => option.label)).toEqual([
          styles.find((entry) => entry.isDefault)?.name ?? localizedCopy(locale, "commands.config.panel.none_label"),
        ]);
        return { customId: modal.custom_id, field: field.custom_id };
      };
      const pick = async (value: string) => {
        const { customId, field } = await open();
        harness.selectValues[field] = value;
        await dispatch(harness, makeInteraction({ customId, kind: "modal", harness }));
      };
      await pick("1");
      expect(styles).toEqual([style, { ...dusk, isDefault: true }]);
      expect(harness.telemetry).toContain("server-config.workspace.image-style-default.set");
      const panel = harness.edits.at(-1);
      const fp = computeImageStyleFingerprint(9, styles);
      expect(
        findComponentByCustomId(panel, buildConfigRouteId({ action: "image-style-default-open", locale, fp })),
      ).toBeDefined();
      const renamed = { ...dusk, name: "Sunset" };
      await configModelOperations.changeImageStyle({
        serverId: 9,
        serverDiscId: "guild-1",
        index: 1,
        styles,
        snippet: renamed,
      });
      expect(styles).toEqual([style, { ...renamed, isDefault: true }]);
      await pick("none");
      expect(styles).toEqual([style, renamed]);
      await open();
    } finally {
      save.mockRestore();
    }
  });

  it("rejects unauthorized, stale or invalid default picks and leaves the cache alone after a failed write", async () => {
    const styles = [style];
    const harness = makeHarness({ styles });
    const fp = computeImageStyleFingerprint(9, styles);
    const customId = buildConfigRouteId({ action: "image-style-default-open", locale, fp });
    const save = spyOn(configRepository, "replaceImageStyleSnippets").mockResolvedValue("write-failed");
    const invalidate = spyOn(tomoriStateCache, "invalidateTomoriStateCache").mockImplementation(() => undefined);
    try {
      await dispatch(harness, makeInteraction({ customId, harness, isManager: false }));
      expect(harness.modals).toBeEmpty();
      await dispatch(harness, makeInteraction({ customId, harness }));
      const modal = harness.modals[0];
      const field = modal.components[0].component?.custom_id;
      if (!field) throw new Error("Missing default style field");
      const submit = (isManager = true) =>
        dispatch(harness, makeInteraction({ customId: modal.custom_id, kind: "modal", harness, isManager }));
      for (const value of [undefined, "1", "00", "none"]) {
        harness.selectValues[field] = value;
        await submit();
      }
      harness.selectValues[field] = "0";
      await submit(false);
      styles.push({ ...style, name: "Sunrise" });
      await submit();
      expect(save).not.toHaveBeenCalled();
      styles.pop();
      await submit();
      expect(save).toHaveBeenCalledWith(9, styles, [{ ...style, isDefault: true }]);
      expect(invalidate).not.toHaveBeenCalled();
      expect(harness.telemetry).toBeEmpty();
      expect(textDisplayContents(harness.edits.at(-1)).join("\n")).toMatch(
        localizedProse(locale, "commands.config.panel.write_failed_detail"),
      );
    } finally {
      save.mockRestore();
      invalidate.mockRestore();
    }
  });

  it("requires a current confirmation before deleting the default style", async () => {
    const styles: ImageStyleSnippet[] = [style, { ...style, name: "Dusk", isDefault: true }];
    const harness = makeHarness({ styles });
    const fp = computeImageStyleFingerprint(9, styles);
    const save = spyOn(configRepository, "replaceImageStyleSnippets").mockResolvedValue("success");
    try {
      await dispatch(
        harness,
        makeInteraction({ customId: buildConfigRouteId({ action: "image-style-delete", locale }), harness }),
      );
      const pick = buildConfigRouteId({ action: "image-style-delete-select", locale, fp });
      expect(selectOptionValues(harness.edits.at(-1), pick)).toEqual(["0", "1"]);
      await dispatch(harness, makeInteraction({ customId: pick, kind: "select", values: ["1"], harness }));
      const customId = buildConfigRouteId({ action: "image-style-delete-confirm", locale, fp, index: 1 });
      expect(findComponentByCustomId(harness.edits.at(-1), customId)).toBeDefined();
      expect(save).not.toHaveBeenCalled();
      styles.reverse();
      await dispatch(harness, makeInteraction({ customId, harness }));
      expect(save).not.toHaveBeenCalled();
      styles.reverse();
      await dispatch(harness, makeInteraction({ customId, harness }));
      expect(save).toHaveBeenCalledWith(9, styles, [style]);
    } finally {
      save.mockRestore();
    }
  });

  it("rejects duplicate names regardless of case, empty prompts and additions above the limit", async () => {
    const save = spyOn(configRepository, "replaceImageStyleSnippets");
    const input = { serverId: 9, serverDiscId: "guild-1", styles: [style], index: 1 };
    try {
      for (const [snippet, status] of [
        [{ ...style, name: style.name.toLowerCase() }, "duplicate"],
        [{ ...style, name: "Misty", prompt: "  " }, "invalid"],
        [{ ...style, purpose: `sk-${"x".repeat(32)}` }, "invalid"],
      ] as const) {
        expect((await configModelOperations.changeImageStyle({ ...input, snippet })).status).toBe(status);
      }
      const styles = Array.from({ length: IMAGE_STYLE_LIMIT }, (_, i) => ({ ...style, name: `Style ${i}` }));
      expect(
        (await configModelOperations.changeImageStyle({ ...input, styles, index: styles.length, snippet: style }))
          .status,
      ).toBe("stale");
      expect(save).not.toHaveBeenCalled();
    } finally {
      save.mockRestore();
    }
  });

  it("restores the built-in defaults when the tag modal is submitted empty", async () => {
    const update = spyOn(configRepository, "updateNovelaiImagegenConfig").mockResolvedValue(true);
    const result = await configModelOperations.setImageDefaultTags({
      tomoriState: makeState(),
      serverDiscId: "guild-1",
      negative: false,
      rawInput: "   ",
    });

    expect(result).toMatchObject({ status: "success", reset: true });
    expect(update).toHaveBeenCalledTimes(1);
    update.mockRestore();
  });

  it("writes the negative list only when the route says the field was the negative one", async () => {
    const update = spyOn(configRepository, "updateNovelaiImagegenConfig").mockResolvedValue(true);
    await configModelOperations.setImageDefaultTags({
      tomoriState: makeState(),
      serverDiscId: "guild-1",
      negative: true,
      rawInput: "lowres, blurry",
    });
    expect(update).toHaveBeenCalledWith(9, { image_default_negative_tags: ["lowres", "blurry"] });
    update.mockRestore();
  });

  it("rejects a NovelAI step count outside the command's own bounds", async () => {
    const update = spyOn(configRepository, "updateNovelaiImagegenConfig").mockResolvedValue(true);
    const result = await configModelOperations.setNaiImageParameters({
      tomoriState: makeState(),
      serverDiscId: "guild-1",
      values: { sampler: null, steps: "99", scale: "", noiseSchedule: null, cfgRescale: "" },
    });
    expect(result.status).toBe("invalid-steps");
    expect(update).not.toHaveBeenCalled();
    update.mockRestore();
  });

  it("stores an empty NovelAI field as null so the built-in default resolves at read time", async () => {
    const update = spyOn(configRepository, "updateNovelaiImagegenConfig").mockResolvedValue(true);
    await configModelOperations.setNaiImageParameters({
      tomoriState: makeState(),
      serverDiscId: "guild-1",
      values: { sampler: "k_euler", steps: "", scale: "", noiseSchedule: "", cfgRescale: "" },
    });
    expect(update).toHaveBeenCalledWith(9, {
      nai_sampler: "k_euler",
      nai_steps: null,
      nai_scale: null,
      nai_noise_schedule: null,
      nai_cfg_rescale: null,
    });
    update.mockRestore();
  });
});

describe("config models view loaders", () => {
  it("reports the eligible provider list and every Text override for the Switch page", async () => {
    const providers = spyOn(llmProviderRepo, "loadSavedProviderConfigs").mockResolvedValue([
      makeSavedProvider("google"),
    ]);
    const channelOverrides = spyOn(llmOverrideRepo, "getAllChannelLlmOverridesForServer").mockResolvedValue([
      { channelDiscId: "111", llm: { llm_codename: "kayra-v1", llm_provider: "novelai" } },
    ] as never);
    const decisions = spyOn(llmModelRepo, "loadDecisionModelOptions").mockResolvedValue([]);
    const speechEndpoints = spyOn(llmProviderRepo, "loadCustomEndpointsForServer").mockResolvedValue([]);
    const speechModels = spyOn(llmModelRepo, "loadAvailableSpeechModels").mockResolvedValue([]);
    const transcriptionModels = spyOn(llmModelRepo, "loadAvailableTranscriptionModels").mockResolvedValue([]);
    const personas = spyOn(tomoriStateCache, "getCachedAllPersonas").mockResolvedValue([
      {
        ...makeState(),
        persona_id: 56,
        persona_nickname: "Juno",
        persona_llm: { llm_codename: "claude-sonnet-4", llm_provider: "openrouter" },
      },
      makeState(),
    ] as unknown as TomoriState[]);

    const choices = spyOn(imageModels, "loadImageModelOptions").mockResolvedValue([]);
    const view = await loadConfigSwitchModelsView(makeState(), "guild-1", undefined);
    choices.mockRestore();
    expect<readonly ConfigModelCapability[]>(view.slots.map((slot) => slot.capability)).toEqual(
      CATALOG_MODEL_CAPABILITIES,
    );
    expect(providers).toHaveBeenCalledTimes(CATALOG_MODEL_CAPABILITIES.length);
    // A persona without a resolved override is an ordinary default, not an override row.
    expect(view.channelOverrides).toEqual([{ target: "<#111>", model: "kayra-v1 (NovelAI)" }]);
    expect(view.personaOverrides).toEqual([{ target: "**Juno**", model: "claude-sonnet-4 (OpenRouter)" }]);
    expect(view.imageGenerationEnabled).toBe(true);
    expect(view.videoGenerationEnabled).toBe(false);
    expect(view.speechCapabilityEnabled).toBe(true);

    const payload = buildConfigPanelPayload({
      locale: "en-US",
      actor: { workspaceKind: "guild", isManager: true },
      category: "models",
      page: "switch",
      personas: [makeState()],
      selectedPersonaId: 55,
      readStatus: "fresh",
      switchModelsView: view,
    });
    const contents = textDisplayContents(payload);
    const notices = contents.join("\n");
    expect(notices).toMatch(localizedProse("en-US", "commands.config.panel.image_generation_missing_model"));
    expect(notices).not.toMatch(localizedProse("en-US", "commands.config.panel.image_generation_disabled_direction"));
    expect(notices).toMatch(localizedProse("en-US", "commands.config.panel.video_generation_disabled_direction"));
    const overrideBlock = contents.find((content) =>
      content.includes(localizedCopy("en-US", "commands.config.panel.text_overrides_title")),
    );
    expect(overrideBlock).toContain(
      `> **${localizedCopy("en-US", "commands.config.panel.channel_overrides_label")}**: 1`,
    );
    expect(overrideBlock).toContain("> <#111> · kayra-v1 (NovelAI)");
    expect(overrideBlock).toContain(
      `> **${localizedCopy("en-US", "commands.config.panel.persona_overrides_label")}**: 1`,
    );
    expect(overrideBlock).toContain("> **Juno** · claude-sonnet-4 (OpenRouter)");

    providers.mockRestore();
    decisions.mockRestore();
    speechEndpoints.mockRestore();
    speechModels.mockRestore();
    transcriptionModels.mockRestore();
    channelOverrides.mockRestore();
    personas.mockRestore();
  });

  it("collapses overrides past the row limit instead of spending the page text budget on rows", async () => {
    const providers = spyOn(llmProviderRepo, "loadSavedProviderConfigs").mockResolvedValue([
      makeSavedProvider("google"),
    ]);
    const channelOverrides = spyOn(llmOverrideRepo, "getAllChannelLlmOverridesForServer").mockResolvedValue(
      Array.from({ length: 11 }, (_unused, index) => ({
        channelDiscId: `channel-${index}`,
        llm: { llm_codename: `model-${index}`, llm_provider: "google" },
      })) as never,
    );
    const decisions = spyOn(llmModelRepo, "loadDecisionModelOptions").mockResolvedValue([]);
    const speechEndpoints = spyOn(llmProviderRepo, "loadCustomEndpointsForServer").mockResolvedValue([]);
    const speechModels = spyOn(llmModelRepo, "loadAvailableSpeechModels").mockResolvedValue([]);
    const transcriptionModels = spyOn(llmModelRepo, "loadAvailableTranscriptionModels").mockResolvedValue([]);
    const personas = spyOn(tomoriStateCache, "getCachedAllPersonas").mockResolvedValue([] as unknown as TomoriState[]);

    const choices = spyOn(imageModels, "loadImageModelOptions").mockResolvedValue([]);
    const view = await loadConfigSwitchModelsView(makeState(), "guild-1", undefined);
    choices.mockRestore();
    const payload = buildConfigPanelPayload({
      locale: "en-US",
      actor: { workspaceKind: "guild", isManager: true },
      category: "models",
      page: "switch",
      personas: [makeState()],
      selectedPersonaId: 55,
      readStatus: "fresh",
      switchModelsView: view,
    });
    const overrideBlock = textDisplayContents(payload).find((content) =>
      content.includes(localizedCopy("en-US", "commands.config.panel.text_overrides_title")),
    );
    expect(overrideBlock).toContain(
      `> **${localizedCopy("en-US", "commands.config.panel.channel_overrides_label")}**: 11`,
    );
    expect(overrideBlock).toContain("> <#channel-7> · model-7 (Google Gemini)");
    expect(overrideBlock).not.toContain("> <#channel-8> · model-8 (Google Gemini)");
    expect(overrideBlock).toContain(
      `> ${localizedCopy("en-US", "commands.config.panel.text_overrides_more_summary", { count: 3 })}`,
    );
    expectValidComponentsV2Payload(payload);

    providers.mockRestore();
    decisions.mockRestore();
    speechEndpoints.mockRestore();
    speechModels.mockRestore();
    transcriptionModels.mockRestore();
    channelOverrides.mockRestore();
    personas.mockRestore();
  });

  it("falls back to the active Text provider when the requested one is gone", async () => {
    const providers = spyOn(llmProviderRepo, "loadSavedProviderConfigs").mockResolvedValue([
      makeSavedProvider("google"),
    ]);
    const view = await loadConfigParametersView(makeState(), "openrouter", 0);
    expect(view.selectedProvider).toBe("google");
    providers.mockRestore();
  });

  it("renders effective NovelAI values rather than the stored nulls", async () => {
    const load = spyOn(configRepository, "loadImageStyleSnippets").mockResolvedValue([]);
    try {
      const view = await loadConfigImageGenerationView(makeState(), "en-US");
      expect(view.sampler.length).toBeGreaterThan(0);
      expect(Number(view.steps)).toBeGreaterThan(0);
    } finally {
      load.mockRestore();
    }
  });

  it("expands one provider into one entry per option page for the fallback selector", async () => {
    const providers = spyOn(llmProviderRepo, "loadSavedProviderConfigs").mockResolvedValue([
      makeSavedProvider("google"),
    ]);
    const models = spyOn(llmModelRepo, "loadAvailableModelsForProvider").mockResolvedValue(
      Array.from({ length: 50 }, (_entry, index) => ({
        llm_id: index + 1,
        llm_codename: `model-${index + 1}`,
        llm_provider: "google",
      })) as never,
    );

    const view = await loadConfigFallbacksView(makeState(), "en-US", "google");
    expect(view.expandedProvider).toBe("google");
    expect(view.providerEntries.length).toBeGreaterThan(1);
    expect(decodeConfigProviderPageValue(view.providerEntries[1].value)?.start).toBe(24);

    models.mockResolvedValueOnce([{ llm_id: 1, llm_codename: "gemini-2.5-flash", llm_provider: "google" }] as never);
    const singlePageView = await loadConfigFallbacksView(makeState(), "en-US", "google");
    expect(singlePageView.expandedProvider).toBeNull();
    expect(singlePageView.providerEntries).toHaveLength(1);

    models.mockClear();
    const deletedProviderView = await loadConfigFallbacksView(makeState(), "en-US", "openrouter");
    expect(deletedProviderView.expandedProvider).toBeNull();
    expect(models).not.toHaveBeenCalled();

    providers.mockRestore();
    models.mockRestore();
  });

  it("marks the current assignment as the picker default", async () => {
    const harness = makeHarness({ models: [{ id: 1, name: "gemini-2.5-flash", description: null }] });
    await dispatch(
      harness,
      makeInteraction({
        customId: buildConfigRouteId({ action: "model-provider-select", locale: "en-US", capability: "text" }),
        kind: "select",
        values: ["google"],
        harness,
      }),
    );

    const options = modelModalOptions(harness.modals.at(-1)) as Array<{ value: string; default?: boolean }>;
    expect(options).toHaveLength(1);
    expect(options[0]?.default).toBe(true);
  });
});

describe("config models modal field identity", () => {
  it("names every sampling field with the nonce the route carries", () => {
    for (const field of ["temperature", "min_p", "top_p", "top_k"]) {
      expect(buildConfigModalFieldId(field, "nonce1234567")).toBe(`${field}_nonce1234567`);
    }
  });
});
