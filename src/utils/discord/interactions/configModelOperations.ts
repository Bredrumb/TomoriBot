import {
  createProviderUsageRecorder,
  findProviderRequestDeniedError,
  withProviderUsageContext,
  type ProviderRequestDeniedError,
} from "@/utils/provider/providerUsage";
import { loadDecisionModelsForScope } from "@/providers/utils/providerFeatureExecutors";
import { loadProviderModelChoices, type ProviderModelChoice } from "@/utils/provider/modelCatalog";
import { validateOpenRouterSpeechModel } from "@/utils/cache/openrouterSpeechModelCache";
import { validateOpenRouterTranscriptionModel } from "@/utils/cache/openrouterTranscriptionModelCache";
import {
  setHostedSpeechSelection,
  hasTranscriptionSelection,
  setHostedTranscriptionSelection,
  setSpeechEndpointSelection,
} from "@/utils/db/repositories/SpeechRepository";
import { supportsSpeechMode, type VoiceSourceMode } from "@/utils/speech/voiceSourceCapabilities";
import type {
  CustomEndpointRow,
  FallbackModelRef,
  LlmRow,
  NaiPresetRow,
  SavedProviderConfigRow,
  SavedProviderConfigUpsert,
  TomoriState,
} from "@/types/db/schema";
import { DEFAULT_THINKING_LEVEL, isThinkingLevelValue, type ThinkingLevelValue } from "@/constants/thinkingLevels";
import { SUPPORTER_PROVIDER_VALUE } from "@/modules/supporter-billing/config";
import {
  LOGIT_BIAS_MAX,
  LOGIT_BIAS_MIN,
  LOGIT_BIAS_TEXT_MAX_LENGTH,
  buildLogitBiasEntries,
  logitBiasEntrySchema,
  mergeLogitBiasEntries,
  parseLogitBiasInputTerms,
  parseLogitBiasValue,
  type LogitBiasEntry,
} from "@/types/provider/logitBias";
import { invalidateTomoriStateCache } from "@/utils/cache/tomoriStateCache";
import {
  configRepository,
  llmModelRepo,
  llmOverrideRepo,
  llmProviderRepo,
  ragRepository,
  serverMemoryRepository,
} from "@/utils/db/repositories";
import { isRagAvailable } from "@/utils/db/ragAvailability";
import { CONFIG_FALLBACK_SLOT_COUNT, type ConfigModelCapability } from "@/utils/discord/configPanelCatalog";
import { DEFAULT_IMAGE_NEGATIVE_TAGS, DEFAULT_IMAGE_POSITIVE_TAGS } from "@/utils/image/tagDefaults";
import { parseAndValidateImageTags } from "@/utils/image/tagHelpers";
import {
  IMAGE_STYLE_LIMIT,
  imageStyleNameKey,
  imageStyleSnippetSchema,
  type ImageStyleSnippet,
} from "@/types/imageStyleSnippet";
import { containsCredential } from "@/utils/misc/logger";
import { NAI_IMAGE_NOISE_SCHEDULES, NAI_IMAGE_SAMPLERS } from "@/utils/image/naiImageParams";
import { resolveCapabilityCredentials } from "@/utils/provider/credentialResolver";
import { buildCustomProviderName, isCustomProvider, parseCustomProvider } from "@/utils/provider/customProviderUtils";
import {
  buildFallbackModelPersistence,
  getFallbackModelRefKey,
  getPrimaryFallbackRefKeys,
} from "@/utils/provider/fallbackModelIdentity";
import { resolveLogitBiasEntriesForLlm } from "@/utils/provider/logitBiasResolver";
import {
  applyProviderModelSelection,
  writeProviderSpeechSelection,
  claimProviderModelSelection,
  clearProviderModelSelection,
  findProviderOption,
  findProviderOptionByActiveProvider,
  providerOptionCapabilityForModelView,
  providerOptionOffersModelViewCapability,
  type ProviderOptionCapability,
  type ProviderOptionModelViewCapability,
  type ProviderOptionScope,
} from "@/utils/provider/providerOptionRegistry";
import { getStaticProviderInfo } from "@/utils/provider/providerInfoRegistry";
import { getStoredNovelAIModelAccessError } from "@/providers/novelai/modelAccess";
import { getNovelAIProfile } from "@/providers/novelai/modelProfiles";
import { loadSavedProvidersForCapability, type SavedProviderCapability } from "@/utils/provider/savedProviderConfig";
import { providerPanelOperations } from "@/utils/provider/providerPanelOperations";
import {
  MAX_STOP_STRINGS_PER_SERVER,
  MAX_STOP_STRING_LENGTH,
  mergeConfiguredStopStrings,
  parseCommaSeparatedStopStrings,
} from "@/utils/provider/stopStringConfig";

export const CONFIG_FALLBACK_CLEAR_VALUE = "__none__";

export const CONFIG_FALLBACK_ENDPOINT_PREFIX = "ce:";

export function resolveNaiPresetTarget(state: TomoriState): "kayra" | "erato" | "xialong" | null {
  if (state.llm.llm_provider.toLowerCase() !== "novelai") return null;
  return getNovelAIProfile(state.llm.llm_codename).samplingPresetTarget;
}

const SAVED_PROVIDER_CAPABILITY: Record<Exclude<ConfigModelCapability, "decision">, SavedProviderCapability> = {
  text: "text",
  vision: "vision",
  embedding: "embedding",
  image: "image",
  "nai-image": "image",
  video: "video",
  "tts-design": "speech_design",
  "tts-clone": "speech_clone",
  stt: "transcription",
};

type ConfigSpeechCapability = Extract<ConfigModelCapability, "tts-design" | "tts-clone">;

function isConfigSpeechCapability(capability: ConfigModelCapability): capability is ConfigSpeechCapability {
  return capability === "tts-design" || capability === "tts-clone";
}

async function loadServerTranscriptionEndpoints(serverId: number): Promise<CustomEndpointRow[]> {
  return (await llmProviderRepo.loadCustomEndpointsForServer(serverId)).filter(
    (endpoint) => endpoint.capability === "transcription" && endpoint.custom_endpoint_id !== undefined,
  );
}

function speechModeForCapability(capability: ConfigSpeechCapability): VoiceSourceMode {
  return capability === "tts-design" ? "design" : "clone";
}

async function loadServerSpeechEndpoints(serverId: number, mode: VoiceSourceMode): Promise<CustomEndpointRow[]> {
  return (await llmProviderRepo.loadCustomEndpointsForServer(serverId)).filter(
    (endpoint) =>
      endpoint.capability === "speech" &&
      endpoint.custom_endpoint_id !== undefined &&
      supportsSpeechMode(endpoint, mode),
  );
}

// Custom check runs first because /model image always writes custom providers to the standard column regardless of
// the underlying connection.
export function isNaiPipelineProvider(provider: string): boolean {
  if (isCustomProvider(provider)) return false;
  return getStaticProviderInfo(provider)?.featureSupport.imageGeneration === "nai-pipeline";
}

function serverOptionScope(state: TomoriState): ProviderOptionScope {
  return { kind: "server", ownerId: state.server_id, state };
}

function optionCapabilityFor(capability: ConfigModelCapability): ProviderOptionCapability | null {
  return providerOptionCapabilityForModelView(capability as ProviderOptionModelViewCapability);
}

async function filterEligibleProviderOptions(
  serverId: number,
  rows: readonly SavedProviderConfigRow[],
): Promise<SavedProviderConfigRow[]> {
  const eligible: SavedProviderConfigRow[] = [];
  for (const row of rows) {
    const option = findProviderOption(row.provider);
    if (option && !(await option.availability({ kind: "server", ownerId: serverId })).eligible) continue;
    eligible.push(row);
  }
  return eligible;
}

function savedProviderOwnsSlot(state: TomoriState, provider: string, capability: ConfigModelCapability): boolean {
  const canonical = optionCapabilityFor(capability);
  if (!canonical) return true;
  const scope = serverOptionScope(state);
  const option = findProviderOption(provider);
  if (option) return option.selection.owns?.(scope, canonical) ?? false;
  return findProviderOptionByActiveProvider(provider, scope, canonical) === undefined;
}

export function filterProvidersForCapability(
  capability: ConfigModelCapability,
  providers: readonly SavedProviderConfigRow[],
): SavedProviderConfigRow[] {
  const offered = providers.filter((row) => {
    const option = findProviderOption(row.provider);
    return !option || providerOptionOffersModelViewCapability(option, capability as ProviderOptionModelViewCapability);
  });
  if (capability === "image") return offered.filter((row) => !isNaiPipelineProvider(row.provider));
  if (capability === "nai-image") return offered.filter((row) => isNaiPipelineProvider(row.provider));
  return offered;
}

async function loadEligibleSavedProviders(
  serverId: number,
  capability: Exclude<ConfigModelCapability, ConfigSpeechCapability | "stt">,
): Promise<SavedProviderConfigRow[]> {
  if (capability === "decision") return loadDecisionModelProviders(serverId);
  const providers = await loadSavedProvidersForCapability(serverId, SAVED_PROVIDER_CAPABILITY[capability]);
  return filterProvidersForCapability(capability, await filterEligibleProviderOptions(serverId, providers));
}

export async function loadConfigModelProviders(serverId: number, capability: ConfigModelCapability): Promise<string[]> {
  if (capability === "stt") {
    const [hosted, endpoints] = await Promise.all([
      loadSavedProvidersForCapability(serverId, "transcription"),
      loadServerTranscriptionEndpoints(serverId),
    ]);
    return [
      ...hosted.map((row) => row.provider),
      ...new Set(endpoints.map((endpoint) => buildCustomProviderName(endpoint.connection_id))),
    ];
  }
  if (!isConfigSpeechCapability(capability)) {
    return (await loadEligibleSavedProviders(serverId, capability)).map((row) => row.provider);
  }
  // Speech connections are read from their endpoints because only an endpoint records which voice
  // modes its connection serves.
  const [hosted, endpoints] = await Promise.all([
    loadSavedProvidersForCapability(serverId, SAVED_PROVIDER_CAPABILITY[capability]),
    loadServerSpeechEndpoints(serverId, speechModeForCapability(capability)),
  ]);
  return [
    ...(await filterEligibleProviderOptions(serverId, hosted)).map((row) => row.provider),
    ...new Set(endpoints.map((endpoint) => buildCustomProviderName(endpoint.connection_id))),
  ];
}

// Decision is not a saved-provider capability, so this loader derives providers from owned registrations rather than
// saved provider configs.
async function loadDecisionModelProviders(serverId: number): Promise<SavedProviderConfigRow[]> {
  const options = await loadDecisionModelsForScope({ kind: "server", ownerId: serverId });
  const owned = new Set(
    options.map(({ model }) => findProviderOption(model.provider)?.catalogProvider ?? model.provider),
  );
  const rows = await llmProviderRepo.loadSavedProviderConfigs(serverId);
  return (await filterEligibleProviderOptions(serverId, rows)).filter((row) =>
    owned.has(findProviderOption(row.provider)?.catalogProvider ?? row.provider),
  );
}

export type ConfigModelChoice = ProviderModelChoice;

export interface StructuredOutputModelGroup {
  provider: string;
  models: ConfigModelChoice[];
}

export async function loadStructuredOutputModelGroups(
  serverId: number,
  locale: string,
): Promise<StructuredOutputModelGroup[]> {
  const providers = await loadConfigModelProviders(serverId, "text");
  const groups = await Promise.all(
    providers.map(async (provider) => {
      const catalogProvider = findProviderOption(provider)?.catalogProvider ?? provider;
      if (!isCustomProvider(provider) && !getStaticProviderInfo(catalogProvider)?.featureSupport.structuredOutput)
        return { provider, models: [] };
      const models = await loadConfigModelChoices(
        serverId,
        "text",
        provider,
        locale,
        (model) => model.supports_structoutput,
      );
      return { provider, models };
    }),
  );
  return groups.filter((group) => group.models.length > 0);
}

export async function loadConfigModelChoices(
  serverId: number,
  capability: ConfigModelCapability,
  provider: string,
  locale = "en-US",
  textModelFilter?: (model: LlmRow) => boolean,
): Promise<ConfigModelChoice[]> {
  return loadProviderModelChoices({ kind: "server", ownerId: serverId }, capability, provider, locale, {
    textModelFilter,
  });
}

type ConfigModelSetResult =
  | { status: "success"; modelName: string; reembedded: boolean }
  | { status: "already-selected"; modelName: string }
  | { status: "openrouter-moved" }
  | { status: "provider-denied"; denied: ProviderRequestDeniedError }
  | { status: "novelai-unavailable"; descriptionKey: string }
  | { status: "not-found" | "no-models" | "write-failed" };

type ConfigModelClearResult =
  | { status: "success" }
  | { status: "already-clear" }
  | { status: "not-clearable" | "write-failed" };

type ConfigParameterResult =
  | { status: "success" }
  | { status: "no-changes" | "invalid-value" | "not-found" | "write-failed" };

type ConfigNaiPresetResult = { status: "success" | "write-failed" | "not-found" };

type ConfigStopAddResult =
  | { status: "success"; addedCount: number; totalCount: number }
  | { status: "no-changes" | "invalid-input" | "write-failed" }
  | { status: "too-long"; maxLength: number }
  | { status: "too-many"; maxCount: number };

type ConfigStopManageResult =
  | { status: "success"; removedCount: number; speakerPatternEnabled: boolean }
  | { status: "no-changes" | "stale" | "write-failed" };

type ConfigLogitAddResult =
  | { status: "success"; addedCount: number; updatedCount: number; totalCount: number }
  | { status: "no-changes" | "empty-terms" | "term-too-long" | "invalid-bias" | "write-failed" };

type ConfigLogitUploadResult =
  | { status: "success"; addedCount: number; updatedCount: number; totalCount: number }
  | { status: "no-changes" | "invalid-file" | "write-failed" };

type ConfigLogitRemoveResult =
  | { status: "success"; removedCount: number }
  | { status: "no-changes" | "stale" | "write-failed" };

type ConfigFallbackResult =
  | { status: "success"; refs: FallbackModelRef[] }
  | { status: "no-changes" | "openrouter-moved" | "not-found" | "write-failed" }
  | { status: "primary-conflict"; primaryModelName: string };

type ConfigRandomizerResult =
  | { status: "success"; enabled: boolean }
  | { status: "no-changes" | "requires-fallbacks" | "write-failed" };

type ConfigImageTagsResult =
  | { status: "success"; tags: string[]; reset: boolean }
  | { status: "no-tags" | "too-many" | "tag-too-long" | "invalid" | "write-failed" };

interface ImageStyleList {
  serverId: number;
  serverDiscId: string;
  styles: readonly ImageStyleSnippet[];
}

type ConfigNaiParametersResult =
  | { status: "success" }
  | {
      status:
        | "invalid-sampler"
        | "invalid-steps"
        | "invalid-scale"
        | "invalid-noise-schedule"
        | "invalid-rescale"
        | "write-failed";
    };

interface ConfigNaiParameterInput {
  sampler: string | null;
  steps: string;
  scale: string;
  noiseSchedule: string | null;
  cfgRescale: string;
}

export interface ConfigParameterPatch {
  temperature?: number | null;
  top_p?: number | null;
  top_k?: number | null;
  frequency_penalty?: number | null;
  presence_penalty?: number | null;
  min_p?: number | null;
  max_output_tokens?: number | null;
  thinking_level?: ThinkingLevelValue | null;
}

export interface ConfigModelOperations {
  setCapabilityModel(input: {
    tomoriState: TomoriState;
    serverDiscId: string;
    capability: ConfigModelCapability;
    provider: string;
    modelId: number;
  }): Promise<ConfigModelSetResult>;
  clearCapabilityModel(input: {
    tomoriState: TomoriState;
    serverDiscId: string;
    capability: ConfigModelCapability;
  }): Promise<ConfigModelClearResult>;
  setProviderParameters(input: {
    tomoriState: TomoriState;
    serverDiscId: string;
    provider: string;
    patch: ConfigParameterPatch;
  }): Promise<ConfigParameterResult>;
  applyNaiPreset(input: {
    tomoriState: TomoriState;
    serverDiscId: string;
    preset: NaiPresetRow;
  }): Promise<ConfigNaiPresetResult>;
  addStopStrings(input: {
    tomoriState: TomoriState;
    serverDiscId: string;
    rawInput: string;
  }): Promise<ConfigStopAddResult>;
  manageStopStrings(input: {
    tomoriState: TomoriState;
    serverDiscId: string;
    presentedStopStrings: readonly string[];
    keptIndices: readonly number[];
    speakerPatternEnabled: boolean;
  }): Promise<ConfigStopManageResult>;
  addLogitBias(input: {
    tomoriState: TomoriState;
    serverDiscId: string;
    rawTerms: string;
    rawBias: string;
  }): Promise<ConfigLogitAddResult>;
  uploadLogitBias(input: {
    tomoriState: TomoriState;
    serverDiscId: string;
    payload: unknown;
  }): Promise<ConfigLogitUploadResult>;
  removeLogitBias(input: {
    tomoriState: TomoriState;
    serverDiscId: string;
    presentedIds: readonly string[];
    keptIds: readonly string[];
  }): Promise<ConfigLogitRemoveResult>;
  setFallbackChain(input: {
    tomoriState: TomoriState;
    serverDiscId: string;
    provider: string;
    slotValues: readonly string[];
  }): Promise<ConfigFallbackResult>;
  setModelRandomizer(input: {
    tomoriState: TomoriState;
    serverDiscId: string;
    enabled: boolean;
  }): Promise<ConfigRandomizerResult>;
  setImageDefaultTags(input: {
    tomoriState: TomoriState;
    serverDiscId: string;
    negative: boolean;
    rawInput: string;
  }): Promise<ConfigImageTagsResult>;
  setDefaultImageStyle(
    input: ImageStyleList & { value: string | undefined },
  ): Promise<{ status: "success"; name: string | null } | { status: "stale" | "no-changes" | "write-failed" }>;
  changeImageStyle(
    input: ImageStyleList & { index: number; snippet: Omit<ImageStyleSnippet, "isDefault"> | null },
  ): Promise<
    { status: "success"; name: string } | { status: "stale" | "invalid" | "duplicate" | "no-changes" | "write-failed" }
  >;
  setNaiImageParameters(input: {
    tomoriState: TomoriState;
    serverDiscId: string;
    values: ConfigNaiParameterInput;
  }): Promise<ConfigNaiParametersResult>;
}

// Speech slots store both hosted model and custom endpoint ids, so provider is needed to select which id column is
// returned.
export function currentModelIdForCapability(
  state: TomoriState,
  capability: ConfigModelCapability,
  provider?: string,
): number | null {
  switch (capability) {
    case "text":
      return state.config.llm_id ?? null;
    case "vision":
      return state.config.vision_llm_id ?? null;
    case "embedding":
      return state.config.embedding_model_id ?? null;
    case "decision":
      return state.config.decision_model_id;
    case "image":
      return state.config.diffusion_model_id ?? null;
    case "nai-image":
      return state.config.nai_diffusion_model_id ?? null;
    case "video":
      return state.config.video_model_id ?? null;
    case "tts-design":
      return provider && isCustomProvider(provider)
        ? state.config.speech_design_endpoint_id
        : state.config.speech_design_model_id;
    case "tts-clone":
      return provider && isCustomProvider(provider)
        ? state.config.speech_clone_endpoint_id
        : state.config.speech_clone_model_id;
    case "stt":
      // Custom activation lives on its endpoint row, so a config model ID cannot identify the active endpoint.
      return provider && isCustomProvider(provider) ? null : state.config.transcription_model_id;
  }
}

async function setServerTranscriptionTarget(
  state: TomoriState,
  serverDiscId: string,
  provider: string,
  targetId: number,
): Promise<ConfigModelSetResult> {
  const eligible = (await loadConfigModelProviders(state.server_id, "stt")).find(
    (candidate) => candidate.toLowerCase() === provider.toLowerCase(),
  );
  if (!eligible) return { status: "not-found" };
  const choices = await loadConfigModelChoices(state.server_id, "stt", eligible);
  if (choices.length === 0) return { status: "no-models" };
  const choice = choices.find((candidate) => candidate.id === targetId);
  if (!choice) return { status: "not-found" };

  if (isCustomProvider(eligible)) {
    const result = await providerPanelOperations.activateWorkspaceEndpoint({
      serverDiscId,
      state,
      capability: "transcription",
      customEndpointId: choice.id,
    });
    if (result.status === "success") {
      return { status: "success", modelName: choice.name, reembedded: false };
    }
    return result.status === "already-active" ? { status: "already-selected", modelName: choice.name } : result;
  }

  if (choice.id === state.config.transcription_model_id) return { status: "already-selected", modelName: choice.name };
  // The OpenRouter catalogue can drop a seeded model, so the live listing is rechecked before the write.
  if (eligible === "openrouter" && !(await validateOpenRouterTranscriptionModel(choice.name))) {
    return { status: "not-found" };
  }
  return (await setHostedTranscriptionSelection({ kind: "server", ownerId: state.server_id }, choice.id))
    ? { status: "success", modelName: choice.name, reembedded: false }
    : { status: "write-failed" };
}

async function setServerSpeechTarget(
  state: TomoriState,
  serverDiscId: string,
  capability: ConfigSpeechCapability,
  provider: string,
  targetId: number,
): Promise<ConfigModelSetResult> {
  const eligible = (await loadConfigModelProviders(state.server_id, capability)).find(
    (candidate) => candidate.toLowerCase() === provider.toLowerCase(),
  );
  if (!eligible) return { status: "not-found" };
  const choices = await loadConfigModelChoices(state.server_id, capability, eligible);
  if (choices.length === 0) return { status: "no-models" };
  const choice = choices.find((candidate) => candidate.id === targetId);
  if (!choice) return { status: "not-found" };
  const mode = speechModeForCapability(capability);

  if (isCustomProvider(eligible)) {
    const result = await providerPanelOperations.activateWorkspaceEndpoint({
      serverDiscId,
      state,
      capability: "speech",
      mode,
      customEndpointId: choice.id,
    });
    if (result.status === "success") {
      return { status: "success", modelName: choice.name, reembedded: false };
    }
    return result.status === "already-active" ? { status: "already-selected", modelName: choice.name } : result;
  }

  if (choice.id === currentModelIdForCapability(state, capability, eligible)) {
    if (savedProviderOwnsSlot(state, eligible, capability)) {
      return { status: "already-selected", modelName: choice.name };
    }
  }
  // The OpenRouter catalog can drop a seeded model, so the live listing is rechecked before the write.
  if (
    (eligible === "openrouter" || findProviderOption(eligible)) &&
    !(await validateOpenRouterSpeechModel(choice.name, mode))
  )
    return { status: "not-found" };
  const scope = serverOptionScope(state);
  const claimCapability = optionCapabilityFor(capability);
  const write = () =>
    writeProviderSpeechSelection({ scope, provider: eligible, modelId: choice.id, mode }, () =>
      setHostedSpeechSelection({ kind: "server", ownerId: state.server_id }, choice.id, mode),
    );
  const written = claimCapability
    ? await applyProviderModelSelection({
        scope,
        provider: eligible,
        capability: claimCapability,
        write,
        onWritten: () => invalidateTomoriStateCache(serverDiscId),
      })
    : await write();
  return written ? { status: "success", modelName: choice.name, reembedded: false } : { status: "write-failed" };
}

// Since fallback chains are cross-provider, promotion prunes only the newly promoted model rather than clearing the
// chain or leaving a self-fallback.
async function promoteTextModel(
  tomoriState: TomoriState,
  serverDiscId: string,
  provider: string,
  model: LlmRow & { llm_id: number },
  savedConfig: SavedProviderConfigRow | null,
): Promise<boolean> {
  const resetNovelAI = provider === "novelai" && tomoriState.llm.llm_id !== model.llm_id;
  const preset = resetNovelAI ? await configRepository.resolveNaiPreset(model.llm_codename) : undefined;
  if (resetNovelAI && getNovelAIProfile(model.llm_codename).samplingPresetTarget && !preset) return false;
  const resolvedLogitBiases = resolveLogitBiasEntriesForLlm(
    savedConfig?.llm_logit_biases ?? tomoriState.config.llm_logit_biases ?? [],
    model,
  );
  const customEndpoints = isCustomProvider(provider)
    ? await llmProviderRepo.loadCustomEndpointsForServer(tomoriState.server_id)
    : undefined;
  const { fallbackModelRefs, fallbackLlmIds } = buildFallbackModelPersistence(
    tomoriState.config.fallback_model_refs ?? [],
    model.llm_id,
    customEndpoints,
    provider,
  );

  const [updatedModel, updatedChat] = await Promise.all([
    configRepository.updateModelConfig(
      tomoriState.server_id,
      {
        llm_id: model.llm_id,
        api_key: savedConfig?.api_key ?? null,
        key_version: savedConfig?.key_version ?? 1,
        thinking_level: savedConfig?.thinking_level ?? "auto",
        fallback_llm_ids: fallbackLlmIds,
        llm_temperature: savedConfig?.llm_temperature ?? tomoriState.config.llm_temperature ?? 1.0,
        llm_disabled_params: savedConfig?.llm_disabled_params ?? [],
        custom_model_name: null,
        custom_endpoint_url: null,
        custom_num_ctx: null,
      },
      provider,
    ),
    configRepository.updateChatConfig(tomoriState.server_id, {
      llm_top_p: savedConfig?.llm_top_p ?? tomoriState.config.llm_top_p ?? 0.95,
      llm_top_k: savedConfig?.llm_top_k ?? tomoriState.config.llm_top_k ?? 0,
      llm_frequency_penalty: savedConfig?.llm_frequency_penalty ?? tomoriState.config.llm_frequency_penalty ?? 0.0,
      llm_presence_penalty: savedConfig?.llm_presence_penalty ?? tomoriState.config.llm_presence_penalty ?? 0.0,
      llm_min_p: savedConfig?.llm_min_p ?? tomoriState.config.llm_min_p ?? 0.05,
      llm_logit_biases: resolvedLogitBiases.entries,
      fallback_model_refs: fallbackModelRefs,
    }),
  ]);
  // The split-table writes are not transactional, so a partial success still has to invalidate or
  // readers would assemble a state that never existed.
  if (updatedModel || updatedChat) invalidateTomoriStateCache(serverDiscId);
  if (!updatedModel || !updatedChat) return false;
  if (!(await claimProviderModelSelection({ scope: serverOptionScope(tomoriState), provider, capability: "text" }))) {
    return false;
  }

  if (!resetNovelAI) return true;
  return await configRepository.applyNaiPreset(tomoriState.server_id, preset ?? null, model, serverDiscId);
}

function parseBoundedInteger(raw: string, min: number, max: number): number | null | "invalid" {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number.parseInt(trimmed, 10);
  if (Number.isNaN(parsed) || parsed < min || parsed > max || trimmed !== parsed.toString()) return "invalid";
  return parsed;
}

function parseBoundedFloat(raw: string, min: number, max: number): number | null | "invalid" {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number.parseFloat(trimmed);
  if (Number.isNaN(parsed) || parsed < min || parsed > max) return "invalid";
  return parsed;
}

const editableImageStyleSchema = imageStyleSnippetSchema.omit({ isDefault: true });

async function saveImageStyles({ serverId, serverDiscId, styles }: ImageStyleList, next: ImageStyleSnippet[]) {
  const status = await configRepository.replaceImageStyleSnippets(serverId, styles, next);
  if (status === "success") invalidateTomoriStateCache(serverDiscId);
  return status;
}

export const configModelOperations: ConfigModelOperations = {
  async setCapabilityModel({ tomoriState, serverDiscId, capability, provider, modelId }) {
    if (capability === "stt") return setServerTranscriptionTarget(tomoriState, serverDiscId, provider, modelId);
    if (isConfigSpeechCapability(capability)) {
      return setServerSpeechTarget(tomoriState, serverDiscId, capability, provider, modelId);
    }
    const eligible = await loadEligibleSavedProviders(tomoriState.server_id, capability);
    const savedConfig = eligible.find((row) => row.provider.toLowerCase() === provider.toLowerCase()) ?? null;
    if (!savedConfig) return { status: "not-found" };

    if (capability === "text" || capability === "vision") {
      const catalogProvider = findProviderOption(savedConfig.provider)?.catalogProvider ?? savedConfig.provider;
      const models =
        (await llmModelRepo.loadAvailableModelsForProvider(catalogProvider, false, {
          kind: "server",
          ownerId: tomoriState.server_id,
        })) ?? [];
      const eligibleModels = capability === "vision" ? models.filter((model) => model.sees_images) : models;
      if (eligibleModels.length === 0) return { status: "no-models" };
      const model = eligibleModels.find((candidate) => candidate.llm_id === modelId);
      if (model?.llm_id === undefined) return { status: "not-found" };
      if (model.llm_codename === "other-model") return { status: "openrouter-moved" };
      if (
        model.llm_id === currentModelIdForCapability(tomoriState, capability) &&
        savedProviderOwnsSlot(tomoriState, savedConfig.provider, capability)
      ) {
        return { status: "already-selected", modelName: model.llm_codename };
      }

      if (capability === "text") {
        if (model.llm_provider === "novelai" && model.llm_codename === "xialong-v1") {
          const descriptionKey = await getStoredNovelAIModelAccessError(
            model.llm_codename,
            savedConfig.api_key,
            savedConfig.key_version,
          );
          if (descriptionKey) return { status: "novelai-unavailable", descriptionKey };
        }
        const promoted = await promoteTextModel(
          tomoriState,
          serverDiscId,
          savedConfig.provider,
          model as LlmRow & { llm_id: number },
          savedConfig,
        );
        return promoted
          ? { status: "success", modelName: model.llm_codename, reembedded: false }
          : { status: "write-failed" };
      }

      const scope = serverOptionScope(tomoriState);
      const updated = await applyProviderModelSelection({
        scope,
        provider: savedConfig.provider,
        capability: "vision",
        onWritten: () => invalidateTomoriStateCache(serverDiscId),
        write: () =>
          configRepository.updateModelConfig(tomoriState.server_id, { vision_llm_id: model.llm_id as number }),
      });
      if (!updated) return { status: "write-failed" };
      return { status: "success", modelName: model.llm_codename, reembedded: false };
    }

    const choices = await loadConfigModelChoices(tomoriState.server_id, capability, savedConfig.provider);
    if (choices.length === 0) return { status: "no-models" };
    const choice = choices.find((candidate) => candidate.id === modelId);
    if (!choice) return { status: "not-found" };
    const option = findProviderOption(savedConfig.provider);
    if (capability === "image" && option?.selection.validateModel) {
      try {
        if (
          !(await option.selection.validateModel({
            scope: serverOptionScope(tomoriState),
            capability: "image",
            modelCodename: choice.name,
          }))
        )
          return { status: "not-found" };
      } catch (error) {
        const denied = findProviderRequestDeniedError(error);
        if (denied) return { status: "provider-denied", denied };
        throw error;
      }
    }
    const alreadySelected =
      choice.id === currentModelIdForCapability(tomoriState, capability) &&
      savedProviderOwnsSlot(tomoriState, savedConfig.provider, capability);
    if (capability !== "embedding" && alreadySelected) {
      return { status: "already-selected", modelName: choice.name };
    }

    if (capability === "embedding") {
      const currentEmbeddingModel = tomoriState.config.embedding_model_id
        ? await llmModelRepo.loadEmbeddingModelById(tomoriState.config.embedding_model_id)
        : null;
      const chosenModel = await llmModelRepo.loadEmbeddingModelById(choice.id);
      if (!chosenModel) return { status: "not-found" };

      const ragAvailable = isRagAvailable();
      const familyChanged =
        !!currentEmbeddingModel?.model_family && currentEmbeddingModel.model_family !== chosenModel.model_family;
      const hasMismatchedChunks =
        ragAvailable &&
        !familyChanged &&
        (await serverMemoryRepository.countMismatchedEmbeddingDocuments(
          tomoriState.server_id,
          chosenModel.model_family,
        )) > 0;
      if (alreadySelected && !hasMismatchedChunks) {
        return { status: "already-selected", modelName: choice.name };
      }

      if (!alreadySelected) {
        const updated = await applyProviderModelSelection({
          scope: serverOptionScope(tomoriState),
          provider: savedConfig.provider,
          capability: "embedding",
          onWritten: () => invalidateTomoriStateCache(serverDiscId),
          write: () =>
            configRepository.updateModelConfig(tomoriState.server_id, {
              embedding_model_id: choice.id,
            }),
        });
        if (!updated) return { status: "write-failed" };
      }

      // Stored vectors from another embedding family cannot match the active model, so mismatched documents
      // are re-embedded rather than left unsearchable.
      const shouldReembed = familyChanged || hasMismatchedChunks;
      let reembedded = false;
      if (shouldReembed && ragAvailable) {
        const hasDocuments =
          hasMismatchedChunks || (await serverMemoryRepository.countDocuments(tomoriState.server_id)) > 0;
        if (hasDocuments) {
          let credentials: Awaited<ReturnType<typeof resolveCapabilityCredentials>>;
          try {
            credentials = await resolveCapabilityCredentials(tomoriState.server_id, "embedding");
          } catch (error) {
            const denied = findProviderRequestDeniedError(error);
            if (denied) return { status: "provider-denied", denied };
            throw error;
          }
          try {
            await withProviderUsageContext(credentials.usageContext, async () =>
              ragRepository.reembedServerDocuments({
                serverId: tomoriState.server_id,
                embeddingModel: chosenModel,
                apiKey: credentials.apiKey,
                onUsage: createProviderUsageRecorder(credentials.usageContext, chosenModel.codename),
              }),
            );
          } catch (error) {
            const denied = findProviderRequestDeniedError(error, credentials.usageContext);
            if (denied) return { status: "provider-denied", denied };
            throw error;
          }
          reembedded = true;
        }
      }
      return { status: "success", modelName: choice.name, reembedded };
    }

    const write =
      capability === "nai-image"
        ? () =>
            configRepository.updateNovelaiImagegenConfig(tomoriState.server_id, {
              nai_diffusion_model_id: choice.id,
            })
        : () =>
            configRepository.updateModelConfig(
              tomoriState.server_id,
              capability === "image"
                ? { diffusion_model_id: choice.id }
                : capability === "decision"
                  ? { decision_model_id: choice.id }
                  : { video_model_id: choice.id },
            );
    const claimCapability = optionCapabilityFor(capability);
    const updated = claimCapability
      ? await applyProviderModelSelection({
          scope: serverOptionScope(tomoriState),
          provider: savedConfig.provider,
          capability: claimCapability,
          onWritten: () => invalidateTomoriStateCache(serverDiscId),
          write,
        })
      : await write();
    if (!updated) return { status: "write-failed" };
    if (!claimCapability) invalidateTomoriStateCache(serverDiscId);
    return { status: "success", modelName: choice.name, reembedded: false };
  },

  async clearCapabilityModel({ tomoriState, serverDiscId, capability }) {
    if (capability === "tts-design" || capability === "tts-clone") {
      const mode = capability === "tts-design" ? "design" : "clone";
      const selectedId =
        mode === "design" ? tomoriState.config.speech_design_endpoint_id : tomoriState.config.speech_clone_endpoint_id;
      const hostedId =
        mode === "design" ? tomoriState.config.speech_design_model_id : tomoriState.config.speech_clone_model_id;
      if (selectedId === null && hostedId === null) return { status: "already-clear" };
      if (!(await setSpeechEndpointSelection(tomoriState.server_id, null, mode))) return { status: "write-failed" };
      invalidateTomoriStateCache(serverDiscId);
      const claimCapability = optionCapabilityFor(capability);
      if (
        claimCapability &&
        !(await clearProviderModelSelection({
          scope: serverOptionScope(tomoriState),
          capability: claimCapability,
        }))
      ) {
        return { status: "write-failed" };
      }
      return { status: "success" };
    }
    if (capability === "stt") {
      const scope = { kind: "server" as const, ownerId: tomoriState.server_id };
      if (!(await hasTranscriptionSelection(scope))) return { status: "already-clear" };
      return (await setHostedTranscriptionSelection(scope, null)) ? { status: "success" } : { status: "write-failed" };
    }
    if (capability === "text" || capability === "embedding" || capability === "video") {
      return { status: "not-clearable" };
    }
    if (currentModelIdForCapability(tomoriState, capability) === null) return { status: "already-clear" };

    const updated =
      capability === "nai-image"
        ? await configRepository.updateNovelaiImagegenConfig(tomoriState.server_id, { nai_diffusion_model_id: null })
        : await configRepository.updateModelConfig(
            tomoriState.server_id,
            capability === "vision"
              ? { vision_llm_id: null }
              : capability === "image"
                ? { diffusion_model_id: null }
                : { decision_model_id: null },
          );
    if (!updated) return { status: "write-failed" };
    invalidateTomoriStateCache(serverDiscId);
    const claimCapability = optionCapabilityFor(capability);
    if (
      claimCapability &&
      !(await clearProviderModelSelection({ scope: serverOptionScope(tomoriState), capability: claimCapability }))
    ) {
      return { status: "write-failed" };
    }
    return { status: "success" };
  },

  async setProviderParameters({ tomoriState, serverDiscId, provider, patch }) {
    const eligible = await loadSavedProvidersForCapability(tomoriState.server_id, "text");
    const savedConfig = eligible.find((row) => row.provider.toLowerCase() === provider.toLowerCase()) ?? null;
    if (!savedConfig) return { status: "not-found" };

    // A modal Text Input carries no bounds, so the ranges the slash command declared as option
    // constraints have to be re-applied here or the panel would widen them.
    const outOfRange = (value: number | null | undefined, min: number, max: number, integer = false): boolean =>
      value !== undefined &&
      value !== null &&
      (Number.isNaN(value) || value < min || value > max || (integer && !Number.isInteger(value)));

    if (
      outOfRange(patch.temperature, 0, 2) ||
      outOfRange(patch.top_p, 0, 1) ||
      outOfRange(patch.top_k, 0, 256, true) ||
      outOfRange(patch.frequency_penalty, -2, 2) ||
      outOfRange(patch.presence_penalty, -2, 2) ||
      outOfRange(patch.min_p, 0, 1) ||
      outOfRange(patch.max_output_tokens, 1, 131072, true) ||
      (patch.thinking_level !== undefined &&
        patch.thinking_level !== null &&
        !isThinkingLevelValue(patch.thinking_level))
    ) {
      return { status: "invalid-value" };
    }

    const nextConfig: SavedProviderConfigUpsert = {
      ...savedConfig,
      llm_temperature: patch.temperature !== undefined ? patch.temperature : savedConfig.llm_temperature,
      llm_top_p: patch.top_p !== undefined ? patch.top_p : savedConfig.llm_top_p,
      llm_top_k: patch.top_k !== undefined ? patch.top_k : savedConfig.llm_top_k,
      llm_frequency_penalty:
        patch.frequency_penalty !== undefined ? patch.frequency_penalty : savedConfig.llm_frequency_penalty,
      llm_presence_penalty:
        patch.presence_penalty !== undefined ? patch.presence_penalty : savedConfig.llm_presence_penalty,
      llm_min_p: patch.min_p !== undefined ? patch.min_p : savedConfig.llm_min_p,
      llm_max_output_tokens:
        patch.max_output_tokens !== undefined ? patch.max_output_tokens : savedConfig.llm_max_output_tokens,
      thinking_level: patch.thinking_level ?? savedConfig.thinking_level ?? DEFAULT_THINKING_LEVEL,
    };

    const unchanged =
      nextConfig.llm_temperature === savedConfig.llm_temperature &&
      nextConfig.llm_top_p === savedConfig.llm_top_p &&
      nextConfig.llm_top_k === savedConfig.llm_top_k &&
      nextConfig.llm_frequency_penalty === savedConfig.llm_frequency_penalty &&
      nextConfig.llm_presence_penalty === savedConfig.llm_presence_penalty &&
      nextConfig.llm_min_p === savedConfig.llm_min_p &&
      nextConfig.llm_max_output_tokens === savedConfig.llm_max_output_tokens &&
      nextConfig.thinking_level === savedConfig.thinking_level;
    if (unchanged) return { status: "no-changes" };

    const upserted = await llmProviderRepo.upsertSavedProviderConfig(tomoriState.server_id, nextConfig, {
      serverDiscId,
    });
    if (!upserted) return { status: "write-failed" };

    // Editing the active provider must reach in-flight requests without a model switch, so the
    // saved snapshot is mirrored into the split config tables the runtime actually reads.
    if (savedConfig.provider.toLowerCase() === tomoriState.llm.llm_provider.toLowerCase()) {
      await Promise.all([
        configRepository.updateModelConfig(tomoriState.server_id, {
          llm_temperature: nextConfig.llm_temperature ?? 1.0,
          thinking_level: nextConfig.thinking_level,
        }),
        configRepository.updateChatConfig(tomoriState.server_id, {
          llm_top_p: nextConfig.llm_top_p ?? 0.95,
          llm_top_k: nextConfig.llm_top_k ?? 0,
          llm_frequency_penalty: nextConfig.llm_frequency_penalty ?? 0.0,
          llm_presence_penalty: nextConfig.llm_presence_penalty ?? 0.0,
          llm_min_p: nextConfig.llm_min_p ?? 0.05,
          llm_max_output_tokens: nextConfig.llm_max_output_tokens ?? null,
        }),
      ]);
    }
    invalidateTomoriStateCache(serverDiscId);
    return { status: "success" };
  },

  async applyNaiPreset({ tomoriState, serverDiscId, preset }) {
    const target = resolveNaiPresetTarget(tomoriState);
    if (!target || preset.model_target !== target) return { status: "not-found" };

    const applied = await configRepository.applyNaiPreset(tomoriState.server_id, preset, tomoriState.llm, serverDiscId);
    return applied ? { status: "success" } : { status: "write-failed" };
  },

  async addStopStrings({ tomoriState, serverDiscId, rawInput }) {
    const parsed = parseCommaSeparatedStopStrings(rawInput);
    if (parsed.length === 0) return { status: "invalid-input" };
    if (parsed.some((stop) => stop.length > MAX_STOP_STRING_LENGTH)) {
      return { status: "too-long", maxLength: MAX_STOP_STRING_LENGTH };
    }

    const existing = tomoriState.config.llm_stop_strings ?? [];
    const merged = mergeConfiguredStopStrings(existing, parsed);
    if (merged.length > MAX_STOP_STRINGS_PER_SERVER) {
      return { status: "too-many", maxCount: MAX_STOP_STRINGS_PER_SERVER };
    }
    const added = merged.filter((stop) => !existing.includes(stop));
    if (added.length === 0) return { status: "no-changes" };

    const updated = await configRepository.updateChatConfig(tomoriState.server_id, { llm_stop_strings: merged });
    if (!updated) return { status: "write-failed" };
    invalidateTomoriStateCache(serverDiscId);
    return { status: "success", addedCount: added.length, totalCount: merged.length };
  },

  async manageStopStrings({ tomoriState, serverDiscId, presentedStopStrings, keptIndices, speakerPatternEnabled }) {
    const current = tomoriState.config.llm_stop_strings ?? [];
    // The modal's checkbox positions address the list as it stood when it opened, so a concurrent
    // add or removal has to invalidate the submission rather than remove a different string.
    if (
      current.length !== presentedStopStrings.length ||
      current.some((stop, index) => stop !== presentedStopStrings[index])
    ) {
      return { status: "stale" };
    }

    const kept = new Set(keptIndices);
    const nextStopStrings = current.filter((_stop, index) => kept.has(index));
    const removedCount = current.length - nextStopStrings.length;
    const patternChanged = speakerPatternEnabled !== (tomoriState.config.llm_stop_speaker_pattern_enabled ?? false);
    if (removedCount === 0 && !patternChanged) return { status: "no-changes" };

    const updated = await configRepository.updateChatConfig(tomoriState.server_id, {
      llm_stop_strings: nextStopStrings,
      llm_stop_speaker_pattern_enabled: speakerPatternEnabled,
    });
    if (!updated) return { status: "write-failed" };
    invalidateTomoriStateCache(serverDiscId);
    return { status: "success", removedCount, speakerPatternEnabled };
  },

  async addLogitBias({ tomoriState, serverDiscId, rawTerms, rawBias }) {
    const terms = parseLogitBiasInputTerms(rawTerms);
    if (terms.length === 0) return { status: "empty-terms" };
    if (terms.some((term) => term.length > LOGIT_BIAS_TEXT_MAX_LENGTH)) return { status: "term-too-long" };

    const biasValue = parseLogitBiasValue(rawBias);
    if (biasValue === null) return { status: "invalid-bias" };

    const resolved = resolveLogitBiasEntriesForLlm(buildLogitBiasEntries(terms, biasValue), tomoriState.llm);
    const merged = mergeLogitBiasEntries(tomoriState.config.llm_logit_biases ?? [], resolved.entries);
    if (merged.addedCount === 0 && merged.updatedCount === 0) return { status: "no-changes" };

    const updated = await configRepository.updateChatConfig(tomoriState.server_id, {
      llm_logit_biases: merged.entries,
    });
    if (!updated) return { status: "write-failed" };
    invalidateTomoriStateCache(serverDiscId);
    return {
      status: "success",
      addedCount: merged.addedCount,
      updatedCount: merged.updatedCount,
      totalCount: merged.entries.length,
    };
  },

  async uploadLogitBias({ tomoriState, serverDiscId, payload }) {
    const candidates = Array.isArray(payload)
      ? payload
      : payload && typeof payload === "object" && Array.isArray((payload as Record<string, unknown>).logit_biases)
        ? ((payload as Record<string, unknown>).logit_biases as unknown[])
        : [payload];
    const parsed = uploadedLogitBiasSchema.safeParse(candidates);
    if (!parsed.success || parsed.data.length === 0) return { status: "invalid-file" };

    const entries: LogitBiasEntry[] = parsed.data.flatMap((entry) => buildLogitBiasEntries([entry.text], entry.value));
    const resolved = resolveLogitBiasEntriesForLlm(entries, tomoriState.llm);
    const merged = mergeLogitBiasEntries(tomoriState.config.llm_logit_biases ?? [], resolved.entries);
    if (merged.addedCount === 0 && merged.updatedCount === 0) return { status: "no-changes" };

    const updated = await configRepository.updateChatConfig(tomoriState.server_id, {
      llm_logit_biases: merged.entries,
    });
    if (!updated) return { status: "write-failed" };
    invalidateTomoriStateCache(serverDiscId);
    return {
      status: "success",
      addedCount: merged.addedCount,
      updatedCount: merged.updatedCount,
      totalCount: merged.entries.length,
    };
  },

  async removeLogitBias({ tomoriState, serverDiscId, presentedIds, keptIds }) {
    const current = tomoriState.config.llm_logit_biases ?? [];
    const currentIds = new Set(current.map((entry) => entry.id));
    // Removal derives from what the modal showed, so an entry that vanished between open and submit
    // invalidates the continuation instead of removing whichever entry now holds that position.
    if (presentedIds.some((id) => !currentIds.has(id))) return { status: "stale" };

    const presented = new Set(presentedIds);
    const kept = new Set(keptIds);
    const nextEntries = current.filter((entry) => !presented.has(entry.id) || kept.has(entry.id));
    const removedCount = current.length - nextEntries.length;
    if (removedCount === 0) return { status: "no-changes" };

    const updated = await configRepository.updateChatConfig(tomoriState.server_id, {
      llm_logit_biases: nextEntries,
    });
    if (!updated) return { status: "write-failed" };
    invalidateTomoriStateCache(serverDiscId);
    return { status: "success", removedCount };
  },

  async setFallbackChain({ tomoriState, serverDiscId, provider, slotValues }) {
    const eligible = await loadSavedProvidersForCapability(tomoriState.server_id, "text");
    const savedConfig = eligible.find((row) => row.provider.toLowerCase() === provider.toLowerCase()) ?? null;
    if (!savedConfig) return { status: "not-found" };

    const resolvedProvider = savedConfig.provider;
    const customProvider = parseCustomProvider(resolvedProvider);
    const allEndpoints = await llmProviderRepo.loadCustomEndpointsForServer(tomoriState.server_id);
    const selectableEndpoints: CustomEndpointRow[] = customProvider
      ? allEndpoints.filter(
          (endpoint) => endpoint.connection_id === customProvider.connectionId && endpoint.capability === "text",
        )
      : [];
    const availableModels = customProvider
      ? []
      : ((await llmModelRepo.loadAvailableModelsForProvider(
          resolvedProvider === SUPPORTER_PROVIDER_VALUE ? "openrouter" : resolvedProvider,
          false,
          {
            kind: "server",
            ownerId: tomoriState.server_id,
          },
        )) ?? []);

    const existingRefs = tomoriState.config.fallback_model_refs ?? [];
    const mergedRefs: FallbackModelRef[] = [];
    const submittedKeys = new Set<string>();

    for (let slot = 0; slot < CONFIG_FALLBACK_SLOT_COUNT; slot += 1) {
      const raw = (slotValues[slot] ?? "").trim();
      if (raw === "") {
        // An untouched slot keeps what it already held, which is what lets one submission edit a
        // single position of a chain whose other entries belong to other providers.
        if (existingRefs[slot]) mergedRefs.push(existingRefs[slot]);
        continue;
      }
      if (raw === CONFIG_FALLBACK_CLEAR_VALUE) continue;
      // Drop only an unresolved pick so a catalog race on one slot does not discard the other four edits.
      if (raw.startsWith(CONFIG_FALLBACK_ENDPOINT_PREFIX)) {
        const endpointId = Number.parseInt(raw.slice(CONFIG_FALLBACK_ENDPOINT_PREFIX.length), 10);
        const endpoint = selectableEndpoints.find((candidate) => candidate.custom_endpoint_id === endpointId);
        if (endpoint?.custom_endpoint_id === undefined) continue;
        mergedRefs.push({ type: "custom_endpoint", id: endpoint.custom_endpoint_id });
        submittedKeys.add(`custom_endpoint:${endpoint.custom_endpoint_id}`);
        continue;
      }
      if (resolvedProvider === "openrouter" && raw === "other-model") return { status: "openrouter-moved" };
      const model = availableModels.find((candidate) => candidate.llm_codename === raw);
      if (model?.llm_id === undefined) continue;
      const ref: FallbackModelRef = {
        type: "llm",
        id: model.llm_id,
        ...(resolvedProvider === SUPPORTER_PROVIDER_VALUE ? { credentialProvider: "supporter" } : {}),
      };
      mergedRefs.push(ref);
      submittedKeys.add(getFallbackModelRefKey(ref));
    }

    const seen = new Set<string>();
    const dedupedRefs = mergedRefs.filter((ref) => {
      const key = getFallbackModelRefKey(ref);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    // A fallback equal to the primary never survives the write. Only a pick made in this submission
    // is worth an error; an inherited duplicate is dropped silently, or every submission would be
    // rejected until the user found and cleared an untouched slot.
    const subscriptionPrimary =
      tomoriState.llm.llm_provider === "openrouter" && tomoriState.config.subscription_capabilities.includes("text");
    const primaryKeys = getPrimaryFallbackRefKeys(
      tomoriState.config.llm_id,
      allEndpoints,
      subscriptionPrimary ? SUPPORTER_PROVIDER_VALUE : undefined,
    );
    if ([...submittedKeys].some((key) => primaryKeys.has(key))) {
      return { status: "primary-conflict", primaryModelName: tomoriState.llm.llm_codename };
    }
    const finalRefs = dedupedRefs.filter((ref) => !primaryKeys.has(getFallbackModelRefKey(ref)));

    const unchanged =
      finalRefs.length === existingRefs.length &&
      finalRefs.every((ref, index) => getFallbackModelRefKey(ref) === getFallbackModelRefKey(existingRefs[index]));
    if (unchanged) return { status: "no-changes" };

    const written = await llmOverrideRepo.setFallbackModelRefs(tomoriState.server_id, finalRefs, { serverDiscId });
    if (!written) return { status: "write-failed" };
    return { status: "success", refs: finalRefs };
  },

  async setModelRandomizer({ tomoriState, serverDiscId, enabled }) {
    // The pool is primary plus fallbacks, so enabling with an empty chain would be a silent no-op.
    if (enabled && (tomoriState.config.fallback_model_refs ?? []).length === 0) {
      return { status: "requires-fallbacks" };
    }
    if ((tomoriState.config.model_randomizer_enabled ?? false) === enabled) return { status: "no-changes" };

    const updated = await configRepository.updateChatConfig(tomoriState.server_id, {
      model_randomizer_enabled: enabled,
    });
    if (!updated) return { status: "write-failed" };
    invalidateTomoriStateCache(serverDiscId);
    return { status: "success", enabled };
  },

  async setImageDefaultTags({ tomoriState, serverDiscId, negative, rawInput }) {
    // Empty input restores built-in defaults because clearing tags resets to defaults rather than storing blank.
    if (rawInput.trim().length === 0) {
      const defaults = negative ? [...DEFAULT_IMAGE_NEGATIVE_TAGS] : [...DEFAULT_IMAGE_POSITIVE_TAGS];
      const reset = await configRepository.updateNovelaiImagegenConfig(
        tomoriState.server_id,
        negative ? { image_default_negative_tags: defaults } : { image_default_positive_tags: defaults },
      );
      if (!reset) return { status: "write-failed" };
      invalidateTomoriStateCache(serverDiscId);
      return { status: "success", tags: defaults, reset: true };
    }

    const validation = parseAndValidateImageTags(rawInput);
    if (!validation.isValid) {
      if (validation.reason === "empty") return { status: "no-tags" };
      if (validation.reason === "too_many") return { status: "too-many" };
      if (validation.reason === "tag_too_long") return { status: "tag-too-long" };
      return { status: "invalid" };
    }

    const updated = await configRepository.updateNovelaiImagegenConfig(
      tomoriState.server_id,
      negative ? { image_default_negative_tags: validation.tags } : { image_default_positive_tags: validation.tags },
    );
    if (!updated) return { status: "write-failed" };
    invalidateTomoriStateCache(serverDiscId);
    return { status: "success", tags: validation.tags, reset: false };
  },

  async setDefaultImageStyle(input) {
    const { styles, value } = input;
    const index = styles.findIndex((_, i) => String(i) === value);
    if (!styles.length || (index < 0 && value !== "none")) return { status: "stale" };
    if (index === styles.findIndex((style) => style.isDefault)) return { status: "no-changes" };
    const next = styles.map(({ isDefault: _, ...style }, i) =>
      i === index ? { ...style, isDefault: true as const } : style,
    );
    const status = await saveImageStyles(input, next);
    return status === "success" ? { status, name: styles[index]?.name ?? null } : { status };
  },

  async changeImageStyle(input) {
    const { styles, index, snippet } = input;
    const previous = styles[index];
    const next = [...styles];
    if (snippet) {
      if (index > styles.length || index >= IMAGE_STYLE_LIMIT) return { status: "stale" };
      const parsed = editableImageStyleSchema.safeParse(snippet);
      if (!parsed.success || Object.values(parsed.data).some(containsCredential)) return { status: "invalid" };
      const { name, purpose, prompt } = parsed.data;
      if (previous?.name === name && previous.purpose === purpose && previous.prompt === prompt)
        return { status: "no-changes" };
      const key = imageStyleNameKey(name);
      if (styles.some((entry, i) => i !== index && imageStyleNameKey(entry.name) === key))
        return { status: "duplicate" };
      next[index] = { ...previous, ...parsed.data };
    } else {
      if (!previous) return { status: "stale" };
      next.splice(index, 1);
    }
    const status = await saveImageStyles(input, next);
    if (status !== "success") return { status };
    return { status, name: snippet ? next[index].name : previous.name };
  },

  async setNaiImageParameters({ tomoriState, serverDiscId, values }) {
    const sampler = values.sampler?.trim() ?? "";
    if (sampler && !NAI_IMAGE_SAMPLERS.includes(sampler as (typeof NAI_IMAGE_SAMPLERS)[number])) {
      return { status: "invalid-sampler" };
    }
    const noiseSchedule = values.noiseSchedule?.trim() ?? "";
    if (
      noiseSchedule &&
      !NAI_IMAGE_NOISE_SCHEDULES.includes(noiseSchedule as (typeof NAI_IMAGE_NOISE_SCHEDULES)[number])
    ) {
      return { status: "invalid-noise-schedule" };
    }

    const steps = parseBoundedInteger(values.steps, 1, 50);
    if (steps === "invalid") return { status: "invalid-steps" };
    const scale = parseBoundedFloat(values.scale, 0, 10);
    if (scale === "invalid") return { status: "invalid-scale" };
    const cfgRescale = parseBoundedFloat(values.cfgRescale, 0, 1);
    if (cfgRescale === "invalid") return { status: "invalid-rescale" };

    const updated = await configRepository.updateNovelaiImagegenConfig(tomoriState.server_id, {
      nai_sampler: sampler || null,
      nai_steps: steps,
      nai_scale: scale,
      nai_noise_schedule: noiseSchedule || null,
      nai_cfg_rescale: cfgRescale,
    });
    if (!updated) return { status: "write-failed" };
    invalidateTomoriStateCache(serverDiscId);
    return { status: "success" };
  },
};

// Uploaded logit-bias entries exclude id because buildLogitBiasEntries derives it and trusting a supplied id would
// overwrite unrelated stored entries.
const uploadedLogitBiasSchema = logitBiasEntrySchema
  .pick({ text: true, value: true })
  .extend({ value: logitBiasEntrySchema.shape.value.min(LOGIT_BIAS_MIN).max(LOGIT_BIAS_MAX) })
  .array();
