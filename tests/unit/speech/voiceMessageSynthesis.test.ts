import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from "bun:test";
import { parseBuffer } from "music-metadata";
import { resolvePresetTtsVoice } from "@/db/seed/catalog/personas";
import { speechModelSchema, type CustomEndpointRow } from "@/types/db/schema";
import type { TtsCloneResult } from "@/providers/custom/styles/ttsCloningAdapter";
import * as realElevenLabsTts from "@/utils/audio/elevenLabsTts";
import * as realTtsCloningAdapter from "@/providers/custom/styles/ttsCloningAdapter";
import * as realTtsOpenAIAdapter from "@/providers/custom/styles/ttsOpenAICompatibleAdapter";
import * as realTtsVoiceDesignAdapter from "@/providers/custom/styles/ttsVoiceDesignAdapter";
import { createScopedModuleMocker } from "../../helpers/mockSurface";
import { resolveVoiceSourceCapabilities } from "@/utils/speech/voiceSourceCapabilities";
import { synthesizeVoiceMessage, type ResolvedVoiceSource } from "@/utils/speech/voiceMessageSynthesis";
import type { ElevenLabsSpeechTarget } from "@/utils/provider/speechEndpointResolver";
import * as speechTargets from "@/utils/provider/speechEndpointResolver";
import * as speechRepository from "@/utils/db/repositories/SpeechRepository";
import { statRepository } from "@/utils/db/repositories/StatRepository";
import * as speechStorage from "@/utils/storage/voiceSampleStorage";
import * as openrouter from "@/providers/openrouter/openrouterSpeech";
import { HostedSpeechError } from "@/utils/speech/hostedSpeech";
import { createSpeechWav } from "../../helpers/speechAudio";

type VoiceMode = "clone" | "voice-design" | "auto";

const backendCalls: string[] = [];
const cloneRequests: Array<Record<string, unknown>> = [];
const designRequests: Array<Record<string, unknown>> = [];
const elevenLabsRequests: Array<{ modelId: string; voiceSettings?: Record<string, unknown> }> = [];

const OK_RESULT: TtsCloneResult = {
  success: true,
  audioBuffer: Buffer.from("audio"),
  contentType: "audio/wav",
  extension: "wav",
  cleanedCaptionText: "script",
};

const cloneMock = mock(async (request: Record<string, unknown>) => {
  backendCalls.push("clone");
  cloneRequests.push(request);
  return OK_RESULT;
});
const cloneBufferMock = mock(async (request: Record<string, unknown>) => {
  backendCalls.push("clone-buffer");
  cloneRequests.push(request);
  return OK_RESULT;
});
const designMock = mock(async (request: Record<string, unknown>) => {
  backendCalls.push("design");
  designRequests.push(request);
  return OK_RESULT;
});
const elevenLabsMock = mock(async (request: { modelId: string; voiceSettings?: Record<string, unknown> }) => {
  backendCalls.push("elevenlabs");
  elevenLabsRequests.push(request);
  return { success: true, audioBuffer: Buffer.from("audio"), contentType: "audio/mpeg", extension: "mp3" };
});
const openAiTtsMock = mock(async (request: Record<string, unknown>) => {
  backendCalls.push("openai-compatible-tts");
  cloneRequests.push(request);
  return OK_RESULT;
});

const scopedMock = createScopedModuleMocker(mock, {
  "@/providers/custom/styles/ttsCloningAdapter": realTtsCloningAdapter,
  "@/providers/custom/styles/ttsOpenAICompatibleAdapter": realTtsOpenAIAdapter,
  "@/providers/custom/styles/ttsVoiceDesignAdapter": realTtsVoiceDesignAdapter,
  "@/utils/audio/elevenLabsTts": realElevenLabsTts,
});

// Overrides stay plain own properties on ESM namespace factories so createScopedModuleMocker can restore real
// adapters when the scope closes.
scopedMock.module("@/providers/custom/styles/ttsCloningAdapter", () => ({
  ...realTtsCloningAdapter,
  synthesizeSpeechViaTtsClone: cloneMock,
  synthesizeSpeechViaTtsCloneBuffer: cloneBufferMock,
}));

scopedMock.module("@/providers/custom/styles/ttsVoiceDesignAdapter", () => ({
  ...realTtsVoiceDesignAdapter,
  synthesizeSpeechViaTtsVoiceDesign: designMock,
}));

scopedMock.module("@/utils/audio/elevenLabsTts", () => ({
  ...realElevenLabsTts,
  synthesizeSpeechWithElevenLabs: elevenLabsMock,
}));

scopedMock.module("@/providers/custom/styles/ttsOpenAICompatibleAdapter", () => ({
  ...realTtsOpenAIAdapter,
  synthesizeSpeechViaOpenAICompatibleTts: openAiTtsMock,
}));

function makeEndpoint(options: {
  apiStyle?: CustomEndpointRow["api_style"];
  voiceMode?: VoiceMode;
  scriptMarkup?: string;
  supportsInstruct?: boolean;
}): CustomEndpointRow {
  return {
    label: "Speech",
    api_style: options.apiStyle ?? "tts-clone",
    endpoint_url: "https://speech.example.test",
    extra_config: {
      ...(options.voiceMode ? { voice_mode: options.voiceMode } : {}),
      ...(options.scriptMarkup ? { script_markup: options.scriptMarkup } : {}),
      ...(options.supportsInstruct !== undefined ? { supports_instruct: options.supportsInstruct } : {}),
    },
  } as unknown as CustomEndpointRow;
}

function elevenLabsTarget(codename = "eleven_v4"): ElevenLabsSpeechTarget {
  return {
    kind: "hosted-model",
    endpoint: null,
    apiKey: "elevenlabs-key",
    model: speechModelSchema.parse({ speech_model_id: 9, provider: "elevenlabs", codename, voice_mode: "clone" }),
    owner: { kind: "server", ownerId: 1 },
    credentialId: 3,
    credentialRevision: 1,
    credentialProvider: "elevenlabs",
  } as ElevenLabsSpeechTarget;
}

async function dispatch(
  endpoint: CustomEndpointRow | ElevenLabsSpeechTarget | null,
  source: ResolvedVoiceSource,
  overrides: {
    voiceInstructions?: string;
    elevenLabsVoiceSettings?: Record<string, unknown>;
  } = {},
) {
  backendCalls.length = 0;
  cloneRequests.length = 0;
  designRequests.length = 0;
  elevenLabsRequests.length = 0;

  const hosted = endpoint && "kind" in endpoint ? endpoint : null;
  const result = await synthesizeVoiceMessage({
    ...(hosted ? { target: hosted } : {}),
    endpoint: hosted ? null : (endpoint as CustomEndpointRow | null),
    endpointApiKey: "endpoint-key",
    source,
    script: "Good morning",
    ...(overrides.voiceInstructions ? { voiceInstructions: overrides.voiceInstructions } : {}),
    ...(overrides.elevenLabsVoiceSettings ? { elevenLabsVoiceSettings: overrides.elevenLabsVoiceSettings } : {}),
  });

  return { calls: [...backendCalls], result };
}

const DESIGN_SOURCE: ResolvedVoiceSource = { kind: "design", designPrompt: "Warm and unhurried" };
const CLONE_SOURCE: ResolvedVoiceSource = { kind: "clone", voiceSampleId: 12 };
const CLONE_BUFFER_SOURCE: ResolvedVoiceSource = {
  kind: "clone-buffer",
  refAudio: Buffer.from("ref"),
  refText: "reference words",
};
const ELEVENLABS_SOURCE: ResolvedVoiceSource = { kind: "elevenlabs", voiceId: "voice-abc" };

it("keeps saved persona voice materials off personal Breeze endpoints", async () => {
  const endpoint = makeEndpoint({ apiStyle: "breeze-tts-2" });
  const target = { kind: "custom-endpoint", endpoint, apiKey: "", owner: { kind: "personal", ownerId: 1 } } as const;
  for (const source of [CLONE_SOURCE, { kind: "design", designPrompt: "Warm voice", personaId: 2 }] as const) {
    expect(
      await synthesizeVoiceMessage({ target, endpoint, endpointApiKey: "", source, script: "Hello" }),
    ).toMatchObject({
      success: false,
      errorKind: "invalid_request",
    });
  }
  expect(
    await synthesizeVoiceMessage({
      target,
      endpoint,
      endpointApiKey: "",
      source: CLONE_BUFFER_SOURCE,
      script: "Hello",
    }),
  ).toMatchObject({ success: true });
});

describe("synthesizeVoiceMessage design sources", () => {
  it("reports the custom target label independently of nullable or blank model metadata", async () => {
    for (const modelName of [null, "", "   ", "custom-model"]) {
      const endpoint = { ...makeEndpoint({ voiceMode: "voice-design" }), model_name: modelName };
      const result = await synthesizeVoiceMessage({
        target: { kind: "custom-endpoint", endpoint, apiKey: "endpoint-key", owner: { kind: "server", ownerId: 1 } },
        endpoint,
        endpointApiKey: "endpoint-key",
        script: "Hello",
        source: DESIGN_SOURCE,
      });
      expect(result.success).toBe(true);
      expect(result.targetLabel).toBe(endpoint.label);
      expect(result.attempts?.[0]?.model).toBe(modelName ?? "");
    }
  });

  it("reaches the design adapter on a dedicated voice-design endpoint", async () => {
    const { calls, result } = await dispatch(makeEndpoint({ voiceMode: "voice-design" }), DESIGN_SOURCE);

    expect(calls).toEqual(["design"]);
    expect(result.success).toBe(true);
    expect(result.backendKey).toBe("tts-voice-design");
  });

  it("reaches the design adapter on an auto endpoint", async () => {
    // The regression this file exists for: `isVoiceDesignEndpoint` is false for `auto`, so gating
    // the design branch on it disabled voice design on every mixed deployment.
    const { calls, result } = await dispatch(makeEndpoint({ voiceMode: "auto" }), DESIGN_SOURCE);

    expect(calls).toEqual(["design"]);
    expect(result.success).toBe(true);
    expect(result.backendKey).toBe("tts-voice-design");
  });

  it("sends the design prompt and delivery direction, not the spoken script", async () => {
    await dispatch(makeEndpoint({ voiceMode: "auto" }), DESIGN_SOURCE, {
      voiceInstructions: "sound sleepy and quiet",
    });

    expect(designRequests[0]).toMatchObject({
      designPrompt: "Warm and unhurried",
      voiceInstructions: "sound sleepy and quiet",
      script: "Good morning",
      apiKey: "endpoint-key",
    });
  });

  it("refuses a design source on a clone-only endpoint without reaching a backend", async () => {
    const { calls, result } = await dispatch(makeEndpoint({ voiceMode: "clone" }), DESIGN_SOURCE);

    expect(calls).toEqual([]);
    expect(result.success).toBe(false);
    expect(result.backendKey).toBe("tts-voice-design");
    expect(result.details).toContain("does not support instruct-based voice design");
  });

  it("refuses a design source on ElevenLabs without reaching a backend", async () => {
    const { calls, result } = await dispatch(elevenLabsTarget(), DESIGN_SOURCE);

    expect(calls).toEqual([]);
    expect(result.success).toBe(false);
    expect(result.errorKind).toBe("invalid_request");
  });

  it("refuses a design source when no endpoint is active", async () => {
    const { calls, result } = await dispatch(null, DESIGN_SOURCE);

    expect(calls).toEqual([]);
    expect(result.success).toBe(false);
    expect(result.backendKey).toBe("tts-voice-design");
  });
});

describe("synthesizeVoiceMessage clone sources", () => {
  it("reaches the sample-loading clone adapter on a clone endpoint", async () => {
    const { calls, result } = await dispatch(makeEndpoint({ voiceMode: "clone" }), CLONE_SOURCE);

    expect(calls).toEqual(["clone"]);
    expect(cloneRequests[0]).toMatchObject({ voiceSampleId: 12, apiKey: "endpoint-key" });
    expect(result.backendKey).toBe("tts-clone");
  });

  it("reaches the sample-loading clone adapter on an auto endpoint", async () => {
    const { calls } = await dispatch(makeEndpoint({ voiceMode: "auto" }), CLONE_SOURCE);

    expect(calls).toEqual(["clone"]);
  });

  it("reaches the buffer clone adapter for an ad-hoc upload and carries the reference transcript", async () => {
    const { calls } = await dispatch(makeEndpoint({ voiceMode: "auto" }), CLONE_BUFFER_SOURCE);

    expect(calls).toEqual(["clone-buffer"]);
    expect(cloneRequests[0]).toMatchObject({ refText: "reference words" });
  });

  it("reads the bundled reference and preserves its transcript with delivery instructions", async () => {
    const preset = resolvePresetTtsVoice(3585, "ja");
    if (!preset) throw new Error("Missing Japanese preset voice");
    const { reference } = preset;
    const { calls, result } = await dispatch(
      makeEndpoint({ voiceMode: "clone", supportsInstruct: true }),
      { kind: "preset-clone", reference },
      { voiceInstructions: "Speak softly" },
    );
    expect(result.success).toBe(true);
    expect(calls).toEqual(["clone-buffer"]);
    expect(cloneRequests[0]).toMatchObject({
      refAudio: Buffer.from(await Bun.file(reference.file).arrayBuffer()),
      refText: reference.transcript,
      preserveReferenceTranscript: true,
    });
  });

  it("decodes a bundled FLAC to PCM WAV at its original sample rate for a local clone", async () => {
    const preset = resolvePresetTtsVoice(50, "ja");
    if (!preset) throw new Error("Missing Nerine's Japanese preset voice");
    const { reference } = preset;
    const { result } = await dispatch(makeEndpoint({ voiceMode: "clone" }), { kind: "preset-clone", reference });
    expect(result.success).toBe(true);
    const request = cloneRequests[0];
    const audio = request?.refAudio;
    if (!Buffer.isBuffer(audio)) throw new Error("Expected reference audio");
    const { format } = await parseBuffer(audio);
    expect(format).toMatchObject({
      container: "WAVE",
      codec: "PCM",
      numberOfChannels: 1,
      bitsPerSample: 16,
      sampleRate: 48_000,
    });
    expect(request?.refText).toBe(reference.transcript);
  });

  it("forwards clone delivery direction to the clone adapter", async () => {
    const { calls } = await dispatch(makeEndpoint({ voiceMode: "clone", supportsInstruct: true }), CLONE_SOURCE, {
      voiceInstructions: "sound calm and close",
    });

    expect(calls).toEqual(["clone"]);
    expect(cloneRequests[0]).toMatchObject({ voiceInstructions: "sound calm and close" });
  });

  it("forwards clone delivery direction for ad-hoc uploads", async () => {
    const { calls } = await dispatch(
      makeEndpoint({ voiceMode: "clone", supportsInstruct: true }),
      CLONE_BUFFER_SOURCE,
      { voiceInstructions: "speak softly" },
    );

    expect(calls).toEqual(["clone-buffer"]);
    expect(cloneRequests[0]).toMatchObject({ voiceInstructions: "speak softly" });
  });

  it("refuses a clone source on a voice-design-only endpoint without reaching a backend", async () => {
    // Still `api_style === "tts-clone"`, so an api_style-only guard would post a clone-shaped body
    // to an instruct-only server.
    const { calls, result } = await dispatch(makeEndpoint({ voiceMode: "voice-design" }), CLONE_SOURCE);

    expect(calls).toEqual([]);
    expect(result.success).toBe(false);
    expect(result.backendKey).toBe("tts-clone");
  });

  it("refuses an ad-hoc upload on ElevenLabs without reaching a backend", async () => {
    const { calls, result } = await dispatch(elevenLabsTarget(), CLONE_BUFFER_SOURCE);

    expect(calls).toEqual([]);
    expect(result.success).toBe(false);
  });

  it("refuses a clone source when no endpoint is active", async () => {
    const { calls, result } = await dispatch(null, CLONE_SOURCE);

    expect(calls).toEqual([]);
    expect(result.success).toBe(false);
  });
});

describe("stored sample fallback", () => {
  function hosted(mode: "clone" | "design", owner: "server" | "personal"): speechTargets.HostedSpeechTarget {
    return {
      ...elevenLabsTarget(),
      owner: { kind: owner, ownerId: owner === "personal" ? 2 : 1 },
      credentialProvider: "openrouter",
      model: speechModelSchema.parse({
        speech_model_id: mode === "clone" ? 1 : 2,
        provider: "openrouter",
        codename: mode === "clone" ? "fish-audio/s2.1-pro" : "qwen/qwen-audio-3.1-tts-next",
        voice_mode: mode,
      }),
    };
  }

  const design = {
    kind: "custom-endpoint",
    endpoint: makeEndpoint({ voiceMode: "voice-design" }),
    apiKey: "",
    owner: { kind: "server", ownerId: 1 },
  } as const;
  const routing = {
    serverId: 1,
    userId: 2,
    persona: { persona_id: 3, speech_voice_sample_id: 12, speech_voice_design_prompt: "Warm narration" },
    sourceIsExplicit: false,
  };
  const input = {
    target: hosted("clone", "server"),
    source: CLONE_SOURCE,
    script: "[laughs] Hello",
    endpoint: null,
    endpointApiKey: "",
    routing,
  };

  beforeEach(() => {
    designRequests.length = 0;
    spyOn(speechRepository, "loadSpeechRoutingPolicy").mockResolvedValue({
      serverAllowed: true,
      fallbackEnabled: true,
    });
    spyOn(speechRepository, "loadVoiceSampleById").mockResolvedValue({
      sample_id: 12,
      server_id: 1,
      name: "Sample",
      duration_ms: 200,
      file_path: "sample.wav",
    });
    spyOn(speechStorage, "loadStoredVoiceSampleBuffer").mockResolvedValue(createSpeechWav());
    spyOn(speechTargets, "resolveSpeechTargets").mockResolvedValue({ clone: input.target, design });
    spyOn(openrouter, "synthesizeOpenRouterSpeech").mockRejectedValue(new HostedSpeechError("provider_error", 503));
  });
  afterEach(() => mock.restore());

  it.each([
    ["fish-audio/s3-pro", "[soft, measured] <whisper>Hello</whisper>", "Hello"],
    ["paired-tags", "[soft, measured] <whisper>Hello</whisper>", "Hello"],
    ["bracket-tags", "[soft, measured] Hello", "Hello"],
    ["plain", "Hello", "Hello"],
    ["emoji", "😊 Hello", "😊 Hello"],
  ] as const)("sends supported OpenRouter cues for %s and cleans its caption", async (selection, sent, caption) => {
    const script_markup = selection === "fish-audio/s3-pro" ? null : selection;
    const codename = script_markup ? "example/clone" : selection;
    const model = { ...input.target.model, codename, script_markup, is_scoped_registration: script_markup !== null };
    const synthesize = spyOn(openrouter, "synthesizeOpenRouterSpeech").mockResolvedValue(Buffer.from("audio"));
    const result = await synthesizeVoiceMessage({
      ...input,
      target: { ...input.target, model },
      script: "[soft, measured] 😊 <whisper>Hello</whisper>",
      voiceInstructions: "Quietly",
    });
    const request = synthesize.mock.calls[0]?.[0];
    expect(request?.script).toBe(sent);
    expect(request?.direction).toBe("Quietly");
    expect(result).toMatchObject({ success: true, cleanedCaptionText: caption });
  });

  it("rejects a plain OpenRouter script with only delivery cues before requesting speech", async () => {
    const model = {
      ...input.target.model,
      codename: "example/clone",
      script_markup: "plain" as const,
      is_scoped_registration: true,
    };
    const result = await synthesizeVoiceMessage({
      ...input,
      target: { ...input.target, model },
      script: "[soft, measured] 😊",
    });
    expect(result).toMatchObject({ success: false, errorKind: "invalid_request" });
    expect(openrouter.synthesizeOpenRouterSpeech).not.toHaveBeenCalled();
  });

  it("uses the description once after a clone outage and strips bracket cues for plain speech", async () => {
    const result = await synthesizeVoiceMessage(input);
    expect(result).toMatchObject({ success: true, usedSourceFallback: true, effectiveSource: "design" });
    expect(result.attempts?.map(({ errorKind }) => errorKind)).toEqual(["provider_error", undefined]);
    expect(designRequests).toHaveLength(1);
    expect(designRequests[0]).toMatchObject({
      script: "Hello",
      designPrompt: routing.persona.speech_voice_design_prompt,
    });
  });

  it("counts only the attempt that produced speech, under the caller's surface", async () => {
    const stats = spyOn(statRepository, "recordStat").mockImplementation(() => undefined);
    for (const [spokenReply, surface] of [
      [false, "text"],
      [true, "voice_call"],
    ] as const) {
      stats.mockClear();
      expect(await synthesizeVoiceMessage({ ...input, spokenReply })).toMatchObject({ success: true });
      expect(stats.mock.calls.flatMap(([entry]) => (entry.metric === "speech_synthesized" ? [entry] : []))).toEqual([
        { serverId: 1, userId: 2, metric: "speech_synthesized", metricKey: `${surface}:tts-clone` },
      ]);
    }
  });

  it("uses the description when the stored file is missing or unreadable", async () => {
    for (const audio of [null, Buffer.alloc(0), Buffer.from("corrupt audio")]) {
      spyOn(speechStorage, "loadStoredVoiceSampleBuffer").mockResolvedValue(audio);
      const result = await synthesizeVoiceMessage(input);
      expect(result).toMatchObject({ success: true, usedSourceFallback: true, effectiveSource: "design" });
      expect(result.attempts?.[0].errorKind).toBe("voice_sample_unavailable");
    }
    expect(openrouter.synthesizeOpenRouterSpeech).not.toHaveBeenCalled();
  });

  it("keeps the original clone error when Design cannot fit the script", async () => {
    spyOn(speechTargets, "resolveSpeechTargets").mockResolvedValue({
      clone: input.target,
      design: hosted("design", "personal"),
    });
    spyOn(openrouter, "synthesizeOpenRouterSpeech")
      .mockRejectedValueOnce(new HostedSpeechError("quota", 429))
      .mockRejectedValueOnce(new HostedSpeechError("script_too_long"));
    const result = await synthesizeVoiceMessage({ ...input, script: "x".repeat(1100) });
    expect(openrouter.synthesizeOpenRouterSpeech).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({ success: false, errorKind: "quota", effectiveSource: "clone" });
    expect(result.attempts?.at(-1)?.owner.kind).toBe("server");
  });

  it("never switches an explicit source or model, invalid script, missing description or cancelled request", async () => {
    for (const overrides of [
      { routing: { ...routing, sourceIsExplicit: true } },
      { modelIsExplicit: true },
      { script: "" },
      { routing: { ...routing, persona: { ...routing.persona, speech_voice_design_prompt: null } } },
    ]) {
      const result = await synthesizeVoiceMessage({ ...input, ...overrides });
      expect(result.success).toBe(false);
      expect(result.attempts?.map(({ source }) => source)).toEqual(["clone"]);
    }
    const controller = new AbortController();
    spyOn(openrouter, "synthesizeOpenRouterSpeech").mockImplementationOnce(async () => {
      controller.abort();
      throw new HostedSpeechError("provider_error", 503);
    });
    const cancelled = await synthesizeVoiceMessage({ ...input, abortSignal: controller.signal });
    expect(cancelled.errorKind).toBe("cancelled");
    expect(designRequests).toHaveLength(0);
  });

  it("tries the server clone before the personal description and respects server fallback opt-out", async () => {
    const personal = { ...input, target: hosted("clone", "personal") };
    spyOn(speechTargets, "resolveSpeechTargets").mockImplementation(async (_, userId) => ({
      clone: userId ? personal.target : input.target,
      design: userId ? hosted("design", "personal") : design,
    }));
    spyOn(openrouter, "synthesizeOpenRouterSpeech").mockImplementation(async (request) => {
      if (request.shape === "clone") throw new HostedSpeechError("provider_error", 503);
      return Buffer.from("audio");
    });
    const result = await synthesizeVoiceMessage(personal);
    expect(result).toMatchObject({ success: true, usedSourceFallback: true, effectiveSource: "design" });
    expect(result.attempts?.map(({ owner, source }) => [owner.kind, source])).toEqual([
      ["personal", "clone"],
      ["server", "clone"],
      ["personal", "design"],
    ]);
    spyOn(speechRepository, "loadSpeechRoutingPolicy").mockResolvedValue({
      serverAllowed: true,
      fallbackEnabled: false,
    });
    spyOn(speechTargets, "resolveSpeechTargets").mockResolvedValue({ clone: personal.target, design });
    const failed = await synthesizeVoiceMessage(personal);
    expect(failed.success).toBe(false);
    expect(failed.attempts?.map(({ owner }) => owner.kind)).toEqual(["personal"]);
  });

  it("can use server Design when the personal credential cannot resolve, unless BYOK forbids it", async () => {
    const personal = { ...input, target: hosted("clone", "personal") };
    spyOn(speechStorage, "loadStoredVoiceSampleBuffer").mockResolvedValue(null);
    spyOn(speechTargets, "resolveSpeechTargets").mockImplementation(async (_, userId) => ({
      clone: userId ? personal.target : null,
      design: userId ? null : design,
    }));
    const result = await synthesizeVoiceMessage(personal);
    expect(result).toMatchObject({ success: true, usedServerFallback: true, usedSourceFallback: true });
    spyOn(speechRepository, "loadSpeechRoutingPolicy").mockResolvedValue({
      serverAllowed: false,
      fallbackEnabled: true,
    });
    const blocked = await synthesizeVoiceMessage(personal);
    expect(blocked.errorKind).toBe("voice_sample_unavailable");
    expect(designRequests).toHaveLength(1);
  });

  it.each([
    ["paired-tags", "[soft laugh] <whisper>Hello</whisper>"],
    ["emoji", "😊 Hello"],
    ["bracket-tags", "[soft, measured] Hello"],
  ] as const)("strips %s cues when switching to a plain Design target", async (scriptMarkup, script) => {
    cloneMock.mockResolvedValueOnce({ success: false, errorKind: "request_failed" });
    const result = await synthesizeVoiceMessage({
      ...input,
      target: { ...design, endpoint: makeEndpoint({ voiceMode: "clone", scriptMarkup }) },
      script,
    });
    expect(result.success).toBe(true);
    expect(designRequests[0]?.script).toBe("Hello");
  });
});

describe("synthesizeVoiceMessage ElevenLabs sources", () => {
  it("speaks with the selected ElevenLabs model", async () => {
    for (const codename of ["eleven_v4", "eleven_v4_turbo", "eleven_multilingual_v2"]) {
      const { calls, result } = await dispatch(elevenLabsTarget(codename), ELEVENLABS_SOURCE);

      expect(calls).toEqual(["elevenlabs"]);
      expect(elevenLabsRequests[0]?.modelId).toBe(codename);
      expect(result.backendKey).toBe("elevenlabs");
    }
  });

  it("refuses without an ElevenLabs credential, without reaching a backend", async () => {
    const { calls, result } = await dispatch(null, ELEVENLABS_SOURCE);

    expect(calls).toEqual([]);
    expect(result.success).toBe(false);
    expect(result.backendKey).toBe("elevenlabs");
  });

  it("forwards per-invocation voice settings, and omits them when absent", async () => {
    await dispatch(elevenLabsTarget(), ELEVENLABS_SOURCE, { elevenLabsVoiceSettings: { stability: 0.3 } });
    expect(elevenLabsRequests.map((request) => request.voiceSettings)).toEqual([{ stability: 0.3 }]);

    await dispatch(elevenLabsTarget(), ELEVENLABS_SOURCE);
    // Absent, not `{}`: the request body has to stay byte-identical to the provider defaults.
    expect(elevenLabsRequests.map((request) => request.voiceSettings)).toEqual([undefined]);
  });
});

describe("design-shape capability", () => {
  it("is true for auto, exactly where the dedicated-endpoint predicate is false", () => {
    // Dedicated-endpoint predicates exclude `auto` endpoints, so dispatch guards must check `acceptsDesignShape`
    // instead.
    const auto = makeEndpoint({ voiceMode: "auto" });

    expect(resolveVoiceSourceCapabilities(auto).acceptsDesignShape).toBe(true);
  });

  it("is false for a missing endpoint on every shape", () => {
    for (const endpoint of [null, undefined]) {
      expect(resolveVoiceSourceCapabilities(endpoint)).toEqual({
        acceptsCloneShape: false,
        acceptsDesignShape: false,
        cloneInstructionsAvailable: false,
      });
    }
  });
});

describe("server-voice dispatch", () => {
  const SERVER_VOICE_SOURCE: ResolvedVoiceSource = { kind: "server-voice", voiceName: "tomori" };

  it("routes a server voice name to the OpenAI-compatible adapter", async () => {
    const { calls, result } = await dispatch(makeEndpoint({ apiStyle: "openai-compatible-tts" }), SERVER_VOICE_SOURCE);

    expect(calls).toEqual(["openai-compatible-tts"]);
    expect(result.success).toBe(true);
    expect(result.backendKey).toBe("openai-compatible-tts");
    expect(cloneRequests[0]).toMatchObject({ voiceName: "tomori" });
  });

  it("refuses without an endpoint, without reaching a backend", async () => {
    const { calls, result } = await dispatch(null, SERVER_VOICE_SOURCE);

    expect(calls).toEqual([]);
    expect(result.success).toBe(false);
    expect(result.backendKey).toBe("openai-compatible-tts");
    expect(result.details).toContain("No OpenAI-compatible speech endpoint");
  });
});
