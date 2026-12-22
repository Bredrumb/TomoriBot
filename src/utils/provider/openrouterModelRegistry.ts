import type {
  DiffusionModelRow,
  EmbeddingModelRow,
  LlmRow,
  SpeechModelRow,
  TranscriptionModelRow,
  VideoGenerationModelRow,
} from "@/types/db/schema";
import { findOpenRouterSpeechModel } from "@/providers/openrouter/openrouterSpeechModels";
import type { VoiceSourceMode } from "@/utils/speech/voiceSourceCapabilities";
import { getOpenRouterPricing, getOrFetchOpenRouterCapabilities } from "@/utils/cache/openrouterCapabilityCache";
import { getOrFetchOpenRouterEmbeddingModel } from "@/utils/cache/openrouterEmbeddingModelCache";
import { getOrFetchOpenRouterImageModel } from "@/utils/cache/openrouterImageModelCache";
import { getOrFetchOpenRouterVideoModelCapabilities } from "@/utils/cache/openrouterVideoModelCache";
import { getOrFetchOpenRouterDecisionModel } from "@/utils/cache/openrouterDecisionModelCache";
import { log } from "@/utils/misc/logger";
import { llmModelRepo, llmProviderRepo } from "@/utils/db/repositories";
import type { ImageEndpointSupports } from "@/utils/provider/customImageEndpointSupport";
import type { SpeechScriptMarkup } from "@/utils/provider/customSpeechEndpointSettings";
import { isOpenRouterGeminiModelCodename } from "@/utils/provider/openrouterModelCapabilities";
import { resolveDescription } from "@/utils/text/localizer";
import { validateOpenRouterSpeechModel } from "@/utils/cache/openrouterSpeechModelCache";
import { findProviderOption, writeProviderSpeechSelection } from "@/utils/provider/providerOptionRegistry";
import { setHostedSpeechSelection, setHostedTranscriptionSelection } from "@/utils/db/repositories/SpeechRepository";
import { validateOpenRouterTranscriptionModel } from "@/utils/cache/openrouterTranscriptionModelCache";

export type OpenRouterModelRegistryScope =
  | {
      kind: "server";
      ownerId: number;
    }
  | {
      kind: "personal";
      ownerId: number;
    };

export type OpenRouterModelCapability = "text" | "embedding" | "image" | "video" | "decision";

interface RegisteredOpenRouterModelEntry {
  capability: OpenRouterModelCapability | "speech" | "transcription";
  codename: string;
  description: string | null;
  modelId: number;
}

export type RegisterOpenRouterModelResult =
  | {
      status: "registered";
      model: RegisteredOpenRouterModelEntry;
    }
  | {
      status: "already_registered";
      model: RegisteredOpenRouterModelEntry;
    }
  | {
      status: "already_available";
      model: RegisteredOpenRouterModelEntry;
    }
  | {
      status: "invalid_model";
    }
  | {
      status: "write_failed";
    };

function normalizeModelCodename(modelName: string): string {
  return modelName.trim().toLowerCase();
}

function buildRegisteredEntryFromLlm(llm: LlmRow): RegisteredOpenRouterModelEntry | null {
  if (!llm.llm_id) {
    return null;
  }

  return {
    capability: "text",
    codename: llm.llm_codename,
    description: resolveDescription(llm.descriptions, "en-US") ?? llm.llm_codename,
    modelId: llm.llm_id,
  };
}

function buildRegisteredEntryFromEmbeddingModel(model: EmbeddingModelRow): RegisteredOpenRouterModelEntry | null {
  if (!model.embedding_model_id) {
    return null;
  }

  return {
    capability: "embedding",
    codename: model.codename,
    description: resolveDescription(model.descriptions, "en-US") ?? model.codename,
    modelId: model.embedding_model_id,
  };
}

function buildRegisteredEntryFromDiffusionModel(model: DiffusionModelRow): RegisteredOpenRouterModelEntry | null {
  if (!model.diffusion_model_id) {
    return null;
  }

  return {
    capability: "image",
    codename: model.codename,
    description: resolveDescription(model.descriptions, "en-US") ?? model.codename,
    modelId: model.diffusion_model_id,
  };
}

function buildRegisteredEntryFromVideoModel(model: VideoGenerationModelRow): RegisteredOpenRouterModelEntry | null {
  if (!model.video_model_id) {
    return null;
  }

  return {
    capability: "video",
    codename: model.codename,
    description: resolveDescription(model.descriptions, "en-US") ?? model.codename,
    modelId: model.video_model_id,
  };
}

// Each capability queries its own OpenRouter endpoint with fresh: true because catalogs are split by modality and
// users often register brand-new models.
async function modelExistsInOpenRouterCatalog(
  capability: OpenRouterModelCapability,
  modelCodename: string,
): Promise<boolean> {
  const fresh = { fresh: true };
  switch (capability) {
    case "text":
      return Boolean(await getOrFetchOpenRouterCapabilities(modelCodename, fresh));
    case "embedding":
      return Boolean(await getOrFetchOpenRouterEmbeddingModel(modelCodename, fresh));
    case "image":
      return Boolean(await getOrFetchOpenRouterImageModel(modelCodename, fresh));
    case "video":
      return Boolean(await getOrFetchOpenRouterVideoModelCapabilities(modelCodename, fresh));
    case "decision":
      return Boolean(await getOrFetchOpenRouterDecisionModel(modelCodename, fresh));
  }
}

async function upsertScopedOpenRouterLlm(modelCodename: string): Promise<LlmRow | null> {
  const capabilities = await getOrFetchOpenRouterCapabilities(modelCodename);
  if (!capabilities) {
    return null;
  }

  // Read pricing after the capability fetch: an on-demand model is only in the pricing
  // cache once that fetch has populated it.
  const pricing = getOpenRouterPricing(modelCodename);

  const llmId = await llmModelRepo.upsertScopedLlm(
    modelCodename,
    {
      hasTools: capabilities.hasTools,
      seesImages: capabilities.seesImages,
      seesVideos: capabilities.seesVideos,
      seesYoutube: isOpenRouterGeminiModelCodename(modelCodename),
      supportsStructuredOutput: capabilities.supportsStructuredOutput,
    },
    "openrouter",
    pricing
      ? { inputPerMillion: pricing.promptPricePerMillion, outputPerMillion: pricing.completionPricePerMillion }
      : null,
  );
  return llmId ? await llmModelRepo.loadByProviderAndCodename("openrouter", modelCodename) : null;
}

async function upsertScopedOpenRouterEmbeddingModel(modelCodename: string): Promise<EmbeddingModelRow | null> {
  const embeddingModelId = await llmModelRepo.upsertScopedEmbeddingModel(modelCodename);
  return embeddingModelId
    ? await llmModelRepo.loadEmbeddingModelByProviderAndCodename("openrouter", modelCodename)
    : null;
}

async function upsertScopedOpenRouterDiffusionModel(
  modelCodename: string,
  supports?: ImageEndpointSupports,
): Promise<DiffusionModelRow | null> {
  const diffusionModelId = await llmModelRepo.upsertScopedDiffusionModel(modelCodename, "openrouter", supports);
  return diffusionModelId
    ? await llmModelRepo.loadDiffusionModelByProviderAndCodename("openrouter", modelCodename)
    : null;
}

async function upsertScopedOpenRouterVideoModel(modelCodename: string): Promise<VideoGenerationModelRow | null> {
  const videoModelId = await llmModelRepo.upsertScopedVideoModel(modelCodename);
  return videoModelId
    ? await llmModelRepo.loadVideoGenerationModelByProviderAndCodename("openrouter", modelCodename)
    : null;
}

async function loadRegisteredOpenRouterEntriesForCapability(
  scope: OpenRouterModelRegistryScope,
  capability: OpenRouterModelCapability,
): Promise<RegisteredOpenRouterModelEntry[]> {
  switch (capability) {
    case "text":
      return (await llmProviderRepo.loadScopedOpenRouterModels(scope, true))
        .filter((model) => model.is_scoped_registration)
        .map(buildRegisteredEntryFromLlm)
        .filter((model): model is RegisteredOpenRouterModelEntry => model !== null);
    case "embedding":
      return (await llmProviderRepo.loadScopedOpenRouterEmbeddingModels(scope, true))
        .filter((model) => model.is_scoped_registration)
        .map(buildRegisteredEntryFromEmbeddingModel)
        .filter((model): model is RegisteredOpenRouterModelEntry => model !== null);
    case "image":
      return (await llmProviderRepo.loadScopedOpenRouterDiffusionModels(scope, true))
        .filter((model) => model.is_scoped_registration)
        .map(buildRegisteredEntryFromDiffusionModel)
        .filter((model): model is RegisteredOpenRouterModelEntry => model !== null);
    case "video":
      return (await llmProviderRepo.loadScopedOpenRouterVideoGenerationModels(scope, true))
        .filter((model) => model.is_scoped_registration)
        .map(buildRegisteredEntryFromVideoModel)
        .filter((model): model is RegisteredOpenRouterModelEntry => model !== null);
    case "decision":
      return (await llmModelRepo.loadAvailableDecisionModels("openrouter", true, scope))
        .filter((model) => model.is_scoped_registration)
        .map((model) => ({
          capability,
          codename: model.codename,
          description: null,
          modelId: model.decision_model_id,
        }));
  }
}

// Deprecated built-ins must return null here so scopes opting into hidden deprecated models can promote them via
// upsertScopedLlm instead of failing.
async function loadOpenRouterBuiltInEntry(
  capability: OpenRouterModelCapability,
  modelCodename: string,
): Promise<RegisteredOpenRouterModelEntry | null> {
  switch (capability) {
    case "text": {
      const llm = await llmModelRepo.loadByProviderAndCodename("openrouter", modelCodename);
      return llm && !llm.is_scoped_registration && !llm.is_deprecated ? buildRegisteredEntryFromLlm(llm) : null;
    }
    case "embedding": {
      const model = await llmModelRepo.loadEmbeddingModelByProviderAndCodename("openrouter", modelCodename);
      return model && !model.is_scoped_registration && !model.is_deprecated
        ? buildRegisteredEntryFromEmbeddingModel(model)
        : null;
    }
    case "image": {
      const model = await llmModelRepo.loadDiffusionModelByProviderAndCodename("openrouter", modelCodename);
      return model && !model.is_scoped_registration && !model.is_deprecated
        ? buildRegisteredEntryFromDiffusionModel(model)
        : null;
    }
    case "video": {
      const model = await llmModelRepo.loadVideoGenerationModelByProviderAndCodename("openrouter", modelCodename);
      return model && !model.is_scoped_registration && !model.is_deprecated
        ? buildRegisteredEntryFromVideoModel(model)
        : null;
    }
    case "decision": {
      const model = await llmModelRepo.loadDecisionModelByProviderAndCodename("openrouter", modelCodename);
      return model && !model.is_scoped_registration && !model.is_deprecated
        ? { capability, codename: model.codename, description: null, modelId: model.decision_model_id }
        : null;
    }
  }
}

export async function registerOpenRouterModelForScope(
  scope: OpenRouterModelRegistryScope,
  capability: OpenRouterModelCapability,
  modelName: string,
  imageSupports?: ImageEndpointSupports,
): Promise<RegisterOpenRouterModelResult> {
  const normalizedModelName = normalizeModelCodename(modelName);
  if (!normalizedModelName) {
    return { status: "invalid_model" };
  }

  const builtInModel = await loadOpenRouterBuiltInEntry(capability, normalizedModelName);
  if (builtInModel) {
    return {
      status: "already_available",
      model: builtInModel,
    };
  }

  const visibleModels = await loadRegisteredOpenRouterEntriesForCapability(scope, capability);
  const alreadyRegistered = visibleModels.find((model) => model.codename === normalizedModelName);
  if (alreadyRegistered) {
    return {
      status: "already_registered",
      model: alreadyRegistered,
    };
  }

  // Validating before any upsert keeps a typo from creating a scoped row that no request
  // can ever route to and that only shows up later as a provider-side model error.
  if (!(await modelExistsInOpenRouterCatalog(capability, normalizedModelName))) {
    return { status: "invalid_model" };
  }

  switch (capability) {
    case "decision": {
      const discovered = await getOrFetchOpenRouterDecisionModel(normalizedModelName);
      if (!discovered) return { status: "invalid_model" };
      const modelId = await llmModelRepo.upsertDecisionModel({
        provider: "openrouter",
        codename: discovered.id,
        inputTokenLimit: discovered.context_length,
        seesImages: discovered.architecture.input_modalities.includes("image"),
        inputPricePerMillion: Number(discovered.pricing.prompt) * 1_000_000,
        outputPricePerMillion: Number(discovered.pricing.completion) * 1_000_000,
      });
      const registration = await llmProviderRepo.upsertDecisionModelRegistration({
        ...(scope.kind === "server" ? { serverId: scope.ownerId } : { userId: scope.ownerId }),
        decisionModelId: modelId,
      });
      if (!registration) throw new Error("Decision registration write failed");
      log.info(
        `Decision registration ${JSON.stringify({
          provider: "openrouter",
          apiStyle: "openrouter-decisions",
          modelId,
          registrationId: registration.scoped_model_registration_id,
          outcome: "saved",
        })}`,
      );
      return { status: "registered", model: { capability, codename: discovered.id, description: null, modelId } };
    }
    case "text": {
      const llm = await upsertScopedOpenRouterLlm(normalizedModelName);
      const entry = llm ? buildRegisteredEntryFromLlm(llm) : null;
      if (!entry) {
        return { status: "invalid_model" };
      }

      const registration =
        scope.kind === "server"
          ? await llmProviderRepo.upsertOpenRouterModelRegistration({
              serverId: scope.ownerId,
              llmId: entry.modelId,
            })
          : await llmProviderRepo.upsertOpenRouterModelRegistration({
              userId: scope.ownerId,
              llmId: entry.modelId,
            });

      if (!registration) {
        throw new Error(`Failed to register scoped OpenRouter text model ${normalizedModelName}`);
      }

      return {
        status: "registered",
        model: entry,
      };
    }
    case "embedding": {
      const model = await upsertScopedOpenRouterEmbeddingModel(normalizedModelName);
      const entry = model ? buildRegisteredEntryFromEmbeddingModel(model) : null;
      if (!entry) {
        return { status: "invalid_model" };
      }

      const registration =
        scope.kind === "server"
          ? await llmProviderRepo.upsertOpenRouterEmbeddingModelRegistration({
              serverId: scope.ownerId,
              embeddingModelId: entry.modelId,
            })
          : await llmProviderRepo.upsertOpenRouterEmbeddingModelRegistration({
              userId: scope.ownerId,
              embeddingModelId: entry.modelId,
            });

      if (!registration) {
        throw new Error(`Failed to register scoped OpenRouter embedding model ${normalizedModelName}`);
      }

      return {
        status: "registered",
        model: entry,
      };
    }
    case "image": {
      const model = await upsertScopedOpenRouterDiffusionModel(normalizedModelName, imageSupports);
      const entry = model ? buildRegisteredEntryFromDiffusionModel(model) : null;
      if (!entry) {
        return { status: "invalid_model" };
      }

      const registration =
        scope.kind === "server"
          ? await llmProviderRepo.upsertOpenRouterImageModelRegistration({
              serverId: scope.ownerId,
              diffusionModelId: entry.modelId,
            })
          : await llmProviderRepo.upsertOpenRouterImageModelRegistration({
              userId: scope.ownerId,
              diffusionModelId: entry.modelId,
            });

      if (!registration) {
        throw new Error(`Failed to register scoped OpenRouter image model ${normalizedModelName}`);
      }

      return {
        status: "registered",
        model: entry,
      };
    }
    case "video": {
      const model = await upsertScopedOpenRouterVideoModel(normalizedModelName);
      const entry = model ? buildRegisteredEntryFromVideoModel(model) : null;
      if (!entry) {
        return { status: "invalid_model" };
      }

      const registration =
        scope.kind === "server"
          ? await llmProviderRepo.upsertOpenRouterVideoModelRegistration({
              serverId: scope.ownerId,
              videoModelId: entry.modelId,
            })
          : await llmProviderRepo.upsertOpenRouterVideoModelRegistration({
              userId: scope.ownerId,
              videoModelId: entry.modelId,
            });

      if (!registration) {
        throw new Error(`Failed to register scoped OpenRouter video model ${normalizedModelName}`);
      }

      return {
        status: "registered",
        model: entry,
      };
    }
  }
}

export async function registerHostedSpeechModelForScope(
  scope: OpenRouterModelRegistryScope,
  provider: string,
  modelName: string,
  replacedModelId?: number,
  speechMode?: VoiceSourceMode,
  speechMarkup?: SpeechScriptMarkup,
): Promise<RegisterOpenRouterModelResult | { status: "speech_mode_mismatch"; mode: VoiceSourceMode }> {
  const catalogProvider = findProviderOption(provider)?.catalogProvider ?? provider;
  const codename = normalizeModelCodename(modelName);
  if (!codename || codename.length > 200) return { status: "invalid_model" };
  const spec = catalogProvider === "openrouter" ? findOpenRouterSpeechModel(codename) : null;
  if (provider === "openrouter" && speechMode && spec && spec.shape !== speechMode)
    return { status: "speech_mode_mismatch", mode: spec.shape };
  const registerScoped = provider === "openrouter" && !spec;
  let model: SpeechModelRow | undefined;
  if (!registerScoped) {
    const models = await llmModelRepo.loadAvailableSpeechModels(catalogProvider, scope);
    model = models.find((entry) => entry.codename === codename && (!spec || !entry.is_scoped_registration));
  }
  if (catalogProvider === "openrouter") {
    const requestedMode = provider === "openrouter" ? speechMode : model?.voice_mode;
    if (!requestedMode || requestedMode === "auto") return { status: "invalid_model" };
    if (!(await validateOpenRouterSpeechModel(codename, requestedMode))) return { status: "invalid_model" };
    if (registerScoped) model = await llmModelRepo.ensureSpeechModel(provider, codename, requestedMode, speechMarkup);
  }
  if (!model || model.is_deprecated) return { status: "invalid_model" };
  const modelId = model.speech_model_id;
  const mode = model.voice_mode === "auto" ? undefined : model.voice_mode;
  if (
    !(await writeProviderSpeechSelection({ scope, provider, modelId, mode, register: true, replacedModelId }, () =>
      setHostedSpeechSelection(scope, modelId, mode, true, replacedModelId),
    ))
  ) {
    if (model.is_scoped_registration) await llmModelRepo.deleteOrphanedSpeechModel(modelId);
    return { status: "write_failed" };
  }
  return {
    status: "registered",
    model: {
      capability: "speech",
      codename,
      modelId,
      description: resolveDescription(model.descriptions, "en-US"),
    },
  };
}

// Google and Vertex accept only seeded transcription rows because neither publishes a live transcription catalog to
// validate against, unlike OpenRouter.
export async function registerHostedTranscriptionModelForScope(
  scope: OpenRouterModelRegistryScope,
  provider: string,
  modelName: string,
  replacedModelId?: number,
): Promise<RegisterOpenRouterModelResult> {
  const codename = normalizeModelCodename(modelName);
  if (!codename || codename.length > 200 || findProviderOption(provider)) return { status: "invalid_model" };
  let model: TranscriptionModelRow | null;
  if (provider === "openrouter") {
    if (!(await validateOpenRouterTranscriptionModel(codename))) return { status: "invalid_model" };
    model = await llmModelRepo.ensureTranscriptionModel(provider, codename);
  } else {
    model =
      (await llmModelRepo.loadAvailableTranscriptionModels(provider, scope)).find(
        (entry) => entry.codename === codename,
      ) ?? null;
  }
  if (!model || model.is_deprecated) return { status: "invalid_model" };
  if (
    !(await setHostedTranscriptionSelection(scope, model.transcription_model_id, {
      register: true,
      replacedModelId,
    }))
  ) {
    if (model.is_scoped_registration) await llmModelRepo.deleteOrphanedTranscriptionModel(model.transcription_model_id);
    return { status: "write_failed" };
  }
  if (replacedModelId !== undefined && replacedModelId !== model.transcription_model_id) {
    await llmModelRepo.deleteOrphanedTranscriptionModel(replacedModelId);
  }
  return {
    status: "registered",
    model: {
      capability: "transcription",
      codename: model.codename,
      modelId: model.transcription_model_id,
      description: resolveDescription(model.descriptions, "en-US"),
    },
  };
}
