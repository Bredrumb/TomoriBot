import { ChannelType, type AnyThreadChannel, type BaseGuildTextChannel, type VoiceBasedChannel } from "discord.js";
import { PrivacyLevel, type TomoriState } from "@/types/db/schema";
import { getCachedBlacklistStatus, getCachedPrivacyLevel } from "@/utils/cache/userCache";
import { ELEVENLABS_SERVICE_NAME } from "@/utils/audio/elevenLabsAccount";
import { transcribeAudioBufferForServer } from "@/utils/audio/audioAttachmentTranscription";
import { tomoriChat } from "@/events/messageCreate/tomoriChat";
import { log } from "@/utils/misc/logger";
import { getOptApiKey } from "@/utils/security/crypto";
import {
  resolveActiveEndpointByCapability,
  resolveSpeechEndpointById,
  type SpeechEndpointResult,
} from "@/utils/provider/speechEndpointResolver";
import { configRepository } from "@/utils/db/repositories/ConfigRepository";
import { llmModelRepo } from "@/utils/db/repositories/LlmModelRepository";
import { personaRepository } from "@/utils/db/repositories/PersonaRepository";
import { synthesizeVoiceMessage, type ResolvedVoiceSource } from "@/utils/speech/voiceMessageSynthesis";
import { resolveVoiceSourceCandidates } from "@/utils/speech/voiceSourceResolution";
import { createClauseSynthesizer, createSpokenReplyPlayback } from "./spokenReplyPlayback";
import { startVoiceTurnCaption } from "./voiceTurnCaption";
import { opusFramesToSttWav } from "./audio";
import { appendVoiceSessionHistory, playVoiceAudioFrames, type VoiceSession, type VoiceTurn } from "./voiceSession";

const MAX_TTS_SCRIPT_CHARS = 2000;
export function attachVoiceTurnRunner(session: VoiceSession): void {
  session.onTurn = (turn) => {
    if (session.busy) {
      if (session.pendingTurn) {
        log.info(`Voice turn ${turn.userId} queued over superseded pending turn in guild ${session.guildId}`);
      }
      session.pendingTurn = turn;
      return;
    }
    session.busy = true;
    void runTurnQueue(session, turn);
  };
}

async function runTurnQueue(session: VoiceSession, firstTurn: VoiceTurn): Promise<void> {
  try {
    let turn: VoiceTurn | null = firstTurn;
    while (turn && !session.destroyed) {
      await processVoiceTurn(session, turn);
      turn = session.pendingTurn;
      session.pendingTurn = null;
    }
  } finally {
    session.busy = false;
  }
}

async function processVoiceTurn(session: VoiceSession, turn: VoiceTurn): Promise<void> {
  const turnSeq = ++session.turnSeq;
  const startedAt = Date.now();
  const tag = `guild=${session.guildId} turn=${turnSeq} user=${turn.userId}`;

  try {
    const guild = session.client.guilds.cache.get(session.guildId);
    if (!guild) return;
    if (await getCachedBlacklistStatus(session.guildId, turn.userId)) {
      log.info(`Voice turn dropped, blacklisted speaker | ${tag}`);
      return;
    }
    if (!("transcript" in turn) && (await getCachedPrivacyLevel(turn.userId)) === PrivacyLevel.FULL) {
      log.info(`Voice turn dropped, full privacy speaker | ${tag}`);
      return;
    }

    const speaker = await guild.members.fetch(turn.userId).catch(() => null);
    if (!speaker || speaker.user.bot) return;

    const allPersonas = await personaRepository.loadAllForServer(session.guildId);
    const mainPersona = allPersonas.find((persona) => !persona.is_alter);
    if (!mainPersona?.persona_id) {
      log.warn(`Voice turn dropped, no main persona | ${tag}`);
      return;
    }

    const voiceConfig = await configRepository.getSpeechConfig(mainPersona.server_id);
    const sttEndpoint = voiceConfig?.voice_stt_connection_id
      ? await resolveSpeechEndpointById(mainPersona.server_id, "transcription", voiceConfig.voice_stt_connection_id)
      : null;
    const voiceLlm = voiceConfig?.voice_llm_id ? await llmModelRepo.loadLlmById(voiceConfig.voice_llm_id) : null;
    const ttsEndpoint = voiceConfig?.voice_tts_connection_id
      ? await resolveSpeechEndpointById(mainPersona.server_id, "speech", voiceConfig.voice_tts_connection_id)
      : null;
    // Log resolved models because stale selections silently fall back to server defaults.
    log.info(
      `Voice turn models | ${tag} llm=${voiceLlm ? `${voiceLlm.llm_provider}:${voiceLlm.llm_codename}` : "server default"} stt=${sttEndpoint?.endpoint.label ?? "server default"} tts=${ttsEndpoint?.endpoint.label ?? "server default"}`,
    );

    let transcript: string | undefined;
    if ("transcript" in turn) {
      transcript = turn.transcript;
    } else {
      const wav = opusFramesToSttWav(turn.frames);
      const transcription = await transcribeAudioBufferForServer({
        serverId: mainPersona.server_id,
        audioBuffer: wav,
        filename: "voice-turn.wav",
        mimeType: "audio/wav",
        endpointOverride: sttEndpoint,
      });
      transcript = transcription.transcriptText?.trim();
      if (!transcript) {
        log.info(`Voice turn produced no transcript (${transcription.failureReason ?? "empty"}) | ${tag}`);
        return;
      }
    }
    const sttDoneAt = Date.now();

    const pairedChannel = guild.channels.cache.get(session.pairedChannelId);
    if (!pairedChannel || !isCaptionableChannel(pairedChannel)) {
      log.warn(`Voice turn dropped, paired text channel unavailable | ${tag}`);
      return;
    }
    const { trigger, caption } = startVoiceTurnCaption(pairedChannel, speaker, transcript);
    void caption.then((posted) => {
      if (!posted) {
        log.warn(`Voice transcript caption unavailable; voice turn continues | ${tag} trigger=${trigger.id}`);
      }
    });

    // Streamed speech may already have played when a turn stops before text delivery.
    const speak = await resolveReplyVoice(mainPersona, ttsEndpoint);
    if (!speak) {
      log.info(`Voice turn reply not spoken (no usable voice source or synthesis endpoint) | ${tag}`);
      return;
    }

    appendVoiceSessionHistory(session, {
      id: trigger.id,
      authorId: turn.userId,
      authorName: speaker.displayName,
      authorType: "user",
      content: transcript,
      createdAt: trigger.createdTimestamp,
      imageAttachments: [],
      videoAttachments: [],
    });
    const spokenHistory = session.history.slice();

    let firstAudioAt = 0;
    const synthesizeClause = createClauseSynthesizer(async (clause) => {
      const audio = await speak(clause);
      if (audio && firstAudioAt === 0) {
        firstAudioAt = Date.now();
      }
      return audio;
    });
    const playback = createSpokenReplyPlayback(synthesizeClause, MAX_TTS_SCRIPT_CHARS);
    let playbackError: unknown;
    const playbackDone = playVoiceAudioFrames(session, playback).catch((error: unknown) => {
      playbackError = error;
    });

    let replyDoneAt = Date.now();
    try {
      await tomoriChat({
        client: session.client,
        message: trigger,
        isFromQueue: false,
        isManuallyTriggered: true,
        isUserImpersonation: true,
        impersonatedUserId: turn.userId,
        replyAsPersona: true,
        ...(voiceLlm ? { llmOverrideCodename: voiceLlm.llm_codename, llmOverrideProvider: voiceLlm.llm_provider } : {}),
        // Constrains this turn only: the same endpoint keeps images and a full reply budget for text chat.
        manualStreamingContextOverrides: {
          replyWillBeSpoken: true,
          replySpeakerTurns: voiceConfig?.voice_reply_speaker_turns,
          spokenHistory,
          spokenTextTap: (chunk) => playback.push(chunk),
        },
        onGenerationResult: (result) => {
          for (const [index, response] of result.personaResponses.entries()) {
            if (!response.text.trim()) continue;
            appendVoiceSessionHistory(session, {
              id: result.firstDeliveredMessageId ?? `${trigger.id}-reply-${index}`,
              authorId: session.client.user?.id ?? mainPersona.persona_nickname,
              authorName: response.personaName,
              authorType: "persona",
              personaName: response.personaName,
              authorPersonaId: response.personaId,
              authorPersonaLineageId: response.personaLineageId,
              content: response.text,
              createdAt: Date.now(),
              imageAttachments: [],
              videoAttachments: [],
            });
          }
        },
        textQuotaSource: "user",
        textQuotaTriggerKey: `voice-${session.guildId}-${turnSeq}`,
        textQuotaUserDiscId: turn.userId,
        manualTriggerInvoker: {
          userDiscId: turn.userId,
          username: speaker.user.username,
          member: speaker,
        },
      });
      replyDoneAt = Date.now();
    } finally {
      playback.end();
    }
    await playbackDone;

    if (playbackError) {
      log.warn(`Voice playback failed | ${tag}`, playbackError);
    } else if (playback.clauses === 0) {
      log.info(
        `Voice turn produced no playable speech | ${tag} chars=${playback.speechChars} truncated=${playback.truncated}`,
      );
    }

    log.info(
      `Voice turn done | ${tag} stt=${sttDoneAt - startedAt}ms reply=${replyDoneAt - sttDoneAt}ms ` +
        `first-audio=${firstAudioAt === 0 ? "none" : `${firstAudioAt - sttDoneAt}ms`} ` +
        `play=${Date.now() - replyDoneAt}ms clauses=${playback.clauses} chars=${playback.speechChars}` +
        `${playback.truncated ? " truncated" : ""} speech=${turn.durationMs}ms`,
    );
  } catch (error) {
    log.warn(`Voice turn failed | ${tag}`, error);
  }
}

type ReplyVoice = (script: string) => Promise<Buffer | null>;

async function resolveReplyVoice(
  mainPersona: TomoriState,
  endpointOverride: SpeechEndpointResult | null,
): Promise<ReplyVoice | null> {
  const speechEndpoint = endpointOverride ?? (await resolveActiveEndpointByCapability(mainPersona.server_id, "speech"));
  const endpoint = speechEndpoint?.endpoint ?? null;
  const endpointApiKey = speechEndpoint?.apiKey ?? "";

  const candidates = resolveVoiceSourceCandidates({
    targets: { design: endpoint, clone: endpoint },
    persona: mainPersona,
  });
  const candidate = candidates[0];
  if (!candidate) return null;

  let source: ResolvedVoiceSource;
  if (candidate.shape === "design") {
    source = { kind: "design", designPrompt: candidate.designPrompt ?? "" };
  } else if (candidate.shape === "clone" && candidate.sampleId) {
    source = { kind: "clone", voiceSampleId: candidate.sampleId };
  } else if (candidate.shape === "server-voice" && mainPersona.speech_voice_id?.trim()) {
    source = { kind: "server-voice", voiceName: mainPersona.speech_voice_id.trim() };
  } else if (candidate.shape === "elevenlabs" && mainPersona.speech_voice_id?.trim()) {
    source = { kind: "elevenlabs", voiceId: mainPersona.speech_voice_id.trim() };
  } else {
    return null;
  }

  const endpointIsElevenLabs = endpoint?.api_style === "elevenlabs";
  const elevenLabsApiKey =
    source.kind === "elevenlabs"
      ? (endpointIsElevenLabs ? endpointApiKey : "") ||
        (await getOptApiKey(mainPersona.server_id, ELEVENLABS_SERVICE_NAME)) ||
        ""
      : "";

  return async (script: string): Promise<Buffer | null> => {
    const result = await synthesizeVoiceMessage({
      endpoint,
      endpointApiKey,
      elevenLabsApiKey,
      source,
      script,
      chatterbox: {
        turboEnabled: mainPersona.config.chatterbox_turbo_enabled ?? true,
        cfgWeight: mainPersona.config.chatterbox_cfg_weight ?? 0.5,
        exaggeration: mainPersona.config.chatterbox_exaggeration ?? 0.5,
      },
    });

    if (!result.success || !result.audioBuffer) {
      log.warn(
        `Voice reply clause not synthesized (${result.backendKey}): ${result.details ?? result.errorKind ?? "unknown"}`,
      );
      return null;
    }
    return result.audioBuffer;
  };
}

function isCaptionableChannel(channel: object): channel is BaseGuildTextChannel | AnyThreadChannel | VoiceBasedChannel {
  const type = (channel as { type?: number }).type;
  return (
    type === ChannelType.GuildText ||
    type === ChannelType.PublicThread ||
    type === ChannelType.PrivateThread ||
    type === ChannelType.GuildVoice ||
    type === ChannelType.GuildStageVoice
  );
}
