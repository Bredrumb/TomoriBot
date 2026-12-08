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
import {
  ChannelType,
  PermissionFlagsBits,
  type Client,
  type Guild,
  type GuildMember,
  type Message,
  type VoiceChannel,
  type VoiceState,
} from "discord.js";
import { Readable } from "node:stream";
import { getOwnerWorkSignal, hasShardLeaseOwnership } from "@/utils/cluster/shardLeases";
import { personaRepository } from "@/utils/db/repositories/PersonaRepository";
import { getCachedWhitelistStatus } from "@/utils/cache/channelWhitelistCache";
import { isAutochatOverrideChannel } from "@/utils/chat/triggerProcessor";
import { resolveBotSendBlock } from "@/utils/discord/botSendBlock";
import { createStandardEmbed } from "@/utils/discord/embedHelper";
import { getShardTopology } from "@/utils/discord/shardOwnership";
import { sendChannelMessageOnce } from "@/utils/discord/webhook/singleAttemptMessage";
import { isDraining } from "@/utils/misc/shutdownState";
import { isPersonaAllowedForTrigger } from "@/utils/persona/personaAccess";
import { localizer } from "@/utils/text/localizer";
import { VoiceRoomDiagnostics, type VoiceJoinTiming } from "@/utils/voice/voiceDiagnostics";
import { getVoiceRoomIssues } from "./voiceRoom";
import { ColorCode, log } from "@/utils/misc/logger";
import type { SimplifiedMessageForContext } from "@/utils/text/context/types";
import { OPUS_SILENCE_FRAME, TurnEndpointer, type VoiceSegment } from "@/utils/voice/turnEndpointer";

export type VoiceTurn = { userId: string; transcript: string; durationMs: 0 };
export type QueuedVoiceTurn = VoiceTurn & { queuedAt: number };

interface VoiceRoom {
  channelId: string;
  controller: AbortController;
  confirmed: PromiseWithResolvers<void>;
  disclosed: boolean;
  transcriptsDisclosed: boolean;
  rollbackFrom?: string;
  emptyTimer?: ReturnType<typeof setTimeout>;
  diagnosticsEnabled: boolean;
  diagnostics?: VoiceRoomDiagnostics;
}

export interface VoiceSession {
  guildId: string;
  client: Client;
  connection: VoiceConnection;
  player: AudioPlayer;
  endpointer: TurnEndpointer;
  onTurn?: (turn: VoiceTurn) => Promise<void>;
  onSegment?: (segment: VoiceSegment) => Promise<void>;
  onShortSegment?: (userId: string) => void;
  onSpeechPacket?: (userId: string, frames: Buffer[], longEnough: boolean) => void;
  onReceiveReset?: (userId?: string) => void;
  channelId: string;
  hasJoined: boolean;
  room: VoiceRoom;
  ownerSignal?: AbortSignal;
  activeTurn?: { userId: string; controller: AbortController };
  readonly busy: boolean;
  pendingTurn: QueuedVoiceTurn | null;
  turnSeq: number;
  history: SimplifiedMessageForContext[];
  destroyed: boolean;
}

const sessions = new Map<string, VoiceSession>();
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
    !session.destroyed && session.room.disclosed && session.connection.state.status === VoiceConnectionStatus.Ready
  );
}

function updateEmptyRoomTimer(session: VoiceSession, guild: Guild): void {
  const room = session.room;
  if (!room.disclosed) return;

  const hasHuman = () =>
    guild.voiceStates.cache.some(
      (state, id) =>
        state.channelId === room.channelId &&
        id !== session.client.user?.id &&
        guild.members.cache.get(id)?.user.bot !== true,
    );
  if (hasHuman()) {
    clearTimeout(room.emptyTimer);
    room.emptyTimer = undefined;
  } else {
    room.emptyTimer ??= setTimeout(() => {
      room.emptyTimer = undefined;
      if (!hasHuman()) stopVoiceSession(session.guildId, session);
    }, VOICE_EMPTY_ROOM_MS);
  }
}

function createVoiceRoom(channelId: string, diagnosticsEnabled: boolean): VoiceRoom {
  return {
    channelId,
    controller: new AbortController(),
    confirmed: Promise.withResolvers<void>(),
    disclosed: false,
    transcriptsDisclosed: false,
    diagnosticsEnabled,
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

export function startVoiceSession(params: {
  client: Client;
  voiceChannel: VoiceChannel;
  signal: AbortSignal;
  diagnostics: boolean;
}): VoiceSession {
  const { client, voiceChannel, signal, diagnostics } = params;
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
    client,
    connection,
    player: createAudioPlayer({ behaviors: { maxMissedFrames: Number.POSITIVE_INFINITY } }),
    endpointer: new TurnEndpointer({
      onSegment: (segment) => {
        void session.onSegment?.(segment);
      },
      onShortSegment: (userId) => session.onShortSegment?.(userId),
      onSpeechPacket: (userId, frames, longEnough) => session.onSpeechPacket?.(userId, frames, longEnough),
    }),
    channelId: voiceChannel.id,
    hasJoined: false,
    room: createVoiceRoom(voiceChannel.id, diagnostics),
    ownerSignal: getVoiceOwnerSignal(),
    get busy() {
      return !!this.activeTurn;
    },
    pendingTurn: null,
    turnSeq: 0,
    history: [],
    destroyed: false,
  };
  sessions.set(guildId, session);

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
      }
      return;
    }
    if (previous.status === VoiceConnectionStatus.Ready) resetRoomWork(session);
    if (
      next.status === VoiceConnectionStatus.Disconnected &&
      next.reason !== VoiceConnectionDisconnectReason.EndpointRemoved &&
      !(
        next.reason === VoiceConnectionDisconnectReason.AdapterUnavailable &&
        session.hasJoined &&
        !session.room.disclosed
      ) &&
      !(next.reason === VoiceConnectionDisconnectReason.WebSocketClose && next.closeCode === 4014)
    ) {
      stopVoiceSession(guildId, session);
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

export async function moveVoiceSession(
  session: VoiceSession,
  channel: VoiceChannel,
  transcripts: boolean,
  locale: string,
  diagnostics: boolean,
  options: VoiceDisclosureOptions,
): Promise<"moved" | "restored" | "failed"> {
  const origin = session.room;
  let originDiagnostics = origin.diagnostics;
  origin.diagnostics = undefined;
  changeVoiceRoom(session, channel.id, diagnostics);
  const destination = session.room;
  const rejoin = (channelId: string) => session.connection.rejoin({ channelId, selfDeaf: false, selfMute: false });
  try {
    if (rejoin(channel.id) && (await postVoiceRoomNotice(session, channel, transcripts, locale, options))) {
      return "moved";
    }
    if (session.destroyed || session.room !== destination) return "failed";
    const originalChannel = channel.guild.channels.cache.get(origin.channelId);
    if (originalChannel?.type !== ChannelType.GuildVoice || !canOperateVoice(session.guildId)) {
      stopVoiceSession(session.guildId, session);
      return "failed";
    }

    changeVoiceRoom(session, origin.channelId, origin.diagnosticsEnabled);
    const restored = session.room;
    restored.rollbackFrom = channel.id;
    restored.diagnostics = originDiagnostics;
    originDiagnostics = undefined;
    if (rejoin(origin.channelId) && (await discloseEligibleVoiceRoom(session, originalChannel, locale))) {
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
  room.controller.abort();
  const diagnostics = room.diagnostics;
  room.diagnostics = undefined;
  if (diagnostics) void diagnostics.postReport();
}

function changeVoiceRoom(
  session: VoiceSession,
  channelId: string,
  diagnostics = session.room.diagnosticsEnabled,
): void {
  closeVoiceRoom(session.room);
  session.room = createVoiceRoom(channelId, diagnostics);
  resetRoomWork(session);
}

type VoiceDisclosureOptions = { attemptSignal: AbortSignal; canListen: () => boolean; joinTiming?: VoiceJoinTiming };

export async function discloseVoiceRoom(
  session: VoiceSession,
  channel: VoiceChannel,
  transcripts: boolean,
  locale: string,
  options?: VoiceDisclosureOptions,
): Promise<boolean> {
  const room = session.room;
  const disclosed = await postVoiceRoomNotice(session, channel, transcripts, locale, options);
  if (!disclosed && session.room === room) stopVoiceSession(session.guildId, session);
  return disclosed;
}

async function postVoiceRoomNotice(
  session: VoiceSession,
  channel: VoiceChannel,
  transcripts: boolean,
  locale: string,
  options?: VoiceDisclosureOptions,
): Promise<boolean> {
  const room = session.room;
  const { attemptSignal, canListen, joinTiming } = options ?? {};
  const signal = AbortSignal.any([
    room.controller.signal,
    AbortSignal.timeout(VOICE_CONNECT_MS),
    ...(attemptSignal ? [attemptSignal] : []),
  ]);
  const assertRoom = () => {
    signal.throwIfAborted();
    if (
      session.channelId !== channel.id ||
      room.channelId !== channel.id ||
      session.connection.state.status !== VoiceConnectionStatus.Ready ||
      !canOperateVoice(session.guildId) ||
      getVoiceRoomIssues(channel, null, transcripts, room.diagnosticsEnabled).length ||
      resolveBotSendBlock(channel, channel.guild.members.me) ||
      (canListen && !canListen())
    ) {
      throw new Error("Voice room is unavailable");
    }
  };
  let notice: Message | undefined;
  const unblock = () => room.confirmed.resolve();
  signal.addEventListener("abort", unblock, { once: true });
  try {
    signal.throwIfAborted();
    await room.confirmed.promise;
    await entersState(session.connection, VoiceConnectionStatus.Ready, signal);
    assertRoom();
    const listening = localizer(
      locale,
      transcripts ? "commands.voice.join.listening_visible" : "commands.voice.join.listening_hidden",
    );
    notice = await sendChannelMessageOnce(
      channel,
      {
        embeds: [
          createStandardEmbed(locale, {
            titleKey: "commands.voice.join.success_title",
            description: room.diagnosticsEnabled
              ? `${listening}\n\n${localizer(locale, "commands.voice.diagnostics.listening_notice")}`
              : listening,
            color: ColorCode.INFO,
          }),
        ],
        allowedMentions: { parse: [] },
      },
      assertRoom,
    );
    assertRoom();
    if (room.diagnosticsEnabled)
      room.diagnostics ??= new VoiceRoomDiagnostics(channel, locale, performance.now(), joinTiming);
    room.transcriptsDisclosed = transcripts;
    room.rollbackFrom = undefined;
    room.disclosed = true;
    updateEmptyRoomTimer(session, channel.guild);
    return true;
  } catch (error) {
    const interrupted = signal.aborted;
    if (notice) await notice.delete().catch(() => {});
    if (!interrupted) {
      log.warn("Voice listening notice failed", error, { metadata: { guildId: session.guildId, roomId: channel.id } });
    }
    return false;
  } finally {
    signal.removeEventListener("abort", unblock);
  }
}

export async function handleVoiceSessionState(client: Client, previous: VoiceState, next: VoiceState): Promise<void> {
  const session = sessions.get(next.guild.id);
  if (!session || session.client !== client) return;
  if (next.id !== client.user?.id) {
    if (previous.channelId === session.channelId && (next.channelId !== previous.channelId || next.serverMute)) {
      session.endpointer.discard(next.id);
      session.connection.receiver.subscriptions.get(next.id)?.destroy();
      if (session.pendingTurn?.userId === next.id) session.pendingTurn = null;
      if (session.activeTurn?.userId === next.id) session.activeTurn.controller.abort();
      session.onReceiveReset?.(next.id);
    }
    if (
      previous.channelId !== next.channelId &&
      (previous.channelId === session.room.channelId || next.channelId === session.room.channelId)
    ) {
      updateEmptyRoomTimer(session, next.guild);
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
    (await discloseEligibleVoiceRoom(session, next.channel, next.guild.preferredLocale))
  ) {
    return;
  }
  if (session.room === epoch) stopVoiceSession(session.guildId, session);
}

async function discloseEligibleVoiceRoom(
  session: VoiceSession,
  channel: VoiceChannel,
  locale: string,
): Promise<boolean> {
  const epoch = session.room;
  try {
    const main = (await personaRepository.loadAllForServer(session.guildId)).find((persona) => !persona.is_alter);
    if (epoch.controller.signal.aborted) return false;
    if (
      main?.persona_id &&
      main.config.voice_message_enabled &&
      main.config.thought_log_channel_disc_id !== channel.id
    ) {
      const access = await getCachedWhitelistStatus(session.guildId, channel.id);
      if (epoch.controller.signal.aborted) return false;
      if (
        (access.isTriggerAllowed || isAutochatOverrideChannel(main.config, channel.id)) &&
        isPersonaAllowedForTrigger(access, null, main.persona_id)
      ) {
        return await postVoiceRoomNotice(session, channel, main.config.voice_transcript_chat_mode ?? false, locale);
      }
    }
  } catch (error) {
    log.warn("Voice move eligibility check failed", error, { metadata: { guildId: session.guildId } });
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
  frames: AsyncIterable<Buffer>,
  signal?: AbortSignal,
): Promise<void> {
  if (session.destroyed || signal?.aborted) return Promise.resolve();

  const frameStream = Readable.from(frames, { objectMode: true });
  const resource = createAudioResource(frameStream, { inputType: StreamType.Opus });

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
  closeVoiceRoom(session.room);
  resetRoomWork(session);
  session.history = [];
  if (sessions.get(session.guildId) === session) {
    sessions.delete(session.guildId);
    const attempt = joinAttempts.get(session.guildId);
    if (attempt) {
      finishVoiceJoinAttempt(session.guildId, attempt);
      attempt.controller.abort();
    }
  }
  if (session.connection.state.status !== VoiceConnectionStatus.Destroyed)
    session.connection.destroy(!session.ownerSignal?.aborted);
}

function resetRoomWork(session: VoiceSession): void {
  const active = session.activeTurn;
  session.activeTurn = undefined;
  session.pendingTurn = null;
  active?.controller.abort();
  session.endpointer.reset();
  session.onReceiveReset?.();
  stopVoicePlayback(session);
  for (const stream of session.connection.receiver.subscriptions.values()) stream.destroy();
}

function stopVoicePlayback(session: VoiceSession): void {
  // The voice transport retains a prepared packet when the player stops, so overwrite it with silence.
  if (session.player.stop(true)) session.connection.prepareAudioPacket(OPUS_SILENCE_FRAME);
}

// The library emits start before routing the first packet, so lazy subscriptions do not lose that packet.
function attachReceiveWiring(session: VoiceSession): void {
  const { connection, client, endpointer } = session;
  const receiver = connection.receiver;
  const canReceive = (userId: string) => {
    const guild = client.guilds.cache.get(session.guildId);
    return (
      isVoiceRoomReady(session) &&
      userId !== client.user?.id &&
      guild?.voiceStates.cache.get(userId)?.channelId === session.channelId &&
      guild.members.cache.get(userId)?.user.bot === false
    );
  };

  receiver.speaking.on("start", (userId: string) => {
    if (!canReceive(userId)) return;
    if (!receiver.subscriptions.has(userId)) {
      const stream = receiver.subscribe(userId);
      stream.on("data", (frame: Buffer) => {
        if (!stream.destroyed && canReceive(userId)) endpointer.onPacket(userId, frame);
      });
      stream.on("error", (error: Error) => {
        log.warn(`Voice receive stream error in guild ${session.guildId} user ${userId}`, error);
      });
    }
  });

  receiver.speaking.on("end", (userId: string) => {
    if (!canReceive(userId)) return;
    endpointer.onSpeakingEnd(userId);
  });
}
