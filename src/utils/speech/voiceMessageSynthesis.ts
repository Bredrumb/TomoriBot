import { log } from "@/utils/misc/logger";
import { convertAudioWithFfmpeg } from "@/utils/audio/ffmpegConvert";
import { readSpeechEndpointSettings } from "@/utils/provider/customSpeechEndpointSettings";
import { ElevenLabsCloneError, type ElevenLabsCloneErrorKind } from "@/utils/audio/elevenLabsVoiceClone";
import { resolveElevenLabsSampleVoice } from "@/utils/speech/elevenLabsVoiceLifecycle";
import { withProviderUsageContext } from "@/utils/provider/providerUsage";
import type { ProviderDisplaySource } from "@/utils/provider/providerInfoRegistry";
import { findProviderOption } from "@/utils/provider/providerOptionRegistry";
import {
  findProviderRequestDeniedError,
  type ProviderRequestDeniedError,
  type ProviderUsageContext,
  type ProviderUsageSurface,
  reportProviderUsage,
} from "@/utils/provider/providerUsage";
import type { CustomEndpointRow } from "@/types/db/schema";
import { synthesizeSpeechWithElevenLabs, type ElevenLabsTtsErrorKind } from "@/utils/audio/elevenLabsTts";
import {
  synthesizeZonosSample,
  synthesizeSpeechViaOpenAICompatibleTts,
} from "@/providers/custom/styles/ttsOpenAICompatibleAdapter";
import {
  synthesizeSpeechViaTtsClone,
  synthesizeSpeechViaTtsCloneBuffer,
  type TtsCloneErrorKind,
} from "@/providers/custom/styles/ttsCloningAdapter";
import { synthesizeSpeechViaTtsVoiceDesign } from "@/providers/custom/styles/ttsVoiceDesignAdapter";
import {
  isZonosEndpoint,
  resolveVoiceSourceCapabilities,
  supportsVoiceSourceShape,
} from "@/utils/speech/voiceSourceCapabilities";
import { synthesizeOpenRouterSpeech } from "@/providers/openrouter/openrouterSpeech";
import { createGoogleSpeechTransport } from "@/providers/google/googleSpeech";
import { cleanupPendingGoogleVoices, synthesizeGoogleVoice } from "@/utils/speech/googleVoiceLifecycle";
import { recordSpeechRequest } from "@/utils/stats/speechMetrics";
import {
  HOSTED_SPEECH_LIMITS,
  HostedSpeechError,
  isExpectedHostedSpeechFailure,
  type HostedSpeechErrorKind,
  type SpeechOperation,
} from "@/utils/speech/hostedSpeech";
import {
  deleteSpeechVoiceBinding,
  loadSpeechRoutingPolicy,
  loadVoiceSampleById,
  SpeechBindingChangedError,
  VoiceSampleUnavailableError,
} from "@/utils/db/repositories/SpeechRepository";
import {
  hostedSpeechScriptMarkup,
  isElevenLabsTarget,
  resolveSpeechTargets,
  speechTargetLabel,
  speechProviderDisplaySource,
  speechTargetForSource,
  type ElevenLabsSpeechTarget,
  type HostedSpeechTarget,
  type SpeechTargetResult,
} from "@/utils/provider/speechEndpointResolver";
import { loadStoredVoiceSampleBuffer } from "@/utils/storage/voiceSampleStorage";
import {
  normalizeVoiceSampleToWav,
  SPEECH_SAMPLE_MAX_MB,
  SPEECH_SAMPLE_MAX_DURATION_SECS,
} from "@/utils/speech/voiceSampleAddOperation";
import { parseBuffer } from "music-metadata";
import { resolveStoredVoiceSource, type VoiceSourcePersona } from "@/utils/speech/voiceSourceResolution";
import {
  elevenLabsFailureDetail,
  reportElevenLabsFailure,
  stripElevenLabsExpressionTags,
} from "@/utils/audio/elevenLabsShared";
import { ZodError } from "zod";
import { ResponseSizeError } from "@/utils/security/boundedResponse";
import { redactProviderDetail, reportProviderFailure } from "@/utils/provider/providerErrorMetrics";
import type { SpeechAudioConsumer } from "@/utils/speech/speechAudioResponse";
import { prepareSpeechScript } from "@/utils/speech/pairedTagMarkup";
import { formatSpokenScript, resolveSpokenExpression } from "@/utils/speech/spokenExpression";

export type VoiceBackendKey =
  | "elevenlabs"
  | "tts-clone"
  | "tts-voice-design"
  | "openrouter-speech"
  | "google-speech"
  | "vertex-speech"
  | "openai-compatible-tts";

type VoiceSynthesisErrorKind =
  | TtsCloneErrorKind
  | ElevenLabsTtsErrorKind
  | ElevenLabsCloneErrorKind
  | HostedSpeechErrorKind;

export type ResolvedVoiceSource =
  | { kind: "design"; designPrompt: string; personaId?: number }
  | { kind: "clone"; voiceSampleId: number }
  | { kind: "preset-clone"; reference: NonNullable<VoiceSourcePersona["speech_voice_preset_reference"]> }
  | { kind: "clone-buffer"; refAudio: Buffer; refText: string | null; preserveReferenceTranscript?: true }
  | { kind: "server-voice"; voiceName: string }
  | { kind: "elevenlabs"; voiceId: string };

export interface VoiceMessageSynthesisResult {
  success: boolean;
  audioBuffer?: Buffer;
  // Bare MIME type without parameters (such as "audio/wav"), since callers expect codec and charset suffixes
  // stripped.
  contentType?: string;
  extension?: string;
  cleanedCaptionText?: string;
  errorKind?: VoiceSynthesisErrorKind;
  providerStatus?: number;
  providerCode?: string;
  details?: string;
  // Raw provider status and response body kept off `attempts` because the voice tool returns `attempts` to the model.
  providerDetail?: string;
  backendKey: VoiceBackendKey;
  attempts?: VoiceSynthesisAttempt[];
  effectiveSource?: ResolvedVoiceSource["kind"];
  targetLabel?: string;
  usedServerFallback?: boolean;
  usedSourceFallback?: boolean;
  cleanupPending?: boolean;
  requestDenied?: ProviderRequestDeniedError;
  providerFailureReported?: true;
}

interface VoiceSynthesisAttempt {
  provider: string;
  managedProvider: string | null;
  model: string;
  owner: SpeechTargetResult["owner"];
  source: ResolvedVoiceSource["kind"];
  synthesisSuccess: boolean;
  operations: SpeechOperation[];
  errorKind?: VoiceSynthesisErrorKind;
}

export interface VoiceMessageSynthesisRequest {
  modelIsExplicit?: boolean;
  target?: SpeechTargetResult;
  maxOutputBytes?: number;
  routing?: {
    serverId: number;
    userId: number | null;
    serverConnectionId?: number;
    persona: VoiceSourcePersona & { persona_id: number };
    sourceIsExplicit: boolean;
  };
  endpoint: CustomEndpointRow | null;
  // Credential for the active speech endpoint: empty string means an unauthenticated local server.
  endpointApiKey: string;
  source: ResolvedVoiceSource;
  script: string;
  voiceInstructions?: string;
  chatterbox?: {
    turboEnabled: boolean;
    cfgWeight: number;
    exaggeration: number;
  };
  elevenLabsVoiceSettings?: Record<string, unknown>;
  abortSignal?: AbortSignal;
  consumeAudio?: SpeechAudioConsumer;
  onModelAttempt?: (provider: ProviderDisplaySource, model: string) => void;
  spokenReply?: boolean;
  statsUserId?: number;
  onReferencePreparation?: (active: boolean) => Promise<void>;
}

function speechFailureOwner(
  request: VoiceMessageSynthesisRequest,
  owner: SpeechTargetResult["owner"],
): { serverId: number | null; userId: number | null } {
  return {
    serverId: request.routing?.serverId ?? (owner.kind === "server" ? owner.ownerId : null),
    userId: request.routing?.userId ?? (owner.kind === "personal" ? owner.ownerId : null),
  };
}

function hostedFailureDetail(error: unknown, aborted: boolean): string | undefined {
  if (error instanceof HostedSpeechError) return error.providerDetail;
  if (aborted) return undefined;
  return error instanceof Error ? error.message : String(error);
}

function failure(
  backendKey: VoiceBackendKey,
  details: string,
  errorKind: TtsCloneErrorKind = "invalid_request",
): VoiceMessageSynthesisResult {
  return { success: false, errorKind, details, backendKey };
}

async function synthesizeLocalVoiceMessage(
  request: VoiceMessageSynthesisRequest,
): Promise<VoiceMessageSynthesisResult> {
  const { endpoint, endpointApiKey, source, script, chatterbox, abortSignal } = request;
  // Single source of truth for which request shapes the endpoint takes, shared with the modal's
  // source table so the two can never disagree about what an `auto` endpoint accepts.
  const capabilities = resolveVoiceSourceCapabilities(endpoint);

  if (source.kind === "design") {
    if (!endpoint) {
      return failure("tts-voice-design", "No active speech endpoint is configured for this server.");
    }

    // Gate on capability rather than voiceMode because auto endpoints accept design requests on mixed deployments.
    if (!capabilities.acceptsDesignShape) {
      return failure(
        "tts-voice-design",
        "The active persona has a voice design prompt, but the active speech endpoint does not support instruct-based voice design. Select a VoiceDesign speech endpoint or assign a different voice.",
      );
    }

    const result = await synthesizeSpeechViaTtsVoiceDesign({
      endpoint,
      script,
      designPrompt: source.designPrompt,
      voiceInstructions: request.voiceInstructions,
      apiKey: endpointApiKey,
      consumeAudio: request.consumeAudio,
      ...(abortSignal ? { abortSignal } : {}),
    });
    return {
      success: result.success,
      audioBuffer: result.audioBuffer,
      contentType: result.contentType,
      extension: result.extension,
      cleanedCaptionText: result.cleanedCaptionText,
      errorKind: result.errorKind,
      providerStatus: result.providerStatus,
      providerCode: result.providerCode,
      providerDetail: result.providerDetail,
      details: result.details || "Failed to generate voice message via local voice-design TTS server.",
      backendKey: "tts-voice-design",
    };
  }

  if (source.kind === "clone" || source.kind === "clone-buffer") {
    if (!endpoint) {
      return failure(
        "tts-clone",
        "No speech clone endpoint is configured for this server. A server manager can add one with /providers.",
      );
    }

    // Check capability rather than api_style because voice-design-only tts-clone endpoints reject clone requests.
    if (!capabilities.acceptsCloneShape) {
      return failure(
        "tts-clone",
        "No speech clone endpoint is configured for this server. A server manager can add one with /providers.",
      );
    }

    if (isZonosEndpoint(endpoint)) {
      const speech = {
        endpoint,
        endpointApiKey,
        script,
        abortSignal,
        consumeAudio: request.consumeAudio,
        voiceInstructions: request.voiceInstructions,
        onReferencePreparation: request.onReferencePreparation,
      };
      const serverId = request.routing?.serverId ?? endpoint.server_id;
      const result =
        source.kind === "clone-buffer"
          ? await synthesizeSpeechViaOpenAICompatibleTts({ ...speech, refAudio: source.refAudio })
          : serverId != null
            ? await synthesizeZonosSample(speech, source.voiceSampleId, serverId)
            : failure("openai-compatible-tts", "Missing reference sample workspace.");
      return { ...result, backendKey: "openai-compatible-tts" };
    }

    const result =
      source.kind === "clone"
        ? await synthesizeSpeechViaTtsClone({
            endpoint,
            voiceSampleId: source.voiceSampleId,
            script,
            apiKey: endpointApiKey,
            consumeAudio: request.consumeAudio,
            preserveReferenceTranscript: request.spokenReply,
            ...(request.voiceInstructions ? { voiceInstructions: request.voiceInstructions } : {}),
            ...(chatterbox ? { chatterbox } : {}),
            ...(abortSignal ? { abortSignal } : {}),
          })
        : await synthesizeSpeechViaTtsCloneBuffer({
            endpoint,
            refAudio: source.refAudio,
            refText: source.refText,
            script,
            apiKey: endpointApiKey,
            consumeAudio: request.consumeAudio,
            preserveReferenceTranscript: source.preserveReferenceTranscript || request.spokenReply,
            ...(request.voiceInstructions ? { voiceInstructions: request.voiceInstructions } : {}),
            ...(chatterbox ? { chatterbox } : {}),
            ...(abortSignal ? { abortSignal } : {}),
          });

    return {
      success: result.success,
      audioBuffer: result.audioBuffer,
      contentType: result.contentType,
      extension: result.extension,
      cleanedCaptionText: result.cleanedCaptionText,
      errorKind: result.errorKind,
      providerStatus: result.providerStatus,
      providerCode: result.providerCode,
      providerDetail: result.providerDetail,
      details: result.details || "Failed to generate voice message via local TTS server.",
      backendKey: "tts-clone",
    };
  }

  if (source.kind === "server-voice") {
    if (!endpoint) {
      return failure(
        "openai-compatible-tts",
        "No OpenAI-compatible speech endpoint is configured for this server. A server manager can add one with /providers.",
      );
    }

    const result = await synthesizeSpeechViaOpenAICompatibleTts({
      endpoint,
      endpointApiKey,
      voiceName: source.voiceName,
      voiceInstructions: request.voiceInstructions,
      consumeAudio: request.consumeAudio,
      script,
      ...(abortSignal ? { abortSignal } : {}),
    });
    return {
      success: result.success,
      audioBuffer: result.audioBuffer,
      contentType: result.contentType,
      extension: result.extension,
      cleanedCaptionText: result.cleanedCaptionText,
      errorKind: result.errorKind,
      providerStatus: result.providerStatus,
      providerDetail: result.providerDetail,
      details: result.details || "Failed to generate voice message via OpenAI-compatible TTS server.",
      backendKey: "openai-compatible-tts",
    };
  }

  return failure(
    "elevenlabs",
    "No speech API key is available for this server. A server manager can configure one with /providers.",
  );
}

async function synthesizeElevenLabsMessage(
  request: VoiceMessageSynthesisRequest,
  target: ElevenLabsSpeechTarget,
  voiceId: string,
): Promise<VoiceMessageSynthesisResult> {
  const { script, abortSignal } = request;
  const result = await synthesizeSpeechWithElevenLabs({
    apiKey: target.apiKey,
    voiceId,
    consumeAudio: request.consumeAudio,
    script,
    modelId: target.model.codename,
    ...(request.elevenLabsVoiceSettings ? { voiceSettings: request.elevenLabsVoiceSettings } : {}),
    ...(abortSignal ? { abortSignal } : {}),
  });

  if (!result.success) {
    await reportElevenLabsFailure("voice-synthesis", result, {
      ...speechFailureOwner(request, target.owner),
      cancelled: !!abortSignal?.aborted,
    });
  }

  return {
    success: result.success,
    audioBuffer: result.audioBuffer,
    contentType: result.contentType,
    extension: result.extension,
    cleanedCaptionText: result.cleanedCaptionText,
    errorKind:
      result.errorKind === "voice_not_found" && request.source.kind === "elevenlabs" && target.owner.kind !== "personal"
        ? "request_failed"
        : result.errorKind,
    providerStatus: result.success ? undefined : result.statusCode,
    details: result.details || "Failed to generate the ElevenLabs voice message.",
    providerDetail: result.success ? undefined : elevenLabsFailureDetail(result),
    backendKey: "elevenlabs",
  };
}

async function synthesizeElevenLabsSample(
  request: VoiceMessageSynthesisRequest,
  target: ElevenLabsSpeechTarget,
  sampleId: number,
): Promise<VoiceMessageSynthesisResult> {
  const serverId = request.routing?.serverId ?? (target.owner.kind === "server" ? target.owner.ownerId : null);
  if (serverId === null) return { success: false, backendKey: "elevenlabs", errorKind: "invalid_request" };
  try {
    const binding = await resolveElevenLabsSampleVoice(target, serverId, sampleId, request.abortSignal);
    const result = await synthesizeElevenLabsMessage(request, target, binding.voice_id);
    if (result.errorKind !== "voice_not_found") return result;
    await deleteSpeechVoiceBinding(binding.speech_voice_binding_id);
    return { ...result, errorKind: "request_failed" };
  } catch (error) {
    if (error instanceof VoiceSampleUnavailableError)
      return {
        success: false,
        backendKey: "elevenlabs",
        errorKind: request.abortSignal?.aborted ? "cancelled" : "voice_sample_unavailable",
      };
    if (!(error instanceof SpeechBindingChangedError) && !(error instanceof ElevenLabsCloneError)) throw error;
    return {
      success: false,
      backendKey: "elevenlabs",
      errorKind: error instanceof ElevenLabsCloneError ? error.errorKind : "invalid_request",
      providerStatus: error instanceof ElevenLabsCloneError ? error.statusCode : undefined,
      providerDetail: error instanceof ElevenLabsCloneError ? error.providerDetail : undefined,
    };
  }
}

// A module-level closure keeps the request's reference audio unreachable while settlement runs after delivery.
function openRouterCostReporter(
  usageContext: ProviderUsageContext | null | undefined,
  modelCodename: string,
  operations: SpeechOperation[],
  surface: ProviderUsageSurface,
): (costUsd: number | undefined) => void {
  return (costUsd) =>
    reportProviderUsage(usageContext, {
      surface,
      modelCodename,
      costUsd,
      providerRequestId: operations.find((operation) => operation.operation === "synthesize")?.generationId,
    });
}

function speechBackendKey(target: HostedSpeechTarget): VoiceBackendKey {
  return target.model.provider === "elevenlabs" ? "elevenlabs" : `${target.model.provider}-speech`;
}

async function synthesizeHostedVoiceMessage(
  request: VoiceMessageSynthesisRequest,
  target: HostedSpeechTarget,
  attempt: VoiceSynthesisAttempt,
): Promise<VoiceMessageSynthesisResult> {
  const backendKey = speechBackendKey(target);
  const surface = request.spokenReply ? "voice_call" : "text";
  const source = request.source;
  const signal = AbortSignal.any([
    AbortSignal.timeout(HOSTED_SPEECH_LIMITS.generationTimeoutMs),
    ...(request.abortSignal ? [request.abortSignal] : []),
  ]);
  const maxBytes = Math.min(
    request.maxOutputBytes ?? HOSTED_SPEECH_LIMITS.outputBytes,
    HOSTED_SPEECH_LIMITS.outputBytes,
  );
  const startedAt = Date.now();
  let cleanupPending = false;
  let usageContext = target.usageContext;
  try {
    signal.throwIfAborted();
    if (
      !request.script.trim() ||
      request.script.length > HOSTED_SPEECH_LIMITS.scriptCharacters ||
      (request.voiceInstructions?.length ?? 0) > HOSTED_SPEECH_LIMITS.directionCharacters ||
      maxBytes <= 0
    )
      throw new HostedSpeechError("invalid_request");
    const validDesign =
      source.kind === "design" &&
      !!source.designPrompt.trim() &&
      source.designPrompt.length <= HOSTED_SPEECH_LIMITS.descriptionCharacters;
    let audio: Buffer | undefined;
    let cleanedCaptionText: string | undefined;
    const option = findProviderOption(target.credentialProvider);
    if (option || target.credentialProvider !== target.model.provider) {
      const capability = target.model.voice_mode === "clone" ? "speech-clone" : "speech-design";
      if (
        !option?.capabilities.includes(capability) ||
        !(await option.availability(target.owner)).eligible ||
        !option.selection.resolveCredentials
      )
        throw new HostedSpeechError("invalid_request");
      const credentials = await option.selection
        .resolveCredentials({
          scope: target.owner,
          capability,
          modelId: target.model.speech_model_id,
          previous: {
            apiKey: target.apiKey,
            usageContext: target.usageContext,
            savedProvider: target.credentialProvider,
          },
        })
        .catch((error: unknown) => {
          const denied = findProviderRequestDeniedError(error);
          if (denied) usageContext = denied.usageContext;
          throw error;
        });
      if (!credentials || credentials.apiKey !== target.apiKey) throw new HostedSpeechError("invalid_request");
      usageContext = credentials.usageContext;
    }
    if (target.model.provider === "openrouter" && source.kind === "design") {
      if (!validDesign) throw new HostedSpeechError("invalid_request");
      audio = await withProviderUsageContext(usageContext, async () =>
        synthesizeOpenRouterSpeech({
          shape: "design",
          model: target.model,
          apiKey: target.apiKey,
          description: source.designPrompt,
          script: request.script,
          direction: request.voiceInstructions,
          signal,
          maxBytes,
          operations: attempt.operations,
          consumeAudio: request.consumeAudio,
          onCostSettled: openRouterCostReporter(usageContext, target.model.codename, attempt.operations, surface),
        }),
      );
    } else if (target.model.provider === "openrouter") {
      if (source.kind !== "clone" && source.kind !== "clone-buffer") throw new HostedSpeechError("invalid_request");
      const { processedScript: script, captionText } = prepareSpeechScript(
        request.script,
        hostedSpeechScriptMarkup(target),
      );
      cleanedCaptionText = captionText;
      if (!script) throw new HostedSpeechError("invalid_request");
      const sample = source.kind === "clone" ? await loadVoiceSampleById(source.voiceSampleId) : null;
      const reference =
        source.kind === "clone-buffer"
          ? source.refAudio
          : sample
            ? await loadStoredVoiceSampleBuffer(sample.file_path, signal)
            : null;
      const transcript = source.kind === "clone-buffer" ? source.refText : (sample?.ref_text ?? null);
      const referenceLimit = Math.min(SPEECH_SAMPLE_MAX_MB * 1024 * 1024, HOSTED_SPEECH_LIMITS.referenceBytes);
      const referenceError = source.kind === "clone" ? "voice_sample_unavailable" : "invalid_request";
      if (
        !reference?.length ||
        reference.length > referenceLimit ||
        (transcript?.length ?? 0) > HOSTED_SPEECH_LIMITS.transcriptCharacters
      )
        throw new HostedSpeechError(referenceError);
      let wav: Buffer;
      try {
        wav = await normalizeVoiceSampleToWav(reference, signal, referenceLimit);
        if (!wav.length || wav.length > referenceLimit) throw new HostedSpeechError(referenceError);
        const { format } = await parseBuffer(wav, { mimeType: "audio/wav" });
        if (!format.duration || format.duration > SPEECH_SAMPLE_MAX_DURATION_SECS)
          throw new HostedSpeechError(referenceError);
      } catch {
        signal.throwIfAborted();
        throw new HostedSpeechError(referenceError);
      }
      audio = await withProviderUsageContext(usageContext, async () =>
        synthesizeOpenRouterSpeech({
          shape: "clone",
          model: target.model,
          apiKey: target.apiKey,
          script,
          direction: request.voiceInstructions,
          reference: wav,
          transcript,
          signal,
          maxBytes,
          operations: attempt.operations,
          consumeAudio: request.consumeAudio,
          onCostSettled: openRouterCostReporter(usageContext, target.model.codename, attempt.operations, surface),
        }),
      );
    } else {
      if (source.kind !== "design" || !validDesign || target.model.provider === "elevenlabs")
        throw new HostedSpeechError("invalid_request");
      const transport = createGoogleSpeechTransport(target.model.provider, target.apiKey);
      cleanupPending = !(await withProviderUsageContext(usageContext, () =>
        cleanupPendingGoogleVoices(
          target.owner,
          target.credentialId,
          target.credentialRevision,
          target.apiKey,
          attempt.operations,
        ),
      ));
      const result = await withProviderUsageContext(usageContext, () =>
        synthesizeGoogleVoice({
          transport,
          owner: target.owner,
          credentialId: target.credentialId,
          credentialRevision: target.credentialRevision,
          personaId: source.personaId,
          prompt: source.designPrompt.trim(),
          script: request.script,
          direction: request.voiceInstructions,
          model: target.model.codename,
          signal,
          maxBytes,
          operations: attempt.operations,
        }),
      );
      audio = result.audio;
      cleanupPending ||= result.cleanupPending;
    }
    request.abortSignal?.throwIfAborted();
    attempt.synthesisSuccess = true;
    return {
      success: true,
      audioBuffer: audio,
      contentType: target.model.provider === "openrouter" ? "audio/mpeg" : "audio/wav",
      extension: target.model.provider === "openrouter" ? "mp3" : "wav",
      cleanedCaptionText: cleanedCaptionText ?? stripElevenLabsExpressionTags(request.script),
      backendKey,
      cleanupPending,
    };
  } catch (error) {
    const requestDenied = findProviderRequestDeniedError(error, usageContext);
    if (requestDenied) {
      return { success: false, backendKey, requestDenied, cleanupPending };
    }
    const errorKind: HostedSpeechErrorKind = request.abortSignal?.aborted
      ? "cancelled"
      : signal.aborted
        ? "timeout"
        : error instanceof SpeechBindingChangedError
          ? "invalid_request"
          : error instanceof HostedSpeechError
            ? error.kind
            : error instanceof ZodError || error instanceof ResponseSizeError
              ? "malformed_response"
              : "provider_error";
    attempt.errorKind = errorKind;
    const providerStatus = error instanceof HostedSpeechError ? error.providerStatus : undefined;
    const detail = hostedFailureDetail(error, signal.aborted);
    const providerDetail = detail && redactProviderDetail(detail, target.apiKey);
    await reportProviderFailure({
      summary: "Hosted speech failed",
      errorType: "SpeechOperationFailed",
      error,
      expected: isExpectedHostedSpeechFailure(errorKind, providerStatus),
      detail: providerDetail,
      redactValues: [target.apiKey],
      ...speechFailureOwner(request, target.owner),
      dimensions: {
        operation: "voice-synthesis",
        provider: target.model.provider,
        model: target.model.codename,
        owner: target.owner.kind,
        errorKind,
        origin: providerStatus === undefined ? "local" : "provider",
        ...(providerStatus !== undefined ? { providerStatus } : {}),
      },
      metadata: {
        sourceKind: source.kind,
        ...(source.kind === "clone" && errorKind === "voice_sample_unavailable"
          ? { sampleId: source.voiceSampleId }
          : {}),
        operations: attempt.operations.map(({ operation, status, success }) => ({ operation, status, success })),
        elapsedMs: Date.now() - startedAt,
      },
    });
    return {
      success: false,
      backendKey,
      errorKind,
      providerStatus,
      details: `Hosted speech failed: ${errorKind}.`,
      providerCode:
        error instanceof HostedSpeechError ? (error.providerCode ?? error.providerStatus?.toString()) : undefined,
      providerDetail,
      cleanupPending:
        cleanupPending ||
        attempt.operations.some((operation) => operation.operation === "delete" && !operation.success),
    };
  }
}

function speechTargetAcceptsSource(target: SpeechTargetResult, source: ResolvedVoiceSource): boolean {
  const elevenLabs = isElevenLabsTarget(target);
  if (source.kind === "elevenlabs") return elevenLabs;
  const shape = source.kind === "preset-clone" ? "clone-buffer" : source.kind;
  if (shape === "clone-buffer" && elevenLabs) return false;
  if (
    target.kind === "custom-endpoint" &&
    target.owner.kind === "personal" &&
    (source.kind === "clone" || (source.kind === "design" && source.personaId !== undefined))
  )
    return false;
  return supportsVoiceSourceShape(target.kind === "hosted-model" ? target.model : target.endpoint, shape);
}

function isPersonaClone(kind: ResolvedVoiceSource["kind"] | undefined): boolean {
  return kind === "clone" || kind === "preset-clone";
}

const RETRYABLE_SPEECH_ERRORS: ReadonlySet<VoiceSynthesisErrorKind> = new Set([
  "authentication",
  "quota",
  "timeout",
  "provider_error",
  "malformed_response",
  "request_failed",
  "voice_not_found",
  "elevenlabs_clone_plan_required",
  "elevenlabs_voice_plan_required",
  "elevenlabs_voice_slots_full",
  "elevenlabs_verification_required",
]);

function scriptMarkup(target: SpeechTargetResult) {
  return target.kind === "hosted-model"
    ? hostedSpeechScriptMarkup(target)
    : readSpeechEndpointSettings(target.endpoint).scriptMarkup;
}

function canRetrySpeech(result: VoiceMessageSynthesisResult): boolean {
  return (
    !result.success &&
    !!result.errorKind &&
    (RETRYABLE_SPEECH_ERRORS.has(result.errorKind) || result.errorKind === "voice_sample_unavailable")
  );
}

export async function synthesizeVoiceMessage(
  request: VoiceMessageSynthesisRequest,
): Promise<VoiceMessageSynthesisResult> {
  const attempts: VoiceSynthesisAttempt[] = [];
  let streamingBodyAccepted = false;
  async function run(current: VoiceMessageSynthesisRequest): Promise<VoiceMessageSynthesisResult> {
    const sourceKind = current.source.kind;
    if (current.source.kind === "preset-clone") {
      const { file, transcript } = current.source.reference;
      try {
        current.abortSignal?.throwIfAborted();
        const storedAudio = Buffer.from(await Bun.file(file).arrayBuffer());
        if (!storedAudio.length) throw new Error("Empty preset voice reference");
        const audio =
          file.endsWith(".flac") && current.target?.kind !== "hosted-model"
            ? await convertAudioWithFfmpeg(
                storedAudio,
                { args: ["-c:a", "pcm_s16le", "-f", "wav"], extension: "wav" },
                { signal: current.abortSignal, maxBytes: SPEECH_SAMPLE_MAX_MB * 1024 * 1024 },
              )
            : storedAudio;
        current.abortSignal?.throwIfAborted();
        current = {
          ...current,
          source: { kind: "clone-buffer", refAudio: audio, refText: transcript, preserveReferenceTranscript: true },
        };
      } catch (error) {
        if (current.abortSignal?.aborted)
          return { success: false, backendKey: "tts-clone", errorKind: "cancelled", attempts: [...attempts] };
        log.error("Could not read preset voice reference", error, { metadata: { file } });
        return {
          success: false,
          backendKey: "tts-clone",
          errorKind: "voice_sample_unavailable",
          effectiveSource: sourceKind,
          attempts: [...attempts],
        };
      }
    }
    if (current.spokenReply) {
      const expression = resolveSpokenExpression(current);
      current = {
        ...current,
        script: formatSpokenScript(current.script, expression),
        voiceInstructions: expression.direction ? current.voiceInstructions : undefined,
      };
    }
    if (!current.target) return synthesizeLocalVoiceMessage(current);
    const target = current.target;
    const attempt: VoiceSynthesisAttempt = {
      provider: target.kind === "hosted-model" ? target.model.provider : target.endpoint.api_style,
      managedProvider:
        target.kind === "hosted-model" ? (findProviderOption(target.credentialProvider)?.value ?? null) : null,
      model: target.kind === "hosted-model" ? target.model.codename : (target.endpoint.model_name ?? ""),
      owner: target.owner,
      source: sourceKind,
      synthesisSuccess: false,
      operations: [],
    };
    attempts.push(attempt);
    if (!speechTargetAcceptsSource(target, current.source)) {
      attempt.errorKind = "invalid_request";
      return {
        success: false,
        backendKey:
          target.kind === "hosted-model"
            ? speechBackendKey(target)
            : current.source.kind === "design"
              ? "tts-voice-design"
              : "tts-clone",
        errorKind: "invalid_request",
        attempts,
      };
    }
    const source = current.source;
    current.onModelAttempt?.(speechProviderDisplaySource(target), attempt.model);
    const result = isElevenLabsTarget(target)
      ? await withProviderUsageContext(target.usageContext, () =>
          source.kind === "clone"
            ? synthesizeElevenLabsSample(current, target, source.voiceSampleId)
            : synthesizeElevenLabsMessage(current, target, source.kind === "elevenlabs" ? source.voiceId : ""),
        )
      : target.kind === "hosted-model"
        ? await synthesizeHostedVoiceMessage(current, target, attempt)
        : await withProviderUsageContext(target.usageContext, () =>
            synthesizeLocalVoiceMessage({ ...current, endpoint: target.endpoint, endpointApiKey: target.apiKey }),
          );
    if (!result.success && target.kind === "custom-endpoint" && target.endpoint.api_style === "tts-clone") {
      await reportProviderFailure({
        summary: "Custom speech failed",
        errorType: "CustomSpeechError",
        error: result.errorKind,
        detail: result.providerDetail ?? result.details,
        expected: result.errorKind !== "invalid_response",
        ...speechFailureOwner(current, target.owner),
        dimensions: { provider: result.backendKey, errorKind: result.errorKind ?? "unknown" },
        redactValues: [target.apiKey],
      });
      result.providerFailureReported = true;
    }
    if (
      result.errorKind === "voice_sample_unavailable" &&
      source.kind === "clone" &&
      result.backendKey !== "openrouter-speech"
    ) {
      log.warn("Stored voice sample unavailable", undefined, {
        ...speechFailureOwner(current, target.owner),
        metadata: { sampleId: source.voiceSampleId },
      });
    }
    attempt.synthesisSuccess =
      result.success ||
      attempt.operations.some((operation) => operation.operation === "synthesize" && operation.success);
    if (attempt.synthesisSuccess && current.routing)
      recordSpeechRequest("speech_synthesized", current.spokenReply ? "voice_call" : "text", target, {
        serverId: current.routing.serverId,
        userId: current.statsUserId ?? current.routing.userId,
      });
    attempt.errorKind = result.errorKind;
    return {
      ...result,
      attempts: [...attempts],
      effectiveSource: sourceKind,
      targetLabel: speechTargetLabel(target),
    };
  }
  if (request.abortSignal?.aborted)
    return { success: false, backendKey: "tts-clone", errorKind: "cancelled", attempts };
  let policy: Awaited<ReturnType<typeof loadSpeechRoutingPolicy>> | undefined;
  if (request.routing) {
    policy = await loadSpeechRoutingPolicy(request.routing.serverId, request.routing.userId);
    if ((!request.target || request.target.owner.kind === "server") && !policy.serverAllowed)
      return { success: false, backendKey: "tts-clone", errorKind: "invalid_request", attempts };
  }
  const consumeAudio = request.consumeAudio;
  const trackedRequest: VoiceMessageSynthesisRequest = {
    ...request,
    consumeAudio:
      consumeAudio &&
      ((...args) => {
        streamingBodyAccepted = true;
        return consumeAudio(...args);
      }),
  };
  const audioCommitted = (current: VoiceMessageSynthesisResult) =>
    streamingBodyAccepted ||
    (!!consumeAudio &&
      current.backendKey === "openrouter-speech" &&
      attempts.some(({ operations }) =>
        operations.some(({ status }) => status === undefined || (status >= 200 && status < 300)),
      ));
  let result = await run(trackedRequest);
  if (
    !canRetrySpeech(result) ||
    audioCommitted(result) ||
    request.modelIsExplicit ||
    request.abortSignal?.aborted ||
    !request.routing ||
    !request.target ||
    !policy
  )
    return result;

  const { serverId, userId, serverConnectionId, persona, sourceIsExplicit } = request.routing;
  const personal = request.target.owner.kind === "personal";
  const originalMarkup = scriptMarkup(request.target);
  async function retry(target: SpeechTargetResult, source: ResolvedVoiceSource): Promise<VoiceMessageSynthesisResult> {
    if (request.abortSignal?.aborted || !speechTargetAcceptsSource(target, source)) return result;
    const targetMarkup = scriptMarkup(target);
    const script =
      originalMarkup === targetMarkup || originalMarkup === "plain"
        ? request.script
        : prepareSpeechScript(request.script, "plain").processedScript;
    const fallback = await run({ ...trackedRequest, target, source, script });
    const usedSourceFallback = isPersonaClone(result.effectiveSource) && source.kind === "design";
    if (usedSourceFallback && fallback.errorKind === "script_too_long") return result;
    return {
      ...fallback,
      usedServerFallback: personal && target.owner.kind === "server",
      usedSourceFallback,
      requestDenied: fallback.requestDenied ?? result.requestDenied,
      cleanupPending: result.cleanupPending || fallback.cleanupPending,
    };
  }

  async function serverFallbackAllowed() {
    if (!policy?.serverAllowed || !policy.fallbackEnabled) return false;
    const current = await loadSpeechRoutingPolicy(serverId, userId);
    return current.serverAllowed && current.fallbackEnabled;
  }
  if (personal && result.errorKind !== "voice_sample_unavailable" && (await serverFallbackAllowed())) {
    const targets = await resolveSpeechTargets(
      serverId,
      undefined,
      null,
      Boolean(persona.speech_voice_id?.trim()),
      serverConnectionId,
    );
    const selection = sourceIsExplicit
      ? {
          source: request.source,
          target: speechTargetForSource(
            targets,
            request.source.kind === "clone-buffer" || request.source.kind === "preset-clone"
              ? "clone"
              : request.source.kind,
          ),
        }
      : await resolveStoredVoiceSource(targets, persona);
    if (selection?.target && !(isPersonaClone(request.source.kind) && selection.source.kind === "design"))
      result = await retry(selection.target, selection.source);
  }

  const designPrompt = persona.speech_voice_design_prompt?.trim();
  if (
    !canRetrySpeech(result) ||
    audioCommitted(result) ||
    request.abortSignal?.aborted ||
    sourceIsExplicit ||
    !isPersonaClone(request.source.kind) ||
    !isPersonaClone(result.effectiveSource) ||
    !designPrompt
  )
    return result;
  let { design } = await resolveSpeechTargets(serverId, userId, null, false, serverConnectionId);
  if (!design) {
    if (!(await serverFallbackAllowed())) return result;
    design = (await resolveSpeechTargets(serverId, undefined, null, false, serverConnectionId)).design;
    if (!design) return result;
  } else if (personal && design.owner.kind === "server" && !(await serverFallbackAllowed())) return result;
  return retry(design, { kind: "design", designPrompt, personaId: persona.persona_id });
}
