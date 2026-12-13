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
import { findOpenRouterSpeechModel } from "@/providers/openrouter/openrouterSpeechModels";
import {
  loadElevenLabsSpeechSelection,
  loadHostedSpeechSelection,
  loadHostedTranscriptionSelections,
  type HostedSpeechSelection,
  type HostedTranscriptionSelection,
} from "@/utils/db/repositories/SpeechRepository";
import { log } from "@/utils/misc/logger";
import { buildCustomProviderName } from "@/utils/provider/customProviderUtils";
import { decryptApiKey } from "@/utils/security/crypto";
import { storedCredentialUsageContext } from "@/utils/security/apiKeyRetention";
import type { GenerationModelSelection } from "@/types/provider/generationModels";
import { llmModelRepo, llmProviderRepo } from "@/utils/db/repositories";
import { GenerationModelUnavailableError, validateGenerationModelSelection } from "@/utils/provider/generationModels";
import { supportsSpeechMode } from "@/utils/speech/voiceSourceCapabilities";
import {
  loadActiveEndpoint,
  loadEndpointCredentials,
  loadSpeechRoutingPolicy,
} from "@/utils/db/repositories/SpeechRepository";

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

export function speechModelScriptMarkup(
  model: Pick<SpeechModelRow, "provider" | "codename">,
): "plain" | "bracket-tags" {
  if (model.provider === "elevenlabs") return elevenLabsScriptMarkup(model.codename);
  const spec = model.provider === "openrouter" ? findOpenRouterSpeechModel(model.codename) : null;
  return spec?.shape === "clone" ? spec.scriptMarkup : "plain";
}

export function hostedSpeechScriptMarkup(target: HostedSpeechTarget): "plain" | "bracket-tags" {
  return speechModelScriptMarkup(target.model);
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

export function speechTargetLabel(target: SpeechTargetResult | null | undefined): string {
  return target?.kind === "hosted-model" ? target.model.codename : (target?.endpoint.label ?? "ElevenLabs");
}

async function resolveActiveEndpointByCapability(
  serverId: number,
  capability: VoiceSourceMode | "transcription",
): Promise<SpeechEndpointResult | null> {
  try {
    const endpoint = await loadActiveEndpoint(serverId, capability);

    if (!endpoint?.connection_id) {
      return null;
    }

    if (!endpoint.requires_auth) {
      return { endpoint, apiKey: "" };
    }

    const providerName = buildCustomProviderName(endpoint.connection_id);
    const configRow = await loadEndpointCredentials(serverId, providerName);

    if (!configRow?.api_key) {
      log.warn(
        `[SpeechResolver] No credentials found for ${capability} endpoint "${endpoint.label}" on server ${serverId}`,
      );
      return null;
    }

    let apiKey: string;
    try {
      apiKey = await decryptApiKey(configRow.api_key, configRow.key_version);
    } catch {
      log.warn(`[SpeechResolver] Failed to decrypt credentials for ${capability} endpoint on server ${serverId}`);
      return null;
    }

    if (!apiKey) {
      return null;
    }

    return { endpoint, apiKey, usageContext: await storedCredentialUsageContext(configRow.api_key, apiKey) };
  } catch (error) {
    log.warn(`[SpeechResolver] Error resolving ${capability} endpoint for server ${serverId}`, error);
    return null;
  }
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
  if (!selection) return null;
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

async function resolveServerTranscriptionTarget(
  serverId: number,
  selection: HostedTranscriptionSelection | null,
): Promise<TranscriptionTarget | null> {
  return (
    (await decryptTranscriptionSelection(selection)) ??
    (await resolveActiveEndpointByCapability(serverId, "transcription").then((endpoint) =>
      endpoint ? { ...endpoint, kind: "custom-endpoint" as const } : null,
    ))
  );
}

export async function resolveConfiguredServerTranscriptionTarget(
  serverId: number,
): Promise<TranscriptionTarget | null> {
  return resolveServerTranscriptionTarget(serverId, (await loadHostedTranscriptionSelections(serverId)).server);
}

export async function resolveTranscriptionTargets(
  serverId: number,
  senderUserId: number | null,
): Promise<TranscriptionTarget[]> {
  const [selections, policy] = await Promise.all([
    loadHostedTranscriptionSelections(serverId, senderUserId ?? undefined),
    loadSpeechRoutingPolicy(serverId, senderUserId),
  ]);
  const personal = await decryptTranscriptionSelection(selections.personal);
  if (!policy.serverAllowed) return personal ? [personal] : [];
  if (personal && !policy.fallbackEnabled) return [personal];
  const server = await resolveServerTranscriptionTarget(serverId, selections.server);
  return [personal, server].filter((target): target is TranscriptionTarget => target !== null);
}

export async function resolveSpeechTargets(
  serverId: number,
  userId?: number,
  modelSelection?: GenerationModelSelection | null,
  hasElevenLabsVoice = false,
): Promise<SpeechTargets> {
  if (modelSelection) {
    if (modelSelection.kind !== "speech" && modelSelection.kind !== "speech-endpoint")
      throw new GenerationModelUnavailableError();
    await validateGenerationModelSelection(serverId, userId ?? null, modelSelection);
    const saved =
      modelSelection.source === "personal" && userId !== undefined
        ? await llmProviderRepo.loadUserSavedProviderConfig(userId, modelSelection.provider)
        : modelSelection.source === "server"
          ? await llmProviderRepo.loadSavedProviderConfig(serverId, modelSelection.provider)
          : null;
    let target: SpeechTargetResult;
    if (modelSelection.kind === "speech-endpoint") {
      const personal = modelSelection.source === "personal";
      const ownerId = personal ? userId : serverId;
      if (ownerId === undefined) throw new GenerationModelUnavailableError();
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
  const policy =
    userId === undefined
      ? { serverAllowed: true, fallbackEnabled: true }
      : await loadSpeechRoutingPolicy(serverId, userId);
  const serverAllowed = policy.serverAllowed;
  const denials: Partial<Record<VoiceSourceMode, ProviderRequestDeniedError>> = {};
  async function resolve(mode: VoiceSourceMode): Promise<SpeechTargetResult | null> {
    const hosted = await loadHostedSpeechSelection(
      serverId,
      mode,
      userId,
      isSupporterBillingEnabled(resolveEnvironment()),
    );
    if (hosted) {
      if (hosted.owner.kind === "server" && !serverAllowed) return null;
      try {
        return await resolveHostedSpeechTarget(hosted);
      } catch (error) {
        if (hosted.owner.kind === "personal" && isUnavailablePersonalSubscription(error)) {
          if (!serverAllowed || !policy.fallbackEnabled) return null;
          const fallback = await resolveSpeechTargets(serverId);
          if (fallback.denials?.[mode]) denials[mode] = fallback.denials[mode];
          return fallback[mode];
        }
        const denied = findProviderRequestDeniedError(error);
        if (denied) denials[mode] = denied;
        log.warn("SpeechResolver: hosted credential unavailable", error, {
          serverId,
          metadata: { mode, owner: hosted.owner },
        });
        return null;
      }
    }
    if (!serverAllowed) return null;
    const endpoint = await resolveActiveEndpointByCapability(serverId, mode);
    return endpoint ? { ...endpoint, kind: "custom-endpoint", owner: { kind: "server", ownerId: serverId } } : null;
  }
  const [design, clone] = await Promise.all([resolve("design"), resolve("clone")]);
  const cloneElevenLabs = isElevenLabsTarget(clone) ? clone : null;
  const elevenLabs = hasElevenLabsVoice
    ? ((cloneElevenLabs?.owner.kind === "personal" ? cloneElevenLabs : null) ??
      (userId === undefined ? null : await resolveRegisteredElevenLabsTarget({ kind: "personal", ownerId: userId })) ??
      (serverAllowed
        ? (cloneElevenLabs ?? (await resolveRegisteredElevenLabsTarget({ kind: "server", ownerId: serverId })))
        : null))
    : null;
  return {
    design,
    clone,
    ...(elevenLabs ? { elevenLabs } : {}),
    ...(Object.keys(denials).length > 0 ? { denials } : {}),
  };
}

async function resolveHostedSpeechTarget(hosted: HostedSpeechSelection): Promise<HostedSpeechTarget> {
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
