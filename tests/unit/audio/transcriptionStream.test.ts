import { expect, spyOn, test } from "bun:test";
import type { LookupAddress } from "node:dns";
import * as dns from "node:dns/promises";
import { createGoogleSpeechLiveProtocol } from "@/providers/google/googleSpeechLive";
import { customEndpointSchema } from "@/types/db/schema";
import { createElevenLabsSttProtocol } from "@/utils/audio/elevenLabsSttStream";
import { probeTranscriptionStream } from "@/utils/audio/transcriptionStream";
import * as providerErrors from "@/utils/provider/providerErrorMetrics";

test("custom realtime rejects a DNS answer for a blocked address before constructing a socket", async () => {
  const resolver: { lookup(host: string, options: { all: true; verbatim: true }): Promise<LookupAddress[]> } = dns;
  const lookup = spyOn(resolver, "lookup").mockResolvedValue([{ address: "169.254.169.254", family: 4 }]);
  const failure = spyOn(providerErrors, "reportProviderFailure").mockResolvedValue();
  const native = globalThis.WebSocket;
  let opened = false;
  Object.defineProperty(globalThis, "WebSocket", {
    value: class {
      constructor() {
        opened = true;
        throw new Error("Blocked address reached socket construction");
      }
    },
  });
  try {
    const endpoint = customEndpointSchema.parse({
      custom_endpoint_id: 1,
      connection_id: 1,
      server_id: 1,
      label: "Local STT",
      capability: "transcription",
      api_style: "openai-compatible-transcription",
      endpoint_url: "https://stt.example/v1",
      requires_auth: true,
      extra_config: { model: "whisper-1" },
    });
    const probe = { batchOnlyRoutes: new Set<string>(), socketOpenMs: 0 };
    await probeTranscriptionStream(
      { kind: "custom-endpoint", endpoint, apiKey: "fixture-key" },
      { serverId: 1 },
      new AbortController().signal,
      probe,
    );
    expect(lookup).toHaveBeenCalledWith("stt.example", { all: true, verbatim: true });
    expect(opened).toBe(false);
    expect(probe.batchOnlyRoutes.size).toBe(1);
    expect(failure).toHaveBeenCalledTimes(1);
  } finally {
    Object.defineProperty(globalThis, "WebSocket", { value: native });
    lookup.mockRestore();
    failure.mockRestore();
  }
});

test.each([
  ["scribe_v3", "scribe_v3_live"],
  ["scribe_v2", "scribe_v2_realtime"],
])("Scribe %s sends manual commits and reads timestamped finals", async (model, liveModel) => {
  const protocol = createElevenLabsSttProtocol(model, "fixture-key");
  if (!protocol) throw new Error("Expected a realtime model");
  const { url, options } = await protocol.request();
  expect(url.searchParams.get("model_id")).toBe(liveModel);
  expect(url.searchParams.has("xi-api-key")).toBe(false);
  expect(options.headers["xi-api-key"]).toBe("fixture-key");
  expect(protocol.audio(Buffer.from([0, 1]), true)).toEqual([
    { message_type: "input_audio_chunk", audio_base_64: "AAE=", sample_rate: 16_000, commit: true },
  ]);
  expect(protocol.read({ message_type: "partial_transcript", text: "Yes" })).toBeUndefined();
  expect(
    protocol.read({
      message_type: "committed_transcript_with_timestamps",
      text: "はい。",
      language_code: "jpn",
      words: [{ text: "はい", type: "word" }],
    }),
  ).toEqual({ type: "final", result: { transcriptText: "はい。", detectedLanguage: "jpn" } });
  expect(() => protocol.read({ message_type: "committed_transcript_with_timestamps", text: 0 })).toThrow();
});

test("Gemini waits for activity to finish and joins finalized input transcription fragments", async () => {
  const protocol = createGoogleSpeechLiveProtocol("gemini-3.5-transcribe", "fixture-key");
  if (!protocol) throw new Error("Expected a realtime model");
  const { url, options } = await protocol.request();
  expect(url.search).toBe("");
  expect(options.headers["x-goog-api-key"]).toBe("fixture-key");
  expect(protocol.read({ setupComplete: {} })).toEqual({ type: "ready" });
  expect(protocol.read({ serverContent: { interimInputTranscription: { text: "He" } } })).toBeUndefined();
  expect(protocol.read({ serverContent: { inputTranscription: { text: "Hello" } } })).toBeUndefined();
  expect(protocol.read({ serverContent: { inputTranscription: { text: "there." }, turnComplete: true } })).toEqual({
    type: "final",
    result: { transcriptText: "Hello there." },
  });
  expect(protocol.read({ serverContent: { turnComplete: true } })).toBeUndefined();
  expect(() => protocol.read({ serverContent: { inputTranscription: { text: 0 } } })).toThrow();
});
