import { z } from "zod";
import { llmProviderRepo } from "@/utils/db/repositories";
import { loadSpeechRoutingPolicy } from "@/utils/db/repositories/SpeechRepository";
import { decryptApiKey } from "@/utils/security/crypto";
import { readBoundedResponse } from "@/utils/security/boundedResponse";
import { recordStoredCredentialRequest, withStoredCredentialUsage } from "@/utils/security/apiKeyRetention";
import {
  readProviderErrorBody,
  redactProviderDetail,
  reportProviderFailure,
} from "@/utils/provider/providerErrorMetrics";
import { log } from "@/utils/misc/logger";

const MODEL = "gemini-4-live";
const SOCKET_URL =
  "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent";
const MAX_MESSAGE_BYTES = 2 * 1024 * 1024;
const tokens = z.number().int().nonnegative().optional().catch(undefined);
const modalityTokens = z
  .array(z.object({ modality: z.string(), tokenCount: tokens }))
  .transform((details) => ({
    audio: details.find(({ modality }) => modality === "AUDIO")?.tokenCount,
    text: details.find(({ modality }) => modality === "TEXT")?.tokenCount,
  }))
  .optional()
  .catch(undefined);
const usageSchema = z.object({
  promptTokenCount: tokens,
  cachedContentTokenCount: tokens,
  responseTokenCount: tokens,
  thoughtsTokenCount: tokens,
  totalTokenCount: tokens,
  promptTokensDetails: modalityTokens,
  responseTokensDetails: modalityTokens,
});
export type GeminiLiveUsage = z.infer<typeof usageSchema>;
const interactionStatus = z.enum(["IN_PROGRESS", "IDLE"]).optional().catch(undefined);
export type GeminiLiveStatus = z.infer<typeof interactionStatus>;

const messageSchema = z.object({
  setupComplete: z.object({}).optional(),
  error: z.object({ code: z.number().int(), message: z.string() }).optional(),
  serverContent: z
    .object({
      interrupted: z.boolean().optional(),
      turnComplete: z.boolean().optional(),
      generationComplete: z.boolean().optional().catch(undefined),
      waitingForInput: z.boolean().optional().catch(undefined),
      interactionStatus,
      modelTurn: z
        .object({
          parts: z.array(z.object({ inlineData: z.object({ mimeType: z.string(), data: z.base64() }).optional() })),
        })
        .optional(),
    })
    .optional(),
  usageMetadata: usageSchema.optional().catch(undefined),
  goAway: z
    .object({
      timeLeft: z
        .string()
        .regex(/^\d{1,12}(?:\.\d{1,9})?s$/)
        .transform((value) => Number.parseFloat(value) * 1000)
        .optional()
        .catch(undefined),
    })
    .optional()
    .catch(undefined),
});
const catalog = z.object({
  voices: z.array(z.object({ type: z.string(), id: z.string() })).default([]),
  next_page_token: z.string().optional(),
});

export interface GeminiLiveCredential {
  apiKey: string;
  ciphertext: Buffer;
  source: "personal" | "server";
  serverId: number;
  userId: number | null;
}

async function loadLiveCredential(serverId: number, userId: number | null) {
  const [personal, policy] = await Promise.all([
    userId === null ? null : llmProviderRepo.loadUserSavedProviderConfig(userId, "google"),
    loadSpeechRoutingPolicy(serverId, userId),
  ]);
  const usePersonal = personal?.enabled_capabilities.includes("text");
  const saved = usePersonal
    ? personal
    : policy.serverAllowed && policy.fallbackEnabled
      ? await llmProviderRepo.loadSavedProviderConfig(serverId, "google")
      : null;
  if (!saved?.api_key?.length) return null;
  return {
    ciphertext: saved.api_key,
    keyVersion: saved.key_version,
    source: usePersonal ? ("personal" as const) : ("server" as const),
  };
}

export async function hasLiveCredential(serverId: number, userId: number | null): Promise<boolean> {
  return (await loadLiveCredential(serverId, userId)) !== null;
}

export async function resolveLiveCredential(
  serverId: number,
  userId: number | null,
): Promise<GeminiLiveCredential | null> {
  const saved = await loadLiveCredential(serverId, userId);
  if (!saved) return null;
  return {
    apiKey: await decryptApiKey(saved.ciphertext, saved.keyVersion),
    ciphertext: saved.ciphertext,
    source: saved.source,
    serverId,
    userId,
  };
}

function report(credential: GeminiLiveCredential, operation: string, detail: string, status?: number) {
  return reportProviderFailure({
    summary: "Gemini Live request failed",
    errorType: "GeminiLiveFailed",
    error: undefined,
    serverId: credential.serverId,
    userId: credential.userId,
    expected:
      [400, 401, 403, 404, 408, 429, 1000, 1007, 1008, 1013].includes(status ?? 0) ||
      /quota|rate limit|resource.exhausted/i.test(detail),
    detail: redactProviderDetail(detail, credential.apiKey).slice(0, 2000),
    dimensions: { provider: "google", operation, code: status ?? "unknown" },
    redactValues: [credential.apiKey],
  });
}

export async function findLivePreset(credential: GeminiLiveCredential, name: string): Promise<string | null> {
  const url = new URL("https://generativelanguage.googleapis.com/v1beta/voices");
  url.search = new URLSearchParams({ type: "prebuilt", search: name, page_size: "1000" }).toString();
  const signal = AbortSignal.timeout(10_000);
  try {
    do {
      const response = await withStoredCredentialUsage(credential.ciphertext, credential.apiKey, () =>
        fetch(url, { headers: { "x-goog-api-key": credential.apiKey }, signal, redirect: "error" }),
      );
      if (!response.ok) {
        await report(
          credential,
          "voices",
          await readProviderErrorBody(response, credential.apiKey, signal),
          response.status,
        );
        return null;
      }
      const page = catalog.parse(
        JSON.parse((await readBoundedResponse(response, MAX_MESSAGE_BYTES, signal)).toString()),
      );
      const preset = page.voices.find((v) => v.type === "prebuilt" && v.id.toLowerCase() === name.toLowerCase());
      if (preset) return preset.id;
      if (!page.next_page_token) return null;
      url.searchParams.set("page_token", page.next_page_token);
    } while (!signal.aborted);
  } catch (error) {
    await report(credential, "voices", error instanceof Error ? error.message : "Catalog unavailable");
  }
  return null;
}

export class GeminiLiveSetupError extends Error {
  constructor(readonly issue: "live_quota" | "live_access" | "live_failed") {
    super(issue);
  }
}

export async function openGeminiLive(
  credential: GeminiLiveCredential,
  instructions: string,
  voice: string | undefined,
  signal: AbortSignal,
  events: {
    audio(pcm: Buffer): void;
    interrupt(): void;
    complete(): void;
    diagnostics?: {
      setup(model: string, connectingAt: number, socketOpenAt: number): void;
      generationComplete(): void;
      waitingForInput(): void;
      turnComplete(status: GeminiLiveStatus): void;
      usage(snapshot: GeminiLiveUsage): void;
      goAway(remainingMs?: number): void;
    };
    closed(): void;
  },
) {
  await withStoredCredentialUsage(credential.ciphertext, credential.apiKey, () =>
    recordStoredCredentialRequest(credential.apiKey),
  );
  signal.throwIfAborted();
  const Socket = WebSocket as unknown as new (url: string, options: { headers: Record<string, string> }) => WebSocket;
  const connectingAt = events.diagnostics ? performance.now() : 0;
  let socketOpenAt = connectingAt;
  const socket = new Socket(SOCKET_URL, { headers: { "x-goog-api-key": credential.apiKey } });
  socket.binaryType = "arraybuffer";
  const ready = Promise.withResolvers<void>();
  let closed = false;
  const timeout = setTimeout(() => fail("Setup timed out", 408), 15_000);
  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(timeout);
    signal.removeEventListener("abort", close);
    socket.close();
    ready.reject(new Error("Live session closed"));
    events.closed();
  }
  function fail(detail: string, status?: number) {
    if (closed) return;
    const quota = status === 429 || /quota|rate.limit|resource.exhausted/i.test(detail);
    const denied = [401, 403, 404, 1008].includes(status ?? 0);
    ready.reject(new GeminiLiveSetupError(quota ? "live_quota" : denied ? "live_access" : "live_failed"));
    void report(credential, "session", detail, status);
    close();
  }
  signal.addEventListener("abort", close, { once: true });
  socket.onopen = () => {
    if (closed) return;
    if (events.diagnostics) socketOpenAt = performance.now();
    socket.send(
      JSON.stringify({
        setup: {
          model: `models/${MODEL}`,
          systemInstruction: { parts: [{ text: instructions }] },
          generationConfig: {
            responseModalities: ["AUDIO"],
            ...(voice && { speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } }),
          },
          realtimeInputConfig: { automaticActivityDetection: { disabled: true } },
        },
      }),
    );
  };
  socket.onerror = (event) => {
    const detail = event instanceof ErrorEvent ? event.message : "WebSocket connection failed";
    fail(detail, Number(/Expected 101 status code:\s*(\d{3})/.exec(detail)?.[1]) || undefined);
  };
  socket.onclose = (event) => fail(event.reason || "Provider closed the session", event.code);
  socket.onmessage = (event) => {
    if (closed) return;
    try {
      const data: unknown = event.data;
      if (
        !(typeof data === "string" || data instanceof ArrayBuffer) ||
        (typeof data === "string" ? data.length : data.byteLength) > MAX_MESSAGE_BYTES
      )
        throw new Error();
      const msg = messageSchema.parse(JSON.parse(typeof data === "string" ? data : Buffer.from(data).toString()));
      if (msg.error) return fail(msg.error.message, msg.error.code);
      if (msg.setupComplete) {
        events.diagnostics?.setup(MODEL, connectingAt, socketOpenAt);
        clearTimeout(timeout);
        ready.resolve();
      }
      if (msg.usageMetadata?.totalTokenCount !== undefined)
        log.metric("gemini_live_usage", {
          serverId: credential.serverId,
          payer: credential.source,
          reportedTotalTokens: msg.usageMetadata.totalTokenCount,
        });
      if (msg.usageMetadata) events.diagnostics?.usage(msg.usageMetadata);
      if (msg.goAway) events.diagnostics?.goAway(msg.goAway.timeLeft);
      const content = msg.serverContent;
      if (content?.interrupted) events.interrupt();
      for (const part of (content?.interrupted ? [] : content?.modelTurn?.parts) ?? []) {
        if (!part.inlineData) continue;
        if (part.inlineData.mimeType !== "audio/pcm;rate=24000") throw new Error();
        events.audio(Buffer.from(part.inlineData.data, "base64"));
      }
      if (content?.waitingForInput) events.diagnostics?.waitingForInput();
      if (content?.generationComplete) events.diagnostics?.generationComplete();
      if (content?.turnComplete) {
        events.complete();
        events.diagnostics?.turnComplete(content.interactionStatus);
      }
    } catch {
      fail("Invalid Live audio or server message");
    }
  };
  await ready.promise;
  return {
    close,
    get closed() {
      return closed;
    },
    send(input: { activityStart: object } | { activityEnd: object } | { audio: { mimeType: string; data: string } }) {
      if (closed || socket.readyState !== WebSocket.OPEN) return false;
      if (socket.bufferedAmount > MAX_MESSAGE_BYTES) {
        fail("Microphone stream exceeded send buffer");
        return false;
      }
      socket.send(JSON.stringify({ realtimeInput: input }));
      return true;
    },
    text(text: string) {
      if (!closed)
        socket.send(
          JSON.stringify({ clientContent: { turns: [{ role: "user", parts: [{ text }] }], turnComplete: true } }),
        );
    },
  };
}
