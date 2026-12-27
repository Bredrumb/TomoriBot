import type { GuildMember, VoiceChannel } from "discord.js";
import { z } from "zod";
import { ZONOS_PREPARATION_MS } from "@/providers/custom/styles/zonosReference";
import { CooldownType, PrivacyLevel, type UserRow } from "@/types/db/schema";
import type { WhitelistBlockReason } from "@/types/misc/channelWhitelist";
import { getCachedBlacklistStatusOrThrow } from "@/utils/cache/userCache";
import { probeVoiceTextRoute, type VoiceGreetingContext, type WarmedVoiceTextRoute } from "@/utils/chat/generationTurn";
import { cooldownRepository } from "@/utils/db/repositories/CooldownRepository";
import { loadSpeechRoutingPolicy } from "@/utils/db/repositories/SpeechRepository";
import { userRepository } from "@/utils/db/repositories/UserRepository";
import { personaRepository } from "@/utils/db/repositories/PersonaRepository";
import { transcribeAudioBuffer } from "@/utils/audio/audioAttachmentTranscription";
import { probeTranscriptionStream, type TranscriptionProbe } from "@/utils/audio/transcriptionStream";
import { getEndpointRemotePolicy, validateRemoteUrl } from "@/utils/security/remoteUrlSecurity";
import { fetchUserRemoteUrl } from "@/utils/security/userRemoteFetch";
import { readBoundedResponse } from "@/utils/security/boundedResponse";
import { synthesizeVoiceMessage, type VoiceMessageSynthesisResult } from "@/utils/speech/voiceMessageSynthesis";
import { resolveBotSendBlock } from "@/utils/discord/botSendBlock";
import { isPersonaJailed } from "@/utils/persona/personaAccess";
import { collectPersonaNameAliases } from "@/utils/discord/stream/textConfig";
import { log } from "@/utils/misc/logger";
import type { ProviderDisplaySource } from "@/utils/provider/providerInfoRegistry";
import { speechProviderDisplaySource, type TranscriptionTarget } from "@/utils/provider/speechEndpointResolver";
import { isIrodoriTtsEndpoint } from "@/utils/provider/customSpeechEndpointSettings";
import {
  createVoiceAudioConsumer,
  decodeAudioToVoicePcm,
  encodeVoicePcmToOpusFrames,
  encodeWavMono,
  voicePcmAudibleRange,
  type VoicePcmAudibleRange,
} from "@/utils/voice/audio";
import { prepareSpokenLine } from "@/utils/voice/spokenReplyPlayback";
import { recordVoiceTranscriptionModel, type RecordVoiceModel } from "@/utils/voice/voiceDiagnostics";
import { evaluateVoiceTriggerAccess, getVoiceRoomIssues, voiceRoomParticipantIds } from "@/utils/voice/voiceRoom";
import { resolveVoiceServerText, resolveVoiceTurnRoutes } from "@/utils/voice/voiceTurnRouting";

const TEXT_WARMUP_MS = 30_000;
const STT_WARMUP_MS = 25_000;
const SPEECH_WARMUP_MS = 60_000;
const FISH_HEALTH_TIMEOUT_MS = 2_000;
const FISH_HEALTH_MAX_BYTES = 4_096;
const WARMUP_WAV = encodeWavMono(new Int16Array(16_000), 16_000);

async function isLocalFishWrapper(endpointUrl: string, apiKey: string | null, signal: AbortSignal): Promise<boolean> {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(FISH_HEALTH_TIMEOUT_MS)]);
  try {
    const response = await fetchUserRemoteUrl(
      `${endpointUrl.replace(/\/+$/, "")}/health`,
      { signal: deadline, headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : undefined },
      getEndpointRemotePolicy(),
    );
    if (!response.ok) {
      await response.body?.cancel();
      return false;
    }
    const body = await readBoundedResponse(response, FISH_HEALTH_MAX_BYTES, deadline);
    return z.object({ model_family: z.literal("Fish Audio S2 Pro") }).safeParse(JSON.parse(body.toString())).success;
  } catch {
    return false;
  }
}

export async function checkVoiceJoinPrivacy(room: VoiceChannel, callerId: string, peerBotId?: string) {
  const levels = await userRepository.getPrivacyLevels([
    ...new Set([callerId, ...voiceRoomParticipantIds(room, peerBotId)]),
  ]);
  if (levels.get(callerId) === PrivacyLevel.FULL) return { issue: "caller_privacy" } as const;
  for (const id of voiceRoomParticipantIds(room, peerBotId)) {
    if (!levels.has(id)) return { issue: "setup_changed" } as const;
    if (levels.get(id) === PrivacyLevel.FULL) return { issue: "room_privacy" } as const;
  }
  for (const id of levels.keys()) if (room.guild.voiceStates.cache.get(id)?.channelId !== room.id) levels.delete(id);
  return { levels } as const;
}

export type VoiceJoinIssue = string | { key: "caller_cooldown"; seconds: number };

function triggerAccessIssue(reason: WhitelistBlockReason | undefined) {
  return reason ? `${reason}_restricted` : "room_restricted";
}

export async function checkVoiceJoinAccess(
  room: VoiceChannel,
  caller: GuildMember,
  user: UserRow,
  interactionId: string,
  personaId: number | undefined,
  diagnostics: boolean,
) {
  try {
    if (await getCachedBlacklistStatusOrThrow(room.guild.id, caller.id)) return { issues: ["caller_blacklisted"] };
  } catch (error) {
    log.warn("Voice join could not verify caller access", error, { metadata: { guildId: room.guild.id } });
    return { issues: ["access_unavailable"] };
  }
  const sendBlock = resolveBotSendBlock(room, room.guild.members.me);
  if (sendBlock && "until" in sendBlock) return { issues: [] as VoiceJoinIssue[], sendBlock };
  const personas = await personaRepository.loadAllForServer(room.guild.id);
  const selected = personas.find((persona) =>
    personaId === undefined ? !persona.is_alter : persona.persona_id === personaId,
  );
  const transcripts = selected?.config.voice_transcript_chat_mode ?? false;
  const issues: VoiceJoinIssue[] = [...getVoiceRoomIssues(room, caller, transcripts, diagnostics)];
  if (!selected?.persona_id) {
    return { issues: [...issues, personaId === undefined ? "persona_missing" : "invalid_persona"] };
  }
  if (isPersonaJailed(selected)) return { issues: ["persona_jailed"] };
  const persona = { ...selected, persona_id: selected.persona_id };
  if (persona.config.voice_message_enabled === false) issues.push("permission_disabled");

  const userId = user.user_id ?? null;
  const access = await evaluateVoiceTriggerAccess(room, caller, userId, interactionId, [persona]);
  if (access.blockedPersonaIds.has(persona.persona_id)) return { issues: ["persona_blocked"] };
  const personaRestricted = access.allowedPersonaIds?.has(persona.persona_id) === false;
  if (access.rejectedByWhitelist) issues.push(triggerAccessIssue(access.whitelistStatus?.blockReason));
  if (personaRestricted) issues.push("persona_restricted");
  if (access.rejectedByWhitelist || personaRestricted) return { issues };
  if (persona.config.thought_log_channel_disc_id === room.id) issues.push("room_restricted");

  const serverRouteIssue = async (): Promise<VoiceJoinIssue | undefined> => {
    const result = await cooldownRepository.checkMessageTriggerCooldownWithWhitelist(
      room.guild.id,
      caller.id,
      room.id,
      persona.config.cooldown_type ?? CooldownType.OFF,
      caller,
    );
    if (result.blockedByWhitelist) return triggerAccessIssue(result.whitelistBlockReason);
    if (result.isOnCooldown) return { key: "caller_cooldown", seconds: result.remainingSeconds };
  };
  return { issues, context: { persona, userId, serverRouteIssue, transcripts } };
}

export async function checkVoiceJoin(
  room: VoiceChannel,
  caller: GuildMember,
  user: UserRow,
  interactionId: string,
  personaId: number | undefined,
  diagnostics: boolean,
  signal: AbortSignal,
) {
  const { issues, context, sendBlock } = await checkVoiceJoinAccess(
    room,
    caller,
    user,
    interactionId,
    personaId,
    diagnostics,
  );
  if (!context) return { issues, sendBlock };
  const { persona, userId, serverRouteIssue, transcripts } = context;
  const routes = await resolveVoiceTurnRoutes({
    persona,
    channel: room,
    userId,
    needsTranscription: true,
    forJoin: true,
  });
  const { text, speech, transcription } = routes;
  if (!text.invocation) {
    issues.push(
      text.failureReason === "text_spend" ? "text_spend" : text.failureReason === "model" ? "text_model" : "text_key",
    );
  }
  if (!transcription || transcription.failureReason) {
    issues.push(transcription?.failureReason === "missing_api_key" ? "stt_key" : "stt_model");
  }
  if (speech.failureReason) {
    if (speech.failureReason === "no_endpoint") issues.push("speech_model");
    if (speech.failureReason === "missing_api_key") issues.push("speech_key");
    if (
      speech.failureReason === "no_voice" ||
      !(
        persona.speech_voice_sample_id ||
        persona.speech_voice_preset_reference ||
        persona.speech_voice_design_prompt?.trim() ||
        persona.speech_voice_id?.trim()
      )
    ) {
      issues.push("speech_voice");
    }
  }
  const remote = [
    { url: text.state?.config.custom_endpoint_url, issue: "text_endpoint" },
    {
      url:
        transcription?.targets[0]?.kind === "custom-endpoint"
          ? transcription.targets[0].endpoint.endpoint_url
          : undefined,
      issue: "stt_endpoint",
    },
    {
      url: speech.failureReason ? undefined : speech.target?.endpoint?.endpoint_url,
      issue: "speech_endpoint",
    },
  ];
  const endpoints = await Promise.all(
    remote.map(async ({ url, issue }) =>
      url && !(await validateRemoteUrl(url, getEndpointRemotePolicy())).valid ? issue : null,
    ),
  );
  issues.push(...endpoints.filter((issue) => issue !== null));
  if (
    !speech.failureReason &&
    speech.source.kind === "clone" &&
    !speech.hasReferenceTranscript &&
    speech.target?.kind === "custom-endpoint" &&
    !issues.includes("speech_endpoint") &&
    (await isLocalFishWrapper(speech.target.endpoint.endpoint_url, speech.target.apiKey, signal))
  ) {
    issues.push("speech_reference_transcript");
  }

  if (text.credentials?.source === "server") {
    const issue = await serverRouteIssue();
    if (issue) issues.push(issue);
  }
  if (!text.invocation || !transcription || transcription.failureReason || speech.failureReason)
    return { issues, context };
  return {
    issues,
    context,
    ready:
      issues.length === 0
        ? {
            persona,
            text,
            speech,
            transcription,
            transcripts,
            textOverrideId: routes.textOverrideId,
            userId,
            serverRouteIssue,
          }
        : undefined,
  };
}

type ReadyVoiceJoin = NonNullable<Awaited<ReturnType<typeof checkVoiceJoin>>["ready"]>;

export interface BufferedVoiceLine {
  text: string;
  frames: Buffer[];
  audible: VoicePcmAudibleRange;
}

export function voiceJoinSelection(ready: ReadyVoiceJoin) {
  const { persona, text, speech, transcription, transcripts, textOverrideId, userId } = ready;
  const { config, llm, fallback_chain, fallback_llms } = text.state;
  // The probe itself advances the credential's last-attempt timestamp.
  const { credential_last_attempt_at: _lastAttempt, ...textConfig } = config;
  const { savedConfig, ...textCredentials } = text.credentials;
  return {
    personaId: persona.persona_id,
    personaLineageId: persona.persona_lineage_id,
    transcripts,
    textOverrideId,
    userId,
    text: {
      llm,
      textConfig,
      textCredentials,
      revision: savedConfig?.credential_revision,
      fallback_chain,
      fallback_llms,
    },
    stt: transcription.targets,
    speech: {
      source: speech.source,
      target: speech.target,
      hasReferenceTranscript: speech.hasReferenceTranscript,
      chatterbox: speech.chatterbox,
      serverConnectionId: speech.routing.serverConnectionId,
    },
  };
}

type WarmupIssue =
  | VoiceJoinIssue
  | { key: "speech_warm_failed"; failure: VoiceMessageSynthesisResult }
  | { key: "provider_failure"; issue: string; providerName: ProviderDisplaySource; source: "server" | "personal" };

class VoiceWarmupRefusal extends Error {
  constructor(public readonly issue: WarmupIssue) {
    super(typeof issue === "string" ? issue : issue.key);
  }
}

type WarmupTarget =
  | { kind: "hosted-model"; model: { provider: string; codename: string }; owner: { kind: string } }
  | { kind: "custom-endpoint"; endpoint: { label: string } };

function warmupTargetLabel(target: WarmupTarget | null | undefined): string {
  if (!target) return "none";
  return target.kind === "hosted-model"
    ? `${target.model.provider}:${target.model.codename} (${target.owner.kind})`
    : target.endpoint.label;
}

async function runWarmupStage(
  stage: "text" | "stt" | "speech",
  ms: number,
  parent: AbortSignal,
  route: { serverId: number; targets: string[] },
  run: (signal: AbortSignal, resetDeadline: (ms: number) => void) => Promise<void>,
): Promise<WarmupIssue | undefined> {
  if (parent.aborted) return "room_changed";
  const deadline = new AbortController();
  let timeoutMs = ms;
  let timer = AbortSignal.timeout(ms);
  const expire = () => deadline.abort(timer.reason);
  timer.addEventListener("abort", expire, { once: true });
  const resetDeadline = (value: number) => {
    timer.removeEventListener("abort", expire);
    timeoutMs = value;
    timer = AbortSignal.timeout(value);
    timer.addEventListener("abort", expire, { once: true });
  };
  const signal = AbortSignal.any([parent, deadline.signal]);
  const aborted = Promise.withResolvers<void>();
  const onAbort = () => aborted.reject(signal.reason);
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    await Promise.race([run(signal, resetDeadline), aborted.promise]);
  } catch (error) {
    if (parent.aborted) return "room_changed";
    if (deadline.signal.aborted) {
      log.warn("Voice warm-up stage timed out", undefined, {
        serverId: route.serverId,
        metadata: { stage, timeoutMs, targets: route.targets },
      });
      return `${stage}_timeout`;
    }
    if (error instanceof VoiceWarmupRefusal) return error.issue;
    throw error;
  } finally {
    timer.removeEventListener("abort", expire);
    signal.removeEventListener("abort", onAbort);
  }
}

export async function warmVoiceJoin(
  ready: ReadyVoiceJoin,
  room: VoiceChannel,
  caller: GuildMember,
  signal: AbortSignal,
  canRequest: () => Promise<boolean>,
  transcriptionProbe: TranscriptionProbe,
  greetingContext?: VoiceGreetingContext,
  recordModel?: RecordVoiceModel,
  notifyPreparation?: () => Promise<void>,
): Promise<{ issue: WarmupIssue } | { text: WarmedVoiceTextRoute; greeting?: BufferedVoiceLine }> {
  const { persona, text, transcription, speech, userId } = ready;
  const serverId = persona.server_id;
  const endpoint = speech.target?.endpoint ?? null;
  const japaneseSpeech = Boolean(endpoint && isIrodoriTtsEndpoint(endpoint));
  const textTarget = `${text.state.llm.llm_provider}:${text.state.llm.llm_codename} (${text.credentials.source})`;
  const textRoute = { serverId, targets: [textTarget] };
  let warmedText: WarmedVoiceTextRoute | undefined;
  const textIssue = await runWarmupStage("text", TEXT_WARMUP_MS, signal, textRoute, async (stageSignal) => {
    const probe = (route: typeof text) =>
      probeVoiceTextRoute({
        room,
        state: route.state,
        credentials: route.credentials,
        caller,
        userId,
        signal: stageSignal,
        canRequest,
        greetingContext: greetingContext && japaneseSpeech ? { ...greetingContext, locale: "ja" } : greetingContext,
        onModelAttempt: recordModel && ((provider, model) => recordModel("text", provider, model)),
      });
    let result = await probe(text);
    if (
      (typeof result === "string" || "issue" in result) &&
      text.credentials.source === "personal" &&
      (await canRequest()) &&
      !stageSignal.aborted
    ) {
      const policy = await loadSpeechRoutingPolicy(persona.server_id, userId);
      if (policy.serverAllowed && policy.fallbackEnabled) {
        const issue = await ready.serverRouteIssue();
        if (issue) throw new VoiceWarmupRefusal(issue);
        const fallback = await resolveVoiceServerText(persona, room, ready.textOverrideId);
        if (fallback.invocation && (await canRequest())) result = await probe(fallback);
      }
    }
    if (typeof result === "string" || "issue" in result) throw new VoiceWarmupRefusal(result);
    warmedText = result;
  });
  if (textIssue || !warmedText || !(await canRequest())) return { issue: textIssue ?? "room_changed" };

  const sttRoute = { serverId, targets: transcription.targets.map(warmupTargetLabel) };
  const sttIssue = await runWarmupStage("stt", STT_WARMUP_MS, signal, sttRoute, async (stageSignal) => {
    let attempted: TranscriptionTarget | undefined;
    const result = await transcribeAudioBuffer({
      serverId: persona.server_id,
      userId: userId ?? undefined,
      targets: transcription.targets,
      mayAttempt: canRequest,
      audioBuffer: WARMUP_WAV,
      filename: "voice-readiness.wav",
      mimeType: "audio/wav",
      abortSignal: stageSignal,
      onAttempt: (target) => {
        attempted = target;
        if (recordModel) recordVoiceTranscriptionModel(recordModel, target);
      },
    });
    if (result.failureReason && result.failureReason !== "empty_transcript") {
      if (result.failureReason === "missing_api_key") throw new VoiceWarmupRefusal("stt_key");
      const status = result.providerStatus;
      if (attempted && status !== undefined && status >= 400) {
        const issue =
          status === 401 || status === 403
            ? "stt_access_denied"
            : status === 402 || status === 429
              ? "stt_limit"
              : "stt_warm_failed";
        throw new VoiceWarmupRefusal({
          key: "provider_failure",
          issue,
          providerName: speechProviderDisplaySource(attempted),
          source: attempted.kind === "hosted-model" ? attempted.owner.kind : "server",
        });
      }
      throw new VoiceWarmupRefusal("stt_warm_failed");
    }
  });
  if (sttIssue || !(await canRequest())) return { issue: sttIssue ?? "room_changed" };
  for (const target of transcription.targets) {
    if (!(await canRequest()) || signal.aborted) return { issue: "room_changed" };
    await probeTranscriptionStream(
      target,
      { serverId, userId: userId ?? undefined },
      signal,
      transcriptionProbe,
      recordModel && (() => recordVoiceTranscriptionModel(recordModel, target)),
    );
  }
  if (!(await canRequest()) || signal.aborted) return { issue: "room_changed" };

  const spokenGreeting = prepareSpokenLine(warmedText.greeting ?? "", [
    persona.persona_nickname,
    ...collectPersonaNameAliases(persona, persona.persona_nickname),
  ]);
  const greeting = /\p{L}/u.test(spokenGreeting) && !/[<>[\]{}]/u.test(spokenGreeting) ? spokenGreeting : undefined;
  let greetingFrames: Buffer[] | undefined = greeting ? [] : undefined;
  let greetingAudible: VoicePcmAudibleRange | undefined;
  const speechRoute = { serverId, targets: [warmupTargetLabel(speech.target)] };
  const speechIssue = await runWarmupStage(
    "speech",
    SPEECH_WARMUP_MS,
    signal,
    speechRoute,
    async (stageSignal, resetDeadline) => {
      const result = await synthesizeVoiceMessage({
        ...speech,
        endpoint,
        endpointApiKey: speech.target?.apiKey ?? "",
        script: greeting ?? (japaneseSpeech ? "準備できたよ。" : "Ready."),
        spokenReply: true,
        onReferencePreparation: async (active) => {
          stageSignal.throwIfAborted();
          resetDeadline(active ? ZONOS_PREPARATION_MS : SPEECH_WARMUP_MS);
          if (active) await notifyPreparation?.();
        },
        onModelAttempt: recordModel && ((provider, model) => recordModel("tts", provider, model)),
        abortSignal: stageSignal,
        consumeAudio: createVoiceAudioConsumer(async (frame, _signal, audible) => {
          if (!greetingFrames) return;
          if (audible) {
            greetingAudible ??= { start: greetingFrames.length, end: 0 };
            greetingAudible.end = greetingFrames.length + 1;
          }
          greetingFrames.push(frame);
        }),
      });
      if (!result.success) {
        throw new VoiceWarmupRefusal(
          result.requestDenied ? "speech_spend" : { key: "speech_warm_failed", failure: result },
        );
      }
      if (result.audioBuffer) {
        try {
          const pcm = await decodeAudioToVoicePcm(result.audioBuffer, stageSignal);
          if (!pcm.length) throw new Error("Empty synthesis");
          if (greeting) {
            greetingAudible = voicePcmAudibleRange(pcm);
            greetingFrames = greetingAudible ? await encodeVoicePcmToOpusFrames(pcm) : undefined;
          }
        } catch (error) {
          stageSignal.throwIfAborted();
          await log.error("Voice warm-up audio conversion failed", error, {
            errorType: "VoiceWarmupAudioConversionFailed",
            serverId,
            userId,
            metadata: { backend: result.backendKey, bytes: result.audioBuffer.length },
          });
          throw new VoiceWarmupRefusal("speech_conversion_failed");
        }
      }
    },
  );
  if (speechIssue) return { issue: speechIssue };
  return {
    text: warmedText,
    greeting:
      greeting && greetingFrames && greetingAudible
        ? { text: greeting, frames: greetingFrames, audible: greetingAudible }
        : undefined,
  };
}
