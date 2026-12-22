import { setTimeout as sleep } from "node:timers/promises";
import { resolveTtsSynthesizeTimeoutMs } from "@/providers/custom/styles/ttsSynthesizeTimeout";
import type { TtsCloneErrorKind, TtsCloneResult } from "@/providers/custom/styles/ttsCloningAdapter";
import type { CustomEndpointRow } from "@/types/db/schema";
import { encodeMonoPcm16Wav, MONO_PCM_WAV_HEADER_BYTES } from "@/utils/audio/monoPcmWav";
import {
  readRawProviderErrorBody,
  redactProviderDetail,
  reportProviderFailure,
} from "@/utils/provider/providerErrorMetrics";
import { readBoundedResponse, ResponseSizeError } from "@/utils/security/boundedResponse";
import { getEndpointRemotePolicy } from "@/utils/security/remoteUrlSecurity";
import { fetchUserRemoteUrl, RemoteUrlPolicyError } from "@/utils/security/userRemoteFetch";
import type { SpeechAudioConsumer } from "@/utils/speech/speechAudioResponse";
import { stripTtsUnsupportedEmojiAttempts } from "@/utils/text/emojiHelper";

const SAMPLE_RATE = 24_000;
const TTS_SYNTHESIZE_TIMEOUT_MS = resolveTtsSynthesizeTimeoutMs();
const MAX_WAV_BYTES = 10 * 1024 * 1024;
const MAX_PCM_BYTES = MAX_WAV_BYTES - MONO_PCM_WAV_HEADER_BYTES;
const BREEZE_EXPRESSION_GUIDANCE = 2.5;
const BUSY_RETRY_DELAYS_MS = [250, 500, 1_000, 2_000, 4_000, 4_000, 4_000] as const;
const STREAMING_BUSY_RETRY_COUNT = 2;
const INLINE_CUE = /\[([^\]\r\n]{1,40})\]|\(([^()\r\n]{1,40})\)/g;
const VOCAL_EVENTS = new Map([
  ["laugh", "(laugh)"],
  ["laughs", "(laugh)"],
  ["sigh", "(sigh)"],
  ["sighs", "(sigh)"],
  ["cough", "(cough)"],
  ["coughs", "(cough)"],
  ["clear throat", "(clears throat)"],
  ["clears throat", "(clears throat)"],
  ["whisper", "(whispering)"],
  ["whispers", "(whispering)"],
  ["whispering", "(whispering)"],
  ["笑", "[笑]"],
  ["叹气", "[叹气]"],
  ["嘆氣", "[叹气]"],
  ["咳嗽", "[咳嗽]"],
  ["清嗓子", "[清嗓子]"],
]);

export const BREEZE_VOCAL_CUES: ReadonlySet<string> = new Set(
  [...VOCAL_EVENTS.values()].map((event) => event.slice(1, -1)),
);

type BreezeSpeechRequest = {
  endpoint: CustomEndpointRow;
  script: string;
  apiKey: string;
  voiceInstructions?: string;
  abortSignal?: AbortSignal;
  consumeAudio?: SpeechAudioConsumer;
} & ({ designPrompt: string } | { refAudio: Buffer; refText: string | null });

function prepareBreezeScript(script: string) {
  const cleanScript = stripTtsUnsupportedEmojiAttempts(script, { preserveUnicodeEmojis: false });
  let hasVocalEvents = false;
  const text = cleanScript.replace(
    INLINE_CUE,
    (match, bracket: string | undefined, parentheses: string | undefined) => {
      const event = VOCAL_EVENTS.get((bracket ?? parentheses ?? "").trim().toLowerCase());
      if (event) hasVocalEvents = true;
      return event ?? (bracket === undefined ? match : "");
    },
  );
  const caption = cleanScript.replace(
    INLINE_CUE,
    (match, bracket: string | undefined, parentheses: string | undefined) =>
      bracket !== undefined || VOCAL_EVENTS.has(parentheses?.trim().toLowerCase() ?? "") ? "" : match,
  );
  return { text: text.trim(), caption: caption.replace(/[^\S\n]+/g, " ").trim(), hasVocalEvents };
}

function isBusyError(body: string): boolean {
  try {
    return (JSON.parse(body) as { error?: unknown } | null)?.error === "busy";
  } catch {
    return false;
  }
}

export async function synthesizeSpeechViaBreeze(request: BreezeSpeechRequest): Promise<TtsCloneResult> {
  const { endpoint, script, apiKey, abortSignal, consumeAudio } = request;
  const { text, caption, hasVocalEvents } = prepareBreezeScript(script);
  if (!text) return { success: false, errorKind: "invalid_request" };

  const form = new FormData();
  form.set("text", text);
  const direction = request.voiceInstructions?.trim();
  let instruction = direction;
  if ("refAudio" in request) {
    const transcript = request.refText?.trim();
    if (!transcript) return { success: false, errorKind: "reference_transcript_required" };
    form.set("ref_text", transcript);
    form.set("ref_audio", new Blob([new Uint8Array(request.refAudio)], { type: "audio/wav" }), "reference.wav");
  } else {
    const designPrompt = request.designPrompt.trim();
    if (!designPrompt) return { success: false, errorKind: "invalid_request" };
    instruction = direction ? `${designPrompt}\n\nFor this message only: ${direction}` : designPrompt;
  }
  if (instruction) form.set("instruction", instruction);
  if (hasVocalEvents || direction) form.set("cfg_scale", String(BREEZE_EXPRESSION_GUIDANCE));

  const timeout = AbortSignal.timeout(TTS_SYNTHESIZE_TIMEOUT_MS);
  const signal = abortSignal ? AbortSignal.any([timeout, abortSignal]) : timeout;
  async function failure(
    errorKind: TtsCloneErrorKind,
    error: unknown,
    expected: boolean,
    detail?: string,
    status?: number,
  ): Promise<TtsCloneResult> {
    await reportProviderFailure({
      summary: "Breeze speech failed",
      errorType: "CustomSpeechError",
      error,
      detail,
      expected,
      serverId: endpoint.server_id,
      userId: endpoint.user_id,
      dimensions: { provider: "breeze-tts-2", errorKind },
      metadata: { status },
      redactValues: apiKey ? [apiKey] : undefined,
    });
    return {
      success: false,
      errorKind,
      providerDetail: detail,
      providerStatus: status,
      providerCode: status?.toString(),
    };
  }

  try {
    const url = `${endpoint.endpoint_url.replace(/\/+$/, "")}/v1/audio/speech`;
    const init = {
      method: "POST",
      headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : undefined,
      body: form,
      signal,
    };
    const policy = getEndpointRemotePolicy();
    const retryDelays = consumeAudio ? BUSY_RETRY_DELAYS_MS.slice(0, STREAMING_BUSY_RETRY_COUNT) : BUSY_RETRY_DELAYS_MS;
    let response: Response;
    for (let attempt = 0; ; attempt += 1) {
      signal.throwIfAborted();
      response = await fetchUserRemoteUrl(url, init, policy);
      if (response.ok) break;
      const errorBody = await readRawProviderErrorBody(response, signal);
      signal.throwIfAborted();
      const delay = retryDelays[attempt];
      if (response.status === 409 && delay !== undefined && isBusyError(errorBody)) {
        await sleep(delay, undefined, { signal });
        continue;
      }
      return await failure(
        "request_failed",
        undefined,
        response.status < 500,
        `HTTP ${response.status} ${redactProviderDetail(errorBody, apiKey)}`,
        response.status,
      );
    }
    if (
      response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "audio/pcm" ||
      response.headers.get("x-sample-rate") !== String(SAMPLE_RATE) ||
      response.headers.get("x-sample-format") !== "s16le"
    ) {
      await response.body?.cancel().catch(() => undefined);
      return await failure(
        "invalid_response",
        new Error("Expected mono 24 kHz signed 16-bit PCM"),
        false,
        undefined,
        response.status,
      );
    }
    if (consumeAudio) {
      await consumeAudio(response, { codec: "pcm16", sampleRate: SAMPLE_RATE }, MAX_PCM_BYTES, signal);
      return { success: true, cleanedCaptionText: caption };
    }
    const pcm = await readBoundedResponse(response, MAX_PCM_BYTES, signal);
    if (pcm.length === 0 || pcm.length % 2 !== 0) {
      return await failure(
        "invalid_response",
        new Error("Empty or incomplete PCM stream"),
        false,
        undefined,
        response.status,
      );
    }
    return {
      success: true,
      audioBuffer: encodeMonoPcm16Wav([pcm], SAMPLE_RATE),
      contentType: "audio/wav",
      extension: "wav",
      cleanedCaptionText: caption,
    };
  } catch (error) {
    if (abortSignal?.aborted) return await failure("cancelled", error, true);
    if (timeout.aborted) return await failure("timeout", error, true);
    if (error instanceof ResponseSizeError) return await failure("output_too_large", error, true);
    if (error instanceof RemoteUrlPolicyError) return await failure("request_failed", error, true);
    return await failure("request_failed", error, false);
  }
}
