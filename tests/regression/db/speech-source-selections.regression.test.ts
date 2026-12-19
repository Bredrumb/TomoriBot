import { createPersona } from "../../helpers/fixtures";
import { existsSync } from "node:fs";
import { customEndpointModelName } from "@/utils/provider/customProviderUtils";
import {
  addCustomEndpointConnection,
  providerPanelOperations,
  saveProviderModel,
} from "@/utils/provider/providerPanelOperations";
import { resetRepository } from "@/utils/db/repositories/ResetRepository";
import path from "node:path";
import { seedModelsFromCatalog } from "@/db/seed/catalog/modelSeed";
import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test";
import {
  llmProviderRepo,
  personaRepository,
  configRepository,
  exportRepository,
  importRepository,
} from "@/utils/db/repositories";
import { loadActiveEndpoint, setSpeechEndpointSelection } from "@/utils/db/repositories/SpeechRepository";
import * as remote from "@/utils/security/userRemoteFetch";
import { resolveSpeechTargets } from "@/utils/provider/speechEndpointResolver";
import { synthesizeVoiceMessage } from "@/utils/speech/voiceMessageSynthesis";
import { createSpeechWav } from "../../helpers/speechAudio";
import { storeVoiceSample, deleteStoredVoiceSample } from "@/utils/storage/voiceSampleStorage";
import { resolveStoredVoiceSource, resolveVoiceSourceCandidates } from "@/utils/speech/voiceSourceResolution";
import { loadGenerationModelChoices, GenerationModelUnavailableError } from "@/utils/provider/generationModels";
import { DB_TESTS_AVAILABLE, executeTestSqlFile, setupTestDb, testSql } from "./setup/testDb";

describe.skipIf(!DB_TESTS_AVAILABLE)("Server speech source selections", () => {
  let serverId: number;
  let otherServerId: number;
  let personaId: number;
  let reviseSpeechCredentials: string;
  const serverDiscId = "_speech_source_selections";
  const otherDiscId = "_speech_source_selections_other";
  const migration = path.join(process.cwd(), "src/db/migrations/101_speech_source_selections.sql");
  const downgrade = path.join(process.cwd(), "src/db/migrations/101_speech_source_selections.down.sql");
  const hostedMigration = path.join(process.cwd(), "src/db/migrations/102_hosted_speech_models.sql");
  const subscriptionMigration = path.join(process.cwd(), "src/db/migrations/901_subscription_speech_selections.sql");
  const hostedDowngrade = path.join(process.cwd(), "src/db/migrations/102_hosted_speech_models.down.sql");
  const designMigration = path.join(process.cwd(), "src/db/migrations/109_openrouter_design_speech_models.sql");
  const decisionMigration = path.join(process.cwd(), "src/db/migrations/098_decision_models.sql");
  const breezeMigration = path.join(process.cwd(), "src/db/migrations/157_breeze_speech_endpoints.sql");
  const breezeDowngrade = path.join(process.cwd(), "src/db/migrations/157_breeze_speech_endpoints.down.sql");

  const namedSpeechMigration = path.join(process.cwd(), "src/db/migrations/162_zonos_voice_samples.sql");
  const priorityMigration = "src/db/migrations/164_clone_voice_priority.sql";
  const priorityDowngrade = "src/db/migrations/164_clone_voice_priority.down.sql";

  beforeAll(async () => {
    await setupTestDb();
    await executeTestSqlFile(namedSpeechMigration);
    const [definition] = await testSql<
      { body: string }[]
    >`SELECT pg_get_functiondef('revise_speech_credentials()'::regprocedure) AS body`;
    reviseSpeechCredentials = definition.body;
    await testSql`DELETE FROM servers WHERE server_disc_id IN (${serverDiscId}, ${otherDiscId})`;
    const [server] = await testSql`INSERT INTO servers (server_disc_id) VALUES (${serverDiscId}) RETURNING server_id`;
    const [other] = await testSql`INSERT INTO servers (server_disc_id) VALUES (${otherDiscId}) RETURNING server_id`;
    serverId = server.server_id;
    otherServerId = other.server_id;
    const [persona] = await testSql`
      INSERT INTO personas (server_id, persona_nickname, is_alter)
      VALUES (${serverId}, 'Mirri', false) RETURNING persona_id
    `;
    personaId = persona.persona_id;
  });

  afterAll(async () => {
    await executeTestSqlFile(namedSpeechMigration);
    await executeTestSqlFile(priorityMigration);
    await testSql.unsafe(reviseSpeechCredentials);
    await testSql`DELETE FROM servers WHERE server_disc_id IN (${serverDiscId}, ${otherDiscId})`;
  });

  async function endpoint(label: string, mode: "clone" | "voice-design" | "auto", owner = serverId) {
    const row = await llmProviderRepo.upsertCustomEndpoint({
      serverId: owner,
      label,
      capability: "speech",
      apiStyle: "tts-clone",
      endpointUrl: "http://127.0.0.1:9000",
      requiresAuth: false,
      extraConfig: { voice_mode: mode },
    });
    if (!row?.custom_endpoint_id) throw new Error("Endpoint fixture failed");
    return row;
  }

  async function selections() {
    return {
      design: await loadActiveEndpoint(serverId, "design"),
      clone: await loadActiveEndpoint(serverId, "clone"),
    };
  }

  it("routes Design-only and Clone-only personas concurrently and respects priority with both sources", async () => {
    const design = await endpoint("Design", "voice-design");
    const clone = await endpoint("Clone", "clone");
    expect(await setSpeechEndpointSelection(serverId, design.custom_endpoint_id ?? null)).toBe(true);
    expect(await setSpeechEndpointSelection(serverId, clone.custom_endpoint_id ?? null)).toBe(true);
    const targets = await selections();
    expect(targets.design?.custom_endpoint_id).toBe(design.custom_endpoint_id);
    expect(targets.clone?.custom_endpoint_id).toBe(clone.custom_endpoint_id);
    for (const priority of ["design", "clone"] as const) {
      const persona = {
        speech_voice_design_prompt: "Warm voice",
        speech_voice_sample_id: 12,
        voice_source_priority: priority,
      };
      expect(resolveVoiceSourceCandidates({ targets, persona })[0]?.shape).toBe(priority);
    }
    expect(
      resolveVoiceSourceCandidates({ targets, persona: { speech_voice_design_prompt: "Warm voice" } })[0]?.shape,
    ).toBe("design");
    expect(resolveVoiceSourceCandidates({ targets, persona: { speech_voice_sample_id: 12 } })[0]?.shape).toBe("clone");
  });

  it("registers a Zonos sample once across concurrent calls and recovers an evicted speaker", async () => {
    const state = createPersona({ server_id: serverId, persona_id: personaId });
    const connection = {
      state,
      serverDiscId,
      label: "local-studio",
      apiStyle: "openai-compatible-tts" as const,
      endpointUrl: "http://127.0.0.1:1919/v1",
      authToken: "",
    };
    let steering = true;
    const discovery = spyOn(remote, "fetchUserRemoteUrl").mockImplementation(async (url) => {
      switch (new URL(String(url)).pathname) {
        case "/v1/models":
          return Response.json({ data: [{ id: "zonos3", owned_by: "zyphra" }] });
        case "/v2/capabilities":
          return Response.json({ speaker_enabled: true, speaker_audio_upload: true });
        case "/v2/controls":
          if (steering)
            return Response.json({
              sets: { mood: { modes: ["reference", "embedding"] } },
              directions: { "mood.valence": {}, "mood.arousal": {} },
            });
      }
      return new Response(null, { status: 404 });
    });
    let connectionId: number;
    try {
      const added = await addCustomEndpointConnection(connection);
      if (added.status !== "success") throw Error("Missing speech connection");
      const { entryId } = added;
      connectionId = Number(entryId.slice("endpoint:".length));
      expect(
        (await saveProviderModel({ state, serverDiscId, entryId, capability: "speech", codeName: "studio-voice" }))
          .status,
      ).toBe("success");
      for (const enabled of [false, true]) {
        steering = enabled;
        expect((await providerPanelOperations.editServerEndpoint({ ...connection, entryId })).status).toBe("success");
        expect(
          (await llmProviderRepo.loadCustomEndpointConnectionById(connectionId))?.behavior?.zonos_mood_steering,
        ).toBe(enabled);
      }
    } finally {
      discovery.mockRestore();
    }
    const [zonos] = await llmProviderRepo.loadCustomEndpointsByConnectionId(connectionId);
    if (!zonos?.custom_endpoint_id) throw new Error("Missing Zonos fixture");
    expect(await setSpeechEndpointSelection(serverId, zonos.custom_endpoint_id, "clone")).toBe(true);
    const targets = await resolveSpeechTargets(serverId);
    const [sample] = await testSql`INSERT INTO voice_samples (server_id, name, file_path, duration_ms)
      VALUES (${serverId}, 'Test reference', '', 200) RETURNING sample_id`;
    const audio = createSpeechWav();
    const path = await storeVoiceSample({ serverId, sampleId: sample.sample_id, buffer: audio });
    if (!path) throw new Error("Missing reference fixture");
    await testSql`UPDATE voice_samples SET file_path = ${path} WHERE sample_id = ${sample.sample_id}`;
    const selected = await resolveStoredVoiceSource(targets, {
      persona_id: personaId,
      speech_voice_sample_id: sample.sample_id,
    });
    if (!selected) throw new Error("Sample did not resolve");
    const request = { ...selected, endpoint: null, endpointApiKey: "", script: "Hello", voiceInstructions: "calm" };
    let registrations = 0;
    let session: string | null = null;
    let speaker: string | null = null;
    const send = spyOn(remote, "fetchUserRemoteUrl").mockImplementation(async (url, init) => {
      const body = JSON.parse(String(init?.body));
      const requestSession = new Headers(init?.headers).get("X-TTS-Session-ID");
      expect(requestSession).toBeTruthy();
      if (String(url).endsWith("/v2/speakers")) {
        expect(body.speaker_audio_base64).toBe(audio.toString("base64"));
        session = requestSession;
        speaker = `spk_${++registrations}`;
        return Response.json({ id: speaker, label: "reference", speaker_modes: ["embedding"] });
      }
      expect(new URL(String(url)).pathname).toBe("/v1/audio/speech");
      expect(requestSession).toBe(session);
      expect(body.speaker_mode).toBe("embedding");
      expect(body.model).toBe("zonos3");
      expect(body.response_format).toBe("wav");
      expect(body.input).toBe(request.script);
      expect(body.controls["mood.arousal"]).toBeLessThan(0);
      expect(body).not.toHaveProperty("speaker_audio_base64");
      if (body.voice !== speaker) return Response.json({ detail: `unknown voice '${body.voice}'` }, { status: 400 });
      return new Response(new Uint8Array(audio), { headers: { "Content-Type": "audio/wav" } });
    });
    try {
      const results = await Promise.all([synthesizeVoiceMessage(request), synthesizeVoiceMessage(request)]);
      expect(results.map((result) => result.success)).toEqual([true, true]);
      expect(registrations).toBe(1);
      speaker = null;
      expect((await synthesizeVoiceMessage(request)).success).toBe(true);
      expect(registrations).toBe(2);
    } finally {
      send.mockRestore();
      await deleteStoredVoiceSample(path);
    }
  });

  it("prepares an embedding-only sample, rejects malformed codes and reuses the saved reference", async () => {
    const local = await llmProviderRepo.upsertCustomEndpoint({
      serverId,
      label: "Reference encoder",
      capability: "speech",
      apiStyle: "openai-compatible-tts",
      endpointUrl: "http://127.0.0.1:1919/v1",
      requiresAuth: false,
      modelName: "zonos3",
    });
    if (!local) throw new Error("Missing speech endpoint");
    const [sample] = await testSql`INSERT INTO voice_samples (server_id, name, file_path, duration_ms)
      VALUES (${serverId}, 'Prepared reference', '', 200) RETURNING sample_id`;
    const audio = createSpeechWav();
    const file = await storeVoiceSample({ serverId, sampleId: sample.sample_id, buffer: audio });
    if (!file) throw new Error("Missing sample file");
    await testSql`UPDATE voice_samples SET file_path = ${file} WHERE sample_id = ${sample.sample_id}`;
    await testSql`INSERT INTO zonos_sample_speakers (sample_id, connection_id, endpoint_key, session_id, speaker_id, speaker_mode)
      VALUES (${sample.sample_id}, ${local.connection_id}, ${new Bun.CryptoHasher("sha256").update(JSON.stringify([local.endpoint_url, ""])).digest("hex")}, ${crypto.randomUUID()}, 'spk_existing', 'embedding')`;
    const progress: boolean[] = [];
    const request = {
      endpoint: { ...local, behavior: { zonos_model: "zonos3", zonos_reference_helper: true } },
      endpointApiKey: "",
      script: "Oh!",
      source: { kind: "clone" as const, voiceSampleId: Number(sample.sample_id) },
      onReferencePreparation: async (active: boolean) => {
        progress.push(active);
      },
    };
    const codes = [Array.from({ length: 10 }, (_, index) => index)];
    let valid = false;
    let uploads = 0;
    const job = "a".repeat(64);
    const send = spyOn(remote, "fetchUserRemoteUrl").mockImplementation(async (url, init) => {
      const route = new URL(String(url)).pathname;
      expect(init?.redirect).toBe("error");
      if (route.endsWith("/references")) {
        uploads++;
        expect(Buffer.from(init?.body as Uint8Array).equals(audio)).toBe(true);
        return Response.json({ job }, { status: 202 });
      }
      if (route.endsWith(job)) return Response.json({ codes: valid ? codes : [[4096]] });
      expect(route).toBe("/v1/audio/speech");
      const payload = JSON.parse(String(init?.body));
      expect(payload.speaker_reference_codes).toEqual(codes);
      expect(payload.speaker_mode).toBe("reference");
      expect(payload.voice).toBeUndefined();
      return new Response(new Uint8Array(audio), { headers: { "Content-Type": "audio/wav" } });
    });
    try {
      expect((await synthesizeVoiceMessage(request)).success).toBe(false);
      valid = true;
      expect((await synthesizeVoiceMessage(request)).success).toBe(true);
      expect((await synthesizeVoiceMessage(request)).success).toBe(true);
      expect(uploads).toBe(2);
      expect(progress).toEqual([true, false, true, false]);
    } finally {
      send.mockRestore();
      await deleteStoredVoiceSample(file);
    }
    expect(existsSync(`${file}.zonos`)).toBe(false);
  });

  it("selects a registered named-voice endpoint and sends its voice name only for the compatible shape", async () => {
    const endpoint = await llmProviderRepo.upsertCustomEndpoint({
      serverId,
      label: "Named voices",
      capability: "speech",
      apiStyle: "openai-compatible-tts",
      endpointUrl: "http://127.0.0.1:9001",
      requiresAuth: false,
      modelName: "fixture-tts",
    });
    if (!endpoint?.custom_endpoint_id) throw new Error("Named endpoint setup failed");
    expect(
      await llmProviderRepo.setActiveCustomEndpoint({
        serverId,
        capability: "speech",
        mode: "clone",
        customEndpointId: endpoint.custom_endpoint_id,
      }),
    ).toBe(true);
    const targets = await resolveSpeechTargets(serverId, null);
    expect(targets.clone?.endpoint?.custom_endpoint_id).toBe(endpoint.custom_endpoint_id);

    const voice = await resolveStoredVoiceSource(targets, {
      persona_id: personaId,
      speech_voice_id: "alloy",
      speech_voice_sample_id: 12,
      voice_source_priority: "clone",
    });
    if (!voice) throw new Error("Named voice did not resolve");
    const request = {
      ...voice,
      endpoint: null,
      endpointApiKey: "",
      script: "Hello",
    };
    const send = spyOn(remote, "fetchUserRemoteUrl").mockImplementation(
      async () => new Response(new Uint8Array(createSpeechWav()), { headers: { "Content-Type": "audio/wav" } }),
    );
    try {
      expect(
        (
          await synthesizeVoiceMessage({
            ...request,
            source: { kind: "clone", voiceSampleId: 12 },
          })
        ).success,
      ).toBe(false);
      expect(send).not.toHaveBeenCalled();
      expect((await synthesizeVoiceMessage(request)).success).toBe(true);
      expect(send.mock.calls[0]?.[0]).toBe("http://127.0.0.1:9001/v1/audio/speech");
      expect(JSON.parse(String(send.mock.calls[0]?.[1]?.body))).toMatchObject({ voice: "alloy", model: "fixture-tts" });
    } finally {
      send.mockRestore();
    }

    await llmProviderRepo.upsertCustomEndpoint({
      serverId,
      label: endpoint.label,
      capability: "speech",
      apiStyle: "openai-compatible-tts",
      endpointUrl: endpoint.endpoint_url,
      requiresAuth: false,
      modelName: "fixture-tts",
      extraConfig: { model: "fixture" },
    });
    expect((await selections()).clone?.custom_endpoint_id).toBe(endpoint.custom_endpoint_id);
  });

  it("activates both slots for Auto and clears one slot without touching the other", async () => {
    const auto = await endpoint("Auto", "auto");
    expect(
      await llmProviderRepo.setActiveCustomEndpoint({
        serverId,
        capability: "speech",
        customEndpointId: auto.custom_endpoint_id ?? 0,
      }),
    ).toBe(true);
    let targets = await selections();
    expect(targets.design?.custom_endpoint_id).toBe(auto.custom_endpoint_id);
    expect(targets.clone?.custom_endpoint_id).toBe(auto.custom_endpoint_id);
    expect(await setSpeechEndpointSelection(serverId, null, "design")).toBe(true);
    targets = await selections();
    expect(targets.design).toBeNull();
    expect(targets.clone?.custom_endpoint_id).toBe(auto.custom_endpoint_id);
    const clone = await endpoint("New Clone", "clone");
    await setSpeechEndpointSelection(serverId, auto.custom_endpoint_id ?? null);
    await setSpeechEndpointSelection(serverId, clone.custom_endpoint_id ?? null);
    targets = await selections();
    expect(targets.design?.custom_endpoint_id).toBe(auto.custom_endpoint_id);
    expect(targets.clone?.custom_endpoint_id).toBe(clone.custom_endpoint_id);
  });

  it("rejects foreign ownership and unsupported modes without changing either selection", async () => {
    const foreign = await endpoint("Foreign", "auto", otherServerId);
    const clone = await endpoint("Ineligible Design", "clone");
    const before = await selections();
    expect(await setSpeechEndpointSelection(serverId, foreign.custom_endpoint_id ?? null)).toBe(false);
    expect(await setSpeechEndpointSelection(serverId, clone.custom_endpoint_id ?? null, "design")).toBe(false);
    expect(await selections()).toEqual(before);
    await expect(
      testSql`
      UPDATE server_speech_configs SET speech_design_endpoint_id = ${foreign.custom_endpoint_id}
      WHERE server_id = ${serverId}
    `.execute(),
    ).rejects.toThrow();
    expect(await selections()).toEqual(before);
  });

  it("activates a server Breeze endpoint and restricts a personal registration to its owner's explicit selection", async () => {
    await executeTestSqlFile(breezeMigration);
    const [user] = await testSql`INSERT INTO users (user_disc_id) VALUES ('_speech_breeze_personal') RETURNING user_id`;
    const userId: number = user.user_id;
    try {
      const connection = {
        label: "Breeze",
        capability: "speech",
        apiStyle: "breeze-tts-2",
        endpointUrl: "http://127.0.0.1:8137",
        requiresAuth: false,
      } as const;
      const server = await llmProviderRepo.upsertCustomEndpoint({ ...connection, serverId });
      const personal = await llmProviderRepo.upsertCustomEndpoint({ ...connection, userId });
      if (!server?.custom_endpoint_id || !personal?.custom_endpoint_id) throw new Error("Missing Breeze fixtures");
      expect(await setSpeechEndpointSelection(serverId, server.custom_endpoint_id)).toBe(true);
      expect(await setSpeechEndpointSelection(serverId, personal.custom_endpoint_id)).toBe(false);
      const defaults = await resolveSpeechTargets(serverId, userId);
      expect(defaults.design?.endpoint?.custom_endpoint_id).toBe(server.custom_endpoint_id);
      expect(defaults.clone?.endpoint?.custom_endpoint_id).toBe(server.custom_endpoint_id);

      const choice = (await loadGenerationModelChoices(serverId, userId, "speech")).find(
        (entry) => entry.modelId === personal.custom_endpoint_id && entry.kind === "speech-endpoint",
      );
      if (!choice) throw new Error("Personal Breeze choice unavailable");
      const selected = await resolveSpeechTargets(serverId, userId, choice);
      expect(selected.design?.owner).toEqual({ kind: "personal", ownerId: userId });
      expect(selected.clone?.endpoint?.custom_endpoint_id).toBe(personal.custom_endpoint_id);
      await expect(resolveSpeechTargets(serverId, undefined, choice)).rejects.toThrow(GenerationModelUnavailableError);

      await expect(executeTestSqlFile(breezeDowngrade)).rejects.toThrow();
      expect((await selections()).clone?.custom_endpoint_id).toBe(server.custom_endpoint_id);
      expect(await setSpeechEndpointSelection(serverId, null, "design")).toBe(true);
      expect(await setSpeechEndpointSelection(serverId, null, "clone")).toBe(true);
      try {
        await executeTestSqlFile(breezeDowngrade);
      } finally {
        await executeTestSqlFile(breezeMigration);
      }
      expect(await setSpeechEndpointSelection(serverId, server.custom_endpoint_id)).toBe(true);
    } finally {
      await testSql`DELETE FROM users WHERE user_id = ${userId}`;
    }
  });

  it("clears only unsupported slots after mode edits, then clears references on endpoint and provider deletion", async () => {
    const auto = await endpoint("Editable", "auto");
    await setSpeechEndpointSelection(serverId, auto.custom_endpoint_id ?? null);
    await llmProviderRepo.upsertCustomEndpoint({
      serverId,
      label: auto.label,
      capability: "speech",
      apiStyle: "tts-clone",
      customEndpointId: auto.custom_endpoint_id,
      endpointUrl: auto.endpoint_url,
      requiresAuth: false,
      extraConfig: { voice_mode: "clone" },
    });
    let targets = await selections();
    expect(targets.design).toBeNull();
    expect(targets.clone?.custom_endpoint_id).toBe(auto.custom_endpoint_id);
    await llmProviderRepo.deleteCustomEndpointById(auto.custom_endpoint_id ?? 0, { serverId, serverDiscId });
    expect((await selections()).clone).toBeNull();
    const provider = await endpoint("Deletable", "auto");
    await setSpeechEndpointSelection(serverId, provider.custom_endpoint_id ?? null);
    await llmProviderRepo.deleteServerCustomEndpointConnectionGroup(serverId, [provider.connection_id]);
    targets = await selections();
    expect(targets.design).toBeNull();
    expect(targets.clone).toBeNull();
  });

  it("hydrates both selections and persona priority through repository projections", async () => {
    const auto = await endpoint("Projection", "auto");
    await setSpeechEndpointSelection(serverId, auto.custom_endpoint_id ?? null);
    expect(
      await personaRepository.setVoiceConfig(personaId, {
        speech_voice_sample_id: null,
        speech_voice_id: null,
        speech_voice_name: null,
        speech_voice_design_prompt: "Warm voice",
        voice_source_priority: "clone",
      }),
    ).toBe(true);
    const state = await personaRepository.loadState(serverDiscId);
    expect(state?.config.speech_design_endpoint_id).toBe(auto.custom_endpoint_id);
    expect(state?.config.speech_clone_endpoint_id).toBe(auto.custom_endpoint_id);
    expect(state?.voice_source_priority).toBe("clone");
    const exported = await configRepository.toExportShape(serverDiscId);
    expect(exported?.speech?.speech_design_endpoint_id).toBe(auto.custom_endpoint_id);
    expect(exported?.speech?.speech_clone_endpoint_id).toBe(auto.custom_endpoint_id);
  });

  it("preserves both selections during configuration reset and restores them from configuration export", async () => {
    const design = await endpoint("Preserved Design", "voice-design");
    const clone = await endpoint("Preserved Clone", "clone");
    await setSpeechEndpointSelection(serverId, design.custom_endpoint_id ?? null);
    await setSpeechEndpointSelection(serverId, clone.custom_endpoint_id ?? null);
    const exported = await configRepository.toExportShape(serverDiscId);
    if (!exported) throw new Error("Missing exported configuration");
    await resetRepository.resetServerConfiguration(serverId);
    expect((await selections()).design?.custom_endpoint_id).toBe(design.custom_endpoint_id);
    expect((await selections()).clone?.custom_endpoint_id).toBe(clone.custom_endpoint_id);
    await setSpeechEndpointSelection(serverId, null, "design");
    await setSpeechEndpointSelection(serverId, null, "clone");
    expect(await configRepository.fromExportShape(serverDiscId, exported)).toBe(true);
    const workspaceExport = await exportRepository.exportWorkspaceConfig(serverDiscId);
    const workspaceData = workspaceExport.data;
    if (!workspaceExport.success || !workspaceData || workspaceData.type !== "workspace_config") {
      throw new Error("Missing workspace configuration export");
    }
    await setSpeechEndpointSelection(serverId, null, "clone");
    const restored = await importRepository.importWorkspaceConfig(serverDiscId, workspaceData);
    expect(restored.success).toBe(true);
    const foreign = await endpoint("Foreign import", "auto", otherServerId);
    const rejected = await importRepository.importWorkspaceConfig(serverDiscId, {
      speech: { speech_design_endpoint_id: foreign.custom_endpoint_id ?? null, speech_clone_endpoint_id: null },
    });
    expect(rejected.success).toBe(false);
    expect((await selections()).design?.custom_endpoint_id).toBe(design.custom_endpoint_id);
    expect((await selections()).clone?.custom_endpoint_id).toBe(clone.custom_endpoint_id);
  });

  it("backfills only the legacy winner's eligible slots and leaves unrelated inactive endpoints unused", async () => {
    const candidates = [
      await endpoint("Backfill Clone", "clone"),
      await endpoint("Backfill Design", "voice-design"),
      await endpoint("Backfill Auto", "auto"),
    ];
    const inactive = await endpoint("Inactive Auto", "auto");
    for (const [index, selected] of candidates.entries()) {
      if (!selected?.custom_endpoint_id) throw new Error("Missing endpoint fixture");
      await testSql`
        UPDATE custom_endpoints ce SET is_default = ce.custom_endpoint_id = ${selected.custom_endpoint_id}
        FROM custom_endpoint_connections cec
        WHERE cec.connection_id = ce.connection_id AND cec.server_id = ${serverId}
      `;
      await executeTestSqlFile(migration);
      const targets = await selections();
      expect(targets.design?.custom_endpoint_id ?? null).toBe(
        index === 1 || index === 2 ? selected.custom_endpoint_id : null,
      );
      expect(targets.clone?.custom_endpoint_id ?? null).toBe(
        index === 0 || index === 2 ? selected.custom_endpoint_id : null,
      );
      expect(targets.design?.custom_endpoint_id).not.toBe(inactive.custom_endpoint_id);
      expect(targets.clone?.custom_endpoint_id).not.toBe(inactive.custom_endpoint_id);
    }
  });

  it("saves and edits the model independently of the connection label through the provider panel", async () => {
    const state = createPersona({ server_id: serverId, persona_id: personaId });
    for (const [capability, apiStyle, label] of [
      ["transcription", "openai-compatible-transcription", "whisperx"],
      ["speech", "openai-compatible-tts", "local-voice"],
    ] as const) {
      const original = await llmProviderRepo.upsertCustomEndpoint({
        serverId,
        capability,
        apiStyle,
        label,
        endpointUrl: "http://127.0.0.1:9002",
        requiresAuth: false,
        extraConfig:
          capability === "transcription" ? { model: "legacy-model", language: "ja" } : { voice_mode: "clone" },
      });
      if (!original?.custom_endpoint_id) throw new Error("Missing endpoint fixture");
      expect(customEndpointModelName(original)).toBe(capability === "transcription" ? "legacy-model" : null);
      const input = {
        state,
        serverDiscId,
        capability,
        entryId: `endpoint:${original.connection_id}`,
        editingModelId: original.custom_endpoint_id,
      };
      const codeName = capability === "transcription" ? "large-v3-turbo" : "voice-model";
      expect(await saveProviderModel({ ...input, codeName })).toMatchObject({ status: "success", codeName });
      const [edited] = await llmProviderRepo.loadCustomEndpointsByIds([original.custom_endpoint_id]);
      expect(edited.label).toBe(label);
      expect(customEndpointModelName(edited)).toBe(codeName);
      if (capability === "transcription") {
        expect(edited.extra_config.language).toBe("ja");
      } else {
        expect(await saveProviderModel({ ...input, codeName: "" })).toMatchObject({ status: "success" });
        const [cleared] = await llmProviderRepo.loadCustomEndpointsByIds([original.custom_endpoint_id]);
        expect(customEndpointModelName(cleared)).toBeNull();
      }
    }
  });

  it("switches existing Design priorities to Clone and restores only those personas on rollback", async () => {
    const [design, clone, erased] = await testSql`
      INSERT INTO personas (server_id, persona_nickname, is_alter)
      VALUES (${serverId}, 'Juno', true), (${serverId}, 'Kiri', true), (${serverId}, 'Ember', true)
      RETURNING persona_id
    `;
    const priorities = () => testSql`
      SELECT voice_source_priority FROM persona_voice_configs
      WHERE persona_id IN (${design.persona_id}, ${clone.persona_id}) ORDER BY persona_id
    `;
    try {
      await testSql`INSERT INTO persona_voice_configs (persona_id) VALUES (${clone.persona_id})`;
      await executeTestSqlFile(priorityDowngrade);
      await testSql`
        INSERT INTO persona_voice_configs (persona_id) VALUES (${design.persona_id}), (${erased.persona_id})
      `;
      expect(await priorities()).toEqual([{ voice_source_priority: "design" }, { voice_source_priority: "clone" }]);
      await executeTestSqlFile(priorityMigration);
      expect(await priorities()).toEqual([{ voice_source_priority: "clone" }, { voice_source_priority: "clone" }]);
      await testSql`DELETE FROM personas WHERE persona_id = ${erased.persona_id}`;
      const recorded = await testSql`
        SELECT persona_id FROM voice_source_priority_clone_flip
        WHERE persona_id IN (${design.persona_id}, ${clone.persona_id}, ${erased.persona_id})
      `;
      expect(recorded).toEqual([{ persona_id: design.persona_id }]);
      await executeTestSqlFile(priorityDowngrade);
      expect(await priorities()).toEqual([{ voice_source_priority: "design" }, { voice_source_priority: "clone" }]);
    } finally {
      await testSql`DELETE FROM personas WHERE persona_id IN (${design.persona_id}, ${clone.persona_id}, ${erased.persona_id})`;
      await executeTestSqlFile(priorityMigration);
    }
  });

  it("refuses a lossy downgrade and restores legacy selections after Decision migration replay", async () => {
    const transcription = await llmProviderRepo.upsertCustomEndpoint({
      serverId,
      label: "Preserved transcription",
      capability: "transcription",
      apiStyle: "openai-compatible-transcription",
      endpointUrl: "http://127.0.0.1:9002",
      requiresAuth: false,
      isDefault: true,
    });
    if (!transcription?.custom_endpoint_id) throw new Error("Missing transcription fixture");
    const speechSettings = {
      voice_transcript_chat_mode: true,
      chatterbox_turbo_enabled: false,
      chatterbox_cfg_weight: 0.25,
      chatterbox_exaggeration: 0.75,
    };
    expect(await configRepository.updateSpeechConfig(serverId, speechSettings)).toBe(true);
    const design = await endpoint("Migration Design", "voice-design");
    const clone = await endpoint("Migration Clone", "clone");
    const auto = await endpoint("Migration Auto", "auto");
    await setSpeechEndpointSelection(serverId, design.custom_endpoint_id ?? null);
    await setSpeechEndpointSelection(serverId, clone.custom_endpoint_id ?? null);
    try {
      await executeTestSqlFile(decisionMigration);
      await executeTestSqlFile(priorityDowngrade);
      await executeTestSqlFile("src/db/migrations/163_scoped_speech_models.down.sql");
      await executeTestSqlFile("src/db/migrations/151_elevenlabs_provider.down.sql");
      await executeTestSqlFile(hostedDowngrade);
      await expect(executeTestSqlFile(downgrade)).rejects.toThrow();
      expect((await selections()).design?.custom_endpoint_id).toBe(design.custom_endpoint_id);
      await testSql`UPDATE persona_voice_configs SET voice_source_priority = 'design' WHERE persona_id = ${personaId}`;
      await testSql`
        UPDATE server_speech_configs SET speech_design_endpoint_id = ${auto.custom_endpoint_id},
          speech_clone_endpoint_id = ${auto.custom_endpoint_id} WHERE server_id = ${serverId}
      `;
      await executeTestSqlFile(downgrade);
      await testSql`
        UPDATE custom_endpoints SET is_default = true, updated_at = '2020-01-01'
        WHERE custom_endpoint_id IN (${auto.custom_endpoint_id}, ${clone.custom_endpoint_id})
      `;
      const [sample] = await testSql`
        INSERT INTO voice_samples (server_id, name, file_path, duration_ms)
        VALUES (${serverId}, 'Test sample', 'test.wav', 1000) RETURNING sample_id
      `;
      await testSql`
        UPDATE persona_voice_configs SET speech_voice_sample_id = ${sample.sample_id}, speech_voice_name = 'Test sample'
        WHERE persona_id = ${personaId}
      `;
    } finally {
      await executeTestSqlFile(migration);
      await executeTestSqlFile(hostedMigration);
      await executeTestSqlFile(designMigration);
      await executeTestSqlFile("src/db/migrations/133_hosted_transcription_models.sql");
      await executeTestSqlFile("src/db/migrations/139_api_key_activity.sql");
      await executeTestSqlFile("src/db/migrations/151_elevenlabs_provider.sql");
      await executeTestSqlFile("src/db/migrations/163_scoped_speech_models.sql");
      await executeTestSqlFile(subscriptionMigration);
      await executeTestSqlFile("src/db/migrations/903_subscription_credential_retention.sql");
      await seedModelsFromCatalog(testSql);
    }
    expect((await selections()).design?.custom_endpoint_id).toBe(auto.custom_endpoint_id);
    expect((await selections()).clone?.custom_endpoint_id).toBe(auto.custom_endpoint_id);
    expect((await loadActiveEndpoint(serverId, "transcription"))?.custom_endpoint_id).toBe(
      transcription.custom_endpoint_id,
    );
    const [hostedTranscription] = await testSql`
      INSERT INTO scoped_model_registrations (server_id, transcription_model_id)
      SELECT ${serverId}, transcription_model_id FROM transcription_models WHERE provider = 'google' AND is_default
      RETURNING transcription_model_id
    `;
    expect(hostedTranscription).toBeDefined();
    const [settings] = await testSql`
      SELECT voice_transcript_chat_mode, chatterbox_turbo_enabled, chatterbox_cfg_weight, chatterbox_exaggeration
      FROM server_speech_configs WHERE server_id = ${serverId}
    `;
    expect(settings).toEqual(speechSettings);
    const [voice] =
      await testSql`SELECT voice_source_priority FROM persona_voice_configs WHERE persona_id = ${personaId}`;
    expect(voice.voice_source_priority).toBe("clone");
    await executeTestSqlFile(migration);
    expect((await selections()).clone?.custom_endpoint_id).toBe(auto.custom_endpoint_id);
    await setSpeechEndpointSelection(serverId, null, "design");
    await testSql`UPDATE persona_voice_configs SET voice_source_priority = 'design' WHERE persona_id = ${personaId}`;
    await executeTestSqlFile(migration);
    expect((await selections()).design).toBeNull();
    expect((await selections()).clone?.custom_endpoint_id).toBe(auto.custom_endpoint_id);
    const [preserved] =
      await testSql`SELECT voice_source_priority FROM persona_voice_configs WHERE persona_id = ${personaId}`;
    expect(preserved.voice_source_priority).toBe("design");
    await expect(
      testSql`
      UPDATE server_speech_configs SET speech_clone_model_id = (
        SELECT speech_model_id FROM speech_models WHERE provider = 'openrouter' AND voice_mode = 'clone' AND is_default
      ) WHERE server_id = ${serverId}
    `.execute(),
    ).rejects.toThrow();
  });
});
