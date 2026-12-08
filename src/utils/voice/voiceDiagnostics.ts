import { PermissionFlagsBits, type VoiceChannel } from "discord.js";
import { resolveBotSendBlock } from "@/utils/discord/botSendBlock";
import { sendChannelMessageOnce } from "@/utils/discord/webhook/singleAttemptMessage";
import { log } from "@/utils/misc/logger";
import { localizer } from "@/utils/text/localizer";
import type { TurnHoldClass } from "@/utils/voice/turnCompletion";

const MAX_REPORTED_TURNS = 100;
const MAX_REPORTED_SEGMENTS = 300;

export interface VoiceJoinTiming {
  startedAt: number;
  warmupMs: number;
  connectingAt: number;
  sttSocketOpenMs: number;
}

export interface VoiceTurnTiming {
  input: "mic" | "typed";
  inputAt: number;
  queuedAt: number;
  startedAt: number;
  sttStartedAt?: number;
  sttDoneAt?: number;
  replyStartedAt?: number;
  firstReplyTextAt?: number;
  firstPhraseAt?: number;
  ttsStartedAt?: number;
  firstTtsAudioAt?: number;
  firstPacketAt?: number;
  holdClass?: TurnHoldClass;
  segmentContinuations?: number;
  replyContinuations?: number;
}

export interface VoiceSegmentTiming {
  gapMs?: number;
  trailingSilenceFrames: number;
  stt: { provider: string; route: "batch" | "stream"; elapsedMs?: number; fallback?: true }[];
}

export class VoiceRoomDiagnostics {
  private readonly turns: VoiceTurnTiming[] = [];
  private readonly segments: VoiceSegmentTiming[] = [];
  private omitted = 0;
  private omittedSegments = 0;
  private sttSocketOpenMs = 0;
  private readonly sttSockets = new Set<{ openedAt: number }>();

  constructor(
    private readonly channel: VoiceChannel,
    private readonly locale: string,
    private readonly readyAt: number,
    private readonly joinTiming?: VoiceJoinTiming,
  ) {}

  record(turn: VoiceTurnTiming): void {
    if (this.turns.length === MAX_REPORTED_TURNS) {
      this.turns.shift();
      this.omitted++;
    }
    this.turns.push(turn);
  }

  recordSegment(segment: VoiceSegmentTiming): void {
    if (this.segments.length === MAX_REPORTED_SEGMENTS) {
      this.segments.shift();
      this.omittedSegments++;
    }
    this.segments.push(segment);
  }

  trackSttSocket(): () => void {
    const socket = { openedAt: performance.now() };
    this.sttSockets.add(socket);
    return () => {
      if (this.sttSockets.delete(socket)) this.sttSocketOpenMs += performance.now() - socket.openedAt;
    };
  }

  async postReport(): Promise<void> {
    const { channel, locale, joinTiming, readyAt, turns, omitted } = this;
    const ms = (value: number | undefined) => (value === undefined ? "-" : String(Math.round(value)));
    const report = [
      `# ${localizer(locale, "commands.voice.diagnostics.title")}`,
      "",
      localizer(locale, "commands.voice.diagnostics.timing_basis"),
      "",
    ];
    if (joinTiming) {
      report.push(
        localizer(locale, "commands.voice.diagnostics.join_summary", {
          ready: ms(readyAt - joinTiming.startedAt),
          warmup: ms(joinTiming.warmupMs),
          connect: ms(readyAt - joinTiming.connectingAt),
        }),
        "",
      );
    }
    report.push(
      localizer(locale, "commands.voice.diagnostics.turn_summary", { turns: turns.length, omitted }),
      "",
      localizer(locale, "commands.voice.diagnostics.table_header"),
      "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    );
    for (const [index, turn] of turns.entries()) {
      const input =
        turn.input === "mic"
          ? localizer(locale, "commands.voice.diagnostics.microphone")
          : localizer(locale, "commands.voice.diagnostics.typed");
      const offsets = [
        turn.queuedAt,
        turn.startedAt,
        turn.sttStartedAt,
        turn.sttDoneAt,
        turn.replyStartedAt,
        turn.firstReplyTextAt,
        turn.firstPhraseAt,
        turn.ttsStartedAt,
        turn.firstTtsAudioAt,
        turn.firstPacketAt,
      ].map((at) => ms(at === undefined ? undefined : at - turn.inputAt));
      const holdClass = turn.holdClass ? localizer(locale, `commands.voice.diagnostics.hold_${turn.holdClass}`) : "-";
      report.push(
        `| ${[index + omitted + 1, input, ...offsets, holdClass, ms(turn.segmentContinuations), ms(turn.replyContinuations)].join(" | ")} |`,
      );
    }

    const now = performance.now();
    const socketOpenMs =
      this.sttSocketOpenMs +
      (joinTiming?.sttSocketOpenMs ?? 0) +
      [...this.sttSockets].reduce((total, socket) => total + now - socket.openedAt, 0);
    report.push(
      "",
      localizer(locale, "commands.voice.diagnostics.stt_socket_time", { time: ms(socketOpenMs) }),
      "",
      localizer(locale, "commands.voice.diagnostics.segment_summary", {
        segments: this.segments.length,
        omitted: this.omittedSegments,
      }),
      "",
      localizer(locale, "commands.voice.diagnostics.segment_table_header"),
      "| --- | --- | --- |",
    );
    for (const { gapMs, trailingSilenceFrames, stt } of this.segments) {
      const attempts = stt
        .map(({ provider, elapsedMs, route, fallback }) =>
          localizer(
            locale,
            fallback ? "commands.voice.diagnostics.stt_stream_fallback" : `commands.voice.diagnostics.stt_${route}`,
            {
              provider,
              time: ms(elapsedMs),
            },
          ),
        )
        .join(", ");
      report.push(`| ${ms(gapMs)} | ${trailingSilenceFrames} | ${attempts || "-"} |`);
    }

    try {
      await sendChannelMessageOnce(
        channel,
        {
          files: [{ attachment: Buffer.from(`${report.join("\n")}\n`), name: "voice-latency.md" }],
          allowedMentions: { parse: [] },
        },
        () => {
          const bot = channel.guild.members.me;
          if (
            !bot ||
            !channel.permissionsFor(bot).has(PermissionFlagsBits.AttachFiles) ||
            resolveBotSendBlock(channel, bot)
          ) {
            throw new Error("Voice channel cannot receive a diagnostics attachment");
          }
        },
      );
    } catch (error) {
      log.warn("Voice diagnostics report could not be posted", error, {
        metadata: { guildId: channel.guildId, channelId: channel.id },
      });
    }
  }
}
