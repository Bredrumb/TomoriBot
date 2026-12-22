import { initializeLocalizer } from "@/utils/text/localizer";
import { localizedCopy } from "../../helpers/localeCases";
import { redactToolParametersForStorage } from "@/utils/tools/toolParameterRedaction";
import { createPersona } from "../../helpers/fixtures";
import { personaSpriteSchema } from "@/types/db/schema";
import { clearPersonaSpriteCache, setPersonaSpriteCache } from "@/utils/cache/personaSpriteCacheStore";
import { buildPersonaSpriteContextItem } from "@/utils/text/context/personaSprites";
// Downstream collaborators (including delivery) are stubbed to succeed so a failing stub never masks the tool's own
// refusal error.
import { beforeAll, describe, expect, it, mock } from "bun:test";
import { speechModelSchema, type CustomEndpointRow } from "@/types/db/schema";
import type { ToolContext, ToolAssemblyState, ToolResult } from "@/types/tool/interfaces";
import type { ResolvedVoiceSource } from "@/utils/speech/voiceMessageSynthesis";
import * as realSpeechEndpointResolver from "@/utils/provider/speechEndpointResolver";
import * as realVoiceMessageSynthesis from "@/utils/speech/voiceMessageSynthesis";
import * as realVoiceMessageDelivery from "@/utils/discord/webhook/voiceMessageDelivery";
import * as realVoiceMessageMetadata from "@/utils/audio/voiceMessageMetadata";
import { createScopedModuleMocker } from "../../helpers/mockSurface";
import { GenerateVoiceMessageTool, VOICE_TOOL_VARIANTS } from "@/tools/functionCalls/generateVoiceMessageTool";
import { DiscordDeliveryError } from "@/utils/discord/webhook/deliveryOutcome";

beforeAll(initializeLocalizer);

type VoiceMode = "clone" | "voice-design" | "auto";

let activeEndpoint: CustomEndpointRow | null = null;
type SpeechTargets = Awaited<ReturnType<typeof realSpeechEndpointResolver.resolveSpeechTargets>>;
let hostedTargets: SpeechTargets | null = null;
const resolvedOwners: Array<number | null | undefined> = [];
const synthesisRequests: realVoiceMessageSynthesis.VoiceMessageSynthesisRequest[] = [];
let synthesisResultOverride: Partial<realVoiceMessageSynthesis.VoiceMessageSynthesisResult> = {};
function hostedTarget(mode: "design" | "clone"): realSpeechEndpointResolver.SpeechTargetResult {
  return {
    kind: "hosted-model",
    endpoint: null,
    owner: { kind: mode === "design" ? "personal" : "server", ownerId: 1 },
    credentialId: 12,
    credentialRevision: 1,
    credentialProvider: mode === "design" ? "google" : "openrouter",
    apiKey: "synthetic-key",
    model: speechModelSchema.parse({
      speech_model_id: 1,
      voice_mode: mode,
      provider: mode === "design" ? "google" : "openrouter",
      codename: mode === "design" ? "gemini-3.8-flash-tts" : "fish-audio/s3-pro",
    }),
  };
}
const dispatchedSources: ResolvedVoiceSource[] = [];
const dispatchedSignals: Array<AbortSignal | undefined> = [];
let deliveryCount = 0;
let deliveryError: DiscordDeliveryError | undefined;
let captionCount = 0;
const deliveryTargets: realVoiceMessageDelivery.VoiceDeliveryTarget[] = [];
const captionTargets: realVoiceMessageDelivery.VoiceDeliveryTarget[] = [];

const endpointResolverMock = mock(
  async (serverId: number): Promise<realSpeechEndpointResolver.SpeechTargetResult | null> =>
    activeEndpoint
      ? {
          kind: "custom-endpoint",
          endpoint: activeEndpoint,
          apiKey: "endpoint-key",
          owner: { kind: "server", ownerId: serverId },
        }
      : null,
);

const synthesizeMock = mock(async (request: realVoiceMessageSynthesis.VoiceMessageSynthesisRequest) => {
  synthesisRequests.push(request);
  dispatchedSources.push(request.source);
  dispatchedSignals.push(request.abortSignal);
  return {
    success: true,
    backendKey: "tts-clone" as const,
    audioBuffer: Buffer.from("audio"),
    contentType: "audio/wav",
    extension: "wav",
    cleanedCaptionText: "",
    ...synthesisResultOverride,
  };
});

const scopedMock = createScopedModuleMocker(mock, {
  "@/utils/provider/speechEndpointResolver": realSpeechEndpointResolver,
  "@/utils/speech/voiceMessageSynthesis": realVoiceMessageSynthesis,
  "@/utils/discord/webhook/voiceMessageDelivery": realVoiceMessageDelivery,
  "@/utils/audio/voiceMessageMetadata": realVoiceMessageMetadata,
});

scopedMock.module("@/utils/provider/speechEndpointResolver", () => ({
  ...realSpeechEndpointResolver,
  resolveSpeechTargets: async (serverId: number, userId?: number | null) => {
    resolvedOwners.push(userId);
    if (hostedTargets) return hostedTargets;
    const target = await endpointResolverMock(serverId);
    return { design: target, clone: target };
  },
}));

scopedMock.module("@/utils/speech/voiceMessageSynthesis", () => ({
  ...realVoiceMessageSynthesis,
  synthesizeVoiceMessage: synthesizeMock,
}));

// Returning null exercises the tool's supported plain-attachment fallback without coupling the test to waveform
// generation.
scopedMock.module("@/utils/audio/voiceMessageMetadata", () => ({
  ...realVoiceMessageMetadata,
  generateVoiceMessageMetadata: async () => null,
}));

scopedMock.module("@/utils/discord/webhook/voiceMessageDelivery", () => ({
  ...realVoiceMessageDelivery,
  deliverVoiceMessage: async (input: Parameters<typeof realVoiceMessageDelivery.deliverVoiceMessage>[0]) => {
    deliveryCount += 1;
    deliveryTargets.push(input.target);
    if (deliveryError) throw deliveryError;
    return "message-id";
  },
  postVoiceTranscriptCaption: async (target: realVoiceMessageDelivery.VoiceDeliveryTarget) => {
    captionCount += 1;
    captionTargets.push(target);
  },
}));

function makeEndpoint(voiceMode: VoiceMode): CustomEndpointRow {
  return {
    label: "Speech",
    api_style: "tts-clone",
    endpoint_url: "https://speech.example.test",
    extra_config: { voice_mode: voiceMode },
  } as unknown as CustomEndpointRow;
}

const ELEVENLABS_TARGET: realSpeechEndpointResolver.ElevenLabsSpeechTarget = {
  ...(hostedTarget("clone") as realSpeechEndpointResolver.ElevenLabsSpeechTarget),
  credentialProvider: "elevenlabs",
  model: {
    ...speechModelSchema.parse({
      speech_model_id: 3,
      voice_mode: "clone",
      codename: "eleven_v4",
      provider: "elevenlabs",
    }),
    provider: "elevenlabs",
  },
};
const ELEVENLABS_CLONE: SpeechTargets = { design: null, clone: ELEVENLABS_TARGET, elevenLabs: ELEVENLABS_TARGET };

const OPENAI_TTS_ENDPOINT = {
  label: "VoxCPM",
  api_style: "openai-compatible-tts",
  endpoint_url: "https://tts.example.test",
  extra_config: {},
} as unknown as CustomEndpointRow;

interface PersonaVoiceFields {
  speech_voice_sample_id?: number | null;
  speech_voice_design_prompt?: string | null;
  speech_voice_id?: string | null;
  speech_voice_name?: string | null;
  voice_source_priority?: "design" | "clone";
}

function makeContext(fields: PersonaVoiceFields): ToolContext {
  return {
    channel: {},
    locale: "en-US",
    tomoriState: createPersona(fields),
  } as unknown as ToolContext;
}

async function runTool(
  fields: PersonaVoiceFields,
  endpoint: CustomEndpointRow | SpeechTargets | null,
): Promise<{ source: ResolvedVoiceSource | null; error: string | null; failure: ToolResult["failure"] }> {
  const targets = endpoint && "clone" in endpoint ? endpoint : null;
  activeEndpoint = targets ? null : (endpoint as CustomEndpointRow | null);
  hostedTargets = targets;
  dispatchedSources.length = 0;

  const result = await new GenerateVoiceMessageTool().execute(
    { title: "test", script: "Good morning" },
    makeContext(fields),
  );

  return {
    source: dispatchedSources[0] ?? null,
    error: result.success ? null : (result.error ?? null),
    failure: result.failure,
  };
}

const SAMPLE = { speech_voice_sample_id: 12 };
const DESIGN_PROMPT = { speech_voice_design_prompt: "Warm and unhurried" };
const ELEVENLABS_VOICE = { speech_voice_id: "voice-abc" };

describe("GenerateVoiceMessageTool source ladder", () => {
  it("passes an explicit sprite to both audio and transcript without changing speech directions", async () => {
    activeEndpoint = makeEndpoint("clone");
    hostedTargets = null;
    const context = makeContext(SAMPLE);
    context.tomoriState.config.voice_transcript_chat_mode = true;
    const personaId = context.tomoriState.persona_id ?? 1;
    const sprite = personaSpriteSchema.parse({
      persona_id: personaId,
      sprite_name: "joy",
      sprite_key: "joy",
      avatar_url: "https://example.com/joy.png",
    });
    setPersonaSpriteCache(personaId, [sprite]);
    const item = await buildPersonaSpriteContextItem({
      client: context.client,
      guildId: "guild",
      tomoriState: context.tomoriState,
      tomoriConfig: context.tomoriState.config,
      botName: "Juno",
      isUserImpersonation: false,
      convertMentions: async (text) => text,
    });
    context.contextItems = item ? [item] : [];
    synthesisResultOverride = { cleanedCaptionText: "hello" };
    try {
      const result = await new GenerateVoiceMessageTool().execute(
        { title: "greeting", script: "hello", sprite: "joy", voice_instructions: "whisper" },
        context,
      );
      expect(result.success).toBe(true);
      expect(deliveryTargets.at(-1)?.personaPost?.appearance).toEqual({ kind: "sprite", sprite });
      expect(captionTargets.at(-1)).toBe(deliveryTargets.at(-1));
      expect(synthesisRequests.at(-1)?.voiceInstructions).toBe("whisper");
    } finally {
      synthesisResultOverride = {};
      clearPersonaSpriteCache();
    }
  });

  it("rejects malformed, unadvertised, and deleted sprites before synthesis", async () => {
    const context = makeContext(SAMPLE);
    const personaId = context.tomoriState.persona_id ?? 1;
    const sprite = personaSpriteSchema.parse({
      persona_id: personaId,
      sprite_name: "joy",
      sprite_key: "joy",
      avatar_url: "https://example.com/joy.png",
    });
    setPersonaSpriteCache(personaId, [sprite]);
    const item = await buildPersonaSpriteContextItem({
      client: context.client,
      guildId: "guild",
      tomoriState: context.tomoriState,
      tomoriConfig: context.tomoriState.config,
      botName: "Juno",
      isUserImpersonation: false,
      convertMentions: async (text) => text,
    });
    context.contextItems = item ? [item] : [];
    const tool = new GenerateVoiceMessageTool();
    const before = synthesisRequests.length;
    try {
      for (const selection of [42, "unknown", "\njoy"]) {
        const result = await tool.execute({ title: "greeting", script: "hello", sprite: selection }, context);
        expect(result.success).toBe(false);
        expect(result.error).toBe(localizedCopy("en-US", "tools.sprite_selection.invalid"));
      }
      setPersonaSpriteCache(personaId, []);
      const removed = await tool.execute({ title: "greeting", script: "hello", sprite: "joy" }, context);
      expect(removed.success).toBe(false);
      expect(removed.error).toBe(localizedCopy("en-US", "tools.sprite_selection.invalid"));
      expect(synthesisRequests).toHaveLength(before);
    } finally {
      clearPersonaSpriteCache();
    }
  });

  it("tells the persona when it used the description after a clone failed", async () => {
    activeEndpoint = makeEndpoint("auto");
    hostedTargets = null;
    synthesisResultOverride = { usedSourceFallback: true, effectiveSource: "design", backendKey: "tts-voice-design" };
    try {
      const result = await new GenerateVoiceMessageTool().execute(
        { title: "greeting", script: "Hello" },
        makeContext({ ...SAMPLE, ...DESIGN_PROMPT, voice_source_priority: "clone" }),
      );
      expect(synthesisRequests.at(-1)?.source.kind).toBe("clone");
      expect(result.message).toContain(
        localizedCopy("en-US", "commands.generate.voice-message.routing_source_fallback"),
      );
      expect(result.data).toMatchObject({ source: "design", mode: "design", usedSourceFallback: true });
    } finally {
      synthesisResultOverride = {};
    }
  });

  it("returns the final target label instead of empty model metadata after fallback", async () => {
    activeEndpoint = makeEndpoint("voice-design");
    hostedTargets = null;
    synthesisResultOverride = {
      targetLabel: "Fallback speech",
      usedServerFallback: true,
      attempts: [
        {
          provider: "tts-clone",
          model: "",
          owner: { kind: "server", ownerId: 1 },
          source: "design",
          synthesisSuccess: true,
          managedProvider: null,
          operations: [],
        },
      ],
    };
    try {
      const result = await new GenerateVoiceMessageTool().execute(
        { title: "invitation", script: "Hello" },
        makeContext(DESIGN_PROMPT),
      );
      expect(result.success).toBe(true);
      expect(result.data).toMatchObject({ target: synthesisResultOverride.targetLabel, usedServerFallback: true });
    } finally {
      synthesisResultOverride = {};
    }
  });

  it("keeps speech input values out of execution history and thought-log details", () => {
    const script = "Synthetic private script";
    const direction = "Synthetic private direction";
    const redacted = redactToolParametersForStorage("generate_voice_message", {
      title: "Private title",
      script,
      voice_instructions: direction,
    });
    expect(redacted).toEqual({ script_characters: script.length, instruction_characters: direction.length });
    expect(JSON.stringify(redacted)).not.toContain(script);
    expect(JSON.stringify(redacted)).not.toContain(direction);
  });
  it("assembles and executes hosted voices for the triggering owner and rejects stale selections", async () => {
    const tool = new GenerateVoiceMessageTool();
    for (const mode of ["design", "clone"] as const) {
      const persona = createPersona(mode === "design" ? DESIGN_PROMPT : SAMPLE);
      const speechToolState: NonNullable<ToolAssemblyState["speechToolState"]> = { userId: 1 };
      const state: ToolAssemblyState = {
        server_id: "1",
        speechToolState,
        activePersonaHasElevenlabsVoice: true,
        activePersonaVoiceDesignPrompt: persona.speech_voice_design_prompt,
        activePersonaVoiceSampleId: persona.speech_voice_sample_id,
        activePersonaVoiceId: null,
        activePersonaVoiceSourcePriority: "design",
        llm: persona.llm,
        config: persona.config,
      };
      hostedTargets = { design: hostedTarget("design"), clone: hostedTarget("clone") };
      resolvedOwners.length = 0;
      synthesisRequests.length = 0;
      const assembled = await tool.assembleForContext({ provider: "google", state });
      expect(assembled?.parameters.properties.script?.description).toBe(
        VOICE_TOOL_VARIANTS[mode === "design" ? "voice-design" : "paired-tags"].scriptDescription,
      );
      const context = {
        ...makeContext(mode === "design" ? DESIGN_PROMPT : SAMPLE),
        internalUserId: 1,
        streamContext: { speechToolState },
        locale: "en-US",
      } as ToolContext;
      const result = await tool.execute({ title: "test", script: "Hello" }, context);
      expect(result.success).toBe(true);
      expect(synthesisRequests[0]?.target).toEqual(hostedTargets[mode] ?? undefined);
      expect(synthesisRequests[0]?.routing?.sourceIsExplicit).toBe(false);
      expect(resolvedOwners).toEqual([1, 1]);
      const target = hostedTargets[mode];
      if (target?.kind !== "hosted-model") throw new Error("Missing hosted fixture");
      for (const changed of [
        { ...target, credentialRevision: 2 },
        { ...target, apiKey: "synthetic-rotated-provider-key" },
      ]) {
        hostedTargets[mode] = changed;
        synthesisRequests.length = 0;
        const stale = await tool.execute({ title: "test", script: "Hello" }, context);
        expect(stale.success).toBe(false);
        expect(stale.error).toBe(localizedCopy("en-US", "tools.generate_voice_message.stale"));
        expect(synthesisRequests).toHaveLength(0);
      }
    }
    hostedTargets = null;
  });

  it("uses the server's voice, not the last speaker's, when no member pays, and still counts it for them", async () => {
    activeEndpoint = makeEndpoint("clone");
    hostedTargets = null;
    resolvedOwners.length = 0;
    synthesisRequests.length = 0;
    const result = await new GenerateVoiceMessageTool().execute({ title: "test", script: "Hello" }, {
      ...makeContext(SAMPLE),
      borrowsTriggerMessage: true,
      streamContext: { disableYouTubeProcessing: false, triggererUserId: 77 },
    } as ToolContext);
    expect(result.success).toBe(true);
    expect(resolvedOwners).toEqual([null]);
    expect(synthesisRequests[0]).toMatchObject({ routing: { userId: null }, statsUserId: 77 });
  });

  it.each([
    ["Irodori v5", "irodori"],
    ["Studio", "paired-tags"],
  ] as const)("offers %s inline cues and separate delivery instructions for both persona voice sources", async (label, variant) => {
    hostedTargets = null;
    activeEndpoint = makeEndpoint("auto");
    activeEndpoint.label = label;
    activeEndpoint.extra_config = { voice_mode: "auto", script_markup: "paired-tags", supports_instruct: true };
    for (const fields of [SAMPLE, DESIGN_PROMPT]) {
      const persona = createPersona(fields);
      const assembled = await new GenerateVoiceMessageTool().assembleForContext({
        provider: "google",
        state: {
          server_id: "1",
          llm: persona.llm,
          config: persona.config,
          activePersonaHasElevenlabsVoice: false,
          activePersonaVoiceSampleId: persona.speech_voice_sample_id,
          activePersonaVoiceDesignPrompt: persona.speech_voice_design_prompt,
        },
      });
      expect(assembled?.parameters.properties.script.description).toBe(VOICE_TOOL_VARIANTS[variant].scriptDescription);
      expect(assembled?.parameters.properties.voice_instructions).toBeDefined();
    }
  });

  it("accepts an assembled ElevenLabs selection when the persona stores the voice name", async () => {
    const tool = new GenerateVoiceMessageTool();
    const persona = createPersona(ELEVENLABS_VOICE);
    const speechToolState: NonNullable<ToolAssemblyState["speechToolState"]> = { userId: 1 };
    activeEndpoint = null;
    hostedTargets = ELEVENLABS_CLONE;
    dispatchedSources.length = 0;
    await tool.assembleForContext({
      provider: "google",
      state: {
        server_id: "1",
        speechToolState,
        activePersonaHasElevenlabsVoice: true,
        activePersonaVoiceDesignPrompt: null,
        activePersonaVoiceSampleId: null,
        activePersonaVoiceId: ELEVENLABS_VOICE.speech_voice_id,
        activePersonaVoiceSourcePriority: "design",
        llm: persona.llm,
        config: persona.config,
      },
    });
    const result = await tool.execute({ title: "test", script: "Hello" }, {
      ...makeContext({ ...ELEVENLABS_VOICE, speech_voice_name: "Millie" }),
      internalUserId: 1,
      streamContext: { speechToolState },
    } as ToolContext);

    expect(result.error).toBeUndefined();
    expect(dispatchedSources).toEqual([{ kind: "elevenlabs", voiceId: "voice-abc" }]);
  });

  it("uses an ElevenLabs voice from a registered key when no Clone target is selected", async () => {
    const { source, error } = await runTool(ELEVENLABS_VOICE, {
      design: null,
      clone: null,
      elevenLabs: ELEVENLABS_TARGET,
    });

    expect(error).toBeNull();
    expect(source).toEqual({ kind: "elevenlabs", voiceId: "voice-abc" });
  });

  it("uses an ElevenLabs voice when ElevenLabs fills Clone", async () => {
    const { source, error } = await runTool(ELEVENLABS_VOICE, ELEVENLABS_CLONE);

    expect(error).toBeNull();
    expect(source).toEqual({ kind: "elevenlabs", voiceId: "voice-abc" });
  });

  it("prefers the ElevenLabs voice over a sample on an ElevenLabs model", async () => {
    const { source, error } = await runTool({ ...SAMPLE, ...ELEVENLABS_VOICE }, ELEVENLABS_CLONE);

    expect(error).toBeNull();
    expect(source).toEqual({ kind: "elevenlabs", voiceId: "voice-abc" });
  });

  it("routes the persona voice name to the server-voice shape on an OpenAI-compatible TTS endpoint", async () => {
    const { source, error } = await runTool({ ...SAMPLE, ...ELEVENLABS_VOICE }, OPENAI_TTS_ENDPOINT);

    expect(error).toBeNull();
    expect(source).toEqual({ kind: "server-voice", voiceName: "voice-abc" });
  });

  it("prefers the sample over the ElevenLabs voice on a clone endpoint", async () => {
    const { source, error } = await runTool({ ...SAMPLE, ...ELEVENLABS_VOICE }, makeEndpoint("clone"));

    expect(error).toBeNull();
    expect(source).toEqual({ kind: "clone", voiceSampleId: 12 });
  });

  it("uses Clone priority even when both sources exist", async () => {
    const { source, error } = await runTool(
      { ...SAMPLE, ...DESIGN_PROMPT, speech_voice_name: "VoiceDesign", voice_source_priority: "clone" },
      makeEndpoint("auto"),
    );

    expect(error).toBeNull();
    expect(source).toEqual({ kind: "clone", voiceSampleId: 12 });
  });

  it("uses Design priority independently of the voice name", async () => {
    const { source, error } = await runTool(
      { ...SAMPLE, ...DESIGN_PROMPT, voice_source_priority: "design" },
      makeEndpoint("auto"),
    );

    expect(error).toBeNull();
    expect(source).toEqual({ kind: "design", designPrompt: "Warm and unhurried", personaId: 1 });
  });

  it("uses the design prompt on a dedicated voice-design endpoint", async () => {
    const { source, error } = await runTool(DESIGN_PROMPT, makeEndpoint("voice-design"));

    expect(error).toBeNull();
    expect(source).toEqual({ kind: "design", designPrompt: "Warm and unhurried", personaId: 1 });
  });

  it("falls past a design prompt to the sample on a clone endpoint", async () => {
    const { source, error } = await runTool({ ...SAMPLE, ...DESIGN_PROMPT }, makeEndpoint("clone"));

    expect(error).toBeNull();
    expect(source).toEqual({ kind: "clone", voiceSampleId: 12 });
  });

  it("falls past a design prompt to the ElevenLabs voice on an ElevenLabs model", async () => {
    const { source, error } = await runTool({ ...DESIGN_PROMPT, ...ELEVENLABS_VOICE }, ELEVENLABS_CLONE);

    expect(error).toBeNull();
    expect(source).toEqual({ kind: "elevenlabs", voiceId: "voice-abc" });
  });

  it("uses the Clone default when both sources exist", async () => {
    const { source, error } = await runTool(
      { ...SAMPLE, ...DESIGN_PROMPT, speech_voice_name: "Millie" },
      makeEndpoint("auto"),
    );

    expect(error).toBeNull();
    expect(source).toEqual({ kind: "clone", voiceSampleId: 12 });
  });
});

describe("GenerateVoiceMessageTool refusals", () => {
  it("ends an uncertain voice delivery without success, a caption, or another synthesis", async () => {
    activeEndpoint = makeEndpoint("voice-design");
    hostedTargets = null;
    deliveryCount = 0;
    captionCount = 0;
    dispatchedSources.length = 0;
    synthesisResultOverride = { cleanedCaptionText: "Hello" };
    deliveryError = new DiscordDeliveryError("unconfirmed", new Error("Accepted POST response lost"));
    try {
      const result = await new GenerateVoiceMessageTool().execute(
        { title: "greeting", script: "Hello" },
        {
          ...makeContext(DESIGN_PROMPT),
          locale: "en-US",
          tomoriState: createPersona({ ...DESIGN_PROMPT, config: { voice_transcript_chat_mode: true } }),
        },
      );
      expect(result).toMatchObject({
        success: false,
        endTurn: true,
        error: localizedCopy("en-US", "tools.media.delivery_unconfirmed"),
      });
      expect(result.responseDelivered).not.toBe(true);
      expect(deliveryCount).toBe(1);
      expect(captionCount).toBe(0);
      expect(dispatchedSources).toHaveLength(1);
    } finally {
      deliveryError = undefined;
      synthesisResultOverride = {};
    }
  });

  it("does not synthesize when no saved source matches its selected target", async () => {
    for (const [fields, endpoint] of [
      [{}, makeEndpoint("clone")],
      [DESIGN_PROMPT, makeEndpoint("clone")],
      [SAMPLE, makeEndpoint("voice-design")],
      [SAMPLE, null],
    ] as const) {
      const { source, error } = await runTool(fields, endpoint);
      expect(source).toBeNull();
      expect(Boolean(error)).toBe(true);
    }
  });
  it("does not dispatch another request after the synthesis service reports failure", async () => {
    synthesizeMock.mockImplementationOnce(async (request) => {
      dispatchedSources.push(request.source);
      return {
        success: false,
        backendKey: "tts-clone" as const,
        audioBuffer: Buffer.alloc(0),
        contentType: "audio/wav",
        extension: "wav",
        cleanedCaptionText: "",
      };
    });
    const { error, failure } = await runTool({ ...SAMPLE, ...DESIGN_PROMPT }, makeEndpoint("auto"));
    const expectedReason = localizedCopy("en-US", "genai.tool_failure.provider_error");
    expect(failure?.code).toBe("provider_error");
    expect(error).toBe(expectedReason);
    expect(failure?.reason).toBe(expectedReason);
    expect(dispatchedSources).toEqual([{ kind: "clone", voiceSampleId: 12 }]);
  });
});

describe("GenerateVoiceMessageTool /kill cancellation", () => {
  it("forwards the turn abort signal and never delivers audio once the turn is killed", async () => {
    activeEndpoint = makeEndpoint("clone");
    dispatchedSignals.length = 0;
    deliveryCount = 0;
    const controller = new AbortController();
    // The kill lands while synthesis is in flight, which is the window where the backend has
    // already produced audio that nothing will await.
    synthesizeMock.mockImplementationOnce(async (request) => {
      dispatchedSignals.push(request.abortSignal);
      controller.abort();
      return {
        success: true,
        backendKey: "tts-clone" as const,
        audioBuffer: Buffer.from("audio"),
        contentType: "audio/wav",
        extension: "wav",
        cleanedCaptionText: "",
      };
    });

    const result = await new GenerateVoiceMessageTool().execute({ title: "test", script: "Good morning" }, {
      ...makeContext(SAMPLE),
      abortSignal: controller.signal,
    } as ToolContext);

    expect(dispatchedSignals[0]).toBe(controller.signal);
    expect(result.success).toBe(false);
    expect(result.error).toContain("cancelled");
    expect(deliveryCount).toBe(0);
  });
});

describe("GenerateVoiceMessageTool per-reply limit", () => {
  it("refuses a second synthesis in the same reply without calling the speech provider", async () => {
    activeEndpoint = makeEndpoint("clone");
    hostedTargets = null;
    synthesisRequests.length = 0;
    const context = { ...makeContext(SAMPLE), streamContext: {} } as ToolContext;

    const first = await new GenerateVoiceMessageTool().execute({ title: "one", script: "Good morning" }, context);
    const second = await new GenerateVoiceMessageTool().execute({ title: "two", script: "Good night" }, context);

    expect(first.success).toBe(true);
    expect(second.success).toBe(false);
    expect(second.error).toBe(localizedCopy("en-US", "tools.generate_voice_message.turn_limit"));
    expect(synthesisRequests).toHaveLength(1);
  });
});
