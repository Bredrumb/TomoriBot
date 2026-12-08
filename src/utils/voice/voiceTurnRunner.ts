import { ChannelType, SnowflakeUtil } from "discord.js";
import { CooldownType, PrivacyLevel } from "@/types/db/schema";
import { getCachedBlacklistStatus, getCachedPrivacyLevel, getCachedUserRow } from "@/utils/cache/userCache";
import { getCachedMainPersona } from "@/utils/cache/tomoriStateCache";
import { transcribeAudioBuffer } from "@/utils/audio/audioAttachmentTranscription";
import { TranscriptionStreams, type StreamFinal, type TranscriptionProbe } from "@/utils/audio/transcriptionStream";
import {
  checkTextQuotaForAdmission,
  enforceGlobalRateLimit,
  evaluateChatAccess,
  rejectOnMessageTriggerCooldown,
} from "@/utils/chat/admissionGuards";
import { releaseTextQuotaForTrigger } from "@/utils/chat/textQuotaState";
import type { GenerationTurnResult } from "@/utils/chat/types";
import { isAutochatOverrideChannel } from "@/utils/chat/triggerProcessor";
import { resolveBotSendBlock } from "@/utils/discord/botSendBlock";
import { createLocalTurnAnchor } from "@/utils/discord/turnAnchor";
import { createStandardEmbed } from "@/utils/discord/embedHelper";
import { sendChannelMessageOnce } from "@/utils/discord/webhook/singleAttemptMessage";
import { tomoriChat } from "@/events/messageCreate/tomoriChat";
import { ColorCode, log } from "@/utils/misc/logger";
import { personaRepository } from "@/utils/db/repositories/PersonaRepository";
import { synthesizeVoiceMessage } from "@/utils/speech/voiceMessageSynthesis";
import {
  elevenLabsVoiceErrorKey,
  isElevenLabsVoiceFailure,
  type ElevenLabsVoiceFailure,
} from "@/utils/audio/elevenLabsVoiceClone";
import { resolveSpokenExpression, spokenExpressionPrompt } from "@/utils/speech/spokenExpression";
import { ContextItemTag } from "@/types/misc/context";
import { resolveVoiceTurnRoutes } from "./voiceTurnRouting";
import { createClauseSynthesizer, createSpokenReplyPlayback } from "./spokenReplyPlayback";
import { postVoiceTurnCaption } from "@/utils/voice/voiceTurnCaption";
import { getVoiceRoomIssues } from "@/utils/voice/voiceRoom";
import { isPersonaAllowedForTrigger } from "@/utils/persona/personaAccess";
import { findProviderRequestDeniedError } from "@/utils/provider/providerUsage";
import type { TranscriptionTarget } from "@/utils/provider/speechEndpointResolver";
import type { SimplifiedMessageForContext } from "@/utils/text/context/types";
import type { VoiceSegment } from "@/utils/voice/turnEndpointer";
import {
  classifyTurnCompletion,
  readSegmentTranscript,
  renderTranscriptParts,
  type TranscriptPart,
  type TurnHoldClass,
} from "@/utils/voice/turnCompletion";
import type { VoiceSegmentTiming, VoiceTurnTiming } from "@/utils/voice/voiceDiagnostics";
import { createVoiceAudioConsumer, createVoiceOpusDecoder, downsampleVoicePcm, opusFramesToSttWav } from "./audio";
import {
  appendVoiceSessionHistory,
  isVoiceRoomReady,
  playVoiceAudioFrames,
  type QueuedVoiceTurn,
  type VoiceSession,
} from "./voiceSession";

const MAX_TTS_SCRIPT_CHARS = 2000;
const STT_CHUNK_FRAMES = 5;

interface TurnState {
  userId: string;
  quotaKey: string;
  signal: AbortSignal;
  admitted: boolean;
  admittedServerText?: boolean;
  captioned: number;
  captionTail?: Promise<void>;
  historyId?: string;
  context?: VoiceInput;
}

interface MicrophoneTurn extends TurnState {
  kind: "mic";
  sequence: number;
  segments: { text: string; parts: TranscriptPart[] }[];
  durationMs: number;
  inputAt: number;
  sttStartedAt?: number;
  sttDoneAt?: number;
  queuedAt: number;
  pending: number;
  deadline?: number;
  timer?: ReturnType<typeof setTimeout>;
  holdClass?: TurnHoldClass;
  replyContinuations: number;
}

type TypedTurn = TurnState & QueuedVoiceTurn & { kind: "typed" };
type ReplyTurn = MicrophoneTurn | TypedTurn;
type VoiceInput = NonNullable<Awaited<ReturnType<typeof prepareVoiceInput>>>;
type BeforeFirstAudio = (frames: AsyncIterable<Buffer>, signal: AbortSignal) => AsyncIterable<Buffer>;
type OpenStream = ReturnType<TranscriptionStreams["begin"]>;
type StreamAttempt = StreamFinal | null | undefined;

interface SegmentCapture {
  turn: MicrophoneTurn;
  input: number;
  longEnough: PromiseWithResolvers<boolean>;
  waiting: boolean;
  prepared: Promise<VoiceInput | undefined>;
  stream: ReturnType<typeof streamSegmentAudio>;
}

async function isEligibleSpeaker(
  guildId: string,
  { userId, kind }: Pick<ReplyTurn, "userId" | "kind">,
): Promise<boolean> {
  return (
    !(await getCachedBlacklistStatus(guildId, userId)) &&
    (kind === "typed" || (await getCachedPrivacyLevel(userId)) !== PrivacyLevel.FULL)
  );
}

const voiceTranscriptionStreams = new WeakMap<VoiceSession, TranscriptionStreams>();

export function applyVoiceTranscriptionProbe(session: VoiceSession, probe: TranscriptionProbe): void {
  voiceTranscriptionStreams.get(session)?.applyProbe(probe);
}

export function attachVoiceTurnRunner(session: VoiceSession): void {
  const openTurns = new Map<string, MicrophoneTurn>();
  const speakerControllers = new Map<string, AbortController>();
  const segmentTasks = new Map<string, Promise<void>>();
  const captures = new Map<string, SegmentCapture>();
  const admissions = new Map<string, Promise<VoiceInput | undefined>>();
  const streams = new TranscriptionStreams();
  voiceTranscriptionStreams.set(session, streams);
  let segmentProgress = Promise.withResolvers<void>();
  const carriedSounds = new Map<string, TranscriptPart[]>();
  const lastSegmentEnds = new Map<string, number>();
  let ready: MicrophoneTurn | undefined;
  let continuation: ReplyTurn[] = [];
  let running: { turns: ReplyTurn[]; controller: AbortController; audioStarted: boolean } | undefined;
  let sequence = 0;
  let latestEligibleInput = 0;
  let pendingTypedSequence = 0;

  function speakerSignal(userId: string): AbortSignal {
    let controller = speakerControllers.get(userId);
    if (!controller) {
      controller = new AbortController();
      speakerControllers.set(userId, controller);
    }
    return controller.signal;
  }

  function turnState(userId: string): TurnState {
    return {
      userId,
      quotaKey: SnowflakeUtil.generate().toString(),
      signal: speakerSignal(userId),
      admitted: false,
      captioned: 0,
    };
  }

  function release(turn: ReplyTurn): void {
    void releaseTextQuotaForTrigger(turn.quotaKey);
  }

  function notifySegmentProgress(): void {
    segmentProgress.resolve();
    segmentProgress = Promise.withResolvers<void>();
  }

  async function waitForSegments(signal: AbortSignal): Promise<void> {
    const abort = Promise.withResolvers<void>();
    const onAbort = () => abort.resolve();
    signal.addEventListener("abort", onAbort, { once: true });
    try {
      while (!signal.aborted && hasSegmentsToSettle()) await Promise.race([segmentProgress.promise, abort.promise]);
    } finally {
      signal.removeEventListener("abort", onAbort);
    }
  }

  function hasSegmentsToSettle(): boolean {
    return (
      segmentTasks.size > 0 ||
      !!running?.turns.some((turn) => {
        const capture = captures.get(turn.userId);
        return capture?.waiting && capture.turn === turn;
      })
    );
  }

  function isRetained(turn: ReplyTurn): boolean {
    return (
      openTurns.get(turn.userId) === turn ||
      captures.get(turn.userId)?.turn === turn ||
      ready === turn ||
      continuation.includes(turn) ||
      !!running?.turns.includes(turn)
    );
  }

  function drain(): void {
    if (running || !isVoiceRoomReady(session)) return;
    let turns: ReplyTurn[];
    if (continuation.length) {
      if (continuation.some((turn) => openTurns.get(turn.userId) === turn)) return;
      turns = continuation;
      continuation = [];
    } else if (ready) {
      turns = [ready];
      ready = undefined;
    } else {
      if (openTurns.size || !session.pendingTurn) return;
      const typed = session.pendingTurn;
      session.pendingTurn = null;
      turns = [{ ...typed, ...turnState(typed.userId), kind: "typed" }];
    }

    const active = { turns, controller: new AbortController(), audioStarted: false };
    running = active;
    session.activeTurn = { userId: turns[turns.length - 1].userId, controller: active.controller };

    const beforeFirstAudio: BeforeFirstAudio = async function* (frames, signal) {
      for await (const frame of frames) {
        if (!active.audioStarted) {
          if (hasSegmentsToSettle()) await waitForSegments(signal);
          if (signal.aborted) return;
          active.audioStarted = true;
          carriedSounds.clear();
        }
        yield frame;
      }
    };

    void (async () => {
      const signal = active.controller.signal;
      try {
        await processVoiceReply(session, turns, signal, beforeFirstAudio);
        if (!active.audioStarted) await waitForSegments(signal);
      } catch (error) {
        if (!signal.aborted) log.warn("Voice reply failed", error, { metadata: { guildId: session.guildId } });
      } finally {
        if (running === active) {
          running = undefined;
          session.activeTurn = undefined;
        }
        for (const turn of turns) if (!isRetained(turn)) release(turn);
        drain();
      }
    })();
  }

  function settleHold(turn: MicrophoneTurn): void {
    clearTimeout(turn.timer);
    turn.timer = undefined;
    if (openTurns.get(turn.userId) !== turn || turn.pending) return;
    if (turn.deadline === undefined) {
      openTurns.delete(turn.userId);
      if (!isRetained(turn)) release(turn);
      drain();
      return;
    }
    if (session.endpointer.hasActiveSegment(turn.userId)) return;
    const remaining = turn.deadline - performance.now();
    if (remaining > 0) {
      turn.timer = setTimeout(() => settleHold(turn), remaining);
      return;
    }
    turn.deadline = undefined;
    turn.queuedAt = performance.now();
    openTurns.delete(turn.userId);
    if (!continuation.includes(turn)) {
      if (
        (ready && ready.sequence > turn.sequence) ||
        (running && session.pendingTurn && pendingTypedSequence > turn.sequence)
      ) {
        release(turn);
      } else {
        const previous = ready;
        ready = turn;
        if (previous) release(previous);
        if (running && session.pendingTurn) session.pendingTurn = null;
      }
    }
    drain();
  }

  session.onTurn = async (turn) => {
    if (!isVoiceRoomReady(session)) return;
    const room = session.room;
    const queuedAt = performance.now();
    const input = ++sequence;
    const signal = speakerSignal(turn.userId);
    if (!(await isEligibleSpeaker(session.guildId, { userId: turn.userId, kind: "typed" }))) return;
    const speaker = session.client.guilds.cache.get(session.guildId)?.voiceStates.cache.get(turn.userId);
    if (
      input < latestEligibleInput ||
      room !== session.room ||
      signal.aborted ||
      !isVoiceRoomReady(session) ||
      speaker?.channelId !== room.channelId ||
      speaker.serverMute
    ) {
      return;
    }
    latestEligibleInput = input;
    pendingTypedSequence = input;
    session.pendingTurn = { ...turn, queuedAt };
    if (running && ready && ready.sequence < input) {
      release(ready);
      ready = undefined;
    }
    drain();
  };

  function turnForSegment(userId: string, input: number, inputAt: number): MicrophoneTurn {
    const unheard = running && !running.audioStarted && !running.controller.signal.aborted ? running.turns : [];
    const sameSpeaker = (turn: ReplyTurn): turn is MicrophoneTurn => turn.kind === "mic" && turn.userId === userId;
    return (
      openTurns.get(userId) ??
      continuation.find(sameSpeaker) ??
      unheard.find(sameSpeaker) ?? {
        ...turnState(userId),
        kind: "mic" as const,
        sequence: input,
        segments: [],
        durationMs: 0,
        inputAt,
        queuedAt: 0,
        pending: 0,
        replyContinuations: 0,
      }
    );
  }

  const openStream = (turn: MicrophoneTurn, prepared: VoiceInput, target: TranscriptionTarget) => {
    const diagnostics = session.room.diagnostics;
    return streams.begin(
      turn.userId,
      target,
      { serverId: prepared.mainPersona.server_id, userId: prepared.userId ?? undefined },
      turn.signal,
      prepared.canTrigger,
      diagnostics && (() => diagnostics.trackSttSocket()),
    );
  };

  session.onSpeechPacket = (userId, frames, longEnough) => {
    let capture = captures.get(userId);
    if (!capture) {
      const input = ++sequence;
      const turn = turnForSegment(userId, input, performance.now());
      const threshold = Promise.withResolvers<boolean>();
      const prior = admissions.get(userId) ?? Promise.resolve();
      const prepared = prior
        .then(async () => {
          if (turn.signal.aborted) return;
          return prepareVoiceInput(session, turn, input, threshold.promise);
        })
        .catch((error: unknown) => {
          if (!turn.signal.aborted)
            log.warn("Voice segment admission failed", error, { metadata: { guildId: session.guildId } });
          return undefined;
        });
      admissions.set(userId, prepared);
      const opening = prepared.then((context) => {
        const target = context?.routes.transcription?.targets[0];
        if (context && target && !turn.signal.aborted) return openStream(turn, context, target);
      });
      const stream = streamSegmentAudio(frames, opening, async () => (await prepared)?.canTrigger() ?? false);
      const waitingCapture = { turn, input, prepared, stream, longEnough: threshold, waiting: true };
      void prepared.then((context) => {
        if (!context) {
          waitingCapture.waiting = false;
          notifySegmentProgress();
        }
        if (admissions.get(userId) === prepared) admissions.delete(userId);
        if (turn.signal.aborted) release(turn);
      });
      capture = waitingCapture;
      captures.set(userId, capture);
    }
    if (!longEnough) return;
    capture.stream.update(frames.length);
    capture.longEnough.resolve(true);
  };

  session.onSegment = (segment) => {
    const { userId } = segment;
    const capture = captures.get(userId);
    captures.delete(userId);
    capture?.stream.finish(segment.frames.length);
    if (!isVoiceRoomReady(session)) {
      capture?.longEnough.resolve(false);
      if (capture && !isRetained(capture.turn)) release(capture.turn);
      notifySegmentProgress();
      return Promise.resolve();
    }
    const input = capture?.input ?? ++sequence;
    const turn = capture?.turn ?? turnForSegment(userId, input, segment.lastPacketAt);
    openTurns.set(userId, turn);
    turn.pending++;

    const diagnostics = session.room.diagnostics;
    const previousEnd = lastSegmentEnds.get(userId);
    const timing: VoiceSegmentTiming | undefined = diagnostics && {
      gapMs: previousEnd === undefined ? undefined : Math.max(0, segment.firstPacketAt - previousEnd),
      trailingSilenceFrames: segment.trailingSilenceFrames,
      stt: [],
    };
    if (diagnostics) lastSegmentEnds.set(userId, segment.lastPacketAt);
    const prior = segmentTasks.get(userId) ?? Promise.resolve();
    const operation = prior
      .then(async () => {
        if (turn.signal.aborted) return;
        const prepared = await (capture?.prepared ?? prepareVoiceInput(session, turn, input));
        if (!prepared?.routes.transcription || turn.signal.aborted) return;

        turn.sttStartedAt ??= performance.now();
        const result = await transcribeVoiceSegment(
          segment,
          prepared,
          turn.signal,
          (target) => openStream(turn, prepared, target),
          capture?.stream.final,
          timing,
        );
        if (!result) return;
        const arrivedAt = performance.now();
        if (!(await prepared.canTrigger())) return;
        if (result.failureReason && result.failureReason !== "empty_transcript") {
          await prepared.warn("stt_failed");
          return;
        }
        const transcript = readSegmentTranscript(result, segment.durationMs);
        if (!transcript.text) {
          if (transcript.parts.length)
            carriedSounds.set(userId, [...(carriedSounds.get(userId) ?? []), ...transcript.parts]);
          return;
        }

        turn.sequence = input;
        if (!turn.segments.length) {
          const sounds = carriedSounds.get(userId);
          if (sounds) transcript.parts.unshift(...sounds);
          carriedSounds.delete(userId);
        }
        turn.context = prepared;
        turn.sttDoneAt = arrivedAt;
        turn.inputAt = segment.lastPacketAt;
        turn.durationMs += segment.durationMs;
        turn.segments.push(transcript);
        const lastReply = session.history.findLast((entry) => entry.authorType === "persona");
        const completion = classifyTurnCompletion(
          turn.segments.map(({ text }) => text).join(" "),
          transcript.text,
          result.detectedLanguage,
          lastReply?.content,
        );
        turn.holdClass = completion.holdClass;
        turn.deadline = segment.lastPacketAt + completion.holdMs;

        if (running && !running.audioStarted && !running.controller.signal.aborted) {
          continuation = [...running.turns];
          turn.replyContinuations++;
          running.controller.abort();
        }
        if (continuation.length && !continuation.includes(turn)) continuation.push(turn);
      })
      .catch((error: unknown) => {
        if (!turn.signal.aborted) log.warn("Voice segment failed", error, { metadata: { guildId: session.guildId } });
      })
      .finally(() => {
        turn.pending--;
        if (segmentTasks.get(userId) === operation) {
          segmentTasks.delete(userId);
          notifySegmentProgress();
        }
        if (turn.signal.aborted) {
          release(turn);
          return;
        }
        if (timing) diagnostics?.recordSegment(timing);
        settleHold(turn);
      });
    segmentTasks.set(userId, operation);
    return operation;
  };

  session.onShortSegment = (userId) => {
    const capture = captures.get(userId);
    capture?.longEnough.resolve(false);
    captures.delete(userId);
    notifySegmentProgress();
    if (capture && !isRetained(capture.turn)) release(capture.turn);
    const turn = openTurns.get(userId);
    if (turn) settleHold(turn);
  };

  session.onReceiveReset = (userId) => {
    streams.close(userId);
    for (const [id, capture] of captures) {
      if (userId !== undefined && userId !== id) continue;
      capture.longEnough.resolve(false);
      captures.delete(id);
      if (!isRetained(capture.turn)) release(capture.turn);
    }
    for (const [id, controller] of speakerControllers) {
      if (userId !== undefined && id !== userId) continue;
      controller.abort();
      speakerControllers.delete(id);
      admissions.delete(id);
      carriedSounds.delete(id);
      lastSegmentEnds.delete(id);
      segmentTasks.delete(id);
      const turn = openTurns.get(id);
      if (turn) {
        clearTimeout(turn.timer);
        openTurns.delete(id);
        release(turn);
      }
    }
    if (ready && (userId === undefined || ready.userId === userId)) {
      release(ready);
      ready = undefined;
    }
    if (running?.turns.some((turn) => turn.signal.aborted)) {
      if (userId !== undefined && !running.audioStarted && !continuation.length) continuation = running.turns;
      running.controller.abort();
    }
    for (const turn of continuation) if (turn.signal.aborted) release(turn);
    continuation = continuation.filter((turn) => !turn.signal.aborted);
    if (userId === undefined) {
      running = undefined;
    } else {
      drain();
    }
    notifySegmentProgress();
  };
}

function streamSegmentAudio(frames: Buffer[], opening: OpenStream, canCommit: () => Promise<boolean>) {
  let inputFrames = 0;
  let sentFrames = 0;
  const ended = Promise.withResolvers<void>();
  let writer: ((end: boolean) => void) | undefined;
  const final: Promise<StreamAttempt> = opening
    .then(async (opened) => {
      if (!opened) return opened;
      const { segment, sampleRate } = opened;
      try {
        const decoder = createVoiceOpusDecoder();
        const decode = (count: number) => {
          const pcm = downsampleVoicePcm(decoder.decode(frames.slice(sentFrames, sentFrames + count)), sampleRate);
          sentFrames += count;
          return Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength);
        };
        writer = (end) => {
          try {
            // Leave audio for Scribe's commit message and wait for speech before sending intervening silence.
            while (inputFrames - sentFrames > STT_CHUNK_FRAMES) segment.append(decode(STT_CHUNK_FRAMES));
            if (end) segment.commit(decode(inputFrames - sentFrames));
          } catch {
            segment.cancel();
          }
        };
        try {
          writer(false);
          const closed = segment.final.then(() => false);
          if (await Promise.race([ended.promise.then(() => true), closed])) {
            if (await Promise.race([closed, canCommit()])) writer(true);
            else segment.cancel();
          }
        } finally {
          writer = undefined;
          decoder.close();
        }
      } catch {
        segment.cancel();
      }
      return (await segment.final) ?? null;
    })
    .catch(() => null);
  return {
    final,
    update(count: number) {
      inputFrames = count;
      writer?.(false);
    },
    finish(count: number) {
      inputFrames = count;
      ended.resolve();
    },
  };
}

async function transcribeVoiceSegment(
  segment: VoiceSegment,
  prepared: VoiceInput,
  signal: AbortSignal,
  open: (target: TranscriptionTarget) => OpenStream,
  firstStream?: Promise<StreamAttempt>,
  timing?: VoiceSegmentTiming,
) {
  let result: Awaited<ReturnType<typeof transcribeAudioBuffer>> | undefined;
  let wav: Buffer | undefined;
  for (const [index, target] of (prepared.routes.transcription?.targets ?? []).entries()) {
    if (signal.aborted) return;
    let attempt = index === 0 ? firstStream : undefined;
    if (!attempt && (await prepared.canTrigger())) {
      const stream = streamSegmentAudio(segment.frames, open(target), prepared.canTrigger);
      stream.finish(segment.frames.length);
      attempt = stream.final;
    }
    const streamed = await attempt;
    const provider = target.kind === "custom-endpoint" ? target.endpoint.api_style : target.model.provider;
    if (streamed) {
      timing?.stt.push({ provider, route: "stream", elapsedMs: streamed.commitToFinalMs });
      return streamed.result;
    }
    if (streamed === null) timing?.stt.push({ provider, route: "stream", fallback: true });
    if (signal.aborted || !(await prepared.canTrigger())) return;
    wav ??= opusFramesToSttWav(segment.frames);
    result = await transcribeAudioBuffer({
      serverId: prepared.mainPersona.server_id,
      userId: prepared.userId ?? undefined,
      targets: [target],
      mayAttempt: prepared.canTrigger,
      abortSignal: signal,
      audioBuffer: wav,
      filename: "voice-turn.wav",
      mimeType: "audio/wav",
      onAttemptTiming: timing && ((provider, elapsedMs) => timing.stt.push({ provider, route: "batch", elapsedMs })),
    });
    if (!result.failureReason || result.failureReason === "empty_transcript") return result;
  }
  return result;
}
async function prepareVoiceInput(
  session: VoiceSession,
  turn: ReplyTurn,
  sequence: number,
  longEnough?: Promise<boolean>,
) {
  const typed = turn.kind === "typed";
  const signal = turn.signal;
  const room = session.room;
  const tag = `guild=${session.guildId} turn=${sequence} user=${turn.userId}`;
  const { quotaKey: textQuotaTriggerKey } = turn;
  const guild = session.client.guilds.cache.get(session.guildId);
  if (!guild) return;
  if (!(await isEligibleSpeaker(session.guildId, turn))) return;

  if (signal.aborted) return;
  const speaker = await guild.members.fetch(turn.userId).catch(() => null);
  if (!speaker || speaker.user.bot) return;
  const voiceChannel = speaker.voice.channel;
  if (voiceChannel?.type !== ChannelType.GuildVoice) return;
  const isInCurrentRoom = () =>
    !signal.aborted &&
    session.room === room &&
    isVoiceRoomReady(session) &&
    voiceChannel.id === session.channelId &&
    voiceChannel.id === speaker.voice.channel?.id;
  if (!isInCurrentRoom()) return;

  const allPersonas = await personaRepository.loadAllForServer(session.guildId);
  const mainPersona = allPersonas.find((persona) => !persona.is_alter);
  const personaId = mainPersona?.persona_id;
  if (!mainPersona || !personaId) {
    log.warn(`Voice turn dropped, no main persona | ${tag}`);
    return;
  }

  if (!mainPersona.config.voice_message_enabled || mainPersona.config.thought_log_channel_disc_id === voiceChannel.id) {
    return;
  }
  const user = await getCachedUserRow(turn.userId);
  const userId = user?.user_id ?? null;
  const locale = user?.language_pref ?? guild.preferredLocale ?? "en-US";
  let transcripts = room.transcriptsDisclosed && (mainPersona.config.voice_transcript_chat_mode ?? false);
  const isCurrentSpeaker = () =>
    isInCurrentRoom() &&
    getVoiceRoomIssues(voiceChannel, speaker, false).length === 0 &&
    !resolveBotSendBlock(voiceChannel, guild.members.me);
  const isAutochatOverride = isAutochatOverrideChannel(mainPersona.config, voiceChannel.id);
  const canTrigger = async (): Promise<boolean> => {
    if (!isCurrentSpeaker() || !(await isEligibleSpeaker(session.guildId, turn))) return false;
    const latest = await getCachedMainPersona(session.guildId);
    if (
      latest?.persona_id !== personaId ||
      !latest.config.voice_message_enabled ||
      latest.config.thought_log_channel_disc_id === voiceChannel.id
    ) {
      return false;
    }
    const access = await evaluateChatAccess({
      isDMChannel: false,
      isManuallyTriggered: true,
      isSelfMessage: false,
      isAutochatOverride: isAutochatOverrideChannel(latest.config, voiceChannel.id),
      guildDiscId: session.guildId,
      fallbackUserDiscId: turn.userId,
      message: { id: tag, channelId: voiceChannel.id },
      memberRoleDiscIds: speaker.roles.cache.map((role) => role.id),
      effectiveChannelId: voiceChannel.id,
      serverId: mainPersona.server_id,
      userId,
      allPersonas: [latest],
    });
    return (
      isCurrentSpeaker() &&
      !access.rejectedByWhitelist &&
      isPersonaAllowedForTrigger(access.whitelistStatus, access.personalSpotlightStatus, personaId) &&
      (!access.allowedPersonaIds || access.allowedPersonaIds.has(personaId))
    );
  };
  const canPublish = async (): Promise<boolean> => {
    if (!transcripts || !isCurrentSpeaker() || !(await isEligibleSpeaker(session.guildId, turn))) return false;
    const current = await getCachedMainPersona(session.guildId);
    transcripts =
      transcripts &&
      current?.persona_id === personaId &&
      current.config.voice_message_enabled &&
      (current.config.voice_transcript_chat_mode ?? false) &&
      getVoiceRoomIssues(voiceChannel, speaker, true).length === 0;
    return transcripts && isCurrentSpeaker();
  };
  if (!(await canTrigger())) return;
  if (longEnough && (!(await longEnough) || !(await canTrigger()))) return;
  if (
    !(await enforceGlobalRateLimit({
      userDiscId: turn.userId,
      serverDiscId: session.guildId,
      channel: voiceChannel,
      guild,
      client: session.client,
      messageId: tag,
      notifyUser: false,
    }))
  )
    return;

  const routes = await resolveVoiceTurnRoutes({
    persona: { ...mainPersona, persona_id: personaId },
    channel: voiceChannel,
    userId,
    needsTranscription: !typed,
  });
  if (!(await canTrigger())) return;

  const warn = async (
    reason:
      | "stt_setup"
      | "stt_failed"
      | "text_setup"
      | "text_failed"
      | "speech_setup"
      | "speech_failed"
      | ElevenLabsVoiceFailure,
    replySignal = signal,
  ) => {
    if (replySignal.aborted || !(await canTrigger())) return;
    const notice = await sendChannelMessageOnce(
      voiceChannel,
      {
        embeds: [
          createStandardEmbed(locale, {
            color: ColorCode.WARN,
            titleKey: "commands.voice.turn.unavailable_title",
            descriptionKey: isElevenLabsVoiceFailure(reason)
              ? elevenLabsVoiceErrorKey(reason)
              : `commands.voice.turn.${reason}`,
          }),
        ],
      },
      () => replySignal.throwIfAborted(),
    );
    if (replySignal.aborted) await notice.delete().catch(() => {});
  };
  const { text, speech } = routes;
  if (text.failureReason === "text_spend") return;
  if (!text.invocation || speech.failureReason || routes.transcription?.failureReason) {
    log.warn("Voice turn has no eligible route", undefined, {
      serverId: mainPersona.server_id,
      metadata: {
        speakerDiscId: turn.userId,
        text: text.failureReason,
        speech: speech.failureReason,
        transcription: routes.transcription?.failureReason,
      },
    });
    await warn(routes.transcription?.failureReason ? "stt_setup" : !text.invocation ? "text_setup" : "speech_setup");
    return;
  }

  if (!typed && text.credentials.source === "server") {
    const onCooldown =
      !turn.admittedServerText &&
      (await rejectOnMessageTriggerCooldown({
        serverDiscId: session.guildId,
        userDiscId: turn.userId,
        channelId: voiceChannel.id,
        cooldownType: mainPersona.config.cooldown_type ?? CooldownType.OFF,
        member: speaker,
        isAutochatOverride,
        author: speaker.user,
        locale,
        botName: mainPersona.persona_nickname,
        notifyUser: false,
      }));
    if (onCooldown) return;
    const quota = await checkTextQuotaForAdmission({
      shouldApplyTextQuota: true,
      isPersonaJob: false,
      triggerKey: textQuotaTriggerKey,
      serverId: mainPersona.server_id,
      userDiscId: turn.userId,
      channel: voiceChannel,
      locale,
      notifyUser: false,
    });
    if (!quota.allowed) return;
  }

  return {
    speaker,
    userId,
    isCurrentSpeaker,
    canTrigger,
    canPublish,
    warn,
    routes,
    mainPersona,
    personaId,
    voiceChannel,
  };
}

async function processVoiceReply(
  session: VoiceSession,
  turns: ReplyTurn[],
  signal: AbortSignal,
  beforeFirstAudio: BeforeFirstAudio,
): Promise<void> {
  const startedAt = performance.now();
  const turnSeq = ++session.turnSeq;
  const room = session.room;
  const diagnostics = room.diagnostics;
  const prepared: { turn: ReplyTurn; context: VoiceInput }[] = [];
  for (const turn of turns) {
    if (signal.aborted) return;
    turn.context ??= await prepareVoiceInput(session, turn, turnSeq);
    if (turn.context && (await turn.context.canTrigger())) prepared.push({ turn, context: turn.context });
  }
  const primary = prepared.at(-1);
  if (!primary || signal.aborted) return;
  const { turn, context } = primary;
  const { speaker, isCurrentSpeaker, canPublish, warn, routes, mainPersona, personaId, voiceChannel } = context;
  const { text, speech } = routes;
  if (!text.invocation || speech.failureReason) return;
  const canTrigger = async () => !signal.aborted && (await context.canTrigger()) && !signal.aborted;
  const expression = resolveSpokenExpression(speech, speech.hasReferenceTranscript);
  const inputs = prepared.map(({ turn, context }) => {
    const transcript =
      turn.kind === "typed"
        ? turn.transcript
        : turn.segments.map(({ parts }) => renderTranscriptParts(parts, expression.tags)).join(" ");
    const anchor = createLocalTurnAnchor(voiceChannel, context.speaker.user, transcript);
    turn.historyId ??= anchor.id;
    const existing = session.history.find((entry) => entry.id === turn.historyId);
    const utterance: SimplifiedMessageForContext = {
      id: turn.historyId,
      authorId: turn.userId,
      authorName: context.speaker.displayName,
      authorType: "user",
      content: transcript,
      createdAt: existing?.createdAt ?? anchor.createdTimestamp,
      imageAttachments: [],
      videoAttachments: [],
    };
    return { turn, context, anchor, utterance };
  });
  const last = inputs[inputs.length - 1];
  const trigger = last.anchor;
  const updates = new Map(inputs.map(({ utterance }) => [utterance.id, utterance]));
  const spokenHistory = session.history.map((entry) => {
    const updated = updates.get(entry.id);
    updates.delete(entry.id);
    return updated ?? entry;
  });
  spokenHistory.push(...updates.values());
  const promptHistory = spokenHistory.map((entry) =>
    entry.id === last.utterance.id ? { ...entry, id: trigger.id } : entry,
  );
  const publishText = await canPublish();
  if (signal.aborted) return;

  const textQuotaTriggerKey = turn.quotaKey;
  const tag = `guild=${session.guildId} turn=${turnSeq} user=${turn.userId}`;
  const timing: VoiceTurnTiming | undefined = diagnostics && {
    input: turn.kind,
    inputAt: turn.kind === "mic" ? turn.inputAt : turn.queuedAt,
    queuedAt: turn.queuedAt,
    startedAt,
    sttStartedAt: turn.kind === "mic" ? turn.sttStartedAt : undefined,
    sttDoneAt: turn.kind === "mic" ? turn.sttDoneAt : undefined,
    holdClass: turn.kind === "mic" ? turn.holdClass : undefined,
    segmentContinuations: turn.kind === "mic" ? turn.segments.length - 1 : undefined,
    replyContinuations: turn.kind === "mic" ? turn.replyContinuations : undefined,
  };
  const playbackController = new AbortController();
  const playbackSignal = AbortSignal.any([signal, playbackController.signal]);
  const markTtsAudio = timing && (() => (timing.firstTtsAudioAt ??= performance.now()));
  let voiceFailure: ElevenLabsVoiceFailure | undefined;
  const playback = createSpokenReplyPlayback(
    async (clause, emit, signal, direction) => {
      if (!(await canTrigger()) || signal.aborted) return null;
      if (timing) timing.ttsStartedAt ??= performance.now();
      const result = await synthesizeVoiceMessage({
        ...speech,
        endpoint: speech.target?.endpoint ?? null,
        endpointApiKey: speech.target?.apiKey ?? "",
        script: clause,
        voiceInstructions: direction,
        spokenReply: true,
        abortSignal: signal,
        consumeAudio: createVoiceAudioConsumer(emit, markTtsAudio),
      });
      if (!result.success && !signal.aborted) {
        if (isElevenLabsVoiceFailure(result.errorKind)) voiceFailure = result.errorKind;
        log.warn("Voice reply clause could not be synthesized", {
          serverId: mainPersona.server_id,
          metadata: { speakerDiscId: turn.userId, backend: result.backendKey, error: result.errorKind },
        });
        return null;
      }
      if (signal.aborted) return null;
      if (!result.audioBuffer) return undefined;
      markTtsAudio?.();
      return createClauseSynthesizer(async () => result.audioBuffer ?? null)(clause, signal);
    },
    MAX_TTS_SCRIPT_CHARS,
    playbackSignal,
  );
  let playbackError: unknown;
  const playbackDone = playVoiceAudioFrames(session, beforeFirstAudio(playback, playbackSignal), playbackSignal).catch(
    (error: unknown) => {
      playbackError = error;
      playbackController.abort();
    },
  );

  let generation: GenerationTurnResult | undefined;
  const replyStartedAt = performance.now();
  let replyDoneAt = replyStartedAt;
  const generationFinished = Promise.withResolvers<void>();
  const finishGeneration = () => generationFinished.resolve();
  signal.addEventListener("abort", finishGeneration, { once: true });
  const canSend = () => !signal.aborted && isCurrentSpeaker();
  try {
    if (timing) timing.replyStartedAt = replyStartedAt;
    const disposition = await tomoriChat({
      client: session.client,
      message: trigger,
      isFromQueue: false,
      isManuallyTriggered: true,
      ...text.invocation,
      impersonatedUserId: turn.userId,
      selectedPersonaId: personaId,
      shouldSurfaceUserErrors: false,
      injectedContextItems: [
        {
          role: "user",
          parts: [
            {
              type: "text",
              text: spokenExpressionPrompt(expression),
            },
          ],
          metadataTag: ContextItemTag.SYSTEM_INSTRUCTION_BLOCK,
        },
      ],
      // Constrains this turn only: the same endpoint keeps images and a full reply budget for text chat.
      manualStreamingContextOverrides: {
        replyWillBeSpoken: true,
        continuingSpokenTurn: turn.admittedServerText,
        replySpeakerTurns: routes.replySpeakerTurns,
        spokenHistory: promptHistory,
        suppressTextOutput: !publishText,
        canPublishSpokenText: async () => !signal.aborted && (await canPublish()),
        abortSignal: signal,
        admitSpokenTurn: async () => {
          const publish = await Promise.all(inputs.map(({ context }) => context.canPublish()));
          for (const { context } of inputs) {
            if (signal.aborted || !(await context.canTrigger())) return false;
          }
          if (signal.aborted) return false;
          turn.admittedServerText = text.credentials.source === "server";
          for (const [index, { turn, context, utterance }] of inputs.entries()) {
            turn.admitted = true;
            const prior = session.history.findIndex((entry) => entry.id === utterance.id);
            if (prior === -1) appendVoiceSessionHistory(session, utterance);
            else session.history[prior] = utterance;

            const captions = turn.kind === "mic" ? turn.segments.map((segment) => segment.text) : [turn.transcript];
            if (publish[index]) {
              const freshCaptions = captions
                .slice(turn.captioned)
                .map((caption) => createLocalTurnAnchor(voiceChannel, context.speaker.user, caption));
              turn.captionTail = (turn.captionTail ?? Promise.resolve()).then(async () => {
                for (const anchor of freshCaptions) {
                  await postVoiceTurnCaption(voiceChannel, context.speaker, anchor, turn.signal, context.canPublish);
                }
              });
            }
            turn.captioned = captions.length;
          }
          return true;
        },
        spokenTextTap: (chunk, final) => {
          if (!canSend()) return "";
          if (timing && timing.firstReplyTextAt === undefined && chunk.trim()) {
            timing.firstReplyTextAt = performance.now();
          }
          const spoken = playback.push(chunk, final);
          if (timing && timing.firstPhraseAt === undefined && playback.speechChars > 0) {
            timing.firstPhraseAt = performance.now();
          }
          return spoken;
        },
        spokenReplyStarted: () => playback.speechChars > 0,
      },
      onGenerationResult: (result) => {
        generation = result;
        generationFinished.resolve();
      },
      onQueueDiscard: () => generationFinished.resolve(),
      textQuotaSource: "user",
      textQuotaTriggerKey,
      textQuotaUserDiscId: turn.userId,
      manualTriggerInvoker: {
        userDiscId: turn.userId,
        username: speaker.user.username,
        member: speaker,
      },
    });
    if (disposition === "queued") await generationFinished.promise;
    replyDoneAt = performance.now();
  } finally {
    playback.end();
    await playbackDone;
    if (timing) timing.firstPacketAt = playback.firstPacketAt;
    if (!playbackSignal.aborted && canSend() && playback.firstPacketAt !== undefined && playback.spokenText) {
      appendVoiceSessionHistory(session, {
        id: generation?.firstDeliveredMessageId ?? `${trigger.id}-reply`,
        authorId: session.client.user?.id ?? mainPersona.persona_nickname,
        authorName: mainPersona.persona_nickname,
        authorType: "persona",
        personaName: mainPersona.persona_nickname,
        authorPersonaId: personaId,
        authorPersonaLineageId: mainPersona.persona_lineage_id,
        content: playback.spokenText,
        createdAt: Date.now(),
        imageAttachments: [],
        videoAttachments: [],
      });
    }
    playbackController.abort();
    signal.removeEventListener("abort", finishGeneration);
  }

  if (signal.aborted) return;
  if (playbackError) {
    log.warn(`Voice playback failed | ${tag}`, playbackError);
    await warn("speech_failed", signal);
  } else if (playback.clauses === 0) {
    if (playback.speechChars > 0) await warn(voiceFailure ?? "speech_failed", signal);
    else if (
      generation &&
      (generation.status === "error" || generation.status === "timeout") &&
      !generation.streamResults.some((stream) => findProviderRequestDeniedError(stream.data))
    ) {
      await warn("text_failed", signal);
    }
    log.info(
      `Voice turn produced no playable speech | ${tag} chars=${playback.speechChars} truncated=${playback.truncated}`,
    );
  }

  const sttMs =
    turn.kind === "mic" && turn.sttDoneAt !== undefined ? turn.sttDoneAt - (turn.sttStartedAt ?? turn.sttDoneAt) : 0;
  log.info(
    `Voice turn done | ${tag} stt=${Math.round(sttMs)}ms reply=${Math.round(replyDoneAt - replyStartedAt)}ms ` +
      `first-packet=${playback.firstPacketAt === undefined ? "none" : `${Math.round(playback.firstPacketAt - replyStartedAt)}ms`} ` +
      `play=${Math.round(performance.now() - replyDoneAt)}ms clauses=${playback.clauses} chars=${playback.speechChars}` +
      `${playback.truncated ? " truncated" : ""} speech=${turn.durationMs}ms`,
  );

  if (timing && turn.admitted && !signal.aborted) {
    for (const { turn: input } of inputs) {
      diagnostics?.record(
        input === turn
          ? timing
          : {
              ...timing,
              input: input.kind,
              inputAt: input.kind === "mic" ? input.inputAt : input.queuedAt,
              queuedAt: input.queuedAt,
              sttStartedAt: input.kind === "mic" ? input.sttStartedAt : undefined,
              sttDoneAt: input.kind === "mic" ? input.sttDoneAt : undefined,
              holdClass: input.kind === "mic" ? input.holdClass : undefined,
              segmentContinuations: input.kind === "mic" ? input.segments.length - 1 : undefined,
              replyContinuations: input.kind === "mic" ? input.replyContinuations : undefined,
            },
      );
    }
  }
}
