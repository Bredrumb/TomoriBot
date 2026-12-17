import type { Message } from "discord.js";
import type { TomoriState } from "@/types/db/schema";
import { llmModelRepo } from "@/utils/db/repositories";
import { loadSpeechRoutingPolicy, loadVoiceSampleById } from "@/utils/db/repositories/SpeechRepository";
import { CredentialUnavailableError, PersonalProviderRequiredError } from "@/utils/provider/credentialResolver";
import { GenerationModelUnavailableError } from "@/utils/provider/generationModels";
import { isCustomProvider } from "@/utils/provider/customProviderUtils";
import { resolveSpeechTargets, resolveTranscriptionRoute } from "@/utils/provider/speechEndpointResolver";
import { resolveTextCredentialState, resolveTextRouteCredentials } from "@/utils/provider/textModelSelection";
import { resolveStoredVoiceSource } from "@/utils/speech/voiceSourceResolution";
import { findProviderRequestDeniedError } from "@/utils/provider/providerUsage";
import { applyPersonalProviderSelectionsToTomoriState } from "@/utils/provider/personalProviderRuntime";

export const VOICE_TOOL_NAMES = ["web_search", "fetch_url", "manage_task", "interact_with_channel", "hang_up"] as const;

async function resolveVoiceText(
  persona: TomoriState,
  channel: Message["channel"],
  userId: number | null,
  overrideId: number | null | undefined,
  forJoin: boolean,
) {
  try {
    const override = overrideId == null ? null : await llmModelRepo.loadById(overrideId);
    if (overrideId != null && (!override || override.is_deprecated)) return { failureReason: "model" } as const;
    if (override?.is_scoped_registration) {
      const models = await llmModelRepo.loadAvailableModelsForProvider(override.llm_provider, false, {
        kind: "server",
        ownerId: persona.server_id,
      });
      if (!models?.some((model) => model.llm_id === overrideId)) return { failureReason: "model" } as const;
    }
    const invocation = {
      ...(override ? { llmOverrideCodename: override.llm_codename, llmOverrideProvider: override.llm_provider } : {}),
      replyAsPersona: true,
      isUserImpersonation: true,
    } as const;
    const credentials = await resolveTextRouteCredentials({ state: persona, channel, userId, ...invocation });
    if (
      credentials.source === "server" &&
      isCustomProvider(credentials.provider) &&
      credentials.customEndpoint?.model_ref_id !== credentials.modelId
    ) {
      return { failureReason: "model" } as const;
    }
    const base =
      forJoin && credentials.source === "personal"
        ? (await applyPersonalProviderSelectionsToTomoriState(persona, userId)).tomoriState
        : persona;
    const state = await resolveTextCredentialState(base, credentials);
    return { invocation, state, credentials };
  } catch (error) {
    const denied = findProviderRequestDeniedError(error);
    if (denied) return { failureReason: "text_spend", denied } as const;
    if (
      error instanceof GenerationModelUnavailableError ||
      (error instanceof CredentialUnavailableError && error.reason === "missing_model_id")
    ) {
      return { failureReason: "model" } as const;
    }
    if (error instanceof PersonalProviderRequiredError || error instanceof CredentialUnavailableError) {
      return { failureReason: "missing_api_key" } as const;
    }
    throw error;
  }
}

async function resolveReplyVoice(
  persona: TomoriState & { persona_id: number },
  userId: number | null,
  policy: ReturnType<typeof loadSpeechRoutingPolicy>,
) {
  const serverId = persona.server_id;
  const serverConnectionId = persona.config.voice_tts_connection_id ?? undefined;
  const targets = await resolveSpeechTargets(
    serverId,
    userId,
    undefined,
    Boolean(persona.speech_voice_id?.trim()),
    serverConnectionId,
    policy,
  );
  const voice = await resolveStoredVoiceSource(targets, persona);
  if (!voice) return { failureReason: targets.failureReason ?? "no_voice" } as const;
  let hasReferenceTranscript = voice.source.kind === "preset-clone";
  if (voice.source.kind === "clone") {
    const sample = await loadVoiceSampleById(voice.source.voiceSampleId);
    if (sample?.server_id !== serverId) return { failureReason: "no_voice" } as const;
    hasReferenceTranscript = !!sample?.ref_text?.trim();
  }
  return {
    ...voice,
    hasReferenceTranscript,
    routing: { serverId, userId, serverConnectionId, persona, sourceIsExplicit: false },
    chatterbox: {
      turboEnabled: persona.config.chatterbox_turbo_enabled ?? true,
      cfgWeight: persona.config.chatterbox_cfg_weight ?? 0.5,
      exaggeration: persona.config.chatterbox_exaggeration ?? 0.5,
    },
  };
}

export async function resolveVoiceTurnRoutes(params: {
  persona: TomoriState & { persona_id: number };
  channel: Message["channel"];
  userId: number | null;
  needsTranscription: boolean;
  forJoin?: boolean;
}) {
  const { persona, channel, userId, needsTranscription } = params;
  const { config } = persona;
  const policy = loadSpeechRoutingPolicy(persona.server_id, userId);
  const [text, transcription, speech] = await Promise.all([
    resolveVoiceText(persona, channel, userId, config.voice_llm_id, params.forJoin ?? false),
    needsTranscription
      ? resolveTranscriptionRoute(persona.server_id, userId, config.voice_stt_connection_id ?? undefined, policy)
      : null,
    resolveReplyVoice(persona, userId, policy),
  ]);
  return {
    text,
    transcription,
    speech,
    textOverrideId: config.voice_llm_id ?? undefined,
    speakerTurns: config.voice_reply_speaker_turns,
  };
}

export function resolveVoiceTextRoute(persona: TomoriState, channel: Message["channel"], userId: number | null) {
  return resolveVoiceText(persona, channel, userId, persona.config.voice_llm_id, false);
}

export function resolveVoiceServerText(persona: TomoriState, channel: Message["channel"], overrideId?: number) {
  return resolveVoiceText(persona, channel, null, overrideId, true);
}
