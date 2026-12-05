import {
  findProviderRequestDeniedError,
  type ProviderRequestDeniedError,
  type ProviderUsageContext,
} from "@/utils/provider/providerUsage";
import { findProviderOption } from "@/utils/provider/providerOptionRegistry";
import type { VoiceSourceMode } from "@/utils/speech/voiceSourceCapabilities";
import { createHash } from "node:crypto";
import type { OpenRouterModelScope } from "@/utils/db/repositories/LlmModelRepository";
import { getActivePersonalProviderForCapability } from "@/utils/provider/personalProviderHelpers";
import type { CustomEndpointRow } from "@/types/db/schema";
import { findOpenRouterSpeechModel } from "@/providers/openrouter/openrouterSpeechModels";
import {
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
  owner: OpenRouterModelScope;
  credential?: { id: number; revision: number };
  usageContext?: ProviderUsageContext;
  endpoint: CustomEndpointRow;
  // Sentinel empty string when requires_auth is false, since local endpoints with no auth require no key.
  apiKey: string;
}

export type SpeechTargetResult =
  | (SpeechEndpointResult & { kind: "custom-endpoint" })
  | (Omit<HostedSpeechSelection, "apiKey" | "keyVersion"> & {
      kind: "hosted-model";
      endpoint: null;
      apiKey: string;
      usageContext?: ProviderUsageContext;
    });

export interface SpeechTargets {
  design: SpeechTargetResult | null;
  clone: SpeechTargetResult | null;
  elevenLabs?: Extract<SpeechTargetResult, { kind: "custom-endpoint" }>;
  denials?: Partial<Record<VoiceSourceMode, ProviderRequestDeniedError>>;
}

export function speechTargetForSource(
  targets: SpeechTargets,
  shape: "clone" | "design" | "elevenlabs" | undefined,
): SpeechTargetResult | null {
  if (shape === "elevenlabs") {
    return targets.elevenLabs ?? (targets.clone?.endpoint?.api_style === "elevenlabs" ? targets.clone : null);
  }
  return shape ? targets[shape] : null;
}

export function speechTargetSource(target: SpeechTargetResult | null | undefined) {
  return target?.kind === "hosted-model" ? target.model : (target?.endpoint ?? null);
}

export function hostedSpeechScriptMarkup(
  target: Extract<SpeechTargetResult, { kind: "hosted-model" }>,
): "plain" | "bracket-tags" {
  const spec = target.model.provider === "openrouter" ? findOpenRouterSpeechModel(target.model.codename) : null;
  return spec?.shape === "clone" ? spec.scriptMarkup : "plain";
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
              target.credential,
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
  const endpoint = await loadActiveEndpoint(serverId, capability);
  return endpoint ? decryptEndpoint(endpoint, { kind: "server", ownerId: serverId }) : null;
}

async function decryptEndpoint(
  endpoint: CustomEndpointRow,
  owner: OpenRouterModelScope,
): Promise<SpeechEndpointResult | null> {
  try {
    if (!endpoint.connection_id) return null;
    if (!endpoint.requires_auth) return { endpoint, owner, apiKey: "" };

    const providerName = buildCustomProviderName(endpoint.connection_id);
    const configRow = await loadEndpointCredentials(owner, providerName);

    if (!configRow?.api_key) {
      log.warn(`[SpeechResolver] No credentials found for endpoint "${endpoint.label}"`, { metadata: { owner } });
      return null;
    }

    let apiKey: string;
    try {
      apiKey = await decryptApiKey(configRow.api_key, configRow.key_version);
    } catch {
      log.warn("[SpeechResolver] Failed to decrypt endpoint credentials", { metadata: { owner } });
      return null;
    }

    if (!apiKey) {
      return null;
    }

    return {
      endpoint,
      owner,
      apiKey,
      credential: { id: configRow.id, revision: configRow.credential_revision },
      usageContext: await storedCredentialUsageContext(configRow.api_key, apiKey),
    };
  } catch (error) {
    log.warn("[SpeechResolver] Error resolving speech endpoint", error, { metadata: { owner } });
    return null;
  }
}

async function resolvePersonalEndpoint(
  userId: number,
  capability: "speech_clone" | "transcription",
): Promise<(SpeechEndpointResult & { kind: "custom-endpoint" }) | null> {
  const rows = await llmProviderRepo.loadUserSavedProviderConfigs(userId);
  const selected = getActivePersonalProviderForCapability(rows, capability);
  if (!selected?.api_key || !selected.provider.startsWith("custom:")) return null;
  const style = capability === "speech_clone" ? "elevenlabs" : "elevenlabs-transcription";
  const endpoint = (await llmProviderRepo.loadCustomEndpointsForUser(userId)).find(
    (entry) => entry.api_style === style && `custom:${entry.connection_id}` === selected.provider,
  );
  if (!endpoint) return null;
  const resolved = await decryptEndpoint(endpoint, { kind: "personal", ownerId: userId });
  return resolved?.apiKey ? { ...resolved, kind: "custom-endpoint" } : null;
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
): Promise<Extract<SpeechTargetResult, { kind: "custom-endpoint" }> | null> {
  const endpoints =
    owner.kind === "personal"
      ? await llmProviderRepo.loadCustomEndpointsForUser(owner.ownerId)
      : await llmProviderRepo.loadCustomEndpointsForServer(owner.ownerId);
  for (const endpoint of endpoints) {
    if (endpoint.api_style !== "elevenlabs") continue;
    const resolved = await decryptEndpoint(endpoint, owner);
    if (resolved?.apiKey) return { ...resolved, kind: "custom-endpoint" };
  }
  return null;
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

export async function resolveTranscriptionTargets(serverId: number, userId?: number): Promise<TranscriptionTarget[]> {
  const [selections, policy] = await Promise.all([
    loadHostedTranscriptionSelections(serverId, userId),
    userId === undefined ? null : loadSpeechRoutingPolicy(serverId, userId),
  ]);
  const personal =
    (await decryptTranscriptionSelection(selections.personal)) ??
    (userId === undefined ? null : await resolvePersonalEndpoint(userId, "transcription"));
  if (policy && !policy.serverAllowed) return personal ? [personal] : [];
  if (personal && policy && !policy.fallbackEnabled) return [personal];
  const server =
    (await decryptTranscriptionSelection(selections.server)) ??
    (await resolveActiveEndpointByCapability(serverId, "transcription").then((endpoint) =>
      endpoint ? { ...endpoint, kind: "custom-endpoint" as const } : null,
    ));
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
      const endpoint = (await llmProviderRepo.loadCustomEndpointsForServer(serverId)).find(
        (entry) => entry.custom_endpoint_id === modelSelection.modelId,
      );
      if (!endpoint || (endpoint.requires_auth && !saved?.api_key)) throw new GenerationModelUnavailableError();
      const apiKey =
        endpoint.requires_auth && saved?.api_key ? await decryptApiKey(saved.api_key, saved.key_version) : "";
      if (endpoint.requires_auth && !apiKey) throw new GenerationModelUnavailableError();
      target = {
        kind: "custom-endpoint",
        endpoint,
        apiKey,
        owner: { kind: "server", ownerId: serverId },
        credential:
          saved && "saved_config_id" in saved && saved.saved_config_id !== undefined
            ? { id: saved.saved_config_id, revision: saved.credential_revision }
            : undefined,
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
  const serverAllowed = userId === undefined || (await loadSpeechRoutingPolicy(serverId, userId)).serverAllowed;
  const denials: Partial<Record<VoiceSourceMode, ProviderRequestDeniedError>> = {};
  async function resolve(mode: VoiceSourceMode): Promise<SpeechTargetResult | null> {
    if (mode === "clone" && userId !== undefined) {
      const personal = await resolvePersonalEndpoint(userId, "speech_clone");
      if (personal) return personal;
    }
    const hosted = await loadHostedSpeechSelection(serverId, mode, userId);
    if (hosted) {
      if (hosted.owner.kind === "server" && !serverAllowed) return null;
      try {
        return await resolveHostedSpeechTarget(hosted);
      } catch (error) {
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
    return endpoint ? { ...endpoint, kind: "custom-endpoint" } : null;
  }
  const [design, clone] = await Promise.all([resolve("design"), resolve("clone")]);
  const cloneElevenLabs = clone?.kind === "custom-endpoint" && clone.endpoint.api_style === "elevenlabs" ? clone : null;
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

async function resolveHostedSpeechTarget(
  hosted: HostedSpeechSelection,
): Promise<Extract<SpeechTargetResult, { kind: "hosted-model" }>> {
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
