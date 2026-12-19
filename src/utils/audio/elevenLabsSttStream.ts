import { z } from "zod";
import type { StreamEvent, TranscriptionProtocol } from "@/utils/audio/transcriptionStream";
import { getElevenLabsSttConfig, normalizeTranscriptText } from "@/utils/audio/elevenLabsShared";

const SAMPLE_RATE = 16_000;
// Scribe automatically commits at about 36 seconds, so use batch above 30 seconds until finals identify their commit.
const MAX_MANUAL_COMMIT_BYTES = 30 * SAMPLE_RATE * 2;

const messageType = z.object({ message_type: z.string() });
const sessionStarted = z.object({ session_id: z.string().min(1) });
const committed = z.object({ text: z.string(), language_code: z.string().nullish(), words: z.array(z.unknown()) });
const failurePayload = z.object({ error: z.string() });
const refusals = new Set([
  "auth_error",
  "quota_exceeded",
  "throttled",
  "rate_limited",
  "commit_throttled",
  "unaccepted_terms",
  "resource_exhausted",
  "invalid_request",
  "input_error",
  "insufficient_audio_activity",
  "chunk_size_exceeded",
]);
const otherFailures = new Set(["error", "queue_overflow", "session_time_limit_exceeded", "transcriber_error"]);

function read(message: Record<string, unknown>): StreamEvent | undefined {
  const { message_type: type } = messageType.parse(message);
  if (type === "session_started") {
    sessionStarted.parse(message);
    return { type: "ready" };
  }
  if (type === "committed_transcript_with_timestamps") {
    const { text, language_code } = committed.parse(message);
    const transcriptText = normalizeTranscriptText(text, getElevenLabsSttConfig().maxTranscriptChars);
    return {
      type: "final",
      result: { transcriptText, detectedLanguage: language_code ?? undefined },
    };
  }
  const expected = refusals.has(type);
  if (expected || otherFailures.has(type)) {
    const { error } = failurePayload.parse(message);
    return { type: "failure", failure: { detail: `${type}: ${error}`, expected } };
  }
}

export function createElevenLabsSttProtocol(model: string, apiKey: string): TranscriptionProtocol | undefined {
  const liveModel = model === "scribe_v3" ? "scribe_v3_live" : model === "scribe_v2" ? "scribe_v2_realtime" : undefined;
  if (!liveModel) return;
  const url = new URL("wss://api.elevenlabs.io/v1/speech-to-text/realtime");
  url.search = new URLSearchParams({
    model_id: liveModel,
    audio_format: "pcm_16000",
    commit_strategy: "manual",
    include_timestamps: "true",
    include_language_detection: "true",
  }).toString();
  return {
    sampleRate: SAMPLE_RATE,
    maxAudioBytes: MAX_MANUAL_COMMIT_BYTES,
    request: () => ({ url, options: { headers: { "xi-api-key": apiKey } } }),
    audio: (pcm, commit) => [
      {
        message_type: "input_audio_chunk",
        audio_base_64: pcm.toString("base64"),
        sample_rate: SAMPLE_RATE,
        commit,
      },
    ],
    read,
  };
}
