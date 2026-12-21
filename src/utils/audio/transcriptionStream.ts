import { z } from "zod";
import { createOpenAIRealtimeProtocol } from "@/providers/custom/styles/transcriptionOpenAIRealtime";
import { createGoogleSpeechLiveProtocol } from "@/providers/google/googleSpeechLive";
import { createElevenLabsSttProtocol } from "@/utils/audio/elevenLabsSttStream";
import type { AudioBufferTranscriptionResult } from "@/utils/audio/audioAttachmentTranscription";
import { redactProviderDetail, reportProviderFailure } from "@/utils/provider/providerErrorMetrics";
import type { TranscriptionTarget } from "@/utils/provider/speechEndpointResolver";
import { recordSpeechRequest } from "@/utils/stats/speechMetrics";

const STREAM_SETUP_TIMEOUT_MS = 3_000;
const STREAM_FINAL_TIMEOUT_MS = 1_000;
const STREAM_IDLE_CLOSE_MS = 10_000;
const STREAM_SOCKET_AGE_MS = 9 * 60_000;
const STREAM_FAILURE_LIMIT = 2;
const MAX_STREAM_MESSAGE_BYTES = 1024 * 1024;

interface StreamFailure {
  detail: string;
  status?: number;
  expected?: boolean;
}

export type StreamEvent =
  | { type: "ready" }
  | { type: "committed"; itemId: string }
  | { type: "final"; itemId?: string; result: AudioBufferTranscriptionResult }
  | { type: "failure"; failure: StreamFailure };

interface StreamSocketRequest {
  url: URL;
  options: { headers: Record<string, string>; tls?: { serverName: string } };
}

type BunWebSocket = new (url: URL, options: StreamSocketRequest["options"]) => WebSocket;

export interface TranscriptionProtocol {
  sampleRate: 16_000 | 24_000;
  request: () => StreamSocketRequest | Promise<StreamSocketRequest>;
  setup?: object;
  activityStart?: object;
  audio: (pcm: Buffer, commit: boolean) => object[];
  read: (message: Record<string, unknown>) => StreamEvent | undefined;
  usesItemIds?: boolean;
  maxAudioBytes?: number;
}

export interface StreamFinal {
  result: AudioBufferTranscriptionResult;
  commitToFinalMs: number;
}

export interface StreamSegment {
  append: (pcm: Buffer) => void;
  commit: (pcm: Buffer) => void;
  final: Promise<StreamFinal | undefined>;
  cancel: () => void;
}

type StreamContext = { serverId: number; userId?: number };

interface PendingSegment {
  final: PromiseWithResolvers<StreamFinal | undefined>;
  audioBytes: number;
  committedAt?: number;
  itemId?: string;
  timer?: ReturnType<typeof setTimeout>;
}

const streamMessage = z.record(z.string(), z.unknown());

function readMessage(data: unknown) {
  const raw = typeof data === "string" ? data : data instanceof ArrayBuffer ? Buffer.from(data) : undefined;
  if (!raw || Buffer.byteLength(raw) > MAX_STREAM_MESSAGE_BYTES) throw new Error("Invalid realtime message size");
  return streamMessage.parse(JSON.parse(raw.toString()));
}

function protocolFor(target: TranscriptionTarget): TranscriptionProtocol | undefined {
  if (target.kind === "custom-endpoint") {
    if (target.endpoint.api_style === "openai-compatible-transcription") {
      return createOpenAIRealtimeProtocol(target.endpoint, target.apiKey);
    }
    return;
  }
  const { model, apiKey } = target;
  if (model.provider === "elevenlabs") return createElevenLabsSttProtocol(model.codename, apiKey);
  if (model.provider === "google") return createGoogleSpeechLiveProtocol(model.codename, apiKey);
}

function routeKey(target: TranscriptionTarget): string {
  return target.kind === "custom-endpoint"
    ? `custom:${target.endpoint.custom_endpoint_id}`
    : `${target.model.provider}:${target.model.codename}`;
}

function reportFailure(target: TranscriptionTarget, context: StreamContext, failure: StreamFailure): void {
  const { status } = failure;
  void reportProviderFailure({
    ...context,
    summary: "Realtime transcription failed",
    errorType: "RealtimeTranscriptionFailed",
    error: undefined,
    detail: redactProviderDetail(failure.detail, target.apiKey).slice(0, 2000),
    expected: failure.expected ?? (status !== undefined && status >= 300 && status < 500),
    dimensions: {
      provider: target.kind === "custom-endpoint" ? target.endpoint.api_style : target.model.provider,
      ...(status === undefined ? {} : { providerStatus: status }),
    },
    redactValues: [target.apiKey],
  });
}

class TranscriptionSession {
  readonly ready = Promise.withResolvers<boolean>();
  private readonly pending = new Set<PendingSegment>();
  private readonly awaitingItemId: PendingSegment[] = [];
  private readonly byItemId = new Map<string, PendingSegment>();
  private drained = Promise.withResolvers<void>();
  private written = Promise.withResolvers<void>();
  private socket?: WebSocket;
  private openedAt?: number;
  private idleTimer?: ReturnType<typeof setTimeout>;
  private setupTimer: ReturnType<typeof setTimeout>;
  private active?: PendingSegment;
  private onClose?: () => void;
  closed = false;

  constructor(
    readonly protocol: TranscriptionProtocol,
    private readonly signal: AbortSignal,
    private readonly onFailure: (failure: StreamFailure) => void,
    private readonly onOpen?: () => () => void,
  ) {
    this.setupTimer = setTimeout(
      () => this.fail({ detail: "Realtime session setup timed out", expected: true }),
      STREAM_SETUP_TIMEOUT_MS,
    );
    signal.addEventListener("abort", this.close, { once: true });
    if (signal.aborted) this.close();
    else void this.connect();
  }

  get expired(): boolean {
    return this.openedAt !== undefined && performance.now() - this.openedAt >= STREAM_SOCKET_AGE_MS;
  }

  get busy(): boolean {
    return this.pending.size > 0;
  }

  async begin(canSend: () => Promise<boolean>): Promise<StreamSegment | undefined> {
    if (!(await this.ready.promise)) return;
    const blocked = () => (this.protocol.usesItemIds ? this.active !== undefined : this.busy);
    do {
      while (!this.closed && blocked()) {
        await (this.protocol.usesItemIds ? this.written.promise : this.drained.promise);
      }
      if (this.closed || this.expired || !(await canSend()) || this.closed || this.expired) return;
    } while (blocked());
    clearTimeout(this.idleTimer);
    const pending: PendingSegment = { final: Promise.withResolvers(), audioBytes: 0 };
    this.pending.add(pending);
    this.active = pending;
    if (this.protocol.activityStart) this.send(this.protocol.activityStart);
    return {
      append: (pcm) => this.writeAudio(pending, pcm, false),
      commit: (pcm) => this.writeAudio(pending, pcm, true),
      final: pending.final.promise,
      cancel: this.close,
    };
  }

  readonly close = (): void => {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.setupTimer);
    clearTimeout(this.idleTimer);
    this.signal.removeEventListener("abort", this.close);
    this.ready.resolve(false);
    this.active = undefined;
    for (const pending of this.pending) {
      clearTimeout(pending.timer);
      pending.final.resolve(undefined);
    }
    this.pending.clear();
    this.awaitingItemId.length = 0;
    this.byItemId.clear();
    this.drained.resolve();
    this.written.resolve();
    this.socket?.close();
    this.onClose?.();
  };

  private async connect(): Promise<void> {
    try {
      const { url, options } = await this.protocol.request();
      if (this.closed) return;
      const socket = new (WebSocket as unknown as BunWebSocket)(url, options);
      this.socket = socket;
      socket.binaryType = "arraybuffer";
      socket.addEventListener("open", () => {
        if (this.closed) return;
        this.openedAt = performance.now();
        this.onClose = this.onOpen?.();
        if (this.protocol.setup) this.send(this.protocol.setup);
      });
      socket.addEventListener("message", ({ data }) => {
        if (this.closed) return;
        try {
          const event = this.protocol.read(readMessage(data));
          if (event) this.receive(event);
        } catch {
          this.fail({ detail: "Malformed realtime transcription event" });
        }
      });
      socket.addEventListener("error", (event) => {
        const detail = event instanceof ErrorEvent ? event.message : "WebSocket connection failed";
        // Extract the upgrade status from the error text because Bun exposes no response object.
        const status = /Expected 101 status code:\s*(\d{3})/.exec(detail)?.[1];
        this.fail({
          detail: detail.replaceAll(url.toString(), "[endpoint]"),
          status: status ? Number(status) : undefined,
        });
      });
      socket.addEventListener("close", ({ code, reason }) => {
        this.fail({
          detail: `WebSocket closed (${code}) ${reason}`,
          expected:
            [1000, 1008, 1013].includes(code) ||
            /\b(?:rate limit|quota|concurrency|resource exhausted)\b/i.test(reason),
        });
      });
    } catch (error) {
      this.fail({ detail: error instanceof Error ? error.message : String(error) });
    }
  }

  private fail(failure: StreamFailure): void {
    if (this.closed) return;
    this.close();
    this.onFailure(failure);
  }

  private send(message: object): void {
    if (this.closed) return;
    try {
      this.socket?.send(JSON.stringify(message));
    } catch (error) {
      this.fail({ detail: error instanceof Error ? error.message : String(error) });
    }
  }

  private writeAudio(pending: PendingSegment, pcm: Buffer, commit: boolean): void {
    if (this.closed || this.active !== pending) return;
    pending.audioBytes += pcm.byteLength;
    if (pending.audioBytes > (this.protocol.maxAudioBytes ?? Infinity) || (commit && !pending.audioBytes)) {
      this.close();
      return;
    }
    if (commit) {
      this.active = undefined;
      this.written.resolve();
      this.written = Promise.withResolvers();
      pending.committedAt = performance.now();
      if (this.protocol.usesItemIds) this.awaitingItemId.push(pending);
      pending.timer = setTimeout(
        () => this.fail({ detail: "Realtime final transcript timed out", expected: true }),
        STREAM_FINAL_TIMEOUT_MS,
      );
    }
    for (const message of this.protocol.audio(pcm, commit)) this.send(message);
  }

  private receive(event: StreamEvent): void {
    if (event.type === "failure") {
      this.fail(event.failure);
    } else if (event.type === "ready") {
      clearTimeout(this.setupTimer);
      if (this.idleTimer === undefined) this.idleTimer = setTimeout(this.close, STREAM_IDLE_CLOSE_MS);
      this.ready.resolve(true);
    } else if (event.type === "committed") {
      const pending = this.awaitingItemId.shift();
      if (!pending || this.byItemId.has(event.itemId)) {
        this.fail({ detail: "Unexpected realtime audio commit acknowledgement" });
        return;
      }
      pending.itemId = event.itemId;
      this.byItemId.set(event.itemId, pending);
    } else {
      const pending = event.itemId ? this.byItemId.get(event.itemId) : this.pending.values().next().value;
      if (pending?.committedAt === undefined) return;
      clearTimeout(pending.timer);
      if (pending.itemId) this.byItemId.delete(pending.itemId);
      this.pending.delete(pending);
      pending.final.resolve({ result: event.result, commitToFinalMs: performance.now() - pending.committedAt });
      if (!this.pending.size) {
        this.drained.resolve();
        this.drained = Promise.withResolvers();
        this.idleTimer = setTimeout(this.close, STREAM_IDLE_CLOSE_MS);
      }
    }
  }
}

export interface TranscriptionProbe {
  batchOnlyRoutes: Set<string>;
  socketOpenMs: number;
}

export async function probeTranscriptionStream(
  target: TranscriptionTarget,
  context: StreamContext,
  signal: AbortSignal,
  probe: TranscriptionProbe,
  onAttempt?: () => void,
): Promise<void> {
  const protocol = protocolFor(target);
  if (!protocol || signal.aborted) return;
  onAttempt?.();
  const onOpen = () => {
    const openedAt = performance.now();
    return () => {
      probe.socketOpenMs += performance.now() - openedAt;
    };
  };
  const session = new TranscriptionSession(
    protocol,
    signal,
    (failure) => {
      if (target.kind === "custom-endpoint") probe.batchOnlyRoutes.add(routeKey(target));
      reportFailure(target, context, failure);
    },
    onOpen,
  );
  await session.ready.promise;
  session.close();
}

export class TranscriptionStreams {
  private readonly speakers = new Map<string, { target: TranscriptionTarget; session: TranscriptionSession }>();
  private readonly failures = new Map<string, number>();
  private readonly batchOnlyRoutes = new Set<string>();

  applyProbe(probe: TranscriptionProbe): void {
    for (const route of probe.batchOnlyRoutes) this.disable(route);
  }

  async begin(
    speaker: string,
    target: TranscriptionTarget,
    context: StreamContext,
    signal: AbortSignal,
    canSend: () => Promise<boolean>,
    diagnostics?: { onAttempt: () => void; onOpen: () => () => void },
  ): Promise<{ segment: StreamSegment; sampleRate: TranscriptionProtocol["sampleRate"] } | null | undefined> {
    const protocol = protocolFor(target);
    if (!protocol || signal.aborted || this.batchOnlyRoutes.has(routeKey(target))) return;
    const key = routeKey(target);
    let entry = this.speakers.get(speaker);
    if (entry && (entry.session.expired || !Bun.deepEquals(entry.target, target))) {
      if (entry.session.busy) return;
      entry.session.close();
    }
    if (!entry || entry.session.closed) {
      diagnostics?.onAttempt();
      const session = new TranscriptionSession(
        protocol,
        signal,
        (failure) => {
          const count = (this.failures.get(key) ?? 0) + 1;
          this.failures.set(key, count);
          if (count >= STREAM_FAILURE_LIMIT) this.disable(key);
          reportFailure(target, context, failure);
        },
        diagnostics?.onOpen,
      );
      entry = { target, session };
      this.speakers.set(speaker, entry);
    }
    const segment = await entry.session.begin(canSend);
    if (!segment) return null;
    void segment.final.then((final) => {
      if (final) recordSpeechRequest("speech_transcribed", "voice_call", target, context);
    });
    return { segment, sampleRate: protocol.sampleRate };
  }

  close(speaker?: string): void {
    for (const [id, { session }] of this.speakers) {
      if (speaker !== undefined && speaker !== id) continue;
      session.close();
      this.speakers.delete(id);
    }
  }

  private disable(route: string): void {
    this.batchOnlyRoutes.add(route);
    for (const entry of this.speakers.values()) {
      if (routeKey(entry.target) === route) entry.session.close();
    }
  }
}
