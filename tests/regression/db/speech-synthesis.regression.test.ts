import { importElevenLabsVoice, loadElevenLabsImportChoices } from "@/utils/speech/elevenLabsVoiceImport";
import { STUB_PUBLIC_HOST, stubGlobalFetch } from "../../helpers/fetchStub";
import { personalConfigOperations } from "@/utils/discord/interactions/personalConfigOperations";
import {
  currentProviderUsageContext,
  withProviderUsageContext,
  type ProviderUsageContext,
} from "@/utils/provider/providerUsage";
import { localizedCopy } from "../../helpers/localeCases";
import { createSpeechCallerFixture } from "../../helpers/speechCallers";
import * as voiceDelivery from "@/utils/discord/webhook/voiceMessageDelivery";
import * as textDisplayModal from "@/utils/discord/textDisplayModal";
import { getAvailableToolsWithMCP } from "@/tools/availability";
import type { ButtonInteraction, ChatInputCommandInteraction, Client } from "discord.js";
import { execute as generateVoiceMessage } from "@/commands/generate/voice-message";
import { GenerateVoiceMessageTool } from "@/tools/functionCalls/generateVoiceMessageTool";
import type { ToolContext, ToolAssemblyState } from "@/types/tool/interfaces";
import { createPersona, createUserRow } from "../../helpers/fixtures";
import { makeFakeInteraction } from "../../helpers/fakeInteraction";
import { storeVoiceSample, deleteStoredVoiceSample } from "@/utils/storage/voiceSampleStorage";
import { activateProviderSpeechDefaults } from "@/utils/provider/providerActivation";
import { buildCustomProviderName } from "@/utils/provider/customProviderUtils";
import { generationModelValue } from "@/utils/provider/generationModels";
import { initializeLocalizer } from "@/utils/text/localizer";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { llmModelRepo, llmProviderRepo, personaRepository } from "@/utils/db/repositories";
import {
  loadPendingSpeechVoiceDeletions,
  deleteVoiceSample,
  loadVoiceSampleById,
  loadSpeechCredentialForCleanup,
  savePendingSpeechVoiceDeletion,
  setHostedSpeechSelection,
  setSpeechEndpointSelection,
} from "@/utils/db/repositories/SpeechRepository";
import { cleanupPendingGoogleVoices } from "@/utils/speech/googleVoiceLifecycle";
import { log } from "@/utils/misc/logger";
import { isElevenLabsTarget, resolveSpeechTargets } from "@/utils/provider/speechEndpointResolver";
import { resolveVoiceTurnRoutes } from "@/utils/voice/voiceTurnRouting";
import { setChannelLlmCache } from "@/utils/cache/channelLlmCache";
import { synthesizeVoiceMessage, type VoiceMessageSynthesisRequest } from "@/utils/speech/voiceMessageSynthesis";
import { resolveStoredVoiceSource } from "@/utils/speech/voiceSourceResolution";
import type { TomoriPresetRow } from "@/types/db/schema";
import { encryptApiKey } from "@/utils/security/crypto";
import { createSpeechWav, createSpeechMp3 } from "../../helpers/speechAudio";
import { DB_TESTS_AVAILABLE, setupTestDb, testSql } from "./setup/testDb";
import { cleanupFixtures, insertFixtures, FIXTURE_IDS, type FixtureRefs } from "./setup/fixtures";

describe.skipIf(!DB_TESTS_AVAILABLE)("Hosted speech synthesis lifecycle and fallback", () => {
  let refs: FixtureRefs;
  let googleId: number;
  let liteId: number;
  let elevenLabsCloneId: number;
  let fetchSpy: ReturnType<typeof spyOn<typeof globalThis, "fetch">>;
  let created: number;
  let synthesisStatuses: number[];
  let deleteFails: boolean;
  let creationExpiry: string;
  let malformedSynthesis: boolean;
  let upstreamError: string;
  let rejectionCode: string | undefined;
  let rejectCreation: boolean;
  let onCreate: (() => Promise<void>) | undefined;
  let onSynthesize: (() => Promise<void>) | undefined;
  const requests: Array<{ url: string; init: RequestInit; usageContext?: ProviderUsageContext }> = [];
  const wav = createSpeechWav();
  let mp3: Buffer;
  const CUSTOM_SPEECH_URL = `https://${STUB_PUBLIC_HOST}`;
  const serverScope = () => ({ kind: "server" as const, ownerId: refs.serverId });
  const personalScope = () => ({ kind: "personal" as const, ownerId: refs.userId });

  beforeAll(async () => {
    await setupTestDb();
    await initializeLocalizer();
    mp3 = await createSpeechMp3();
    refs = await insertFixtures(testSql);
    await testSql`INSERT INTO persona_voice_configs (persona_id) VALUES (${refs.personaId}) ON CONFLICT DO NOTHING`;
    const models = await llmModelRepo.loadAvailableSpeechModels("google", serverScope());
    googleId = models.find((model) => model.is_default)?.speech_model_id ?? 0;
    liteId = models.find((model) => !model.is_default)?.speech_model_id ?? 0;
    elevenLabsCloneId =
      (await llmModelRepo.loadAvailableSpeechModels("elevenlabs", serverScope())).find((model) => model.is_default)
        ?.speech_model_id ?? 0;
    for (const personal of [false, true]) {
      const key = await encryptApiKey(personal ? "synthetic-personal-google" : "synthetic-server-google");
      if (personal)
        await testSql`INSERT INTO user_saved_provider_configs (user_id, provider, api_key, key_version) VALUES (${refs.userId}, 'google', ${key.encrypted}, ${key.version}) ON CONFLICT (user_id, provider) DO UPDATE SET api_key = EXCLUDED.api_key, key_version = EXCLUDED.key_version`;
      else
        await testSql`INSERT INTO saved_provider_configs (server_id, provider, api_key, key_version) VALUES (${refs.serverId}, 'google', ${key.encrypted}, ${key.version}) ON CONFLICT (server_id, provider) DO UPDATE SET api_key = EXCLUDED.api_key, key_version = EXCLUDED.key_version`;
    }
  });

  beforeEach(async () => {
    created = 0;
    synthesisStatuses = [];
    deleteFails = false;
    creationExpiry = "2099-01-01T00:00:00Z";
    malformedSynthesis = false;
    upstreamError = "synthetic upstream content";
    rejectionCode = undefined;
    rejectCreation = false;
    onCreate = undefined;
    onSynthesize = undefined;
    requests.length = 0;
    await testSql`DELETE FROM speech_voice_bindings`;
    await testSql`DELETE FROM saved_provider_configs WHERE server_id = ${refs.serverId} AND provider = 'elevenlabs'`;
    await testSql`DELETE FROM user_saved_provider_configs WHERE user_id = ${refs.userId} AND provider = 'elevenlabs'`;
    await testSql`UPDATE persona_voice_configs SET speech_voice_design_prompt = 'Warm narration', speech_voice_id = 'preset_synthetic', voice_source_priority = 'design' WHERE persona_id = ${refs.personaId}`;
    await testSql`UPDATE server_byok_configs SET user_byok_mode = false WHERE server_id = ${refs.serverId}`;
    await testSql`INSERT INTO user_personalization_configs (user_id, personal_server_fallback_enabled) VALUES (${refs.userId}, true) ON CONFLICT (user_id) DO UPDATE SET personal_server_fallback_enabled = true`;
    await setHostedSpeechSelection(serverScope(), null, "clone");
    await setHostedSpeechSelection(serverScope(), googleId);
    await setHostedSpeechSelection(personalScope(), googleId);
    fetchSpy = spyOn(globalThis, "fetch").mockImplementation(
      Object.assign(
        async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
          const url = String(input);
          requests.push({ url, init: init ?? {}, usageContext: currentProviderUsageContext() });
          if (url.startsWith(CUSTOM_SPEECH_URL) && init?.body instanceof FormData)
            return new Response(new Uint8Array(wav.subarray(44)), {
              headers: { "content-type": "audio/pcm", "x-sample-rate": "24000", "x-sample-format": "s16le" },
            });
          if (url.startsWith(CUSTOM_SPEECH_URL))
            return new Response(new Uint8Array(wav), { headers: { "Content-Type": "audio/wav" } });
          if (init?.method === "DELETE")
            return deleteFails
              ? Response.json({ error: { message: upstreamError } }, { status: 500 })
              : new Response(null, { status: 204 });
          if (url.includes("openrouter.ai/api/v1/models"))
            return Response.json(
              url.endsWith("/endpoints")
                ? { data: { endpoints: [{ supports_voice_cloning: true }] } }
                : { data: [{ id: "fish-audio/s3-pro" }] },
            );
          if (url.endsWith("/audio/speech"))
            return new Response(new Uint8Array(mp3), { headers: { "Content-Type": "audio/mpeg" } });
          if (init?.method === "GET") return new Response(null, { status: 404 });
          if (url.endsWith("/voices")) {
            if (rejectCreation) return Response.json({ error: { message: upstreamError } }, { status: 400 });
            const voiceId = `voice_synthetic_${++created}`;
            await onCreate?.();
            return Response.json({
              id: voiceId,
              usage: { total_input_tokens: 11 },
              expire_time: creationExpiry,
            });
          }
          await onSynthesize?.();
          if (rejectionCode)
            return Response.json(
              { error: { code: rejectionCode, message: upstreamError }, usage: { total_input_tokens: 3 } },
              { status: 400 },
            );
          const status = synthesisStatuses.shift() ?? 200;
          if (status !== 200)
            return Response.json({ usage: { total_input_tokens: 3 }, error: { message: upstreamError } }, { status });
          if (url.startsWith("https://api.elevenlabs.io/"))
            return new Response(new Uint8Array(wav), { headers: { "Content-Type": "audio/wav" } });
          const data = malformedSynthesis ? "invalid" : wav.toString("base64");
          malformedSynthesis = false;
          return Response.json({
            status: "completed",
            usage: { total_output_tokens: 9 },
            steps: [
              {
                type: "model_output",
                content: [{ type: "audio", mime_type: "audio/wav", data }],
              },
            ],
          });
        },
        { preconnect: () => undefined },
      ),
    );
  });

  afterEach(() => fetchSpy?.mockRestore());
  afterAll(async () => {
    await cleanupFixtures(testSql);
  });

  async function request(personal = false, temporary = false): Promise<VoiceMessageSynthesisRequest> {
    const target = (await resolveSpeechTargets(refs.serverId, personal ? refs.userId : undefined)).design;
    if (!target) throw new Error("Missing speech target");
    return {
      target,
      endpoint: null,
      endpointApiKey: "",
      script: "Hello",
      source: { kind: "design", designPrompt: "Warm narration", ...(temporary ? {} : { personaId: refs.personaId }) },
    };
  }

  it("resolves a hosted voice turn locally and charges only an opted-out speaker's speech key", async () => {
    const serverText = (await llmModelRepo.loadAvailableModelsForProvider("google"))?.find(
      (model) => model.llm_id !== undefined,
    );
    if (!serverText) throw new Error("Missing text fixture");
    const persona = {
      ...createPersona({ server_id: refs.serverId, llm: serverText, speech_voice_design_prompt: "Warm narration" }),
      persona_id: refs.personaId,
    };
    const channel = { id: "channel-voice", isThread: () => false } as Parameters<
      typeof resolveVoiceTurnRoutes
    >[0]["channel"];
    setChannelLlmCache(refs.serverId, channel.id, null);
    await testSql`UPDATE user_personalization_configs SET personal_server_fallback_enabled = false WHERE user_id = ${refs.userId}`;
    const routes = await resolveVoiceTurnRoutes({ persona, channel, userId: refs.userId, needsTranscription: false });
    expect(requests).toHaveLength(0);
    expect(routes.text.state?.llm.llm_id).toBe(serverText.llm_id);
    const speech = routes.speech;
    if (speech.failureReason) throw new Error("Missing eligible voice");
    expect(speech.target?.owner).toEqual(personalScope());
    expect(speech.source).toMatchObject({ kind: "design", personaId: refs.personaId });
    synthesisStatuses.push(503);
    const result = await synthesizeVoiceMessage({
      ...speech,
      endpoint: null,
      endpointApiKey: "",
      script: "Hello",
    });
    expect(result.success).toBe(false);
    expect(result.attempts?.map((attempt) => attempt.owner)).toEqual([personalScope()]);
    expect(
      requests.some(({ init }) => new Headers(init.headers).get("x-goog-api-key") === "synthetic-server-google"),
    ).toBe(false);
    expect(
      requests.some(({ init }) => new Headers(init.headers).get("x-goog-api-key") === "synthetic-personal-google"),
    ).toBe(true);
  });

  it("uses the speech credential context for Google requests inside a different text turn", async () => {
    const speech = await request(false, true);
    const result = await withProviderUsageContext({ credentialProvider: "openrouter" }, () =>
      synthesizeVoiceMessage(speech),
    );
    expect(result.success).toBe(true);
    const authenticated = requests.filter((entry) => new Headers(entry.init.headers).has("x-goog-api-key"));
    expect(authenticated.length).toBeGreaterThan(0);
    expect(authenticated.some((entry) => entry.init.method === "DELETE")).toBe(true);
    for (const entry of authenticated) {
      expect(entry.usageContext?.storedCredentialActivity?.requestKeyDigest).toBe(
        speech.target?.usageContext?.storedCredentialActivity?.requestKeyDigest,
      );
      expect(entry.usageContext?.storedCredentialActivity).toBeDefined();
    }
  });

  function routing(sourceIsExplicit = false): NonNullable<VoiceMessageSynthesisRequest["routing"]> {
    return {
      serverId: refs.serverId,
      userId: refs.userId,
      persona: {
        persona_id: refs.personaId,
        speech_voice_design_prompt: "Warm narration",
        speech_voice_id: "preset_synthetic",
        voice_source_priority: "design",
      },
      sourceIsExplicit,
    };
  }
  const syntheses = () =>
    requests.filter(({ url }) => url.endsWith("/interactions") || url.includes("/text-to-speech/"));
  const deletes = () => requests.filter(({ init }) => init.method === "DELETE");

  it("connects provider-add defaults to both callers in server and personal scope", async () => {
    const [sample] =
      await testSql`INSERT INTO voice_samples (server_id, name, file_path, duration_ms) VALUES (${refs.serverId}, 'Synthetic sample', 'pending', 200) RETURNING sample_id`;
    const storedPath = await storeVoiceSample({ serverId: refs.serverId, sampleId: sample.sample_id, buffer: wav });
    if (!storedPath) throw new Error("Missing stored sample");
    await testSql`UPDATE voice_samples SET file_path = ${storedPath} WHERE sample_id = ${sample.sample_id}`;
    const key = await encryptApiKey("synthetic-openrouter");
    await testSql`INSERT INTO saved_provider_configs (server_id, provider, api_key, key_version) VALUES (${refs.serverId}, 'openrouter', ${key.encrypted}, ${key.version}) ON CONFLICT (server_id, provider) DO UPDATE SET api_key = EXCLUDED.api_key, key_version = EXCLUDED.key_version`;
    await testSql`INSERT INTO user_saved_provider_configs (user_id, provider, api_key, key_version) VALUES (${refs.userId}, 'openrouter', ${key.encrypted}, ${key.version}) ON CONFLICT (user_id, provider) DO UPDATE SET api_key = EXCLUDED.api_key, key_version = EXCLUDED.key_version`;
    const endpoint = await llmProviderRepo.upsertCustomEndpoint({
      serverId: refs.serverId,
      label: "Synthetic Auto",
      capability: "speech",
      apiStyle: "tts-clone",
      endpointUrl: "http://127.0.0.1:9000",
      requiresAuth: false,
      extraConfig: { voice_mode: "auto" },
    });
    if (!endpoint?.custom_endpoint_id) throw new Error("Missing custom target");
    await testSql`INSERT INTO saved_provider_configs (server_id, provider, api_key, key_version) VALUES (${refs.serverId}, 'elevenlabs', ${key.encrypted}, ${key.version})`;
    let persona = createPersona({
      persona_id: refs.personaId,
      server_id: refs.serverId,
      speech_voice_design_prompt: "Warm narration",
      speech_voice_sample_id: sample.sample_id,
      speech_voice_id: "preset_synthetic",
      config: { voice_message_enabled: true },
    });
    const callers = createSpeechCallerFixture(() => persona);
    const { channel } = callers;
    try {
      for (const previous of ["endpoint", "elevenlabs"] as const) {
        for (const personal of [false, true]) {
          await testSql`UPDATE user_saved_provider_configs SET enabled_capabilities = '{}', assigned_capabilities = '{}' WHERE user_id = ${refs.userId}`;
          expect(await setSpeechEndpointSelection(refs.serverId, endpoint.custom_endpoint_id)).toBe(true);
          if (previous === "elevenlabs")
            expect(await setHostedSpeechSelection(serverScope(), elevenLabsCloneId, "clone")).toBe(true);
          const previousClone = (await resolveSpeechTargets(refs.serverId, refs.userId)).clone;
          expect(
            previous === "elevenlabs"
              ? isElevenLabsTarget(previousClone)
              : previousClone?.endpoint?.custom_endpoint_id === endpoint.custom_endpoint_id,
          ).toBe(true);
          const scope = personal ? personalScope() : serverScope();
          expect(await activateProviderSpeechDefaults(scope, "google")).toBe(true);
          expect(await activateProviderSpeechDefaults(scope, "openrouter")).toBe(true);
          for (const mode of ["design", "clone"] as const) {
            persona = { ...persona, voice_source_priority: mode };
            await testSql`UPDATE persona_voice_configs SET speech_voice_sample_id = ${sample.sample_id}, voice_source_priority = ${mode} WHERE persona_id = ${refs.personaId}`;
            const targets = await resolveSpeechTargets(refs.serverId, refs.userId);
            expect(targets[mode]?.owner.kind).toBe(personal ? "personal" : "server");
            expect(targets[mode]?.kind).toBe("hosted-model");
            const command = makeFakeInteraction({ guildId: FIXTURE_IDS.serverDiscId, channel });
            Object.assign(command.interaction.options, { getAttachment: () => null });
            const before = requests.length;
            await generateVoiceMessage(
              {} as Client,
              command.interaction as unknown as ChatInputCommandInteraction,
              createUserRow({ user_id: refs.userId }),
              "en-US",
            );
            expect(
              requests
                .slice(before)
                .some(({ url }) => url.endsWith(mode === "design" ? "/interactions" : "/audio/speech")),
            ).toBe(true);
            const tool = new GenerateVoiceMessageTool();
            const speechToolState: NonNullable<ToolAssemblyState["speechToolState"]> = { userId: refs.userId };
            const available = await getAvailableToolsWithMCP([tool], "google", {
              server_id: String(refs.serverId),
              speechToolState,
              activePersonaHasElevenlabsVoice: true,
              activePersonaVoiceDesignPrompt: persona.speech_voice_design_prompt,
              activePersonaVoiceSampleId: persona.speech_voice_sample_id,
              activePersonaVoiceSourcePriority: mode,
              llm: persona.llm,
              config: persona.config,
            });
            expect(available.builtInTools.map((entry) => entry.name)).toContain("generate_voice_message");
            const result = await tool.execute({ title: "test", script: "Hello" }, {
              tomoriState: persona,
              channel,
              internalUserId: refs.userId,
              streamContext: { speechToolState },
              locale: "en-US",
            } as unknown as ToolContext);
            expect(result.success).toBe(true);
            if (mode === "clone") {
              const speechRequests = requests.slice(before).filter(({ url }) => url.endsWith("/audio/speech"));
              expect(speechRequests).toHaveLength(2);
              for (const { init } of speechRequests)
                expect(new Headers(init.headers).get("Authorization")).toBe("Bearer synthetic-openrouter");
            }
            expect(result.data).toMatchObject({
              mode,
              target: mode === "design" ? "gemini-3.8-flash-tts" : "fish-audio/s3-pro",
            });
          }
        }
      }
      expect(callers.delivered).toBe(16);
    } finally {
      callers.restore();
      await deleteStoredVoiceSample(storedPath);
      await testSql`UPDATE persona_voice_configs SET speech_voice_sample_id = NULL WHERE persona_id = ${refs.personaId}`;
      await testSql`DELETE FROM voice_samples WHERE sample_id = ${sample.sample_id}`;
    }
  });

  it("uses voice design for a transcriptless Breeze sample and restores clone priority once it has a transcript", async () => {
    const [sample] =
      await testSql`INSERT INTO voice_samples (server_id, name, file_path, duration_ms) VALUES (${refs.serverId}, 'Synthetic sample', 'pending', 200) RETURNING sample_id`;
    const storedPath = await storeVoiceSample({ serverId: refs.serverId, sampleId: sample.sample_id, buffer: wav });
    if (!storedPath) throw new Error("Missing stored sample");
    const persona = createPersona({
      persona_id: refs.personaId,
      server_id: refs.serverId,
      speech_voice_sample_id: sample.sample_id,
      speech_voice_design_prompt: "Warm narration",
      voice_source_priority: "clone",
      config: { voice_message_enabled: true },
    });
    const callers = createSpeechCallerFixture(() => persona);
    try {
      await testSql`UPDATE voice_samples SET file_path = ${storedPath} WHERE sample_id = ${sample.sample_id}`;
      const endpoint = await llmProviderRepo.upsertCustomEndpoint({
        serverId: refs.serverId,
        label: "Synthetic Breeze",
        capability: "speech",
        apiStyle: "breeze-tts-2",
        endpointUrl: CUSTOM_SPEECH_URL,
        requiresAuth: false,
        extraConfig: { voice_mode: "auto" },
      });
      if (!endpoint?.custom_endpoint_id) throw new Error("Missing Breeze target");
      expect(await setHostedSpeechSelection(personalScope(), null, "design")).toBe(true);
      expect(await setHostedSpeechSelection(personalScope(), null, "clone")).toBe(true);
      expect(await setSpeechEndpointSelection(refs.serverId, endpoint.custom_endpoint_id)).toBe(true);

      for (const refText of [null, "Reference words"]) {
        await testSql`UPDATE voice_samples SET ref_text = ${refText} WHERE sample_id = ${sample.sample_id}`;
        const tool = new GenerateVoiceMessageTool();
        const speechToolState: NonNullable<ToolAssemblyState["speechToolState"]> = { userId: refs.userId };
        const available = await getAvailableToolsWithMCP([tool], "google", {
          server_id: String(refs.serverId),
          speechToolState,
          activePersonaHasElevenlabsVoice: true,
          activePersonaVoiceDesignPrompt: persona.speech_voice_design_prompt,
          activePersonaVoiceSampleId: persona.speech_voice_sample_id,
          activePersonaVoiceSourcePriority: persona.voice_source_priority,
          llm: persona.llm,
          config: persona.config,
        });
        expect(available.builtInTools.map((entry) => entry.name)).toContain("generate_voice_message");
        const result = await tool.execute({ title: "test", script: "Hello" }, {
          tomoriState: persona,
          channel: callers.channel,
          internalUserId: refs.userId,
          streamContext: { speechToolState },
          locale: "en-US",
        } as unknown as ToolContext);
        expect(result.success).toBe(true);
        const body = requests.at(-1)?.init.body;
        if (!(body instanceof FormData)) throw new Error("Missing Breeze speech request");
        expect(body.get("ref_text")).toBe(refText);
        expect(body.has("ref_audio")).toBe(refText !== null);
        expect(body.get("instruction")).toBe(refText ? null : (persona.speech_voice_design_prompt ?? null));
      }
    } finally {
      callers.restore();
      await deleteStoredVoiceSample(storedPath);
      await deleteVoiceSample(sample.sample_id);
    }
  });

  it("gives the owner of a personal Breeze endpoint the redacted proxy error in Show Full Error", async () => {
    const endpoint = await llmProviderRepo.upsertCustomEndpoint({
      userId: refs.userId,
      label: "Synthetic Personal Breeze",
      capability: "speech",
      apiStyle: "breeze-tts-2",
      endpointUrl: CUSTOM_SPEECH_URL,
      requiresAuth: true,
      extraConfig: { voice_mode: "voice-design" },
    });
    if (!endpoint?.custom_endpoint_id) throw new Error("Missing Breeze target");
    const provider = buildCustomProviderName(endpoint.connection_id);
    const proxyToken = "synthetic-breeze-proxy-token";
    const key = await encryptApiKey(proxyToken);
    await testSql`INSERT INTO user_saved_provider_configs (user_id, provider, api_key, key_version) VALUES (${refs.userId}, ${provider}, ${key.encrypted}, ${key.version})`;
    const callers = createSpeechCallerFixture(() =>
      createPersona({ persona_id: refs.personaId, server_id: refs.serverId }),
    );
    const collector = spyOn(textDisplayModal, "attachTextDisplayModalCollector").mockImplementation(() => {});
    const proxyMessage = "Proxy rejected the credential";
    const proxy = stubGlobalFetch((input, init) => {
      expect(String(input)).toBe(`${CUSTOM_SPEECH_URL}/v1/audio/speech`);
      expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${proxyToken}`);
      return Response.json({ message: `${proxyMessage} ${proxyToken}` }, { status: 401 });
    });
    try {
      const command = makeFakeInteraction({ guildId: FIXTURE_IDS.serverDiscId, channel: callers.channel });
      Object.assign(command.interaction, { isAutocomplete: () => false });
      const model = generationModelValue({
        source: "personal",
        kind: "speech-endpoint",
        provider,
        modelId: endpoint.custom_endpoint_id,
      });
      Object.assign(command.interaction.options, {
        getString: (name: string) => (name === "model" ? model : name === "voice_design" ? "Warm narration" : null),
        getAttachment: () => null,
        getSubcommand: () => "voice-message",
      });
      await generateVoiceMessage(
        {} as Client,
        command.interaction as unknown as ChatInputCommandInteraction,
        createUserRow({ user_id: refs.userId }),
        "en-US",
      );

      const payload = JSON.stringify(callers.modal.calls.find(({ method }) => method === "reply")?.args[0]);
      expect(payload).toContain("error_full_detail");
      expect(payload).not.toContain(proxyMessage);
      const detail = collector.mock.calls.at(-1)?.[0];
      const ownerClick = { user: callers.modal.interaction.user } as ButtonInteraction;
      const content = detail?.render("en-US", ownerClick).content;
      expect(content).toContain("HTTP 401");
      expect(content).toContain(proxyMessage);
      expect(content).not.toContain(proxyToken);
      const anotherClick = { user: { ...ownerClick.user, id: "other-user" } } as ButtonInteraction;
      expect(detail?.access?.canOpen(ownerClick)).toBe(true);
      expect(detail?.access?.canOpen(anotherClick)).toBe(false);
    } finally {
      proxy.mockRestore();
      collector.mockRestore();
      callers.restore();
      await testSql`DELETE FROM user_saved_provider_configs WHERE user_id = ${refs.userId} AND provider = ${provider}`;
    }
  });

  it("either posts the transcript caption or stores the spoken text in both callers, never both", async () => {
    let persona = createPersona({
      persona_id: refs.personaId,
      server_id: refs.serverId,
      speech_voice_design_prompt: "Warm narration",
      voice_source_priority: "design",
    });
    const callers = createSpeechCallerFixture(() => persona);
    const caption = spyOn(voiceDelivery, "postVoiceTranscriptCaption").mockResolvedValue(undefined);
    const runCommand = async () => {
      const command = makeFakeInteraction({ guildId: FIXTURE_IDS.serverDiscId, channel: callers.channel });
      Object.assign(command.interaction.options, { getAttachment: () => null });
      await generateVoiceMessage(
        {} as Client,
        command.interaction as unknown as ChatInputCommandInteraction,
        createUserRow({ user_id: refs.userId }),
        "en-US",
      );
    };
    const runTool = async () => {
      const tool = new GenerateVoiceMessageTool();
      const speechToolState: NonNullable<ToolAssemblyState["speechToolState"]> = { userId: refs.userId };
      await getAvailableToolsWithMCP([tool], "google", {
        server_id: String(refs.serverId),
        speechToolState,
        activePersonaHasElevenlabsVoice: false,
        activePersonaVoiceDesignPrompt: persona.speech_voice_design_prompt,
        activePersonaVoiceSourcePriority: "design",
        llm: persona.llm,
        config: persona.config,
      });
      const result = await tool.execute({ title: "test", script: "Hello" }, {
        tomoriState: persona,
        channel: callers.channel,
        internalUserId: refs.userId,
        streamContext: { speechToolState },
        locale: "en-US",
      } as unknown as ToolContext);
      expect(result.success).toBe(true);
    };
    await testSql`DELETE FROM minimal_notice_refs WHERE message_disc_id LIKE 'synthetic-message-%'`;
    try {
      for (const chatMode of [true, false]) {
        persona = { ...persona, config: { ...persona.config, voice_transcript_chat_mode: chatMode } };
        for (const run of [runCommand, runTool]) {
          const captionsBefore = caption.mock.calls.length;
          const deliveredBefore = callers.delivered;
          await run();

          expect(callers.delivered).toBe(deliveredBefore + 1);
          const [stored] = await testSql<Array<{ ref_kind: string; generation_prompt: string }>>`
            SELECT ref_kind, generation_prompt FROM minimal_notice_refs
            WHERE message_disc_id = ${`synthetic-message-${callers.delivered}`}
          `;
          expect(caption.mock.calls.length).toBe(captionsBefore + (chatMode ? 1 : 0));
          if (chatMode) expect(stored).toBeUndefined();
          else expect(stored).toEqual({ ref_kind: "voice", generation_prompt: "Hello" });
        }
      }
    } finally {
      caption.mockRestore();
      callers.restore();
      await testSql`DELETE FROM minimal_notice_refs WHERE message_disc_id LIKE 'synthetic-message-%'`;
    }
  });

  it.each([
    "create",
    "synthesize",
  ])("returns safe, operation-specific guidance for a rejected %s request", async (operation) => {
    rejectCreation = operation === "create";
    rejectionCode = "PROHIBITED_CONTENT";
    upstreamError = rejectCreation
      ? "Voice prompt was blocked by safety policies. synthetic-personal-google"
      : "private provider diagnostic synthetic-personal-google";
    const persona = createPersona({
      persona_id: refs.personaId,
      server_id: refs.serverId,
      speech_voice_design_prompt: "Warm narration",
      voice_source_priority: "design",
    });
    const callers = createSpeechCallerFixture(() => persona);
    const errorSpy = spyOn(log, "error").mockResolvedValue(undefined);
    try {
      const result = await new GenerateVoiceMessageTool().execute({ title: "greeting", script: "Hello" }, {
        channel: callers.channel,
        client: {},
        guildId: "synthetic-guild",
        tomoriState: persona,
        locale: "en-US",
        provider: "openrouter",
        internalUserId: refs.userId,
        suppressFailureNotices: true,
      } as unknown as ToolContext);
      expect(result.success).toBe(false);
      expect(result.failure?.code).toBe(rejectCreation ? "SAFETY" : "PROHIBITED_CONTENT");
      expect(result.failure?.reason).toBe(
        localizedCopy(
          "en-US",
          rejectCreation
            ? "commands.generate.voice-message.design_blocked_description"
            : "commands.generate.voice-message.speech_blocked_description",
        ),
      );
      expect(result.failure?.suggestedActions).toContain(
        localizedCopy("en-US", rejectCreation ? "genai.tips.edit_voice_description" : "genai.tips.revise_speech"),
      );
      expect(result.failure?.suggestedActions).toContain(
        localizedCopy("en-US", "genai.tips.switch_model_provider_personal"),
      );
      expect(JSON.stringify(result)).not.toContain(upstreamError);
      expect(JSON.stringify(result)).not.toContain("synthetic-personal-google");
      expect(syntheses()).toHaveLength(rejectCreation ? 0 : 1);
      expect(requests.filter(({ url }) => url.endsWith("/voices"))).toHaveLength(1);
      expect(callers.delivered).toBe(0);
      expect(errorSpy).not.toHaveBeenCalled();
    } finally {
      callers.restore();
      errorSpy.mockRestore();
    }
  });

  it("reuses saved identity across models and direction changes while keeping usage per operation", async () => {
    const first = await synthesizeVoiceMessage(await request());
    await setHostedSpeechSelection(serverScope(), liteId);
    const second = await synthesizeVoiceMessage({ ...(await request()), voiceInstructions: "Quietly" });
    expect(first.success && second.success).toBe(true);
    expect(created).toBe(1);
    expect(syntheses()).toHaveLength(2);
    expect(first.attempts?.[0].operations.map((operation) => operation.operation)).toEqual(["create", "synthesize"]);
    expect(second.attempts?.[0].operations.map((operation) => operation.operation)).toEqual(["synthesize"]);
    expect(first.attempts?.[0].operations[0].usage?.total_input_tokens).toBe(11);
    expect(second.attempts?.[0].model).toBe("gemini-3.8-flash-lite-tts");
    expect(await testSql`SELECT * FROM speech_voice_bindings WHERE NOT pending_delete`).toHaveLength(1);
  });

  it("reuses the hosted design voice for a synced preset without a server voice config", async () => {
    const [preset] = await testSql<TomoriPresetRow[]>`
      SELECT * FROM persona_presets WHERE preset_lineage_id = 3585 AND preset_language = 'ja'
    `;
    if (!preset) throw new Error("Missing Japanese preset");
    const pointer = await personaRepository.createPresetPointerAlterPersona({
      serverId: refs.serverId,
      nickname: preset.persona_preset_name,
      preset,
    });
    const personaId = pointer?.persona_id;
    if (!personaId) throw new Error("Missing pointer persona");
    try {
      const personas = await personaRepository.loadAllForServer(FIXTURE_IDS.serverDiscId);
      const persona = personas.find((entry) => entry.persona_id === personaId);
      if (!persona) throw new Error("Missing loaded persona");
      const targets = await resolveSpeechTargets(refs.serverId);
      const voice = await resolveStoredVoiceSource(targets, { ...persona, persona_id: personaId });
      if (!voice) throw new Error("Missing preset voice source");
      const input = { ...(await request()), ...voice };
      expect((await synthesizeVoiceMessage(input)).success).toBe(true);
      expect((await synthesizeVoiceMessage(input)).success).toBe(true);
      expect(created).toBe(1);
    } finally {
      await testSql`DELETE FROM personas WHERE persona_id = ${personaId}`;
    }
  });

  it("retains one binding under concurrent creation and deletes the surplus identity", async () => {
    let release: (() => void) | undefined;
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    onCreate = async () => {
      if (created === 2) release?.();
      await barrier;
    };
    const input = await request();
    const results = await Promise.all([synthesizeVoiceMessage(input), synthesizeVoiceMessage(input)]);
    expect(results.every((result) => result.success)).toBe(true);
    expect(created).toBe(2);
    expect(syntheses()).toHaveLength(2);
    expect(deletes()).toHaveLength(1);
    const bindings = await testSql`SELECT * FROM speech_voice_bindings`;
    expect(bindings).toHaveLength(1);
    expect(
      syntheses().every(
        ({ init }) => JSON.parse(String(init.body)).generation_config.speech_config[0].voice === bindings[0].voice_id,
      ),
    ).toBe(true);
  });

  it("recreates a confirmed missing or expired identity once, and never for authentication or quotas", async () => {
    for (const status of [401, 429, 500, 404]) {
      requests.length = 0;
      created = 0;
      await testSql`DELETE FROM speech_voice_bindings`;
      synthesisStatuses = [status];
      const result = await synthesizeVoiceMessage(await request());
      expect(result.success).toBe(status === 404);
      expect(created).toBe(status === 404 ? 2 : 1);
      expect(syntheses()).toHaveLength(status === 404 ? 2 : 1);
      expect(result.attempts?.[0].operations[0].usage?.total_input_tokens).toBe(11);
    }
    await testSql`UPDATE speech_voice_bindings SET expires_at = NOW() - INTERVAL '1 second'`;
    requests.length = 0;
    const result = await synthesizeVoiceMessage(await request());
    expect(result.success).toBe(true);
    expect(created).toBe(3);
    expect(syntheses()).toHaveLength(1);
    synthesisStatuses = [404, 404];
    expect((await synthesizeVoiceMessage(await request())).success).toBe(false);
    expect(created).toBe(4);
  });

  it("cleans temporary identities after success, synthesis failure, and cancellation, and retries failed deletions", async () => {
    deleteFails = true;
    const first = await synthesizeVoiceMessage(await request(false, true));
    expect(first.success).toBe(true);
    expect(first.cleanupPending).toBe(true);
    expect(await testSql`SELECT * FROM speech_voice_bindings WHERE pending_delete`).toHaveLength(1);
    deleteFails = false;
    synthesisStatuses = [500];
    expect((await synthesizeVoiceMessage(await request(false, true))).success).toBe(false);
    expect(await testSql`SELECT * FROM speech_voice_bindings`).toHaveLength(0);
    const controller = new AbortController();
    onSynthesize = async () => {
      controller.abort();
      throw controller.signal.reason;
    };
    const cancelled = await synthesizeVoiceMessage({ ...(await request(false, true)), abortSignal: controller.signal });
    expect(cancelled.errorKind).toBe("cancelled");
    expect(await testSql`SELECT * FROM speech_voice_bindings`).toHaveLength(0);
    expect(deletes().every(({ init }) => !init.signal?.aborted)).toBe(true);
  });

  it("rejects a stale prompt written during creation and deletes its remote voice without synthesis", async () => {
    onCreate = async () => {
      await testSql`UPDATE persona_voice_configs SET speech_voice_design_prompt = 'Changed narration' WHERE persona_id = ${refs.personaId}`;
    };
    const result = await synthesizeVoiceMessage(await request());
    expect(result.success).toBe(false);
    expect(syntheses()).toHaveLength(0);
    expect(deletes()).toHaveLength(1);
    expect(await testSql`SELECT * FROM speech_voice_bindings`).toHaveLength(0);
  });

  it("stops cancelled creation and deletes known identities with malformed creation metadata", async () => {
    for (const cancelled of [true, false]) {
      requests.length = 0;
      const controller = new AbortController();
      creationExpiry = cancelled ? "2099-01-01T00:00:00Z" : "invalid";
      onCreate = async () => {
        if (cancelled) controller.abort();
      };
      const result = await synthesizeVoiceMessage({ ...(await request()), abortSignal: controller.signal });
      expect(result.errorKind).toBe(cancelled ? "cancelled" : "malformed_response");
      expect(syntheses()).toHaveLength(0);
      expect(deletes()).toHaveLength(cancelled ? 0 : 1);
      if (!cancelled) expect(deletes()[0].init.signal?.aborted).toBe(false);
      expect(await testSql`SELECT * FROM speech_voice_bindings`).toHaveLength(0);
    }
  });

  it("uses fresh server credentials once after a personal failure and retains both attempts' usage", async () => {
    for (const status of [401, 403, 402, 429, 500]) {
      await testSql`DELETE FROM speech_voice_bindings`;
      requests.length = 0;
      synthesisStatuses = [status];
      const result = await synthesizeVoiceMessage({ ...(await request(true)), routing: routing() });
      expect(result.success).toBe(true);
      expect(result.usedServerFallback).toBe(true);
      expect(result.attempts?.map((attempt) => attempt.owner.kind)).toEqual(["personal", "server"]);
      expect(result.attempts?.[0].errorKind).toBe(
        status < 402 || status === 403 ? "authentication" : status === 500 ? "provider_error" : "quota",
      );
      expect(result.attempts?.[0].operations[0].usage?.total_input_tokens).toBe(11);
      expect(result.attempts?.[0].operations[1].usage?.total_input_tokens).toBe(3);
      expect(syntheses().map(({ init }) => new Headers(init.headers).get("x-goog-api-key"))).toEqual([
        "synthetic-personal-google",
        "synthetic-server-google",
      ]);
      expect(syntheses()).toHaveLength(2);
    }
  });

  it("logs provider bodies for operators without the credential, and keeps request text out of metadata and user output", async () => {
    const input = await request(false, true);
    const apiKey = input.target?.apiKey ?? "";
    const requestText = ["private-script-marker", "private-description-marker", "private-direction-marker"];
    upstreamError = [...requestText, apiKey].join(" ");
    deleteFails = true;
    synthesisStatuses = [500];
    const errorSpy = spyOn(log, "error").mockResolvedValue(undefined);
    const warnSpy = spyOn(log, "warn").mockImplementation(() => undefined);
    try {
      const result = await synthesizeVoiceMessage({
        ...input,
        script: requestText[0],
        source: { kind: "design", designPrompt: requestText[1] },
        voiceInstructions: requestText[2],
      });
      expect(result.success).toBe(false);
      expect(result.cleanupPending).toBe(true);
      expect(result.attempts?.[0].operations.map(({ operation, success }) => ({ operation, success }))).toEqual([
        { operation: "create", success: true },
        { operation: "synthesize", success: false },
        { operation: "delete", success: false },
      ]);
      expect(errorSpy.mock.calls.map(([, , context]) => context?.errorType).sort()).toEqual([
        "SpeechVoiceCleanupFailed",
      ]);
      const synthesisLog = warnSpy.mock.calls.find(([, , context]) => context?.errorType === "SpeechOperationFailed");
      expect(result.providerDetail).toStartWith("HTTP 500: ");
      expect(synthesisLog?.[0]).toContain(result.providerDetail ?? "missing");
      expect(apiKey.length).toBeGreaterThan(0);
      expect(synthesisLog?.[3]?.redactValues).toContain(apiKey);
      const records = [...errorSpy.mock.calls, ...warnSpy.mock.calls].map(([message, cause, context]) => ({
        message,
        cause,
        context,
      }));
      expect(JSON.stringify({ result, records })).not.toContain(apiKey);
      const metadata = JSON.stringify(records.map(({ context }) => context?.metadata));
      const userOutput = JSON.stringify({ details: result.details, attempts: result.attempts });
      for (const value of requestText) {
        expect(metadata).not.toContain(value);
        expect(userOutput).not.toContain(value);
      }
      expect(await testSql`SELECT * FROM speech_voice_bindings WHERE pending_delete`).toHaveLength(1);
    } finally {
      errorSpy.mockRestore();
      warnSpy.mockRestore();
    }
  });

  it("logs a provider 400 with its body and keeps local refusals, cancellation, and key refusals out of error logs", async () => {
    upstreamError = "synthetic voice prompt rejected";
    synthesisStatuses = [400];
    const errorSpy = spyOn(log, "error").mockResolvedValue(undefined);
    const warnSpy = spyOn(log, "warn").mockImplementation(() => undefined);
    try {
      const rejected = await synthesizeVoiceMessage(await request());
      expect(rejected.errorKind).toBe("invalid_request");
      expect(rejected.providerDetail).toContain(upstreamError);
      expect(rejected.details).not.toContain(upstreamError);
      expect(errorSpy).toHaveBeenCalledTimes(1);
      const [message, , context] = errorSpy.mock.calls[0];
      expect(message).toContain(rejected.providerDetail ?? "missing");
      expect(context?.serverId).toBe(refs.serverId);
      expect(context?.metadata).toMatchObject({
        origin: "provider",
        providerStatus: 400,
        errorKind: "invalid_request",
      });

      for (const condition of ["local", "cancelled", "authentication"] as const) {
        errorSpy.mockClear();
        synthesisStatuses = condition === "authentication" ? [401] : [];
        const result = await synthesizeVoiceMessage({
          ...(await request()),
          ...(condition === "local" ? { script: "x".repeat(2001) } : {}),
          ...(condition === "cancelled" ? { abortSignal: AbortSignal.abort() } : {}),
        });
        expect(result.success).toBe(false);
        expect(errorSpy).not.toHaveBeenCalled();
      }
    } finally {
      errorSpy.mockRestore();
      warnSpy.mockRestore();
    }
  });

  it("reports temporary voice creation failures without repeating creation or writing incidents", async () => {
    const errorSpy = spyOn(log, "error").mockResolvedValue(undefined);
    const warnSpy = spyOn(log, "warn").mockImplementation(() => undefined);
    const metricSpy = spyOn(log, "metric").mockImplementation(() => undefined);
    try {
      for (const status of [500, 502, 503, 504]) {
        fetchSpy?.mockImplementation(
          Object.assign(async () => Response.json({ error: { message: upstreamError } }, { status }), {
            preconnect: () => undefined,
          }),
        );
        fetchSpy?.mockClear();
        const result = await synthesizeVoiceMessage(await request(false, true));
        expect(result.success).toBe(false);
        expect(result.errorKind).toBe("provider_error");
        expect(result.providerDetail).toStartWith(`HTTP ${status}: `);
        expect(fetchSpy).toHaveBeenCalledTimes(1);
      }
      expect(errorSpy).not.toHaveBeenCalled();
      expect(
        metricSpy.mock.calls.filter(([name]) => name === "provider_failure").map(([, fields]) => fields.providerStatus),
      ).toEqual([500, 502, 503, 504]);
      expect(warnSpy.mock.calls.filter(([, , context]) => context?.errorType === "SpeechOperationFailed")).toHaveLength(
        4,
      );
    } finally {
      errorSpy.mockRestore();
      warnSpy.mockRestore();
      metricSpy.mockRestore();
    }
  });

  it("counts temporary provider failures for both credential owners without writing incidents", async () => {
    synthesisStatuses = [500, 503];
    const errorSpy = spyOn(log, "error").mockResolvedValue(undefined);
    const warnSpy = spyOn(log, "warn").mockImplementation(() => undefined);
    const metricSpy = spyOn(log, "metric").mockImplementation(() => undefined);
    try {
      const result = await synthesizeVoiceMessage({ ...(await request(true)), routing: routing() });
      expect(result.success).toBe(false);
      expect(result.usedServerFallback).toBe(true);
      expect(
        warnSpy.mock.calls
          .filter(([, , context]) => context?.errorType === "SpeechOperationFailed")
          .map(([, , context]) => context?.metadata?.owner),
      ).toEqual(["personal", "server"]);
      expect(errorSpy).not.toHaveBeenCalled();
      expect(
        metricSpy.mock.calls.filter(([name]) => name === "provider_failure").map(([, fields]) => fields.owner),
      ).toEqual(["personal", "server"]);
    } finally {
      errorSpy.mockRestore();
      warnSpy.mockRestore();
      metricSpy.mockRestore();
    }
  });

  async function useElevenLabsServerFallback() {
    const saved = await llmProviderRepo.loadSavedProviderConfig(refs.serverId, "google");
    if (!saved) throw new Error("Missing credential fixture");
    await llmProviderRepo.upsertSavedProviderConfig(refs.serverId, { ...saved, provider: "elevenlabs" });
    expect(await setHostedSpeechSelection(serverScope(), null, "design")).toBe(true);
    expect(await setHostedSpeechSelection(serverScope(), elevenLabsCloneId, "clone")).toBe(true);
  }

  async function registerPersonalElevenLabs(apiKey: string) {
    const key = await encryptApiKey(apiKey);
    await testSql`INSERT INTO user_saved_provider_configs (user_id, provider, api_key, key_version) VALUES (${refs.userId}, 'elevenlabs', ${key.encrypted}, ${key.version})`;
    expect(await setHostedSpeechSelection(personalScope(), elevenLabsCloneId, "clone")).toBe(true);
  }

  it("keeps the personal ElevenLabs snapshot and falls back only when enabled", async () => {
    await useElevenLabsServerFallback();
    await setHostedSpeechSelection(personalScope(), null, "design");
    const personalKey = "synthetic-personal-elevenlabs";
    await registerPersonalElevenLabs(personalKey);
    const getClone = async () => (await resolveSpeechTargets(refs.serverId, refs.userId)).clone;
    expect((await getClone())?.owner).toEqual(personalScope());
    const persona = createPersona({
      persona_id: refs.personaId,
      server_id: refs.serverId,
      speech_voice_id: "preset_synthetic",
      config: { voice_message_enabled: true },
    });
    const callers = createSpeechCallerFixture(() => persona);
    const tool = new GenerateVoiceMessageTool();
    const speechToolState: NonNullable<ToolAssemblyState["speechToolState"]> = { userId: refs.userId };
    const context = {
      tomoriState: persona,
      channel: callers.channel,
      internalUserId: refs.userId,
      streamContext: { speechToolState },
      locale: "en-US",
    } as unknown as ToolContext;
    const rejection = stubGlobalFetch((input, init) => {
      const key = new Headers(init?.headers).get("xi-api-key");
      expect(String(input)).toContain("/text-to-speech/");
      return key === personalKey
        ? Response.json({ detail: { status: "voice_not_found" } }, { status: 404 })
        : new Response(new Uint8Array(wav), { headers: { "Content-Type": "audio/wav" } });
    });
    try {
      const available = await getAvailableToolsWithMCP([tool], "google", {
        server_id: String(refs.serverId),
        speechToolState,
        activePersonaHasElevenlabsVoice: true,
        activePersonaVoiceId: persona.speech_voice_id,
        llm: persona.llm,
        config: persona.config,
      });
      expect(available.builtInTools.map((entry) => entry.name)).toContain("generate_voice_message");
      const result = await tool.execute({ title: "Test", script: "Hello" }, context);
      expect(result.success).toBe(true);
      expect(result.data).toMatchObject({ attempts: [{ owner: personalScope() }, { owner: serverScope() }] });
      await testSql`UPDATE user_personalization_configs SET personal_server_fallback_enabled = false WHERE user_id = ${refs.userId}`;
      const denied = await tool.execute({ title: "Test", script: "Hello" }, {
        ...context,
        streamContext: { speechToolState },
      } as ToolContext);
      expect(denied.error).toBe(localizedCopy("en-US", "commands.generate.voice-message.elevenlabs_voice_not_found"));
      expect(callers.delivered).toBe(1);
      const hosted = (await llmModelRepo.loadAvailableSpeechModels("openrouter", personalScope())).find(
        (model) => model.voice_mode === "clone" && model.is_default,
      );
      if (!hosted) throw new Error("Missing hosted clone target");
      expect(await setHostedSpeechSelection(personalScope(), hosted.speech_model_id, "clone")).toBe(true);
      expect((await getClone())?.kind).toBe("hosted-model");
      const getVoiceIdOwner = async () =>
        (await resolveSpeechTargets(refs.serverId, refs.userId, null, true)).elevenLabs?.owner;
      expect(await getVoiceIdOwner()).toEqual(personalScope());
      expect(
        await personalConfigOperations.setCapabilityModel({
          userId: refs.userId,
          userDiscId: FIXTURE_IDS.userDiscId,
          capability: "speech_clone",
          provider: "elevenlabs",
          modelId: elevenLabsCloneId,
        }),
      ).toEqual({ status: "success" });
      expect(isElevenLabsTarget(await getClone())).toBe(true);
      expect(
        await personalConfigOperations.setCapabilityEnabled({
          userId: refs.userId,
          userDiscId: FIXTURE_IDS.userDiscId,
          capability: "speech_clone",
          enabled: false,
        }),
      ).toEqual({ status: "success" });
      expect((await getClone())?.owner).toEqual(serverScope());
      expect(await getVoiceIdOwner()).toEqual(serverScope());
    } finally {
      rejection.mockRestore();
      callers.restore();
    }
  });

  it("synthesizes account voices with a registered ElevenLabs key when another backend fills Clone", async () => {
    await useElevenLabsServerFallback();
    const local = await llmProviderRepo.upsertCustomEndpoint({
      serverId: refs.serverId,
      label: "Local Clone",
      capability: "speech",
      apiStyle: "tts-clone",
      endpointUrl: "http://127.0.0.1:9000",
      requiresAuth: false,
    });
    if (!local?.custom_endpoint_id) throw new Error("Missing local endpoint");
    expect(await setSpeechEndpointSelection(refs.serverId, local.custom_endpoint_id)).toBe(true);
    const persona = createPersona({
      persona_id: refs.personaId,
      server_id: refs.serverId,
      speech_voice_id: "preset_synthetic",
      config: { voice_message_enabled: true },
    });
    const callers = createSpeechCallerFixture(() => persona);
    try {
      const command = makeFakeInteraction({ guildId: FIXTURE_IDS.serverDiscId, channel: callers.channel });
      Object.assign(command.interaction.options, { getAttachment: () => null });
      await generateVoiceMessage(
        {} as Client,
        command.interaction as unknown as ChatInputCommandInteraction,
        createUserRow({ user_id: refs.userId }),
        "en-US",
      );
      expect(callers.delivered).toBe(1);
      expect(syntheses()[0]?.url).toContain("/text-to-speech/preset_synthetic");
      const targets = await resolveSpeechTargets(refs.serverId, undefined, null, true);
      expect(targets.clone?.endpoint?.custom_endpoint_id).toBe(local.custom_endpoint_id);
      expect(targets.elevenLabs?.model.codename).toBe("eleven_v4");
    } finally {
      callers.restore();
    }
  });

  it("uses the payer's description when a server ElevenLabs or custom clone loses its sample file", async () => {
    await useElevenLabsServerFallback();
    await setHostedSpeechSelection(serverScope(), googleId);
    await setHostedSpeechSelection(personalScope(), null, "clone");
    const endpoint = await llmProviderRepo.upsertCustomEndpoint({
      serverId: refs.serverId,
      label: "Synthetic Clone",
      capability: "speech",
      apiStyle: "tts-clone",
      endpointUrl: CUSTOM_SPEECH_URL,
      requiresAuth: false,
      extraConfig: { voice_mode: "clone" },
    });
    if (!endpoint?.custom_endpoint_id) throw new Error("Missing Clone target");
    const [sample] = await testSql`
      INSERT INTO voice_samples (server_id, name, file_path, duration_ms)
      VALUES (${refs.serverId}, 'Synthetic sample', 'missing.wav', 200) RETURNING sample_id
    `;
    try {
      await testSql`UPDATE persona_voice_configs SET speech_voice_sample_id = ${sample.sample_id}, speech_voice_id = NULL, voice_source_priority = 'clone' WHERE persona_id = ${refs.personaId}`;
      const route = routing();
      route.persona = {
        ...route.persona,
        speech_voice_id: null,
        speech_voice_sample_id: sample.sample_id,
        voice_source_priority: "clone",
      };
      for (const provider of ["elevenlabs", "tts-clone"]) {
        if (provider === "tts-clone")
          expect(await setSpeechEndpointSelection(refs.serverId, endpoint.custom_endpoint_id, "clone")).toBe(true);
        const target = (await resolveSpeechTargets(refs.serverId, refs.userId)).clone;
        if (!target) throw new Error("Missing clone target");
        for (const userId of [refs.userId, null]) {
          const result = await synthesizeVoiceMessage({
            target,
            endpoint: target.endpoint,
            endpointApiKey: target.apiKey,
            script: "Hello",
            source: { kind: "clone", voiceSampleId: sample.sample_id },
            routing: { ...route, userId },
          });
          expect(result).toMatchObject({ success: true, effectiveSource: "design", usedSourceFallback: true });
          expect(result.attempts?.[0]).toMatchObject({ provider, errorKind: "voice_sample_unavailable" });
          expect(result.attempts?.at(-1)?.owner.kind).toBe(userId === null ? "server" : "personal");
        }
      }
      expect(requests.some(({ url }) => url.includes("elevenlabs") || url.startsWith(CUSTOM_SPEECH_URL))).toBe(false);
    } finally {
      await deleteVoiceSample(sample.sample_id);
    }
  });

  it("shares ElevenLabs clones by sample and credential and retires them with the sample or key", async () => {
    await useElevenLabsServerFallback();
    await registerPersonalElevenLabs("synthetic-personal-ivc");
    const [sample] = await testSql`
      INSERT INTO voice_samples (server_id, name, file_path, duration_ms)
      VALUES (${refs.serverId}, 'Synthetic sample', '', 200) RETURNING sample_id
    `;
    const file = await storeVoiceSample({ serverId: refs.serverId, sampleId: sample.sample_id, buffer: wav });
    if (!file) throw new Error("Missing sample file");
    await testSql`UPDATE voice_samples SET file_path = ${file} WHERE sample_id = ${sample.sample_id}`;
    const cloneRequests: Array<{ key: string | null; voice?: string }> = [];
    let cloneFailure: { status: number; detail: Record<string, string> } | null = null;
    let requiresVerification = false;
    const mocked = stubGlobalFetch((input, init) => {
      const key = new Headers(init?.headers).get("xi-api-key");
      const url = String(input);
      if (url.endsWith("/voices/add")) {
        expect(init?.body).toBeInstanceOf(FormData);
        if (cloneFailure) return Response.json({ detail: cloneFailure.detail }, { status: cloneFailure.status });
        cloneRequests.push({ key });
        return Response.json({
          voice_id: `created_${cloneRequests.length}`,
          requires_verification: requiresVerification,
        });
      }
      if (init?.method === "DELETE") {
        cloneRequests.push({ key, voice: url.split("/").at(-1) });
        return new Response(null, { status: 204 });
      }
      return new Response(new Uint8Array(wav), { headers: { "Content-Type": "audio/wav" } });
    });
    try {
      const request = async (personal: boolean) => {
        const target = (await resolveSpeechTargets(refs.serverId, personal ? refs.userId : undefined)).clone;
        if (!target) throw new Error("Missing clone target");
        return synthesizeVoiceMessage({
          target,
          endpoint: null,
          endpointApiKey: "",
          source: { kind: "clone", voiceSampleId: sample.sample_id },
          script: "Hello",
          ...(personal ? { routing: routing() } : {}),
        });
      };
      for (const [status, detail, expected] of [
        [402, { status: "subscription_required" }, "elevenlabs_clone_plan_required"],
        [
          400,
          { type: "payment_required", code: "paid_plan_required", status: "can_not_use_instant_voice_cloning" },
          "elevenlabs_clone_plan_required",
        ],
        [400, { status: "voice_limit_reached" }, "elevenlabs_voice_slots_full"],
      ] as const) {
        cloneFailure = { status, detail };
        expect((await request(false)).errorKind).toBe(expected);
      }
      cloneFailure = null;
      requiresVerification = true;
      expect((await request(false)).errorKind).toBe("elevenlabs_verification_required");
      requiresVerification = false;
      expect(
        (await Promise.all([request(false), request(true), request(true)])).every((result) => result.success),
      ).toBe(true);
      expect(
        cloneRequests
          .filter(({ voice }) => !voice)
          .map(({ key }) => key)
          .sort(),
      ).toEqual(["synthetic-personal-ivc", "synthetic-server-google"]);
      const rows =
        await testSql`SELECT persona_id, sample_id, delete_on_retire FROM speech_voice_bindings WHERE transport = 'elevenlabs'`;
      expect(rows).toEqual(
        Array.from({ length: 2 }, () => ({
          persona_id: null,
          sample_id: sample.sample_id,
          delete_on_retire: true,
        })),
      );
      expect(await llmProviderRepo.deleteUserSavedProviderConfig(refs.userId, "elevenlabs")).toBe(true);
      await deleteVoiceSample(sample.sample_id);
      expect(cloneRequests.filter(({ voice }) => voice).map(({ key }) => key)).toEqual([
        "synthetic-personal-ivc",
        "synthetic-server-google",
      ]);
      expect(await testSql`SELECT 1 FROM speech_voice_bindings WHERE transport = 'elevenlabs'`).toHaveLength(0);
    } finally {
      await deleteVoiceSample(sample.sample_id);
      await deleteStoredVoiceSample(file);
      mocked.mockRestore();
    }
  });

  it("imports owned Instant Voice Clones and reuses their original IDs without deleting them", async () => {
    await useElevenLabsServerFallback();
    const target = (await resolveSpeechTargets(refs.serverId)).clone;
    if (!isElevenLabsTarget(target)) throw new Error("Missing server ElevenLabs target");
    const voice = { voice_id: "owned_clone", category: "cloned", is_owner: true, name: "Harbor" };
    const samples = ["first_sample", "second_sample"].map((sample_id) => ({
      sample_id,
      mime_type: "audio/wav",
      size_bytes: wav.length,
    }));
    const audioRequests: string[] = [];
    const providerDeletes: string[] = [];
    const voiced: string[] = [];
    let isOwner = false;
    const mocked = stubGlobalFetch((input, init) => {
      const url = new URL(String(input));
      if (init?.method === "DELETE") {
        providerDeletes.push(url.pathname);
        return new Response(null, { status: 204 });
      }
      if (url.pathname === "/v2/voices") {
        return Response.json({
          has_more: !url.searchParams.has("next_page_token"),
          next_page_token: "next",
          voices: url.searchParams.has("next_page_token")
            ? [voice]
            : [
                { ...voice, voice_id: "unowned_clone", is_owner: false },
                { ...voice, voice_id: "premade_voice", category: "premade" },
                { ...voice, voice_id: "professional_voice", category: "professional" },
                { ...voice, voice_id: "generated_voice", category: "generated" },
              ],
        });
      }
      if (url.pathname === "/v1/voices/owned_clone") {
        return Response.json({ ...voice, is_owner: isOwner, samples });
      }
      if (url.pathname.endsWith("/audio")) {
        audioRequests.push(url.pathname);
        return new Response(new Uint8Array(wav), { headers: { "Content-Type": "audio/wav" } });
      }
      if (url.pathname.startsWith("/v1/text-to-speech/")) {
        voiced.push(url.pathname);
        return new Response(new Uint8Array(wav), { headers: { "Content-Type": "audio/wav" } });
      }
      throw new Error("Unexpected provider call during import");
    });
    const storedFiles = new Set<string>();
    const importedIds = new Set<number>();
    try {
      const choices = await loadElevenLabsImportChoices(target);
      expect(choices?.map((choice) => choice.voiceId)).toEqual([voice.voice_id]);
      const choice = choices?.[0];
      if (!choice) throw new Error("Missing owned clone");
      expect((await importElevenLabsVoice(target, choice, choice.name)).status).toBe("invalid-format");
      expect(audioRequests).toEqual([]);
      isOwner = true;

      const importSample = async () => {
        const result = await importElevenLabsVoice(target, choice, choice.name);
        if (result.status !== "success") throw new Error(`Import failed: ${result.status}`);
        const sample = await loadVoiceSampleById(result.sampleId);
        if (!sample) throw new Error("Imported sample disappeared");
        importedIds.add(result.sampleId);
        storedFiles.add(sample.file_path);
        return result;
      };

      const imported = await importSample();
      expect(audioRequests).toEqual(
        samples.map(({ sample_id }) => `/v1/voices/owned_clone/samples/${sample_id}/audio`),
      );
      expect(imported.durationMs).toBeGreaterThan(0);
      expect((await importSample()).sampleId).toBe(imported.sampleId);
      expect(
        await testSql<
          { delete_on_retire: boolean }[]
        >`SELECT delete_on_retire FROM speech_voice_bindings WHERE sample_id = ${imported.sampleId}`,
      ).toEqual([{ delete_on_retire: false }]);
      const synthesized = await synthesizeVoiceMessage({
        target,
        endpoint: null,
        endpointApiKey: "",
        source: { kind: "clone", voiceSampleId: imported.sampleId },
        script: "Hello",
      });
      expect(synthesized.success).toBe(true);
      expect(voiced).toEqual(["/v1/text-to-speech/owned_clone"]);
      await deleteVoiceSample(imported.sampleId);
      expect(providerDeletes).toEqual([]);
      await importSample();
      expect(await llmProviderRepo.deleteSavedProviderConfig(refs.serverId, "elevenlabs")).toBe(true);
      expect(providerDeletes).toEqual([]);
    } finally {
      for (const id of importedIds) await deleteVoiceSample(id);
      for (const file of storedFiles) await deleteStoredVoiceSample(file);
      mocked.mockRestore();
    }
  });

  it("logs an ElevenLabs outage with its body and keeps its rate limit out of error logs", async () => {
    await useElevenLabsServerFallback();
    upstreamError = "synthetic elevenlabs outage";
    const errorSpy = spyOn(log, "error").mockResolvedValue(undefined);
    const warnSpy = spyOn(log, "warn").mockImplementation(() => undefined);
    try {
      for (const status of [500, 429]) {
        errorSpy.mockClear();
        synthesisStatuses = [429, status];
        const result = await synthesizeVoiceMessage({ ...(await request(true)), routing: routing() });
        expect(result.success).toBe(false);
        expect(result.backendKey).toBe("elevenlabs");
        expect(result.details).not.toContain(upstreamError);
        expect(result.providerDetail).toContain(upstreamError);
        const logged = errorSpy.mock.calls.filter(
          ([, , context]) => context?.errorType === "ElevenLabsOperationFailed",
        );
        expect(logged).toHaveLength(status === 500 ? 1 : 0);
        if (status === 500) expect(logged[0][0]).toContain(result.providerDetail ?? "missing");
      }
    } finally {
      errorSpy.mockRestore();
      warnSpy.mockRestore();
    }
  });

  it("reports the custom endpoint label after personal fallback regardless of its model metadata", async () => {
    const endpoint = await llmProviderRepo.upsertCustomEndpoint({
      serverId: refs.serverId,
      label: "Fallback Design",
      capability: "speech",
      apiStyle: "tts-clone",
      endpointUrl: CUSTOM_SPEECH_URL,
      requiresAuth: false,
      extraConfig: { voice_mode: "voice-design" },
    });
    if (!endpoint?.custom_endpoint_id) throw new Error("Missing fallback target");
    expect(await setSpeechEndpointSelection(refs.serverId, endpoint.custom_endpoint_id, "design")).toBe(true);
    for (const modelName of [null, "", "   ", "custom-model"]) {
      await testSql`UPDATE custom_endpoints SET model_name = ${modelName} WHERE custom_endpoint_id = ${endpoint.custom_endpoint_id}`;
      synthesisStatuses = [429];
      const result = await synthesizeVoiceMessage({ ...(await request(true)), routing: routing() });
      expect(result.success).toBe(true);
      expect(result.usedServerFallback).toBe(true);
      expect(result.targetLabel).toBe(endpoint.label);
      expect(result.attempts?.map((attempt) => attempt.owner.kind)).toEqual(["personal", "server"]);
      expect(result.attempts?.at(-1)?.model).toBe(modelName ?? "");
    }
  });

  it("withholds fallback for explicit models, opt-out, BYOK, invalid input, cancellation, and successful synthesis", async () => {
    for (const condition of ["explicit-model", "disabled", "byok", "invalid", "cancelled", "success"] as const) {
      await testSql`DELETE FROM speech_voice_bindings`;
      requests.length = 0;
      await testSql`UPDATE user_personalization_configs SET personal_server_fallback_enabled = ${condition !== "disabled"} WHERE user_id = ${refs.userId}`;
      await testSql`UPDATE server_byok_configs SET user_byok_mode = ${condition === "byok"} WHERE server_id = ${refs.serverId}`;
      synthesisStatuses = condition === "success" ? [] : [500];
      const input = {
        ...(await request(true)),
        routing: routing(),
        modelIsExplicit: condition === "explicit-model",
        ...(condition === "invalid" ? { script: "x".repeat(2001) } : {}),
        ...(condition === "cancelled" ? { abortSignal: AbortSignal.abort() } : {}),
      };
      const result = await synthesizeVoiceMessage(input);
      expect(result.attempts?.some((attempt) => attempt.owner.kind === "server")).toBe(false);
      expect(syntheses()).toHaveLength(condition === "invalid" || condition === "cancelled" ? 0 : 1);
      if (condition === "byok") {
        await setHostedSpeechSelection(personalScope(), null, "design");
        expect((await resolveSpeechTargets(refs.serverId, refs.userId)).design).toBeNull();
        await setHostedSpeechSelection(personalScope(), googleId);
      }
    }
  });

  it("preserves a failed personal cleanup when server fallback succeeds", async () => {
    deleteFails = true;
    expect((await synthesizeVoiceMessage(await request(true, true))).cleanupPending).toBe(true);
    requests.length = 0;
    synthesisStatuses = [429];
    const result = await synthesizeVoiceMessage({ ...(await request(true)), routing: routing() });
    expect(result.success).toBe(true);
    expect(result.cleanupPending).toBe(true);
    expect(result.usedServerFallback).toBe(true);
    expect(
      result.attempts?.[0].operations.some((operation) => operation.operation === "delete" && !operation.success),
    ).toBe(true);
    expect(syntheses()).toHaveLength(2);
  });

  it("falls back once for malformed provider audio while preserving its usage", async () => {
    malformedSynthesis = true;
    const result = await synthesizeVoiceMessage({ ...(await request(true)), routing: routing() });
    expect(result.success).toBe(true);
    expect(result.usedServerFallback).toBe(true);
    expect(result.attempts?.[0].errorKind).toBe("malformed_response");
    expect(
      result.attempts?.[0].operations.find((operation) => operation.operation === "synthesize")?.usage
        ?.total_output_tokens,
    ).toBe(9);
    expect(created).toBe(2);
    expect(syntheses()).toHaveLength(2);
  });

  it("re-resolves saved sources for server fallback while keeping explicit descriptions fixed", async () => {
    await useElevenLabsServerFallback();
    synthesisStatuses = [500];
    const result = await synthesizeVoiceMessage({ ...(await request(true)), routing: routing() });
    expect(result.success).toBe(true);
    expect(result.effectiveSource).toBe("elevenlabs");
    expect(result.backendKey).toBe("elevenlabs");
    expect(syntheses()).toHaveLength(2);
    requests.length = 0;
    synthesisStatuses = [500];
    const explicit = await synthesizeVoiceMessage({ ...(await request(true, true)), routing: routing(true) });
    expect(explicit.success).toBe(false);
    expect(syntheses()).toHaveLength(1);
    await setHostedSpeechSelection(serverScope(), null, "clone");
    await setHostedSpeechSelection(serverScope(), googleId);
    requests.length = 0;
    synthesisStatuses = [429];
    const explicitInput = await request(true, true);
    explicitInput.source = { kind: "design", designPrompt: "One-off bright narrator" };
    const explicitFallback = await synthesizeVoiceMessage({
      ...explicitInput,
      routing: { ...routing(true), persona: { ...routing().persona, voice_source_priority: "clone" } },
    });
    expect(explicitFallback.success).toBe(true);
    expect(explicitFallback.effectiveSource).toBe("design");
    expect(explicitFallback.attempts?.map(({ source }) => source)).toEqual(["design", "design"]);
    expect(
      requests
        .filter(({ url }) => url.endsWith("/voices"))
        .map(({ init }) => JSON.parse(String(init.body)).voice.prompted.input),
    ).toEqual(["One-off bright narrator", "One-off bright narrator"]);
    requests.length = 0;
    synthesisStatuses = [401, 503];
    const failedFallback = await synthesizeVoiceMessage({ ...(await request(true)), routing: routing() });
    expect(failedFallback.success).toBe(false);
    expect(failedFallback.usedServerFallback).toBe(true);
    expect(failedFallback.attempts?.map(({ owner, source }) => [owner.kind, source])).toEqual([
      ["personal", "design"],
      ["server", "design"],
    ]);
    expect(syntheses()).toHaveLength(2);
    expect(syntheses().every(({ url }) => url.endsWith("/interactions"))).toBe(true);
  });

  it("cleans personal bindings with their old credential before replacement and registration removal", async () => {
    const old = (await llmProviderRepo.loadUserSavedProviderConfigs(refs.userId)).find(
      (row) => row.provider === "google",
    );
    if (!old) throw new Error("Missing personal test config");
    expect((await synthesizeVoiceMessage(await request(true))).success).toBe(true);
    const key = await encryptApiKey("synthetic-replaced-personal");
    expect(
      await llmProviderRepo.upsertUserSavedProviderConfig(refs.userId, {
        ...old,
        api_key: key.encrypted,
        key_version: key.version,
      }),
    ).toBe(true);
    expect(new Headers(deletes().at(-1)?.init.headers).get("x-goog-api-key")).toBe("synthetic-personal-google");
    expect((await synthesizeVoiceMessage(await request(true))).success).toBe(true);
    expect(await llmProviderRepo.deleteUserProviderRegistration(refs.userId, "google")).toBe(true);
    expect(new Headers(deletes().at(-1)?.init.headers).get("x-goog-api-key")).toBe("synthetic-replaced-personal");
    expect(await testSql`SELECT * FROM speech_voice_bindings`).toHaveLength(0);
    expect(await llmProviderRepo.upsertUserSavedProviderConfig(refs.userId, old)).toBe(true);
  });

  it("reports a failed old-key deletion once and excludes its retained row from later synthesis cleanup", async () => {
    const oldServer = await llmProviderRepo.loadSavedProviderConfig(refs.serverId, "google");
    const oldPersonal = (await llmProviderRepo.loadUserSavedProviderConfigs(refs.userId)).find(
      (row) => row.provider === "google",
    );
    if (!oldServer || !oldPersonal) throw new Error("Missing test credentials");
    const errorSpy = spyOn(log, "error").mockResolvedValue(undefined);
    try {
      for (const personal of [false, true]) {
        const saveKey = (key: { encrypted: Buffer; version: number }) =>
          personal
            ? llmProviderRepo.upsertUserSavedProviderConfig(refs.userId, {
                ...oldPersonal,
                api_key: key.encrypted,
                key_version: key.version,
              })
            : llmProviderRepo.upsertSavedProviderConfig(refs.serverId, {
                ...oldServer,
                api_key: key.encrypted,
                key_version: key.version,
              });
        expect((await synthesizeVoiceMessage(await request(personal))).success).toBe(true);
        const previous = await loadSpeechCredentialForCleanup(personal ? personalScope() : serverScope(), "google");
        if (!previous) throw new Error("Missing test credential owner");
        deleteFails = true;
        errorSpy.mockClear();
        const nextKey = await encryptApiKey("synthetic-replacement-cleanup-failure");
        expect(await saveKey(nextKey)).toBe(true);
        expect(errorSpy).toHaveBeenCalledTimes(1);
        const pending = await loadPendingSpeechVoiceDeletions(previous.credentialId, personal ? "personal" : "server");
        expect(pending).toHaveLength(1);
        expect(pending[0].credential_revision).toBe(previous.credentialRevision);
        requests.length = 0;
        errorSpy.mockClear();
        for (let invocation = 0; invocation < 2; invocation++) {
          const result = await synthesizeVoiceMessage(await request(personal));
          expect(result.success).toBe(true);
          expect(result.cleanupPending).toBe(false);
        }
        expect(errorSpy).not.toHaveBeenCalled();
        expect(deletes()).toHaveLength(0);
        expect(syntheses()).toHaveLength(2);
        expect(await loadPendingSpeechVoiceDeletions(previous.credentialId, personal ? "personal" : "server")).toEqual(
          pending,
        );
        deleteFails = false;
        const original = personal ? oldPersonal : oldServer;
        if (!original.api_key) throw new Error("Missing original test key");
        expect(await saveKey({ encrypted: original.api_key, version: original.key_version })).toBe(true);
      }
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("excludes another Cloud project's pending voices from cleanup requests, status, and repeated errors", async () => {
    const key = await encryptApiKey("original-project::global");
    const [credential] = await testSql`
      INSERT INTO saved_provider_configs (server_id, provider, api_key, key_version)
      VALUES (${refs.serverId}, 'vertex', ${key.encrypted}, ${key.version})
      RETURNING saved_config_id, credential_revision
    `;
    const pending = await savePendingSpeechVoiceDeletion(
      {
        persona_id: null,
        saved_config_id: credential.saved_config_id,
        user_saved_config_id: null,
        credential_revision: credential.credential_revision,
        transport: "vertex",
        project: "original-project",
        location: "global",
        prompt_hash: "synthetic-cloud-prompt",
      },
      "voice_other_project",
    );
    const errorSpy = spyOn(log, "error").mockResolvedValue(undefined);
    try {
      for (let invocation = 0; invocation < 2; invocation++) {
        expect(
          await cleanupPendingGoogleVoices(
            serverScope(),
            credential.saved_config_id,
            credential.credential_revision,
            "different-project::global",
            [],
          ),
        ).toBe(true);
      }
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(errorSpy).not.toHaveBeenCalled();
      expect(await loadPendingSpeechVoiceDeletions(credential.saved_config_id, "server")).toEqual([pending]);
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("deletes retired prompts and persona voices, and uses the old key before credential replacement or removal", async () => {
    expect((await synthesizeVoiceMessage(await request())).success).toBe(true);
    await testSql`UPDATE persona_voice_configs SET speech_voice_design_prompt = 'Changed narration' WHERE persona_id = ${refs.personaId}`;
    const changed = await request();
    changed.source = { kind: "design", designPrompt: "Changed narration", personaId: refs.personaId };
    expect((await synthesizeVoiceMessage(changed)).success).toBe(true);
    expect(deletes()).toHaveLength(1);
    const old = await llmProviderRepo.loadSavedProviderConfig(refs.serverId, "google");
    if (!old) throw new Error("Missing test config");
    const key = await encryptApiKey("synthetic-replaced-google");
    expect(
      await llmProviderRepo.upsertSavedProviderConfig(refs.serverId, {
        ...old,
        api_key: key.encrypted,
        key_version: key.version,
      }),
    ).toBe(true);
    expect(new Headers(deletes().at(-1)?.init.headers).get("x-goog-api-key")).toBe("synthetic-server-google");
    expect(await testSql`SELECT * FROM speech_voice_bindings`).toHaveLength(0);
    const [alter] =
      await testSql`INSERT INTO personas (server_id, persona_nickname, is_alter) VALUES (${refs.serverId}, 'Juno', true) RETURNING persona_id`;
    await testSql`INSERT INTO persona_voice_configs (persona_id, speech_voice_design_prompt) VALUES (${alter.persona_id}, 'Warm narration')`;
    const alterInput = await request();
    alterInput.source = { kind: "design", designPrompt: "Warm narration", personaId: alter.persona_id };
    expect((await synthesizeVoiceMessage(alterInput)).success).toBe(true);
    expect(await personaRepository.removePersona(alter.persona_id)).toBe(true);
    expect(await testSql`SELECT * FROM speech_voice_bindings`).toHaveLength(0);
    expect(
      (
        await synthesizeVoiceMessage({
          ...(await request()),
          source: { kind: "design", designPrompt: "Changed narration", personaId: refs.personaId },
        })
      ).success,
    ).toBe(true);
    expect(await llmProviderRepo.deleteSavedProviderConfig(refs.serverId, "google")).toBe(true);
    expect(new Headers(deletes().at(-1)?.init.headers).get("x-goog-api-key")).toBe("synthetic-replaced-google");
    expect(await testSql`SELECT * FROM speech_voice_bindings`).toHaveLength(0);
  });
});
