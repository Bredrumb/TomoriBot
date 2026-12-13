import { HOSTED_SPEECH_LIMITS } from "@/utils/speech/hostedSpeech";
import { readBoundedResponse } from "@/utils/security/boundedResponse";

export type SpeechAudioFormat = { codec: "mp3" } | { codec: "pcm16" | "pcm-float32"; sampleRate: number };

export type SpeechAudioConsumer = (
  response: Response,
  format: SpeechAudioFormat,
  maxBytes: number,
  signal: AbortSignal,
) => Promise<void>;

export const PCM_STREAM_MIME = "application/octet-stream";

export async function readLocalSpeechAudio(
  response: Response,
  contentType: string,
  signal: AbortSignal,
  consumeAudio?: SpeechAudioConsumer,
): Promise<Buffer | undefined> {
  if (!consumeAudio) return Buffer.from(await response.arrayBuffer());
  const maxBytes = HOSTED_SPEECH_LIMITS.outputBytes;
  if (contentType === PCM_STREAM_MIME || contentType === "audio/pcm") {
    const floatPcm = contentType === "audio/pcm";
    if (
      floatPcm &&
      (response.headers.get("X-Audio-Format") !== "float32" || response.headers.get("X-Audio-Channels") !== "1")
    ) {
      await response.body?.cancel();
      throw new Error("Expected mono float32 PCM");
    }
    const sampleRate = Number(response.headers.get("X-Audio-Sample-Rate"));
    if (!Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 48000) {
      await response.body?.cancel();
      throw new Error("Invalid PCM sample rate");
    }
    await consumeAudio(response, { codec: floatPcm ? "pcm-float32" : "pcm16", sampleRate }, maxBytes, signal);
    return undefined;
  }
  if (contentType === "audio/mpeg") {
    await consumeAudio(response, { codec: "mp3" }, maxBytes, signal);
    return undefined;
  }
  return readBoundedResponse(response, maxBytes, signal);
}
