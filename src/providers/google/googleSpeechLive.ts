import { z } from "zod";
import { getElevenLabsSttConfig, normalizeTranscriptText } from "@/utils/audio/elevenLabsShared";
import type { StreamEvent, TranscriptionProtocol } from "@/utils/audio/transcriptionStream";

const setupComplete = z.record(z.string(), z.unknown());
const serverContent = z.object({
  inputTranscription: z.object({ text: z.string() }).optional(),
  turnComplete: z.boolean().optional(),
});
const providerError = z.object({ code: z.number().optional(), message: z.string() });

export function createGoogleSpeechLiveProtocol(model: string, apiKey: string): TranscriptionProtocol | undefined {
  if (model !== "gemini-3.5-transcribe") return;
  let parts: string[] = [];
  let complete = false;
  const url = new URL(
    "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent",
  );
  return {
    sampleRate: 16_000,
    request: () => ({ url, options: { headers: { "x-goog-api-key": apiKey } } }),
    setup: {
      setup: {
        model: "models/gemini-3.5-transcribe-live",
        generationConfig: { responseModalities: ["TEXT"] },
        inputAudioTranscription: {},
        realtimeInputConfig: { automaticActivityDetection: { disabled: true } },
      },
    },
    activityStart: { realtimeInput: { activityStart: {} } },
    audio: (pcm, commit) => {
      const messages: object[] = [];
      if (pcm.length)
        messages.push({
          realtimeInput: { audio: { data: pcm.toString("base64"), mimeType: "audio/pcm;rate=16000" } },
        });
      if (commit) messages.push({ realtimeInput: { activityEnd: {} } });
      return messages;
    },
    read(message): StreamEvent | undefined {
      if ("error" in message) {
        const { code, message: detail } = providerError.parse(message.error);
        return { type: "failure", failure: { detail, status: code } };
      }
      if ("setupComplete" in message) {
        setupComplete.parse(message.setupComplete);
        return { type: "ready" };
      }
      if ("serverContent" in message) {
        const { inputTranscription, turnComplete } = serverContent.parse(message.serverContent);
        if (inputTranscription) parts.push(inputTranscription.text);
        complete ||= turnComplete === true;
        if (complete && parts.length) {
          const transcriptText = normalizeTranscriptText(parts.join(" "), getElevenLabsSttConfig().maxTranscriptChars);
          parts = [];
          complete = false;
          return { type: "final", result: { transcriptText } };
        }
      }
    },
  };
}
