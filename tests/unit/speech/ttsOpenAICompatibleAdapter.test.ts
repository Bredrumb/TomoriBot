import { expect, spyOn, test } from "bun:test";
import { log } from "@/utils/misc/logger";
import { synthesizeSpeechViaOpenAICompatibleTts } from "@/providers/custom/styles/ttsOpenAICompatibleAdapter";
import { customEndpointSchema } from "@/types/db/schema";
import { createVoiceAudioConsumer } from "@/utils/voice/audio";
import * as speechRepository from "@/utils/db/repositories/SpeechRepository";
import * as speechTargets from "@/utils/provider/speechEndpointResolver";
import * as remote from "@/utils/security/userRemoteFetch";
import { synthesizeVoiceMessage } from "@/utils/speech/voiceMessageSynthesis";
import { useEnvSandbox } from "../../helpers/env";
import { createSpeechWav } from "../../helpers/speechAudio";

useEnvSandbox(["ALLOW_PRIVATE_NETWORK"]);

test.each(["timeout", "cancelled"] as const)("routes a stalled Zonos request after %s", async (errorKind) => {
  const cloneEndpoint = customEndpointSchema.parse({
    connection_id: 1,
    server_id: 1,
    label: "Zonos",
    capability: "speech",
    api_style: "openai-compatible-tts",
    endpoint_url: "https://clone.example.test",
    behavior: { zonos_model: "zonos3" },
  });
  const designEndpoint = customEndpointSchema.parse({
    connection_id: 2,
    server_id: 1,
    label: "Speech design",
    capability: "speech",
    api_style: "tts-clone",
    endpoint_url: "https://design.example.test",
    extra_config: { voice_mode: "voice-design" },
  });
  const owner = { kind: "server", ownerId: 1 } as const;
  const clone = { kind: "custom-endpoint", endpoint: cloneEndpoint, apiKey: "", owner } as const;
  const design = { kind: "custom-endpoint", endpoint: designEndpoint, apiKey: "", owner } as const;
  const caller = new AbortController();
  const deadline = new AbortController();
  const wav = createSpeechWav();
  const fetch = spyOn(remote, "fetchUserRemoteUrl").mockImplementation(async (url, init) => {
    if (String(url).endsWith("/v1/audio/speech")) {
      if (errorKind === "timeout") deadline.abort(new DOMException("Request timed out", "TimeoutError"));
      else caller.abort();
      init?.signal?.throwIfAborted();
      throw new Error("Expected an aborted synthesis request");
    }
    return new Response(new Uint8Array(wav), { headers: { "Content-Type": "audio/wav" } });
  });
  const spies = [
    fetch,
    spyOn(AbortSignal, "timeout").mockReturnValueOnce(deadline.signal),
    spyOn(speechRepository, "resolveZonosSampleSpeaker").mockResolvedValue({
      speaker_id: "fixture-speaker",
      session_id: "fixture-session",
      speaker_mode: "embedding",
    }),
    spyOn(speechRepository, "loadSpeechRoutingPolicy").mockResolvedValue({
      serverAllowed: true,
      fallbackEnabled: true,
    }),
    spyOn(speechTargets, "resolveSpeechTargets").mockResolvedValue({ clone, design }),
    spyOn(log, "warn").mockImplementation(() => {}),
  ];
  try {
    const result = await synthesizeVoiceMessage({
      target: clone,
      endpoint: null,
      endpointApiKey: "",
      script: "Hello there.",
      source: { kind: "clone", voiceSampleId: 1 },
      routing: {
        serverId: 1,
        userId: null,
        sourceIsExplicit: false,
        persona: { persona_id: 1, speech_voice_sample_id: 1, speech_voice_design_prompt: "Warm narration" },
      },
      abortSignal: caller.signal,
    });
    expect(result.attempts?.[0]?.errorKind).toBe(errorKind);
    const paths = fetch.mock.calls.map(([url]) => new URL(String(url)).pathname);
    if (errorKind === "timeout") {
      expect(paths).toEqual(["/v1/audio/speech", "/synthesize"]);
      expect(result).toMatchObject({ success: true, usedSourceFallback: true, audioBuffer: wav });
    } else {
      expect(paths).toEqual(["/v1/audio/speech"]);
      expect(result).toMatchObject({ success: false, errorKind: "cancelled" });
    }
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
});

test("streams ZONOS audio to Opus during synthesis and requests WAV for attachments", async () => {
  const releaseTail = Promise.withResolvers<void>();
  const formats: unknown[] = [];
  const models: unknown[] = [];
  const controls: unknown[] = [];
  const sampleRate = 44_100;
  const pcm = Buffer.alloc(sampleRate * 4);
  for (let sample = 0; sample < sampleRate; sample++) {
    pcm.writeFloatLE(0.3 * Math.sin((2 * Math.PI * 440 * sample) / sampleRate), sample * 4);
  }
  const wav = createSpeechWav();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const body = await request.json();
      formats.push(body.response_format);
      models.push(body.model);
      controls.push(body.controls);
      expect(body.input).toBe("Hello there.");
      if (body.response_format !== "pcm")
        return new Response(new Uint8Array(wav), { headers: { "Content-Type": "audio/wav" } });
      return new Response(
        new ReadableStream({
          async start(stream) {
            stream.enqueue(new Uint8Array(pcm.subarray(0, 57)));
            stream.enqueue(new Uint8Array(pcm.subarray(57, pcm.length / 2)));
            await releaseTail.promise;
            stream.enqueue(new Uint8Array(pcm.subarray(pcm.length / 2)));
            stream.close();
          },
        }),
        {
          headers: {
            "Content-Type": "audio/pcm",
            "X-Audio-Format": "float32",
            "X-Audio-Sample-Rate": String(sampleRate),
            "X-Audio-Channels": "1",
          },
        },
      );
    },
  });
  process.env.ALLOW_PRIVATE_NETWORK = server.url.host;
  const endpoint = customEndpointSchema.parse({
    connection_id: 1,
    label: "Local speech",
    capability: "speech",
    api_style: "openai-compatible-tts",
    endpoint_url: server.url.origin,
    model_name: "voice studio",
    behavior: { zonos_model: "zonos3", zonos_mood_steering: true },
  });
  const request = { endpoint, endpointApiKey: "", voiceName: "fixture-voice", script: "Hello there." };
  let audible = false;
  const consumeAudio = createVoiceAudioConsumer(async (_frame, _signal, isAudible) => {
    if (isAudible) {
      audible = true;
      releaseTail.resolve();
    }
  });
  try {
    const streamed = await synthesizeSpeechViaOpenAICompatibleTts({
      ...request,
      voiceInstructions: "EXCITED",
      consumeAudio,
      abortSignal: AbortSignal.timeout(3_000),
    });
    const attachment = await synthesizeSpeechViaOpenAICompatibleTts(request);
    const other = await synthesizeSpeechViaOpenAICompatibleTts({
      ...request,
      endpoint: { ...endpoint, model_name: "another-model", behavior: { zonos_model: null } },
      voiceInstructions: "excited",
      consumeAudio,
    });
    expect(formats).toEqual(["pcm", "wav", "wav"]);
    expect(models).toEqual(["zonos3", "zonos3", "another-model"]);
    expect(controls).toEqual([{ "mood.valence": 3.2, "mood.arousal": 3.2 }, undefined, undefined]);
    expect(audible).toBe(true);
    expect(streamed.success).toBe(true);
    expect(streamed.audioBuffer).toBeUndefined();
    expect(attachment.audioBuffer).toEqual(wav);
    expect(other.audioBuffer).toEqual(wav);
  } finally {
    releaseTail.resolve();
    server.stop(true);
  }
});

test.each([200, 403])("keeps non-audio HTTP %i bodies in scrubbed diagnostics", async (status) => {
  const endpointApiKey = "synthetic-endpoint-key";
  const sessionId = "synthetic-session";
  const diagnostic = "private response";
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () => Response.json({ message: `${diagnostic} ${endpointApiKey} ${sessionId}` }, { status }),
  });
  process.env.ALLOW_PRIVATE_NETWORK = server.url.host;
  const errors = spyOn(log, "error").mockResolvedValue(undefined);
  const warnings = spyOn(log, "warn").mockImplementation(() => {});
  try {
    const result = await synthesizeSpeechViaOpenAICompatibleTts({
      endpoint: customEndpointSchema.parse({
        connection_id: 1,
        label: "Local speech",
        capability: "speech",
        api_style: "openai-compatible-tts",
        endpoint_url: server.url.origin,
      }),
      endpointApiKey,
      sessionId,
      voiceName: "fixture-voice",
      script: "Hello there.",
    });
    expect(result.errorKind).toBe(status === 200 ? "malformed_response" : "request_failed");
    expect(result.details).not.toContain(diagnostic);
    expect(result.providerDetail).toContain(diagnostic);
    expect(JSON.stringify(result)).not.toContain(endpointApiKey);
    expect(JSON.stringify(result)).not.toContain(sessionId);
  } finally {
    errors.mockRestore();
    warnings.mockRestore();
    server.stop(true);
  }
});
