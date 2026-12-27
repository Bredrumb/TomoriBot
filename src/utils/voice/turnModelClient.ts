import { log } from "@/utils/misc/logger";
import { readBoundedResponse } from "@/utils/security/boundedResponse";

const MODEL_TIMEOUT_MS = 200;
const MAX_RESPONSE_BYTES = 1_024;

export function createTurnModelClient(guildId: string) {
  const baseUrl = process.env.VOICE_TURN_DETECTOR_BASE_URL?.trim();
  if (!baseUrl) return;
  const endpoint = URL.parse(baseUrl);
  const url =
    endpoint && ["http:", "https:"].includes(endpoint.protocol) && !endpoint.username && !endpoint.password
      ? new URL("/v1/turn", endpoint)
      : undefined;
  let warned = false;
  const fail = (reason: string, status?: number) => {
    if (warned) return;
    warned = true;
    log.warn("Voice turn detector unavailable for a segment", undefined, { metadata: { guildId, reason, status } });
  };

  return async (buildAudio: () => Promise<Uint8Array<ArrayBuffer>>, segmentEndedAt: number, signal: AbortSignal) => {
    if (signal.aborted) return;
    if (!url) return fail("invalid_url");
    const deadline = segmentEndedAt + MODEL_TIMEOUT_MS;
    const remaining = Math.ceil(deadline - performance.now());
    if (remaining <= 0) return fail("timeout");
    const timeout = AbortSignal.timeout(remaining);
    const requestSignal = AbortSignal.any([signal, timeout]);
    let failure = "request";
    try {
      const body = await buildAudio();
      requestSignal.throwIfAborted();
      const startedAt = performance.now();
      if (startedAt >= deadline) return fail("timeout");
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body,
        redirect: "error",
        signal: requestSignal,
      });
      if (!response.ok) {
        void response.body?.cancel().catch(() => undefined);
        if (!signal.aborted) return fail("http", response.status);
        return;
      }
      failure = "invalid_response";
      const bytes = await readBoundedResponse(response, MAX_RESPONSE_BYTES, requestSignal);
      const result: unknown = JSON.parse(bytes.toString());
      requestSignal.throwIfAborted();
      const finishedAt = performance.now();
      if (finishedAt >= deadline) return fail("timeout");
      if (
        !result ||
        typeof result !== "object" ||
        !("probability" in result) ||
        typeof result.probability !== "number" ||
        !Number.isFinite(result.probability) ||
        result.probability < 0 ||
        result.probability > 1
      )
        return fail(failure);
      const model = "model" in result && typeof result.model === "string" ? result.model : undefined;
      return { probability: result.probability, elapsedMs: finishedAt - startedAt, model };
    } catch {
      if (!signal.aborted) return fail(timeout.aborted ? "timeout" : failure);
    }
  };
}
