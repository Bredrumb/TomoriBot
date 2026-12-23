import { SnowflakeUtil } from "discord.js";
import { AudioPlayerStatus } from "@discordjs/voice";
import { CooldownType, PrivacyLevel, type TomoriState } from "@/types/db/schema";
import { prepareVoiceAdmission } from "@/utils/voice/voiceAdmission";
import { voiceHistoryPrivacy } from "@/utils/voice/voicePrivacyGuard";
import { getCachedBlacklistStatus } from "@/utils/cache/userCache";
import { transcribeAudioBuffer, type AudioBufferTranscriptionResult } from "@/utils/audio/audioAttachmentTranscription";
import { TranscriptionStreams, type StreamFinal, type TranscriptionProbe } from "@/utils/audio/transcriptionStream";
import {
  checkTextQuotaForAdmission,
  enforceGlobalRateLimit,
  enforceServerTriggerCooldownForAdmission,
  rejectOnMessageTriggerCooldown,
} from "@/utils/chat/admissionGuards";
import {
  releaseTextQuotaForTrigger,
  takeTextQuotaRefusalReason,
  textQuotaTriggerStates,
} from "@/utils/chat/textQuotaState";
import { createSelfReplyChain } from "@/utils/chat/selfReplyState";
import type { GenerationTurnResult } from "@/utils/chat/types";
import { createLocalTurnAnchor } from "@/utils/discord/turnAnchor";
import { collectPersonaNameAliases } from "@/utils/discord/stream/textConfig";
import { sendPersonaPost } from "@/utils/discord/webhook/personaPost";
import { tomoriChat } from "@/events/messageCreate/tomoriChat";
import { log } from "@/utils/misc/logger";
import { TOMORIBOT_ERROR_FOOTER_KEY } from "@/utils/discord/stream/errorUi";
import { voiceContentRejection, voiceFailureFooter } from "@/utils/speech/voiceMessageFailure";
import { synthesizeVoiceMessage } from "@/utils/speech/voiceMessageSynthesis";
import {
  elevenLabsVoiceErrorKey,
  isElevenLabsVoiceFailure,
  type ElevenLabsVoiceFailure,
} from "@/utils/audio/elevenLabsVoiceClone";
import {
  createSpokenNameLabelFilter,
  resolveSpokenExpression,
  spokenCaptionText,
  spokenExpressionPrompt,
} from "@/utils/speech/spokenExpression";
import { ContextItemTag } from "@/types/misc/context";
import { systemContextItem } from "@/utils/text/context/systemContextItem";
import { resolveVoiceTurnRoutes, VOICE_TOOL_NAMES } from "./voiceTurnRouting";
import {
  createClauseSynthesizer,
  createSpokenReplyPlayback,
  heardCaptionPrefix,
  type SpokenReplyPlayback,
} from "@/utils/voice/spokenReplyPlayback";
import { buildReminderData, type VoiceReminderRequest } from "@/utils/voice/voiceReminders";
import { postVoiceTurnCaption } from "@/utils/voice/voiceTurnCaption";
import type { VoiceRelayOutcome, VoiceRelayRequest } from "@/utils/voice/voiceRelay";
import type { BufferedVoiceLine } from "@/utils/voice/voiceJoinReadiness";
import { findProviderRequestDeniedError } from "@/utils/provider/providerUsage";
import { speechProviderDisplaySource, type TranscriptionTarget } from "@/utils/provider/speechEndpointResolver";
import type { SimplifiedMessageForContext } from "@/utils/text/context/types";
import { DISCORD_FRAME_MS, type VoiceSegment } from "@/utils/voice/turnEndpointer";
import {
  classifyTurnCompletion,
  classifyTurnModel,
  classifyVoiceOverlap,
  readSegmentTranscript,
  renderTranscriptParts,
  type TranscriptPart,
  type TurnHoldClass,
  type TurnModelDecision,
  voiceTurnScript,
} from "@/utils/voice/turnCompletion";
import { BACKCHANNEL_LATEST_START_MS, BACKCHANNEL_TIMING, resolveVoiceWaitCue } from "@/utils/voice/voiceClipSet";
import { VoiceConversation, type VoiceAddress } from "@/utils/voice/voiceConversation";
import { chooseVoiceNudge } from "@/utils/voice/voiceNudges";
import { TurnModelAudio } from "@/utils/voice/turnModelAudio";
import { createTurnModelClient } from "@/utils/voice/turnModelClient";
import {
  recordVoiceTranscriptionModel,
  type RecordVoiceModel,
  type VoiceSegmentTiming,
  type VoiceTurnTiming,
} from "@/utils/voice/voiceDiagnostics";
import { sumTurnUsage } from "@/utils/text/tokenEstimate";
import { claimVoiceNotice, sendVoiceCooldownNotice, sendVoiceFailureNotice } from "@/utils/voice/voiceFailureNotice";
import type { ActiveCooldown } from "@/utils/db/repositories/CooldownRepository";
import { createVoiceAudioConsumer, createVoiceOpusDecoder, downsampleVoicePcm, opusFramesToSttWav } from "./audio";
import {
  appendVoiceSessionHistory,
  isVoiceCallParticipant,
  isVoiceRoomReady,
  playVoiceAudioFrames,
  resetVoiceSilenceClock,
  stopVoiceSession,
  type QueuedVoiceTurn,
  type VoiceSession,
  voiceCallParticipantNames,
  voiceHumanListeners,
  voiceStmWriteSignal,
} from "./voiceSession";

const MAX_WAITING_SPEAKERS = 2;
const QUEUE_EXPIRY_MS = 15_000;
const MERGE_WINDOW_MS = 1_500;
const PEER_REACTION_MS = 1_800;
const PEER_REACTION_CHANCE = 0.3;
const RELAY_WAIT_MS = 30_000;
const MAX_TTS_SCRIPT_CHARS = 2000;
const STT_CHUNK_FRAMES = 5;
const EARLY_REPLY_HOLD_MS = 450;
const EARLY_REPLY_CHANCE = 0.2;
const EARLY_REPLY_SPACING_TURNS = 2;
const OVERLAP_PAUSE_MS = 600;
const INTERJECTION_WINDOW_MS = 3_000;
const MEMBERSHIP_REPLY_DELAY_MS = 1_000;
const OPENING_GRACE_MS = 1_000;
const INTERRUPTION_BACKCHANNEL_CHANCE = 0.25;
const INTERRUPTIONS_BEFORE_REACTION = 3;
const REMINDER_WAIT_DELAY_MS = 750;
const FAILURE_NOTICE_COOLDOWN_MS = 60_000;
const INTERRUPTION_MARKER = "[System: the speaker interrupted here.]";
const PLAYBACK_STOPPED_MARKER = "[System: playback stopped here.]";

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
  waitClipPlayed?: boolean;
  channelPost?: import("@/types/tool/interfaces").SpokenTurn["channelPost"];
}

interface MicrophoneTurn extends TurnState {
  kind: "mic";
  segments: { text: string; parts: TranscriptPart[]; typed?: true }[];
  detectedLanguage?: string;
  durationMs: number;
  inputAt: number;
  lastSpeechPacketAt?: number;
  sttStartedAt?: number;
  sttDoneAt?: number;
  queuedAt: number;
  pending: number;
  deadline?: number;
  timer?: ReturnType<typeof setTimeout>;
  holdClass?: TurnHoldClass;
  holdSegment?: number;
  consideredEarlyReply?: boolean;
  address?: VoiceAddress;
  replyingTo?: string;
  modelDecision?: TurnModelDecision;
  modelAudio?: TurnModelAudio;
  quotaReleased?: Promise<void>;
  replyContinuations: number;
  interruptedReply?: string;
  consecutiveInterruptions: number;
  interruptionBackchannelPending?: boolean;
}

type TypedTurn = TurnState & QueuedVoiceTurn & { kind: "typed" };
type NudgeTurn = TurnState & { kind: "nudge"; reason: "silence" | "membership"; durationMs: 0 };
type QueuedReminder = {
  request: VoiceReminderRequest;
  replyHeard: PromiseWithResolvers<string | null>;
};
type ReminderTurn = TurnState & QueuedReminder & { kind: "reminder"; durationMs: 0 };
type RelayTurn = TurnState & {
  kind: "relay";
  request: VoiceRelayRequest;
  outcome: PromiseWithResolvers<VoiceRelayOutcome>;
  durationMs: 0;
};
type ReplyTurn = MicrophoneTurn | TypedTurn | NudgeTurn | ReminderTurn | RelayTurn;

function hasSpeakerInput(turn: ReplyTurn): turn is MicrophoneTurn | TypedTurn {
  return turn.kind === "mic" || turn.kind === "typed";
}
type VoiceInput = NonNullable<Awaited<ReturnType<typeof prepareVoiceInput>>>;
type OpenStream = ReturnType<TranscriptionStreams["begin"]>;
type StreamAttempt = StreamFinal | null | undefined;
type SegmentAccess = ReturnType<typeof createSegmentAccess>;
type SegmentTranscription = AudioBufferTranscriptionResult & { target: TranscriptionTarget };
type FailureRoute = {
  source: "personal" | "server";
  route: string;
  descriptionKey?: string;
  footer?: ReturnType<typeof voiceFailureFooter>;
};

interface SegmentCapture {
  turn: MicrophoneTurn;
  input: number;
  longEnough: PromiseWithResolvers<boolean>;
  waiting: boolean;
  prepared: Promise<VoiceInput | undefined>;
  access: SegmentAccess;
  opening: OpenStream;
  earlyBatch?: {
    controller: AbortController;
    result: Promise<{ result: SegmentTranscription; startedAt: number; readyAt: number } | undefined>;
    attempts: VoiceSegmentTiming["stt"];
  };
  stream: ReturnType<typeof streamSegmentAudio>;
  overlap?: VoiceOverlap;
}

interface RunningVoiceReply {
  turns: ReplyTurn[];
  interjection: boolean;
  controller: AbortController;
  commit: PromiseWithResolvers<number | undefined>;
  committedAt?: number;
  speaker?: ReplyTurn;
  playback?: SpokenReplyPlayback;
  playbackEnded: boolean;
  overlaps: Set<VoiceOverlap>;
  pausedAt?: number;
  interrupted?: string;
  privateChannelReply?: boolean;
}

interface VoiceOverlap {
  reply: RunningVoiceReply;
  userId: string;
  completedClause?: string;
  graceTurn?: MicrophoneTurn | TypedTurn;
  lastFrame: number;
  consecutiveFrames: number;
  pausing: boolean;
}

const voiceTranscriptionStreams = new WeakMap<VoiceSession, TranscriptionStreams>();

export function applyVoiceTranscriptionProbe(session: VoiceSession, probe: TranscriptionProbe): void {
  voiceTranscriptionStreams.get(session)?.applyProbe(probe);
}

function appendSpokenPersonaHistory(session: VoiceSession, persona: TomoriState, id: string, content: string) {
  const entry: SimplifiedMessageForContext = {
    id,
    authorId: session.client.user?.id ?? persona.persona_nickname,
    authorName: persona.persona_nickname,
    authorType: "persona",
    personaName: persona.persona_nickname,
    authorPersonaId: persona.persona_id,
    authorPersonaLineageId: persona.persona_lineage_id,
    content,
    createdAt: Date.now(),
    imageAttachments: [],
    videoAttachments: [],
  };
  appendVoiceSessionHistory(session, entry);
  const spoken = spokenCaptionText(content).replace(/\s+/gu, " ").trim();
  log.info(`Voice reply | guild=${session.guildId} persona=${entry.authorName} | ${spoken}`);
  return entry;
}

export function attachVoiceTurnRunner(
  session: VoiceSession,
): (greeting: BufferedVoiceLine | undefined, persona: TomoriState) => void {
  const openTurns = new Map<string, MicrophoneTurn>();
  const speakerControllers = new Map<string, AbortController>();
  const segmentTasks = new Map<string, Promise<void>>();
  const captures = new Map<string, SegmentCapture>();
  const heardHistory = new WeakMap<SimplifiedMessageForContext, SimplifiedMessageForContext>();
  const admissions = new Map<string, Promise<VoiceInput | undefined>>();
  const streams = new TranscriptionStreams();
  const scoreTurn = createTurnModelClient(session.guildId);
  voiceTranscriptionStreams.set(session, streams);
  let segmentProgress = Promise.withResolvers<void>();
  const carriedSounds = new Map<string, TranscriptPart[]>();
  const lastSegmentEnds = new Map<string, number>();
  const ready: MicrophoneTurn[] = [];
  const reminders: QueuedReminder[] = [];
  const newcomers = new Map<string, AbortSignal>();
  const departures = new Map<string, symbol>();
  let pendingRelay: { start(): void; cancel(): void } | undefined;
  let membershipTimer: ReturnType<typeof setTimeout> | undefined;
  let continuation: ReplyTurn[] = [];
  let running: RunningVoiceReply | undefined;
  let conversation = new VoiceConversation(session);
  let sequence = 0;
  let latestTypedInput = 0;
  let latestSpeechInput = 0;
  let latestTranscript: MicrophoneTurn | undefined;
  let ordinaryTurnsRemaining = 0;
  let lastBackchannelAt = Number.NEGATIVE_INFINITY;
  let backchannel: { userId?: string; controller: AbortController } | undefined;
  let backchannelTimer: ReturnType<typeof setTimeout> | undefined;

  function cancelBackchannel(): void {
    clearTimeout(backchannelTimer);
    backchannelTimer = undefined;
    backchannel?.controller.abort();
    backchannel = undefined;
  }

  function speakerSignal(userId: string): AbortSignal {
    let controller = speakerControllers.get(userId);
    if (!controller) {
      controller = new AbortController();
      speakerControllers.set(userId, controller);
    }
    return controller.signal;
  }

  function turnState(userId: string, signal = speakerSignal(userId)): TurnState {
    return {
      userId,
      quotaKey: SnowflakeUtil.generate().toString(),
      signal,
      admitted: false,
      captioned: 0,
    };
  }

  function release(turn: ReplyTurn): void {
    if (turn.kind !== "reminder") void releaseTextQuotaForTrigger(turn.quotaKey);
  }

  function notifySegmentProgress(): void {
    segmentProgress.resolve();
    segmentProgress = Promise.withResolvers<void>();
  }

  async function waitForSegments(signal: AbortSignal, pending: () => boolean): Promise<void> {
    const abort = Promise.withResolvers<void>();
    const onAbort = () => abort.resolve();
    signal.addEventListener("abort", onAbort, { once: true });
    try {
      while (!signal.aborted && pending()) await Promise.race([segmentProgress.promise, abort.promise]);
    } finally {
      signal.removeEventListener("abort", onAbort);
    }
  }

  function hasSegmentsToSettle(): boolean {
    return segmentTasks.size > 0 || Array.from(captures.values()).some((capture) => capture.waiting);
  }

  function isRetained(turn: ReplyTurn): boolean {
    return (
      openTurns.get(turn.userId) === turn ||
      captures.get(turn.userId)?.turn === turn ||
      (turn.kind === "mic" && ready.includes(turn)) ||
      continuation.includes(turn) ||
      !!running?.turns.includes(turn)
    );
  }

  function commitReply(active: RunningVoiceReply): void {
    if (active.committedAt !== undefined || active.turns.some((turn) => openTurns.get(turn.userId) === turn)) return;
    cancelBackchannel();
    active.committedAt = performance.now();
    active.commit.resolve(active.committedAt);
  }

  function protectsInterjection(reply: RunningVoiceReply): boolean {
    if (
      !reply.interjection ||
      reply.committedAt === undefined ||
      reply.playbackEnded ||
      reply.controller.signal.aborted
    )
      return false;
    return performance.now() - (reply.playback?.firstReplyPacketAt ?? reply.committedAt) < INTERJECTION_WINDOW_MS;
  }

  function discardHeldReply(active: RunningVoiceReply): void {
    active.controller.abort();
    for (const turn of active.turns) {
      if (turn.kind !== "mic" || textQuotaTriggerStates.get(turn.quotaKey)?.consumed) continue;
      turn.quotaReleased = releaseTextQuotaForTrigger(turn.quotaKey);
      turn.quotaKey = SnowflakeUtil.generate().toString();
    }
  }

  function canMerge(first: MicrophoneTurn, next: MicrophoneTurn): boolean {
    return (
      first.address === "direct" &&
      next.address === "direct" &&
      Math.abs(next.inputAt - first.inputAt) <= MERGE_WINDOW_MS
    );
  }

  function dropWaiting(test: (turn: MicrophoneTurn) => boolean): void {
    for (let index = ready.length - 1; index >= 0; index--) {
      if (test(ready[index])) {
        if (ready[index].address !== "solo") session.room.diagnostics?.recordGroupTurn("dropped");
        release(ready.splice(index, 1)[0]);
      }
    }
  }

  function enqueue(turn: MicrophoneTurn): void {
    if (conversation.group) {
      dropWaiting((waiting) => turn.queuedAt - waiting.queuedAt > QUEUE_EXPIRY_MS);
      const prior = ready.findIndex((waiting) => waiting.userId === turn.userId);
      if (prior >= 0) {
        session.room.diagnostics?.recordGroupTurn("dropped");
        release(ready[prior]);
        ready[prior] = turn;
        return;
      }
      if (ready.length >= MAX_WAITING_SPEAKERS) {
        session.room.diagnostics?.recordGroupTurn("dropped");
        release(turn);
        return;
      }
    }
    ready.push(turn);
  }

  function drain(): void {
    if (running || !isVoiceRoomReady(session)) return;
    let turns: ReplyTurn[];
    dropWaiting((waiting) => waiting.address !== "solo" && performance.now() - waiting.queuedAt > QUEUE_EXPIRY_MS);
    const canSpeculate = (turn: MicrophoneTurn) =>
      turn.address !== "listen" &&
      turn.address !== "quiet" &&
      turn.address !== "undirected" &&
      turn.deadline !== undefined &&
      !turn.pending &&
      !session.endpointer.hasActiveSegment(turn.userId);
    const newestOpen =
      latestTranscript && openTurns.get(latestTranscript.userId) === latestTranscript ? latestTranscript : undefined;
    const candidates = newestOpen ? [newestOpen] : Array.from(openTurns.values());
    const microphone = ready[0] ?? candidates.find(canSpeculate);
    if (continuation.length) {
      if (
        continuation.some((turn) => turn.kind === "mic" && openTurns.get(turn.userId) === turn && !canSpeculate(turn))
      )
        return;
      turns = continuation;
      continuation = [];
    } else if (microphone) {
      turns = [microphone];
      if (ready[0] === microphone) {
        ready.shift();
        const next = ready[0];
        if (next && canMerge(microphone, next)) {
          ready.shift();
          turns.push(next);
        }
      }
    } else {
      if (openTurns.size || hasSegmentsToSettle()) return;
      const typed = session.pendingTurn;
      if (typed) {
        session.pendingTurn = null;
        const state = turnState(typed.userId);
        if (typed.textSource) state.quotaKey = typed.textSource.message.id;
        turns = [{ ...typed, ...state, kind: "typed" }];
      } else {
        const reminder = reminders.shift();
        if (!reminder) {
          if (canStartUnpromptedTurn()) {
            if (pendingRelay) pendingRelay.start();
            else scheduleMembershipReply();
          }
          return;
        }
        turns = reminder.request.speakerIds.map((userId): ReminderTurn => {
          const state = turnState(userId);
          return {
            ...state,
            ...reminder,
            kind: "reminder",
            durationMs: 0,
            quotaKey: reminder.request.quotaKey,
            signal: reminder.request.signal,
          };
        });
      }
    }
    startReply(turns);
  }

  function startReply(turns: ReplyTurn[], controller = new AbortController()): void {
    const room = session.room;
    const first = turns[0];
    const unprompted = !hasSpeakerInput(first);
    const reminder = first.kind === "reminder" ? first : undefined;
    const textSource = first.kind === "typed" ? first.textSource : undefined;
    const requestSignal = first.kind === "relay" || first.kind === "reminder" ? first.request.signal : undefined;
    const onRequestAbort = () => controller.abort();
    requestSignal?.addEventListener("abort", onRequestAbort, { once: true });
    const active: RunningVoiceReply = {
      turns,
      interjection:
        turns.length === 1 &&
        first.kind === "mic" &&
        conversation.group &&
        (first.address === "peer" || (first.address === "undirected" && !conversation.peerLeads)) &&
        session.history.at(-1)?.authorType === "user" &&
        session.history.at(-2)?.authorType === "user",
      controller,
      commit: Promise.withResolvers<number | undefined>(),
      playbackEnded: false,
      overlaps: new Set(),
    };
    const includeMembership =
      first.kind !== "relay" && !reminder && !(first.kind === "nudge" && first.reason === "silence");
    const arrivals = includeMembership ? Array.from(newcomers) : [];
    const leaves = includeMembership ? Array.from(departures) : [];
    const signal = active.controller.signal;
    signal.addEventListener("abort", () => active.commit.resolve(undefined), { once: true });
    commitReply(active);
    running = active;
    session.activeTurn = {
      userId: unprompted ? undefined : turns[turns.length - 1].userId,
      controller,
      reminder: reminder !== undefined,
    };

    void (async () => {
      try {
        await processVoiceReply(session, active, {
          heardHistory,
          conversation,
          arrivals,
          departureIds: leaves.map(([id]) => id),
          canStart: () => protectsInterjection(active) || !hasSegmentsToSettle(),
          waitForOverlap: () => waitForSegments(signal, () => active.overlaps.size > 0),
        });
        if (!unprompted && !textSource && active.playback?.firstPacketAt === undefined) {
          await waitForSegments(signal, hasSegmentsToSettle);
        }
      } catch (error) {
        if (!signal.aborted) {
          if (reminder) reminder.replyHeard.reject(error);
          else log.warn("Voice reply failed", error, { metadata: { guildId: session.guildId } });
        }
      } finally {
        requestSignal?.removeEventListener("abort", onRequestAbort);
        if (first.kind === "relay") {
          first.outcome.resolve(active.playback?.firstReplyPacketAt === undefined ? "unavailable" : "interrupted");
        }
        reminder?.replyHeard.resolve(null);
        textSource?.outcome.resolve(
          active.playback?.firstReplyPacketAt !== undefined
            ? "handled"
            : takeTextQuotaRefusalReason(first.quotaKey)
              ? "quota"
              : room !== session.room
                ? "room_changed"
                : signal.aborted
                  ? "interrupted"
                  : first.admitted
                    ? "no_speech"
                    : "refused",
        );
        if (active.committedAt === undefined && !signal.aborted) await active.commit.promise;
        if (running === active) {
          running = undefined;
          session.activeTurn = undefined;
          if (unprompted && !room.silenceTimer) resetVoiceSilenceClock(session);
        }
        if (!signal.aborted || active.playback?.firstReplyPacketAt !== undefined) {
          for (const [id, visit] of arrivals) if (newcomers.get(id) === visit) newcomers.delete(id);
          if (unprompted || turns.some((turn) => turn.admitted)) {
            for (const [id, event] of leaves) if (departures.get(id) === event) departures.delete(id);
          }
        }
        for (const turn of turns) if (!isRetained(turn)) release(turn);
        drain();
      }
    })();
  }

  session.onRelay = async (request) => {
    if (pendingRelay || !request.canPlay() || !isVoiceRoomReady(session)) return "unavailable";
    const outcome = Promise.withResolvers<VoiceRelayOutcome>();
    const relay = {
      start() {
        pendingRelay = undefined;
        startReply([{ ...turnState(request.userId, request.signal), kind: "relay", request, outcome, durationMs: 0 }]);
      },
      cancel() {
        if (pendingRelay !== relay) return;
        pendingRelay = undefined;
        outcome.resolve("unavailable");
      },
    };
    const timeout = setTimeout(relay.cancel, RELAY_WAIT_MS);
    request.signal.addEventListener("abort", relay.cancel, { once: true });
    pendingRelay = relay;
    try {
      drain();
      return await outcome.promise;
    } finally {
      clearTimeout(timeout);
      request.signal.removeEventListener("abort", relay.cancel);
    }
  };

  session.onReminder = async (request) => {
    if (request.signal.aborted || !isVoiceRoomReady(session)) return;
    const replyHeard = Promise.withResolvers<string | null>();
    const queued = { request, replyHeard };
    const onAbort = () => {
      const index = reminders.indexOf(queued);
      if (index !== -1) reminders.splice(index, 1);
      replyHeard.resolve(null);
    };
    request.signal.addEventListener("abort", onAbort, { once: true });
    reminders.push(queued);
    drain();
    try {
      return await replyHeard.promise;
    } finally {
      request.signal.removeEventListener("abort", onAbort);
    }
  };

  function canStartUnpromptedTurn(): boolean {
    return (
      isVoiceRoomReady(session) &&
      !running &&
      !session.pendingTurn &&
      !ready.length &&
      !openTurns.size &&
      !hasSegmentsToSettle() &&
      !continuation.length &&
      !reminders.length &&
      !backchannel &&
      session.player.state.status === AudioPlayerStatus.Idle
    );
  }

  function startNudge(ids: string[], reason: NudgeTurn["reason"]): void {
    const controller = new AbortController();
    const turns = ids.map((userId): NudgeTurn => {
      const state = turnState(userId);
      return {
        ...state,
        kind: "nudge",
        reason,
        durationMs: 0,
        signal: AbortSignal.any([state.signal, controller.signal]),
      };
    });
    startReply(turns, controller);
  }

  function scheduleMembershipReply(): void {
    if (membershipTimer || !(departures.size || newcomers.size) || !canStartUnpromptedTurn()) return;
    membershipTimer = setTimeout(() => {
      membershipTimer = undefined;
      if (!canStartUnpromptedTurn() || !(departures.size || newcomers.size)) return;
      const candidates = new Set(newcomers.keys());
      if (departures.size) {
        for (const id of voiceHumanListeners(session)) candidates.add(id);
      }
      if (candidates.size) startNudge([...candidates], "membership");
    }, MEMBERSHIP_REPLY_DELAY_MS);
  }

  session.onMemberJoin = (userId) => {
    departures.delete(userId);
    if (!isVoiceCallParticipant(session, userId)) return;
    newcomers.set(userId, speakerSignal(userId));
    scheduleMembershipReply();
  };

  session.onMemberLeave = (userId) => {
    departures.set(userId, Symbol());
    scheduleMembershipReply();
  };

  session.onSilence = () => {
    const room = session.room;
    if (!room.nudgesEnabled || !isVoiceRoomReady(session)) return;
    if (canStartUnpromptedTurn() && !pendingRelay && !membershipTimer) {
      const candidates = voiceHumanListeners(session);
      const lastSpeakerIndex = room.lastHumanSpeech ? candidates.indexOf(room.lastHumanSpeech.userId) : -1;
      if (lastSpeakerIndex > 0) {
        candidates.unshift(...candidates.splice(lastSpeakerIndex, 1));
      }
      if (candidates.length) {
        session.nudgePacing.attempted();
        startNudge(candidates, "silence");
        return;
      }
    }
    resetVoiceSilenceClock(session);
  };

  function recordHumanActivity(segment?: VoiceSegment): void {
    const room = session.room;
    if (
      segment &&
      segment.userId !== room.peerBotId &&
      (!room.lastHumanSpeech || segment.lastSpeechPacketAt >= room.lastHumanSpeech.at)
    ) {
      room.lastHumanSpeech = { userId: segment.userId, at: segment.lastSpeechPacketAt };
    }
    if (running?.turns[0].kind === "nudge" && running.playback?.firstPacketAt === undefined) {
      running.controller.abort();
    }
  }

  function yieldPeer(): void {
    const peer = session.room.peerBotId;
    if (!peer) return;
    dropWaiting((turn) => turn.userId === peer);
    const pending = openTurns.get(peer);
    if (pending) pending.address = "listen";
    if (running?.turns.some((turn) => turn.userId === peer) && !protectsInterjection(running))
      running.controller.abort();
  }

  function yieldToConversation(turn: MicrophoneTurn): void {
    const quiet = turn.address === "quiet";
    dropWaiting(() => true);
    if (quiet) {
      newcomers.clear();
      departures.clear();
    }
    if (
      quiet ||
      (running &&
        !protectsInterjection(running) &&
        running.turns.every((other) => other.kind === "mic" && other.inputAt <= turn.inputAt))
    ) {
      running?.controller.abort();
    }
    for (const other of openTurns.values()) {
      if (quiet || other.inputAt <= turn.inputAt) other.address = "listen";
    }
    continuation = continuation.filter((other) => {
      if (!quiet && (other.kind !== "mic" || other.inputAt > turn.inputAt)) return true;
      if (openTurns.get(other.userId) !== other) release(other);
      return false;
    });
  }

  function listen(turn: MicrophoneTurn): void {
    if (!turn.context?.isCurrentSpeaker() || turn.historyId || turn.signal.aborted) return;
    appendVoiceSessionHistory(session, {
      id: SnowflakeUtil.generate().toString(),
      authorId: turn.userId,
      authorName: turn.context.speaker.displayName,
      authorType: "user",
      content: turn.segments.map(({ text }) => text).join(" "),
      createdAt: Date.now(),
      imageAttachments: [],
      videoAttachments: [],
    });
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
      drain();
      return;
    }
    turn.deadline = undefined;
    turn.queuedAt = performance.now();
    if (latestTranscript === turn) latestTranscript = undefined;
    openTurns.delete(turn.userId);
    const transcript = turn.segments.map(({ text }) => text).join(" ");
    if (!turn.address) {
      release(turn);
      drain();
      return;
    }
    if (turn.address === "solo" && conversation.group && turn.context) {
      turn.address = conversation.decide(
        turn.userId,
        transcript,
        turn.context.mainPersona,
        turn.inputAt,
        turn.replyingTo,
      );
    }
    if (turn.address !== "solo") session.room.diagnostics?.recordGroupTurn(turn.address);
    if (
      conversation.heard(
        turn.userId,
        turn.address,
        transcript,
        turn.inputAt,
        turn.context?.mainPersona.persona_nickname,
      )
    )
      yieldToConversation(turn);
    if (turn.address === "listen" || turn.address === "quiet") {
      if (running?.turns.includes(turn) && !running.controller.signal.aborted) discardHeldReply(running);
      continuation = continuation.filter((other) => other !== turn);
      listen(turn);
      release(turn);
      drain();
      return;
    }
    if (running?.turns.includes(turn) && !running.controller.signal.aborted) commitReply(running);
    else if (!continuation.includes(turn)) {
      enqueue(turn);
      if (
        running &&
        running.committedAt === undefined &&
        running.turns.length === 1 &&
        !running.controller.signal.aborted
      ) {
        discardHeldReply(running);
      }
    }
    drain();
  }

  session.onTurn = async (turn) => {
    if (!isVoiceRoomReady(session)) {
      turn.textSource?.outcome.resolve("refused");
      return;
    }
    const queuedAt = performance.now();
    const input = ++sequence;
    const signal = speakerSignal(turn.userId);
    const admission = await prepareVoiceAdmission(session, { ...turn, kind: "typed", signal }, input);
    if (!admission?.isCurrentSpeaker()) {
      turn.textSource?.outcome.resolve("refused");
      return;
    }
    if (input < latestTypedInput) {
      turn.textSource?.outcome.resolve("replaced");
      return;
    }
    latestTypedInput = input;
    recordHumanActivity();
    conversation.heard(turn.userId, "direct", turn.transcript, queuedAt, admission.mainPersona.persona_nickname);
    yieldPeer();
    session.pendingTurn?.textSource?.outcome.resolve("replaced");
    session.pendingTurn = { ...turn, queuedAt };
    drain();
  };

  function turnForSegment(userId: string, inputAt: number): MicrophoneTurn {
    const unheard =
      running &&
      running.playback?.firstPacketAt === undefined &&
      !running.controller.signal.aborted &&
      !protectsInterjection(running)
        ? running.turns
        : [];
    const sameSpeaker = (turn: ReplyTurn): turn is MicrophoneTurn => turn.kind === "mic" && turn.userId === userId;
    return (
      openTurns.get(userId) ??
      continuation.find(sameSpeaker) ??
      unheard.find(sameSpeaker) ?? {
        ...turnState(userId),
        kind: "mic" as const,
        segments: [],
        durationMs: 0,
        inputAt,
        queuedAt: 0,
        pending: 0,
        modelAudio: scoreTurn && new TurnModelAudio(),
        replyContinuations: 0,
        consecutiveInterruptions: 0,
      }
    );
  }

  function beginOverlap(userId: string, inputAt: number): VoiceOverlap | undefined {
    const reply = running;
    const firstPacketAt = reply?.playback?.firstPacketAt;
    if (!reply || firstPacketAt === undefined || reply.playbackEnded || reply.controller.signal.aborted) return;
    const speaker = reply.speaker;
    const graceTurn =
      (speaker?.kind === "mic" || (speaker?.kind === "typed" && !speaker.textSource)) &&
      speaker.userId === userId &&
      !protectsInterjection(reply) &&
      inputAt - firstPacketAt < OPENING_GRACE_MS
        ? speaker
        : undefined;
    const overlap: VoiceOverlap = {
      reply,
      userId,
      completedClause: reply.playback?.completedCurrentClause,
      graceTurn,
      lastFrame: 0,
      consecutiveFrames: 0,
      pausing: false,
    };
    reply.overlaps.add(overlap);
    return overlap;
  }

  function settleOverlap(overlap: VoiceOverlap | undefined): void {
    if (!overlap?.reply.overlaps.delete(overlap)) return;
    const reply = overlap.reply;
    if (
      reply.pausedAt !== undefined &&
      !reply.controller.signal.aborted &&
      !Array.from(reply.overlaps).some((pending) => pending.pausing)
    ) {
      reply.playback?.resume(performance.now() - reply.pausedAt);
      reply.pausedAt = undefined;
      session.player.unpause();
    }
    notifySegmentProgress();
  }

  const openStream = (
    turn: MicrophoneTurn,
    prepared: VoiceInput,
    target: TranscriptionTarget,
    access: SegmentAccess,
  ) => {
    const diagnostics = session.room.diagnostics;
    return streams.begin(
      turn.userId,
      target,
      { serverId: prepared.mainPersona.server_id, userId: prepared.userId ?? undefined },
      turn.signal,
      access.canSend,
      diagnostics && {
        onAttempt: () => recordVoiceTranscriptionModel(diagnostics.recordModel, target),
        onOpen: () => diagnostics.trackSttSocket(),
      },
    );
  };

  function supersedeHeldReply(turn: MicrophoneTurn): void {
    if (
      !running ||
      running.controller.signal.aborted ||
      running.committedAt !== undefined ||
      !running.turns.includes(turn)
    )
      return;
    if (running.turns.length > 1) continuation = [...running.turns];
    discardHeldReply(running);
  }

  async function reactToPeer(capture: SegmentCapture): Promise<void> {
    const { turn, access, input } = capture;
    const room = session.room;
    const language = voiceTurnScript(session.history.at(-1)?.content ?? "");
    const canReact = () =>
      captures.get(turn.userId) === capture &&
      latestSpeechInput === input &&
      room === session.room &&
      !access.signal.aborted &&
      !running &&
      !backchannel &&
      captures.size === 1 &&
      !openTurns.size &&
      !session.pendingTurn &&
      !ready.length &&
      conversation.canReactToPeer &&
      conversation.group &&
      session.player.state.status === AudioPlayerStatus.Idle &&
      performance.now() - lastBackchannelAt >= BACKCHANNEL_TIMING[language].spacingMs;
    if (!canReact() || Math.random() >= PEER_REACTION_CHANCE || !(await access.canSend()) || !canReact()) return;
    const frames = session.clips.next("backchannel", language);
    if (!frames) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, access.signal]);
    backchannel = { userId: turn.userId, controller };
    try {
      await playVoiceAudioFrames(session, frames, signal, {
        clip: {
          canStart: () => {
            if (!signal.aborted && captures.get(turn.userId) === capture && !running) return true;
            controller.abort();
            return false;
          },
          onStart: () => {
            lastBackchannelAt = performance.now();
            room.diagnostics?.recordBackchannel("played");
          },
        },
      });
    } finally {
      if (backchannel?.controller === controller) backchannel = undefined;
      drain();
    }
  }

  session.onSpeechPacket = (userId, frames, longEnough) => {
    let capture = captures.get(userId);
    if (!capture) {
      const input = ++sequence;
      latestSpeechInput = input;
      cancelBackchannel();
      const inputAt = performance.now();
      const overlap = beginOverlap(userId, inputAt);
      const turn = turnForSegment(userId, inputAt);
      supersedeHeldReply(turn);
      const threshold = Promise.withResolvers<boolean>();
      const prior = admissions.get(userId) ?? Promise.resolve();
      const prepared = prior
        .then(async () => {
          if (turn.signal.aborted) return;
          return prepareVoiceInput(session, turn, input, threshold.promise, overlap?.graceTurn);
        })
        .catch((error: unknown) => {
          if (!turn.signal.aborted)
            log.warn("Voice segment admission failed", error, { metadata: { guildId: session.guildId } });
          return undefined;
        });
      admissions.set(userId, prepared);
      const access = createSegmentAccess(turn.signal, prepared);
      const opening = prepared.then((context) => {
        const target = context?.routes.transcription?.targets[0];
        if (context && target && !access.signal.aborted) return openStream(turn, context, target, access);
      });
      const stream = streamSegmentAudio(frames, opening, access);
      const waitingCapture = {
        turn,
        input,
        prepared,
        access,
        stream,
        opening,
        longEnough: threshold,
        waiting: true,
        overlap,
      };
      void prepared.then((context) => {
        if (!context) {
          waitingCapture.waiting = false;
          settleOverlap(overlap);
          notifySegmentProgress();
          drain();
        }
        if (admissions.get(userId) === prepared) admissions.delete(userId);
        if (turn.signal.aborted) release(turn);
      });
      capture = waitingCapture;
      captures.set(userId, capture);
    }
    capture.earlyBatch?.controller.abort();
    if (longEnough) {
      capture.stream.update(frames.length);
      capture.longEnough.resolve(true);
    }
    if (userId === session.room.peerBotId && frames.length * DISCORD_FRAME_MS === PEER_REACTION_MS) {
      void reactToPeer(capture).catch((error: unknown) =>
        log.warn("Voice peer reaction failed", error, { metadata: { guildId: session.guildId } }),
      );
    }
    const { overlap, access } = capture;
    if (!overlap) return;
    overlap.consecutiveFrames = overlap.lastFrame === frames.length - 1 ? overlap.consecutiveFrames + 1 : 1;
    overlap.lastFrame = frames.length;
    if (overlap.consecutiveFrames * DISCORD_FRAME_MS !== OVERLAP_PAUSE_MS) return;
    void access
      .canSend()
      .then((allowed) => {
        if (!allowed) return;
        const reply = overlap.reply;
        if (reply.controller.signal.aborted || !reply.overlaps.has(overlap) || protectsInterjection(reply)) return;
        if (userId === session.room.peerBotId) {
          if (conversation.peerLeads) reply.controller.abort();
          return;
        }
        if (reply.pausedAt === undefined && session.player.pause(true)) reply.pausedAt = performance.now();
        overlap.pausing = reply.pausedAt !== undefined;
      })
      .catch(() => {});
  };

  session.onTrailingSilence = (userId, frames, speechEnd) => {
    const capture = captures.get(userId);
    if (!capture || capture.earlyBatch) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, capture.access.signal]);
    const diagnostics = session.room.diagnostics;
    const attempts: VoiceSegmentTiming["stt"] = [];
    const result = Promise.all([capture.prepared, capture.opening])
      .then(async ([prepared, stream]) => {
        const target = prepared?.routes.transcription?.targets[0];
        if (!prepared || !target || stream !== undefined || signal.aborted || !(await capture.access.canSend())) return;
        if (signal.aborted || captures.get(userId) !== capture) return;
        const startedAt = performance.now();
        const result = await transcribeVoiceBatch(
          prepared,
          target,
          opusFramesToSttWav(frames.slice(0, speechEnd)),
          { canSend: capture.access.canSend, signal },
          diagnostics && attempts,
          diagnostics?.recordModel,
          () => diagnostics?.trackEarlyBatch(controller.signal),
        );
        return { result, startedAt, readyAt: performance.now() };
      })
      .catch((error: unknown) => {
        if (!signal.aborted)
          log.warn("Early voice transcription failed", error, { metadata: { guildId: session.guildId } });
        return undefined;
      });
    capture.earlyBatch = { controller, result, attempts };
  };

  session.onSegment = (segment) => {
    const endedAt = performance.now();
    const { userId } = segment;
    const capture = captures.get(userId);
    captures.delete(userId);
    capture?.stream.finish(segment.frames.length);
    if (!isVoiceRoomReady(session)) {
      capture?.longEnough.resolve(false);
      settleOverlap(capture?.overlap);
      if (capture && !isRetained(capture.turn)) release(capture.turn);
      notifySegmentProgress();
      return Promise.resolve();
    }
    const input = capture?.input ?? ++sequence;
    if (!capture) {
      latestSpeechInput = input;
      cancelBackchannel();
    }
    const overlap = capture ? capture.overlap : beginOverlap(userId, segment.firstPacketAt);
    const turn = capture?.turn ?? turnForSegment(userId, segment.lastPacketAt);
    supersedeHeldReply(turn);
    openTurns.set(userId, turn);
    turn.pending++;

    const room = session.room;
    const diagnostics = room.diagnostics;
    const previousEnd = lastSegmentEnds.get(userId);
    const timing: VoiceSegmentTiming | undefined = diagnostics && {
      audioMs: segment.durationMs,
      gapMs: previousEnd === undefined ? undefined : Math.max(0, segment.firstPacketAt - previousEnd),
      trailingSilenceFrames: segment.trailingSilenceFrames,
      stt: [],
    };
    if (diagnostics) lastSegmentEnds.set(userId, segment.lastPacketAt);
    const preparation = capture?.prepared ?? prepareVoiceInput(session, turn, input, undefined, overlap?.graceTurn);
    const access = capture?.access ?? createSegmentAccess(turn.signal, preparation);
    const modelAudio = !access.signal.aborted ? turn.modelAudio?.append(segment) : undefined;
    if (modelAudio) access.signal.addEventListener("abort", modelAudio.discard, { once: true });
    let modelProbability: number | undefined;
    let updateHoldFromModel: ((probability: number) => void) | undefined;
    let keepModelAudio: boolean | undefined;
    let backchannelSettled = false;
    let interruptionPause = false;
    const considerBackchannel = (
      prepared: VoiceInput,
      holdClass: TurnHoldClass,
      transcript: string,
      speechMs: number,
    ) => {
      if (input !== latestSpeechInput || backchannelSettled || turn.address === "listen" || turn.address === "quiet")
        return;
      if (turn.address === "undirected" || (conversation.group && !turn.address)) return;
      cancelBackchannel();
      if ((holdClass !== "incomplete" && holdClass !== "wait") || !transcript) return;
      if (turn.interruptionBackchannelPending) {
        if (holdClass !== "incomplete" || !keepModelAudio) return;
        turn.interruptionBackchannelPending = false;
        if (Math.random() >= INTERRUPTION_BACKCHANNEL_CHANCE) {
          backchannelSettled = true;
          return;
        }
        interruptionPause = true;
      }
      const language = voiceTurnScript(transcript);
      const timing = BACKCHANNEL_TIMING[language];
      if (!interruptionPause && (overlap || speechMs < timing.speechMs)) return;
      const frames = session.clips.next("backchannel", language);
      if (!frames) return;

      const pauseStartedAt = interruptionPause ? segment.lastSpeechPacketAt : segment.lastPacketAt;
      const controller = new AbortController();
      const signal = controller.signal;
      backchannel = { userId, controller };
      const canPlay = () =>
        !signal.aborted &&
        !turn.signal.aborted &&
        room === session.room &&
        input === latestSpeechInput &&
        openTurns.get(userId) === turn &&
        !captures.size &&
        (running?.committedAt === undefined || running.controller.signal.aborted || running.playbackEnded) &&
        isVoiceRoomReady(session);
      const canStart = () => {
        if (!canPlay()) {
          if (backchannel?.controller === controller) cancelBackchannel();
          return false;
        }
        if (performance.now() - pauseStartedAt <= BACKCHANNEL_LATEST_START_MS) return true;
        backchannelSettled = true;
        diagnostics?.recordBackchannel("late");
        cancelBackchannel();
        return false;
      };
      const play = async () => {
        if (performance.now() - lastBackchannelAt < timing.spacingMs || !canStart()) return;
        if (!(await prepared.canTrigger()) || !canStart() || session.player.state.status !== AudioPlayerStatus.Idle)
          return;
        let played = false;
        await playVoiceAudioFrames(session, frames, signal, {
          clip: {
            canStart,
            onStart: () => {
              played = true;
              backchannelSettled = true;
              lastBackchannelAt = performance.now();
              diagnostics?.recordBackchannel("played");
            },
          },
        }).finally(() => {
          if (played && room === session.room) resetVoiceSilenceClock(session);
        });
      };
      const delay = pauseStartedAt + timing.delayMs - performance.now();
      const start = () => {
        void play()
          .catch((error: unknown) => {
            if (!signal.aborted)
              log.warn("Voice clip playback failed", error, { metadata: { guildId: session.guildId } });
          })
          .finally(() => {
            if (backchannel?.controller === controller) backchannel = undefined;
            drain();
          });
      };
      if (delay > 0) backchannelTimer = setTimeout(start, Math.ceil(delay));
      else start();
    };
    if (scoreTurn && modelAudio) {
      void preparation
        .then(async (prepared) => {
          if (!prepared?.routes.transcription || !(await access.canSend())) return;
          if (keepModelAudio === false) return;
          const score = await scoreTurn(modelAudio.admit(), endedAt, access.signal);
          if (!score || access.signal.aborted) return;
          diagnostics?.recordModel("turn", "turn-detector", score.model);
          if (timing) timing.turnModelResponseMs = score.elapsedMs;
          modelProbability = score.probability;
          if (updateHoldFromModel) updateHoldFromModel(modelProbability);
          else if (keepModelAudio === undefined && classifyTurnModel(modelProbability) === "incomplete") {
            considerBackchannel(
              prepared,
              "incomplete",
              turn.segments.at(-1)?.text ?? "",
              turn.durationMs + segment.durationMs,
            );
          }
        })
        .catch(() => {});
    }
    const transcription = preparation
      .then(async (prepared) => {
        if (!prepared?.routes.transcription || access.signal.aborted) return;

        const startedAt = performance.now();
        const early = capture?.earlyBatch;
        const batch = early && !early.controller.signal.aborted ? await early.result : undefined;
        if (access.signal.aborted) return;
        turn.sttStartedAt = Math.min(turn.sttStartedAt ?? startedAt, batch?.startedAt ?? startedAt);
        if (batch && early) {
          timing?.stt.push(...early.attempts);
          if (!batch.result.failureReason || batch.result.failureReason === "empty_transcript")
            return { prepared, result: batch.result, arrivedAt: batch.readyAt };
        }
        const result = await transcribeVoiceSegment(
          segment,
          prepared,
          access,
          (target) => openStream(turn, prepared, target, access),
          capture?.stream.final,
          timing,
          diagnostics?.recordModel,
          batch?.result,
        );
        if (result) return { prepared, result, arrivedAt: performance.now() };
      })
      .catch((error: unknown) => {
        if (!turn.signal.aborted) log.warn("Voice segment failed", error, { metadata: { guildId: session.guildId } });
      });
    const prior = segmentTasks.get(userId) ?? Promise.resolve();
    const operation = prior
      .then(async () => {
        const transcribed = await transcription;
        if (!transcribed || access.signal.aborted) return;
        const { prepared, result, arrivedAt } = transcribed;
        if (!(await access.canSend())) return;
        if (result.failureReason && result.failureReason !== "empty_transcript") {
          const target = result.target;
          await prepared.warn(
            result.providerStatus === 402 || result.providerStatus === 429 ? "stt_quota" : "stt_failed",
            {
              source: target.kind === "hosted-model" ? target.owner.kind : "server",
              route:
                target.kind === "hosted-model"
                  ? `${target.model.provider}:${target.model.codename}`
                  : String(target.endpoint.custom_endpoint_id),
            },
          );
          return;
        }
        const transcript = readSegmentTranscript(result, segment.durationMs);
        const overlapClass = overlap && classifyVoiceOverlap(transcript.text, overlap.completedClause);
        if (transcript.parts.length) {
          recordHumanActivity(segment);
          if (!transcript.text || userId === room.peerBotId || overlapClass === "backchannel") {
            if (userId !== room.peerBotId) session.nudgePacing.heard("reaction", segment.lastSpeechPacketAt);
            resetVoiceSilenceClock(session);
          }
        }
        if (!transcript.text) {
          if (transcript.parts.length)
            carriedSounds.set(userId, [...(carriedSounds.get(userId) ?? []), ...transcript.parts]);
          return;
        }

        if (overlapClass === "backchannel") return;
        const peer = room.peerBotId;
        if (userId === peer) {
          if (overlap) return;
          if (
            session.pendingTurn ||
            ready.some((waiting) => waiting.userId !== peer) ||
            [...openTurns.keys()].some((id) => id !== peer) ||
            (room.lastHumanSpeech && room.lastHumanSpeech.at >= segment.firstPacketAt)
          )
            return;
          if (running && running.speaker?.userId !== peer && !running.controller.signal.aborted) return;
        }
        const joinedText = [...turn.segments.map(({ text }) => text), transcript.text].join(" ");
        turn.replyingTo ??= overlap?.reply.speaker?.userId;
        turn.address = conversation.decide(
          userId,
          joinedText,
          prepared.mainPersona,
          segment.firstPacketAt,
          turn.replyingTo,
        );
        if (
          overlapClass === "answer" &&
          turn.address === "listen" &&
          !peer &&
          classifyVoiceOverlap(transcript.text, undefined) === "backchannel"
        )
          turn.address = "direct";
        const listening = turn.address === "listen" || turn.address === "quiet";
        if (userId !== peer) yieldPeer();
        const interrupted = overlap?.reply;
        const grace = listening ? undefined : overlap?.graceTurn;
        const waitForSpeaker =
          turn.address === "direct" &&
          !conversation.peer &&
          overlapClass === "content" &&
          interrupted?.speaker?.userId !== userId &&
          segment.durationMs < OVERLAP_PAUSE_MS;
        if (
          interrupted &&
          (turn.address === "quiet" || overlapClass === "stop" || !protectsInterjection(interrupted)) &&
          !interrupted.controller.signal.aborted &&
          interrupted.playback &&
          !waitForSpeaker &&
          (!listening || segment.durationMs >= OVERLAP_PAUSE_MS || interrupted.overlaps.size > 1 || conversation.peer)
        ) {
          if (interrupted.playback.firstReplyPacketAt !== undefined) {
            interrupted.interrupted = interrupted.playback.heardText;
            if (
              overlapClass === "content" &&
              !interrupted.playbackEnded &&
              interrupted.playback.firstReplyPacketAt <= segment.firstPacketAt
            ) {
              const previous = interrupted.speaker;
              turn.consecutiveInterruptions =
                previous?.kind === "mic" && previous.userId === userId ? previous.consecutiveInterruptions + 1 : 1;
              turn.interruptionBackchannelPending =
                input === latestSpeechInput && turn.consecutiveInterruptions !== INTERRUPTIONS_BEFORE_REACTION;
            }
          }
          if (grace && grace.quotaKey !== turn.quotaKey && overlapClass !== "stop") {
            release(turn);
            turn.quotaKey = grace.quotaKey;
            turn.admitted = grace.admitted;
            turn.admittedServerText = grace.admittedServerText;
            turn.historyId = grace.historyId;
            turn.captioned = grace.captioned;
            turn.captionTail = grace.captionTail;
            turn.waitClipPlayed = grace.waitClipPlayed;
            const prefix =
              grace.kind === "mic"
                ? grace.segments
                : [{ text: grace.transcript, parts: [grace.transcript], typed: true as const }];
            turn.segments.unshift(...prefix);
            if (grace.kind === "mic" && grace.modelAudio) turn.modelAudio?.prepend(grace.modelAudio);
            turn.durationMs += grace.durationMs;
            turn.replyContinuations = grace.kind === "mic" ? grace.replyContinuations + 1 : 1;
          }
          interrupted.controller.abort();
        }
        if (interrupted?.interrupted !== undefined && !interrupted.privateChannelReply) {
          turn.interruptedReply = interrupted.interrupted;
        }
        const sounds = carriedSounds.get(userId);
        if (sounds) transcript.parts.unshift(...sounds);
        carriedSounds.delete(userId);
        if (!grace || grace.quotaKey === turn.quotaKey) turn.context = prepared;
        turn.detectedLanguage = result.detectedLanguage ?? undefined;
        turn.sttDoneAt = Math.max(turn.sttDoneAt ?? arrivedAt, arrivedAt);
        turn.inputAt = segment.lastPacketAt;
        turn.lastSpeechPacketAt = segment.lastSpeechPacketAt;
        turn.durationMs += segment.durationMs;
        turn.segments.push(transcript);
        latestTranscript = turn;
        keepModelAudio = true;
        const lastHeardClause = overlap
          ? overlap.completedClause
          : spokenCaptionText(session.history.findLast((entry) => entry.authorType === "persona")?.content ?? "");
        const joined = turn.segments.map(({ text }) => text).join(" ");
        if (turn.segments.length === 1 && ordinaryTurnsRemaining > 0) {
          ordinaryTurnsRemaining--;
          turn.consideredEarlyReply = true;
        }
        const setHold = (probability?: number) => {
          const completion = classifyTurnCompletion(
            joined,
            transcript.text,
            result.detectedLanguage,
            lastHeardClause,
            probability,
          );
          turn.holdClass = completion.holdClass;
          turn.modelDecision = completion.modelDecision;
          let holdMs = completion.holdMs;
          if (
            !turn.consideredEarlyReply &&
            !overlap &&
            probability === undefined &&
            completion.holdClass === "neutral"
          ) {
            turn.consideredEarlyReply = true;
            if (!listening && ordinaryTurnsRemaining === 0 && Math.random() < EARLY_REPLY_CHANCE) {
              ordinaryTurnsRemaining = EARLY_REPLY_SPACING_TURNS;
              holdMs = EARLY_REPLY_HOLD_MS;
            }
          }
          turn.deadline = segment.lastSpeechPacketAt + (turn.address === "quiet" ? 0 : holdMs);
          considerBackchannel(prepared, completion.holdClass, transcript.text, turn.durationMs);
        };
        turn.holdSegment = input;
        setHold(modelProbability);
        if (scoreTurn && modelProbability === undefined) {
          updateHoldFromModel = (probability) => {
            if (
              openTurns.get(userId) !== turn ||
              turn.holdSegment !== input ||
              turn.deadline === undefined ||
              performance.now() >= turn.deadline
            )
              return;
            setHold(probability);
            settleHold(turn);
          };
        }

        if (listening) return;
        if (
          running &&
          running.playback?.firstPacketAt === undefined &&
          !running.controller.signal.aborted &&
          !protectsInterjection(running)
        ) {
          if (
            turn.address !== "solo" &&
            !running.turns.includes(turn) &&
            running.turns.every((other) => other.kind === "mic") &&
            (running.turns.length >= MAX_WAITING_SPEAKERS || !canMerge(running.turns[0], turn))
          )
            return;
          if (running.committedAt !== undefined) {
            // A text handoff settles to text on interruption before playback, so a microphone turn cannot carry it.
            continuation = running.turns.filter(
              (input) => input.kind !== "relay" && (input.kind !== "typed" || !input.textSource),
            );
            turn.replyContinuations++;
            running.controller.abort();
          } else if (running.turns.length === 1 && !running.turns.includes(turn)) {
            discardHeldReply(running);
          }
        }
        if (continuation.length && continuation.length < MAX_WAITING_SPEAKERS && !continuation.includes(turn))
          continuation.push(turn);
      })
      .catch((error: unknown) => {
        if (!turn.signal.aborted) log.warn("Voice segment failed", error, { metadata: { guildId: session.guildId } });
      })
      .finally(() => {
        if (modelAudio) access.signal.removeEventListener("abort", modelAudio.discard);
        if (!keepModelAudio) {
          keepModelAudio = false;
          modelAudio?.discard();
        }
        settleOverlap(overlap);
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
    settleOverlap(capture?.overlap);
    notifySegmentProgress();
    if (capture && !isRetained(capture.turn)) release(capture.turn);
    const turn = openTurns.get(userId);
    if (turn) settleHold(turn);
    else drain();
  };

  session.onReceiveReset = (userId) => {
    if (userId === undefined) {
      clearTimeout(membershipTimer);
      membershipTimer = undefined;
      conversation = new VoiceConversation(session);
      newcomers.clear();
      departures.clear();
    } else {
      conversation.leave(userId);
      newcomers.delete(userId);
    }
    if (userId === undefined || backchannel?.userId === userId) cancelBackchannel();
    streams.close(userId);
    if (running) {
      for (const overlap of running.overlaps) {
        if (userId === undefined || overlap.userId === userId) settleOverlap(overlap);
      }
    }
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
      if (latestTranscript?.userId === id) latestTranscript = undefined;
      lastSegmentEnds.delete(id);
      segmentTasks.delete(id);
      const turn = openTurns.get(id);
      if (turn) {
        clearTimeout(turn.timer);
        openTurns.delete(id);
        release(turn);
      }
    }
    dropWaiting((turn) => userId === undefined || turn.userId === userId);
    const unprompted = running && !hasSpeakerInput(running.turns[0]);
    if (running?.turns.some((turn) => turn.signal.aborted) && (!unprompted || running.speaker?.signal.aborted)) {
      if (!unprompted && userId !== undefined && running.playback?.firstPacketAt === undefined && !continuation.length)
        continuation = running.turns;
      running.controller.abort();
    }
    for (const turn of continuation) if (turn.signal.aborted) release(turn);
    continuation = continuation.filter((turn) => !turn.signal.aborted);
    if (userId === undefined) {
      pendingRelay?.cancel();
      for (const { replyHeard } of reminders.splice(0)) replyHeard.resolve(null);
      running = undefined;
    } else {
      drain();
    }
    notifySegmentProgress();
  };

  async function playBufferedLine(
    { text, frames, audible }: BufferedVoiceLine,
    persona: TomoriState,
    signal: AbortSignal,
  ): Promise<void> {
    let played = audible.start;
    const storeHeardLine = () => {
      const heard = heardCaptionPrefix(text, played, audible);
      if (heard)
        appendSpokenPersonaHistory(
          session,
          persona,
          SnowflakeUtil.generate().toString(),
          played >= audible.end ? heard : `${heard}\n${PLAYBACK_STOPPED_MARKER}`,
        );
    };
    signal.addEventListener("abort", storeHeardLine, { once: true });
    try {
      await playVoiceAudioFrames(session, frames, signal, {
        onPacketDispatched(packet) {
          if (packet === frames[played]) played++;
        },
      });
    } catch (error) {
      if (!signal.aborted) log.warn("Voice playback failed", error, { metadata: { guildId: session.guildId } });
    } finally {
      signal.removeEventListener("abort", storeHeardLine);
      if (!signal.aborted) storeHeardLine();
    }
  }

  return (greeting, persona) => {
    if (!greeting || !isVoiceRoomReady(session) || sequence || session.player.state.status !== AudioPlayerStatus.Idle)
      return;
    const controller = new AbortController();
    backchannel = { controller };
    const signal = AbortSignal.any([session.room.controller.signal, controller.signal]);
    void playBufferedLine(greeting, persona, signal).finally(() => {
      if (backchannel?.controller === controller) {
        backchannel = undefined;
        resetVoiceSilenceClock(session);
      }
      drain();
    });
  };
}

function createSegmentAccess(speakerSignal: AbortSignal, preparation: Promise<VoiceInput | undefined>) {
  const revoked = new AbortController();
  const signal = AbortSignal.any([speakerSignal, revoked.signal]);
  let checking: Promise<boolean> | undefined;
  return {
    signal,
    canSend(): Promise<boolean> {
      if (signal.aborted) return Promise.resolve(false);
      checking ??= (async () => {
        const prepared = await preparation;
        if (!(await prepared?.canTrigger().catch(() => false))) revoked.abort();
        return !signal.aborted;
      })().finally(() => {
        checking = undefined;
      });
      return checking;
    },
  };
}

function streamSegmentAudio(frames: Buffer[], opening: OpenStream, access: SegmentAccess) {
  let inputFrames = 0;
  let sentFrames = 0;
  let ended = false;
  let flush: (() => Promise<void>) | undefined;
  const final: Promise<StreamAttempt> = opening
    .then(async (opened) => {
      if (!opened) return opened;
      const { segment, sampleRate } = opened;
      if (access.signal.aborted) {
        segment.cancel();
        return null;
      }
      access.signal.addEventListener("abort", segment.cancel, { once: true });
      try {
        const decoder = createVoiceOpusDecoder();
        const decode = (count: number) => {
          const pcm = downsampleVoicePcm(decoder.decode(frames.slice(sentFrames, sentFrames + count)), sampleRate);
          sentFrames += count;
          return Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength);
        };
        let writing = false;
        flush = async () => {
          if (writing) return;
          writing = true;
          try {
            // Leave audio for Scribe's commit message and wait for speech before sending intervening silence.
            while (flush && (ended || inputFrames - sentFrames > STT_CHUNK_FRAMES)) {
              if (!(await access.canSend()) || !flush) return;
              if (inputFrames - sentFrames > STT_CHUNK_FRAMES) {
                segment.append(decode(STT_CHUNK_FRAMES));
              } else {
                flush = undefined;
                segment.commit(decode(inputFrames - sentFrames));
              }
            }
          } catch {
            segment.cancel();
          } finally {
            writing = false;
          }
        };
        try {
          void flush();
          return (await segment.final) ?? null;
        } finally {
          flush = undefined;
          decoder.close();
        }
      } catch {
        segment.cancel();
        return null;
      } finally {
        access.signal.removeEventListener("abort", segment.cancel);
      }
    })
    .catch(() => null);
  return {
    final,
    update(count: number) {
      inputFrames = count;
      if (inputFrames - sentFrames > STT_CHUNK_FRAMES) void flush?.();
    },
    finish(count: number) {
      inputFrames = count;
      ended = true;
      void flush?.();
    },
  };
}

async function transcribeVoiceSegment(
  segment: VoiceSegment,
  prepared: VoiceInput,
  access: SegmentAccess,
  open: (target: TranscriptionTarget) => OpenStream,
  firstStream?: Promise<StreamAttempt>,
  timing?: VoiceSegmentTiming,
  recordModel?: RecordVoiceModel,
  failedPrimary?: SegmentTranscription,
) {
  const { canSend, signal } = access;
  let result = failedPrimary;
  let wav: Buffer | undefined;
  for (const [index, target] of (prepared.routes.transcription?.targets ?? []).entries()) {
    if (signal.aborted) return;
    if (index === 0 && failedPrimary) continue;
    let attempt = index === 0 ? firstStream : undefined;
    if (!attempt && (await canSend())) {
      const stream = streamSegmentAudio(segment.frames, open(target), access);
      stream.finish(segment.frames.length);
      attempt = stream.final;
    }
    const streamed = await attempt;
    if (signal.aborted) return;
    if (streamed) {
      timing?.stt.push({
        provider: speechProviderDisplaySource(target),
        route: "stream",
        elapsedMs: streamed.commitToFinalMs,
      });
      return { ...streamed.result, target };
    }
    if (streamed === null)
      timing?.stt.push({ provider: speechProviderDisplaySource(target), route: "stream", fallback: true });
    if (!(await canSend())) return;
    wav ??= opusFramesToSttWav(segment.frames);
    result = await transcribeVoiceBatch(prepared, target, wav, access, timing?.stt, recordModel);
    if (!result.failureReason || result.failureReason === "empty_transcript") return result;
  }
  return result;
}

async function transcribeVoiceBatch(
  prepared: VoiceInput,
  target: TranscriptionTarget,
  wav: Buffer,
  access: SegmentAccess,
  attempts?: VoiceSegmentTiming["stt"],
  recordModel?: RecordVoiceModel,
  onStart?: () => void,
): Promise<SegmentTranscription> {
  const result = await transcribeAudioBuffer({
    serverId: prepared.mainPersona.server_id,
    userId: prepared.userId ?? undefined,
    targets: [target],
    mayAttempt: access.canSend,
    abortSignal: access.signal,
    audioBuffer: wav,
    filename: "voice-turn.wav",
    mimeType: "audio/wav",
    onAttempt: (attempt) => {
      onStart?.();
      if (recordModel) recordVoiceTranscriptionModel(recordModel, attempt);
    },
    onAttemptTiming:
      attempts &&
      ((target, elapsedMs) =>
        attempts.push({ provider: speechProviderDisplaySource(target), route: "batch", elapsedMs })),
  });
  return { ...result, target };
}
async function prepareVoiceInput(
  session: VoiceSession,
  turn: ReplyTurn,
  sequence: number,
  longEnough?: Promise<boolean>,
  admission = turn,
) {
  const room = session.room;
  const { quotaKey: textQuotaTriggerKey } = admission;
  if (admission.kind === "mic") await admission.quotaReleased;
  const allowed = await prepareVoiceAdmission(session, turn, sequence);
  if (!allowed) return;
  const {
    guild,
    tag,
    reminder,
    speaker,
    userId,
    locale,
    mainPersona,
    personaId,
    voiceChannel,
    isCurrentSpeaker,
    canTrigger,
    canPublish,
  } = allowed;
  const microphone = turn.kind === "mic";
  const textSource = turn.kind === "typed" ? turn.textSource : undefined;
  const { signal } = turn;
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
    userId: turn.kind === "relay" ? null : reminder ? (reminder.created_by_user_id ?? null) : userId,
    needsTranscription: microphone,
  });
  if (!(await canTrigger())) return;

  const warn = async (
    reason:
      | "stt_setup"
      | "stt_failed"
      | "stt_quota"
      | "text_setup"
      | "text_failed"
      | "text_quota"
      | "speech_setup"
      | "playback_failed"
      | "speech_failed"
      | "speech_quota"
      | ElevenLabsVoiceFailure,
    route?: FailureRoute,
    replySignal = signal,
  ) => {
    if (textSource || !hasSpeakerInput(turn) || replySignal.aborted || !(await canTrigger())) return;
    const recipient = route?.source === "personal" ? speaker.user : undefined;
    if (recipient?.bot) return;
    const key = JSON.stringify([reason, route?.route, recipient?.id]);
    if (!claimVoiceNotice(room, key, FAILURE_NOTICE_COOLDOWN_MS)) return;
    await sendVoiceFailureNotice({
      room: voiceChannel,
      locale,
      titleKey: "commands.voice.turn.unavailable_title",
      descriptionKey:
        route?.descriptionKey ??
        (isElevenLabsVoiceFailure(reason) ? elevenLabsVoiceErrorKey(reason) : `commands.voice.turn.${reason}`),
      ...(reason === "playback_failed" ? { footerKey: TOMORIBOT_ERROR_FOOTER_KEY } : route?.footer),
      recipient,
      signal: replySignal,
    });
  };
  const { text, speech } = routes;
  if (text.failureReason === "text_spend") {
    await warn("text_quota", {
      source: text.denied.usageContext?.credentialScope ?? "personal",
      route: text.denied.usageContext?.credentialProvider ?? "text",
    });
    return;
  }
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

  const onCooldown = (cooldown: ActiveCooldown) => {
    if (!isCurrentSpeaker()) return;
    if (turn.kind === "mic") void sendVoiceCooldownNotice(session, voiceChannel, speaker, locale, cooldown);
    else if (turn.kind === "typed") turn.onCooldown?.(cooldown);
  };
  if (microphone && text.credentials.source === "server") {
    const rejected =
      !admission.admittedServerText &&
      (await rejectOnMessageTriggerCooldown({
        onCooldown,
        serverDiscId: session.guildId,
        userDiscId: turn.userId,
        channelId: voiceChannel.id,
        cooldownType: mainPersona.config.cooldown_type ?? CooldownType.OFF,
        member: speaker,
        isAutochatOverride: false,
        author: speaker.user,
        locale,
        botName: mainPersona.persona_nickname,
        notifyUser: false,
      }));
    if (rejected) return;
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
    if (admission.quotaKey !== textQuotaTriggerKey) void releaseTextQuotaForTrigger(textQuotaTriggerKey);
  }

  return {
    speaker,
    userId,
    locale,
    onCooldown,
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
  active: RunningVoiceReply,
  {
    canStart,
    conversation,
    arrivals,
    departureIds,
    waitForOverlap,
    heardHistory,
  }: {
    canStart: () => boolean;
    conversation: VoiceConversation;
    arrivals: [string, AbortSignal][];
    departureIds: string[];
    waitForOverlap: () => Promise<void>;
    heardHistory: WeakMap<SimplifiedMessageForContext, SimplifiedMessageForContext>;
  },
): Promise<void> {
  const {
    turns,
    controller: { signal },
  } = active;
  const startedAt = performance.now();
  const attemptInputs = turns.map((turn) => ({ turn, quotaKey: turn.quotaKey }));
  const turnSeq = ++session.turnSeq;
  const room = session.room;
  const diagnostics = room.diagnostics;
  const silence = turns[0].kind === "nudge" && turns[0].reason === "silence";
  const nudge = silence ? await chooseVoiceNudge(session) : undefined;
  if (silence && !nudge) return;
  const admittedArrivals: NonNullable<Awaited<ReturnType<typeof prepareVoiceAdmission>>>[] = [];
  const arrivalChecks = Promise.all(
    arrivals.map(async ([userId, visit]) => {
      if (turns.length === 1 && turns[0].userId === userId) return;
      const admission = await prepareVoiceAdmission(
        session,
        {
          userId,
          signal: AbortSignal.any([signal, visit]),
          kind: "nudge",
          reason: "membership",
        },
        turnSeq,
      );
      if (admission) admittedArrivals.push(admission);
    }),
  ).catch((error: unknown) => {
    if (!signal.aborted) log.warn("Voice welcome admission failed", error, { metadata: { guildId: session.guildId } });
  });
  const prepared: { turn: ReplyTurn; context: VoiceInput; quotaKey: string }[] = [];
  for (const { turn, quotaKey } of attemptInputs) {
    if (signal.aborted) return;
    turn.context ??= await prepareVoiceInput(session, turn, turnSeq);
    if (turn.context && (await turn.context.canTrigger())) {
      prepared.push({ turn, context: turn.context, quotaKey });
      if (!hasSpeakerInput(turn)) break;
    }
  }
  const primary = prepared.at(-1);
  if (!primary || signal.aborted) return;
  const { turn, context, quotaKey: textQuotaTriggerKey } = primary;
  active.speaker = turn;
  if (nudge && nudge.personaId !== context.personaId) return;
  const reminder = turn.kind === "reminder" ? turn.request.reminder : undefined;
  const relay = turn.kind === "relay" ? turn.request : undefined;
  const unprompted = !hasSpeakerInput(turn);
  const undirected = turn.kind === "mic" && turn.address === "undirected";
  const optionalReply =
    undirected ||
    (turn.kind === "mic" && (turn.address === "followup" || turn.address === "peer") && prepared.length === 1);
  const shareFloor = optionalReply && turn.userId !== room.peerBotId && conversation.peer;
  const canUseTools = !unprompted && !room.minimal && !optionalReply && turn.userId !== room.peerBotId;
  if (unprompted) {
    active.turns = [turn];
    if (session.activeTurn?.controller === active.controller) session.activeTurn.userId = turn.userId;
  }
  const { speaker, isCurrentSpeaker, canPublish, warn, routes, mainPersona, personaId, voiceChannel } = context;
  const { text, speech } = routes;
  if (!text.invocation || speech.failureReason) return;
  const canTrigger = async () => !signal.aborted && (await context.canTrigger()) && !signal.aborted;
  const expression = resolveSpokenExpression(speech);
  const speakerNames = [
    mainPersona.persona_nickname,
    ...collectPersonaNameAliases(mainPersona, mainPersona.persona_nickname),
  ];
  const inputs = prepared.flatMap(({ turn, context }) => {
    if (!hasSpeakerInput(turn)) return [];
    const transcript =
      turn.kind === "typed"
        ? turn.transcript
        : turn.segments.map(({ parts }) => renderTranscriptParts(parts, expression.tags)).join(" ");
    const anchor = createLocalTurnAnchor(voiceChannel, context.speaker.user, transcript);
    const historyId = turn.historyId ?? anchor.id;
    const existing = session.history.find((entry) => entry.id === historyId);
    const utterance = {
      id: historyId,
      authorId: turn.userId,
      authorName: context.speaker.displayName,
      authorType: "user",
      content: transcript,
      createdAt: existing?.createdAt ?? anchor.createdTimestamp,
      imageAttachments: [],
      videoAttachments: [],
    } satisfies SimplifiedMessageForContext;
    return [{ turn, context, anchor, utterance }];
  });
  const last = inputs.at(-1);
  const textSource = turn.kind === "typed" ? turn.textSource : undefined;
  turn.channelPost ??= {};
  if (textSource) textSource.channelPost = turn.channelPost;
  const trigger = last?.anchor ?? createLocalTurnAnchor(voiceChannel, speaker.user, "");
  if (
    relay?.requiresServerCooldown &&
    !(await enforceServerTriggerCooldownForAdmission({
      serverDiscId: session.guildId,
      cooldownUserDiscId: turn.userId,
      message: trigger,
      tomoriState: mainPersona,
      locale: context.locale,
      notifyUser: false,
    }))
  )
    return;
  const detectedLanguage = turn.kind === "mic" ? turn.detectedLanguage?.toLowerCase().split(/[-_]/u)[0] : undefined;
  const clipLanguage = !detectedLanguage
    ? voiceTurnScript(trigger.content)
    : ["en", "eng", "english"].includes(detectedLanguage)
      ? "en"
      : ["ja", "jpn", "japanese"].includes(detectedLanguage)
        ? "ja"
        : undefined;
  const interruptedInput = inputs.findLast(
    ({ turn }) => turn.kind === "mic" && turn.interruptedReply !== undefined,
  )?.turn;
  const cutOff = interruptedInput?.kind === "mic" ? interruptedInput.interruptedReply : undefined;
  const updates = new Map(inputs.map(({ utterance }) => [utterance.id, utterance]));
  const callHistory = session.history.map((entry) => {
    const updated = updates.get(entry.id);
    updates.delete(entry.id);
    return updated ?? entry;
  });
  callHistory.push(...updates.values());
  const historyById = new Map(callHistory.map((entry) => [entry === last?.utterance ? trigger.id : entry.id, entry]));
  const filterHistoryLabels = createSpokenNameLabelFilter(speakerNames, expression.pairedTags);
  const promptHistory = callHistory.flatMap((entry) => {
    if (entry.id === last?.utterance.id) return [];
    if (entry.authorType !== "persona" || !entry.content || !/[:ï¼š]/u.test(entry.content)) return [entry];
    const filter =
      entry.authorName === mainPersona.persona_nickname
        ? filterHistoryLabels
        : createSpokenNameLabelFilter([entry.authorName], expression.pairedTags);
    const content = filter(entry.content, true);
    if (!content.trim()) return [];
    return [content === entry.content ? entry : { ...entry, content }];
  });
  if (last) promptHistory.push({ ...last.utterance, id: trigger.id });
  const publishText = await canPublish();
  const membershipReply = turn.kind === "nudge" && turn.reason === "membership";
  if (membershipReply) await arrivalChecks;
  const departureChecks = departureIds.map(async (id) => {
    const member = voiceChannel.guild.members.cache.get(id);
    if (!member || member.voice.channelId === room.channelId) return;
    const [privacy, blocked] = await Promise.all([
      voiceHistoryPrivacy(session.guildId, id),
      getCachedBlacklistStatus(session.guildId, id),
    ]);
    if (privacy !== PrivacyLevel.FULL && !blocked) return member;
  });
  const departed = departureChecks.length
    ? (await Promise.all(departureChecks)).filter(
        (member): member is NonNullable<typeof member> => !!member && member.voice.channelId !== room.channelId,
      )
    : [];
  if (signal.aborted || !isCurrentSpeaker()) return;
  const welcomeMembers = admittedArrivals.flatMap((arrival) =>
    arrival.speaker.id !== turn.userId && arrival.isCurrentSpeaker() ? [arrival.speaker] : [],
  );
  if (
    arrivals.some(([id, visit]) => id === turn.userId && !visit.aborted) &&
    isVoiceCallParticipant(session, turn.userId)
  ) {
    welcomeMembers.push(speaker);
  }
  if (membershipReply && !welcomeMembers.length && !departed.length) return;
  const tag = `guild=${session.guildId} turn=${turnSeq} user=${turn.userId}`;
  const timing: VoiceTurnTiming | undefined =
    diagnostics && !unprompted
      ? {
          input: turn.kind,
          inputAt: turn.kind === "mic" ? turn.inputAt : turn.queuedAt,
          lastSpeechPacketAt: turn.kind === "mic" ? turn.lastSpeechPacketAt : undefined,
          queuedAt: turn.queuedAt,
          startedAt,
          sttStartedAt: turn.kind === "mic" ? turn.sttStartedAt : undefined,
          sttDoneAt: turn.kind === "mic" ? turn.sttDoneAt : undefined,
          holdClass: turn.kind === "mic" ? turn.holdClass : undefined,
          modelDecision: turn.kind === "mic" ? turn.modelDecision : undefined,
          segmentContinuations: turn.kind === "mic" ? turn.segments.length - 1 : undefined,
          replyContinuations: turn.kind === "mic" ? turn.replyContinuations : undefined,
        }
      : undefined;
  const playbackController = new AbortController();
  const playbackSignal = AbortSignal.any([signal, playbackController.signal]);
  const markTtsAudio = timing && (() => (timing.firstTtsAudioAt ??= performance.now()));
  let voiceFailure:
    | { reason: "speech_failed" | "speech_quota" | ElevenLabsVoiceFailure; route: FailureRoute }
    | undefined;
  const channelLookAudiences: Array<() => boolean> = [];
  const canDispatch = () => {
    if ((relay && !relay.canPlay()) || (turn.kind === "nudge" && !isVoiceCallParticipant(session, turn.userId))) {
      playbackController.abort();
      return false;
    }
    if (channelLookAudiences.every((allowsListeners) => allowsListeners())) return true;
    active.privateChannelReply = true;
    playbackController.abort();
    return false;
  };
  const canShareLookupReply = () => !active.privateChannelReply && canDispatch();
  const decision = optionalReply || nudge ? Promise.withResolvers<boolean>() : undefined;
  let listening = false;
  if (decision) signal.addEventListener("abort", () => decision.resolve(false), { once: true });
  const playback = createSpokenReplyPlayback(
    async (clause, emit, signal, direction) => {
      if (!(await admit()) || !(await canTrigger()) || signal.aborted) return null;
      const synthesisStartedAt = performance.now();
      if (timing) timing.ttsStartedAt ??= synthesisStartedAt;
      const result = await synthesizeVoiceMessage({
        ...speech,
        endpoint: speech.target?.endpoint ?? null,
        endpointApiKey: speech.target?.apiKey ?? "",
        script: clause,
        voiceInstructions: direction,
        spokenReply: true,
        statsUserId: relay ? (context.userId ?? undefined) : undefined,
        abortSignal: signal,
        consumeAudio: createVoiceAudioConsumer(emit, markTtsAudio),
        onModelAttempt: diagnostics && ((provider, model) => diagnostics.recordModel("tts", provider, model)),
      });
      if (!result.success && !signal.aborted) {
        const attempt = result.attempts?.at(-1);
        const quota =
          result.requestDenied ||
          result.errorKind === "quota" ||
          result.providerStatus === 402 ||
          result.providerStatus === 429;
        const reason = isElevenLabsVoiceFailure(result.errorKind)
          ? result.errorKind
          : quota
            ? "speech_quota"
            : "speech_failed";
        voiceFailure = {
          reason,
          route: {
            source: attempt?.owner.kind ?? speech.target?.owner.kind ?? "server",
            route: attempt ? `${attempt.provider}:${attempt.model}` : result.backendKey,
            descriptionKey:
              result.errorKind === "content_blocked" ? voiceContentRejection(result).descriptionKey : undefined,
            footer: voiceFailureFooter(result),
          },
        };
        log.warn("Voice reply clause could not be synthesized", {
          serverId: mainPersona.server_id,
          metadata: { speakerDiscId: turn.userId, backend: result.backendKey, error: result.errorKind },
        });
        return null;
      }
      if (signal.aborted) return null;
      if (timing && result.success) {
        timing.ttsCharacters = (timing.ttsCharacters ?? 0) + Array.from(clause).length;
        timing.ttsSynthesisMs = (timing.ttsSynthesisMs ?? 0) + performance.now() - synthesisStartedAt;
      }
      if (!result.audioBuffer) return undefined;
      markTtsAudio?.();
      return createClauseSynthesizer(async () => result.audioBuffer ?? null)(clause, signal);
    },
    MAX_TTS_SCRIPT_CHARS,
    playbackSignal,
    speakerNames,
    expression,
    decision &&
      (() => {
        listening = true;
        decision.resolve(false);
      }),
  );
  active.playback = playback;
  let playbackError: unknown;
  let playbackDone: Promise<void> | undefined;
  let waitClipQueued = false;
  let reminderWait: ReturnType<typeof setTimeout> | undefined;
  let admission: Promise<boolean> | undefined;
  let recordHeardReply = false;
  const stmInputs: SimplifiedMessageForContext[] = [];
  const admit = () =>
    (admission ??= (async () => {
      if ((await active.commit.promise) === undefined || signal.aborted || listening) return false;
      const decisions = await Promise.all(
        inputs.map(async ({ context }) => {
          const access = context.canTrigger();
          const [allowed, publish] = await Promise.all([access, context.canPublish(access)]);
          return { allowed, publish };
        }),
      );
      if (decisions.some(({ allowed }) => !allowed)) return false;
      if (unprompted && !(await canTrigger())) return false;
      const memoryEligible: boolean[] = [];
      for (const { context, turn, utterance } of inputs) {
        if (signal.aborted || !context.isCurrentSpeaker()) return false;
        const privacy = room.members.get(turn.userId);
        if (typeof privacy !== "number") return false;
        memoryEligible.push(privacy === PrivacyLevel.MINIMAL);
        if (privacy !== PrivacyLevel.FULL) stmInputs.push(utterance);
      }
      recordHeardReply = !relay && memoryEligible.every(Boolean);
      if (signal.aborted) return false;
      if (last) room.lookupResults.advance(personaId, last.utterance.id);
      turn.admittedServerText = text.credentials.source === "server";
      for (const [index, { turn, context, utterance }] of inputs.entries()) {
        session.reminders.answered(session, turn.userId);
        turn.admitted = true;
        turn.historyId = utterance.id;
        const prior = session.history.findIndex((entry) => entry.id === utterance.id);
        if (prior === -1) appendVoiceSessionHistory(session, utterance);
        else {
          const previouslyHeard = heardHistory.get(session.history[prior]);
          if (previouslyHeard) heardHistory.set(utterance, previouslyHeard);
          session.history[prior] = utterance;
        }

        const route = context.routes.text;
        if (turn.kind === "mic" && memoryEligible[index] && route.invocation) {
          session.memoryTranscript.append({
            kind: "user",
            id: utterance.id,
            channel: voiceChannel,
            speakerId: turn.userId,
            name: utterance.authorName,
            content: turn.segments[0]?.typed
              ? turn.segments
                  .slice(1)
                  .map(({ parts }) => renderTranscriptParts(parts, expression.tags))
                  .join(" ")
              : utterance.content,
            route,
          });
        }

        const captions =
          turn.kind === "mic" ? turn.segments.map((segment) => segment.text) : turn.textSource ? [] : [turn.transcript];
        if (decisions[index].publish) {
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
      if (turn.kind === "mic" && turn.consecutiveInterruptions === INTERRUPTIONS_BEFORE_REACTION && clipLanguage) {
        const frames = session.clips.next("interruption", clipLanguage);
        if (frames)
          playback.queueLeadIn(frames, () => {
            turn.consecutiveInterruptions = 0;
          });
      }
      playbackDone = playVoiceAudioFrames(session, playback, playbackSignal, { playback, canStart, canDispatch })
        .catch((error: unknown) => {
          playbackError = error;
          playbackController.abort();
        })
        .finally(() => {
          active.playbackEnded = true;
          if (
            playback.firstPacketAt !== undefined &&
            room === session.room &&
            session.activeTurn?.controller === active.controller
          )
            resetVoiceSilenceClock(session);
        });

      return true;
    })());

  let generation: GenerationTurnResult | undefined;
  const replyStartedAt = performance.now();
  let replyDoneAt = replyStartedAt;
  const generationFinished = Promise.withResolvers<void>();
  const replyHeard = Promise.withResolvers<string | null>();
  let heardReply: SimplifiedMessageForContext | undefined;
  const storeHeard = (heard: string, captionId: string | undefined, complete: boolean) => {
    if (!heard || heardReply || !canShareLookupReply()) return;
    const reply = appendSpokenPersonaHistory(session, mainPersona, captionId ?? `${trigger.id}-reply`, heard);
    heardReply = reply;
    if (complete && nudge) conversation.answered(voiceHumanListeners(session), heard, true);
    else if (complete && inputs.length)
      conversation.answered(
        inputs.map(({ turn }) => turn.userId),
        heard,
      );
    for (const entry of stmInputs) heardHistory.set(entry, entry);
    if (!relay && stmInputs.length === inputs.length) heardHistory.set(reply, reply);
    if (recordHeardReply) {
      session.memoryTranscript.append({
        kind: "persona",
        id: reply.id,
        channel: voiceChannel,
        name: mainPersona.persona_nickname,
        content: heard,
        speakerIds: [
          ...new Set([
            ...inputs.map(({ turn }) => turn.userId),
            ...welcomeMembers.map(({ id }) => id),
            ...departed.map(({ id }) => id),
          ]),
        ],
      });
    }
    replyHeard.resolve(heard);
    if (complete && turn.kind === "relay" && !playbackError && playback.fullyPlayed) turn.outcome.resolve("spoken");
    if (complete && turn.kind === "reminder") turn.replyHeard.resolve(heard);
  };
  const finishGeneration = () => {
    if (playback.firstReplyPacketAt !== undefined) {
      const complete = active.playbackEnded && !playbackController.signal.aborted && active.interrupted === undefined;
      const prefix = complete ? playback.spokenText : (active.interrupted ?? playback.heardText);
      if (prefix) {
        const marker = active.interrupted === undefined ? PLAYBACK_STOPPED_MARKER : INTERRUPTION_MARKER;
        storeHeard(complete ? prefix : `${prefix}\n${marker}`, generation?.firstDeliveredMessageId, complete);
      }
    }
    generationFinished.resolve();
  };
  signal.addEventListener("abort", finishGeneration, { once: true });
  const canSend = () => !signal.aborted && isCurrentSpeaker();
  let hangUpRequested = false;
  const holdClass = turn.kind === "mic" ? turn.holdClass : undefined;
  if (holdClass) {
    diagnostics?.recordSpeculativeStart(holdClass);
    signal.addEventListener(
      "abort",
      () => {
        if (active.committedAt === undefined) diagnostics?.recordSpeculativeDiscard(holdClass);
      },
      { once: true },
    );
  }
  try {
    if (timing) timing.replyStartedAt = replyStartedAt;
    const reminderCheckUp = turn.kind === "reminder" ? turn.request.checkUp : undefined;
    const lastRecipientTurnAt = reminderCheckUp
      ? session.history.findLast((entry) => entry.authorType === "user" && entry.authorId === turn.userId)?.createdAt
      : undefined;
    const disposition = await tomoriChat({
      client: session.client,
      message: trigger,
      isFromQueue: false,
      isManuallyTriggered: true,
      ...text.invocation,
      ...(relay && {
        skipLock: relay.sourceChannelId === voiceChannel.id,
        borrowsTriggerMessage: true,
        suppressSelfReply: true,
      }),
      impersonatedUserId: turn.userId,
      selectedPersonaId: personaId,
      shouldSurfaceUserErrors: false,
      ...(reminder && {
        reminderRecipientID: reminder.user_discord_id,
        reminderData: buildReminderData(
          reminder,
          reminderCheckUp && {
            earlierAttempts: reminderCheckUp.earlierAttempts,
            unansweredForMs: performance.now() - reminderCheckUp.firstSpokenAt,
            sinceRecipientTurnMs:
              lastRecipientTurnAt === undefined ? undefined : Math.max(0, Date.now() - lastRecipientTurnAt),
          },
        ),
        borrowsTriggerMessage: true,
        suppressSelfReply: true,
      }),
      injectedContextItems: [
        ...(textSource?.injectedContextItems ?? []),
        ...(relay
          ? [
              systemContextItem([
                `Discord member ${JSON.stringify(speaker.displayName)} sent a request from ${relay.sourceChannelName ? `the text channel ${JSON.stringify(relay.sourceChannelName)}` : "text chat"}.`,
                `People listening in the call: ${JSON.stringify(voiceCallParticipantNames(session))}.`,
                "Respond aloud to the people in this call in your own voice. The following text is the sender's request.",
              ]),
              {
                role: "user" as const,
                metadataTag: ContextItemTag.DIALOGUE_HISTORY,
                parts: [{ type: "text" as const, text: JSON.stringify(relay.text) }],
              },
            ]
          : []),
        {
          ...systemContextItem([
            spokenExpressionPrompt(expression),
            active.interjection
              ? "You've been listening for a while. Jump in with one short sentence if you have a point to add. Let the speaker finish if you don't."
              : conversation.group && !unprompted
                ? "Keep group replies to one or two short sentences. Speak to the people you are answering."
                : "",
            inputs.length > 1 ? "Answer the speakers together. Use their names when switching between them." : "",
            turn.userId === room.peerBotId
              ? Math.random() < PEER_REACTION_CHANCE
                ? "React to the other participant in character. If it fits, tease them gently or offer a quick opinion of your own."
                : "Respond to the other participant's last point in character. Let the conversation end naturally."
              : "",
            optionalReply
              ? shareFloor
                ? "Start speaking directly. If you have nothing to add, output only <listen>."
                : "Output only <listen> for side talk, a passing mention, a closing or an unfinished thought, or if you have nothing to add. Otherwise start speaking directly."
              : "",
            turn.kind === "mic" && turn.address === "followup"
              ? "You just spoke to this person. Answer a follow-up about your last point."
              : "",
            undirected && voiceHumanListeners(session).length > 1
              ? "Several people are on the call. Default to <listen> unless the speaker clearly wants your input or invites the whole room to answer."
              : "",
            shareFloor
              ? conversation.peerLeads
                ? "Give the other participant room to answer new open questions. Speak up for follow-ups to your point or when addressed, even if your name was misheard."
                : "Take the lead on new open questions and share your perspective, even if your name was missing or misheard. Leave follow-ups to the person being asked."
              : "",
            cutOff === "" ? "You were cut off before a complete word was heard." : "",
          ]),
          metadataTag: ContextItemTag.SPOKEN_REPLY_INSTRUCTION,
        },
        ...(welcomeMembers.length
          ? [
              systemContextItem([
                `New arrivals in the voice call (Discord display names): ${welcomeMembers.map((member) => JSON.stringify(member.displayName)).join(", ")}.`,
                "Greet them briefly in character as part of your reply.",
                conversation.group ? "Let newcomers know they can say your name to get your attention." : "",
              ]),
            ]
          : []),
        ...(departed.length
          ? [
              systemContextItem([
                `Left the voice call (Discord display names): ${departed.map((member) => JSON.stringify(member.displayName)).join(", ")}.`,
                "They can no longer hear you.",
                membershipReply && !welcomeMembers.length ? "React briefly in character to the people still here." : "",
              ]),
            ]
          : []),
        ...(nudge ? [nudge.instruction] : []),
      ],
      manualStreamingContextOverrides: {
        suppressTextOutput: !publishText || Boolean(textSource),
        abortSignal: signal,
        spokenTurn: {
          onCooldown: context.onCooldown,
          reunionSpeakers: session.reunionSpeakers,
          peerBotId: room.peerBotId,
          minimal: room.minimal,
          mcpTools: canUseTools,
          onModelAttempt: diagnostics && ((provider, model) => diagnostics.recordModel("text", provider, model)),
          continuing: turn.admittedServerText,
          unprompted: unprompted || undefined,
          speakerTurns: routes.speakerTurns,
          history: promptHistory,
          lookups:
            canUseTools && last && !textSource
              ? {
                  results: room.lookupResults,
                  sources: inputs.map(({ utterance: { id, authorId } }) => ({ id, authorId })),
                  canRecord: () =>
                    stmInputs.length === inputs.length && !channelLookAudiences.length && !signal.aborted,
                }
              : undefined,
          stmWriteSignal: voiceStmWriteSignal(voiceChannel),
          selectStmHistory: async (messages) => {
            if (relay || stmInputs.length !== inputs.length) return null;
            const eligible = await Promise.all(
              inputs.map(async ({ turn }) => {
                if (await getCachedBlacklistStatus(session.guildId, turn.userId)) return false;
                return (await voiceHistoryPrivacy(session.guildId, turn.userId)) !== PrivacyLevel.FULL;
              }),
            );
            if (!eligible.every(Boolean)) {
              for (const [index, { utterance }] of inputs.entries()) {
                if (!eligible[index]) heardHistory.delete(utterance);
              }
              if (heardReply) heardHistory.delete(heardReply);
              return null;
            }
            return messages.flatMap((message) => {
              const entry = historyById.get(message.id);
              if (!entry) return [message];
              const heard = heardHistory.get(entry);
              if (!heard) return [];
              return [heard === entry ? message : { ...message, content: heard.content }];
            });
          },
          textSource,
          replyHeard: replyHeard.promise,
          toolNames: canUseTools ? VOICE_TOOL_NAMES : [],
          requestHangUp: () => {
            if (!canUseTools || !canSend()) return false;
            hangUpRequested = true;
            return true;
          },
          recordReminder: canUseTools
            ? (id) => {
                clearTimeout(reminderWait);
                if (!session.destroyed) session.reminders.createdIds.add(id);
              }
            : undefined,
          channelPost: turn.channelPost,
          canSendChannelMessage: () =>
            canUseTools &&
            isCurrentSpeaker() &&
            canShareLookupReply() &&
            inputs.every(
              (input) =>
                input.turn.userId === turn.userId && (!input.turn.channelPost?.delivery || input.turn === turn),
            ),
          registerChannelLookAudience: (allowsListeners, privateReply) => {
            if (privateReply) active.privateChannelReply = true;
            channelLookAudiences.push(allowsListeners);
          },
          recordChannelLook: diagnostics && ((outcome) => diagnostics.recordChannelLook(outcome)),
          onToolStart: (toolName, mode, mcpType) => {
            const toolStartedAt = performance.now();
            if (timing) timing.toolCalls = (timing.toolCalls ?? 0) + 1;
            const cue = resolveVoiceWaitCue(toolName, mode, mcpType);
            if (cue) {
              if (timing) timing.waitClipsSkipped = (timing.waitClipsSkipped ?? 0) + 1;
              const queueWait = () => {
                if (
                  active.committedAt === undefined ||
                  playbackSignal.aborted ||
                  playback.firstReplyPacketAt !== undefined ||
                  !clipLanguage ||
                  waitClipQueued ||
                  turn.waitClipPlayed
                )
                  return;
                const clip = session.clips.nextWait(cue, clipLanguage);
                if (clip)
                  waitClipQueued = playback.queueLeadIn(clip.frames, () => {
                    clip.onStart();
                    turn.waitClipPlayed = true;
                    if (timing) {
                      timing.waitClipsPlayed = 1;
                      timing.waitClipsSkipped = (timing.waitClipsSkipped ?? 1) - 1;
                    }
                  });
              };
              if (toolName === "manage_task") reminderWait = setTimeout(queueWait, REMINDER_WAIT_DELAY_MS);
              else queueWait();
            }
            return () => {
              if (toolName === "manage_task") clearTimeout(reminderWait);
              if (timing) timing.toolTimeMs = (timing.toolTimeMs ?? 0) + performance.now() - toolStartedAt;
            };
          },
          canPublishText: async () =>
            (await admit()) && !signal.aborted && !active.privateChannelReply && (await canPublish()) && canDispatch(),
          admit,
          finishListening:
            decision &&
            (async () => {
              decision.resolve(!listening);
              if (!listening || (await active.commit.promise) === undefined || !(await canTrigger())) return false;
              if (last) {
                diagnostics?.recordGroupTurn("declined");
                appendVoiceSessionHistory(session, last.utterance);
              }
              return true;
            }),
          waitForCommit: decision
            ? async () => (await decision.promise) && admit()
            : turn.kind === "mic"
              ? admit
              : undefined,
          textTap: (chunk, final) => {
            if (!canSend() || !canDispatch() || listening) return "";
            const spoken = playback.push(chunk, final);
            if (decision && spoken.trim()) decision.resolve(true);
            if (timing && timing.firstReplyTextAt === undefined && spoken.trim()) {
              timing.firstReplyTextAt = performance.now();
            }
            if (timing && timing.firstPhraseAt === undefined && playback.speechChars > 0) {
              timing.firstPhraseAt = performance.now();
            }
            return spoken;
          },
          replyStarted: () => playback.speechChars > 0,
        },
      },
      onGenerationResult: (result) => {
        generation = result;
        if (timing) {
          timing.replyDoneAt = performance.now();
          if (result.streamResults.every(({ usage }) => usage !== undefined)) {
            timing.outputTokens = sumTurnUsage(result.streamResults)?.outputTokens;
          }
        }
        if (last && result.answeringAttempt && session.activeTurn?.controller === active.controller) {
          session.memoryTranscript.setAnsweringAttempt(last.utterance.id, result.answeringAttempt);
        }
        generationFinished.resolve();
      },
      onQueueDiscard: () => generationFinished.resolve(),
      textQuotaSource: reminder ? "system" : "user",
      textQuotaTriggerKey,
      textQuotaUserDiscId: reminder ? (reminder.created_by_user_disc_id ?? undefined) : turn.userId,
      manualTriggerInvoker: {
        userDiscId: turn.userId,
        username: speaker.user.username,
        member: speaker,
      },
    });
    if (disposition === "queued") await generationFinished.promise;
    replyDoneAt = performance.now();
  } finally {
    try {
      decision?.resolve(false);
      const committedAt = await active.commit.promise;
      playback.end();
      await admission;
      await playbackDone;
      if (timing && committedAt !== undefined && turn.kind === "mic") {
        timing.queuedAt = Math.max(...inputs.map(({ turn }) => turn.queuedAt));
        timing.holdClass = turn.holdClass;
        timing.modelDecision = turn.modelDecision;
        timing.speculativeSavedMs =
          timing.firstReplyTextAt !== undefined && timing.firstReplyTextAt <= committedAt
            ? timing.firstReplyTextAt - replyStartedAt
            : 0;
      }
      await waitForOverlap();
      if (
        hangUpRequested &&
        playback.firstReplyPacketAt === undefined &&
        clipLanguage &&
        !playbackSignal.aborted &&
        (await canTrigger()) &&
        canDispatch()
      ) {
        const farewell = session.clips.next("farewell", clipLanguage);
        if (farewell) {
          try {
            await playVoiceAudioFrames(session, farewell, playbackSignal);
          } catch (error) {
            log.warn("Voice farewell playback failed", error, { metadata: { guildId: session.guildId } });
          }
        }
      }
      if (timing) {
        timing.firstPacketAt = playback.firstReplyPacketAt;
        if (timing.firstPacketAt !== undefined) {
          const { udp, ws } = session.connection.ping;
          timing.voiceUdpPing = udp;
          timing.voiceWsPing = ws;
        }
      }
      const heard = playbackSignal.aborted ? "" : playback.spokenText;
      let captionId = generation?.firstDeliveredMessageId;
      if (textSource && heard && !active.privateChannelReply && (await canPublish()) && canDispatch()) {
        const caption = await sendPersonaPost(
          {
            channel: voiceChannel,
            persona: mainPersona,
            abortSignal: signal,
            isExecutionCancelled: () => !isCurrentSpeaker() || !canShareLookupReply(),
            selfReplyChain: createSelfReplyChain(turn.userId),
          },
          {
            content: spokenCaptionText(playback.heardText).replace(/\s+/g, " ").trim(),
            allowedMentions: { parse: [] },
          },
        );
        if (caption.status === "sent") captionId = caption.message.id;
      }
      if (isCurrentSpeaker()) storeHeard(heard, captionId, true);
    } finally {
      replyHeard.resolve(null);
      playbackController.abort();
      signal.removeEventListener("abort", finishGeneration);
    }
  }

  if (timing && turn.admitted && (!signal.aborted || timing.toolCalls)) {
    for (const { turn: input } of inputs) {
      diagnostics?.record(
        input === turn
          ? timing
          : {
              ...timing,
              sharedReply: true,
              input: input.kind,
              inputAt: input.kind === "mic" ? input.inputAt : input.queuedAt,
              lastSpeechPacketAt: input.kind === "mic" ? input.lastSpeechPacketAt : undefined,
              queuedAt: input.queuedAt,
              sttStartedAt: input.kind === "mic" ? input.sttStartedAt : undefined,
              sttDoneAt: input.kind === "mic" ? input.sttDoneAt : undefined,
              holdClass: input.kind === "mic" ? input.holdClass : undefined,
              modelDecision: input.kind === "mic" ? input.modelDecision : undefined,
              segmentContinuations: input.kind === "mic" ? input.segments.length - 1 : undefined,
              replyContinuations: input.kind === "mic" ? input.replyContinuations : undefined,
            },
      );
    }
  }

  if (signal.aborted || listening) return;
  if (hangUpRequested && isCurrentSpeaker() && stopVoiceSession(session.guildId, session)) {
    textSource?.outcome.resolve("handled");
    return;
  }
  if (playbackError) {
    log.warn(`Voice playback failed | ${tag}`, playbackError);
    await warn("playback_failed", undefined, signal);
  } else if (voiceFailure && !playback.fullyPlayed) {
    await warn(voiceFailure.reason, voiceFailure.route, signal);
  } else if (playback.clauses === 0 && playback.speechChars > 0) {
    await warn("speech_failed", undefined, signal);
  } else if (generation?.status === "error" || generation?.status === "timeout") {
    const error = generation.streamResults.at(-1)?.data;
    const refusal = error as { type?: string; code?: string | number } | undefined;
    const quota =
      findProviderRequestDeniedError(error) ||
      refusal?.type === "rate_limit" ||
      ["402", "429", "RESOURCE_EXHAUSTED"].includes(String(refusal?.code));
    await warn(
      quota ? "text_quota" : "text_failed",
      generation.failedSpokenAttempt ?? {
        source: text.credentials.source,
        route: `${text.state.llm.llm_provider}:${text.state.llm.llm_codename}`,
      },
      signal,
    );
  }
  if (playback.clauses === 0) {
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
}
