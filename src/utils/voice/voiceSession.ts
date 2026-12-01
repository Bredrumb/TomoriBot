import {
  AudioPlayerStatus,
  VoiceConnectionStatus,
  createAudioPlayer,
  createAudioResource,
  entersState,
  joinVoiceChannel,
  StreamType,
  type AudioPlayer,
  type VoiceConnection,
} from "@discordjs/voice";
import type { AnyThreadChannel, BaseGuildTextChannel, Client, VoiceBasedChannel } from "discord.js";
import { Readable } from "node:stream";
import { log } from "@/utils/misc/logger";
import type { SimplifiedMessageForContext } from "@/utils/text/context/types";
import { TurnEndpointer, type CommittedVoiceTurn } from "./turnEndpointer";

export type VoiceTurn = CommittedVoiceTurn | { userId: string; transcript: string; durationMs: 0 };

export interface VoiceSession {
  guildId: string;
  voiceChannelId: string;
  pairedChannelId: string;
  client: Client;
  connection: VoiceConnection;
  player: AudioPlayer;
  endpointer: TurnEndpointer;
  onTurn?: (turn: VoiceTurn) => void;
  busy: boolean;
  pendingTurn: VoiceTurn | null;
  turnSeq: number;
  history: SimplifiedMessageForContext[];
  destroyed: boolean;
}

const sessions = new Map<string, VoiceSession>();
const MAX_SESSION_HISTORY_MESSAGES = 48;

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

export async function startVoiceSession(params: {
  client: Client;
  voiceChannel: VoiceBasedChannel;
  pairedChannel: BaseGuildTextChannel | AnyThreadChannel | VoiceBasedChannel;
}): Promise<VoiceSession> {
  const { client, voiceChannel, pairedChannel } = params;
  const guildId = voiceChannel.guild.id;

  // A second /voice join is a deliberate re-join (moved channel, stuck session), so the
  // old session is replaced rather than reused.
  const existing = sessions.get(guildId);
  if (existing) {
    destroySession(existing);
  }

  const connection = joinVoiceChannel({
    channelId: voiceChannel.id,
    guildId,
    adapterCreator: voiceChannel.guild.voiceAdapterCreator,
  });

  const session: VoiceSession = {
    guildId,
    voiceChannelId: voiceChannel.id,
    pairedChannelId: pairedChannel.id,
    client,
    connection,
    player: createAudioPlayer(),
    endpointer: new TurnEndpointer({
      onCommit: (turn) => {
        session.onTurn?.(turn);
      },
    }),
    busy: false,
    pendingTurn: null,
    turnSeq: 0,
    history: [],
    destroyed: false,
  };
  sessions.set(guildId, session);

  connection.on("error", (error: Error) => {
    log.warn(`Voice connection error in guild ${guildId}`, error);
  });
  connection.on("stateChange", (_old, next) => {
    // Discord can tear down the connection independently, so end the session to let a later join start fresh.
    if (next.status === VoiceConnectionStatus.Destroyed && sessions.get(guildId) === session) {
      log.info(`Voice connection destroyed in guild ${guildId}, ending session`);
      destroySession(session);
    }
  });

  try {
    await entersState(connection, VoiceConnectionStatus.Ready, 30_000);
  } catch (error) {
    destroySession(session);
    throw error;
  }

  connection.subscribe(session.player);
  attachReceiveWiring(session);
  return session;
}

export function stopVoiceSession(guildId: string): boolean {
  const session = sessions.get(guildId);
  if (!session) return false;
  destroySession(session);
  return true;
}

export function playVoiceAudioFrames(session: VoiceSession, frames: AsyncIterable<Buffer>): Promise<void> {
  if (session.destroyed) return Promise.resolve();

  const source = frames[Symbol.asyncIterator]();
  let ended = false;
  const frameStream = new Readable({
    read() {
      void source.next().then(
        (next) => {
          if (ended) return;
          if (next.done) {
            ended = true;
            this.push(null);
            return;
          }
          this.push(next.value);
        },
        (error: unknown) => {
          if (ended) return;
          ended = true;
          this.destroy(error instanceof Error ? error : new Error(String(error)));
        },
      );
    },
  });
  const resource = createAudioResource(frameStream, { inputType: StreamType.Opus });

  return new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => {
      cleanup();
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
    const cleanup = () => {
      clearTimeout(timeout);
      session.player.removeListener(AudioPlayerStatus.Idle, onIdle);
      session.player.removeListener("error", onError);
    };
    // Pull frames only when the player asks so its 20 ms pacing remains the single playback clock.
    session.player.on(AudioPlayerStatus.Idle, onIdle);
    session.player.on("error", onError);
    session.player.play(resource);
  });
}

const PLAYBACK_TIMEOUT_MS = 10 * 60_000;

function destroySession(session: VoiceSession): void {
  if (session.destroyed) return;
  session.destroyed = true;
  session.history = [];
  session.endpointer.destroy();
  session.player.stop(true);
  if (sessions.get(session.guildId) === session) {
    sessions.delete(session.guildId);
  }
  session.connection.destroy();
}

// The library emits start before routing the first packet, so lazy subscriptions do not lose that packet.
function attachReceiveWiring(session: VoiceSession): void {
  const { connection, client, endpointer } = session;
  const receiver = connection.receiver;
  const selfId = client.user?.id;

  receiver.speaking.on("start", (userId: string) => {
    if (session.destroyed || userId === selfId) return;
    endpointer.onSpeakingStart(userId);
    if (!receiver.subscriptions.has(userId)) {
      const stream = receiver.subscribe(userId);
      stream.on("data", (frame: Buffer) => {
        if (!session.destroyed) endpointer.onPacket(userId, frame);
      });
      stream.on("error", (error: Error) => {
        log.warn(`Voice receive stream error in guild ${session.guildId} user ${userId}`, error);
      });
    }
  });

  receiver.speaking.on("end", (userId: string) => {
    if (session.destroyed || userId === selfId) return;
    endpointer.onSpeakingEnd(userId);
  });
}
