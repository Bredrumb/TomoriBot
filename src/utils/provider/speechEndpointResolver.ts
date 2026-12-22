import {
  findProviderRequestDeniedError,
  type ProviderRequestDeniedError,
  type ProviderUsageContext,
} from "@/utils/provider/providerUsage";
import { findProviderOption } from "@/utils/provider/providerOptionRegistry";
import { isUnavailablePersonalSubscription } from "@/utils/provider/credentialResolver";
import { isSupporterBillingEnabled } from "@/modules/supporter-billing/config";
import { resolveEnvironment } from "@/types/config";
import type { VoiceSourceMode } from "@/utils/speech/voiceSourceCapabilities";
import { createHash } from "node:crypto";
import type { OpenRouterModelScope } from "@/utils/db/repositories/LlmModelRepository";
import { elevenLabsScriptMarkup } from "@/utils/audio/elevenLabsShared";
import type { CustomEndpointRow, SpeechModelRow } from "@/types/db/schema";
import { resolveOpenRouterSpeechSpec } from "@/providers/openrouter/openrouterSpeechModels";
import {
  loadActiveEndpoint,
  loadElevenLabsSpeechSelection,
  loadEndpointCredentials,
  loadHostedSpeechSelection,
  loadHostedTranscriptionSelections,
  loadSpeechRoutingPolicy,
  type HostedSpeechSelection,
  type HostedTranscriptionSelection,
} from "@/utils/db/repositories/SpeechRepository";
import { log } from "@/utils/misc/logger";
import { buildCustomProviderName } from "@/utils/provider/customProviderUtils";
import {
  isIrodoriV5Endpoint,
  readSpeechEndpointSettings,
  type SpeechScriptMarkup,
} from "@/utils/provider/customSpeechEndpointSettings";
import { decryptApiKey } from "@/utils/security/crypto";
import { storedCredentialUsageContext } from "@/utils/security/apiKeyRetention";
import type { GenerationModelSelection } from "@/types/provider/generationModels";
import { llmModelRepo, llmProviderRepo } from "@/utils/db/repositories";
import { GenerationModelUnavailableError, validateGenerationModelSelection } from "@/utils/provider/generationModels";
import { supportsSpeechMode } from "@/utils/speech/voiceSourceCapabilities";

interface SpeechEndpointResult {
  usageContext?: ProviderUsageContext;
  endpoint: CustomEndpointRow;
  // Sentinel empty string when requires_auth is false, since local endpoints with no auth require no key.
  apiKey: string;
}

export type HostedSpeechTarget = Omit<HostedSpeechSelection, "apiKey" | "keyVersion"> & {
  kind: "hosted-model";
  endpoint: null;
  apiKey: string;
  usageContext?: ProviderUsageContext;
};

export type SpeechTargetResult =
  | (SpeechEndpointResult & { kind: "custom-endpoint"; owner: OpenRouterModelScope })
  | HostedSpeechTarget;

export type ElevenLabsSpeechTarget = HostedSpeechTarget & { model: { provider: "elevenlabs" } };

export interface SpeechTargets {
  design: SpeechTargetResult | null;
  clone: SpeechTargetResult | null;
  elevenLabs?: ElevenLabsSpeechTarget;
  denials?: Partial<Record<VoiceSourceMode, ProviderRequestDeniedError>>;
}

export function isElevenLabsTarget(target: SpeechTargetResult | null | undefined): target is ElevenLabsSpeechTarget {
  return target?.kind === "hosted-model" && target.model.provider === "elevenlabs";
}

export function speechTargetForSource(
  targets: SpeechTargets,
  shape: "clone" | "design" | "server-voice" | "elevenlabs" | undefined,
): SpeechTargetResult | null {
  if (shape === "elevenlabs") return targets.elevenLabs ?? (isElevenLabsTarget(targets.clone) ? targets.clone : null);
  if (shape === "server-voice") return targets.clone;
  return shape ? targets[shape] : null;
}

export function speechTargetSource(target: SpeechTargetResult | null | undefined) {
  return target?.kind === "hosted-model" ? target.model : (target?.endpoint ?? null);
}

export function speechModelScriptMarkup(model: SpeechModelRow): SpeechScriptMarkup {
  if (model.provider === "elevenlabs") return elevenLabsScriptMarkup(model.codename);
  const spec = resolveOpenRouterSpeechSpec(model);
  return spec?.shape === "clone" ? spec.scriptMarkup : "plain";
}

export function hostedSpeechScriptMarkup(target: HostedSpeechTarget): SpeechScriptMarkup {
  return speechModelScriptMarkup(target.model);
}

export function speechScriptVariant(target: SpeechTargetResult): SpeechScriptMarkup | "breeze" | "irodori" {
  if (target.kind === "hosted-model") return hostedSpeechScriptMarkup(target);
  if (target.endpoint.api_style === "breeze-tts-2") return "breeze";
  return isIrodoriV5Endpoint(target.endpoint) ? "irodori" : readSpeechEndpointSettings(target.endpoint).scriptMarkup;
}

export function speechTargetFingerprint(target: SpeechTargetResult | null | undefined): string {
  if (!target) return "none";
  return createHash("sha256")
    .update(
      JSON.stringify(
        target.kind === "hosted-model"
          ? [
              target.kind,
              target.model.speech_model_id,
              target.model.provider,
              target.model.codename,
              target.model.voice_mode,
              target.owner,
              target.credentialId,
              target.credentialRevision,
              target.credentialProvider,
              target.usageContext,
              target.apiKey,
            ]
          : [
              target.kind,
              target.endpoint.custom_endpoint_id,
              target.endpoint.connection_id,
              target.endpoint.api_style,
              target.endpoint.endpoint_url,
              target.endpoint.extra_config,
              target.endpoint.behavior?.zonos_model,
              target.endpoint.behavior?.zonos_mood_steering,
              target.endpoint.behavior?.zonos_reference_helper,
              target.owner,
              target.apiKey,
            ],
      ),
    )
    .digest("hex");
}

export function speechProviderDisplaySource(target: SpeechTargetResult | TranscriptionTarget) {
  return target.kind === "hosted-model" ? target.model.provider : { label: target.endpoint.label };
}

export function speechTargetLabel(target: SpeechTargetResult | null | undefined): string {
  return target?.kind === "hosted-model" ? target.model.codename : (target?.endpoint.label ?? "ElevenLabs");
}

type SpeechEndpointResolution =
  | { target: SpeechEndpointResult; failureReason?: never }
  | { target: null; failureReason: "no_endpoint" | "missing_api_key" };

async function resolveCustomSpeechEndpoint(
  serverId: number,
  capability: "speech" | "transcription" | VoiceSourceMode,
  connectionId?: number,
): Promise<SpeechEndpointResolution> {
  const endpoint = await loadActiveEndpoint(serverId, capability, connectionId);
  if (!endpoint?.connection_id) return { target: null, failureReason: "no_endpoint" };

  if (!endpoint.requires_auth) return { target: { endpoint, apiKey: "" } };

  try {
    const configRow = await loadEndpointCredentials(serverId, buildCustomProviderName(endpoint.connection_id));
    if (configRow?.api_key) {
      const apiKey = await decryptApiKey(configRow.api_key, configRow.key_version);
      if (apiKey) {
        return {
          target: { endpoint, apiKey, usageContext: await storedCredentialUsageContext(configRow.api_key, apiKey) },
        };
      }
    }
  } catch (error) {
    log.warn("Speech endpoint credentials unavailable", error, { serverId, metadata: { capability } });
  }
  return { target: null, failureReason: "missing_api_key" };
}

export type TranscriptionTarget =
  | (SpeechEndpointResult & { kind: "custom-endpoint" })
  | (Omit<HostedTranscriptionSelection, "apiKey" | "keyVersion"> & {
      kind: "hosted-model";
      apiKey: string;
      usageContext?: ProviderUsageContext;
    });

export async function resolveRegisteredElevenLabsTarget(
  owner: OpenRouterModelScope,
): Promise<ElevenLabsSpeechTarget | null> {
  try {
    const selection = await loadElevenLabsSpeechSelection(owner);
    const target = selection ? await resolveHostedSpeechTarget(selection) : null;
    return isElevenLabsTarget(target) ? target : null;
  } catch (error) {
    log.warn("SpeechResolver: ElevenLabs credential unavailable", error, { metadata: { owner } });
    return null;
  }
}

async function decryptTranscriptionSelection(
  selection: HostedTranscriptionSelection | null,
): Promise<TranscriptionTarget | null> {
  if (!selection?.apiKey || selection.model.is_deprecated) return null;
  try {
    const apiKey = await decryptApiKey(selection.apiKey, selection.keyVersion);
    return apiKey
      ? {
          ...selection,
          kind: "hosted-model",
          apiKey,
          usageContext:
            selection.model.provider === "vertex"
              ? undefined
              : await storedCredentialUsageContext(selection.apiKey, apiKey),
        }
      : null;
  } catch (error) {
    log.warn("SpeechResolver: transcription credential unavailable", error, {
      metadata: { owner: selection.owner, provider: selection.model.provider },
    });
    return null;
  }
}

async function resolveServerTranscription(
  serverId: number,
  selection: HostedTranscriptionSelection | null,
  connectionId?: number,
): Promise<{ target: TranscriptionTarget | null; failureReason?: "no_endpoint" | "missing_api_key" }> {
  const hosted = connectionId === undefined ? await decryptTranscriptionSelection(selection) : null;
  if (hosted) return { target: hosted };
  const custom = await resolveCustomSpeechEndpoint(serverId, "transcription", connectionId);
  if (custom.target) return { target: { ...custom.target, kind: "custom-endpoint" } };
  return {
    target: null,
    failureReason: selection && connectionId === undefined ? "missing_api_key" : custom.failureReason,
  };
}

export async function resolveConfiguredServerTranscriptionTarget(
  serverId: number,
): Promise<TranscriptionTarget | null> {
  const { server } = await loadHostedTranscriptionSelections(serverId);
  return (await resolveServerTranscription(serverId, server)).target;
}

export async function resolveTranscriptionRoute(
  serverId: number,
  userId: number | null,
  serverConnectionId?: number,
  sharedPolicy?: ReturnType<typeof loadSpeechRoutingPolicy>,
): Promise<{ targets: TranscriptionTarget[]; failureReason?: "no_endpoint" | "missing_api_key" }> {
  const [selections, policy] = await Promise.all([
    loadHostedTranscriptionSelections(serverId, userId ?? undefined),
    sharedPolicy ?? loadSpeechRoutingPolicy(serverId, userId),
  ]);
  const personal = await decryptTranscriptionSelection(selections.personal);
  if (!policy.serverAllowed || (selections.personal && !policy.fallbackEnabled)) {
    return personal ? { targets: [personal] } : { targets: [], failureReason: "missing_api_key" };
  }

  const server = await resolveServerTranscription(serverId, selections.server, serverConnectionId);
  const targets = [personal, server.target].filter((target): target is TranscriptionTarget => target !== null);
  if (targets.length > 0) return { targets };

  return { targets, failureReason: selections.personal ? "missing_api_key" : server.failureReason };
}

export async function resolveTranscriptionTargets(
  serverId: number,
  userId: number | null,
): Promise<TranscriptionTarget[]> {
  return (await resolveTranscriptionRoute(serverId, userId)).targets;
}

export async function resolveSpeechTargets(
  serverId: number,
  userId?: number | null,
  modelSelection?: GenerationModelSelection | null,
  hasElevenLabsVoice = false,
  serverConnectionId?: number,
  sharedPolicy?: ReturnType<typeof loadSpeechRoutingPolicy>,
): Promise<SpeechTargets & { failureReason?: "no_endpoint" | "missing_api_key" }> {
  if (modelSelection) {
    if (modelSelection.kind !== "speech" && modelSelection.kind !== "speech-endpoint")
      throw new GenerationModelUnavailableError();
    await validateGenerationModelSelection(serverId, userId ?? null, modelSelection);
    const saved =
      modelSelection.source === "personal" && userId != null
        ? await llmProviderRepo.loadUserSavedProviderConfig(userId, modelSelection.provider)
        : modelSelection.source === "server"
          ? await llmProviderRepo.loadSavedProviderConfig(serverId, modelSelection.provider)
          : null;
    let target: SpeechTargetResult;
    if (modelSelection.kind === "speech-endpoint") {
      const personal = modelSelection.source === "personal";
      const ownerId = personal ? userId : serverId;
      if (ownerId == null) throw new GenerationModelUnavailableError();
      const endpoints = personal
        ? await llmProviderRepo.loadCustomEndpointsForUser(ownerId)
        : await llmProviderRepo.loadCustomEndpointsForServer(ownerId);
      const endpoint = endpoints.find(
        (entry) =>
          entry.capability === "speech" &&
          entry.custom_endpoint_id === modelSelection.modelId &&
          buildCustomProviderName(entry.connection_id) === modelSelection.provider &&
          (!personal || entry.api_style === "breeze-tts-2"),
      );
      if (!endpoint || (endpoint.requires_auth && !saved?.api_key)) throw new GenerationModelUnavailableError();
      const apiKey =
        endpoint.requires_auth && saved?.api_key ? await decryptApiKey(saved.api_key, saved.key_version) : "";
      if (endpoint.requires_auth && !apiKey) throw new GenerationModelUnavailableError();
      target = {
        kind: "custom-endpoint",
        endpoint,
        apiKey,
        owner: { kind: modelSelection.source, ownerId },
        usageContext: saved?.api_key && apiKey ? await storedCredentialUsageContext(saved.api_key, apiKey) : undefined,
      };
    } else {
      const model = await llmModelRepo.loadSpeechModelById(modelSelection.modelId);
      if (!model || !saved) throw new GenerationModelUnavailableError();
      const personal = "user_id" in saved;
      const credentialId = personal ? saved.user_saved_config_id : saved.saved_config_id;
      if (credentialId === undefined) throw new GenerationModelUnavailableError();
      target = await resolveHostedSpeechTarget({
        model,
        apiKey: saved.api_key,
        keyVersion: saved.key_version,
        owner: personal ? { kind: "personal", ownerId: saved.user_id } : { kind: "server", ownerId: serverId },
        credentialId,
        credentialRevision: saved.credential_revision,
        credentialProvider: modelSelection.provider,
      });
    }
    const source = speechTargetSource(target);
    return {
      design: source && supportsSpeechMode(source, "design") ? target : null,
      clone: source && supportsSpeechMode(source, "clone") ? target : null,
    };
  }
  const policy = await (sharedPolicy ?? (userId === undefined ? null : loadSpeechRoutingPolicy(serverId, userId)));
  const modes = ["design", "clone"] as const;
  const [designSelection, cloneSelection] = await Promise.all(
    modes.map((mode) =>
      loadHostedSpeechSelection(serverId, mode, userId ?? undefined, isSupporterBillingEnabled(resolveEnvironment())),
    ),
  );
  const personalSelected = [designSelection, cloneSelection].some((selection) => selection?.owner.kind === "personal");
  const allowServer = (!policy || policy.serverAllowed) && (policy?.fallbackEnabled !== false || !personalSelected);
  const override =
    allowServer && serverConnectionId !== undefined
      ? await resolveCustomSpeechEndpoint(serverId, "speech", serverConnectionId)
      : null;
  const denials: Partial<Record<VoiceSourceMode, ProviderRequestDeniedError>> = {};
  let missingKey = !allowServer;
  async function resolve(
    mode: VoiceSourceMode,
    hosted: HostedSpeechSelection | null,
  ): Promise<SpeechTargetResult | null> {
    if (hosted?.owner.kind === "personal" || (hosted && allowServer && !override)) {
      try {
        return await resolveHostedSpeechTarget(hosted);
      } catch (error) {
        if (hosted.owner.kind === "personal" && isUnavailablePersonalSubscription(error)) {
          if (!allowServer) return null;
          const fallback = await resolveSpeechTargets(serverId, undefined, undefined, false, serverConnectionId);
          if (fallback.denials?.[mode]) denials[mode] = fallback.denials[mode];
          return fallback[mode];
        }
        missingKey = true;
        const denied = findProviderRequestDeniedError(error);
        if (denied) denials[mode] = denied;
        log.warn("SpeechResolver: hosted credential unavailable", error, {
          serverId,
          metadata: { mode, owner: hosted.owner },
        });
        return null;
      }
    }
    if (!allowServer) return null;
    const resolution = override ?? (await resolveCustomSpeechEndpoint(serverId, mode));
    if (resolution.failureReason === "missing_api_key") missingKey = true;
    const endpoint = resolution.target;
    return endpoint && supportsSpeechMode(endpoint.endpoint, mode)
      ? { ...endpoint, kind: "custom-endpoint", owner: { kind: "server", ownerId: serverId } }
      : null;
  }
  const [design, clone] = await Promise.all([resolve("design", designSelection), resolve("clone", cloneSelection)]);
  const cloneElevenLabs = isElevenLabsTarget(clone) ? clone : null;
  const elevenLabs = hasElevenLabsVoice
    ? ((cloneElevenLabs?.owner.kind === "personal" ? cloneElevenLabs : null) ??
      (userId == null ? null : await resolveRegisteredElevenLabsTarget({ kind: "personal", ownerId: userId })) ??
      (allowServer && serverConnectionId === undefined
        ? (cloneElevenLabs ?? (await resolveRegisteredElevenLabsTarget({ kind: "server", ownerId: serverId })))
        : null))
    : null;
  return {
    design,
    clone,
    ...(elevenLabs ? { elevenLabs } : {}),
    ...(!design && !clone ? { failureReason: missingKey ? "missing_api_key" : "no_endpoint" } : {}),
    ...(Object.keys(denials).length > 0 ? { denials } : {}),
  };
}

async function resolveHostedSpeechTarget(hosted: HostedSpeechSelection): Promise<HostedSpeechTarget> {
  if (hosted.model.is_deprecated) throw new GenerationModelUnavailableError();
  const option = findProviderOption(hosted.credentialProvider);
  let apiKey: string | null = null;
  let usageContext: ProviderUsageContext | undefined;
  if (option) {
    const capability = hosted.model.voice_mode === "clone" ? "speech-clone" : "speech-design";
    if (
      !option.capabilities.includes(capability) ||
      !(await option.availability(hosted.owner)).eligible ||
      !option.selection.resolveCredentials
    )
      throw new GenerationModelUnavailableError();
    const credentials = await option.selection.resolveCredentials({
      scope: hosted.owner,
      capability,
      modelId: hosted.model.speech_model_id,
    });
    apiKey = credentials?.apiKey ?? null;
    usageContext = credentials?.usageContext;
  } else if (hosted.apiKey) {
    apiKey = await decryptApiKey(hosted.apiKey, hosted.keyVersion);
    if (hosted.model.provider !== "vertex") usageContext = await storedCredentialUsageContext(hosted.apiKey, apiKey);
  }
  if (!apiKey) throw new GenerationModelUnavailableError();
  return { ...hosted, kind: "hosted-model", endpoint: null, apiKey, usageContext };
}
