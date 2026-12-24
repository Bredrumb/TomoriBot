import { afterEach, beforeAll, describe, expect, it, spyOn } from "bun:test";
import { createGoogleSpeechTransport } from "@/providers/google/googleSpeech";
import {
  buildSeedDesignPrompt,
  settleOpenRouterSpeechCost,
  synthesizeOpenRouterSpeech,
} from "@/providers/openrouter/openrouterSpeech";
import { settleSpeechCostImmediately } from "../../helpers/speechCostSettlement";
import { useEnvSandbox } from "../../helpers/env";
import { createVertexClient } from "@/providers/vertex/vertexClient";
import {
  HOSTED_SPEECH_LIMITS,
  HostedSpeechError,
  isExpectedHostedSpeechFailure,
  validateSpeechAudio,
  type SpeechOperation,
} from "@/utils/speech/hostedSpeech";
import { normalizeVoiceSampleToWav } from "@/utils/speech/voiceSampleAddOperation";
import { synthesizeVoiceMessage } from "@/utils/speech/voiceMessageSynthesis";
import { speechModelSchema } from "@/types/db/schema";
import { SPEECH_SAMPLE_MAX_DURATION_SECS } from "@/utils/speech/voiceSampleAddOperation";
import { readBoundedResponse } from "@/utils/security/boundedResponse";
import { synthesizeSpeechWithElevenLabs } from "@/utils/audio/elevenLabsTts";
import { createSpeechWav, createSpeechMp3 } from "../../helpers/speechAudio";
import * as speechRepository from "@/utils/db/repositories/SpeechRepository";
import {
  registerProviderOption,
  type ProviderOptionCredentials,
  type ProviderOptionDefinition,
} from "@/utils/provider/providerOptionRegistry";
import {
  currentProviderUsageContext,
  ProviderRequestDeniedError,
  type ProviderUsageContext,
} from "@/utils/provider/providerUsage";
import { resolveSpeechTargets, speechTargetFingerprint } from "@/utils/provider/speechEndpointResolver";

const wav = createSpeechWav();
let mp3: Buffer;
let fetchSpy: ReturnType<typeof spyOn<typeof globalThis, "fetch">> | undefined;
const signal = () => AbortSignal.timeout(5_000);
const fish = speechModelSchema.parse({
  speech_model_id: 1,
  provider: "openrouter",
  codename: "fish-audio/s2.1-pro",
  voice_mode: "clone",
});

function stubFetch(handler: (url: string, init: RequestInit) => Promise<Response>) {
  fetchSpy = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(
      async (input: Parameters<typeof fetch>[0], init?: RequestInit) => handler(String(input), init ?? {}),
      { preconnect: () => undefined },
    ),
  );
}

const googleAudio = (data = wav.toString("base64"), mime = "audio/wav") => ({
  status: "completed",
  usage: { total_output_tokens: 5, secret: "discard" },
  steps: [{ type: "model_output", content: [{ type: "audio", mime_type: mime, data }] }],
});

beforeAll(async () => {
  mp3 = await createSpeechMp3();
});

useEnvSandbox(["OPENROUTER_APP_ATTRIBUTION_ENABLED", "ELEVENLABS_TTS_OUTPUT_FORMAT"]);

afterEach(() => {
  fetchSpy?.mockRestore();
});

describe("hosted speech transports", () => {
  it("keeps the ElevenLabs voice settings and selects its stream only for MP3 call playback", async () => {
    process.env.ELEVENLABS_TTS_OUTPUT_FORMAT = "mp3_44100_128";
    const urls: string[] = [];
    const payloads: object[] = [];
    stubFetch(async (url, init) => {
      urls.push(url);
      payloads.push(JSON.parse(String(init.body)));
      return new Response(new Uint8Array(mp3), { headers: { "Content-Type": "audio/mpeg" } });
    });
    const request = {
      apiKey: "fixture-key",
      voiceId: "fixture-voice",
      modelId: "eleven_v3",
      script: "[whispers] Bring the map.",
      voiceSettings: { stability: 0.5 },
    };
    const streamed = await synthesizeSpeechWithElevenLabs({
      ...request,
      consumeAudio: async (response, format, maxBytes, signal) => {
        expect(format).toEqual({ codec: "mp3" });
        expect(await readBoundedResponse(response, maxBytes, signal)).toEqual(mp3);
      },
    });
    expect(streamed.success).toBe(true);
    expect(streamed.audioBuffer).toBeUndefined();
    expect((await synthesizeSpeechWithElevenLabs(request)).audioBuffer).toEqual(mp3);
    expect(urls).toEqual([
      "https://api.elevenlabs.io/v1/text-to-speech/fixture-voice/stream?output_format=mp3_44100_128",
      "https://api.elevenlabs.io/v1/text-to-speech/fixture-voice?output_format=mp3_44100_128",
    ]);
    expect(payloads[0]).toMatchObject({
      text: request.script,
      model_id: request.modelId,
      voice_settings: request.voiceSettings,
    });
    expect(payloads[0]).toEqual(payloads[1]);
  });

  it("recognizes Google's transcription safety code without treating a field error as a refusal", async () => {
    const transport = createGoogleSpeechTransport("google", "fixture-key");
    for (const [code, kind] of [
      ["safety", "content_blocked"],
      ["invalid_argument", "invalid_request"],
    ] as const) {
      stubFetch(async () => Response.json({ error: { code, message: "Check safety settings" } }, { status: 400 }));
      await expect(transport.transcribe(mp3, "gemini-3.5-transcribe", signal(), [])).rejects.toMatchObject({
        kind,
        providerStatus: 400,
        providerCode: kind === "content_blocked" ? "SAFETY" : undefined,
      });
    }
  });

  it("treats a voice prompt safety refusal as expected while preserving malformed request incidents", async () => {
    for (const [message, kind, expected] of [
      ["Voice prompt was blocked by safety policies.", "content_blocked", true],
      ["Generated voice prompt was flagged by safety policies.", "content_blocked", true],
      ["Invalid request field: voice_prompt", "invalid_request", false],
    ] as const) {
      stubFetch(async () =>
        Response.json({ error: { code: 400, status: "INVALID_ARGUMENT", message } }, { status: 400 }),
      );
      const error = await createGoogleSpeechTransport("google", "fixture-key")
        .create("Warm narration", "gemini-3.8-flash-tts", signal(), [])
        .catch((error: unknown) => error);
      expect(error).toBeInstanceOf(HostedSpeechError);
      if (!(error instanceof HostedSpeechError)) throw new Error("Expected a speech failure");
      expect(error.kind).toBe(kind);
      expect(error.providerCode).toBe(expected ? "SAFETY" : undefined);
      expect(error.providerDetail).toContain(message);
      expect(isExpectedHostedSpeechFailure(error.kind, error.providerStatus)).toBe(expected);
    }
  });

  it("resolves keyless managed speech for both scopes and keeps a denial separate from the other mode", async () => {
    const context: ProviderUsageContext = {};
    let resolvedContext = context;
    let resolvedKey = "fixture-managed-key";
    let previousCredentials: ProviderOptionCredentials | undefined;
    let denyClone = false;
    const option: ProviderOptionDefinition = {
      value: "test-option",
      catalogProvider: "openrouter",
      capabilities: ["speech-design", "speech-clone"],
      copy: {
        labelKey: "commands.providers.entry_kind_provider",
        entryDescriptionKeys: {
          server: "commands.providers.entry_kind_provider",
          personal: "commands.providers.entry_kind_provider",
        },
        addActionLabelKey: "commands.providers.select_add_provider",
        addActionDescriptionKeys: {
          server: "commands.providers.select_add_provider_description",
          personal: "commands.providers.select_add_provider_description",
        },
        removeImpactKey: "commands.providers.remove_impact_provider",
      },
      availability: () => ({ eligible: true }),
      selection: {
        load: async () => null,
        ensure: async () => true,
        claim: async () => true,
        remove: async () => "removed",
        resolveCredentials: async (input) => {
          if ("usageContext" in input) return null;
          const { scope, capability, modelId, previous } = input;
          previousCredentials = previous;
          expect(scope.ownerId).toBe(scope.kind === "personal" ? 9 : 7);
          expect(modelId).toBe(capability === "speech-design" ? 1 : 2);
          if (denyClone && capability === "speech-clone")
            throw new ProviderRequestDeniedError(context, () => ({ titleKey: "fixture", description: "fixture" }));
          return { apiKey: resolvedKey, usageContext: resolvedContext, savedProvider: "test-option" };
        },
      },
    };
    const dispose = registerProviderOption(option);
    const policy = spyOn(speechRepository, "loadSpeechRoutingPolicy").mockResolvedValue({
      serverAllowed: true,
      fallbackEnabled: true,
    });
    const load = spyOn(speechRepository, "loadHostedSpeechSelection").mockImplementation(
      async (_serverId, mode, userId) => ({
        model: speechModelSchema.parse({
          speech_model_id: mode === "design" ? 1 : 2,
          provider: "openrouter",
          voice_mode: mode,
          codename: mode === "design" ? "bytedance-seed/seed-audio-1-0" : "fish-audio/s2.1-pro",
        }),
        owner: userId === undefined ? { kind: "server", ownerId: 7 } : { kind: "personal", ownerId: userId },
        credentialId: 12,
        credentialRevision: 3,
        credentialProvider: "test-option",
        apiKey: null,
        keyVersion: 1,
      }),
    );
    try {
      for (const userId of [undefined, 9]) {
        const targets = await resolveSpeechTargets(7, userId);
        for (const mode of ["design", "clone"] as const) {
          const target = targets[mode];
          expect(target).toMatchObject({
            kind: "hosted-model",
            apiKey: "fixture-managed-key",
            credentialProvider: "test-option",
            credentialId: 12,
            credentialRevision: 3,
          });
          if (target?.kind !== "hosted-model") throw new Error("Missing managed speech target");
          expect(target.usageContext).toBe(context);
          expect(speechTargetFingerprint({ ...target, credentialProvider: "openrouter" })).not.toBe(
            speechTargetFingerprint(target),
          );
          expect(speechTargetFingerprint({ ...target, credentialRevision: 4 })).not.toBe(
            speechTargetFingerprint(target),
          );
          expect(speechTargetFingerprint({ ...target, apiKey: "rotated-key" })).not.toBe(
            speechTargetFingerprint(target),
          );
        }
      }
      denyClone = true;
      const denied = await resolveSpeechTargets(7);
      expect(denied.design?.apiKey).toBe("fixture-managed-key");
      expect(denied.clone).toBeNull();
      expect(denied.denials?.clone?.usageContext).toBe(context);
      denyClone = false;
      const admitted = (await resolveSpeechTargets(7)).design;
      if (!admitted) throw new Error("Missing admitted speech fixture");
      const request = {
        target: admitted,
        endpoint: null,
        endpointApiKey: "",
        elevenLabsApiKey: "",
        script: "Hello",
        source: { kind: "design" as const, designPrompt: "Warm narration" },
      };
      let requests = 0;
      resolvedContext = {};
      stubFetch(async (_url, init) => {
        requests++;
        expect(currentProviderUsageContext()).toBe(resolvedContext);
        expect(new Headers(init.headers).get("Authorization")).toBe("Bearer fixture-managed-key");
        return new Response(new Uint8Array(mp3), { headers: { "Content-Type": "audio/mpeg" } });
      });
      expect((await synthesizeVoiceMessage(request)).success).toBe(true);
      expect(previousCredentials).toEqual({
        apiKey: admitted.apiKey,
        usageContext: context,
        savedProvider: "test-option",
      });
      resolvedKey = "rotated-key";
      expect((await synthesizeVoiceMessage(request)).success).toBe(false);
      expect(requests).toBe(1);
      resolvedKey = admitted.apiKey;
      option.availability = () => ({ eligible: false });
      expect(await resolveSpeechTargets(7)).toMatchObject({ design: null, clone: null });
      expect((await synthesizeVoiceMessage(request)).success).toBe(false);
      option.availability = () => ({ eligible: true });
      delete option.selection.resolveCredentials;
      expect(await resolveSpeechTargets(7)).toMatchObject({ design: null, clone: null });
      expect((await synthesizeVoiceMessage(request)).success).toBe(false);
      dispose();
      expect((await synthesizeVoiceMessage(request)).success).toBe(false);
      expect(requests).toBe(1);
    } finally {
      dispose();
      policy.mockRestore();
      load.mockRestore();
    }
  });
  it("keeps prompted identity, spoken text, and direction in separate Gemini fields and preserves only usage fields", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    stubFetch(async (url, init) => {
      calls.push({ url, init });
      if (init.method === "DELETE") return new Response(null, { status: 204 });
      return Response.json(
        url.endsWith("/voices")
          ? { id: "voice_test", expire_time: "2027-01-01T00:00:00Z", usage: { total_input_tokens: 7 } }
          : googleAudio(),
      );
    });
    const transport = createGoogleSpeechTransport("google", "synthetic-google-key");
    const operations: SpeechOperation[] = [];
    const voice = await transport.create("Warm narration", "gemini-3.8-flash-lite-tts", signal(), operations);
    const audio = await transport.synthesize(
      voice.voiceId,
      "Hello",
      "Quietly",
      "gemini-3.8-flash-lite-tts",
      signal(),
      HOSTED_SPEECH_LIMITS.outputBytes,
      operations,
    );
    await transport.delete(voice.voiceId, signal(), operations);
    expect(audio).toEqual(wav);
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      store: true,
      voice: { type: "prompted", prompted: { input: "Warm narration" } },
    });
    expect(JSON.parse(String(calls[1].init.body))).toMatchObject({
      input: [{ content: [{ text: "Hello", annotations: [{ type: "speech_metadata", style: "Quietly" }] }] }],
      generation_config: { speech_config: [{ voice: "voice_test" }] },
    });
    for (const { url, init } of calls) {
      expect(new URL(url).origin).toBe("https://generativelanguage.googleapis.com");
      expect(init.redirect).toBe("error");
      expect(new Headers(init.headers).get("x-goog-api-key")).toBe("synthetic-google-key");
    }
    expect(operations.map((operation) => operation.operation)).toEqual(["create", "synthesize", "delete"]);
    expect(operations[1].usage).toEqual({ total_output_tokens: 5 });
  });

  it("uses Vertex ADC and project-scoped REST without sending its composite config as a key", async () => {
    const client = createVertexClient({ projectId: "sample-project", location: "global" });
    const authSpy = spyOn(
      Object.getPrototypeOf(client) as { getAuthHeaders(): Promise<Headers> },
      "getAuthHeaders",
    ).mockResolvedValue(new Headers({ Authorization: "Bearer synthetic-adc" }));
    const calls: Array<{ url: string; init: RequestInit }> = [];
    stubFetch(async (url, init) => {
      calls.push({ url, init });
      return Response.json(
        url.endsWith("/voices")
          ? { id: "voice_cloud" }
          : {
              candidates: [
                {
                  finishReason: "STOP",
                  content: { parts: [{ inlineData: { mimeType: "audio/wav", data: wav.toString("base64") } }] },
                },
              ],
              usageMetadata: { totalTokenCount: 8 },
            },
      );
    });
    try {
      const transport = createGoogleSpeechTransport("vertex", "sample-project::global");
      const operations: SpeechOperation[] = [];
      const voice = await transport.create("Warm narration", "gemini-3.8-flash-tts", signal(), operations);
      expect(
        await transport.synthesize(
          voice.voiceId,
          "Hello",
          undefined,
          "gemini-3.8-flash-tts",
          signal(),
          wav.length,
          operations,
        ),
      ).toEqual(wav);
      expect(calls[1].url).toContain(
        "/projects/sample-project/locations/global/publishers/google/models/gemini-3.8-flash-tts:generateContent",
      );
      expect(JSON.parse(String(calls[1].init.body))).toMatchObject({
        contents: [{ role: "user" }],
        generationConfig: { speechConfig: { voiceConfig: { voice: "voice_cloud" } } },
      });
      expect(new Headers(calls[0].init.headers).has("x-goog-api-key")).toBe(false);
      expect(new Headers(calls[0].init.headers).get("Authorization")).toBe("Bearer synthetic-adc");
      expect(operations[1].usage?.totalTokenCount).toBe(8);
    } finally {
      authSpy.mockRestore();
    }
  });

  it("preserves Vertex rejection codes before validating audio and retains usage without exposing provider text", async () => {
    const client = createVertexClient({ projectId: "sample-project", location: "global" });
    const authSpy = spyOn(
      Object.getPrototypeOf(client) as { getAuthHeaders(): Promise<Headers> },
      "getAuthHeaders",
    ).mockResolvedValue(new Headers({ Authorization: "Bearer synthetic-adc" }));
    try {
      for (const rejection of ["PROHIBITED_CONTENT", "SAFETY", "RECITATION", "SPII"]) {
        for (const blocked of [
          { candidates: [{ finishReason: rejection }] },
          { promptFeedback: { blockReason: rejection } },
        ]) {
          stubFetch(async () => Response.json({ ...blocked, usageMetadata: { totalTokenCount: 7 } }));
          const operations: SpeechOperation[] = [];
          const error = await createGoogleSpeechTransport("vertex", "sample-project::global")
            .synthesize("voice_test", "Hello", undefined, "gemini-3.8-flash-tts", signal(), wav.length, operations)
            .catch((failure: unknown) => failure);
          expect(error).toBeInstanceOf(HostedSpeechError);
          if (!(error instanceof HostedSpeechError)) throw new Error("Expected a speech rejection");
          expect(error.kind).toBe("content_blocked");
          expect(error.providerCode).toBe(rejection);
          expect(operations[0]).toMatchObject({ success: false, status: 200, usage: { totalTokenCount: 7 } });
          fetchSpy?.mockRestore();
        }
      }
    } finally {
      authSpy.mockRestore();
    }
  });

  it("rejects malformed, empty, truncated, refused, and non-audio Gemini responses", async () => {
    const transport = createGoogleSpeechTransport("google", "synthetic");
    const cases = [
      googleAudio(""),
      googleAudio("%%%="),
      googleAudio(wav.subarray(0, -2).toString("base64")),
      googleAudio(wav.toString("base64"), "audio/mpeg"),
      { status: "failed", steps: [] },
      { status: "completed", steps: [{ type: "model_output", content: [{ type: "text", text: "refused" }] }] },
    ];
    for (const body of cases) {
      stubFetch(async () => Response.json(body));
      await expect(
        transport.synthesize("voice_test", "Hello", undefined, "gemini-3.8-flash-tts", signal(), wav.length, []),
      ).rejects.toThrow();
      fetchSpy?.mockRestore();
    }
  });

  it("distinguishes Gemini response and decoded audio size limits", async () => {
    const transport = createGoogleSpeechTransport("google", "synthetic");
    const operations: SpeechOperation[] = [];
    stubFetch(async () => Response.json(googleAudio(createSpeechWav(2).toString("base64"))));
    await expect(
      transport.synthesize("voice_test", "Hello", undefined, "gemini-3.8-flash-tts", signal(), 20, operations),
    ).rejects.toMatchObject({ kind: "output_too_large", providerStatus: 200 });
    expect(operations[0]).toMatchObject({ operation: "synthesize", status: 200, success: false });

    fetchSpy?.mockRestore();
    stubFetch(async () => Response.json(googleAudio()));
    await expect(
      transport.synthesize("voice_test", "Hello", undefined, "gemini-3.8-flash-tts", signal(), wav.length - 1, []),
    ).rejects.toMatchObject({ kind: "output_too_large" });
  });

  it("distinguishes confirmed missing voices from missing models and preserves failure usage", async () => {
    const transport = createGoogleSpeechTransport("google", "synthetic");
    for (const [status, kind] of [
      [401, "authentication"],
      [429, "quota"],
      [500, "provider_error"],
    ] as const) {
      stubFetch(async () =>
        Response.json(
          { usage: { total_input_tokens: 3 }, error: { message: "sensitive upstream content" } },
          { status },
        ),
      );
      const operations: SpeechOperation[] = [];
      await expect(
        transport.synthesize(
          "voice_test",
          "Hello",
          undefined,
          "gemini-3.8-flash-tts",
          signal(),
          wav.length,
          operations,
        ),
      ).rejects.toMatchObject({ kind });
      expect(operations[0].usage?.total_input_tokens).toBe(3);
      fetchSpy?.mockRestore();
    }
    for (const missing of [true, false]) {
      stubFetch(async (_url, init) =>
        init.method === "GET" && !missing ? Response.json({ id: "voice_test" }) : new Response(null, { status: 404 }),
      );
      await expect(
        transport.synthesize("voice_test", "Hello", undefined, "gemini-3.8-flash-tts", signal(), wav.length, []),
      ).rejects.toMatchObject({ kind: missing ? "missing_voice" : "provider_error" });
      fetchSpy?.mockRestore();
    }
  });

  it("clones with inline WAV and returns MP3 while cost lookup failure preserves audio and unknown cost", async () => {
    delete process.env.OPENROUTER_APP_ATTRIBUTION_ENABLED;
    for (const cost of [null, 0.12]) {
      const calls: Array<{ url: string; init: RequestInit }> = [];
      stubFetch(async (url, init) => {
        calls.push({ url, init });
        return url.includes("/generation?")
          ? cost === null
            ? new Response(null, { status: 404 })
            : Response.json({ data: { total_cost: cost, tokens_prompt: 12, native_tokens_completion: null } })
          : new Response(new Uint8Array(mp3), {
              headers: { "Content-Type": "audio/mpeg", "X-Generation-Id": "gen_synthetic" },
            });
      });
      const settlement = settleSpeechCostImmediately();
      const operations: SpeechOperation[] = [];
      const settledCosts: Array<number | undefined> = [];
      expect(
        await synthesizeOpenRouterSpeech({
          shape: "clone",
          model: { ...fish, codename: "fish-audio/s2.1-pro-free:free" },
          apiKey: "synthetic-fish",
          script: "Hello",
          direction: "Quietly",
          reference: wav,
          transcript: "Test reference",
          signal: signal(),
          maxBytes: HOSTED_SPEECH_LIMITS.outputBytes,
          operations,
          onCostSettled: (settled) => settledCosts.push(settled),
        }),
      ).toEqual(mp3);
      await settlement.settled();
      settlement.mockRestore();
      expect(JSON.parse(String(calls[0].init.body))).toMatchObject({
        model: "fish-audio/s2.1-pro-free:free",
        response_format: "mp3",
        input_references: [
          { type: "input_audio", input_audio: { data: `data:audio/wav;base64,${wav.toString("base64")}` } },
          { type: "text", text: "Test reference" },
        ],
      });
      expect(operations[0].generationId).toBe("gen_synthetic");
      expect(settledCosts).toEqual([cost ?? undefined]);
      expect(calls.some(({ url }) => url.includes("/generation?"))).toBe(true);
      for (const { init } of calls) {
        const headers = new Headers(init.headers);
        expect(headers.get("HTTP-Referer")).toBe("https://tomoribot.app");
        expect(headers.get("X-OpenRouter-Title")).toBe("TomoriBot");
      }
      expect(calls.every(({ init }) => init.redirect === "error")).toBe(true);
      fetchSpy?.mockRestore();
    }
  });

  it("settles OpenRouter speech cost after the generation record appears with null token fields", async () => {
    let lookups = 0;
    stubFetch(async () => {
      lookups += 1;
      if (lookups === 1) return new Response(null, { status: 404 });
      if (lookups === 2) return Response.json({ data: { total_cost: null } });
      return Response.json({
        data: { total_cost: 0.011, total_tokens: null, total_input_tokens: null, total_output_tokens: null },
      });
    });
    expect(
      await settleOpenRouterSpeechCost(
        "synthetic-seed",
        "bytedance-seed/seed-audio-1-0",
        "gen-tts-1-synthetic",
        [0, 0, 0, 0],
      ),
    ).toBe(0.011);
    expect(lookups).toBe(3);
  });

  it("omits OpenRouter speech attribution when disabled", async () => {
    process.env.OPENROUTER_APP_ATTRIBUTION_ENABLED = "false";
    stubFetch(async () => new Response(new Uint8Array(mp3), { headers: { "Content-Type": "audio/mpeg" } }));
    await synthesizeOpenRouterSpeech({
      shape: "clone",
      model: fish,
      apiKey: "synthetic-fish",
      script: "Hello",
      reference: wav,
      transcript: null,
      signal: signal(),
      maxBytes: HOSTED_SPEECH_LIMITS.outputBytes,
      operations: [],
    });
    const headers = new Headers(fetchSpy?.mock.calls[0]?.[1]?.headers);
    expect(headers.has("HTTP-Referer")).toBe(false);
    expect(headers.has("X-OpenRouter-Title")).toBe(false);
  });

  it("uses the registered shape for the OpenRouter request and bounds the full Design prompt", async () => {
    const bodies: unknown[] = [];
    stubFetch(async (_url, init) => {
      bodies.push(JSON.parse(String(init.body)));
      return new Response(new Uint8Array(mp3), { headers: { "Content-Type": "audio/mpeg" } });
    });
    const common = {
      apiKey: "synthetic",
      signal: signal(),
      maxBytes: HOSTED_SPEECH_LIMITS.outputBytes,
      operations: [],
      direction: "Softly",
    };
    const model = { ...fish, codename: "example/custom", is_scoped_registration: true };
    const design = {
      ...common,
      shape: "design" as const,
      model: { ...model, voice_mode: "design" as const },
      description: "Warm",
    };
    const script = "x".repeat(1_100 - buildSeedDesignPrompt(design.description, "", common.direction).length);
    await synthesizeOpenRouterSpeech({ ...design, script });
    await expect(synthesizeOpenRouterSpeech({ ...design, script: `${script}x` })).rejects.toMatchObject({
      kind: "script_too_long",
    });
    await synthesizeOpenRouterSpeech({
      ...common,
      shape: "clone",
      model: { ...model, script_markup: "bracket-tags" },
      script: "[laughs] Hi",
      reference: wav,
      transcript: "Hello",
    });
    expect(bodies).toEqual([
      {
        model: model.codename,
        input: buildSeedDesignPrompt(design.description, script, common.direction),
        response_format: "mp3",
      },
      {
        model: model.codename,
        input: "[laughs] Hi",
        instructions: common.direction,
        response_format: "mp3",
        input_references: [
          { type: "input_audio", input_audio: { data: `data:audio/wav;base64,${wav.toString("base64")}` } },
          { type: "text", text: "Hello" },
        ],
      },
    ]);
  });

  it("sends Seed design as one composed prompt and rejects over-budget or mismatched requests before fetch", async () => {
    const bodies: unknown[] = [];
    stubFetch(async (_url, init) => {
      bodies.push(JSON.parse(String(init.body)));
      return new Response(new Uint8Array(mp3), { headers: { "Content-Type": "audio/mpeg" } });
    });
    const target = {
      kind: "hosted-model" as const,
      endpoint: null,
      owner: { kind: "server" as const, ownerId: 1 },
      model: speechModelSchema.parse({
        speech_model_id: 2,
        provider: "openrouter",
        codename: "bytedance-seed/seed-audio-1-0",
        voice_mode: "design",
      }),
      apiKey: "synthetic",
      credentialId: 1,
      credentialRevision: 1,
      credentialProvider: "openrouter",
    };
    const description = "x".repeat(HOSTED_SPEECH_LIMITS.descriptionCharacters);
    const request = (script: string) => ({
      target,
      endpoint: null,
      endpointApiKey: "",
      elevenLabsApiKey: "",
      script,
      voiceInstructions: "sleepy and quiet",
      source: { kind: "design" as const, designPrompt: description },
    });
    const fittingScript = "y".repeat(2_048 - buildSeedDesignPrompt(description, "", "sleepy and quiet").length);
    const result = await synthesizeVoiceMessage(request(fittingScript));
    expect(result).toMatchObject({ success: true, contentType: "audio/mpeg", extension: "mp3" });
    expect(bodies).toEqual([
      {
        model: "bytedance-seed/seed-audio-1-0",
        input: buildSeedDesignPrompt(description, fittingScript, "sleepy and quiet"),
        response_format: "mp3",
      },
    ]);

    fetchSpy?.mockClear();
    expect((await synthesizeVoiceMessage(request(`${fittingScript}y`))).errorKind).toBe("script_too_long");
    expect(
      (
        await synthesizeVoiceMessage({
          ...request("z".repeat(1_101)),
          source: { kind: "design" as const, designPrompt: "Warm" },
        })
      ).errorKind,
    ).toBe("script_too_long");
    for (const call of [
      {
        shape: "clone" as const,
        model: target.model,
        script: "Hi",
        reference: wav,
        transcript: null,
      },
      { shape: "design" as const, model: fish, description: "Warm", script: "Hi" },
    ]) {
      await expect(
        synthesizeOpenRouterSpeech({
          ...call,
          apiKey: "synthetic",
          signal: signal(),
          maxBytes: HOSTED_SPEECH_LIMITS.outputBytes,
          operations: [],
        }),
      ).rejects.toMatchObject({ kind: "invalid_request" });
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects wrong MIME, invalid MP3, byte overflow, and provider refusal without a cost request", async () => {
    for (const response of [
      new Response(new Uint8Array(mp3), { headers: { "Content-Type": "text/plain" } }),
      new Response("invalid", { headers: { "Content-Type": "audio/mpeg" } }),
      new Response(new Uint8Array(mp3), { headers: { "Content-Type": "audio/mpeg" } }),
      new Response(null, { status: 403 }),
    ]) {
      stubFetch(async () => response);
      await expect(
        synthesizeOpenRouterSpeech({
          shape: "clone",
          model: fish,
          apiKey: "synthetic",
          script: "Hello",
          reference: wav,
          transcript: null,
          signal: signal(),
          maxBytes: 100,
          operations: [],
        }),
      ).rejects.toThrow();
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      fetchSpy?.mockRestore();
    }
  });

  it("aborts pending response reads and rejects pre-cancelled transport calls before fetch", async () => {
    const controller = new AbortController();
    let cancelled = false;
    const response = new Response(
      new ReadableStream({
        cancel() {
          cancelled = true;
        },
      }),
    );
    const read = readBoundedResponse(response, 100, controller.signal);
    controller.abort();
    await expect(read).rejects.toThrow();
    expect(cancelled).toBe(true);
    stubFetch(async () => {
      throw new Error("Unexpected request");
    });
    await expect(
      createGoogleSpeechTransport("google", "synthetic").create("Warm", "gemini-3.8-flash-tts", controller.signal, []),
    ).rejects.toThrow();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("rejects a truncated MP3 frame and refuses oversized conversion without trimming audio", async () => {
    await expect(
      validateSpeechAudio(mp3.subarray(0, -1), "audio/mpeg", HOSTED_SPEECH_LIMITS.outputBytes),
    ).rejects.toThrow();
    await expect(normalizeVoiceSampleToWav(wav, signal(), 100)).rejects.toThrow();
    const normalized = await normalizeVoiceSampleToWav(wav, signal(), HOSTED_SPEECH_LIMITS.referenceBytes);
    await expect(
      validateSpeechAudio(normalized, "audio/wav", HOSTED_SPEECH_LIMITS.referenceBytes),
    ).resolves.toBeUndefined();
  });

  it("enforces hosted text and reference limits before sending a synthesis request", async () => {
    stubFetch(async () => {
      throw new Error("Unexpected synthesis");
    });
    const target = {
      kind: "hosted-model" as const,
      endpoint: null,
      owner: { kind: "server" as const, ownerId: 1 },
      model: speechModelSchema.parse({
        speech_model_id: 1,
        provider: "openrouter",
        codename: "fish-audio/s2.1-pro",
        voice_mode: "clone",
      }),
      apiKey: "synthetic",
      credentialId: 1,
      credentialRevision: 1,
      credentialProvider: "openrouter",
    };
    const base = {
      target,
      endpoint: null,
      endpointApiKey: "",
      elevenLabsApiKey: "",
      script: "Hello",
      source: { kind: "clone-buffer" as const, refAudio: wav, refText: null },
    };
    for (const overrides of [
      { script: "x".repeat(HOSTED_SPEECH_LIMITS.scriptCharacters + 1) },
      { voiceInstructions: "x".repeat(HOSTED_SPEECH_LIMITS.directionCharacters + 1) },
      {
        source: {
          kind: "clone-buffer" as const,
          refAudio: wav,
          refText: "x".repeat(HOSTED_SPEECH_LIMITS.transcriptCharacters + 1),
        },
      },
      {
        source: {
          kind: "clone-buffer" as const,
          refAudio: createSpeechWav(SPEECH_SAMPLE_MAX_DURATION_SECS + 1),
          refText: null,
        },
      },
      { source: { kind: "design" as const, designPrompt: "Warm narration" } },
    ]) {
      expect((await synthesizeVoiceMessage({ ...base, ...overrides })).errorKind).toBe("invalid_request");
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
