import { PermissionFlagsBits, type VoiceChannel } from "discord.js";
import { customEndpointModelName } from "@/utils/provider/customProviderUtils";
import { resolveBotSendBlock } from "@/utils/discord/botSendBlock";
import { sendChannelMessageOnce } from "@/utils/discord/webhook/singleAttemptMessage";
import { log, redactLogString } from "@/utils/misc/logger";
import { getProviderDisplayName, type ProviderDisplaySource } from "@/utils/provider/providerInfoRegistry";
import { speechProviderDisplaySource, type TranscriptionTarget } from "@/utils/provider/speechEndpointResolver";
import { escapeDiscordMarkdown } from "@/utils/text/discordMarkdown";
import { localizer } from "@/utils/text/localizer";
import type { VoiceTextOutcome } from "@/utils/voice/voiceSession";
import type { TurnHoldClass, TurnModelDecision } from "@/utils/voice/turnCompletion";

const MAX_REPORTED_TURNS = 100;
const MAX_REPORTED_SEGMENTS = 300;
const MAX_REPORTED_MODELS = 100;
const MAX_MODEL_LABEL_LENGTH = 160;
const HIGHLIGHT_METRICS = new Set([
  "mic_to_packet",
  "speech_to_packet",
  "typed_to_packet",
  "llm_first_text",
  "tts_first_audio",
]);

const VOICE_MODEL_STAGES = ["text", "stt", "tts", "turn"] as const;
type VoiceModelStage = (typeof VOICE_MODEL_STAGES)[number];
export type RecordVoiceModel = (stage: VoiceModelStage, provider: ProviderDisplaySource, model?: string | null) => void;
type VoiceModelUse = Parameters<RecordVoiceModel>;
type PerformanceUnit = "ms" | "tokens_per_second" | "characters_per_second" | "audio_seconds_per_second";

export interface VoiceJoinTiming {
  startedAt: number;
  warmupMs: number;
  connectingAt: number;
  sttSocketOpenMs: number;
  models: VoiceModelUse[];
}

export function recordVoiceTranscriptionModel(record: RecordVoiceModel, target: TranscriptionTarget): void {
  const model = target.kind === "hosted-model" ? target.model.codename : customEndpointModelName(target.endpoint);
  record("stt", speechProviderDisplaySource(target), model);
}

export interface VoiceTurnTiming {
  input: "mic" | "typed";
  inputAt: number;
  lastSpeechPacketAt?: number;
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
  modelDecision?: TurnModelDecision;
  speculativeSavedMs?: number;
  segmentContinuations?: number;
  replyContinuations?: number;
  toolCalls?: number;
  toolTimeMs?: number;
  waitClipsPlayed?: number;
  waitClipsSkipped?: number;
  sharedReply?: true;
  replyDoneAt?: number;
  outputTokens?: number;
  ttsCharacters?: number;
  ttsSynthesisMs?: number;
  voiceUdpPing?: number;
  voiceWsPing?: number;
}

export type ChannelLookRefusal =
  | "channel_not_found"
  | "similar_channels"
  | "speaker_no_permission"
  | "bot_no_permission"
  | "private_to_call"
  | "nothing_recent"
  | "no_cached_channel"
  | "blocked_channel"
  | "history_unavailable"
  | "unavailable";

export type ChannelLookOutcome =
  | { status: "complete"; images: number; videos: number }
  | { status: ChannelLookRefusal };

type VoiceReminderFallbackReason =
  | "cancelled"
  | "timeout"
  | "room_unavailable"
  | "persona_changed"
  | "room_empty"
  | "recipient_left"
  | "recipient_deafened"
  | "quota"
  | "refused"
  | "unheard"
  | "error"
  | "session_ended";

export interface VoiceSegmentTiming {
  audioMs: number;
  gapMs?: number;
  trailingSilenceFrames: number;
  turnModelResponseMs?: number;
  stt: { provider: ProviderDisplaySource; route: "batch" | "stream"; elapsedMs?: number; fallback?: true }[];
}

function reportLabel(value: string | null | undefined): string {
  if (!value || value.includes("://")) return "-";
  return redactLogString(value).replace(/\s+/g, " ").trim().slice(0, MAX_MODEL_LABEL_LENGTH) || "-";
}

function reportCell(value: string): string {
  return escapeDiscordMarkdown(value.replaceAll("<", "&lt;"));
}

function interval(from?: number, to?: number): number | undefined {
  return from === undefined || to === undefined ? undefined : to - from;
}

function ratePerSecond(amount?: number, durationMs?: number): number | undefined {
  return amount === undefined || durationMs === undefined || durationMs <= 0
    ? undefined
    : (amount * 1_000) / durationMs;
}

export class VoiceRoomDiagnostics {
  private readonly turns: VoiceTurnTiming[] = [];
  private readonly segments: VoiceSegmentTiming[] = [];
  private readonly models = new Map<string, [VoiceModelStage, string, string]>();
  private modelsOmitted = false;
  private omitted = 0;
  private omittedSegments = 0;
  private sttSocketOpenMs = 0;
  private readonly earlyBatch = { started: 0, discarded: 0 };
  private readonly speculative = new Map<TurnHoldClass, { started: number; discarded: number }>();
  private readonly sttSockets = new Set<{ openedAt: number }>();
  private readonly group = {
    direct: 0,
    followup: 0,
    undirected: 0,
    peer: 0,
    listen: 0,
    quiet: 0,
    declined: 0,
    dropped: 0,
  };
  private clipsPlayed = 0;
  private clipsLate = 0;
  private readonly reminders = { spoken: 0, fallback: 0, checkUp: 0, answered: 0, abandoned: 0 };
  private readonly reminderFallbacks = new Map<VoiceReminderFallbackReason, number>();
  private readonly channelLooks = { looks: 0, images: 0, videos: 0 };
  private readonly channelLookRefusals = new Map<ChannelLookRefusal, number>();
  private readonly textHandoffs = new Map<VoiceTextOutcome, number>();
  private readonly pendingTextHandoffs = new Set<Promise<void>>();

  constructor(
    private readonly channel: VoiceChannel,
    private readonly locale: string,
    private readonly readyAt: number,
    private readonly minimal: boolean,
    private readonly joinTiming?: VoiceJoinTiming,
    private readonly clipPreparation?: { requests: number; kept: number },
  ) {
    for (const model of joinTiming?.models ?? []) this.recordModel(...model);
  }

  readonly recordModel: RecordVoiceModel = (stage, provider, model) => {
    const entry: [VoiceModelStage, string, string] = [
      stage,
      reportLabel(getProviderDisplayName(provider, this.locale)),
      reportLabel(model),
    ];
    const key = JSON.stringify(entry);
    if (this.models.has(key)) return;
    if (this.models.size === MAX_REPORTED_MODELS) this.modelsOmitted = true;
    else this.models.set(key, entry);
  };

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

  recordSpeculativeStart(holdClass: TurnHoldClass): void {
    const counts = this.speculative.get(holdClass);
    if (counts) counts.started++;
    else this.speculative.set(holdClass, { started: 1, discarded: 0 });
  }

  trackEarlyBatch(resumed: AbortSignal): void {
    this.earlyBatch.started++;
    resumed.addEventListener("abort", () => this.earlyBatch.discarded++, { once: true });
  }

  recordSpeculativeDiscard(holdClass: TurnHoldClass): void {
    const counts = this.speculative.get(holdClass);
    if (counts) counts.discarded++;
  }

  recordGroupTurn(outcome: keyof VoiceRoomDiagnostics["group"]): void {
    this.group[outcome]++;
  }

  recordBackchannel(outcome: "played" | "late"): void {
    if (outcome === "played") this.clipsPlayed++;
    else this.clipsLate++;
  }

  recordReminder(outcome: keyof VoiceRoomDiagnostics["reminders"], reason?: VoiceReminderFallbackReason): void {
    this.reminders[outcome]++;
    if (reason) this.reminderFallbacks.set(reason, (this.reminderFallbacks.get(reason) ?? 0) + 1);
  }

  recordChannelLook(outcome: ChannelLookOutcome): void {
    this.channelLooks.looks++;
    if (outcome.status === "complete") {
      this.channelLooks.images += outcome.images;
      this.channelLooks.videos += outcome.videos;
    } else {
      this.channelLookRefusals.set(outcome.status, (this.channelLookRefusals.get(outcome.status) ?? 0) + 1);
    }
  }

  trackTextHandoff(outcome: Promise<VoiceTextOutcome>): void {
    const pending = outcome.then((result) => {
      this.textHandoffs.set(result, (this.textHandoffs.get(result) ?? 0) + 1);
      this.pendingTextHandoffs.delete(pending);
    });
    this.pendingTextHandoffs.add(pending);
  }

  trackSttSocket(): () => void {
    const socket = { openedAt: performance.now() };
    this.sttSockets.add(socket);
    return () => {
      if (this.sttSockets.delete(socket)) this.sttSocketOpenMs += performance.now() - socket.openedAt;
    };
  }

  private summarizePerformance() {
    const replies = this.turns.filter((turn) => !turn.sharedReply);
    const segments = this.segments;
    const metrics: [string, (number | undefined)[], PerformanceUnit?][] = [
      [
        "mic_to_packet",
        this.turns.filter(({ input }) => input === "mic").map((t) => interval(t.inputAt, t.firstPacketAt)),
      ],
      ["speech_to_packet", this.turns.map((t) => interval(t.lastSpeechPacketAt, t.firstPacketAt))],
      [
        "typed_to_packet",
        this.turns.filter(({ input }) => input === "typed").map((t) => interval(t.inputAt, t.firstPacketAt)),
      ],
      ["queue_wait", replies.map((t) => interval(t.queuedAt, t.startedAt))],
      ["stt_ready", this.turns.map((t) => interval(t.sttStartedAt, t.sttDoneAt))],
      [
        "stt_batch",
        segments.flatMap(({ stt }) => stt.filter(({ route }) => route === "batch").map(({ elapsedMs }) => elapsedMs)),
      ],
      [
        "stt_stream",
        segments.flatMap(({ stt }) => stt.filter(({ route }) => route === "stream").map(({ elapsedMs }) => elapsedMs)),
      ],
      ["turn_detector", segments.map(({ turnModelResponseMs }) => turnModelResponseMs)],
      ["llm_first_text", replies.map((t) => interval(t.replyStartedAt, t.firstReplyTextAt))],
      ["llm_first_phrase", replies.map((t) => interval(t.replyStartedAt, t.firstPhraseAt))],
      ["llm_done", replies.map((t) => interval(t.replyStartedAt, t.replyDoneAt))],
      ["tts_first_audio", replies.map((t) => interval(t.ttsStartedAt, t.firstTtsAudioAt))],
      ["tts_total", replies.map(({ ttsSynthesisMs }) => ttsSynthesisMs)],
      ["audio_to_packet", replies.map((t) => interval(t.firstTtsAudioAt, t.firstPacketAt))],
      ["voice_udp", replies.map(({ voiceUdpPing }) => voiceUdpPing)],
      ["voice_ws", replies.map(({ voiceWsPing }) => voiceWsPing)],
      [
        "llm_rate",
        replies.map((t) => ratePerSecond(t.outputTokens, interval(t.replyStartedAt, t.replyDoneAt))),
        "tokens_per_second",
      ],
      ["tts_rate", replies.map((t) => ratePerSecond(t.ttsCharacters, t.ttsSynthesisMs)), "characters_per_second"],
      [
        "stt_rate",
        segments.flatMap(({ audioMs, stt }) =>
          stt
            .filter(({ route }) => route === "batch")
            .map(({ elapsedMs }) => ratePerSecond(audioMs / 1_000, elapsedMs)),
        ),
        "audio_seconds_per_second",
      ],
    ];
    const round = (value: number) => Number(value.toFixed(2));
    return metrics.flatMap(([metric, values, unit = "ms"]) => {
      const samples = values.filter(
        (value): value is number => value !== undefined && Number.isFinite(value) && value >= 0,
      );
      if (!samples.length) return [];
      samples.sort((a, b) => a - b);
      const average = samples.reduce((total, value) => total + value, 0) / samples.length;
      const median = (samples[Math.floor((samples.length - 1) / 2)] + samples[Math.floor(samples.length / 2)]) / 2;
      const p95 = samples[Math.ceil(0.95 * samples.length) - 1];
      return [
        {
          metric,
          label: localizer(this.locale, `commands.voice.diagnostics.metric.${metric}`),
          unit: localizer(this.locale, `commands.voice.diagnostics.metric_unit.${unit}`),
          average: round(average),
          median: round(median),
          p95: round(p95),
          samples: samples.length,
        },
      ];
    });
  }

  async postReport(): Promise<void> {
    if (this.pendingTextHandoffs.size) await Promise.all(this.pendingTextHandoffs);
    const { channel, locale, joinTiming, readyAt, turns, omitted } = this;
    const ms = (value: number | undefined) => (value === undefined ? "-" : String(Math.round(value)));
    const formatReasons = (
      group: "reminder_reason" | "channel_look_reason" | "text_handoff_reason",
      counts: Iterable<readonly [string, number]>,
    ) =>
      [...counts]
        .map(([reason, count]) => `${localizer(locale, `commands.voice.diagnostics.${group}.${reason}`)} (${count})`)
        .join(", ");
    const report = [`# ${localizer(locale, "commands.voice.diagnostics.title")}`, ""];
    const performanceSummary = this.summarizePerformance();
    const highlights = performanceSummary.filter(({ metric }) => HIGHLIGHT_METRICS.has(metric));
    if (highlights.length) {
      const primary =
        highlights.find(({ metric }) => metric === "mic_to_packet") ??
        highlights.find(({ metric }) => metric === "typed_to_packet");
      report.push(
        `## ${localizer(locale, "commands.voice.diagnostics.highlights_heading")}`,
        "",
        localizer(locale, "commands.voice.diagnostics.highlights_header"),
        "| --- | ---: | ---: | ---: |",
        ...highlights.map(
          ({ metric, label, average, p95, samples }) =>
            `| ${metric === primary?.metric ? `**${label}**` : label} | ${average} | ${p95} | ${samples} |`,
        ),
        "",
      );
    }
    report.push(`## ${localizer(locale, "commands.voice.diagnostics.models_heading")}`, "");
    if (this.models.size) {
      report.push(localizer(locale, "commands.voice.diagnostics.models_header"), "| --- | --- | --- |");
      for (const stage of VOICE_MODEL_STAGES) {
        for (const [modelStage, provider, model] of this.models.values()) {
          if (modelStage !== stage) continue;
          const role = localizer(locale, `commands.voice.diagnostics.model_stage.${stage}`);
          report.push(`| ${role} | ${reportCell(provider)} | ${reportCell(model)} |`);
        }
      }
    } else {
      report.push(`- ${localizer(locale, "commands.voice.diagnostics.no_models")}`);
    }
    report.push("", `## ${localizer(locale, "commands.voice.diagnostics.performance_heading")}`, "");
    if (performanceSummary.length) {
      report.push(
        localizer(locale, "commands.voice.diagnostics.performance_header"),
        "| --- | --- | ---: | ---: | ---: | ---: |",
        ...performanceSummary.map(
          ({ label, unit, average, median, p95, samples }) =>
            `| ${label} | ${unit} | ${average} | ${median} | ${p95} | ${samples} |`,
        ),
        "",
      );
    }
    report.push(
      `- ${localizer(locale, this.minimal ? "commands.voice.diagnostics.minimal_on" : "commands.voice.diagnostics.minimal_off")}`,
    );
    if (joinTiming) {
      report.push(
        `- ${localizer(locale, "commands.voice.diagnostics.join_ready_summary", {
          ready: ms(readyAt - joinTiming.startedAt),
          warmup: ms(joinTiming.warmupMs),
          connect: ms(readyAt - joinTiming.connectingAt),
        })}`,
      );
    }
    report.push(
      "",
      `## ${localizer(locale, "commands.voice.diagnostics.turns_heading")}`,
      "",
      `- ${localizer(locale, "commands.voice.diagnostics.turn_summary", { turns: turns.length, omitted })}`,
      "",
      `${localizer(locale, "commands.voice.diagnostics.table_header")} ${localizer(locale, "commands.voice.diagnostics.speculative_saved_column")} | ${localizer(locale, "commands.voice.diagnostics.tools_columns")} | ${localizer(locale, "commands.voice.diagnostics.metric.speech_to_packet")} (${localizer(locale, "commands.voice.diagnostics.metric_unit.ms")}) |`,
      "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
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
        `| ${[index + omitted + 1, input, ...offsets, holdClass, ms(turn.segmentContinuations), ms(turn.replyContinuations), ms(turn.speculativeSavedMs), turn.toolCalls ?? 0, ms(turn.toolTimeMs), turn.waitClipsPlayed ?? 0, turn.waitClipsSkipped ?? 0, ms(interval(turn.lastSpeechPacketAt, turn.firstPacketAt))].join(" | ")} |`,
      );
    }

    const now = performance.now();
    const socketOpenMs =
      this.sttSocketOpenMs +
      (joinTiming?.sttSocketOpenMs ?? 0) +
      [...this.sttSockets].reduce((total, socket) => total + now - socket.openedAt, 0);
    const complete = turns.filter((turn) => turn.modelDecision === "complete").length;
    const incomplete = turns.filter((turn) => turn.modelDecision === "incomplete").length;
    const hasTurnModelTimings = this.segments.some((segment) => segment.turnModelResponseMs !== undefined);
    report.push("", `## ${localizer(locale, "commands.voice.diagnostics.activity_heading")}`, "");
    if (Object.values(this.group).some(Boolean)) {
      report.push(`- ${localizer(locale, "commands.voice.diagnostics.group_summary", this.group)}`);
    }
    if (this.earlyBatch.started) {
      report.push(`- ${localizer(locale, "commands.voice.diagnostics.early_batch_summary", this.earlyBatch)}`);
    }
    if (hasTurnModelTimings || complete || incomplete) {
      report.push(`- ${localizer(locale, "commands.voice.diagnostics.turn_model_summary", { complete, incomplete })}`);
    }
    if (this.speculative.size) {
      for (const [holdClass, counts] of this.speculative) {
        report.push(
          `- ${localizer(locale, "commands.voice.diagnostics.speculative_summary", {
            hold: localizer(locale, `commands.voice.diagnostics.hold_${holdClass}`),
            ...counts,
          })}`,
        );
      }
    }
    if (this.clipPreparation?.requests) {
      report.push(
        `- ${localizer(locale, "commands.voice.diagnostics.backchannel_summary", {
          ...this.clipPreparation,
          played: this.clipsPlayed,
          late: this.clipsLate,
        })}`,
      );
    }
    if (Object.values(this.reminders).some(Boolean)) {
      report.push(`- ${localizer(locale, "commands.voice.diagnostics.reminder_summary", this.reminders)}`);
      if (this.reminderFallbacks.size) {
        const reasons = formatReasons("reminder_reason", this.reminderFallbacks);
        report.push(`  - ${localizer(locale, "commands.voice.diagnostics.reminder_fallbacks", { reasons })}`);
      }
    }
    if (this.channelLooks.looks) {
      report.push(`- ${localizer(locale, "commands.voice.diagnostics.channel_looks", this.channelLooks)}`);
      if (this.channelLookRefusals.size) {
        const reasons = formatReasons("channel_look_reason", this.channelLookRefusals);
        report.push(`  - ${localizer(locale, "commands.voice.diagnostics.channel_look_refusals", { reasons })}`);
      }
    }
    if (this.textHandoffs.size) {
      const handled = this.textHandoffs.get("handled") ?? 0;
      const fallbacks = [...this.textHandoffs].filter(([outcome]) => outcome !== "handled");
      report.push(`- ${localizer(locale, "commands.voice.diagnostics.text_handoffs", { handled })}`);
      if (fallbacks.length) {
        const reasons = formatReasons("text_handoff_reason", fallbacks);
        report.push(`  - ${localizer(locale, "commands.voice.diagnostics.text_handoff_fallbacks", { reasons })}`);
      }
    }
    report.push(
      `- ${localizer(locale, "commands.voice.diagnostics.stt_socket_time", { time: ms(socketOpenMs) })}`,
      "",
      `## ${localizer(locale, "commands.voice.diagnostics.segments_heading")}`,
      "",
      `- ${localizer(locale, "commands.voice.diagnostics.segment_summary", {
        segments: this.segments.length,
        omitted: this.omittedSegments,
      })}`,
      "",
      localizer(
        locale,
        hasTurnModelTimings
          ? "commands.voice.diagnostics.segment_table_header_with_model"
          : "commands.voice.diagnostics.segment_table_header",
      ),
      hasTurnModelTimings ? "| --- | --- | --- | --- |" : "| --- | --- | --- |",
    );
    for (const { gapMs, trailingSilenceFrames, stt, turnModelResponseMs } of this.segments) {
      const attempts = stt
        .map(({ provider, elapsedMs, route, fallback }) =>
          localizer(
            locale,
            fallback ? "commands.voice.diagnostics.stt_stream_fallback" : `commands.voice.diagnostics.stt_${route}`,
            {
              provider: reportCell(reportLabel(getProviderDisplayName(provider, locale))),
              time: ms(elapsedMs),
            },
          ),
        )
        .join(", ");
      const cells = [ms(gapMs), trailingSilenceFrames, attempts || "-"];
      if (hasTurnModelTimings) cells.push(ms(turnModelResponseMs));
      report.push(`| ${cells.join(" | ")} |`);
    }
    report.push(
      "",
      `## ${localizer(locale, "commands.voice.diagnostics.notes_heading")}`,
      "",
      ...[
        "commands.voice.diagnostics.timing_origin",
        "commands.voice.diagnostics.timing_playback",
        "commands.voice.diagnostics.timing_ttft",
        "commands.voice.diagnostics.timing_throughput",
        "commands.voice.diagnostics.timing_network",
        "commands.voice.diagnostics.timing_model_names",
      ].map((key) => `- ${localizer(locale, key)}`),
    );
    if (this.modelsOmitted) report.push(`- ${localizer(locale, "commands.voice.diagnostics.models_omitted")}`);

    await postVoiceLatencyReport(channel, report);
  }
}

export async function postVoiceLatencyReport(channel: VoiceChannel, report: string[]) {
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
