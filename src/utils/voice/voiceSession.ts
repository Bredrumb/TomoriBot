import {
  AudioPlayerStatus,
  VoiceConnectionDisconnectReason,
  VoiceConnectionStatus,
  createAudioPlayer,
  createAudioResource,
  entersState,
  joinVoiceChannel,
  StreamType,
  type AudioPlayer,
  type VoiceConnection,
} from "@discordjs/voice";
import { RecentLookupResults } from "@/utils/chat/recentLookupResults";
import {
  ChannelType,
  PermissionFlagsBits,
  Status,
  type Client,
  type Guild,
  type GuildMember,
  type Message,
  type VoiceChannel,
  type VoiceState,
} from "discord.js";
import { Readable } from "node:stream";
import { getOwnerWorkSignal, hasShardLeaseOwnership } from "@/utils/cluster/shardLeases";
import { userRepository } from "@/utils/db/repositories/UserRepository";
import type { ActiveCooldown } from "@/utils/db/repositories/CooldownRepository";
import { personaRepository } from "@/utils/db/repositories/PersonaRepository";
import { voicePrivacyRooms } from "@/utils/voice/voicePrivacyGuard";
import { getCachedWhitelistStatus } from "@/utils/cache/channelWhitelistCache";
import { resolveBotSendBlock } from "@/utils/discord/botSendBlock";
import { getShardTopology } from "@/utils/discord/shardOwnership";
import { isDraining } from "@/utils/misc/shutdownState";
import { isPersonaAllowedForTrigger } from "@/utils/persona/personaAccess";
import { VoiceRoomDiagnostics, type VoiceJoinTiming } from "@/utils/voice/voiceDiagnostics";
import {
  getCachedVoicePersona,
  getVoiceRoomIssues,
  isVoicePersona,
  type VoicePersonaIdentity,
  voiceRoomParticipantIds,
} from "@/utils/voice/voiceRoom";
import { getGuildMcpManager } from "@/utils/mcp/guildMcpManager";
import { log } from "@/utils/misc/logger";
import type { StructuredContextItem } from "@/types/misc/context";
import { PrivacyLevel, type ReminderRow, type TomoriState } from "@/types/db/schema";
import type { SimplifiedMessageForContext } from "@/utils/text/context/types";
import type { VoiceRelayRequest, VoiceRelayOutcome } from "@/utils/voice/voiceRelay";
import type { SpokenReplyPlayback } from "@/utils/voice/spokenReplyPlayback";
import { OPUS_SILENCE_FRAME, TurnEndpointer, type VoiceSegment } from "@/utils/voice/turnEndpointer";
import { VoiceClipSet, type VoiceClipWarmup } from "@/utils/voice/voiceClipSet";
import { extractVoiceCallMemories, VoiceMemoryTranscript } from "@/utils/voice/voiceMemoryExtraction";
import { VoiceSessionReminders, type VoiceReminderRequest } from "@/utils/voice/voiceReminders";
import { loadVoiceNudgePersona, VoiceNudgePacing } from "@/utils/voice/voiceNudges";

export type VoiceTextOutcome =
  | "handled"
  | "refused"
  | "quota"
  | "replaced"
  | "room_changed"
  | "interrupted"
  | "no_speech";

export interface VoiceTextSource {
  message: Message<true>;
  channelName: string;
  referencedMessage: Message | null;
  personaId: number;
  hasOtherTextReplies: boolean;
  injectedContextItems?: readonly StructuredContextItem[];
  channelPost?: import("@/types/tool/interfaces").SpokenTurn["channelPost"];
  taskCreations: Promise<ReminderRow | null>[];
  outcome: PromiseWithResolvers<VoiceTextOutcome>;
}

export type VoiceTurn = {
  userId: string;
  transcript: string;
  durationMs: 0;
  textSource?: VoiceTextSource;
  onCooldown?: (cooldown: ActiveCooldown) => void;
};
export type QueuedVoiceTurn = VoiceTurn & { queuedAt: number };

interface VoiceRoom {
  members: Map<string, PrivacyLevel | Promise<void> | null>;
  lookupResults: RecentLookupResults;
  failureNotices: Map<string, number>;
  channelId: string;
  controller: AbortController;
  confirmed: PromiseWithResolvers<void>;
  activated: boolean;
  recovering?: boolean;
  transcriptsEnabledAtStart: boolean;
  rollbackFrom?: string;
  emptyTimer?: ReturnType<typeof setTimeout>;
  silenceTimer?: ReturnType<typeof setTimeout>;
  lastHumanSpeech?: { userId: string; at: number };
  diagnosticsEnabled: boolean;
  minimal: boolean;
  stay: boolean;
  nudgesEnabled: boolean;
  nudgeTalkativeness: number;
  peerBotId?: string;
  diagnostics?: VoiceRoomDiagnostics;
}

type VoiceRoomSettings = Pick<VoiceRoom, "diagnosticsEnabled" | "minimal" | "stay" | "nudgesEnabled" | "peerBotId">;

export interface VoiceSession extends VoicePersonaIdentity {
  guildId: string;
  client: Client;
  connection: VoiceConnection;
  player: AudioPlayer;
  endpointer: TurnEndpointer;
  live?: {
    speakerId: string;
    refresh(): Promise<boolean>;
    packet(frame: Buffer): void;
    say(text: string): Promise<boolean | ActiveCooldown>;
  };
  onTurn?: (turn: VoiceTurn) => Promise<void>;
  onRelay?: (request: VoiceRelayRequest) => Promise<VoiceRelayOutcome>;
  onSilence?: () => void;
  onMemberJoin?: (userId: string) => void;
  onMemberLeave?: (userId: string) => void;
  onReminder?: (request: VoiceReminderRequest) => Promise<string | null | undefined>;
  onSegment?: (segment: VoiceSegment) => Promise<void>;
  onTrailingSilence?: (userId: string, frames: Buffer[], speechEnd: number) => void;
  onShortSegment?: (userId: string) => void;
  onSpeechPacket?: (userId: string, frames: Buffer[], longEnough: boolean) => void;
  onReceiveReset?: (userId?: string) => void;
  channelId: string;
  hasJoined: boolean;
  room: VoiceRoom;
  ownerSignal?: AbortSignal;
  activeTurn?: { userId?: string; controller: AbortController; reminder?: boolean };
  readonly busy: boolean;
  pendingTurn: QueuedVoiceTurn | null;
  turnSeq: number;
  history: SimplifiedMessageForContext[];
  reunionSpeakers: Set<string>;
  memoryTranscript: VoiceMemoryTranscript;
  reminders: VoiceSessionReminders;
  nudgePacing: VoiceNudgePacing;
  clips: VoiceClipSet;
  destroyed: boolean;
}

const sessions = new Map<string, VoiceSession>();
const voiceStmWrites = new WeakMap<Guild, Map<string, AbortController>>();

export function voiceStmWriteSignal(channel: VoiceChannel): AbortSignal {
  let channels = voiceStmWrites.get(channel.guild);
  if (!channels) {
    channels = new Map();
    voiceStmWrites.set(channel.guild, channels);
  }
  let controller = channels.get(channel.id);
  if (!controller) {
    controller = new AbortController();
    channels.set(channel.id, controller);
  }
  return controller.signal;
}

export function cancelVoiceStmWrites(guild: Guild, channelId: string): void {
  const channels = voiceStmWrites.get(guild);
  channels?.get(channelId)?.abort();
  channels?.delete(channelId);
}

const MAX_SESSION_HISTORY_MESSAGES = 48;
const VOICE_EMPTY_ROOM_MS = 5 * 60_000;
const VOICE_CONNECT_MS = 30_000;
const VOICE_RECONNECT_MS = 5_000;

interface VoiceJoinAttempt {
  callerId: string;
  channelId: string | null | undefined;
  controller: AbortController;
}

const joinAttempts = new Map<string, VoiceJoinAttempt>();

export function startVoiceJoinAttempt(guildId: string, callerId: string, channelId: string | null | undefined) {
  if (joinAttempts.has(guildId)) return;
  const attempt = { callerId, channelId, controller: new AbortController() };
  joinAttempts.set(guildId, attempt);
  return attempt;
}

export function finishVoiceJoinAttempt(guildId: string, attempt: VoiceJoinAttempt): void {
  if (joinAttempts.get(guildId) === attempt) joinAttempts.delete(guildId);
}

export function getVoiceJoinAttempt(guildId: string) {
  return joinAttempts.get(guildId);
}

export function cancelVoiceJoinAttempt(
  member: GuildMember,
  expected: VoiceJoinAttempt | undefined,
): "cancelled" | "forbidden" | "missing" {
  const attempt = joinAttempts.get(member.guild.id);
  if (!attempt || attempt !== expected) return "missing";
  if (attempt.callerId !== member.id && !canModerateVoice(member, attempt.channelId)) return "forbidden";
  finishVoiceJoinAttempt(member.guild.id, attempt);
  attempt.controller.abort();
  return "cancelled";
}

function canModerateVoice(member: GuildMember, channelId: string | null | undefined): boolean {
  const room = channelId ? member.guild.channels.cache.get(channelId) : undefined;
  return (
    member.permissions.has(PermissionFlagsBits.ManageGuild) ||
    (room?.isVoiceBased() === true && room.permissionsFor(member).has(PermissionFlagsBits.MoveMembers))
  );
}

export function canControlVoiceSession(session: VoiceSession, member: GuildMember): boolean {
  return member.voice.channelId === session.channelId || canModerateVoice(member, session.channelId);
}

export function canOperateVoice(guildId: string): boolean {
  return !isDraining() && hasShardLeaseOwnership() && getShardTopology().ownsServer(guildId, false);
}

export function getVoiceOwnerSignal(): AbortSignal | undefined {
  return getShardTopology().ownsAllShards() ? undefined : getOwnerWorkSignal();
}

export function isVoiceRoomReady(session: VoiceSession): boolean {
  return (
    !session.destroyed && session.room.activated && session.connection.state.status === VoiceConnectionStatus.Ready
  );
}

function isVoiceGatewayReady(guild: Guild): boolean {
  return guild.available && guild.shard.status === Status.Ready;
}

function updateEmptyRoomTimer(session: VoiceSession): void {
  const room = session.room;
  if (!room.activated && !room.recovering) return;
  if (room.stay || Array.from(room.members.keys()).some((id) => id !== room.peerBotId)) {
    clearTimeout(room.emptyTimer);
    room.emptyTimer = undefined;
  } else {
    const leaveIfEmpty = () => {
      room.emptyTimer = undefined;
      const guild = session.client.guilds.cache.get(session.guildId);
      if (guild && !isVoiceGatewayReady(guild)) {
        room.emptyTimer = setTimeout(leaveIfEmpty, VOICE_RECONNECT_MS);
        return;
      }
      const channel = guild?.channels.cache.get(room.channelId);
      if (channel?.type !== ChannelType.GuildVoice || !voiceRoomParticipantIds(channel).length)
        stopVoiceSession(session.guildId, session);
    };
    room.emptyTimer ??= setTimeout(leaveIfEmpty, VOICE_EMPTY_ROOM_MS);
  }
}

export function isVoiceCallParticipant(session: VoiceSession, userId: string): boolean {
  const state = session.client.guilds.cache.get(session.guildId)?.voiceStates.cache.get(userId);
  return (
    typeof session.room.members.get(userId) === "number" && state?.channelId === session.room.channelId && !state.deaf
  );
}

export function voiceHumanListeners(session: VoiceSession): string[] {
  return Array.from(session.room.members.keys()).filter(
    (id) => id !== session.room.peerBotId && isVoiceCallParticipant(session, id),
  );
}

export function voiceCallParticipantNames(session: VoiceSession): string[] {
  const guild = session.client.guilds.cache.get(session.guildId);
  return Array.from(session.room.members.keys()).flatMap((id) => {
    const member = guild?.members.cache.get(id);
    return member && isVoiceCallParticipant(session, id) ? [member.displayName] : [];
  });
}

export function resetVoiceSilenceClock(session: VoiceSession): void {
  const room = session.room;
  clearTimeout(room.silenceTimer);
  room.silenceTimer = undefined;
  if (
    !room.nudgesEnabled ||
    !isVoiceRoomReady(session) ||
    session.client.guilds.cache.get(session.guildId)?.members.me?.voice.serverMute
  )
    return;
  const listeners = voiceHumanListeners(session);
  if (!listeners.length) return;
  const delay = session.nudgePacing.delayMs(listeners.length > 1, room.nudgeTalkativeness);
  if (delay === undefined) return;

  room.silenceTimer = setTimeout(() => {
    room.silenceTimer = undefined;
    session.onSilence?.();
  }, delay);
}

function createVoiceRoom(
  channelId: string,
  { diagnosticsEnabled, minimal, stay, nudgesEnabled, peerBotId }: VoiceRoomSettings,
  members?: Map<string, PrivacyLevel>,
): VoiceRoom {
  return {
    members: members ?? new Map(),
    lookupResults: new RecentLookupResults(),
    failureNotices: new Map(),
    channelId,
    controller: new AbortController(),
    confirmed: Promise.withResolvers<void>(),
    activated: false,
    transcriptsEnabledAtStart: false,
    peerBotId,
    diagnosticsEnabled,
    minimal,
    stay,
    nudgesEnabled,
    nudgeTalkativeness: 0,
  };
}

export function appendVoiceSessionHistory(
  session: Pick<VoiceSession, "history" | "destroyed">,
  entry: SimplifiedMessageForContext,
): void {
  if (session.destroyed) return;
  session.history.push(entry);
  if (session.history.length > MAX_SESSION_HISTORY_MESSAGES) {
    session.history.splice(0, session.history.length - MAX_SESSION_HISTORY_MESSAGES);
  }
}

export function getVoiceSession(guildId: string): VoiceSession | undefined {
  return sessions.get(guildId);
}

export async function loadVoicePersonaOrStop(session: VoiceSession) {
  const persona = await getCachedVoicePersona(session.guildId, session);
  if (persona === undefined) stopVoiceSession(session.guildId, session);
  return persona;
}

export function startVoiceSession(
  params: VoiceRoomSettings & {
    client: Client;
    persona: TomoriState & { persona_id: number };
    voiceChannel: VoiceChannel;
    signal: AbortSignal;
    members: Map<string, PrivacyLevel>;
  },
): VoiceSession {
  const { client, voiceChannel, signal, members } = params;
  const guildId = voiceChannel.guild.id;

  signal.throwIfAborted();
  if (!canOperateVoice(guildId)) throw new Error("Voice guild owner is unavailable");
  if (sessions.has(guildId)) throw new Error("A voice session is already registered");

  const connection = joinVoiceChannel({
    channelId: voiceChannel.id,
    guildId,
    selfDeaf: false,
    adapterCreator: voiceChannel.guild.voiceAdapterCreator,
  });

  const session: VoiceSession = {
    guildId,
    personaId: params.persona.persona_id,
    personaLineageId: params.persona.persona_lineage_id,
    client,
    connection,
    player: createAudioPlayer({ behaviors: { maxMissedFrames: Number.POSITIVE_INFINITY } }),
    endpointer: new TurnEndpointer({
      onSegment: (segment) => {
        void session.onSegment?.(segment);
      },
      onShortSegment: (userId) => session.onShortSegment?.(userId),
      onTrailingSilence: (userId, frames, speechEnd) => session.onTrailingSilence?.(userId, frames, speechEnd),
      onSpeechPacket: (userId, frames, longEnough) => session.onSpeechPacket?.(userId, frames, longEnough),
    }),
    channelId: voiceChannel.id,
    hasJoined: false,
    room: createVoiceRoom(voiceChannel.id, params, members),
    ownerSignal: getVoiceOwnerSignal(),
    get busy() {
      return !!this.activeTurn;
    },
    pendingTurn: null,
    turnSeq: 0,
    history: [],
    reunionSpeakers: new Set(),
    memoryTranscript: new VoiceMemoryTranscript(),
    reminders: new VoiceSessionReminders(),
    nudgePacing: new VoiceNudgePacing(),
    clips: new VoiceClipSet(),
    destroyed: false,
  };
  sessions.set(guildId, session);
  voicePrivacyRooms.set(guildId, {
    contains: (id) => {
      const channelId = voiceChannel.guild.voiceStates.cache.get(id)?.channelId;
      return (
        !!channelId &&
        (channelId === session.room.channelId || channelId === voiceChannel.guild.members.me?.voice.channelId)
      );
    },
    level: (id) => {
      const level = session.room.members.get(id);
      if (level === undefined || voiceChannel.guild.voiceStates.cache.get(id)?.channelId !== session.room.channelId)
        return undefined;
      return typeof level === "number" ? level : PrivacyLevel.FULL;
    },
    changed: (id) => {
      if (voiceChannel.guild.voiceStates.cache.get(id)?.channelId !== session.room.channelId) return;
      if (session.live) {
        stopVoiceSession(guildId, session);
        return;
      }
      session.room.members.delete(id);
      void admitRoomMember(session, voiceChannel.guild, id);
    },
    users: () => session.room.members.keys(),
  });

  connection.on("error", (error: Error) => {
    log.warn(`Voice connection error in guild ${guildId}`, error);
  });
  session.ownerSignal?.addEventListener("abort", onOwnershipLost, { once: true });
  function onOwnershipLost() {
    if (connection.state.status !== VoiceConnectionStatus.Destroyed) connection.destroy(false);
  }
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  connection.on("stateChange", (previous, next) => {
    if (next.status === VoiceConnectionStatus.Destroyed || next.status === VoiceConnectionStatus.Ready) {
      clearTimeout(reconnectTimer);
      reconnectTimer = undefined;
      if (next.status === VoiceConnectionStatus.Destroyed) {
        session.ownerSignal?.removeEventListener("abort", onOwnershipLost);
        destroySession(session);
      } else if (previous.status !== VoiceConnectionStatus.Ready) {
        resetVoiceSilenceClock(session);
      }
      return;
    }
    if (previous.status === VoiceConnectionStatus.Ready && session.live) {
      stopVoiceSession(guildId, session);
      return;
    }
    if (previous.status === VoiceConnectionStatus.Ready) resetRoomWork(session);
    if (
      next.status === VoiceConnectionStatus.Disconnected &&
      next.reason !== VoiceConnectionDisconnectReason.EndpointRemoved &&
      !(next.reason === VoiceConnectionDisconnectReason.AdapterUnavailable && session.hasJoined) &&
      !(next.reason === VoiceConnectionDisconnectReason.WebSocketClose && next.closeCode === 4014)
    ) {
      stopVoiceSession(guildId, session);
      return;
    }
    if (session.room.recovering) return;
    if (session.room.activated && !session.live) {
      void recoverVoiceRoom(session);
      return;
    }
    if (
      !reconnectTimer &&
      (previous.status === VoiceConnectionStatus.Ready || next.status === VoiceConnectionStatus.Disconnected)
    ) {
      reconnectTimer = setTimeout(() => stopVoiceSession(guildId, session), VOICE_RECONNECT_MS);
    }
  });

  connection.subscribe(session.player);
  attachReceiveWiring(session);
  return session;
}

async function recoverVoiceRoom(session: VoiceSession): Promise<void> {
  const { room, connection, guildId } = session;
  const { signal } = room.controller;
  room.activated = false;
  room.recovering = true;
  let retryMs = VOICE_RECONNECT_MS;
  log.info(`Waiting for Discord voice to reconnect in guild ${guildId}, channel ${room.channelId}`);
  try {
    while (!signal.aborted) {
      const wake = Promise.withResolvers<void>();
      const resume = () => wake.resolve();
      const timer = setTimeout(resume, retryMs);
      connection.once(VoiceConnectionStatus.Ready, resume);
      signal.addEventListener("abort", resume, { once: true });
      await wake.promise;
      clearTimeout(timer);
      connection.off(VoiceConnectionStatus.Ready, resume);
      signal.removeEventListener("abort", resume);
      if (signal.aborted) return;

      const guild = session.client.guilds.cache.get(guildId);
      if (!guild || !canOperateVoice(guildId)) break;
      retryMs = Math.min(retryMs * 2, VOICE_CONNECT_MS);
      if (!isVoiceGatewayReady(guild)) continue;
      const channel = guild.channels.cache.get(room.channelId);
      if (channel?.type !== ChannelType.GuildVoice || guild.members.me?.voice.channelId !== channel.id) break;
      if (guild.members.me.voice.serverMute) continue;
      const state = connection.state;
      if (state.status !== VoiceConnectionStatus.Ready) {
        if (
          state.status === VoiceConnectionStatus.Disconnected &&
          state.reason === VoiceConnectionDisconnectReason.WebSocketClose &&
          state.closeCode === 4014
        )
          break;
        if (getVoiceRoomIssues(channel, null, false).length) break;
        connection.rejoin({ channelId: channel.id, selfDeaf: false, selfMute: false });
        continue;
      }
      clearVoiceRoomMembers(session, guild);
      if (await activateEligibleVoiceRoom(session, channel, guild.preferredLocale, room.transcriptsEnabledAtStart)) {
        log.info(`Discord voice call recovered in guild ${guildId}, channel ${channel.id}`);
        return;
      }
      if (
        isVoiceGatewayReady(guild) &&
        !guild.members.me?.voice.serverMute &&
        connection.state.status === VoiceConnectionStatus.Ready
      )
        break;
    }
  } catch (error) {
    log.warn("Discord voice recovery failed", error, { metadata: { guildId, channelId: room.channelId } });
  }
  if (!signal.aborted) stopVoiceSession(guildId, session);
}

export async function moveVoiceSession(
  session: VoiceSession,
  channel: VoiceChannel,
  transcripts: boolean,
  locale: string,
  settings: VoiceRoomSettings & { members: Map<string, PrivacyLevel> },
  options: VoiceRoomSetupOptions,
): Promise<"moved" | "restored" | "failed"> {
  const origin = session.room;
  let originDiagnostics = origin.diagnostics;
  origin.diagnostics = undefined;
  changeVoiceRoom(session, channel.id, settings, settings.members);
  const destination = session.room;
  const rejoin = (channelId: string) => session.connection.rejoin({ channelId, selfDeaf: false, selfMute: false });
  try {
    if (rejoin(channel.id) && (await activateVoiceRoom(session, channel, transcripts, locale, options))) {
      return "moved";
    }
    if (session.destroyed || session.room !== destination) return "failed";
    const originalChannel = channel.guild.channels.cache.get(origin.channelId);
    if (originalChannel?.type !== ChannelType.GuildVoice || !canOperateVoice(session.guildId)) {
      stopVoiceSession(session.guildId, session);
      return "failed";
    }

    changeVoiceRoom(session, origin.channelId, origin);
    const restored = session.room;
    restored.rollbackFrom = channel.id;
    restored.diagnostics = originDiagnostics;
    originDiagnostics = undefined;
    if (
      rejoin(origin.channelId) &&
      (await activateEligibleVoiceRoom(session, originalChannel, locale, origin.transcriptsEnabledAtStart))
    ) {
      return "restored";
    }
    if (session.room === restored) stopVoiceSession(session.guildId, session);
    return "failed";
  } finally {
    if (originDiagnostics) void originDiagnostics.postReport();
  }
}

function closeVoiceRoom(room: VoiceRoom): void {
  clearTimeout(room.emptyTimer);
  clearTimeout(room.silenceTimer);
  room.controller.abort();
  const diagnostics = room.diagnostics;
  room.diagnostics = undefined;
  if (diagnostics) void diagnostics.postReport();
}

function changeVoiceRoom(
  session: VoiceSession,
  channelId: string,
  settings: VoiceRoomSettings = session.room,
  members?: Map<string, PrivacyLevel>,
): void {
  closeVoiceRoom(session.room);
  session.room = createVoiceRoom(channelId, settings, members);
  resetRoomWork(session);
}

type VoiceRoomSetupOptions = {
  attemptSignal: AbortSignal;
  canListen: () => boolean;
  joinTiming?: VoiceJoinTiming;
  clips?: VoiceClipWarmup;
};

export async function openVoiceRoom(
  session: VoiceSession,
  channel: VoiceChannel,
  transcripts: boolean,
  locale: string,
  options: VoiceRoomSetupOptions,
): Promise<boolean> {
  const room = session.room;
  const activated = await activateVoiceRoom(session, channel, transcripts, locale, options);
  if (!activated && session.room === room) stopVoiceSession(session.guildId, session);
  const { clips } = options;
  const recordModel = room.diagnostics?.recordModel;
  if (activated && clips) {
    setImmediate(() => void session.clips.prepare(clips, room.minimal, recordModel));
    if (!room.minimal) {
      void getGuildMcpManager()
        .getGuildMCPRouting(clips.persona.server_id, "connected")
        .catch(() => undefined);
    }
  }
  return activated;
}

function admitRoomMember(
  session: VoiceSession,
  guild: Guild,
  id: string,
  lookup?: Promise<PrivacyLevel | null>,
  onAdmitted?: () => void,
): Promise<void> | void {
  const room = session.room;
  const existing = room.members.get(id);
  if (existing instanceof Promise) return existing;
  if (existing !== undefined) return;
  const pending = (lookup ?? userRepository.getPrivacyLevel(id))
    .catch((error) => {
      log.warn("Voice participant privacy unavailable", error, { metadata: { guildId: session.guildId, userId: id } });
      return null;
    })
    .then((level) => {
      if (session.destroyed || session.room !== room || room.members.get(id) !== pending) return;
      if (guild.voiceStates.cache.get(id)?.channelId !== room.channelId) {
        room.members.delete(id);
        return;
      }
      if (level === PrivacyLevel.FULL) stopVoiceSession(session.guildId, session);
      else {
        room.members.set(id, level);
        if (level !== null) {
          if (session.connection.receiver.speaking.users.has(id)) subscribeVoiceSpeaker(session, id);
          onAdmitted?.();
        }
      }
    });
  room.members.set(id, pending);
  return pending;
}

async function screenRoomMembers(session: VoiceSession, channel: VoiceChannel): Promise<void> {
  const room = session.room;
  const { members } = room;
  const missing = voiceRoomParticipantIds(channel, room.peerBotId).filter((id) => !members.has(id));
  if (missing.length) {
    const lookup = userRepository.getPrivacyLevels(missing);
    for (const id of missing)
      admitRoomMember(
        session,
        channel.guild,
        id,
        lookup.then((levels) => levels.get(id) ?? null),
      );
  }
  let pending = [...members.values()].filter((entry) => entry instanceof Promise);
  while (pending.length && !room.controller.signal.aborted) {
    await Promise.all(pending);
    pending = [...members.values()].filter((entry) => entry instanceof Promise);
  }
}

function clearVoiceRoomMembers(session: VoiceSession, guild: Guild): void {
  const room = session.room;
  for (const id of room.members.keys()) {
    if (guild.voiceStates.cache.get(id)?.channelId !== room.channelId) session.reminders.recipientLeft(session, id);
  }
  room.members.clear();
}

export async function restoreVoiceRoomMembers(client: Client, guild: Guild): Promise<void> {
  const session = getVoiceSession(guild.id);
  if (!session || session.client !== client || !session.room.activated) return;
  const room = session.room;
  if (session.live) {
    stopVoiceSession(guild.id, session);
    return;
  }
  const channel = guild.channels.cache.get(room.channelId);
  if (guild.members.me?.voice.channelId !== room.channelId || channel?.type !== ChannelType.GuildVoice) {
    stopVoiceSession(guild.id, session);
    return;
  }
  resetRoomWork(session);
  clearVoiceRoomMembers(session, guild);
  await screenRoomMembers(session, channel);
  if (!session.destroyed && session.room === room) {
    updateEmptyRoomTimer(session);
    resetVoiceSilenceClock(session);
  }
}

async function activateVoiceRoom(
  session: VoiceSession,
  channel: VoiceChannel,
  transcripts: boolean,
  locale: string,
  options?: VoiceRoomSetupOptions,
): Promise<boolean> {
  const room = session.room;
  const { attemptSignal, canListen, joinTiming } = options ?? {};
  const signal = AbortSignal.any([
    room.controller.signal,
    AbortSignal.timeout(VOICE_CONNECT_MS),
    ...(attemptSignal ? [attemptSignal] : []),
  ]);
  const unblock = () => room.confirmed.resolve();
  signal.addEventListener("abort", unblock, { once: true });
  try {
    signal.throwIfAborted();
    await room.confirmed.promise;
    await entersState(session.connection, VoiceConnectionStatus.Ready, signal);
    signal.throwIfAborted();
    await Promise.all([screenRoomMembers(session, channel), room.nudgesEnabled && loadVoiceNudgePersona(session)]);
    if (options && !(await getCachedVoicePersona(session.guildId, session))) return false;
    signal.throwIfAborted();
    if (Array.from(room.members.values()).includes(null)) return false;
    if (
      session.channelId !== channel.id ||
      room.channelId !== channel.id ||
      session.connection.state.status !== VoiceConnectionStatus.Ready ||
      (room.recovering &&
        (!isVoiceGatewayReady(channel.guild) || channel.guild.members.me?.voice.channelId !== channel.id)) ||
      !canOperateVoice(session.guildId) ||
      getVoiceRoomIssues(channel, null, transcripts, room.diagnosticsEnabled).length ||
      resolveBotSendBlock(channel, channel.guild.members.me) ||
      (canListen && !canListen())
    )
      return false;
    if (room.diagnosticsEnabled && !session.live)
      room.diagnostics ??= new VoiceRoomDiagnostics(
        channel,
        locale,
        performance.now(),
        room.minimal,
        joinTiming,
        session.clips.preparation,
      );
    room.transcriptsEnabledAtStart = transcripts;
    room.rollbackFrom = undefined;
    room.recovering = false;
    room.activated = true;
    for (const id of session.connection.receiver.speaking.users.keys()) subscribeVoiceSpeaker(session, id);
    updateEmptyRoomTimer(session);
    resetVoiceSilenceClock(session);
    return true;
  } catch (error) {
    if (!signal.aborted) {
      log.warn("Voice room activation failed", error, { metadata: { guildId: session.guildId, roomId: channel.id } });
    }
    return false;
  } finally {
    signal.removeEventListener("abort", unblock);
  }
}

export async function handleVoiceSessionState(client: Client, previous: VoiceState, next: VoiceState): Promise<void> {
  const session = sessions.get(next.guild.id);
  if (!session || session.client !== client) return;
  if (session.live) {
    const speaker = next.id === session.live.speakerId;
    const bot = next.id === client.user?.id;
    if (
      ((speaker || bot) && (next.channelId !== session.room.channelId || next.serverMute || next.deaf)) ||
      (!speaker && !bot && next.channelId === session.room.channelId && next.member?.user.bot !== true)
    ) {
      stopVoiceSession(session.guildId, session);
      return;
    }
  }
  if (next.id !== client.user?.id) {
    if (previous.channelId === session.room.channelId && next.channelId !== previous.channelId) {
      const admitted = typeof session.room.members.get(next.id) === "number";
      session.room.members.delete(next.id);
      if (admitted && next.id !== session.room.peerBotId && isVoiceRoomReady(session)) session.onMemberLeave?.(next.id);
      session.reminders.recipientLeft(session, next.id);
    }
    if (previous.channelId === session.channelId && (next.channelId !== previous.channelId || next.serverMute)) {
      session.endpointer.discard(next.id);
      session.connection.receiver.subscriptions.get(next.id)?.destroy();
      if (session.pendingTurn?.userId === next.id) {
        session.pendingTurn.textSource?.outcome.resolve("refused");
        session.pendingTurn = null;
      }
      if (
        session.activeTurn?.userId === next.id &&
        (next.channelId !== previous.channelId || !session.activeTurn.reminder)
      ) {
        session.activeTurn.controller.abort();
      }
      session.onReceiveReset?.(next.id);
    }
    if (
      previous.channelId !== next.channelId &&
      (previous.channelId === session.room.channelId || next.channelId === session.room.channelId)
    ) {
      const admission =
        next.channelId === session.room.channelId &&
        (next.id === session.room.peerBotId || next.guild.members.cache.get(next.id)?.user.bot !== true)
          ? admitRoomMember(
              session,
              next.guild,
              next.id,
              undefined,
              next.id !== session.room.peerBotId && isVoiceRoomReady(session)
                ? () => session.onMemberJoin?.(next.id)
                : undefined,
            )
          : undefined;
      updateEmptyRoomTimer(session);
      await admission;
      resetVoiceSilenceClock(session);
    } else if (next.channelId === session.room.channelId && next.deaf !== previous.deaf) {
      resetVoiceSilenceClock(session);
    }
    return;
  }
  if (!session.hasJoined && next.channelId !== session.room.channelId) return;
  if (!next.channelId || !canOperateVoice(session.guildId)) {
    stopVoiceSession(session.guildId, session);
    return;
  }

  if (session.hasJoined && next.channelId === previous.channelId) {
    if (session.room.channelId === next.channelId) session.room.confirmed.resolve();
    if (next.serverMute) resetRoomWork(session);
    else if (previous.serverMute) resetVoiceSilenceClock(session);
    return;
  }
  session.hasJoined = true;
  session.channelId = next.channelId;
  if (session.room.channelId === next.channelId) {
    session.room.confirmed.resolve();
    return;
  }
  if (session.room.rollbackFrom === next.channelId) return;

  changeVoiceRoom(session, next.channelId);
  const epoch = session.room;
  epoch.confirmed.resolve();
  if (
    next.channel?.type === ChannelType.GuildVoice &&
    (await activateEligibleVoiceRoom(session, next.channel, next.guild.preferredLocale))
  ) {
    return;
  }
  if (session.room === epoch) stopVoiceSession(session.guildId, session);
}

async function activateEligibleVoiceRoom(
  session: VoiceSession,
  channel: VoiceChannel,
  locale: string,
  transcriptsAllowed = true,
): Promise<boolean> {
  const epoch = session.room;
  try {
    const personas = await personaRepository.loadAllForServer(session.guildId);
    const persona = personas.find((candidate) => isVoicePersona(session, candidate));
    if (epoch.controller.signal.aborted) return false;
    if (persona?.config.voice_message_enabled && persona.config.thought_log_channel_disc_id !== channel.id) {
      const access = await getCachedWhitelistStatus(session.guildId, channel.id);
      if (epoch.controller.signal.aborted) return false;
      if (access.isTriggerAllowed && isPersonaAllowedForTrigger(access, null, session.personaId)) {
        return await activateVoiceRoom(
          session,
          channel,
          transcriptsAllowed && persona.config.voice_transcript_chat_mode === true,
          locale,
        );
      }
    }
  } catch (error) {
    log.warn("Voice room eligibility check failed", error, { metadata: { guildId: session.guildId } });
  }
  return false;
}

export function stopVoiceSession(guildId: string, expected?: VoiceSession): boolean {
  const session = sessions.get(guildId);
  if (!session || (expected && session !== expected)) return false;
  destroySession(session);
  return true;
}

export function playVoiceAudioFrames(
  session: VoiceSession,
  frames: AsyncIterable<Buffer> | Iterable<Buffer>,
  signal?: AbortSignal,
  options?:
    | { playback: SpokenReplyPlayback; canStart?: () => boolean; canDispatch?: () => boolean }
    | { onPacketDispatched: (packet: Buffer) => void; canDispatch?: () => boolean }
    | { clip: { canStart: () => boolean; onStart: () => void } },
): Promise<void> {
  if (session.destroyed || signal?.aborted) return Promise.resolve();

  const frameStream = Readable.from(frames, { objectMode: true });
  const resource = createAudioResource(frameStream, { inputType: StreamType.Opus });
  const connection = session.connection;
  const dispatch = connection.dispatchAudio;
  const playback = options && "playback" in options ? options.playback : undefined;
  const clip = options && "clip" in options ? options.clip : undefined;
  const onPacketDispatched = options && "onPacketDispatched" in options ? options.onPacketDispatched : undefined;
  const canStart = clip?.canStart ?? (options && "canStart" in options ? options.canStart : undefined);
  let clipStarted = false;
  let preparedPacket: Buffer | null = null;
  let heldFirstPacket: Buffer | null = null;
  const onDispatch = () => {
    if (options && "canDispatch" in options && options.canDispatch?.() === false) return false;
    const packet = preparedPacket;
    preparedPacket = null;
    if (packet && ((canStart && !canStart()) || playback?.deferFirstPacket(packet))) {
      heldFirstPacket = packet;
      connection.prepareAudioPacket(OPUS_SILENCE_FRAME);
    }
    const startsClip = clip && packet && !heldFirstPacket;
    const sent = dispatch.call(connection);
    if (sent === true && packet) onPacketDispatched?.(packet);
    if (startsClip && sent === true) {
      clipStarted = true;
      clip.onStart();
    }
    if (!heldFirstPacket) playback?.packetDispatched(sent === true);
    return sent;
  };
  if (playback || clip || onPacketDispatched) {
    // Discord reads packets one cycle before dispatch.
    const resourceRead = resource.read.bind(resource);
    const read = () => {
      if (!heldFirstPacket) return resourceRead();
      const packet = heldFirstPacket;
      heldFirstPacket = null;
      return packet;
    };
    const readPacket = () => (playback ? playback.readPacket(read) : read());
    resource.read = () => {
      if (onPacketDispatched) {
        preparedPacket = resourceRead();
        return preparedPacket;
      }
      if (!canStart || clipStarted || playback?.firstPacketAt !== undefined) return readPacket();
      if (!canStart()) return null;
      preparedPacket = readPacket();
      return preparedPacket;
    };
    connection.dispatchAudio = onDispatch;
  }

  return new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => {
      cleanup();
      stopVoicePlayback(session);
      reject(new Error(`Voice playback timed out after ${PLAYBACK_TIMEOUT_MS / 1000}s`));
    }, PLAYBACK_TIMEOUT_MS);
    const onIdle = () => {
      cleanup();
      resolve();
    };
    const onError = (error: Error) => {
      cleanup();
      reject(error);
    };
    const onAbort = () => {
      cleanup();
      stopVoicePlayback(session);
      resolve();
    };
    const cleanup = () => {
      clearTimeout(timeout);
      session.player.removeListener(AudioPlayerStatus.Idle, onIdle);
      session.player.removeListener("error", onError);
      signal?.removeEventListener("abort", onAbort);
      if (connection.dispatchAudio === onDispatch) connection.dispatchAudio = dispatch;
    };
    session.player.on(AudioPlayerStatus.Idle, onIdle);
    session.player.on("error", onError);
    signal?.addEventListener("abort", onAbort, { once: true });
    session.player.play(resource);
  });
}

const PLAYBACK_TIMEOUT_MS = 10 * 60_000;

function destroySession(session: VoiceSession): void {
  if (session.destroyed) return;
  session.destroyed = true;
  session.reminders.end(session);
  closeVoiceRoom(session.room);
  resetRoomWork(session);
  session.clips.clear();
  session.history = [];
  const transcript = session.memoryTranscript.take();
  const { client, guildId, personaId, personaLineageId } = session;
  void extractVoiceCallMemories(client, guildId, transcript, { personaId, personaLineageId }).catch(
    (error: unknown) => {
      log.warn("Post-call memory extraction failed", error, { metadata: { guildId } });
    },
  );
  if (sessions.get(session.guildId) === session) {
    sessions.delete(session.guildId);
    voicePrivacyRooms.delete(session.guildId);
    const attempt = joinAttempts.get(session.guildId);
    if (attempt) {
      finishVoiceJoinAttempt(session.guildId, attempt);
      attempt.controller.abort();
    }
  }
  if (session.connection.state.status !== VoiceConnectionStatus.Destroyed)
    session.connection.destroy(!session.ownerSignal?.aborted);
}

export function refreshVoiceConversation(session: VoiceSession): void {
  resetRoomWork(session, "interrupted");
  session.history.length = 0;
  session.room.lookupResults.clear();
  session.memoryTranscript.take();
  session.room.lastHumanSpeech = undefined;
  resetVoiceSilenceClock(session);
}

function resetRoomWork(session: VoiceSession, pendingOutcome: "room_changed" | "interrupted" = "room_changed"): void {
  clearTimeout(session.room.silenceTimer);
  session.room.silenceTimer = undefined;
  const active = session.activeTurn;
  session.activeTurn = undefined;
  session.pendingTurn?.textSource?.outcome.resolve(pendingOutcome);
  session.pendingTurn = null;
  active?.controller.abort();
  session.endpointer.reset();
  session.onReceiveReset?.();
  stopVoicePlayback(session);
  for (const stream of session.connection.receiver.subscriptions.values()) stream.destroy();
}

export function stopVoicePlayback(session: VoiceSession): void {
  // The voice transport retains a prepared packet when the player stops, so overwrite it with silence.
  if (session.player.stop(true)) session.connection.prepareAudioPacket(OPUS_SILENCE_FRAME);
}

// The library emits start before routing the first packet, so lazy subscriptions do not lose that packet.
function attachReceiveWiring(session: VoiceSession): void {
  const { speaking } = session.connection.receiver;
  speaking.on("start", (id: string) => subscribeVoiceSpeaker(session, id));
  speaking.on("end", (id: string) => {
    if (!session.live && canReceiveSpeaker(session, id)) session.endpointer.onSpeakingEnd(id);
  });
}

function canReceiveSpeaker(session: VoiceSession, id: string): boolean {
  const guild = session.client.guilds.cache.get(session.guildId);
  return (
    isVoiceRoomReady(session) &&
    typeof session.room.members.get(id) === "number" &&
    guild?.voiceStates.cache.get(id)?.channelId === session.channelId &&
    (id === session.room.peerBotId || guild.members.cache.get(id)?.user.bot === false)
  );
}

function subscribeVoiceSpeaker(session: VoiceSession, id: string): void {
  const receiver = session.connection.receiver;
  if (!canReceiveSpeaker(session, id) || receiver.subscriptions.has(id)) return;
  const stream = receiver.subscribe(id);
  stream.on("data", (frame: Buffer) => {
    if (stream.destroyed || !canReceiveSpeaker(session, id)) return;
    if (!session.live) session.endpointer.onPacket(id, frame);
    else if (id === session.live.speakerId) session.live.packet(frame);
  });
  stream.on("error", (error: Error) =>
    log.warn(`Voice receive stream error in guild ${session.guildId} user ${id}`, error),
  );
}
