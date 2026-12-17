import type { VoiceChannel } from "discord.js";
import type { GeminiLiveStatus, GeminiLiveUsage } from "@/providers/google/geminiLive";
import { localizer } from "@/utils/text/localizer";
import { DISCORD_FRAME_MS } from "@/utils/voice/turnEndpointer";
import { postVoiceLatencyReport } from "@/utils/voice/voiceDiagnostics";

const MAX_ROWS = 100;
const INPUT_PCM_BYTES_PER_MS = (16_000 * Int16Array.BYTES_PER_ELEMENT) / 1_000;
const OUTPUT_PCM_BYTES_PER_MS = (24_000 * Int16Array.BYTES_PER_ELEMENT) / 1_000;

interface InputTiming {
  id: number;
  kind: "microphone" | "typed";
  start: number;
  lastPacket?: number;
  admitted?: number;
  firstUpload?: number;
  committed?: number;
  inputBytes: number;
  uploads: number;
}

export interface LiveReplyTiming {
  id: number;
  input?: InputTiming;
  firstAudio?: number;
  lastAudio?: number;
  firstDispatch?: number;
  localStop?: number;
  ping?: { ws?: number; udp?: number };
  generationEnd?: number;
  turnEnd?: number;
  interrupted?: number;
  waiting?: number;
  status?: GeminiLiveStatus;
  chunks: number;
  bytes: number;
  longestGap?: number;
  queuedFrames: number;
  dispatchedFrames: number;
}

function retain<T>(rows: T[], row: T) {
  if (rows.length === MAX_ROWS) rows.shift();
  rows.push(row);
  return row;
}

function elapsed(start?: number, end?: number) {
  return start === undefined || end === undefined ? undefined : end - start;
}

export class LiveVoiceDiagnostics {
  private inputs: InputTiming[] = [];
  private replies: LiveReplyTiming[] = [];
  private snapshots: { at: number; usage: GeminiLiveUsage }[] = [];
  private inputCount = 0;
  private replyCount = 0;
  private snapshotCount = 0;
  private nextInput?: InputTiming;
  private ambiguousInput = false;
  private continuing = false;
  activeReply?: LiveReplyTiming;
  private model?: string;
  private connectingAt?: number;
  private socketOpenAt?: number;
  private setupAt?: number;
  private shutdownNotice?: { at: number; remainingMs?: number };
  discordStart?: number;
  discordReady?: number;
  listeningAt?: number;

  constructor(
    private channel: VoiceChannel,
    private locale: string,
    private startedAt: number,
  ) {}

  setup(model: string, connectingAt: number, socketOpenAt: number) {
    if (this.setupAt !== undefined) return;
    this.model = model;
    this.connectingAt = connectingAt;
    this.socketOpenAt = socketOpenAt;
    this.setupAt = performance.now();
  }

  resetConversation(): void {
    this.nextInput = undefined;
    this.ambiguousInput = false;
    this.continuing = false;
    this.activeReply = undefined;
    this.shutdownNotice = undefined;
  }

  startInput(kind: InputTiming["kind"]): InputTiming {
    const start = performance.now();
    return retain(this.inputs, {
      id: ++this.inputCount,
      kind,
      start,
      lastPacket: kind === "microphone" ? start : undefined,
      inputBytes: 0,
      uploads: 0,
    });
  }

  commit(input: InputTiming) {
    input.committed = performance.now();
    this.ambiguousInput ||= !!this.nextInput || !!this.activeReply || this.continuing;
    this.nextInput = input;
  }

  private reply(): LiveReplyTiming {
    if (!this.activeReply) {
      this.activeReply = retain(this.replies, {
        id: ++this.replyCount,
        input: this.ambiguousInput ? undefined : this.nextInput,
        chunks: 0,
        bytes: 0,
        queuedFrames: 0,
        dispatchedFrames: 0,
      });
      this.nextInput = undefined;
      this.ambiguousInput = false;
    }
    return this.activeReply;
  }

  audio(bytes: number) {
    const reply = this.reply();
    const at = performance.now();
    reply.firstAudio ??= at;
    if (reply.lastAudio !== undefined) reply.longestGap = Math.max(reply.longestGap ?? 0, at - reply.lastAudio);
    reply.lastAudio = at;
    reply.chunks++;
    reply.bytes += bytes;
    return reply;
  }

  interrupted() {
    this.reply().interrupted ??= performance.now();
  }

  waitingForInput() {
    this.reply().waiting ??= performance.now();
  }

  generationComplete() {
    this.reply().generationEnd ??= performance.now();
  }

  turnComplete(status: GeminiLiveStatus) {
    const reply = this.reply();
    reply.turnEnd = performance.now();
    reply.status = status;
    this.activeReply = undefined;
    this.continuing = status === "IN_PROGRESS";
  }

  goAway(remainingMs?: number) {
    this.shutdownNotice = { at: performance.now(), remainingMs };
  }

  usage(usage: GeminiLiveUsage) {
    this.snapshotCount++;
    retain(this.snapshots, { at: performance.now(), usage });
  }

  postReport() {
    const t = (key: string, variables?: Record<string, string | number>) =>
      localizer(this.locale, `commands.voice.diagnostics.live.${key}`, variables);
    const offset = (at?: number) => elapsed(this.startedAt, at);
    const cell = (value?: number | string) => (typeof value === "number" ? Math.round(value) : (value ?? "-"));
    const row = (...values: (number | string | undefined)[]) => `| ${values.map(cell).join(" | ")} |`;
    const table = (key: string) => {
      const header = t(key);
      return [header, header.replace(/[^|]+/g, " --- ")];
    };
    const inputToDispatch = (r: LiveReplyTiming) => elapsed(r.input?.lastPacket ?? r.input?.start, r.firstDispatch);
    const session = (key: string, value?: number | string) => row(t(`session_rows.${key}`), value);
    const report = [
      `# ${t("title")}`,
      "",
      ...table("session"),
      session("model", this.model),
      session("preflight", offset(this.connectingAt)),
      session("socket", elapsed(this.connectingAt, this.socketOpenAt)),
      session("setup", elapsed(this.socketOpenAt, this.setupAt)),
      session("recheck", elapsed(this.setupAt, this.discordStart)),
      session("discord", elapsed(this.discordStart, this.discordReady)),
      session("notice", elapsed(this.discordReady, this.listeningAt)),
      session("ready", offset(this.listeningAt)),
    ];
    if (this.shutdownNotice) {
      report.push(
        session("go_away", offset(this.shutdownNotice.at)),
        session("go_away_remaining", this.shutdownNotice.remainingMs),
      );
    }
    report.push(
      session("inputs", this.inputCount),
      session("replies", this.replyCount),
      session("usage", this.snapshotCount),
      session("limit", MAX_ROWS),
      "",
      ...table("summary"),
    );
    const summary = (metric: string, values: (number | undefined)[]) => {
      const sorted = values.filter((v): v is number => v !== undefined && v >= 0).sort((a, b) => a - b);
      if (!sorted.length) return;
      report.push(
        row(
          t(metric),
          sorted.length,
          (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2,
          sorted[Math.ceil(sorted.length * 0.95) - 1],
        ),
      );
    };
    summary(
      "hold",
      this.inputs.map((i) => elapsed(i.lastPacket, i.committed)),
    );
    summary(
      "response",
      this.replies.map((r) => elapsed(r.input?.committed, r.firstAudio)),
    );
    summary(
      "playback",
      this.replies.map((r) => elapsed(r.firstAudio, r.firstDispatch)),
    );
    for (const kind of ["microphone", "typed"] as const) {
      summary(kind, this.replies.filter((r) => r.input?.kind === kind).map(inputToDispatch));
    }
    report.push("", ...table("inputs"));
    for (const i of this.inputs) {
      report.push(
        row(
          i.id,
          localizer(this.locale, `commands.voice.diagnostics.${i.kind}`),
          offset(i.start),
          elapsed(i.start, i.admitted),
          elapsed(i.start, i.firstUpload),
          i.uploads,
          i.inputBytes / INPUT_PCM_BYTES_PER_MS,
          elapsed(i.lastPacket, i.committed),
          offset(i.committed),
        ),
      );
    }
    report.push("", ...table("replies"));
    for (const r of this.replies) {
      report.push(
        row(
          r.id,
          r.input?.id,
          offset(r.firstAudio),
          elapsed(r.input?.committed, r.firstAudio),
          elapsed(r.firstAudio, r.firstDispatch),
          inputToDispatch(r),
          offset(r.generationEnd),
          offset(r.turnEnd),
          offset(r.interrupted),
          offset(r.waiting),
          r.status,
        ),
      );
    }
    report.push("", ...table("audio"));
    for (const r of this.replies) {
      report.push(
        row(
          r.id,
          r.chunks,
          r.bytes / OUTPUT_PCM_BYTES_PER_MS,
          r.longestGap,
          r.queuedFrames * DISCORD_FRAME_MS,
          r.dispatchedFrames * DISCORD_FRAME_MS,
          offset(r.localStop),
          elapsed(r.localStop, r.interrupted),
          r.ping?.udp,
          r.ping?.ws,
        ),
      );
    }
    report.push("", t("usage_note"), "", ...table("usage"));
    for (const { at, usage: u } of this.snapshots) {
      report.push(
        row(
          offset(at),
          u.promptTokenCount,
          u.responseTokenCount,
          u.cachedContentTokenCount,
          u.thoughtsTokenCount,
          u.totalTokenCount,
          u.promptTokensDetails?.audio,
          u.promptTokensDetails?.text,
          u.responseTokensDetails?.audio,
          u.responseTokensDetails?.text,
        ),
      );
    }
    return postVoiceLatencyReport(this.channel, report);
  }
}
