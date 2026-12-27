import { loadImageModelOptions } from "@/utils/provider/usableImageModels";
import { readTextRequestFormat, textRequestFormatSchema } from "@/utils/provider/customTextEndpointSupport";
import { withProviderUsageContext } from "@/utils/provider/providerUsage";
import { withStoredCredentialUsage } from "@/utils/security/apiKeyRetention";
import {
  registerHostedSpeechModelForScope,
  registerHostedTranscriptionModelForScope,
} from "@/utils/provider/openrouterModelRegistry";
import { getNovelAIModelAccessError } from "@/providers/novelai/modelAccess";
import { isNovelAITextModel } from "@/providers/novelai/modelProfiles";
import { VERTEX_CONFIG_ERROR_CODE, VERTEX_OWNER_NOT_ALLOWED_CODE } from "@/providers/vertex/vertexClient";
import { resolveVoiceSourceCapabilities, supportsSpeechMode } from "@/utils/speech/voiceSourceCapabilities";
import { speechModelScriptMarkup } from "@/utils/provider/speechEndpointResolver";
import type {
  CustomEndpointConnectionRow,
  CustomEndpointApiStyle,
  CustomEndpointCapability,
  CustomEndpointRow,
  DiffusionModelRow,
  FallbackModelRef,
  PersonalProviderCapability,
  SavedProviderConfigRow,
  SavedProviderConfigUpsert,
  TomoriState,
  UserSavedProviderConfigRow,
  UserSavedProviderConfigUpsert,
  VramHandoffBackend,
} from "@/types/db/schema";
import {
  PERSONAL_PROVIDERS_ROUTE_NAMESPACE,
  type ProvidersRouteNamespace,
} from "@/utils/discord/providersPanelCatalog";
import { containsCredential, log } from "@/utils/misc/logger";
import type {
  EndpointProviderPanelEntry,
  ProviderPanelCapability,
  ProviderPanelCapabilitySection,
  ProviderPanelEntry,
  ProviderPanelModel,
  ProviderPanelOptionAction,
  ProviderPanelScopeData,
} from "@/types/discord/providerPanel";
import { getCachedTomoriState, getRecordedDbError, invalidateTomoriStateCache } from "@/utils/cache/tomoriStateCache";
import { getCachedUserRow } from "@/utils/cache/userCache";
import { findProviderRequestDeniedError, type ProviderRequestDeniedError } from "@/utils/provider/providerUsage";
import { llmModelRepo } from "@/utils/db/repositories/LlmModelRepository";
import { imageModelRepo } from "@/utils/db/repositories/ImageModelRepository";
import { configRepository } from "@/utils/db/repositories/ConfigRepository";
import {
  llmProviderRepo,
  type CustomEndpointConnectionsReadResult,
  type SavedProviderConfigsReadResult,
  type VramHandoffChange,
  type SpeechDiscovery,
} from "@/utils/db/repositories/LlmProviderRepository";
import { detectVramHandoffBackend } from "@/utils/provider/textModelComfyUiHandoff";
import { toolRepository, type BraveApiKeyStatusReadResult } from "@/utils/db/repositories/ToolRepository";
import { ELEVENLABS_SERVICE_NAME } from "@/utils/audio/elevenLabsAccount";
import { validateElevenLabsApiKey } from "@/utils/audio/elevenLabsAccount";
import { parseCustomProvider } from "@/utils/provider/customProviderUtils";
import {
  type ImageEndpointSupports,
  imageEndpointSupportsFromSubmittedValues,
  readImageEndpointSupports,
  imageRequestFormatSchema,
  readImageRequestFormat,
} from "@/utils/provider/customImageEndpointSupport";
import {
  readSpeechEndpointSettings,
  SPEECH_SCRIPT_MARKUPS,
  speechEndpointSettingsFromSubmittedValues,
  type SpeechScriptMarkup,
} from "@/utils/provider/customSpeechEndpointSettings";
import {
  curatedImageSupportsFromSubmittedValues,
  IMAGE_MODEL_PURPOSE_LENGTH,
  resolveCuratedImageSupports,
} from "@/utils/provider/providerImageCapabilities";
import type { ApiKeyValidationResult } from "@/types/provider/interfaces";
import { isAccountBalanceExhaustedError } from "@/utils/provider/providerErrorClassification";
import { getProviderDisplayName } from "@/utils/provider/providerInfoRegistry";
import { getStaticProviderInfo } from "@/utils/provider/providerInfoRegistry";
import { ProviderFactory } from "@/utils/provider/providerFactory";
import { reportModelLookupFailure } from "@/utils/provider/modelCatalogLookup";
import { decryptApiKey, deleteOptApiKey, encryptApiKey, storeOptApiKey } from "@/utils/security/crypto";
import {
  buildSavedProviderConfigFromExistingOrDefaults,
  buildUserSavedProviderConfigFromExistingOrDefaults,
} from "@/utils/provider/savedProviderConfig";
import {
  activateProviderSpeechDefaults,
  activateProviderTranscriptionDefault,
  activatePersonalProviderTextModel,
  activateServerTextModelFromSavedConfig,
} from "@/utils/provider/providerActivation";
import {
  loadCustomConnectionCredential,
  registerCustomEndpoint,
  setActiveCustomEndpoint,
} from "@/utils/provider/customEndpointService";
import {
  normalizeCustomEndpointUrlForStorage,
  validateCustomEndpointReachability,
} from "@/utils/provider/customEndpointService";
import {
  buildCustomProviderName,
  isValidCustomEndpointLabel,
  normalizeCustomEndpointLabel,
  customEndpointModelName,
} from "@/utils/provider/customProviderUtils";
import { braveWebSearch } from "@/tools/restAPIs/brave/braveSearchService";
import { registerOpenRouterModelForScope } from "@/utils/provider/openrouterModelRegistry";
import { getRotationKeyCountForProvider } from "@/utils/security/keyRotation";
import { addRotationKey, purgeRotationKeysForProvider } from "@/utils/security/keyRotation";
import {
  assignPersonalCapabilityToProvider,
  getActivePersonalProviderForCapability,
} from "@/utils/provider/personalProviderHelpers";
import {
  findProviderOption,
  claimProviderModelSelection,
  findProviderOptionByActiveProvider,
  getProviderOptions,
  providerOptionActionValue,
  providerOptionCapabilityForPanel,
  providerOptionCapabilityForPersonal,
  providerOptionFallbackRefServes,
  providerOptionOffersPanelCapability,
  type ProviderOptionCapability,
  type ProviderOptionDefinition,
  type ProviderOptionScope,
} from "@/utils/provider/providerOptionRegistry";

const CAPABILITIES: readonly ProviderPanelCapability[] = [
  "text",
  "image",
  "embedding",
  "video",
  "speech",
  "transcription",
  "decision",
];

const ISO_639_1_LANGUAGE_CODES = new Set(
  `aa ab ae af ak am an ar as av ay az ba be bg bi bm bn bo br bs ca ce ch co cr cs cu
   cv cy da de dv dz ee el en eo es et eu fa ff fi fj fo fr fy ga gd gl gn gu gv ha he
   hi ho hr ht hu hy hz ia id ie ig ii ik io is it iu ja jv ka kg ki kj kk kl km kn ko
   kr ks ku kv kw ky la lb lg li ln lo lt lu lv mg mh mi mk ml mn mr ms mt my na nb nd
   ne ng nl nn no nr nv ny oc oj om or os pa pi pl ps pt qu rm rn ro ru rw sa sc sd se
   sg si sk sl sm sn so sq sr ss st su sv sw ta te tg th ti tk tl tn to tr ts tt tw ty
   ug uk ur uz ve vi vo wa wo xh yi yo za zh zu`.split(/\s+/),
);

type ProviderPanelOwner =
  | { scopeKind: "personal"; ownerId: number; state: TomoriState | null }
  | { scopeKind?: "server"; ownerId?: number; state: TomoriState };

export type LoadedProviderPanelScope = ProviderPanelOwner & {
  routeNamespace?: ProvidersRouteNamespace;
  footerCommand?: { root: string; subcommandGroup?: string; subcommand?: string };
  data: ProviderPanelScopeData;
};

export interface ProviderPanelOperationsDependencies {
  getState(discordId: string): Promise<TomoriState | null>;
  getRecordedDbError(discordId: string): { message: string; timestamp: number } | null;
  refresh(discordId: string): void | Promise<void>;
  loadSavedConfigs(serverId: number): Promise<SavedProviderConfigsReadResult>;
  loadEndpointConnections(serverId: number): Promise<CustomEndpointConnectionsReadResult>;
  loadBraveStatus(serverId: number): Promise<BraveApiKeyStatusReadResult>;
}

export type AddServerProviderResult =
  | { status: "success"; entryId: string; displayName: string; modelName?: string; updated: boolean }
  | { status: "novelai-unavailable"; descriptionKey: string }
  | {
      status:
        | "invalid-key"
        | "unsupported-provider"
        | "validation-failed"
        | "no-balance"
        | "host-restricted"
        | "vertex-config-invalid"
        | "missing-model"
        | "write-failed";
    };

export type AddServerProviderInput = ProviderPanelOwner & {
  serverDiscId: string;
  actorDiscId: string;
  provider: string;
  apiKey: string;
};

export interface AddServerProviderDependencies {
  validateElevenLabs(key: string): ReturnType<typeof validateElevenLabsApiKey>;
  validateBrave(key: string): Promise<boolean>;
  storeOptionalKey(serverId: number, serviceName: string, apiKey: string, actorDiscId: string): Promise<boolean>;
  getProvider(name: string): ReturnType<typeof ProviderFactory.getProviderByName>;
  encrypt(key: string): ReturnType<typeof encryptApiKey>;
  buildSavedConfig(
    params: Parameters<typeof buildSavedProviderConfigFromExistingOrDefaults>[0],
  ): Promise<SavedProviderConfigUpsert>;
  loadSavedConfig(serverId: number, provider: string): Promise<SavedProviderConfigRow | null>;
  upsertSavedConfig: typeof llmProviderRepo.upsertSavedProviderConfig;
  activateText: typeof activateServerTextModelFromSavedConfig;
  activateSpeechDefaults: typeof activateProviderSpeechDefaults;
  activateTranscriptionDefault: typeof activateProviderTranscriptionDefault;
  refresh(discordId: string): void | Promise<void>;
}

export type AddCustomEndpointConnectionResult =
  | { status: "success"; entryId: string; label: string }
  | { status: "unreachable"; reason: string; credentialsWithheld: boolean }
  | {
      status: "invalid-label" | "invalid-style" | "already-exists" | "label-url-conflict" | "write-failed";
    };

export type AddCustomEndpointConnectionInput = ProviderPanelOwner & {
  actorDiscId?: string;
  serverDiscId: string;
  label: string;
  endpointUrl: string;
  apiStyle: CustomEndpointApiStyle;
  authToken: string;
};

export interface AddCustomEndpointConnectionDependencies {
  validateReachability: typeof validateCustomEndpointReachability;
  upsertConnection: typeof llmProviderRepo.upsertCustomEndpointConnection;
  deleteConnections(ownerId: number, scopeKind: "server" | "personal", connectionIds: number[]): Promise<boolean>;
  loadConnections(
    ownerId: number,
    scopeKind: "server" | "personal",
    label: string,
  ): Promise<CustomEndpointConnectionRow[]>;
  encrypt(key: string): ReturnType<typeof encryptApiKey>;
  buildSavedConfig(
    params: Parameters<typeof buildSavedProviderConfigFromExistingOrDefaults>[0],
  ): Promise<SavedProviderConfigUpsert>;
  upsertSavedConfig: typeof llmProviderRepo.upsertSavedProviderConfig;
  refresh(discordId: string): void | Promise<void>;
}

export type SaveProviderModelResult =
  | { status: "speech-mode-mismatch"; mode: "clone" | "design" }
  | { status: "success"; entryId: string; codeName: string; removed?: boolean }
  | { status: "provider-denied"; denied: ProviderRequestDeniedError }
  | {
      status:
        | "invalid-text-format"
        | "invalid-model"
        | "invalid-transcription-language"
        | "credential-in-model"
        | "unsupported-capability"
        | "not-found"
        | "already-available"
        | "write-failed";
    };

export type SaveProviderModelInput = ProviderPanelOwner & {
  serverDiscId: string;
  entryId: string;
  capability: CustomEndpointCapability;
  codeName: string;
  editingModelId?: number;
  removeDecisionModel?: boolean;
  numCtx?: number | null;
  hasTools?: boolean;
  seesImages?: boolean;
  supportsStructOutput?: boolean;
  strictRoleAlternation?: boolean;
  supportsPrefixCompletion?: boolean;
  supportsAssistantPrefill?: boolean;
  verbatimToolCalling?: boolean;
  // Raw checkbox values, because only the resolved connection knows the api style that decides
  // whether inpainting was offerable in the modal at all.
  imageSupportValues?: string[];
  imagePurpose?: string;
  textRequestFormat?: string;
  imageRequestFormat?: string;
  speechVoiceMode?: string;
  speechScriptMarkup?: string;
  speechInstructValues?: string[];
  transcriptionLanguage?: string;
  workflow?: Record<string, unknown>;
};

export type EditProviderResult =
  | { status: "success"; entryId: string; changed: string[] }
  | { status: "unchanged"; entryId: string }
  | { status: "novelai-unavailable"; descriptionKey: string }
  | {
      status:
        | "invalid-key"
        | "invalid-combination"
        | "not-found"
        | "validation-failed"
        | "host-restricted"
        | "vertex-config-invalid"
        | "write-failed";
    };

type EditProviderInput = ProviderPanelOwner & {
  serverDiscId: string;
  actorDiscId: string;
  provider: string;
  apiKey: string;
  rotationKey: string;
  deleteRotationKeys: boolean;
};

export type EditEndpointResult =
  | { status: "success"; entryId: string; label: string }
  | { status: "unchanged"; entryId: string }
  | { status: "unreachable"; reason: string; credentialsWithheld: boolean }
  | { status: "invalid-label" | "not-found" | "write-failed" | "handoff-unsupported" | "token-required" };

type EditEndpointInput = ProviderPanelOwner & {
  actorDiscId?: string;
  serverDiscId: string;
  entryId: string;
  label: string;
  endpointUrl: string;
  authToken: string;
  // Left undefined when the modal omits this option, so the stored value remains untouched instead of overwriting to
  // false.
  unloadDuringComfyUi?: boolean;
};

export type RemoveProviderEntryResult =
  | { status: "success"; entryId: string; displayName: string }
  | { status: "active" | "not-found" | "write-failed" };

type RemoveProviderEntryInput = ProviderPanelOwner & {
  serverDiscId: string;
  entry: ProviderPanelEntry;
};

const defaultDependencies: ProviderPanelOperationsDependencies = {
  getState: (discordId) => getCachedTomoriState(discordId),
  getRecordedDbError: (discordId) => getRecordedDbError(discordId),
  refresh: (discordId) => invalidateTomoriStateCache(discordId),
  loadSavedConfigs: (serverId) => llmProviderRepo.loadSavedProviderConfigsResult(serverId),
  loadEndpointConnections: (serverId) => llmProviderRepo.loadCustomEndpointConnectionsForServerResult(serverId),
  loadBraveStatus: (serverId) => toolRepository.getBraveApiKeyStatusResult(serverId),
};

const braveValidationTimeoutMs = Math.max(
  1_000,
  Number.parseInt(process.env.WEB_SEARCH_TIMEOUT_MS ?? "5000", 10) || 5_000,
);

const defaultAddDependencies: AddServerProviderDependencies = {
  validateElevenLabs: (key) => validateElevenLabsApiKey(key),
  validateBrave: async (key) =>
    (await braveWebSearch({ q: "test" }, { apiKey: key, timeout: braveValidationTimeoutMs })).success,
  storeOptionalKey: storeOptApiKey,
  getProvider: (name) => ProviderFactory.getProviderByName(name),
  encrypt: (key) => encryptApiKey(key),
  buildSavedConfig: (params) => buildSavedProviderConfigFromExistingOrDefaults(params),
  loadSavedConfig: (serverId, provider) => llmProviderRepo.loadSavedProviderConfig(serverId, provider),
  upsertSavedConfig: (serverId, config, options) =>
    llmProviderRepo.upsertSavedProviderConfig(serverId, config, options),
  activateText: activateServerTextModelFromSavedConfig,
  activateSpeechDefaults: activateProviderSpeechDefaults,
  activateTranscriptionDefault: activateProviderTranscriptionDefault,
  refresh: (discordId) => invalidateTomoriStateCache(discordId),
};

const defaultAddEndpointDependencies: AddCustomEndpointConnectionDependencies = {
  validateReachability: validateCustomEndpointReachability,
  upsertConnection: (params) => llmProviderRepo.upsertCustomEndpointConnection(params),
  deleteConnections: (ownerId, scopeKind, connectionIds) =>
    scopeKind === "personal"
      ? llmProviderRepo.deleteUserCustomEndpointConnectionGroup(ownerId, connectionIds)
      : llmProviderRepo.deleteServerCustomEndpointConnectionGroup(ownerId, connectionIds),
  loadConnections: async (ownerId, scopeKind, label) => {
    const result =
      scopeKind === "personal"
        ? await llmProviderRepo.loadCustomEndpointConnectionsForUserResult(ownerId)
        : await llmProviderRepo.loadCustomEndpointConnectionsForServerResult(ownerId);
    return result.connections.filter((row) => row.label === label);
  },
  encrypt: (key) => encryptApiKey(key),
  buildSavedConfig: (params) => buildSavedProviderConfigFromExistingOrDefaults(params),
  upsertSavedConfig: (serverId, config, options) =>
    llmProviderRepo.upsertSavedProviderConfig(serverId, config, options),
  refresh: (discordId) => invalidateTomoriStateCache(discordId),
};

const CUSTOM_ENDPOINT_CAPABILITIES_BY_API_STYLE = {
  "openai-compatible": ["text", "embedding", "image"],
  "ollama-native": ["text", "embedding"],
  comfyui: ["image", "video"],
  "tts-clone": ["speech"],
  "breeze-tts-2": ["speech"],
  "openai-compatible-tts": ["speech"],
  "openai-compatible-transcription": ["transcription"],
  "parakeet-transcription": ["transcription"],
  "system-one": ["decision"],
  "openai-decisions": ["decision"],
} as const satisfies Partial<Record<CustomEndpointApiStyle, readonly CustomEndpointCapability[]>>;

function hasFallback(refs: readonly FallbackModelRef[], type: FallbackModelRef["type"], id: number): boolean {
  return refs.some((ref) => ref.type === type && ref.id === id);
}

function createModel(
  id: number | undefined,
  codeName: string,
  activeId: number | null | undefined,
  workspaceFallbacks: readonly FallbackModelRef[],
  providerFallbacks: readonly FallbackModelRef[],
  fallbackType: FallbackModelRef["type"],
  customRegistration = false,
  fallbackId = id,
  textSettings?: ProviderPanelModel["textSettings"],
  imageSettings?: ImageEndpointSupports,
): ProviderPanelModel | null {
  if (id === undefined) return null;
  const resolvedFallbackId = fallbackId ?? id;
  return {
    id,
    codeName,
    isWorkspaceActive: activeId === id,
    isWorkspaceFallback: hasFallback(workspaceFallbacks, fallbackType, resolvedFallbackId),
    isProviderFallback: hasFallback(providerFallbacks, fallbackType, resolvedFallbackId),
    isCustomRegistration: customRegistration,
    textSettings,
    imageSettings,
  };
}

type PanelSavedConfig = SavedProviderConfigRow | UserSavedProviderConfigRow;

interface PanelModelContext {
  imageRows: Map<string, DiffusionModelRow[]>;
  scope: { kind: "server" | "personal"; ownerId: number };
  state: TomoriState | null;
  activeTextId: number | null;
  activeEmbeddingId: number | null;
  activeVideoId: number | null;
  activeSpeechDesignId: number | null;
  activeSpeechCloneId: number | null;
  activeSpeechDesignModelId: number | null;
  activeSpeechCloneModelId: number | null;
  activeTranscriptionModelId: number | null;
  scopeFallbacks: readonly FallbackModelRef[];
}

function serverModelContext(state: TomoriState): PanelModelContext {
  return {
    scope: { kind: "server", ownerId: state.server_id },
    imageRows: new Map(),
    state,
    activeTextId: state.config.llm_id,
    activeEmbeddingId: state.config.embedding_model_id ?? null,
    activeVideoId: state.config.video_model_id ?? null,
    activeSpeechDesignId: state.config.speech_design_endpoint_id,
    activeSpeechCloneId: state.config.speech_clone_endpoint_id,
    activeSpeechDesignModelId: state.config.speech_design_model_id,
    activeSpeechCloneModelId: state.config.speech_clone_model_id,
    activeTranscriptionModelId: state.config.transcription_model_id,
    scopeFallbacks: state.config.fallback_model_refs ?? [],
  };
}

function personalModelContext(
  userId: number,
  configs: UserSavedProviderConfigRow[],
  fallbacks: readonly FallbackModelRef[],
  state: TomoriState | null,
): PanelModelContext {
  const text = getActivePersonalProviderForCapability(configs, "text");
  return {
    scope: { kind: "personal", ownerId: userId },
    imageRows: new Map(),
    state,
    activeTextId: text?.llm_id ?? null,
    activeEmbeddingId: getActivePersonalProviderForCapability(configs, "embedding")?.embedding_model_id ?? null,
    activeVideoId: getActivePersonalProviderForCapability(configs, "video")?.video_model_id ?? null,
    activeSpeechDesignId: null,
    activeSpeechCloneId: null,
    activeSpeechDesignModelId:
      getActivePersonalProviderForCapability(configs, "speech_design")?.speech_design_model_id ?? null,
    activeSpeechCloneModelId:
      getActivePersonalProviderForCapability(configs, "speech_clone")?.speech_clone_model_id ?? null,
    activeTranscriptionModelId:
      getActivePersonalProviderForCapability(configs, "transcription")?.transcription_model_id ?? null,
    scopeFallbacks: text ? fallbacks : [],
  };
}

function personalOptionCapabilities(savedConfig: PanelSavedConfig | null): ProviderOptionCapability[] {
  if (!savedConfig || !("enabled_capabilities" in savedConfig)) return [];
  return savedConfig.enabled_capabilities.flatMap((capability) => {
    const canonical = providerOptionCapabilityForPersonal(capability);
    return canonical ? [canonical] : [];
  });
}

function optionContextScope(context: PanelModelContext): ProviderOptionScope {
  return { kind: context.scope.kind, ownerId: context.scope.ownerId, state: context.state };
}

function optionOwnsCapability(
  option: ProviderOptionDefinition,
  savedConfig: PanelSavedConfig | null,
  context: PanelModelContext,
  capability: ProviderOptionCapability,
): boolean {
  if (context.scope.kind === "personal") {
    return personalOptionCapabilities(savedConfig).includes(capability);
  }
  return option.selection.owns?.(optionContextScope(context), capability) ?? false;
}

async function buildCuratedCapabilities(
  provider: string,
  savedConfig: PanelSavedConfig | null,
  context: PanelModelContext,
): Promise<ProviderPanelCapabilitySection[]> {
  const option = findProviderOption(provider);
  const catalogProvider = option?.catalogProvider ?? provider;
  const owns = (capability: ProviderOptionCapability) => {
    if (context.scope.kind === "personal") return personalOptionCapabilities(savedConfig).includes(capability);
    if (option) return optionOwnsCapability(option, savedConfig, context, capability);
    return !findProviderOptionByActiveProvider(provider, optionContextScope(context), capability);
  };
  const [textRows, imageRows, embeddingRows, videoRows, decisionRows, speechRows, transcriptionRows] =
    await Promise.all([
      llmModelRepo.loadAvailableModelsForProvider(catalogProvider, false, context.scope),
      context.imageRows.get(catalogProvider) ??
        llmModelRepo.loadAvailableDiffusionModels(catalogProvider, false, context.scope),
      llmModelRepo.loadAvailableEmbeddingModels(catalogProvider, false, context.scope),
      llmModelRepo.loadAvailableVideoGenerationModels(catalogProvider, false, context.scope),
      context.scope.kind === "personal"
        ? Promise.resolve([])
        : llmModelRepo.loadAvailableDecisionModels(catalogProvider, false, context.scope),
      llmModelRepo.loadAvailableSpeechModels(catalogProvider, context.scope),
      option ? Promise.resolve([]) : llmModelRepo.loadAvailableTranscriptionModels(provider, context.scope),
    ]);
  context.imageRows.set(catalogProvider, imageRows ?? []);
  const workspaceFallbacks = context.scopeFallbacks.filter((ref) => providerOptionFallbackRefServes(ref, provider));
  const providerFallbacks = (
    savedConfig && "fallback_model_refs" in savedConfig ? (savedConfig.fallback_model_refs ?? []) : []
  ).filter((ref) => providerOptionFallbackRefServes(ref, provider));
  const activeTextId = owns("text") ? context.activeTextId : null;
  const activeEmbeddingId = owns("embedding") ? context.activeEmbeddingId : null;
  const activeVideoId = owns("video") ? context.activeVideoId : null;
  const activeSpeechDesignModelId = owns("speech-design") ? context.activeSpeechDesignModelId : null;
  const activeSpeechCloneModelId = owns("speech-clone") ? context.activeSpeechCloneModelId : null;

  const modelsByCapability: Record<
    "text" | "image" | "embedding" | "video" | "decision" | "speech" | "transcription",
    ProviderPanelModel[]
  > = {
    transcription: transcriptionRows.map((row) => ({
      id: row.transcription_model_id,
      codeName: row.codename,
      isWorkspaceActive: row.transcription_model_id === context.activeTranscriptionModelId,
      isWorkspaceFallback: false,
      isProviderFallback: false,
      isCustomRegistration: row.is_scoped_registration,
    })),
    speech: speechRows.map((row) => ({
      id: row.speech_model_id,
      codeName: row.codename,
      isWorkspaceActive:
        row.speech_model_id === activeSpeechDesignModelId || row.speech_model_id === activeSpeechCloneModelId,
      isWorkspaceFallback: false,
      isProviderFallback: false,
      isCustomRegistration: row.is_scoped_registration,
      speechActiveModes: [
        ...(row.speech_model_id === activeSpeechDesignModelId ? ["design" as const] : []),
        ...(row.speech_model_id === activeSpeechCloneModelId ? ["clone" as const] : []),
      ],
      speechSettings: {
        voiceMode: row.voice_mode === "design" ? "voice-design" : row.voice_mode,
        scriptMarkup: speechModelScriptMarkup(row),
        supportsInstruct: row.voice_mode !== "clone" || resolveVoiceSourceCapabilities(row).cloneInstructionsAvailable,
      },
    })),
    decision: decisionRows.map((row) => ({
      id: row.decision_model_id,
      codeName: row.codename,
      isWorkspaceActive: false,
      isWorkspaceFallback: false,
      isProviderFallback: false,
      isCustomRegistration: row.is_scoped_registration,
      decisionSettings: { inputTokenLimit: row.input_token_limit },
    })),
    text: (textRows ?? []).flatMap((row) => {
      const model = createModel(
        row.llm_id,
        row.llm_codename,
        activeTextId,
        workspaceFallbacks,
        providerFallbacks,
        "llm",
        row.is_scoped_registration,
        row.llm_id,
        {
          numCtx: null,
          hasTools: row.has_tools,
          seesImages: row.sees_images,
          supportsStructOutput: row.supports_structoutput,
          strictRoleAlternation: row.strict_role_alternation,
          supportsPrefixCompletion: row.supports_prefix_completion,
          supportsAssistantPrefill: row.supports_assistant_prefill,
          verbatimToolCalling: row.verbatim_tool_calling,
        },
      );
      return model ? [model] : [];
    }),
    image: (imageRows ?? []).flatMap((row) => {
      const model = createModel(
        row.diffusion_model_id,
        row.codename,
        null,
        [],
        [],
        "llm",
        row.is_scoped_registration,
        row.diffusion_model_id,
        undefined,
        resolveCuratedImageSupports(catalogProvider, row) ?? undefined,
      );
      return model ? [model] : [];
    }),
    embedding: (embeddingRows ?? []).flatMap((row) => {
      const model = createModel(
        row.embedding_model_id,
        row.codename,
        activeEmbeddingId,
        [],
        [],
        "llm",
        row.is_scoped_registration,
      );
      return model ? [model] : [];
    }),
    video: (videoRows ?? []).flatMap((row) => {
      const model = createModel(
        row.video_model_id,
        row.codename,
        activeVideoId,
        [],
        [],
        "llm",
        row.is_scoped_registration,
      );
      return model ? [model] : [];
    }),
  };

  const speechOnly = !getStaticProviderInfo(catalogProvider);
  return CAPABILITIES.map((capability) => {
    if (
      (capability === "speech" && speechRows.length === 0) ||
      (capability === "transcription" && transcriptionRows.length === 0) ||
      (speechOnly && capability !== "speech" && capability !== "transcription") ||
      (capability === "decision" &&
        (context.scope.kind === "personal" || !getStaticProviderInfo(catalogProvider)?.featureSupport.decisions)) ||
      (option && !providerOptionOffersPanelCapability(option, capability))
    ) {
      return { capability, availability: "unavailable", models: [] };
    }
    return { capability, availability: "available", models: modelsByCapability[capability] };
  });
}

function buildEndpointCapabilities(
  connections: readonly CustomEndpointConnectionRow[],
  endpoints: readonly CustomEndpointRow[],
  savedConfigs: ReadonlyMap<string, PanelSavedConfig>,
  context: PanelModelContext,
): ProviderPanelCapabilitySection[] {
  const connectionIds = new Set(connections.map((connection) => connection.connection_id));
  const workspaceFallbacks = context.scopeFallbacks;

  return CAPABILITIES.map((capability) => {
    const capabilityConnections = connections.filter((connection) => connection.capability === capability);
    // Missing capability connections cannot host models (registerEndpointModel rejects them), so mark unavailable.
    if (capabilityConnections.length === 0 || (context.scope.kind === "personal" && capability === "decision")) {
      return { capability, availability: "unavailable", models: [] };
    }

    const models = endpoints
      .filter((endpoint) => connectionIds.has(endpoint.connection_id) && endpoint.capability === capability)
      .flatMap((endpoint) => {
        if (endpoint.custom_endpoint_id === undefined) return [];
        const savedConfig = savedConfigs.get(`custom:${endpoint.connection_id}`);
        const providerFallbacks =
          savedConfig && "fallback_model_refs" in savedConfig ? (savedConfig.fallback_model_refs ?? []) : [];
        const activeId =
          capability === "text"
            ? context.activeTextId
            : capability === "image"
              ? null
              : capability === "embedding"
                ? context.activeEmbeddingId
                : capability === "video"
                  ? context.activeVideoId
                  : capability === "speech"
                    ? endpoint.custom_endpoint_id === context.activeSpeechDesignId ||
                      endpoint.custom_endpoint_id === context.activeSpeechCloneId
                      ? endpoint.custom_endpoint_id
                      : null
                    : endpoint.is_default
                      ? endpoint.custom_endpoint_id
                      : null;
        const identityId =
          capability === "speech" || capability === "transcription"
            ? endpoint.custom_endpoint_id
            : (endpoint.model_ref_id ?? endpoint.custom_endpoint_id);
        const model = createModel(
          identityId,
          customEndpointModelName(endpoint) ?? endpoint.label,
          activeId,
          capability === "text" ? workspaceFallbacks : [],
          capability === "text" ? providerFallbacks : [],
          "custom_endpoint",
          true,
          endpoint.custom_endpoint_id,
          capability === "text"
            ? {
                numCtx: endpoint.num_ctx ?? null,
                hasTools: endpoint.has_tools,
                seesImages: endpoint.sees_images,
                supportsStructOutput: endpoint.supports_structoutput,
                strictRoleAlternation: endpoint.strict_role_alternation,
                supportsPrefixCompletion: endpoint.supports_prefix_completion,
                supportsAssistantPrefill: endpoint.supports_assistant_prefill,
                verbatimToolCalling: endpoint.verbatim_tool_calling,
              }
            : undefined,
          capability === "image" ? readImageEndpointSupports(endpoint) : undefined,
        );
        if (!model) return [];
        if (capability === "text" && endpoint.api_style === "openai-compatible") {
          model.textRequestFormat = readTextRequestFormat(endpoint);
        }
        if (capability === "image" && endpoint.api_style === "openai-compatible") {
          model.imageRequestFormat = readImageRequestFormat(endpoint);
        }
        if (capability === "speech" || capability === "transcription") {
          model.usesEndpointDefaultModel = !customEndpointModelName(endpoint);
        }
        if (capability === "transcription") {
          model.isWorkspaceActive = endpoint.is_default;
          const language = endpoint.extra_config.language;
          if (
            endpoint.api_style === "openai-compatible-transcription" &&
            typeof language === "string" &&
            ISO_639_1_LANGUAGE_CODES.has(language)
          ) {
            model.transcriptionLanguage = language;
          }
        }
        if (capability === "speech") {
          model.speechActiveModes = [
            ...(endpoint.custom_endpoint_id === context.activeSpeechDesignId ? ["design" as const] : []),
            ...(endpoint.custom_endpoint_id === context.activeSpeechCloneId ? ["clone" as const] : []),
          ];
          model.isWorkspaceActive = model.speechActiveModes.length > 0;
        }
        if (capability === "decision") {
          model.isWorkspaceActive = false;
          model.decisionSettings = { inputTokenLimit: endpoint.num_ctx ?? 0 };
        }
        if (capability === "speech") {
          model.speechSettings = readSpeechEndpointSettings(endpoint);
        }
        return [model];
      });

    return { capability, availability: "available", models, apiStyle: capabilityConnections[0]?.api_style };
  });
}

function newestDate(values: Array<Date | undefined>): Date | null {
  const timestamps = values.flatMap((value) => (value ? [value.getTime()] : []));
  return timestamps.length > 0 ? new Date(Math.max(...timestamps)) : null;
}

function buildEndpointEntries(
  connections: readonly CustomEndpointConnectionRow[],
  endpoints: readonly CustomEndpointRow[],
  savedConfigs: ReadonlyMap<string, PanelSavedConfig>,
  context: PanelModelContext,
): EndpointProviderPanelEntry[] {
  const groups = new Map<string, CustomEndpointConnectionRow[]>();
  for (const connection of connections) {
    const group = groups.get(connection.label) ?? [];
    group.push(connection);
    groups.set(connection.label, group);
  }

  return [...groups.values()].map((group) => {
    const sortedConnections = [...group].sort((left, right) => left.connection_id - right.connection_id);
    const connectionIds = sortedConnections.map((connection) => connection.connection_id);
    const representativeId = connectionIds[0] as number;
    return {
      id: `endpoint:${representativeId}`,
      kind: "endpoint",
      credentialMissing: sortedConnections.some(
        (connection) =>
          connection.requires_auth && !savedConfigs.get(buildCustomProviderName(connection.connection_id))?.api_key,
      ),
      displayName: sortedConnections[0]?.label ?? `Endpoint ${representativeId}`,
      savedAt: newestDate(sortedConnections.map((connection) => connection.updated_at ?? connection.created_at)),
      connectionIds,
      connectionDetails: sortedConnections.map((connection) => ({
        connectionId: connection.connection_id,
        endpointUrl: connection.endpoint_url,
        apiStyle: connection.api_style,
        capability: connection.capability,
        vramHandoff: connection.behavior?.vram_handoff ?? null,
      })),
      capabilities: buildEndpointCapabilities(sortedConnections, endpoints, savedConfigs, context),
    };
  });
}

async function applyImagePreferences(
  entries: ProviderPanelEntry[],
  { scope, imageRows }: PanelModelContext,
  configs: readonly PanelSavedConfig[],
) {
  const groups = entries.flatMap((entry) => {
    if (entry.kind === "brave") return [];
    const models = entry.capabilities.find((section) => section.capability === "image")?.models;
    if (!models?.length) return [];
    const provider =
      entry.kind === "provider"
        ? entry.provider
        : entry.connectionDetails.find((connection) => connection.capability === "image")?.connectionId;
    if (!provider) return [];
    return [{ provider: typeof provider === "number" ? buildCustomProviderName(provider) : provider, models }];
  });
  if (!groups.length) return [];
  const rows = await imageModelRepo.list(scope);
  const preferences = new Map(rows.map((row) => [`${row.provider}:${row.modelId}`, row]));
  for (const { provider, models } of groups) {
    for (const model of models) {
      const preference = preferences.get(`${provider}:${model.id}`);
      model.isWorkspaceActive = preference?.enabled ?? false;
      model.imagePurpose = preference?.purpose ?? undefined;
    }
  }
  return loadImageModelOptions(scope, false, { preferences: rows, configs, imageRows });
}

function resolveInitialEntryId(
  entries: readonly ProviderPanelEntry[],
  state: TomoriState,
  optionTextOwner?: string,
): string | null {
  const activeProvider = optionTextOwner ?? state.llm.llm_provider.toLowerCase();
  const customProvider = parseCustomProvider(activeProvider);
  const activeEntry = customProvider
    ? entries.find((entry) => entry.kind === "endpoint" && entry.connectionIds.includes(customProvider.connectionId))
    : entries.find((entry) => entry.kind === "provider" && entry.provider === activeProvider);
  if (activeEntry) return activeEntry.id;

  const newest = [...entries].sort(
    (left, right) => (right.savedAt?.getTime() ?? 0) - (left.savedAt?.getTime() ?? 0),
  )[0];
  return newest?.id ?? null;
}

interface ProviderOptionPanelEntries {
  entries: ProviderPanelEntry[];
  optionActions: ProviderPanelOptionAction[];
  textOwner?: string;
}

async function loadProviderOptionPanelEntries(
  scope: ProviderOptionScope,
  context: PanelModelContext,
  configs: readonly PanelSavedConfig[],
): Promise<ProviderOptionPanelEntries> {
  const entries: ProviderPanelEntry[] = [];
  const optionActions: ProviderPanelOptionAction[] = [];
  let textOwner: string | undefined;
  for (const option of getProviderOptions()) {
    const availability = await option.availability(scope);
    if (!availability.eligible) continue;
    const selection = await option.selection.load(scope);
    if (!selection) {
      optionActions.push({
        value: providerOptionActionValue(option),
        labelKey: option.copy.addActionLabelKey,
        descriptionKey: option.copy.addActionDescriptionKeys[scope.kind],
      });
      continue;
    }
    if (option.selection.owns?.(scope, "text")) textOwner = option.value;
    const saved = configs.find((config) => config.provider.toLowerCase() === option.value) ?? null;
    entries.push({
      id: `provider:${option.value}`,
      kind: "provider",
      provider: option.value,
      rotationKeyCount: 0,
      displayName: option.value,
      copyKey: option.copy.labelKey,
      savedAt: selection.savedAt,
      capabilities: await buildCuratedCapabilities(option.value, saved, context),
      optionData: selection.data,
    });
  }
  return { entries, optionActions, textOwner };
}

export async function loadServerProviderPanelScope(
  discordId: string,
  forceRefresh = false,
  dependencies: ProviderPanelOperationsDependencies = defaultDependencies,
): Promise<LoadedProviderPanelScope | null> {
  if (forceRefresh) await dependencies.refresh(discordId);
  const state = await dependencies.getState(discordId);
  if (!state) return null;

  const [savedResult, endpointResult, braveResult] = await Promise.all([
    dependencies.loadSavedConfigs(state.server_id),
    dependencies.loadEndpointConnections(state.server_id),
    dependencies.loadBraveStatus(state.server_id),
  ]);

  const readUnavailable =
    savedResult.status === "unavailable" ||
    endpointResult.status === "unavailable" ||
    braveResult.status === "unavailable";
  if (readUnavailable) {
    return { state, data: { readStatus: "unavailable", entries: [], initialEntryId: null } };
  }

  const savedConfigMap = new Map(savedResult.configs.map((config) => [config.provider.toLowerCase(), config]));
  const modelContext = serverModelContext(state);
  const optionEntries = await loadProviderOptionPanelEntries(
    { kind: "server", ownerId: state.server_id, discordId, state },
    modelContext,
    savedResult.configs,
  );
  const curatedEntries = await Promise.all(
    savedResult.configs
      .filter((config) => !parseCustomProvider(config.provider) && !findProviderOption(config.provider))
      .map(async (config): Promise<ProviderPanelEntry> => {
        const provider = config.provider.toLowerCase();
        const [capabilities, rotationKeyCount] = await Promise.all([
          buildCuratedCapabilities(provider, config, modelContext),
          getRotationKeyCountForProvider(state.server_id, provider),
        ]);
        return {
          id: `provider:${provider}`,
          kind: "provider",
          provider,
          rotationKeyCount,
          credentialMissing: !config.api_key,
          displayName: getProviderDisplayName(provider),
          savedAt: config.updated_at ?? config.saved_at ?? null,
          capabilities,
        };
      }),
  );
  const endpointEntries = buildEndpointEntries(
    endpointResult.connections,
    endpointResult.endpoints,
    savedConfigMap,
    modelContext,
  );
  const braveEntry: ProviderPanelEntry[] = braveResult.configured
    ? [{ id: "brave", kind: "brave", displayName: "Brave Search", savedAt: null }]
    : [];
  const entries = [...optionEntries.entries, ...curatedEntries, ...endpointEntries, ...braveEntry].sort((left, right) =>
    left.displayName.localeCompare(right.displayName),
  );
  const imageModels = await applyImagePreferences(entries, modelContext, savedResult.configs);

  return {
    state,
    scopeKind: "server",
    ownerId: state.server_id,
    data: {
      readStatus: dependencies.getRecordedDbError(discordId) ? "stale" : "fresh",
      entries,
      initialEntryId: resolveInitialEntryId(entries, state, optionEntries.textOwner),
      optionActions: optionEntries.optionActions,
      imageModels,
    },
  };
}

function resolvePersonalInitialEntryId(
  entries: readonly ProviderPanelEntry[],
  configs: UserSavedProviderConfigRow[],
): string | null {
  const activeProvider = getActivePersonalProviderForCapability(configs, "text")?.provider.toLowerCase();
  const customProvider = activeProvider ? parseCustomProvider(activeProvider) : null;
  const activeEntry = customProvider
    ? entries.find((entry) => entry.kind === "endpoint" && entry.connectionIds.includes(customProvider.connectionId))
    : entries.find((entry) => entry.kind === "provider" && entry.provider === activeProvider);
  if (activeEntry) return activeEntry.id;
  return (
    [...entries].sort((left, right) => (right.savedAt?.getTime() ?? 0) - (left.savedAt?.getTime() ?? 0))[0]?.id ?? null
  );
}

async function loadPersonalProviderPanelScope(
  userDiscId: string,
  contextDiscordId: string,
): Promise<LoadedProviderPanelScope | null> {
  const [state, user] = await Promise.all([getCachedTomoriState(contextDiscordId), getCachedUserRow(userDiscId)]);
  const userId = user?.user_id;
  if (!userId) return null;

  const [savedResult, endpointResult, fallbackSettings] = await Promise.all([
    llmProviderRepo.loadUserSavedProviderConfigsResult(userId),
    llmProviderRepo.loadCustomEndpointConnectionsForUserResult(userId),
    llmProviderRepo.loadPersonalFallbackSettings(userId).catch(() => null),
  ]);
  if (savedResult.status === "unavailable" || endpointResult.status === "unavailable" || !fallbackSettings) {
    return {
      state,
      scopeKind: "personal",
      ownerId: userId,
      routeNamespace: PERSONAL_PROVIDERS_ROUTE_NAMESPACE,
      footerCommand: { root: "personal", subcommandGroup: "provider", subcommand: "model-text" },
      data: { readStatus: "unavailable", entries: [], initialEntryId: null },
    };
  }

  const modelContext = personalModelContext(userId, savedResult.configs, fallbackSettings.fallback_model_refs, state);
  const savedConfigMap = new Map(savedResult.configs.map((config) => [config.provider.toLowerCase(), config]));
  const optionEntries = await loadProviderOptionPanelEntries(
    { kind: "personal", ownerId: userId, discordId: userDiscId, state },
    modelContext,
    savedResult.configs,
  );
  const curatedEntries = await Promise.all(
    savedResult.configs
      .filter((config) => !parseCustomProvider(config.provider) && !findProviderOption(config.provider))
      .map(async (config): Promise<ProviderPanelEntry> => {
        const provider = config.provider.toLowerCase();
        return {
          id: `provider:${provider}`,
          kind: "provider",
          provider,
          rotationKeyCount: 0,
          credentialMissing: !config.api_key,
          displayName: getProviderDisplayName(provider),
          savedAt: config.updated_at ?? config.saved_at ?? null,
          capabilities: await buildCuratedCapabilities(provider, config, modelContext),
        };
      }),
  );
  const endpointEntries = buildEndpointEntries(
    endpointResult.connections,
    endpointResult.endpoints,
    savedConfigMap,
    modelContext,
  );
  const entries = [...optionEntries.entries, ...curatedEntries, ...endpointEntries].sort((left, right) =>
    left.displayName.localeCompare(right.displayName),
  );
  const imageModels = await applyImagePreferences(entries, modelContext, savedResult.configs);
  return {
    state,
    scopeKind: "personal",
    ownerId: userId,
    routeNamespace: PERSONAL_PROVIDERS_ROUTE_NAMESPACE,
    footerCommand: { root: "personal", subcommandGroup: "provider", subcommand: "model-text" },
    data: {
      readStatus: "fresh",
      entries,
      initialEntryId: resolvePersonalInitialEntryId(entries, savedResult.configs),
      optionActions: optionEntries.optionActions,
      imageModels,
    },
  };
}

export type KeyRejectionStatus = "validation-failed" | "no-balance" | "host-restricted" | "vertex-config-invalid";

export function rejectedKeyStatus(validation: ApiKeyValidationResult): KeyRejectionStatus {
  if (validation.error?.code === VERTEX_OWNER_NOT_ALLOWED_CODE) return "host-restricted";
  if (validation.error?.code === VERTEX_CONFIG_ERROR_CODE) return "vertex-config-invalid";
  return validation.error && isAccountBalanceExhaustedError(validation.error) ? "no-balance" : "validation-failed";
}

async function addElevenLabsProvider(
  input: Extract<AddServerProviderInput, { scopeKind?: "server" }>,
  dependencies: AddServerProviderDependencies,
): Promise<AddServerProviderResult> {
  if (!(await dependencies.validateElevenLabs(input.apiKey)).success) {
    return { status: "validation-failed" };
  }

  const serverId = input.state.server_id;
  const existingConfig = await dependencies.loadSavedConfig(serverId, ELEVENLABS_SERVICE_NAME);
  const encryption = await dependencies.encrypt(input.apiKey);
  const savedConfig = await dependencies.buildSavedConfig({
    serverId,
    provider: ELEVENLABS_SERVICE_NAME,
    apiKey: encryption.encrypted,
    keyVersion: encryption.version,
    baseConfig: input.state?.config,
    existingConfig,
  });
  if (!(await dependencies.upsertSavedConfig(serverId, savedConfig, { actorDiscId: input.actorDiscId })))
    return { status: "write-failed" };
  const scope = { kind: "server" as const, ownerId: serverId };
  // Replacing a live key keeps the owner's Clone choice, so only a missing or expired key takes the default.
  if (
    (!existingConfig?.api_key && !(await dependencies.activateSpeechDefaults(scope, ELEVENLABS_SERVICE_NAME))) ||
    !(await dependencies.activateTranscriptionDefault(scope, ELEVENLABS_SERVICE_NAME))
  ) {
    return { status: "write-failed" };
  }

  await dependencies.refresh(input.serverDiscId);
  return {
    status: "success",
    entryId: `provider:${ELEVENLABS_SERVICE_NAME}`,
    displayName: getProviderDisplayName(ELEVENLABS_SERVICE_NAME),
    updated: existingConfig !== null,
  };
}

async function addPersonalElevenLabsProvider(userId: number, apiKey: string): Promise<AddServerProviderResult> {
  if (!(await validateElevenLabsApiKey(apiKey)).success) return { status: "validation-failed" };
  const existingConfig = await llmProviderRepo.loadUserSavedProviderConfig(userId, ELEVENLABS_SERVICE_NAME);
  const encryption = await encryptApiKey(apiKey);
  const savedConfig = await buildUserSavedProviderConfigFromExistingOrDefaults({
    userId,
    provider: ELEVENLABS_SERVICE_NAME,
    apiKey: encryption.encrypted,
    keyVersion: encryption.version,
    existingConfig,
  });
  if (!(await llmProviderRepo.upsertUserSavedProviderConfig(userId, savedConfig))) return { status: "write-failed" };
  const scope = { kind: "personal" as const, ownerId: userId };
  if (
    (!existingConfig?.api_key && !(await activateProviderSpeechDefaults(scope, ELEVENLABS_SERVICE_NAME))) ||
    !(await activateProviderTranscriptionDefault(scope, ELEVENLABS_SERVICE_NAME))
  ) {
    return { status: "write-failed" };
  }
  return {
    status: "success",
    entryId: `provider:${ELEVENLABS_SERVICE_NAME}`,
    displayName: getProviderDisplayName(ELEVENLABS_SERVICE_NAME),
    updated: existingConfig !== null,
  };
}

async function addBraveProvider(
  input: Extract<AddServerProviderInput, { scopeKind?: "server" }>,
  dependencies: AddServerProviderDependencies,
): Promise<AddServerProviderResult> {
  if (!(await dependencies.validateBrave(input.apiKey))) return { status: "validation-failed" };
  if (!(await dependencies.storeOptionalKey(input.state.server_id, "brave-search", input.apiKey, input.actorDiscId))) {
    return { status: "write-failed" };
  }
  await dependencies.refresh(input.serverDiscId);
  return { status: "success", entryId: "brave", displayName: "Brave Search", updated: false };
}

async function addCuratedProvider(
  input: Extract<AddServerProviderInput, { scopeKind?: "server" }>,
  provider: string,
  dependencies: AddServerProviderDependencies,
): Promise<AddServerProviderResult> {
  if (!getStaticProviderInfo(provider) || provider === "custom") return { status: "unsupported-provider" };

  let providerInstance: Awaited<ReturnType<typeof ProviderFactory.getProviderByName>>;
  try {
    providerInstance = await dependencies.getProvider(provider);
  } catch (error) {
    // Log construction failures because the server actor receives unsupported-provider.
    log.error("Provider could not be constructed while adding a server provider", error as Error, {
      errorType: "ProviderPanelOperationFailed",
      metadata: { operation: "addCuratedProvider", provider },
    });
    return { status: "unsupported-provider" };
  }
  const validation = await providerInstance.validateApiKey(input.apiKey, input.serverDiscId);
  if (!validation.valid) return { status: rejectedKeyStatus(validation) };

  const existingConfig = await dependencies.loadSavedConfig(input.state.server_id, provider);
  const encryption = await dependencies.encrypt(input.apiKey);
  const savedConfig = await dependencies.buildSavedConfig({
    serverId: input.state.server_id,
    provider,
    apiKey: encryption.encrypted,
    keyVersion: encryption.version,
    baseConfig: input.state?.config,
    existingConfig,
  });
  const accessError = await novelAISavedModelAccessError(
    provider,
    [savedConfig.llm_id, input.state.llm.llm_provider === provider ? input.state.llm.llm_id : null],
    input.apiKey,
  );
  if (accessError) return { status: "novelai-unavailable", descriptionKey: accessError };
  if (!(await dependencies.upsertSavedConfig(input.state.server_id, savedConfig, { actorDiscId: input.actorDiscId }))) {
    return { status: "write-failed" };
  }

  const activation = await dependencies.activateText({
    serverDiscId: input.serverDiscId,
    tomoriState: input.state,
    savedConfig,
  });
  if (activation.status === "missing_model") return { status: "missing-model" };
  if (activation.status !== "activated") return { status: "write-failed" };
  const serverScope = { kind: "server" as const, ownerId: input.state.server_id };
  if (
    !(await dependencies.activateSpeechDefaults(serverScope, provider)) ||
    !(await dependencies.activateTranscriptionDefault(serverScope, provider))
  ) {
    return { status: "write-failed" };
  }

  return {
    status: "success",
    entryId: `provider:${provider}`,
    displayName: getProviderDisplayName(provider),
    modelName: activation.modelName,
    updated: existingConfig !== null,
  };
}

async function addPersonalProvider(
  input: Extract<AddServerProviderInput, { scopeKind: "personal" }>,
): Promise<AddServerProviderResult> {
  const userId = input.ownerId;
  const provider = input.provider.trim().toLowerCase();
  const apiKey = input.apiKey.trim();
  if (apiKey.length < 10) return { status: "invalid-key" };
  if (provider === "brave") return { status: "unsupported-provider" };
  if (provider === ELEVENLABS_SERVICE_NAME) return await addPersonalElevenLabsProvider(userId, apiKey);
  if (!getStaticProviderInfo(provider) || provider === "custom") return { status: "unsupported-provider" };
  let instance: Awaited<ReturnType<typeof ProviderFactory.getProviderByName>>;
  try {
    instance = await ProviderFactory.getProviderByName(provider);
  } catch (error) {
    // Log load failures here because personal callers only see unsupported-provider.
    log.error("Provider could not be constructed while adding a personal provider", error as Error, {
      errorType: "ProviderPanelOperationFailed",
      metadata: { operation: "addPersonalProvider", provider },
    });
    return { status: "unsupported-provider" };
  }
  const validation = await instance.validateApiKey(apiKey, input.actorDiscId);
  if (!validation.valid) return { status: rejectedKeyStatus(validation) };
  const existingConfig = await llmProviderRepo.loadUserSavedProviderConfig(userId, provider);
  const encryption = await encryptApiKey(apiKey);
  const savedConfig = await buildUserSavedProviderConfigFromExistingOrDefaults({
    userId,
    provider,
    apiKey: encryption.encrypted,
    keyVersion: encryption.version,
    baseConfig: input.state?.config,
    existingConfig,
  });
  const accessError = await novelAISavedModelAccessError(provider, [savedConfig.llm_id], apiKey);
  if (accessError) return { status: "novelai-unavailable", descriptionKey: accessError };
  if (!(await llmProviderRepo.upsertUserSavedProviderConfig(userId, savedConfig))) {
    return { status: "write-failed" };
  }
  const activation = await activatePersonalProviderTextModel({ userId, provider, llmId: savedConfig.llm_id });
  if (activation.status === "missing_model") return { status: "missing-model" };
  if (activation.status !== "activated") return { status: "write-failed" };
  const personalScope = { kind: "personal" as const, ownerId: userId };
  if (
    !(await activateProviderSpeechDefaults(personalScope, provider)) ||
    !(await activateProviderTranscriptionDefault(personalScope, provider))
  ) {
    return { status: "write-failed" };
  }

  return {
    status: "success",
    entryId: `provider:${provider}`,
    displayName: getProviderDisplayName(provider),
    modelName: activation.modelName,
    updated: existingConfig !== null,
  };
}

export async function addServerProvider(
  input: AddServerProviderInput,
  dependencies: AddServerProviderDependencies = defaultAddDependencies,
): Promise<AddServerProviderResult> {
  if (input.scopeKind === "personal") return await addPersonalProvider(input);
  const provider = input.provider.trim().toLowerCase();
  const apiKey = input.apiKey.trim();
  if (apiKey.length < 10) return { status: "invalid-key" };
  if (provider === "elevenlabs") return await addElevenLabsProvider({ ...input, apiKey }, dependencies);
  if (provider === "brave") return await addBraveProvider({ ...input, apiKey }, dependencies);
  return await addCuratedProvider({ ...input, apiKey }, provider, dependencies);
}

export async function addCustomEndpointConnection(
  input: AddCustomEndpointConnectionInput,
  dependencies: AddCustomEndpointConnectionDependencies = defaultAddEndpointDependencies,
): Promise<AddCustomEndpointConnectionResult> {
  const label = normalizeCustomEndpointLabel(input.label);
  const endpointUrl = normalizeCustomEndpointUrlForStorage(input.apiStyle, input.endpointUrl);
  const authToken = input.authToken.trim();
  if (!isValidCustomEndpointLabel(label)) return { status: "invalid-label" };
  const capabilities = CUSTOM_ENDPOINT_CAPABILITIES_BY_API_STYLE[
    input.apiStyle as keyof typeof CUSTOM_ENDPOINT_CAPABILITIES_BY_API_STYLE
  ] as readonly CustomEndpointCapability[] | undefined;
  const personal = input.scopeKind === "personal";
  if (!capabilities || (personal && capabilities.includes("decision"))) return { status: "invalid-style" };

  const ownerId = personal ? input.ownerId : input.state.server_id;
  const scopeKind = personal ? "personal" : "server";
  const existingConnections = await dependencies.loadConnections(ownerId, scopeKind, label);
  if (existingConnections.some((row) => row.endpoint_url.replace(/\/+$/, "") !== endpointUrl)) {
    return { status: "label-url-conflict" };
  }
  if (existingConnections.length > 0) return { status: "already-exists" };

  const reachable = await dependencies.validateReachability({
    apiStyle: input.apiStyle,
    endpointUrl,
    apiKey: authToken || null,
  });
  if (!reachable.ok) {
    // An expected refusal: the receipt's `panel_failure` metric counts it, and the raw reason is
    // trace for whoever runs the endpoint, since the receipt shows only the safe subset.
    log.warn(`Custom endpoint add failed reachability (${input.apiStyle}): ${reachable.reason.slice(0, 200)}`);
    return {
      status: "unreachable",
      reason: reachable.reason,
      credentialsWithheld: reachable.credentialsWithheld === true,
    };
  }

  const createdConnectionIds: number[] = [];
  try {
    const encryption = authToken ? await dependencies.encrypt(authToken) : { encrypted: null, version: 1 };
    for (const capability of capabilities) {
      const connectionId = await dependencies.upsertConnection({
        ...(personal ? { userId: ownerId } : { serverId: input.state.server_id }),
        label,
        capability,
        apiStyle: input.apiStyle,
        endpointUrl,
        requiresAuth: authToken.length > 0,
        speechDiscovery: reachable.speech,
      });
      if (!connectionId) throw new Error("Custom endpoint capability connection could not be saved");
      createdConnectionIds.push(connectionId);

      const provider = buildCustomProviderName(connectionId);
      const savedConfig = personal
        ? await buildUserSavedProviderConfigFromExistingOrDefaults({
            userId: ownerId,
            provider,
            apiKey: encryption.encrypted,
            keyVersion: encryption.version,
            baseConfig: input.state?.config,
          })
        : await dependencies.buildSavedConfig({
            serverId: input.state.server_id,
            provider,
            apiKey: encryption.encrypted,
            keyVersion: encryption.version,
            baseConfig: input.state?.config,
          });
      const upserted = personal
        ? await llmProviderRepo.upsertUserSavedProviderConfig(ownerId, savedConfig as UserSavedProviderConfigUpsert)
        : await dependencies.upsertSavedConfig(input.state.server_id, savedConfig as SavedProviderConfigUpsert, {
            actorDiscId: input.actorDiscId,
          });
      if (!upserted) throw new Error("Custom endpoint credential snapshot could not be saved");
    }
  } catch (error) {
    // Log before rolling back connections so a failed write stays distinguishable from a validation refusal.
    log.error("Custom endpoint connection could not be saved; rolled back created connections", error, {
      errorType: "CustomEndpointWriteFailed",
      metadata: {
        serverDiscId: input.serverDiscId,
        scopeKind,
        label,
        capabilityCount: capabilities.length,
        createdConnectionCount: createdConnectionIds.length,
      },
    });
    if (createdConnectionIds.length > 0) {
      await dependencies.deleteConnections(ownerId, scopeKind, createdConnectionIds);
    }
    return { status: "write-failed" };
  }
  if (!personal) await dependencies.refresh(input.serverDiscId);
  const representativeId = createdConnectionIds[0];
  return representativeId
    ? { status: "success", entryId: `endpoint:${representativeId}`, label }
    : { status: "write-failed" };
}

async function saveImagePurpose(input: SaveProviderModelInput, provider: string, modelId: number) {
  if (!input.imagePurpose) return false;
  const scope =
    input.scopeKind === "personal"
      ? { kind: "personal" as const, ownerId: input.ownerId }
      : { kind: "server" as const, ownerId: input.state.server_id };
  await imageModelRepo.setPurpose(scope, { provider, modelId }, input.imagePurpose.trim().replace(/\s+/g, " "));
  return true;
}

async function saveProviderModelSettings(
  input: SaveProviderModelInput,
  provider: string,
  modelId: number,
): Promise<boolean> {
  const personal = input.scopeKind === "personal";
  if (input.capability === "image") return saveImagePurpose(input, provider, modelId);
  if (input.capability === "decision") {
    // Removing the edited registration clears any slot still pointing at it, so the replacement takes the slot first.
    if (personal || !input.editingModelId || input.state.config.decision_model_id !== input.editingModelId) return true;
    return await configRepository.updateModelConfig(input.state.server_id, { decision_model_id: modelId });
  }
  const ownerId = personal ? input.ownerId : input.state.server_id;
  const existing = personal
    ? await llmProviderRepo.loadUserSavedProviderConfig(ownerId, provider)
    : await llmProviderRepo.loadSavedProviderConfig(input.state.server_id, provider);
  if (!existing) return false;
  const next = {
    ...existing,
    llm_id: input.capability === "text" ? modelId : existing.llm_id,
    embedding_model_id: input.capability === "embedding" ? modelId : existing.embedding_model_id,
    video_model_id: input.capability === "video" ? modelId : existing.video_model_id,
  };
  const saved = personal
    ? await llmProviderRepo.upsertUserSavedProviderConfig(ownerId, next as UserSavedProviderConfigUpsert)
    : await llmProviderRepo.upsertSavedProviderConfig(input.state.server_id, next as SavedProviderConfigUpsert);
  if (!saved) return false;
  const activate = async (): Promise<boolean> => {
    if (personal) {
      if (input.capability === "text") {
        return (
          (await activatePersonalProviderTextModel({ userId: ownerId, provider, llmId: modelId })).status ===
          "activated"
        );
      }
      return await assignPersonalCapabilityToProvider(
        ownerId,
        provider,
        input.capability as PersonalProviderCapability,
        (row) => ({
          ...row,
          embedding_model_id: input.capability === "embedding" ? modelId : row.embedding_model_id,
          video_model_id: input.capability === "video" ? modelId : row.video_model_id,
        }),
      );
    }
    if (input.capability === "text") {
      return (
        (
          await activateServerTextModelFromSavedConfig({
            serverDiscId: input.serverDiscId,
            tomoriState: input.state,
            savedConfig: next as SavedProviderConfigUpsert,
            llmId: modelId,
          })
        ).status === "activated"
      );
    }
    const updated = await configRepository.updateModelConfig(input.state.server_id, {
      ...(input.capability === "embedding" ? { embedding_model_id: modelId } : {}),
      ...(input.capability === "video" ? { video_model_id: modelId } : {}),
    });
    if (updated) invalidateTomoriStateCache(input.serverDiscId);
    return updated;
  };
  if (!(await activate())) return false;
  const claimCapability = providerOptionCapabilityForPanel(input.capability);
  if (claimCapability) {
    return claimProviderModelSelection({
      scope: {
        kind: input.scopeKind === "personal" ? "personal" : "server",
        ownerId,
        discordId: input.serverDiscId,
        state: input.state ?? null,
      },
      provider,
      capability: claimCapability,
    });
  }
  return true;
}

async function registerSharedProviderModel(
  input: SaveProviderModelInput,
  provider: string,
): Promise<SaveProviderModelResult> {
  if (provider === "novelai" && input.capability === "text" && !isNovelAITextModel(input.codeName.trim())) {
    return { status: "invalid-model" };
  }
  const option = findProviderOption(provider);
  if (option) {
    if (!providerOptionOffersPanelCapability(option, input.capability)) return { status: "unsupported-capability" };
    const scope: ProviderOptionScope = {
      kind: input.scopeKind === "personal" ? "personal" : "server",
      ownerId: input.scopeKind === "personal" ? input.ownerId : input.state.server_id,
      discordId: input.serverDiscId,
      state: input.state ?? null,
    };
    if (!(await option.selection.ensure(scope))) return { status: "write-failed" };
    try {
      if (
        option.selection.validateModel &&
        !(await option.selection.validateModel({
          scope,
          capability: input.capability,
          modelCodename: input.codeName.trim(),
        }))
      ) {
        return { status: "invalid-model" };
      }
    } catch (error) {
      const denied = findProviderRequestDeniedError(error);
      if (denied) return { status: "provider-denied", denied };
      throw error;
    }
  }
  if (input.capability === "speech") {
    const personal = input.scopeKind === "personal";
    const ownerId = personal ? input.ownerId : input.state.server_id;
    let mode: "clone" | "design" | undefined;
    let markup: SpeechScriptMarkup | undefined;
    if (provider === "openrouter") {
      if (input.speechVoiceMode !== "clone" && input.speechVoiceMode !== "design") return { status: "invalid-model" };
      mode = input.speechVoiceMode;
      if (mode === "clone") {
        markup = SPEECH_SCRIPT_MARKUPS.find((value) => value === input.speechScriptMarkup);
        if (!markup) return { status: "invalid-model" };
      }
    }
    const result = await registerHostedSpeechModelForScope(
      personal ? { kind: "personal", ownerId: ownerId } : { kind: "server", ownerId: input.state.server_id },
      provider,
      input.codeName,
      input.editingModelId,
      mode,
      markup,
    );
    if (result.status === "speech_mode_mismatch") return { status: "speech-mode-mismatch", mode: result.mode };
    if (result.status === "invalid_model") return { status: "invalid-model" };
    if (result.status === "write_failed") return { status: "write-failed" };
    return { status: "success", entryId: input.entryId, codeName: result.model.codename };
  }
  if (input.capability === "transcription") {
    if (option) return { status: "unsupported-capability" };
    const result = await registerHostedTranscriptionModelForScope(
      input.scopeKind === "personal"
        ? { kind: "personal", ownerId: input.ownerId }
        : { kind: "server", ownerId: input.state.server_id },
      provider,
      input.codeName,
      input.editingModelId,
    );
    if (result.status === "invalid_model") return { status: "invalid-model" };
    if (result.status === "write_failed") return { status: "write-failed" };
    return { status: "success", entryId: input.entryId, codeName: result.model.codename };
  }
  if (input.capability === "decision" && provider !== "openrouter" && !option)
    return { status: "unsupported-capability" };
  if (provider === "openrouter" || option) {
    const personal = input.scopeKind === "personal";
    const ownerId = personal ? input.ownerId : input.state.server_id;
    const saved = personal
      ? await llmProviderRepo.loadUserSavedProviderConfig(ownerId, provider)
      : await llmProviderRepo.loadSavedProviderConfig(input.state.server_id, provider);
    if (!saved) return { status: "not-found" };
    if (input.capability === "decision" && input.editingModelId) {
      const owned = await llmModelRepo.loadAvailableDecisionModels(
        option?.catalogProvider ?? provider,
        true,
        personal ? { kind: "personal", ownerId: ownerId } : { kind: "server", ownerId: input.state.server_id },
      );
      if (!owned.some((model) => model.decision_model_id === input.editingModelId && model.is_scoped_registration)) {
        return { status: "not-found" };
      }
    }
    const result = await registerOpenRouterModelForScope(
      personal ? { kind: "personal", ownerId: ownerId } : { kind: "server", ownerId: input.state.server_id },
      input.capability,
      input.codeName,
      input.imageSupportValues
        ? (curatedImageSupportsFromSubmittedValues(input.imageSupportValues, option?.catalogProvider ?? provider) ??
            undefined)
        : undefined,
    );
    if (result.status === "invalid_model") return { status: "invalid-model" };
    if (result.status === "write_failed") return { status: "write-failed" };
    if (result.status === "already_available" && !option) {
      return { status: "already-available" };
    }
    const configured = await saveProviderModelSettings(input, provider, result.model.modelId);
    if (configured && input.editingModelId && input.editingModelId !== result.model.modelId) {
      await removeScopedRegistration(
        personal ? { userId: ownerId } : { serverId: input.state.server_id },
        input.capability,
        input.editingModelId,
      );
    }
    if (configured && input.capability === "decision" && !personal) invalidateTomoriStateCache(input.serverDiscId);
    return configured
      ? {
          status: "success",
          entryId: `provider:${provider}`,
          codeName: result.model.codename,
        }
      : { status: "write-failed" };
  }

  const codeName = input.codeName.trim();
  if (!codeName || codeName.length > 200) return { status: "invalid-model" };
  const existing =
    input.capability === "text"
      ? await llmModelRepo.loadByProviderAndCodename(provider, codeName)
      : input.capability === "embedding"
        ? await llmModelRepo.loadEmbeddingModelByProviderAndCodename(provider, codeName)
        : input.capability === "image"
          ? await llmModelRepo.loadDiffusionModelByProviderAndCodename(provider, codeName)
          : await llmModelRepo.loadVideoGenerationModelByProviderAndCodename(provider, codeName);
  if (existing && !existing.is_scoped_registration) return { status: "already-available" };
  if (
    (input.capability === "text" || input.capability === "image") &&
    (await isModelRejectedByCatalog(input, input.capability, provider, codeName))
  ) {
    return { status: "invalid-model" };
  }

  const modelId =
    input.capability === "text"
      ? await llmModelRepo.upsertScopedLlm(
          codeName,
          {
            hasTools: input.hasTools ?? false,
            seesImages: input.seesImages ?? false,
            seesVideos: false,
            seesYoutube: false,
            supportsStructuredOutput: input.supportsStructOutput ?? false,
            strictRoleAlternation: input.strictRoleAlternation ?? false,
            supportsPrefixCompletion: input.supportsPrefixCompletion ?? false,
            supportsAssistantPrefill: input.supportsAssistantPrefill ?? false,
          },
          provider,
        )
      : input.capability === "embedding"
        ? await llmModelRepo.upsertScopedEmbeddingModel(codeName, provider)
        : input.capability === "image"
          ? await llmModelRepo.upsertScopedDiffusionModel(
              codeName,
              provider,
              // Undeclared stays NULL so the model keeps following its provider's defaults.
              input.imageSupportValues
                ? (curatedImageSupportsFromSubmittedValues(input.imageSupportValues, provider) ?? undefined)
                : undefined,
            )
          : await llmModelRepo.upsertScopedVideoModel(codeName, provider);
  if (!modelId) return { status: "write-failed" };

  const personal = input.scopeKind === "personal";
  const ownerId = personal ? input.ownerId : input.state.server_id;
  const owner = personal ? { userId: ownerId } : { serverId: input.state.server_id };
  const registration =
    input.capability === "text"
      ? await llmProviderRepo.upsertOpenRouterModelRegistration({ ...owner, llmId: modelId })
      : input.capability === "embedding"
        ? await llmProviderRepo.upsertOpenRouterEmbeddingModelRegistration({
            ...owner,
            embeddingModelId: modelId,
          })
        : input.capability === "image"
          ? await llmProviderRepo.upsertOpenRouterImageModelRegistration({ ...owner, diffusionModelId: modelId })
          : await llmProviderRepo.upsertOpenRouterVideoModelRegistration({ ...owner, videoModelId: modelId });
  if (!registration) return { status: "write-failed" };
  if (!(await saveProviderModelSettings(input, provider, modelId))) return { status: "write-failed" };
  if (input.editingModelId && input.editingModelId !== modelId) {
    await removeScopedRegistration(owner, input.capability, input.editingModelId);
  }
  return { status: "success", entryId: `provider:${provider}`, codeName };
}

// Fails open unless the provider catalog affirmatively rejects the codename, so missing lookups, missing keys, or
// fetch errors pass.
async function isModelRejectedByCatalog(
  input: SaveProviderModelInput,
  capability: "text" | "image",
  provider: string,
  codeName: string,
): Promise<boolean> {
  try {
    const instance = await ProviderFactory.getProviderByName(provider);
    const checkModel =
      capability === "text" ? instance.checkTextModel?.bind(instance) : instance.checkImageModel?.bind(instance);
    if (!checkModel) return false;
    const saved =
      input.scopeKind === "personal"
        ? await llmProviderRepo.loadUserSavedProviderConfig(input.ownerId, provider)
        : await llmProviderRepo.loadSavedProviderConfig(input.state.server_id, provider);
    if (!saved?.api_key) return false;
    // Decryption is itself a database round trip, so a retired pool connection can fail it too.
    const apiKey = await decryptApiKey(saved.api_key, saved.key_version);
    return (await withStoredCredentialUsage(saved.api_key, apiKey, () => checkModel(apiKey, codeName))) === false;
  } catch (error) {
    await reportModelLookupFailure(provider, error);
    return false;
  }
}

async function removeScopedRegistration(
  owner: { serverId: number } | { userId: number },
  capability: Exclude<CustomEndpointCapability, "speech" | "transcription">,
  modelId: number,
): Promise<void> {
  if (capability === "decision") {
    if (await llmProviderRepo.deleteDecisionModelRegistration({ ...owner, decisionModelId: modelId })) {
      await llmModelRepo.deleteOrphanedDecisionModel(modelId);
    }
    return;
  }
  if (capability === "text") {
    if (!(await llmProviderRepo.deleteOpenRouterModelRegistration({ ...owner, llmId: modelId }))) return;
    if (
      (await llmModelRepo.countLlmRegistrations(modelId)) === 0 &&
      !(await llmModelRepo.isLlmStillReferenced(modelId))
    ) {
      await llmModelRepo.deleteOrphanedLlm(modelId);
    }
    return;
  }
  if (capability === "embedding") {
    if (!(await llmProviderRepo.deleteOpenRouterEmbeddingModelRegistration({ ...owner, embeddingModelId: modelId }))) {
      return;
    }
    if (
      (await llmModelRepo.countEmbeddingModelRegistrations(modelId)) === 0 &&
      !(await llmModelRepo.isEmbeddingModelStillReferenced(modelId))
    ) {
      await llmModelRepo.deleteOrphanedEmbeddingModel(modelId);
    }
    return;
  }
  if (capability === "image") {
    if (!(await llmProviderRepo.deleteOpenRouterImageModelRegistration({ ...owner, diffusionModelId: modelId }))) {
      return;
    }
    if (
      (await llmModelRepo.countDiffusionModelRegistrations(modelId)) === 0 &&
      !(await llmModelRepo.isDiffusionModelStillReferenced(modelId))
    ) {
      await llmModelRepo.deleteOrphanedDiffusionModel(modelId);
    }
    return;
  }
  if (!(await llmProviderRepo.deleteOpenRouterVideoModelRegistration({ ...owner, videoModelId: modelId }))) return;
  if (
    (await llmModelRepo.countVideoModelRegistrations(modelId)) === 0 &&
    !(await llmModelRepo.isVideoModelStillReferenced(modelId))
  ) {
    await llmModelRepo.deleteOrphanedVideoModel(modelId);
  }
}

async function registerEndpointModel(input: SaveProviderModelInput): Promise<SaveProviderModelResult> {
  const personal = input.scopeKind === "personal";
  const ownerId = personal ? input.ownerId : input.state.server_id;
  const representativeId = Number(input.entryId.slice("endpoint:".length));
  if (!Number.isSafeInteger(representativeId) || representativeId <= 0) return { status: "not-found" };
  const representative = await llmProviderRepo.loadCustomEndpointConnectionById(representativeId);
  if (
    !representative ||
    (personal
      ? representative.user_id !== ownerId || representative.server_id !== null
      : representative.server_id !== input.state.server_id)
  ) {
    return { status: "not-found" };
  }
  const read = personal
    ? await llmProviderRepo.loadCustomEndpointConnectionsForUserResult(ownerId)
    : await llmProviderRepo.loadCustomEndpointConnectionsForServerResult(input.state.server_id);
  const connection = read.connections.find(
    (candidate) => candidate.label === representative.label && candidate.capability === input.capability,
  );
  if (!connection) return { status: "not-found" };
  const codeName = input.codeName.trim();
  const openAITranscription = connection.api_style === "openai-compatible-transcription";
  if (openAITranscription && !codeName) return { status: "invalid-model" };
  const editingEndpoint = input.editingModelId
    ? read.endpoints.find(
        (endpoint) =>
          endpoint.connection_id === connection.connection_id &&
          (input.capability === "speech" || input.capability === "transcription"
            ? endpoint.custom_endpoint_id === input.editingModelId
            : endpoint.model_ref_id === input.editingModelId),
      )
    : undefined;
  if (input.editingModelId && !editingEndpoint?.custom_endpoint_id) return { status: "not-found" };
  if (
    (input.capability === "image" || input.capability === "video") &&
    connection.api_style === "comfyui" &&
    !input.workflow &&
    !editingEndpoint?.extra_config.workflow
  ) {
    return { status: "invalid-model" };
  }

  const endpointConfig = { ...editingEndpoint?.extra_config };
  if (input.workflow) endpointConfig.workflow = input.workflow;
  if (openAITranscription) {
    delete endpointConfig.model;
    const language = input.transcriptionLanguage?.trim().toLowerCase();
    if (language) {
      if (!ISO_639_1_LANGUAGE_CODES.has(language)) return { status: "invalid-transcription-language" };
      endpointConfig.language = language;
    } else if (language === "") {
      delete endpointConfig.language;
    }
  }
  const offersTextFormat = input.capability === "text" && connection.api_style === "openai-compatible";
  const textFormat = offersTextFormat ? textRequestFormatSchema.safeParse(input.textRequestFormat) : null;
  if ((textFormat && !textFormat.success) || (!offersTextFormat && input.textRequestFormat !== undefined)) {
    return { status: "invalid-text-format" };
  }
  if (textFormat?.success) endpointConfig.text_request_format = textFormat.data;
  const imageRequestFormat =
    input.capability === "image" && connection.api_style === "openai-compatible"
      ? imageRequestFormatSchema.safeParse(
          input.imageRequestFormat ?? editingEndpoint?.extra_config.image_request_format ?? "images",
        )
      : null;
  if (imageRequestFormat && !imageRequestFormat.success) return { status: "invalid-model" };
  const speechSettings =
    input.capability === "speech"
      ? speechEndpointSettingsFromSubmittedValues(
          input.speechVoiceMode,
          input.speechScriptMarkup,
          input.speechInstructValues,
          connection.api_style,
        )
      : null;
  if (speechSettings && speechSettings.scriptMarkup !== "paired-tags") delete endpointConfig.irodori_v5;
  const extraConfig =
    input.capability === "image"
      ? {
          ...endpointConfig,
          workflow_supports: imageEndpointSupportsFromSubmittedValues(input.imageSupportValues, connection.api_style),
          ...(imageRequestFormat?.success ? { image_request_format: imageRequestFormat.data } : {}),
        }
      : speechSettings
        ? {
            // Merge over the stored row so an edit never drops a key the modal did not present.
            ...endpointConfig,
            voice_mode: speechSettings.voiceMode,
            script_markup: speechSettings.scriptMarkup,
            supports_instruct: speechSettings.supportsInstruct,
          }
        : endpointConfig;

  const registered = await registerCustomEndpoint({
    scope: personal
      ? { kind: "personal", ownerId: ownerId, baseConfig: input.state?.config }
      : { kind: "server", ownerId: ownerId, baseConfig: input.state.config, serverDiscId: input.serverDiscId },
    label: connection.label,
    capability: input.capability,
    apiStyle: connection.api_style,
    endpointUrl: connection.endpoint_url,
    modelName: codeName || null,
    numCtx: input.numCtx,
    hasTools: input.hasTools,
    seesImages: input.seesImages,
    supportsStructOutput: input.supportsStructOutput,
    strictRoleAlternation: input.strictRoleAlternation,
    supportsPrefixCompletion: input.supportsPrefixCompletion,
    supportsAssistantPrefill: input.supportsAssistantPrefill,
    verbatimToolCalling: input.verbatimToolCalling,
    extraConfig,
    editingEndpointId: editingEndpoint?.custom_endpoint_id,
  });
  if (!registered) return { status: "write-failed" };
  if (
    input.capability === "image" &&
    (!registered.modelId || !(await saveImagePurpose(input, registered.provider, registered.modelId)))
  ) {
    return { status: "write-failed" };
  }
  return {
    status: "success",
    entryId: input.entryId,
    codeName: codeName || connection.label,
  };
}

export async function saveProviderModel(input: SaveProviderModelInput): Promise<SaveProviderModelResult> {
  if (
    input.textRequestFormat !== undefined &&
    (input.capability !== "text" || !input.entryId.startsWith("endpoint:"))
  ) {
    return { status: "invalid-text-format" };
  }
  if (input.capability === "decision" && input.removeDecisionModel) {
    if (!input.editingModelId) return { status: "not-found" };
    const personal = input.scopeKind === "personal";
    const ownerId = personal ? input.ownerId : input.state.server_id;
    const scope = personal
      ? { kind: "personal" as const, ownerId: ownerId }
      : { kind: "server" as const, ownerId: input.state.server_id };
    let provider =
      input.entryId === "provider:openrouter"
        ? "openrouter"
        : (findProviderOption(input.entryId.slice("provider:".length))?.catalogProvider ?? null);
    if (input.entryId.startsWith("endpoint:")) {
      const representative = await llmProviderRepo.loadCustomEndpointConnectionById(Number(input.entryId.slice(9)));
      if (
        !representative ||
        (personal ? representative.user_id !== ownerId : representative.server_id !== scope.ownerId)
      )
        return { status: "not-found" };
      const read = personal
        ? await llmProviderRepo.loadCustomEndpointConnectionsForUserResult(ownerId)
        : await llmProviderRepo.loadCustomEndpointConnectionsForServerResult(scope.ownerId);
      const connection = read.connections.find(
        (row) => row.label === representative.label && row.capability === "decision",
      );
      if (connection) provider = buildCustomProviderName(connection.connection_id);
    }
    if (!provider) return { status: "not-found" };
    const deleted = await llmProviderRepo.deleteOwnedDecisionRegistration(scope, provider, input.editingModelId);
    if (!deleted) return { status: "not-found" };
    if (!personal) invalidateTomoriStateCache(input.serverDiscId);
    log.info(
      `Decision registration ${JSON.stringify({
        provider: provider === "openrouter" ? "openrouter" : "custom",
        modelId: input.editingModelId,
        outcome: "removed",
      })}`,
    );
    return { status: "success", entryId: input.entryId, codeName: input.codeName, removed: true };
  }
  if (input.scopeKind === "personal" && input.capability === "decision") {
    return { status: "unsupported-capability" };
  }
  const codeName = input.codeName.trim();
  const customSpeech =
    input.entryId.startsWith("endpoint:") && (input.capability === "speech" || input.capability === "transcription");
  if ((!codeName && !customSpeech) || codeName.length > 200) return { status: "invalid-model" };
  if (containsCredential(codeName)) return { status: "credential-in-model" };
  if (input.capability === "image") {
    const { imagePurpose } = input;
    if (!imagePurpose?.trim() || imagePurpose.length > IMAGE_MODEL_PURPOSE_LENGTH) return { status: "invalid-model" };
    if (containsCredential(imagePurpose)) return { status: "credential-in-model" };
  }
  if (
    (input.capability === "text" || input.capability === "decision") &&
    input.numCtx !== null &&
    input.numCtx !== undefined &&
    (!Number.isSafeInteger(input.numCtx) || input.numCtx < 512 || input.numCtx > 10_000_000)
  ) {
    return { status: "invalid-model" };
  }
  if (input.capability === "decision" && input.entryId.startsWith("endpoint:") && input.numCtx == null) {
    return { status: "invalid-model" };
  }
  if (input.entryId.startsWith("provider:")) {
    const provider = input.entryId.slice("provider:".length).trim().toLowerCase();
    return provider ? await registerSharedProviderModel(input, provider) : { status: "not-found" };
  }
  if (input.entryId.startsWith("endpoint:")) return await registerEndpointModel(input);
  return { status: "not-found" };
}

async function novelAISavedModelAccessError(
  provider: string,
  modelIds: readonly (number | null | undefined)[],
  apiKey: string,
): Promise<string | null> {
  if (provider !== "novelai") return null;
  for (const modelId of new Set(modelIds)) {
    if (!modelId) continue;
    const model = await llmModelRepo.loadLlmById(modelId);
    if (!model) return "commands.providers.model_not_found";
    const error = await getNovelAIModelAccessError(model.llm_codename, apiKey, true);
    if (error) return error;
  }
  return null;
}

async function rejectProviderCredential(
  provider: string,
  apiKey: string,
  ownerDiscordId: string,
): Promise<Exclude<KeyRejectionStatus, "no-balance"> | null> {
  if (provider === ELEVENLABS_SERVICE_NAME) {
    return (await validateElevenLabsApiKey(apiKey)).success ? null : "validation-failed";
  }
  try {
    const instance = await ProviderFactory.getProviderByName(provider);
    const validation = await instance.validateApiKey(apiKey, ownerDiscordId);
    if (validation.valid) return null;
    const status = rejectedKeyStatus(validation);
    return status === "no-balance" ? "validation-failed" : status;
  } catch {
    return "validation-failed";
  }
}

async function editServerProvider(input: EditProviderInput): Promise<EditProviderResult> {
  const provider = input.provider.trim().toLowerCase();
  if (findProviderOption(provider)) return { status: "not-found" };
  const apiKey = input.apiKey.trim();
  const rotationKey = input.rotationKey.trim();
  const entryId = `provider:${provider}`;
  const personal = input.scopeKind === "personal";
  const ownerId = personal ? input.ownerId : input.state.server_id;
  if (personal) {
    if (provider === "brave" || rotationKey || input.deleteRotationKeys) return { status: "invalid-combination" };
    const existing = provider ? await llmProviderRepo.loadUserSavedProviderConfig(ownerId, provider) : null;
    if (!existing || parseCustomProvider(provider)) return { status: "not-found" };
    if (!apiKey) return { status: "unchanged", entryId };
    if (apiKey.length < 10) return { status: "invalid-key" };
    const rejection = await rejectProviderCredential(provider, apiKey, input.actorDiscId);
    if (rejection) return { status: rejection };
    const accessError = await novelAISavedModelAccessError(provider, [existing.llm_id], apiKey);
    if (accessError) return { status: "novelai-unavailable", descriptionKey: accessError };
    const encryption = await encryptApiKey(apiKey);
    const nextConfig = { ...existing, api_key: encryption.encrypted, key_version: encryption.version };
    if (!(await llmProviderRepo.upsertUserSavedProviderConfig(ownerId, nextConfig))) {
      return { status: "write-failed" };
    }
    const active = getActivePersonalProviderForCapability(
      await llmProviderRepo.loadUserSavedProviderConfigs(ownerId),
      "text",
    );
    if (active?.provider.toLowerCase() === provider) {
      const activated = await activatePersonalProviderTextModel({
        userId: ownerId,
        provider,
        llmId: nextConfig.llm_id,
      });
      if (activated.status !== "activated") return { status: "write-failed" };
    }
    return { status: "success", entryId, changed: ["api-key"] };
  }
  if (provider === "brave") {
    if (rotationKey || input.deleteRotationKeys) return { status: "invalid-combination" };
    if (!apiKey) return { status: "unchanged", entryId: "brave" };
    if (apiKey.length < 10) return { status: "invalid-key" };
    if (!(await defaultAddDependencies.validateBrave(apiKey))) return { status: "validation-failed" };
    if (!(await storeOptApiKey(input.state.server_id, "brave-search", apiKey, input.actorDiscId)))
      return { status: "write-failed" };
    invalidateTomoriStateCache(input.serverDiscId);
    return { status: "success", entryId: "brave", changed: ["api-key"] };
  }
  const existing = provider ? await llmProviderRepo.loadSavedProviderConfig(input.state.server_id, provider) : null;
  if (!existing || parseCustomProvider(provider)) return { status: "not-found" };
  if ((apiKey && apiKey.length < 10) || (rotationKey && rotationKey.length < 10)) {
    return { status: "invalid-key" };
  }
  if ((rotationKey || input.deleteRotationKeys) && !getStaticProviderInfo(provider)) {
    return { status: "invalid-combination" };
  }
  if (rotationKey && input.deleteRotationKeys) return { status: "invalid-combination" };
  if (!apiKey && !rotationKey && !input.deleteRotationKeys) return { status: "unchanged", entryId };

  const credentials = [apiKey, rotationKey].filter(Boolean);
  for (const credential of credentials) {
    const rejection = await rejectProviderCredential(provider, credential, input.serverDiscId);
    if (rejection) return { status: rejection };
    const accessError = await novelAISavedModelAccessError(
      provider,
      [existing.llm_id, input.state.llm.llm_provider === provider ? input.state.llm.llm_id : null],
      credential,
    );
    if (accessError) return { status: "novelai-unavailable", descriptionKey: accessError };
  }

  const changed: string[] = [];
  if (apiKey) {
    const encryption = await encryptApiKey(apiKey);
    const nextConfig = { ...existing, api_key: encryption.encrypted, key_version: encryption.version };
    const updated = await llmProviderRepo.upsertSavedProviderConfig(input.state.server_id, nextConfig, {
      actorDiscId: input.actorDiscId,
      serverDiscId: input.serverDiscId,
    });
    if (!updated) return { status: "write-failed" };
    if (input.state.llm.llm_provider.toLowerCase() === provider) {
      const savedConfig = await llmProviderRepo.loadSavedProviderConfig(input.state.server_id, provider);
      if (!savedConfig) return { status: "write-failed" };
      const activated = await activateServerTextModelFromSavedConfig({
        serverDiscId: input.serverDiscId,
        tomoriState: input.state,
        savedConfig,
      });
      if (activated.status !== "activated") return { status: "write-failed" };
    }
    changed.push("api-key");
  }
  if (rotationKey) {
    if (!(await addRotationKey(input.state.server_id, provider, rotationKey, input.actorDiscId)))
      return { status: "write-failed" };
    invalidateTomoriStateCache(input.serverDiscId);
    changed.push("rotation-key");
  }
  if (input.deleteRotationKeys) {
    const deleted = await purgeRotationKeysForProvider(input.state.server_id, provider);
    if (deleted > 0) {
      invalidateTomoriStateCache(input.serverDiscId);
      changed.push("rotation-keys");
    }
  }
  return changed.length > 0 ? { status: "success", entryId, changed } : { status: "unchanged", entryId };
}

async function editServerEndpoint(input: EditEndpointInput): Promise<EditEndpointResult> {
  const personal = input.scopeKind === "personal";
  const ownerId = personal ? input.ownerId : input.state.server_id;
  const representativeId = Number(input.entryId.slice("endpoint:".length));
  if (!Number.isSafeInteger(representativeId) || representativeId <= 0) return { status: "not-found" };
  const read = personal
    ? await llmProviderRepo.loadCustomEndpointConnectionsForUserResult(ownerId)
    : await llmProviderRepo.loadCustomEndpointConnectionsForServerResult(input.state.server_id);
  if (read.status === "unavailable") return { status: "write-failed" };
  const representative = read.connections.find((connection) => connection.connection_id === representativeId);
  if (!representative) return { status: "not-found" };
  const group = read.connections.filter((connection) => connection.label === representative.label);
  const nextLabel = normalizeCustomEndpointLabel(input.label || representative.label);
  if (!isValidCustomEndpointLabel(nextLabel)) return { status: "invalid-label" };
  const endpointUrl = normalizeCustomEndpointUrlForStorage(representative.api_style, input.endpointUrl);
  const authToken = input.authToken.trim();
  const changesUrl = endpointUrl && group.some((connection) => connection.endpoint_url !== endpointUrl);
  if (changesUrl && !authToken && group.some((connection) => connection.requires_auth))
    return { status: "token-required" };
  const changesLabel = nextLabel !== representative.label;
  const textConnections = group.filter((connection) => connection.capability === "text");
  const handoffEnabled = textConnections.some((connection) => connection.behavior?.vram_handoff);
  // A URL change re-detects too: the stored backend describes the old server, and running its
  // unload API against a different one would fail on every media job.
  const changesHandoff =
    input.unloadDuringComfyUi !== undefined &&
    textConnections.length > 0 &&
    (input.unloadDuringComfyUi !== handoffEnabled || (input.unloadDuringComfyUi && Boolean(changesUrl)));
  let speechDiscovery: SpeechDiscovery | undefined;
  for (const connection of group) {
    if (changesUrl || connection.api_style === "openai-compatible-tts") {
      const credential = authToken
        ? { apiKey: authToken, usageContext: undefined }
        : await loadCustomConnectionCredential(connection);
      const reachable = await withProviderUsageContext(credential?.usageContext, () =>
        validateCustomEndpointReachability({
          apiStyle: connection.api_style,
          endpointUrl: endpointUrl || connection.endpoint_url,
          apiKey: credential?.apiKey,
        }),
      );
      if (!reachable.ok) {
        log.warn(
          `Custom endpoint update failed reachability (${connection.api_style}): ${reachable.reason.slice(0, 200)}`,
        );
        return {
          status: "unreachable",
          reason: reachable.reason,
          credentialsWithheld: reachable.credentialsWithheld === true,
        };
      }
      if (
        reachable.speech &&
        (changesUrl ||
          reachable.speech.zonos_model !== connection.behavior?.zonos_model ||
          reachable.speech.zonos_mood_steering !== connection.behavior?.zonos_mood_steering ||
          Boolean(reachable.speech.zonos_reference_helper) !== Boolean(connection.behavior?.zonos_reference_helper))
      ) {
        speechDiscovery = { url: endpointUrl || connection.endpoint_url, behavior: reachable.speech };
      }
    }
  }
  if (!changesUrl && !changesLabel && !authToken && !changesHandoff && !speechDiscovery) {
    return { status: "unchanged", entryId: input.entryId };
  }

  let vramHandoff: VramHandoffChange | undefined;
  if (changesHandoff) {
    let backend: VramHandoffBackend | null = null;
    if (input.unloadDuringComfyUi) {
      // Detected against the URL being saved, so enabling the option and moving the endpoint to a
      // different server in one submit still records the new server's backend.
      const [textConnection] = textConnections;
      if (!textConnection) return { status: "handoff-unsupported" };
      const credential = authToken
        ? { apiKey: authToken, usageContext: undefined }
        : await loadCustomConnectionCredential(textConnection);
      backend = await withProviderUsageContext(credential?.usageContext, () =>
        detectVramHandoffBackend({
          apiStyle: textConnection.api_style,
          endpointUrl: changesUrl ? endpointUrl : textConnection.endpoint_url,
          apiKey: credential?.apiKey,
        }),
      );
      if (!backend) return { status: "handoff-unsupported" };
    }
    vramHandoff = { connectionIds: textConnections.map((connection) => connection.connection_id), backend };
  }

  const encryption = authToken ? await encryptApiKey(authToken) : null;
  const update = {
    connectionIds: group.map((connection) => connection.connection_id),
    label: changesLabel ? nextLabel : undefined,
    endpointUrl: changesUrl ? endpointUrl : undefined,
    encryptedApiKey: encryption?.encrypted ?? undefined,
    keyVersion: encryption?.version,
    vramHandoff,
    speechDiscovery,
  };
  const updated = personal
    ? await llmProviderRepo.updateUserCustomEndpointConnectionGroup({ userId: ownerId, ...update })
    : await llmProviderRepo.updateServerCustomEndpointConnectionGroup({
        serverId: input.state.server_id,
        actorDiscId: input.actorDiscId,
        ...update,
      });
  if (!updated) return { status: "write-failed" };
  if (!personal) invalidateTomoriStateCache(input.serverDiscId);
  return { status: "success", entryId: input.entryId, label: nextLabel };
}

export type ActivateWorkspaceEndpointResult =
  | { status: "success"; identity: string }
  | { status: "already-active"; identity: string }
  | { status: "not-found" }
  | { status: "write-failed" };

interface ActivateWorkspaceEndpointInput {
  ownerId?: number;
  scopeKind?: "server" | "personal";
  state: TomoriState;
  serverDiscId: string;
  capability: "speech" | "transcription";
  mode?: "design" | "clone";
  customEndpointId: number;
}

export interface ActivateWorkspaceEndpointDependencies {
  loadEndpoints(serverId: number): Promise<CustomEndpointRow[]>;
  setActive: typeof setActiveCustomEndpoint;
  refresh(discordId: string): void | Promise<void>;
}

const defaultActivateEndpointDependencies: ActivateWorkspaceEndpointDependencies = {
  loadEndpoints: (serverId) => llmProviderRepo.loadCustomEndpointsForServer(serverId),
  setActive: setActiveCustomEndpoint,
  refresh: (discordId) => invalidateTomoriStateCache(discordId),
};

// Server-scoped loadEndpoints prevents foreign endpoint writes.
async function activateWorkspaceEndpoint(
  input: ActivateWorkspaceEndpointInput,
  dependencies: ActivateWorkspaceEndpointDependencies = defaultActivateEndpointDependencies,
): Promise<ActivateWorkspaceEndpointResult> {
  if (input.scopeKind === "personal") return { status: "not-found" };

  const endpoints = (await dependencies.loadEndpoints(input.state.server_id)).filter(
    (endpoint) => endpoint.capability === input.capability && endpoint.custom_endpoint_id !== undefined,
  );
  const target = endpoints.find((endpoint) => endpoint.custom_endpoint_id === input.customEndpointId);
  if (!target?.custom_endpoint_id || (input.mode && !supportsSpeechMode(target, input.mode)))
    return { status: "not-found" };

  const identity = `${target.label} (${target.capability})`;
  const selectedInEveryMode =
    input.capability === "speech"
      ? (!supportsSpeechMode(target, "design") ||
          input.state.config.speech_design_endpoint_id === target.custom_endpoint_id) &&
        (!supportsSpeechMode(target, "clone") ||
          input.state.config.speech_clone_endpoint_id === target.custom_endpoint_id)
      : endpoints.find((endpoint) => endpoint.is_default)?.custom_endpoint_id === target.custom_endpoint_id;
  if (selectedInEveryMode) return { status: "already-active", identity };

  const updated = await dependencies.setActive({
    serverId: input.state.server_id,
    capability: input.capability,
    mode: input.mode,
    customEndpointId: target.custom_endpoint_id,
  });
  if (!updated) return { status: "write-failed" };

  await dependencies.refresh(input.serverDiscId);
  return { status: "success", identity };
}

async function removeServerProviderEntry(input: RemoveProviderEntryInput): Promise<RemoveProviderEntryResult> {
  const personal = input.scopeKind === "personal";
  const ownerId = personal ? input.ownerId : input.state.server_id;
  const option = input.entry.kind === "provider" ? findProviderOption(input.entry.provider) : undefined;
  if (option) {
    const status = await option.selection.remove({
      kind: personal ? "personal" : "server",
      ownerId,
      discordId: input.serverDiscId,
      state: input.state ?? null,
    });
    if (status === "active" || status === "not-found" || status === "write-failed") return { status };
    if (!personal) invalidateTomoriStateCache(input.serverDiscId);
    return { status: "success", entryId: input.entry.id, displayName: input.entry.displayName };
  }
  if (personal) {
    const activeProvider = getActivePersonalProviderForCapability(
      await llmProviderRepo.loadUserSavedProviderConfigs(ownerId),
      "text",
    )?.provider.toLowerCase();
    if (input.entry.kind === "brave") return { status: "not-found" };
    if (input.entry.kind === "provider") {
      if (activeProvider === input.entry.provider.toLowerCase()) return { status: "active" };
      if (!(await llmProviderRepo.deleteUserProviderRegistration(ownerId, input.entry.provider))) {
        return { status: "not-found" };
      }
    } else {
      const providerKeys = input.entry.connectionIds.map((connectionId) => buildCustomProviderName(connectionId));
      if (activeProvider && providerKeys.includes(activeProvider)) return { status: "active" };
      if (!(await llmProviderRepo.deleteUserCustomEndpointConnectionGroup(ownerId, input.entry.connectionIds))) {
        return { status: "not-found" };
      }
    }
    return { status: "success", entryId: input.entry.id, displayName: input.entry.displayName };
  }
  const textProvider = input.state.llm.llm_provider.toLowerCase();
  const activeProvider =
    findProviderOptionByActiveProvider(
      textProvider,
      { kind: "server", ownerId: input.state.server_id, state: input.state },
      "text",
    )?.value ?? textProvider;
  if (input.entry.kind === "brave") {
    if (!(await deleteOptApiKey(input.state.server_id, "brave-search"))) return { status: "write-failed" };
  } else if (input.entry.kind === "provider") {
    if (activeProvider === input.entry.provider.toLowerCase()) return { status: "active" };
    const deleted = await llmProviderRepo.deleteServerProviderRegistration(input.state.server_id, input.entry.provider);
    if (!deleted) return { status: "not-found" };
  } else {
    const providerKeys = input.entry.connectionIds.map((connectionId) => buildCustomProviderName(connectionId));
    if (providerKeys.includes(activeProvider)) return { status: "active" };
    const deleted = await llmProviderRepo.deleteServerCustomEndpointConnectionGroup(
      input.state.server_id,
      input.entry.connectionIds,
    );
    if (!deleted) return { status: "not-found" };
  }
  invalidateTomoriStateCache(input.serverDiscId);
  return { status: "success", entryId: input.entry.id, displayName: input.entry.displayName };
}

export const providerPanelOperations = {
  loadServerProviderPanelScope,
  loadPersonalProviderPanelScope,
  addServerProvider,
  addCustomEndpointConnection,
  saveProviderModel,
  editServerProvider,
  editServerEndpoint,
  activateWorkspaceEndpoint,
  removeServerProviderEntry,
};
