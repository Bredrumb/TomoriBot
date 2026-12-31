import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test";
import { MessageFlags, type ChatInputCommandInteraction, type Client, type ModalSubmitInteraction } from "discord.js";
import { execute as generateImage } from "@/commands/generate/image";
import { execute as generateScene } from "@/commands/generate/scene";
import { execute as removePersona } from "@/commands/persona/remove";
import * as chat from "@/events/messageCreate/tomoriChat";
import { forkPointerForAvatarChange } from "@/utils/persona/pointerFork";
import type { TomoriPresetRow } from "@/types/db/schema";
import { resolvePresetTtsVoice } from "@/db/seed/catalog/personas";
import { getCachedAllPersonas, invalidateTomoriStateCache } from "@/utils/cache/tomoriStateCache";
import { cooldownRepository } from "@/utils/db/repositories/CooldownRepository";
import { loadVoiceSamples } from "@/utils/db/repositories/SpeechRepository";
import * as speechRepository from "@/utils/db/repositories/SpeechRepository";
import { configPersonaOperations } from "@/utils/discord/interactions/configPersonaOperations";
import * as interactionCore from "@/utils/discord/ui/interactionCore";
import { generationPersonaOptionValue } from "@/utils/persona/personaOptionValue";
import * as models from "@/utils/provider/generationModels";
import * as planner from "@/utils/provider/hiddenImageTurn";
import * as imageQuota from "@/utils/quota/imageQuotaManager";
import { initializeLocalizer } from "@/utils/text/localizer";
import {
  configRepository,
  llmModelRepo,
  llmOverrideRepo,
  llmProviderRepo,
  presetRepository,
  personaSpriteRepository,
  personaRepository,
} from "@/utils/db/repositories";
import { encryptApiKey } from "@/utils/security/crypto";
import { PersonaTriggerConflictError } from "@/utils/db/repositories/PersonaRepository";
import { splitSqlStatements } from "@/utils/db/sqlSplitter";
import { FIXTURE_IDS, cleanupFixtures, insertFixtures, type FixtureRefs } from "./setup/fixtures";
import { replayDeploymentMigrations } from "./setup/deploymentMigrations";
import { DB_TESTS_AVAILABLE, executeTestSqlFile, setupTestDb, testSql } from "./setup/testDb";
import { personaSpriteMessageRepository } from "@/utils/db/repositories/PersonaSpriteMessageRepository";
import { log } from "@/utils/misc/logger";
import { callMethods, makeFakeInteraction } from "../../helpers/fakeInteraction";
import { createLlmRow, createPersona, createUserRow } from "../../helpers/fixtures";
import { localizedCopy } from "../../helpers/localeCases";

async function executeMigrationFile(fileName: string): Promise<void> {
  const sqlText = await readFile(join(import.meta.dir, "..", "..", "..", "src", "db", "migrations", fileName), "utf-8");
  for (const statement of splitSqlStatements(sqlText)) {
    await testSql.unsafe(statement);
  }
}

describe.skipIf(!DB_TESTS_AVAILABLE)("Persona — regression", () => {
  let refs: FixtureRefs;

  beforeAll(async () => {
    await setupTestDb();
    refs = await insertFixtures(testSql);
  });

  afterAll(async () => {
    await cleanupFixtures(testSql);
  });

  it("allocates fresh lineage IDs above restored and retired IDs after schema replay", async () => {
    const [sequence] = await testSql`SELECT last_value FROM persona_lineage_id_seq`;
    const restoredLineageId = Number(sequence.last_value) + 1;
    const restored = await personaRepository.createAlterPersona({
      serverId: refs.serverId,
      nickname: "_rt_restored_lineage",
      attributes: [],
      sampleDialoguesIn: [],
      sampleDialoguesOut: [],
      personaLineageId: restoredLineageId,
    });
    if (!restored?.persona_id) throw new Error("Expected a restored alter persona");
    try {
      await executeTestSqlFile("src/db/schema.sql");
      const [allocated] = await testSql`SELECT nextval('persona_lineage_id_seq') AS lineage_id`;
      expect(Number(allocated.lineage_id)).toBeGreaterThan(restoredLineageId);

      expect(await personaRepository.removePersona(restored.persona_id)).toBe(true);
      await executeTestSqlFile("src/db/schema.sql");
      const [next] = await testSql`SELECT nextval('persona_lineage_id_seq') AS lineage_id`;
      expect(Number(next.lineage_id)).toBeGreaterThan(Number(allocated.lineage_id));
    } finally {
      await replayDeploymentMigrations();
      await testSql`DELETE FROM personas WHERE persona_id = ${restored.persona_id}`;
    }
  });

  it.each([
    { mode: "scene", generate: generateScene, errorKey: "speakers_changed_description" },
    { mode: "image", generate: generateImage, errorKey: "persona_changed_description" },
  ] as const)("refuses a deleted persona on $mode submission while voice cleanup is pending", async ({
    mode,
    generate,
    errorKey,
  }) => {
    await initializeLocalizer();
    const serverDiscId = FIXTURE_IDS.serverDiscId;
    const alter = await personaRepository.createAlterPersona({
      serverId: refs.serverId,
      nickname: "Rin",
      attributes: [],
      sampleDialoguesIn: [],
      sampleDialoguesOut: [],
    });
    if (!alter?.persona_id) throw new Error("Missing alter fixture");
    const personaId = alter.persona_id;
    const client = {} as Client;
    const user = createUserRow({ user_id: refs.userId, user_disc_id: FIXTURE_IDS.userDiscId });
    const channel = {
      id: "_rt_generation_channel",
      isThread: () => false,
      permissionsFor: () => ({ has: () => true }),
      messages: { fetch: async () => ({ first: () => ({ id: "_rt_scene_message" }) }) },
    };
    const guild = { id: serverDiscId, members: { me: {} }, channels: { cache: new Map([[channel.id, channel]]) } };
    const model: models.GenerationModelChoice = {
      kind: "image",
      source: "server",
      provider: "google",
      modelId: 7,
      name: "Fixture Model",
    };
    const values: Record<string, string> = {
      persona_1: generationPersonaOptionValue(personaId),
      persona_2: generationPersonaOptionValue(refs.personaId),
      ...(mode === "image" && {
        mode: "auto",
        persona: generationPersonaOptionValue(personaId),
        model: models.generationModelValue(model),
      }),
    };
    const command = makeFakeInteraction({
      guild,
      guildId: serverDiscId,
      channel,
      options: { getString: (name) => values[name] ?? null, getBoolean: () => null },
    });
    Object.assign(command.interaction.options, { getSubcommand: () => mode });
    const removal = makeFakeInteraction({
      guild,
      guildId: serverDiscId,
      memberPermissions: { has: () => true },
      options: { getString: () => String(personaId), getBoolean: () => null },
    });
    const submission = makeFakeInteraction({ deferred: mode === "image" });
    const cleanupEntered = Promise.withResolvers<void>();
    const releaseCleanup = Promise.withResolvers<void>();
    let removing: Promise<void> | undefined;
    const startScene = spyOn(chat, "tomoriChat").mockResolvedValue("run");
    const startImage = spyOn(planner, "runHiddenImageTurn").mockResolvedValue({ success: true });
    const restores = [
      startScene,
      startImage,
      spyOn(personaRepository, "loadState").mockResolvedValue(
        createPersona({
          server_id: refs.serverId,
          persona_id: refs.personaId,
          llm: createLlmRow({ has_tools: true }),
          config: { imagegen_enabled: true },
        }),
      ),
      spyOn(models, "loadGenerationModelChoices").mockResolvedValue([model]),
      spyOn(models, "validateGenerationModelSelection").mockResolvedValue(model),
      spyOn(imageQuota, "checkImageQuota").mockResolvedValue({ allowed: true }),
      spyOn(cooldownRepository, "setMessageTriggerCooldownWithWhitelist").mockResolvedValue(),
      spyOn(speechRepository, "loadPersonaSpeechCredentialOwners").mockResolvedValue([
        { kind: "server", ownerId: refs.serverId, provider: "google" },
      ]),
      spyOn(speechRepository, "loadSpeechCredentialForCleanup").mockImplementation(async () => {
        cleanupEntered.resolve();
        await releaseCleanup.promise;
        return null;
      }),
      spyOn(interactionCore, "promptWithRawModal").mockImplementation(async () => {
        removing = removePersona(client, removal.interaction as unknown as ChatInputCommandInteraction, user, "en-US");
        await Promise.race([
          cleanupEntered.promise,
          removing.then(() => {
            throw new Error("Removal ended before voice cleanup");
          }),
        ]);
        expect(await testSql`SELECT persona_id FROM personas WHERE persona_id = ${personaId}`).toHaveLength(0);
        return {
          outcome: "submit",
          interaction: submission.interaction as unknown as ModalSubmitInteraction,
          values: { generate_scene_cycles: "1", generate_image_auto_setting: "snapshot" },
        };
      }),
    ];
    try {
      invalidateTomoriStateCache(serverDiscId);
      expect((await getCachedAllPersonas(serverDiscId)).map((persona) => persona.persona_id)).toContain(personaId);

      await generate(client, command.interaction as unknown as ChatInputCommandInteraction, user, "en-US");

      expect(command.calls).toEqual([]);
      expect(callMethods(removal.calls)).toEqual(["deferReply"]);
      expect(callMethods(submission.calls)).toEqual([mode === "scene" ? "reply" : "editReply"]);
      if (mode === "scene") expect(submission.calls[0].args[0]).toMatchObject({ flags: MessageFlags.Ephemeral });
      expect(JSON.stringify(submission.calls)).toContain(
        localizedCopy("en-US", `commands.generate.${mode}.${errorKey}`),
      );
      expect(startScene).not.toHaveBeenCalled();
      expect(startImage).not.toHaveBeenCalled();
    } finally {
      releaseCleanup.resolve();
      await removing;
      for (const restore of restores.reverse()) restore.mockRestore();
      await testSql`DELETE FROM personas WHERE persona_id = ${personaId}`;
      invalidateTomoriStateCache(serverDiscId);
    }
  });

  it("replaces bundle sprites and reference atomically and rolls them back when a staged voice disappears", async () => {
    const alter = await personaRepository.createAlterPersona({
      serverId: refs.serverId,
      nickname: "_rt_bundle",
      attributes: [],
      sampleDialoguesIn: [],
      sampleDialoguesOut: [],
    });
    if (!alter?.persona_id) throw new Error("Expected bundle target persona");
    const personaId = alter.persona_id;
    let sampleId: number | null = null;
    try {
      await personaRepository.setVoiceConfig(personaId, {
        speech_voice_sample_id: null,
        speech_voice_id: null,
        speech_voice_name: null,
        speech_voice_design_prompt: "Warm and quiet",
        voice_source_priority: "clone",
      });
      await personaRepository.setCharRef(personaId, "old-reference.png");
      await personaSpriteRepository.upsertSprite({
        personaId,
        spriteName: "old",
        spriteKey: "old",
        avatarUrl: "old.png",
        usageInstructions: "",
        isIdentity: false,
      });
      const input = {
        personaId,
        serverDiscId: FIXTURE_IDS.serverDiscId,
        charRefUrl: "new-reference.png",
        sprites: [
          {
            sprite_name: "happy",
            sprite_key: "happy",
            avatar_url: "new.png",
            usage_instructions: "When pleased",
            is_identity: true,
          },
        ],
        voice: { sampleId: 999999999, name: "Mirri" },
      };
      expect(await personaRepository.replaceBundleAssets(input)).toBe(false);
      expect((await personaSpriteRepository.listForPersona(personaId)).map((sprite) => sprite.sprite_key)).toEqual([
        "old",
      ]);
      const [unchanged] =
        await testSql`SELECT char_ref_url FROM persona_imagegen_configs WHERE persona_id = ${personaId}`;
      expect(unchanged.char_ref_url).toBe("old-reference.png");
      const [sample] =
        await testSql`INSERT INTO voice_samples (server_id, name, file_path, duration_ms) VALUES (${refs.serverId}, '_rt_bundle_voice', 'voice.wav', 1000) RETURNING sample_id`;
      sampleId = sample.sample_id as number;
      expect(await personaRepository.replaceBundleAssets({ ...input, voice: { sampleId, name: "Mirri" } })).toBe(true);
      const [voice] =
        await testSql`SELECT speech_voice_sample_id, voice_source_priority, speech_voice_design_prompt FROM persona_voice_configs WHERE persona_id = ${personaId}`;
      expect(voice.speech_voice_sample_id).toBe(sampleId);
      expect(voice.voice_source_priority).toBe("clone");
      expect(voice.speech_voice_design_prompt).not.toBeNull();
      expect((await personaSpriteRepository.listForPersona(personaId)).map((sprite) => sprite.sprite_key)).toEqual([
        "happy",
      ]);
      const [changed] =
        await testSql`SELECT char_ref_url FROM persona_imagegen_configs WHERE persona_id = ${personaId}`;
      expect(changed.char_ref_url).toBe("new-reference.png");
      expect(
        await personaRepository.replaceBundleAssets({ ...input, serverDiscId: "_rt_another_workspace", voice: null }),
      ).toBe(false);
    } finally {
      await personaRepository.removePersona(personaId);
      if (sampleId) await testSql`DELETE FROM voice_samples WHERE sample_id = ${sampleId}`;
    }
  });

  it("warns when a persona disappears before its sprite receipt and retains other write failures", async () => {
    const alter = await personaRepository.createAlterPersona({
      serverId: refs.serverId,
      nickname: "_rt_receipt",
      attributes: [],
      sampleDialoguesIn: [],
      sampleDialoguesOut: [],
    });
    if (!alter?.persona_id) throw new Error("Expected an alter persona");
    const input = {
      messageDiscId: "_rt_sprite_receipt",
      personaId: alter.persona_id,
      spriteName: "Happy",
      channelDiscId: "_rt_receipt_channel",
    };
    const errors = spyOn(log, "error").mockResolvedValue(undefined);
    const warnings = spyOn(log, "warn").mockImplementation(() => {});
    const metrics = spyOn(log, "metric").mockImplementation(() => {});
    try {
      expect(await personaSpriteMessageRepository.record(input)).toBe(true);
      expect(
        await personaSpriteMessageRepository.record({ ...input, messageDiscId: "_rt_invalid_receipt", spriteName: "" }),
      ).toBe(false);
      expect(errors).toHaveBeenCalledTimes(1);
      errors.mockClear();
      await testSql`DELETE FROM personas WHERE persona_id = ${alter.persona_id}`;
      expect(await personaSpriteMessageRepository.record(input)).toBe(false);
      expect(errors).not.toHaveBeenCalled();
      expect(warnings).toHaveBeenCalledTimes(1);
      expect(metrics).toHaveBeenCalledWith("persona_sprite_message_skipped", { reason: "persona_deleted" });
      expect(await personaSpriteMessageRepository.getByMessageIds([input.messageDiscId])).toEqual(new Map());
    } finally {
      errors.mockRestore();
      warnings.mockRestore();
      metrics.mockRestore();
      await testSql`DELETE FROM personas WHERE persona_id = ${alter.persona_id}`;
    }
  });

  it("loadTomoriState returns null for unknown server", async () => {
    const state = await personaRepository.loadState("_rt_unknown_server_9999");
    expect(state).toBeNull();
  });

  it("loadTomoriState assembles a valid TomoriState for the fixture server", async () => {
    const state = await personaRepository.loadState(FIXTURE_IDS.serverDiscId);
    expect(state).not.toBeNull();
    expect(state?.persona_id).toBe(refs.personaId);
    expect(state?.config).not.toBeNull();
    expect(state?.llm).not.toBeNull();
  });

  it("loadTomoriState includes a server_memories array for a fresh persona", async () => {
    const state = await personaRepository.loadState(FIXTURE_IDS.serverDiscId);
    expect(Array.isArray(state?.server_memories)).toBe(true);
  });

  it("reads mirrored fallback models once per state load and keeps mixed chain order", async () => {
    const models = await llmModelRepo.loadAvailableModelsForProvider("openrouter");
    const first = models?.[0]?.llm_id;
    const last = models?.[1]?.llm_id;
    if (!first || !last) throw new Error("Missing fallback models");
    const endpoint = await llmProviderRepo.upsertCustomEndpoint({
      serverId: refs.serverId,
      label: "_rt_fallback",
      capability: "text",
      apiStyle: "openai-compatible",
      endpointUrl: "https://example.invalid/v1",
      modelName: "_rt_fallback",
      requiresAuth: false,
    });
    if (!endpoint?.custom_endpoint_id) throw new Error("Missing fallback endpoint");
    const endpointId = endpoint.custom_endpoint_id;
    const lookups = spyOn(llmModelRepo, "getLlmsByIds");
    try {
      expect(
        await llmOverrideRepo.setFallbackModelRefs(refs.serverId, [
          { type: "llm", id: last },
          { type: "custom_endpoint", id: endpointId },
          { type: "llm", id: first },
        ]),
      ).toBe(true);
      for (const load of [
        () => personaRepository.loadState(FIXTURE_IDS.serverDiscId),
        async () => (await personaRepository.loadAllForServer(FIXTURE_IDS.serverDiscId))[0],
      ]) {
        lookups.mockClear();
        const state = await load();
        expect(state?.fallback_llms?.map((model) => model.llm_id)).toEqual([last, first]);
        expect(state?.fallback_chain).toMatchObject([
          { kind: "llm", model: { llm_id: last } },
          { kind: "custom_endpoint", endpoint: { custom_endpoint_id: endpointId } },
          { kind: "llm", model: { llm_id: first } },
        ]);
        expect(lookups).toHaveBeenCalledTimes(1);
      }

      await configRepository.updateModelConfig(refs.serverId, { fallback_llm_ids: [first] });
      const split = await personaRepository.loadState(FIXTURE_IDS.serverDiscId);
      expect(split?.fallback_llms?.map((model) => model.llm_id)).toEqual([first]);
      expect(split?.fallback_chain?.[0]).toMatchObject({ kind: "llm", model: { llm_id: last } });
    } finally {
      lookups.mockRestore();
      await llmOverrideRepo.setFallbackModelRefs(refs.serverId, []);
      await testSql`DELETE FROM custom_endpoint_connections WHERE connection_id = ${endpoint.connection_id}`;
    }
  });

  it("loadTomoriState and loadAllPersonasForServer read persona config from split tables", async () => {
    try {
      await personaRepository.setContextNote(refs.personaId, "_rt_note_from_setter", 4);
      expect(await personaRepository.setLiveVoiceName(refs.personaId, "Kore")).toBe(true);
      await personaRepository.setVoiceConfig(refs.personaId, {
        speech_voice_sample_id: null,
        speech_voice_id: "_rt_voice_from_setter",
        speech_voice_name: "_rt_voice_name_from_setter",
        voice_source_priority: "design",
        speech_voice_design_prompt: "_rt_voice_prompt_from_setter",
      });
      await personaRepository.setPhysicalAppearanceTags(refs.personaId, ["_rt_tag_from_setter"]);
      await personaRepository.setCharRef(refs.personaId, "_rt_ref_from_setter");
      await personaRepository.setNaiAttg(refs.personaId, {
        nai_attg_author: "_rt_author_from_setter",
        nai_attg_title: "_rt_title_from_setter",
        nai_attg_tags: "_rt_tags_from_setter",
        nai_attg_genre: "_rt_genre_from_setter",
        nai_attg_stars: 3,
      });

      await testSql`
        UPDATE persona_context_note_configs
        SET context_note = '_rt_note_from_split', context_note_depth = 9
        WHERE persona_id = ${refs.personaId}
      `;
      await testSql`
        UPDATE persona_voice_configs
        SET
          speech_voice_id = '_rt_voice_from_split',
          speech_voice_name = '_rt_voice_name_from_split',
          speech_voice_design_prompt = '_rt_voice_prompt_from_split'
        WHERE persona_id = ${refs.personaId}
      `;
      await testSql`
        UPDATE persona_imagegen_configs
        SET physical_appearance_tags = ARRAY['_rt_tag_from_split']::TEXT[], char_ref_url = '_rt_ref_from_split'
        WHERE persona_id = ${refs.personaId}
      `;
      await testSql`
        UPDATE persona_textgen_configs
        SET
          nai_attg_author = '_rt_author_from_split',
          nai_attg_title = '_rt_title_from_split',
          nai_attg_tags = '_rt_tags_from_split',
          nai_attg_genre = '_rt_genre_from_split',
          nai_attg_stars = 5
        WHERE persona_id = ${refs.personaId}
      `;

      const state = await personaRepository.loadState(FIXTURE_IDS.serverDiscId);
      expect(state?.context_note).toBe("_rt_note_from_split");
      expect(state?.context_note_depth).toBe(9);
      expect(state?.speech_voice_id).toBe("_rt_voice_from_split");
      expect(state?.speech_voice_name).toBe("_rt_voice_name_from_split");
      expect(state?.speech_voice_design_prompt).toBe("_rt_voice_prompt_from_split");
      expect(state?.physical_appearance_tags).toEqual(["_rt_tag_from_split"]);
      expect(state?.char_ref_url).toBe("_rt_ref_from_split");
      expect(state?.nai_attg_author).toBe("_rt_author_from_split");
      expect(state?.nai_attg_title).toBe("_rt_title_from_split");
      expect(state?.nai_attg_tags).toBe("_rt_tags_from_split");
      expect(state?.nai_attg_genre).toBe("_rt_genre_from_split");
      expect(state?.nai_attg_stars).toBe(5);

      const personas = await personaRepository.loadAllForServer(FIXTURE_IDS.serverDiscId);
      const loaded = personas.find((persona) => persona.persona_id === refs.personaId);
      expect(loaded?.context_note).toBe("_rt_note_from_split");
      expect(loaded?.gemini_live_voice_name).toBe("Kore");
      expect(state?.gemini_live_voice_name).toBe("Kore");
      expect(await personaRepository.setLiveVoiceName(refs.personaId, null)).toBe(true);
      const cleared = await personaRepository.loadState(FIXTURE_IDS.serverDiscId);
      expect(cleared?.gemini_live_voice_name).toBeNull();
      expect(cleared?.speech_voice_id).toBe(loaded?.speech_voice_id);
      expect(loaded?.speech_voice_id).toBe("_rt_voice_from_split");
      expect(loaded?.physical_appearance_tags).toEqual(["_rt_tag_from_split"]);
      expect(loaded?.nai_attg_author).toBe("_rt_author_from_split");
    } finally {
      await testSql`DELETE FROM persona_context_note_configs WHERE persona_id = ${refs.personaId}`;
      await testSql`DELETE FROM persona_voice_configs WHERE persona_id = ${refs.personaId}`;
      await testSql`DELETE FROM persona_imagegen_configs WHERE persona_id = ${refs.personaId}`;
      await testSql`DELETE FROM persona_textgen_configs WHERE persona_id = ${refs.personaId}`;
    }
  });

  it("loadTomoriState tolerates missing persona split rows", async () => {
    await testSql`DELETE FROM persona_context_note_configs WHERE persona_id = ${refs.personaId}`;
    await testSql`DELETE FROM persona_voice_configs WHERE persona_id = ${refs.personaId}`;
    await testSql`DELETE FROM persona_imagegen_configs WHERE persona_id = ${refs.personaId}`;
    await testSql`DELETE FROM persona_textgen_configs WHERE persona_id = ${refs.personaId}`;

    const state = await personaRepository.loadState(FIXTURE_IDS.serverDiscId);
    expect(state).not.toBeNull();
    expect(state?.context_note).toBeNull();
    expect(state?.context_note_depth).toBe(0);
    expect(state?.speech_voice_sample_id).toBeNull();
    expect(state?.speech_voice_id).toBeNull();
    expect(state?.speech_voice_name).toBeNull();
    expect(state?.speech_voice_design_prompt).toBeNull();
    expect(state?.physical_appearance_tags).toEqual([]);
    expect(state?.char_ref_url).toBeNull();
    expect(state?.nai_attg_author).toBeNull();
    expect(state?.nai_attg_stars).toBeNull();
  });

  it("createAlterPersona seeds persona imagegen and textgen split rows", async () => {
    const alterName = `_rt_split_seed_alter_${Date.now()}`;
    let alterPersonaId: number | null = null;

    try {
      const alter = await personaRepository.createAlterPersona({
        serverId: refs.serverId,
        nickname: alterName,
        attributes: ["_rt_seed_attr"],
        sampleDialoguesIn: ["_rt_seed_in"],
        sampleDialoguesOut: ["_rt_seed_out"],
        physicalAppearanceTags: ["_rt_seed_tag"],
        charRefUrl: "_rt_seed_ref",
        naiAttgAuthor: "_rt_seed_author",
        naiAttgTitle: "_rt_seed_title",
        naiAttgTags: "_rt_seed_tags",
        naiAttgGenre: "_rt_seed_genre",
        naiAttgStars: 4,
      });
      alterPersonaId = alter?.persona_id ?? null;
      expect(alterPersonaId).not.toBeNull();

      const [imagegenRow] = await testSql<Array<{ physical_appearance_tags: string[]; char_ref_url: string }>>`
        SELECT physical_appearance_tags, char_ref_url
        FROM persona_imagegen_configs
        WHERE persona_id = ${alterPersonaId}
      `;
      expect(imagegenRow.physical_appearance_tags).toEqual(["_rt_seed_tag"]);
      expect(imagegenRow.char_ref_url).toBe("_rt_seed_ref");

      const [textgenRow] = await testSql<Array<{ nai_attg_author: string; nai_attg_stars: number }>>`
        SELECT nai_attg_author, nai_attg_stars
        FROM persona_textgen_configs
        WHERE persona_id = ${alterPersonaId}
      `;
      expect(textgenRow.nai_attg_author).toBe("_rt_seed_author");
      expect(textgenRow.nai_attg_stars).toBe(4);

      const personas = await personaRepository.loadAllForServer(FIXTURE_IDS.serverDiscId);
      const loadedAlter = personas.find((persona) => persona.persona_id === alterPersonaId);
      expect(loadedAlter?.physical_appearance_tags).toEqual(["_rt_seed_tag"]);
      expect(loadedAlter?.char_ref_url).toBe("_rt_seed_ref");
      expect(loadedAlter?.nai_attg_author).toBe("_rt_seed_author");
      expect(loadedAlter?.nai_attg_stars).toBe(4);
    } finally {
      if (alterPersonaId !== null) {
        await testSql`DELETE FROM personas WHERE persona_id = ${alterPersonaId}`;
      } else {
        await testSql`DELETE FROM personas WHERE server_id = ${refs.serverId} AND persona_nickname = ${alterName}`;
      }
    }
  });

  it("migration 045 backfills missing split rows and lets mirror values win drift", async () => {
    let missingSplitPersonaId: number | null = null;

    try {
      await executeMigrationFile("125_rename_character_reference_columns.down.sql");
      await executeMigrationFile("046_drop_persona_mirror_columns.down.sql");

      const [missingSplitPersona] = await testSql<Array<{ persona_id: number }>>`
        INSERT INTO personas (server_id, persona_nickname, is_alter)
        VALUES (${refs.serverId}, '_rt_045_missing_split', true)
        RETURNING persona_id
      `;
      missingSplitPersonaId = missingSplitPersona.persona_id;

      await testSql`
        UPDATE personas
        SET
          context_note = '_rt_045_mirror_note',
          context_note_depth = 8,
          speech_voice_id = '_rt_045_mirror_voice',
          speech_voice_name = '_rt_045_mirror_voice_name',
          speech_voice_design_prompt = '_rt_045_mirror_prompt',
          physical_appearance_tags = ARRAY['_rt_045_mirror_tag']::TEXT[],
          nai_char_ref_url = '_rt_045_mirror_ref',
          nai_attg_author = '_rt_045_mirror_author',
          nai_attg_title = '_rt_045_mirror_title',
          nai_attg_tags = '_rt_045_mirror_tags',
          nai_attg_genre = '_rt_045_mirror_genre',
          nai_attg_stars = 2
        WHERE persona_id = ${refs.personaId}
      `;
      await testSql`
        INSERT INTO persona_context_note_configs (persona_id, context_note, context_note_depth)
        VALUES (${refs.personaId}, '_rt_045_old_note', 1)
        ON CONFLICT (persona_id) DO UPDATE SET
          context_note = EXCLUDED.context_note,
          context_note_depth = EXCLUDED.context_note_depth
      `;
      await testSql`
        INSERT INTO persona_voice_configs (
          persona_id, speech_voice_id, speech_voice_name, speech_voice_design_prompt
        )
        VALUES (${refs.personaId}, '_rt_045_old_voice', '_rt_045_old_voice_name', '_rt_045_old_prompt')
        ON CONFLICT (persona_id) DO UPDATE SET
          speech_voice_id = EXCLUDED.speech_voice_id,
          speech_voice_name = EXCLUDED.speech_voice_name,
          speech_voice_design_prompt = EXCLUDED.speech_voice_design_prompt
      `;
      await testSql`
        INSERT INTO persona_imagegen_configs (persona_id, physical_appearance_tags, nai_char_ref_url)
        VALUES (${refs.personaId}, ARRAY['_rt_045_old_tag']::TEXT[], '_rt_045_old_ref')
        ON CONFLICT (persona_id) DO UPDATE SET
          physical_appearance_tags = EXCLUDED.physical_appearance_tags,
          nai_char_ref_url = EXCLUDED.nai_char_ref_url
      `;
      await testSql`
        INSERT INTO persona_textgen_configs (
          persona_id, nai_attg_author, nai_attg_title, nai_attg_tags, nai_attg_genre, nai_attg_stars
        )
        VALUES (
          ${refs.personaId},
          '_rt_045_old_author',
          '_rt_045_old_title',
          '_rt_045_old_tags',
          '_rt_045_old_genre',
          1
        )
        ON CONFLICT (persona_id) DO UPDATE SET
          nai_attg_author = EXCLUDED.nai_attg_author,
          nai_attg_title = EXCLUDED.nai_attg_title,
          nai_attg_tags = EXCLUDED.nai_attg_tags,
          nai_attg_genre = EXCLUDED.nai_attg_genre,
          nai_attg_stars = EXCLUDED.nai_attg_stars
      `;

      await testSql`
        UPDATE personas
        SET
          context_note = '_rt_045_missing_note',
          context_note_depth = 6,
          physical_appearance_tags = ARRAY['_rt_045_missing_tag']::TEXT[],
          nai_attg_author = '_rt_045_missing_author'
        WHERE persona_id = ${missingSplitPersonaId}
      `;
      await testSql`DELETE FROM persona_context_note_configs WHERE persona_id = ${missingSplitPersonaId}`;
      await testSql`DELETE FROM persona_imagegen_configs WHERE persona_id = ${missingSplitPersonaId}`;
      await testSql`DELETE FROM persona_textgen_configs WHERE persona_id = ${missingSplitPersonaId}`;

      await executeMigrationFile("045_backfill_persona_split_configs.sql");

      const [contextRow] = await testSql<Array<{ context_note: string; context_note_depth: number }>>`
        SELECT context_note, context_note_depth
        FROM persona_context_note_configs
        WHERE persona_id = ${refs.personaId}
      `;
      expect(contextRow.context_note).toBe("_rt_045_mirror_note");
      expect(contextRow.context_note_depth).toBe(8);

      const [imageRow] = await testSql<Array<{ physical_appearance_tags: string[]; nai_char_ref_url: string }>>`
        SELECT physical_appearance_tags, nai_char_ref_url
        FROM persona_imagegen_configs
        WHERE persona_id = ${refs.personaId}
      `;
      expect(imageRow.physical_appearance_tags).toEqual(["_rt_045_mirror_tag"]);
      expect(imageRow.nai_char_ref_url).toBe("_rt_045_mirror_ref");

      const [voiceRow] = await testSql<Array<{ speech_voice_id: string; speech_voice_design_prompt: string }>>`
        SELECT speech_voice_id, speech_voice_design_prompt
        FROM persona_voice_configs
        WHERE persona_id = ${refs.personaId}
      `;
      expect(voiceRow.speech_voice_id).toBe("_rt_045_mirror_voice");
      expect(voiceRow.speech_voice_design_prompt).toBe("_rt_045_mirror_prompt");

      const [textRow] = await testSql<Array<{ nai_attg_author: string; nai_attg_stars: number }>>`
        SELECT nai_attg_author, nai_attg_stars
        FROM persona_textgen_configs
        WHERE persona_id = ${refs.personaId}
      `;
      expect(textRow.nai_attg_author).toBe("_rt_045_mirror_author");
      expect(textRow.nai_attg_stars).toBe(2);

      const [createdMissingRow] = await testSql<Array<{ context_note: string }>>`
        SELECT context_note
        FROM persona_context_note_configs
        WHERE persona_id = ${missingSplitPersonaId}
      `;
      expect(createdMissingRow.context_note).toBe("_rt_045_missing_note");
    } finally {
      if (missingSplitPersonaId !== null) {
        await testSql`DELETE FROM personas WHERE persona_id = ${missingSplitPersonaId}`;
      }
      await executeMigrationFile("046_drop_persona_mirror_columns.sql");
      await executeMigrationFile("125_rename_character_reference_columns.sql");
      await testSql`DELETE FROM persona_context_note_configs WHERE persona_id = ${refs.personaId}`;
      await testSql`DELETE FROM persona_voice_configs WHERE persona_id = ${refs.personaId}`;
      await testSql`DELETE FROM persona_imagegen_configs WHERE persona_id = ${refs.personaId}`;
      await testSql`DELETE FROM persona_textgen_configs WHERE persona_id = ${refs.personaId}`;
    }
  });

  it("migration 046 rollback restores mirror columns from split tables", async () => {
    try {
      await executeMigrationFile("046_drop_persona_mirror_columns.sql");
      await personaRepository.setContextNote(refs.personaId, "_rt_046_note", 7);
      await personaRepository.setVoiceConfig(refs.personaId, {
        speech_voice_sample_id: null,
        speech_voice_id: "_rt_046_voice",
        speech_voice_name: "_rt_046_voice_name",
        voice_source_priority: "design",
        speech_voice_design_prompt: "_rt_046_prompt",
      });
      await personaRepository.setPhysicalAppearanceTags(refs.personaId, ["_rt_046_tag"]);
      await personaRepository.setCharRef(refs.personaId, "_rt_046_ref");
      await personaRepository.setNaiAttg(refs.personaId, {
        nai_attg_author: "_rt_046_author",
        nai_attg_title: "_rt_046_title",
        nai_attg_tags: "_rt_046_tags",
        nai_attg_genre: "_rt_046_genre",
        nai_attg_stars: 5,
      });

      await executeMigrationFile("125_rename_character_reference_columns.down.sql");
      await executeMigrationFile("046_drop_persona_mirror_columns.down.sql");

      const [row] = await testSql<
        Array<{
          context_note: string;
          context_note_depth: number;
          speech_voice_id: string;
          speech_voice_design_prompt: string;
          physical_appearance_tags: string[];
          nai_char_ref_url: string;
          nai_attg_author: string;
          nai_attg_stars: number;
        }>
      >`
        SELECT
          context_note,
          context_note_depth,
          speech_voice_id,
          speech_voice_design_prompt,
          physical_appearance_tags,
          nai_char_ref_url,
          nai_attg_author,
          nai_attg_stars
        FROM personas
        WHERE persona_id = ${refs.personaId}
      `;

      expect(row.context_note).toBe("_rt_046_note");
      expect(row.context_note_depth).toBe(7);
      expect(row.speech_voice_id).toBe("_rt_046_voice");
      expect(row.speech_voice_design_prompt).toBe("_rt_046_prompt");
      expect(row.physical_appearance_tags).toEqual(["_rt_046_tag"]);
      expect(row.nai_char_ref_url).toBe("_rt_046_ref");
      expect(row.nai_attg_author).toBe("_rt_046_author");
      expect(row.nai_attg_stars).toBe(5);
    } finally {
      await executeMigrationFile("046_drop_persona_mirror_columns.sql");
      await executeMigrationFile("125_rename_character_reference_columns.sql");
      await testSql`DELETE FROM persona_context_note_configs WHERE persona_id = ${refs.personaId}`;
      await testSql`DELETE FROM persona_voice_configs WHERE persona_id = ${refs.personaId}`;
      await testSql`DELETE FROM persona_imagegen_configs WHERE persona_id = ${refs.personaId}`;
      await testSql`DELETE FROM persona_textgen_configs WHERE persona_id = ${refs.personaId}`;
    }
  });

  it("persona config export/import round-trips through split tables", async () => {
    try {
      await personaRepository.setContextNote(refs.personaId, "_rt_export_note", 3);
      await personaRepository.setVoiceConfig(refs.personaId, {
        speech_voice_sample_id: null,
        speech_voice_id: "_rt_export_voice",
        speech_voice_name: "_rt_export_voice_name",
        voice_source_priority: "design",
        speech_voice_design_prompt: "_rt_export_prompt",
      });
      await personaRepository.setPhysicalAppearanceTags(refs.personaId, ["_rt_export_tag"]);
      await personaRepository.setCharRef(refs.personaId, "_rt_export_ref");
      await personaRepository.setNaiAttg(refs.personaId, {
        nai_attg_author: "_rt_export_author",
        nai_attg_title: "_rt_export_title",
        nai_attg_tags: "_rt_export_tags",
        nai_attg_genre: "_rt_export_genre",
        nai_attg_stars: 4,
      });

      const exported = await personaRepository.toExportShape(FIXTURE_IDS.serverDiscId);
      expect(exported).not.toBeNull();
      if (!exported) {
        throw new Error("Expected persona export shape for fixture server.");
      }

      await testSql`
        UPDATE persona_context_note_configs
        SET context_note = '_rt_export_mutated', context_note_depth = 1
        WHERE persona_id = ${refs.personaId}
      `;
      await testSql`
        UPDATE persona_voice_configs
        SET speech_voice_id = '_rt_export_mutated_voice'
        WHERE persona_id = ${refs.personaId}
      `;
      await testSql`
        UPDATE persona_imagegen_configs
        SET physical_appearance_tags = ARRAY['_rt_export_mutated_tag']::TEXT[]
        WHERE persona_id = ${refs.personaId}
      `;
      await testSql`
        UPDATE persona_textgen_configs
        SET nai_attg_author = '_rt_export_mutated_author'
        WHERE persona_id = ${refs.personaId}
      `;

      expect(await personaRepository.fromExportShape(FIXTURE_IDS.serverDiscId, exported)).toBe(true);

      const state = await personaRepository.loadState(FIXTURE_IDS.serverDiscId);
      expect(state?.context_note).toBe("_rt_export_note");
      expect(state?.context_note_depth).toBe(3);
      expect(state?.speech_voice_id).toBe("_rt_export_voice");
      expect(state?.physical_appearance_tags).toEqual(["_rt_export_tag"]);
      expect(state?.nai_attg_author).toBe("_rt_export_author");
    } finally {
      await testSql`DELETE FROM persona_context_note_configs WHERE persona_id = ${refs.personaId}`;
      await testSql`DELETE FROM persona_voice_configs WHERE persona_id = ${refs.personaId}`;
      await testSql`DELETE FROM persona_imagegen_configs WHERE persona_id = ${refs.personaId}`;
      await testSql`DELETE FROM persona_textgen_configs WHERE persona_id = ${refs.personaId}`;
    }
  });

  it("loadAllPersonasForServer returns at least the main persona", async () => {
    const personas = await personaRepository.loadAllForServer(FIXTURE_IDS.serverDiscId);
    expect(personas.length).toBeGreaterThanOrEqual(1);
    const mainPersona = personas.find((p) => !p.is_alter);
    expect(mainPersona).not.toBeUndefined();
    expect(mainPersona?.persona_id).toBe(refs.personaId);
  });

  it("loadAllPersonasForServer returns empty array for unknown server", async () => {
    const personas = await personaRepository.loadAllForServer("_rt_unknown_server_9999");
    expect(personas).toHaveLength(0);
  });

  it("swapPersona promotes the alter row without mixing persona details", async () => {
    const alterName = `_rt_swap_alter_${Date.now()}`;
    const mainAttribute = "_rt_main_attr";
    const alterAttribute = "_rt_alter_attr";
    let alterPersonaId: number | null = null;

    await testSql`
      UPDATE personas
      SET
        attribute_list = ARRAY[${mainAttribute}]::TEXT[],
        sample_dialogues_in = ARRAY['_rt_main_in']::TEXT[],
        sample_dialogues_out = ARRAY['_rt_main_out']::TEXT[]
      WHERE persona_id = ${refs.personaId}
    `;

    const [alterRow] = await testSql<Array<{ persona_id: number }>>`
      INSERT INTO personas (
        server_id,
        persona_nickname,
        attribute_list,
        sample_dialogues_in,
        sample_dialogues_out,
        is_alter
      )
      VALUES (
        ${refs.serverId},
        ${alterName},
        ARRAY[${alterAttribute}]::TEXT[],
        ARRAY['_rt_alter_in']::TEXT[],
        ARRAY['_rt_alter_out']::TEXT[],
        true
      )
      RETURNING persona_id
    `;
    alterPersonaId = alterRow.persona_id;

    try {
      const swapped = await personaRepository.swapPersona(refs.personaId, alterPersonaId);
      expect(swapped).toBe("swapped");
      // Replaying the same swap is the double-click shape: expected, so it must not read as a failure.
      expect(await personaRepository.swapPersona(refs.personaId, alterPersonaId)).toBe("roles-changed");

      const personas = await personaRepository.loadAllForServer(FIXTURE_IDS.serverDiscId);
      const promotedAlter = personas.find((persona) => persona.persona_id === alterPersonaId);
      const formerMain = personas.find((persona) => persona.persona_id === refs.personaId);

      expect(promotedAlter?.is_alter).toBe(false);
      expect(promotedAlter?.persona_nickname).toBe(alterName);
      expect(promotedAlter?.attribute_list).toContain(alterAttribute);
      expect(promotedAlter?.sample_dialogues_in).toContain("_rt_alter_in");
      expect(promotedAlter?.sample_dialogues_out).toContain("_rt_alter_out");

      expect(formerMain?.is_alter).toBe(true);
      expect(formerMain?.persona_nickname).toBe("_rt_persona");
      expect(formerMain?.attribute_list).toContain(mainAttribute);
      expect(formerMain?.sample_dialogues_in).toContain("_rt_main_in");
      expect(formerMain?.sample_dialogues_out).toContain("_rt_main_out");
    } finally {
      if (alterPersonaId !== null) {
        await personaRepository.swapPersona(alterPersonaId, refs.personaId);
        await testSql`DELETE FROM personas WHERE persona_id = ${alterPersonaId}`;
      }

      await testSql`
        UPDATE personas
        SET
          attribute_list = ARRAY[]::TEXT[],
          sample_dialogues_in = ARRAY[]::TEXT[],
          sample_dialogues_out = ARRAY[]::TEXT[]
        WHERE persona_id = ${refs.personaId}
      `;
    }
  });

  it("addSampleDialoguePair appends TEXT[] dialogue arrays", async () => {
    await testSql`
      UPDATE personas
      SET
        sample_dialogues_in = ARRAY[]::TEXT[],
        sample_dialogues_out = ARRAY[]::TEXT[]
      WHERE persona_id = ${refs.personaId}
    `;

    const added = await personaRepository.addSampleDialoguePair(refs.personaId, ["_rt_added_in"], ["_rt_added_out"]);
    expect(added).toBe(true);

    const [row] = await testSql<Array<{ sample_dialogues_in: string[]; sample_dialogues_out: string[] }>>`
      SELECT sample_dialogues_in, sample_dialogues_out
      FROM personas
      WHERE persona_id = ${refs.personaId}
    `;

    expect(row.sample_dialogues_in).toEqual(["_rt_added_in"]);
    expect(row.sample_dialogues_out).toEqual(["_rt_added_out"]);
  });

  it("attribute helpers keep persona_attributes and attribute_list mirrored", async () => {
    try {
      expect(
        await personaRepository.replaceAttributes(refs.personaId, ["_rt_private", "_rt_public"], [false, true]),
      ).toBe(true);

      let personas = await personaRepository.loadAllForServer(FIXTURE_IDS.serverDiscId);
      let persona = personas.find((item) => item.persona_id === refs.personaId);
      expect(persona?.attribute_list).toEqual(["_rt_private", "_rt_public"]);
      expect(persona?.persona_attributes.map((attribute) => attribute.is_public)).toEqual([false, true]);

      expect(await personaRepository.addAttributes(refs.personaId, ["_rt_added_public"], true)).toBe(true);
      expect(await personaRepository.editAttributeAt(refs.personaId, 1, "_rt_private_edited", true)).toBe(true);
      expect(await personaRepository.removeAttributeAt(refs.personaId, 2)).toBe(true);

      personas = await personaRepository.loadAllForServer(FIXTURE_IDS.serverDiscId);
      persona = personas.find((item) => item.persona_id === refs.personaId);
      expect(persona?.attribute_list).toEqual(["_rt_private_edited", "_rt_added_public"]);
      expect(persona?.persona_attributes.map((attribute) => attribute.is_public)).toEqual([true, true]);

      const [mirrorRow] = await testSql<Array<{ attribute_list: string[] }>>`
        SELECT attribute_list
        FROM personas
        WHERE persona_id = ${refs.personaId}
      `;
      expect(mirrorRow.attribute_list).toEqual(["_rt_private_edited", "_rt_added_public"]);
    } finally {
      await personaRepository.replaceAttributes(refs.personaId, []);
    }
  });

  it("replaces a character in place, retires old voice bindings and keeps assignments and memories", async () => {
    const naming = { prefixes: { neutral: "Dear" }, suffixes: {}, addressTerms: {} };
    const [preset] = await testSql<TomoriPresetRow[]>`
      INSERT INTO persona_presets (persona_preset_name, persona_preset_desc, preset_lineage_id,
        preset_language, preset_trigger_words, preset_avatar_shared_url, preset_naming_config)
      VALUES ('_rt_linked', '_rt_live', 900110, 'ja', ARRAY['_rt_linked'], 'data/avatars/presets/900110/ja.png', ${naming}::jsonb)
      RETURNING *
    `;
    const source = await personaRepository.createAlterPersona({
      serverId: refs.serverId,
      nickname: "_rt_original",
      attributes: [],
      sampleDialoguesIn: [],
      sampleDialoguesOut: [],
    });
    if (!source?.persona_id) throw new Error("Missing replacement fixture");
    const personaId = source.persona_id;
    const lineage = Number(source.persona_lineage_id);
    const target = {
      personaId,
      serverId: refs.serverId,
      guildId: FIXTURE_IDS.serverDiscId,
      expectedLineageId: lineage,
      expectedIsAlter: true,
      expectedNickname: source.persona_nickname,
    };
    const key = await encryptApiKey("fixture-google");
    const [provider] = await testSql`INSERT INTO saved_provider_configs (server_id,provider,api_key,key_version)
      VALUES (${refs.serverId},'google',${key.encrypted},${key.version}) RETURNING saved_config_id,credential_revision`;
    try {
      await testSql`INSERT INTO speech_voice_bindings
        (persona_id,saved_config_id,credential_revision,transport,prompt_hash,voice_id)
        VALUES (${personaId},${provider.saved_config_id},${provider.credential_revision},'google','_rt_voice','_rt_voice')`;
      await personaRepository.setVoiceConfig(personaId, {
        speech_voice_sample_id: null,
        speech_voice_id: "_rt_old",
        speech_voice_name: "Old",
        speech_voice_design_prompt: "Old",
        voice_source_priority: "design",
        gemini_live_voice_name: "Kore",
        inherited_voice_design_prompt: "Old",
        keep_preset_voice_reference: true,
      });
      await personaRepository.setContextNote(personaId, "_rt_context", 3);
      await personaRepository.updateNamingConfig(personaId, { ...naming, prefixes: { neutral: "Old" } });
      await testSql`INSERT INTO channel_persona_whitelist (server_id,channel_disc_id,persona_id)
        VALUES (${refs.serverId},'_rt_selected',${personaId})`;
      await testSql`INSERT INTO server_memories (server_id,persona_id,persona_lineage_id,user_id,content)
        VALUES (${refs.serverId},${personaId},${lineage},${refs.userId},'_rt_bound')`;
      await testSql`INSERT INTO personal_memories (user_id,persona_lineage_id,content)
        VALUES (${refs.userId},${lineage},'_rt_bound')`;
      await getCachedAllPersonas(FIXTURE_IDS.serverDiscId);

      expect(await personaRepository.replaceCharacter({ ...target, expectedIsAlter: false, preset })).toBeNull();
      expect(
        await personaRepository.replaceCharacter({ ...target, expectedLineageId: lineage + 1, preset }),
      ).toBeNull();
      expect(await personaRepository.replaceCharacter({ ...target, guildId: "_rt_other", preset })).toBeNull();
      expect(await personaRepository.replaceCharacter({ ...target, preset })).not.toBeNull();
      const linked = (await getCachedAllPersonas(FIXTURE_IDS.serverDiscId)).find((p) => p.persona_id === personaId);
      expect(linked?.is_pointer).toBe(true);
      expect(linked?.persona_nickname).toBe(preset.persona_preset_name);
      expect(linked?.naming_config).toEqual(naming);
      const [storedNaming] = await testSql`SELECT prefixes FROM persona_naming_configs WHERE persona_id=${personaId}`;
      expect(storedNaming.prefixes).toEqual(naming.prefixes);
      const [voice] = await testSql`SELECT v.*, b.pending_delete FROM persona_voice_configs v
        JOIN speech_voice_bindings b USING(persona_id) WHERE persona_id=${personaId}`;
      expect(voice).toMatchObject({
        pending_delete: true,
        speech_voice_id: null,
        gemini_live_voice_name: null,
        inherited_voice_design_prompt: null,
        keep_preset_voice_reference: false,
        speech_voice_design_prompt: null,
      });

      expect(await personaRepository.addTrigger(personaId, ["_rt_local"])).toBe(true);
      const linkedTarget = { ...target, expectedNickname: preset.persona_preset_name };
      expect(await personaRepository.replaceCharacter({ ...linkedTarget, preset })).not.toBeNull();
      await testSql`UPDATE persona_presets SET preset_trigger_words = ARRAY['_rt_updated']
        WHERE persona_preset_id = ${preset.persona_preset_id}`;
      const refreshed = (await personaRepository.loadAllForServer(FIXTURE_IDS.serverDiscId)).find(
        (p) => p.persona_id === personaId,
      );
      expect(refreshed?.trigger_words).toEqual(["_rt_updated"]);

      const card = {
        tomori_nickname: "_rt_new",
        attribute_list: ["_rt_private", "_rt_public"],
        attribute_public_flags: [false, true],
        sample_dialogues_in: ["Hello"],
        sample_dialogues_out: ["Hi"],
        trigger_words: ["_rt_trigger", "_rt_unique"],
        persona_prompt: "_rt_new_prompt",
        speech_voice_design_prompt: "Bright",
        voice_source_priority: "design" as const,
        natural_nudge_interests: [{ label: "Stars", description: "The night sky." }],
        natural_nudge_talkativeness: 3,
        persona_lineage_id: 12345,
      };
      const replaced = await personaRepository.replaceCharacter({ ...linkedTarget, card });
      expect(replaced?.skippedTriggers).toEqual(["_rt_trigger"]);
      const resolved = (await getCachedAllPersonas(FIXTURE_IDS.serverDiscId)).find((p) => p.persona_id === personaId);
      expect(resolved).toMatchObject({
        is_pointer: false,
        is_alter: true,
        persona_nickname: card.tomori_nickname,
        trigger_words: ["_rt_unique"],
        context_note: "_rt_context",
        webhook_avatar_url: preset.preset_avatar_shared_url,
        speech_voice_design_prompt: "Bright",
        voice_source_priority: "design",
      });
      expect(Number(resolved?.persona_lineage_id)).toBe(lineage);
      expect(resolved?.persona_attributes?.map((row) => row.is_public)).toEqual([false, true]);
      const [linkedRows] = await testSql`SELECT count(*)::int AS n FROM channel_persona_whitelist w
        JOIN server_memories m USING(persona_id) JOIN personal_memories u USING(persona_lineage_id)
        WHERE w.persona_id=${personaId} AND w.channel_disc_id='_rt_selected'
        AND m.content='_rt_bound' AND u.content='_rt_bound' AND m.persona_lineage_id=${lineage}`;
      expect(linkedRows.n).toBe(1);
    } finally {
      await testSql`DELETE FROM saved_provider_configs WHERE saved_config_id=${provider.saved_config_id}`;
      await testSql`DELETE FROM server_memories WHERE persona_lineage_id=${lineage}`;
      await testSql`DELETE FROM personal_memories WHERE persona_lineage_id=${lineage}`;
      await testSql`DELETE FROM personas WHERE persona_id=${personaId}`;
      await testSql`DELETE FROM persona_presets WHERE persona_preset_id=${preset.persona_preset_id}`;
      invalidateTomoriStateCache(FIXTURE_IDS.serverDiscId);
    }
  });

  it("preset pointers resolve live preset content and fork on first content edit", async () => {
    const presetLineageId = 900_001;
    const presetName = "_rt_pointer_preset";

    try {
      const [preset] = await testSql`
        INSERT INTO persona_presets (
          persona_preset_name,
          persona_preset_desc,
          preset_lineage_id,
          preset_attribute_list,
          preset_attribute_public_flags,
          preset_sample_dialogues_in,
          preset_sample_dialogues_out,
          preset_language,
          preset_trigger_words,
          preset_avatar_path
        )
        VALUES (
          ${presetName},
          '_rt_pointer_prompt_v1',
          ${presetLineageId},
          ARRAY['_rt_pointer_attr_v1']::TEXT[],
          ARRAY[true]::BOOLEAN[],
          ARRAY['_rt_pointer_in_v1']::TEXT[],
          ARRAY['_rt_pointer_out_v1']::TEXT[],
          'en-US',
          ARRAY['_rt_pointer_trigger_v1']::TEXT[],
          NULL
        )
        ON CONFLICT (persona_preset_name) DO UPDATE SET
          persona_preset_desc = EXCLUDED.persona_preset_desc,
          preset_lineage_id = EXCLUDED.preset_lineage_id,
          preset_attribute_list = EXCLUDED.preset_attribute_list,
          preset_attribute_public_flags = EXCLUDED.preset_attribute_public_flags,
          preset_sample_dialogues_in = EXCLUDED.preset_sample_dialogues_in,
          preset_sample_dialogues_out = EXCLUDED.preset_sample_dialogues_out,
          preset_language = EXCLUDED.preset_language,
          preset_trigger_words = EXCLUDED.preset_trigger_words
        RETURNING *
      `;

      const applied = await personaRepository.applyPresetPointerToPersona({
        personaId: refs.personaId,
        nickname: "_rt_pointer_persona",
        preset,
        personaLineageId: presetLineageId,
      });
      expect(applied?.is_pointer).toBe(true);

      await testSql`
        UPDATE persona_presets
        SET
          persona_preset_desc = '_rt_pointer_prompt_v2',
          preset_attribute_list = ARRAY['_rt_pointer_attr_v2']::TEXT[],
          preset_attribute_public_flags = ARRAY[false]::BOOLEAN[],
          preset_sample_dialogues_in = ARRAY['_rt_pointer_in_v2']::TEXT[],
          preset_sample_dialogues_out = ARRAY['_rt_pointer_out_v2']::TEXT[],
          preset_trigger_words = ARRAY['_rt_pointer_trigger_v2']::TEXT[]
        WHERE persona_preset_name = ${presetName}
      `;

      let personas = await personaRepository.loadAllForServer(FIXTURE_IDS.serverDiscId);
      let persona = personas.find((item) => item.persona_id === refs.personaId);
      expect(persona?.is_pointer).toBe(true);
      expect(persona?.attribute_list).toEqual(["_rt_pointer_attr_v2"]);
      expect(persona?.persona_attributes.map((attribute) => attribute.is_public)).toEqual([false]);
      expect(persona?.sample_dialogues_in).toEqual(["_rt_pointer_in_v2"]);
      expect(persona?.trigger_words).toEqual(["_rt_pointer_trigger_v2"]);
      expect(persona?.persona_prompt).toBe("_rt_pointer_prompt_v2");

      const triggerWords = ["_rt_pointer_trigger_v2", "_rt_local_alias"];
      expect(await personaRepository.addTrigger(refs.personaId, ["_rt_local_alias"])).toBe(true);
      const naming = { prefixes: { neutral: "Dear" }, suffixes: {}, addressTerms: {} };
      await testSql`
        UPDATE persona_presets
        SET persona_preset_desc = '_rt_live_update',
            preset_trigger_words = ARRAY['_rt_changed_alias'],
            preset_naming_config = ${naming}::jsonb
        WHERE persona_preset_name = ${presetName}
      `;

      const expected = {
        is_pointer: true,
        trigger_words: triggerWords,
        naming_config: naming,
        persona_prompt: "_rt_live_update",
      };
      expect(await personaRepository.loadState(FIXTURE_IDS.serverDiscId)).toMatchObject(expected);
      expect(
        (await personaRepository.loadAllForServer(FIXTURE_IDS.serverDiscId)).find(
          (p) => p.persona_id === refs.personaId,
        ),
      ).toMatchObject(expected);
      const exported = await presetRepository.exportPresetData(FIXTURE_IDS.serverDiscId, refs.personaId);
      expect(exported.success).toBe(true);
      if (exported.success) {
        expect(exported.data.data.trigger_words).toEqual(triggerWords);
        expect(exported.data.data.naming_config).toEqual(naming);
      }

      expect(await personaRepository.addAttributes(refs.personaId, ["_rt_after_fork"], false)).toBe(true);

      const [forkedRow] = await testSql<Array<{ is_pointer: boolean; persona_lineage_id: number | string | bigint }>>`
        SELECT is_pointer, persona_lineage_id
        FROM personas
        WHERE persona_id = ${refs.personaId}
      `;
      expect(forkedRow.is_pointer).toBe(false);
      expect(Number(forkedRow.persona_lineage_id)).toBe(presetLineageId);

      await testSql`
        UPDATE persona_presets
        SET preset_attribute_list = ARRAY['_rt_pointer_attr_v3']::TEXT[]
        WHERE persona_preset_name = ${presetName}
      `;

      personas = await personaRepository.loadAllForServer(FIXTURE_IDS.serverDiscId);
      persona = personas.find((item) => item.persona_id === refs.personaId);
      expect(persona?.attribute_list).toEqual(["_rt_pointer_attr_v2", "_rt_after_fork"]);
      expect(persona?.trigger_words).toEqual(triggerWords);
      expect(persona?.naming_config).toEqual(naming);
    } finally {
      await testSql`
        UPDATE personas
        SET
          persona_nickname = '_rt_persona',
          attribute_list = ARRAY[]::TEXT[],
          sample_dialogues_in = ARRAY[]::TEXT[],
          sample_dialogues_out = ARRAY[]::TEXT[],
          is_pointer = false,
          preset_lineage_id = NULL,
          preset_language = NULL
        WHERE persona_id = ${refs.personaId}
      `;
      await testSql`DELETE FROM persona_attributes WHERE persona_id = ${refs.personaId}`;
      await testSql`
        INSERT INTO persona_configs (persona_id, trigger_words, persona_prompt)
        VALUES (${refs.personaId}, ARRAY['_rt_trigger']::TEXT[], NULL)
        ON CONFLICT (persona_id) DO UPDATE SET
          trigger_words = EXCLUDED.trigger_words,
          persona_prompt = EXCLUDED.persona_prompt
      `;
      await testSql`DELETE FROM persona_presets WHERE persona_preset_name = ${presetName}`;
    }
  });

  it("/server avatar materializes a pointer persona before avatar customization", async () => {
    const presetLineageId = 900_002;
    const personaLineageId = 900_102;
    const presetName = "_rt_avatar_pointer_preset";
    const alterName = `_rt_avatar_pointer_alter_${Date.now()}`;
    let alterPersonaId: number | null = null;

    try {
      const [preset] = await testSql`
        INSERT INTO persona_presets (
          persona_preset_name,
          persona_preset_desc,
          preset_lineage_id,
          preset_attribute_list,
          preset_attribute_public_flags,
          preset_sample_dialogues_in,
          preset_sample_dialogues_out,
          preset_language,
          preset_trigger_words,
          preset_avatar_path
        )
        VALUES (
          ${presetName},
          '_rt_avatar_pointer_prompt',
          ${presetLineageId},
          ARRAY['_rt_avatar_pointer_attr']::TEXT[],
          ARRAY[true]::BOOLEAN[],
          ARRAY['_rt_avatar_pointer_in']::TEXT[],
          ARRAY['_rt_avatar_pointer_out']::TEXT[],
          'en-US',
          ARRAY['_rt_avatar_pointer_trigger']::TEXT[],
          NULL
        )
        ON CONFLICT (persona_preset_name) DO UPDATE SET
          persona_preset_desc = EXCLUDED.persona_preset_desc,
          preset_lineage_id = EXCLUDED.preset_lineage_id,
          preset_attribute_list = EXCLUDED.preset_attribute_list,
          preset_attribute_public_flags = EXCLUDED.preset_attribute_public_flags,
          preset_sample_dialogues_in = EXCLUDED.preset_sample_dialogues_in,
          preset_sample_dialogues_out = EXCLUDED.preset_sample_dialogues_out,
          preset_language = EXCLUDED.preset_language,
          preset_trigger_words = EXCLUDED.preset_trigger_words
        RETURNING *
      `;

      const alter = await personaRepository.createPresetPointerAlterPersona({
        serverId: refs.serverId,
        nickname: alterName,
        preset,
        personaLineageId,
      });
      alterPersonaId = alter?.persona_id ?? null;
      expect(alterPersonaId).not.toBeNull();
      expect(alter?.is_pointer).toBe(true);

      const personas = await personaRepository.loadAllForServer(FIXTURE_IDS.serverDiscId);
      const selectedPersona = personas.find((item) => item.persona_id === alterPersonaId);
      expect(selectedPersona?.is_pointer).toBe(true);
      if (!selectedPersona || alterPersonaId === null) {
        throw new Error("Expected pointer alter persona to exist before avatar update.");
      }

      expect(await forkPointerForAvatarChange(selectedPersona)).toBe(true);
      expect(await personaRepository.setAvatar(alterPersonaId, "_rt_avatar_pointer_url")).toBe(true);

      const [forkedRow] = await testSql<
        Array<{ is_pointer: boolean; persona_lineage_id: number | string | bigint; webhook_avatar_url: string | null }>
      >`
        SELECT is_pointer, persona_lineage_id, webhook_avatar_url
        FROM personas
        WHERE persona_id = ${alterPersonaId}
      `;

      expect(forkedRow.is_pointer).toBe(false);
      expect(Number(forkedRow.persona_lineage_id)).toBe(personaLineageId);
      expect(forkedRow.webhook_avatar_url).toBe("_rt_avatar_pointer_url");
    } finally {
      if (alterPersonaId !== null) {
        await testSql`DELETE FROM personas WHERE persona_id = ${alterPersonaId}`;
      } else {
        await testSql`DELETE FROM personas WHERE server_id = ${refs.serverId} AND persona_nickname = ${alterName}`;
      }
      await testSql`DELETE FROM persona_presets WHERE persona_preset_name = ${presetName}`;
    }
  });

  it("a pointer alter created with its own triggers keeps them and the preset's naming on load", async () => {
    const presetName = "_rt_custom_trigger_pointer_preset";
    const naming = { prefixes: { neutral: "Dear" }, suffixes: {}, addressTerms: {} };
    let alterPersonaId: number | null = null;
    try {
      const [preset] = await testSql`
        INSERT INTO persona_presets (
          persona_preset_name, persona_preset_desc, preset_lineage_id, preset_attribute_list,
          preset_attribute_public_flags, preset_language, preset_trigger_words, preset_naming_config
        )
        VALUES (
          ${presetName}, '_rt_custom_trigger_prompt', 900_003, ARRAY['_rt_custom_trigger_attr']::TEXT[],
          ARRAY[true]::BOOLEAN[], 'en-US', ARRAY['_rt_trigger']::TEXT[], ${naming}::jsonb
        )
        RETURNING *
      `;
      const alter = await personaRepository.createPresetPointerAlterPersona({
        serverId: refs.serverId,
        nickname: "Juno",
        preset,
        triggerWords: ["juno"],
        preservedNamingConfig: naming,
      });
      alterPersonaId = alter?.persona_id ?? null;

      const loaded = (await personaRepository.loadAllForServer(FIXTURE_IDS.serverDiscId)).find(
        (persona) => persona.persona_id === alterPersonaId,
      );
      expect(loaded).toMatchObject({
        is_pointer: true,
        trigger_words: ["juno"],
        naming_config: naming,
        attribute_list: ["_rt_custom_trigger_attr"],
        voice_source_priority: "clone",
      });
    } finally {
      if (alterPersonaId !== null) await testSql`DELETE FROM personas WHERE persona_id = ${alterPersonaId}`;
      await testSql`DELETE FROM persona_presets WHERE persona_preset_name = ${presetName}`;
    }
  });

  it("preset character references resolve live, freeze on fork, and clear on avatar change or re-point", async () => {
    const presetLineageId = 900_003;
    const presetName = "_rt_char_ref_pointer_preset";
    const alterName = `_rt_char_ref_pointer_alter_${Date.now()}`;
    const presetRef = (version: string) => `data/avatars/presets/${presetLineageId}/character-reference-${version}.png`;
    let alterPersonaId: number | null = null;

    const loadCharRef = async () => {
      const personas = await personaRepository.loadAllForServer(FIXTURE_IDS.serverDiscId);
      return personas.find((item) => item.persona_id === alterPersonaId)?.char_ref_url ?? null;
    };
    const setPresetRef = (version: string) => testSql`
      UPDATE persona_presets SET preset_char_ref_shared_url = ${presetRef(version)}
      WHERE persona_preset_name = ${presetName}
    `;

    try {
      const [preset] = await testSql<TomoriPresetRow[]>`
        INSERT INTO persona_presets (
          persona_preset_name, persona_preset_desc, preset_lineage_id, preset_language, preset_char_ref_shared_url
        )
        VALUES (${presetName}, '_rt_char_ref_prompt', ${presetLineageId}, 'en-US', ${presetRef("v1")})
        ON CONFLICT (persona_preset_name) DO UPDATE SET
          preset_lineage_id = EXCLUDED.preset_lineage_id,
          preset_char_ref_shared_url = EXCLUDED.preset_char_ref_shared_url
        RETURNING *
      `;
      const alter = await personaRepository.createPresetPointerAlterPersona({
        serverId: refs.serverId,
        nickname: alterName,
        preset,
        personaLineageId: presetLineageId,
      });
      alterPersonaId = alter?.persona_id ?? null;
      if (alterPersonaId === null) throw new Error("Expected pointer alter persona to exist.");
      expect(await loadCharRef()).toBe(presetRef("v1"));

      await setPresetRef("v2");
      expect(await loadCharRef()).toBe(presetRef("v2"));

      expect(await personaRepository.materializeIfPointer(alterPersonaId)).toBe(true);
      await setPresetRef("v3");
      expect(await loadCharRef()).toBe(presetRef("v2"));

      expect(await personaRepository.clearPresetCharRef(alterPersonaId)).toBe(true);
      expect(await loadCharRef()).toBeNull();

      const ownRef = `data/charreferences/personas/${alterPersonaId}/own.png`;
      expect(await personaRepository.setCharRef(alterPersonaId, ownRef)).toBe(true);
      expect(await personaRepository.clearPresetCharRef(alterPersonaId)).toBe(false);
      expect(await loadCharRef()).toBe(ownRef);

      const [currentPreset] = await testSql<TomoriPresetRow[]>`
        SELECT * FROM persona_presets WHERE persona_preset_name = ${presetName}
      `;
      await personaRepository.applyPresetPointerToPersona({
        personaId: alterPersonaId,
        nickname: alterName,
        preset: currentPreset,
      });
      expect(await loadCharRef()).toBe(presetRef("v3"));
    } finally {
      if (alterPersonaId !== null) {
        await testSql`DELETE FROM personas WHERE persona_id = ${alterPersonaId}`;
      } else {
        await testSql`DELETE FROM personas WHERE server_id = ${refs.serverId} AND persona_nickname = ${alterName}`;
      }
      await testSql`DELETE FROM persona_presets WHERE persona_preset_name = ${presetName}`;
    }
  });

  it("seeds Live voices by persona and language and leaves unassigned voices null", async () => {
    const voices = await testSql<{ preset: string; voice: string | null }[]>`
      SELECT preset_lineage_id || ':' || preset_language AS preset, preset_gemini_live_voice_name AS voice
      FROM persona_presets WHERE preset_lineage_id IS NOT NULL`;
    expect(Object.fromEntries(voices.map(({ preset, voice }) => [preset, voice]))).toMatchObject({
      "4:en-US": "zephyr",
      "716:en-US": "leda",
      "1770:en-US": "aoede",
      "3585:en-US": "achernar",
      "3585:ja": "ja-jp-commercial-3",
      "50:en-US": "sulafat",
      "666:en-US": "fr-fr-assistant-12",
      "256:ja": null,
    });
  });

  it("pointer personas resolve preset_gemini_live_voice_name live, freeze on materialize, and restore on resync", async () => {
    const presetLineageId = 909_004;
    const presetName = "_rt_live_voice_pointer_preset";
    const alterName = `_rt_live_voice_pointer_alter_${Date.now()}`;
    let alterPersonaId: number | null = null;

    const loadLiveVoice = async () => {
      const personas = await personaRepository.loadAllForServer(FIXTURE_IDS.serverDiscId);
      return personas.find((item) => item.persona_id === alterPersonaId)?.gemini_live_voice_name ?? null;
    };
    const setPresetVoice = (voice: string | null) => testSql`
      UPDATE persona_presets SET preset_gemini_live_voice_name = ${voice}
      WHERE persona_preset_name = ${presetName}
    `;

    try {
      const [preset] = await testSql<TomoriPresetRow[]>`
        INSERT INTO persona_presets (
          persona_preset_name, persona_preset_desc, preset_lineage_id, preset_language, preset_gemini_live_voice_name
        )
        VALUES (${presetName}, '_rt_live_voice_prompt', ${presetLineageId}, 'en-US', 'ja-jp-commercial-3')
        ON CONFLICT (persona_preset_name) DO UPDATE SET
          preset_lineage_id = EXCLUDED.preset_lineage_id,
          preset_gemini_live_voice_name = EXCLUDED.preset_gemini_live_voice_name
        RETURNING *
      `;
      const alter = await personaRepository.createPresetPointerAlterPersona({
        serverId: refs.serverId,
        nickname: alterName,
        preset,
        personaLineageId: presetLineageId,
      });
      alterPersonaId = alter?.persona_id ?? null;
      if (alterPersonaId === null) throw new Error("Expected pointer alter persona to exist.");
      expect(await loadLiveVoice()).toBe("ja-jp-commercial-3");

      await setPresetVoice("ko-kr-commercial-9");
      expect(await loadLiveVoice()).toBe("ko-kr-commercial-9");

      expect(await personaRepository.materializeIfPointer(alterPersonaId)).toBe(true);
      await setPresetVoice("fr-fr-assistant-12");
      expect(await loadLiveVoice()).toBe("ko-kr-commercial-9");

      expect(await personaRepository.setLiveVoiceName(alterPersonaId, null)).toBe(true);
      expect(await loadLiveVoice()).toBeNull();

      expect(await personaRepository.setLiveVoiceName(alterPersonaId, "kore")).toBe(true);
      expect(await loadLiveVoice()).toBe("kore");

      const [currentPreset] = await testSql<TomoriPresetRow[]>`
        SELECT * FROM persona_presets WHERE persona_preset_name = ${presetName}
      `;
      await personaRepository.applyPresetPointerToPersona({
        personaId: alterPersonaId,
        nickname: alterName,
        preset: currentPreset,
      });
      expect(await loadLiveVoice()).toBe("fr-fr-assistant-12");
    } finally {
      if (alterPersonaId !== null) {
        await testSql`DELETE FROM personas WHERE persona_id = ${alterPersonaId}`;
      } else {
        await testSql`DELETE FROM personas WHERE server_id = ${refs.serverId} AND persona_nickname = ${alterName}`;
      }
      await testSql`DELETE FROM persona_presets WHERE persona_preset_name = ${presetName}`;
    }
  });

  it("shares preset voices for the main persona and keeps the reference through custom designs and resync", async () => {
    const presets = await testSql<TomoriPresetRow[]>`
      SELECT * FROM persona_presets WHERE preset_lineage_id = 3585 AND preset_language IN ('ja', 'en-US')
    `;
    const japanese = presets.find((preset) => preset.preset_language === "ja");
    const english = presets.find((preset) => preset.preset_language === "en-US");
    const japaneseVoice = resolvePresetTtsVoice(3585, "ja");
    const englishVoice = resolvePresetTtsVoice(3585, "en-US");
    if (!japanese || !english || !japaneseVoice || !englishVoice) throw new Error("Missing Lilya presets");
    const originalSamples = await loadVoiceSamples(refs.serverId);
    const pointTo = (preset: TomoriPresetRow) =>
      personaRepository.applyPresetPointerToPersona({
        personaId: refs.personaId,
        nickname: preset.persona_preset_name,
        preset,
        personaLineageId: refs.personaLineageId,
      });
    const loadMain = () => personaRepository.loadState(FIXTURE_IDS.serverDiscId);
    try {
      expect(await pointTo(japanese)).not.toBeNull();
      expect(await loadMain()).toMatchObject({
        is_pointer: true,
        speech_voice_sample_id: null,
        speech_voice_design_prompt: japaneseVoice.designPrompt,
        speech_voice_preset_reference: japaneseVoice.reference,
      });

      const custom = {
        speech_voice_sample_id: null,
        speech_voice_id: null,
        speech_voice_name: null,
        speech_voice_design_prompt: "Measured, warm and clear",
        voice_source_priority: "design" as const,
      };
      expect(await personaRepository.setVoiceConfig(refs.personaId, custom)).toBe(true);
      expect(await loadMain()).toMatchObject({
        is_pointer: false,
        speech_voice_design_prompt: custom.speech_voice_design_prompt,
        speech_voice_preset_reference: japaneseVoice.reference,
      });
      expect(
        await personaRepository.setVoiceConfig(refs.personaId, { ...custom, speech_voice_design_prompt: null }),
      ).toBe(true);
      expect((await loadMain())?.speech_voice_design_prompt).toBe(japaneseVoice.designPrompt);

      expect(await pointTo(english)).not.toBeNull();
      expect(await loadMain()).toMatchObject({
        is_pointer: true,
        speech_voice_design_prompt: englishVoice.designPrompt,
        speech_voice_preset_reference: englishVoice.reference,
      });
      expect(await loadVoiceSamples(refs.serverId)).toEqual(originalSamples);
    } finally {
      await testSql`DELETE FROM persona_sprites WHERE persona_id = ${refs.personaId}`;
      await insertFixtures(testSql);
    }
  });

  it("loadPersonaConfigRow returns the fixture persona_config row", async () => {
    const config = await personaRepository.loadPersonaConfig(refs.personaId);
    expect(config).not.toBeNull();
    expect(config?.persona_id).toBe(refs.personaId);
    expect(config?.trigger_words).toContain("_rt_trigger");
  });

  it("loadPersonaConfigRow returns null for unknown persona", async () => {
    const config = await personaRepository.loadPersonaConfig(999_999_999);
    expect(config).toBeNull();
  });

  it("trigger config writes strip surrounding quote characters", async () => {
    try {
      const added = await personaRepository.addTrigger(refs.personaId, [
        '"_rt_quoted_trigger"',
        "`_rt_quoted_trigger`",
        "'_rt_second_quoted_trigger'",
      ]);
      expect(added).toBe(true);

      const config = await personaRepository.loadPersonaConfig(refs.personaId);
      expect(config?.trigger_words).toContain("_rt_quoted_trigger");
      expect(config?.trigger_words).toContain("_rt_second_quoted_trigger");
      expect(config?.trigger_words).not.toContain('"_rt_quoted_trigger"');
      expect(config?.trigger_words).not.toContain("`_rt_quoted_trigger`");
    } finally {
      await personaRepository.removeTrigger(refs.personaId, ["_rt_quoted_trigger", "_rt_second_quoted_trigger"]);
    }
  });

  it("validates live preset ownership without forking rejected edits and frees explicitly removed aliases", async () => {
    const [main] = await testSql`SELECT persona_nickname FROM personas WHERE persona_id = ${refs.personaId}`;
    const [preset] = await testSql<TomoriPresetRow[]>`
      INSERT INTO persona_presets (persona_preset_name, persona_preset_desc, preset_lineage_id, preset_language, preset_trigger_words)
      VALUES ('_rt_trigger_pointer', '_rt_live_prompt', 900109, 'en-US', ARRAY['_rt_trigger', '_rt_live_alias'])
      RETURNING *
    `;
    let pointerId: number | undefined;
    try {
      const pointer = await personaRepository.createPresetPointerAlterPersona({
        serverId: refs.serverId,
        nickname: "_rt_linked_alter",
        preset,
      });
      if (!pointer?.persona_id) throw new Error("Missing pointer fixture");
      pointerId = pointer.persona_id;
      const before = await personaRepository.loadPersonaConfig(pointerId);
      await expect(personaRepository.addTrigger(pointerId, ["_rt_new", '"_RT_TRIGGER"'])).rejects.toMatchObject({
        word: "_RT_TRIGGER",
        owner: main.persona_nickname,
      });
      expect(await personaRepository.loadPersonaConfig(pointerId)).toEqual(before);
      const [stored] = await testSql`SELECT is_pointer FROM personas WHERE persona_id = ${pointerId}`;
      expect(stored.is_pointer).toBe(true);

      const serverDiscId = FIXTURE_IDS.serverDiscId;
      const loadPointer = async () => {
        const persona = (await personaRepository.loadAllForServer(serverDiscId)).find(
          (p) => p.persona_id === pointerId,
        );
        if (!persona) throw new Error("Missing trigger pointer");
        return persona;
      };
      expect(await personaRepository.addTrigger(pointerId, ["_rt_live_alias"])).toBe(true);
      await testSql`UPDATE persona_presets SET preset_trigger_words = ARRAY['_rt_fresh_alias'] WHERE persona_preset_id = ${preset.persona_preset_id}`;
      await expect(personaRepository.addTrigger(refs.personaId, ["_RT_FRESH_ALIAS"])).rejects.toMatchObject({
        word: "_RT_FRESH_ALIAS",
        owner: pointer.persona_nickname,
      });
      const removed = await configPersonaOperations.removeTriggers({
        persona: await loadPointer(),
        serverDiscId,
        removedIndices: [0],
      });
      expect(removed.status).toBe("success");
      await testSql`UPDATE persona_presets SET preset_trigger_words = ARRAY['_rt_updated_alias'] WHERE persona_preset_id = ${preset.persona_preset_id}`;
      const empty = await loadPointer();
      expect(empty).toMatchObject({ is_pointer: true, trigger_words: [] });
      expect(await personaRepository.addTrigger(refs.personaId, ["_rt_fresh_alias"])).toBe(true);
      const added = await configPersonaOperations.addTriggers({ persona: empty, serverDiscId, rawInput: "_rt_new" });
      expect(added.status).toBe("success");
      expect(await loadPointer()).toMatchObject({ is_pointer: true, trigger_words: ["_rt_new"] });
      await expect(personaRepository.addTrigger(refs.personaId, ["_rt_new"])).rejects.toMatchObject({
        owner: pointer.persona_nickname,
      });
    } finally {
      if (pointerId) await testSql`DELETE FROM personas WHERE persona_id = ${pointerId}`;
      await testSql`DELETE FROM persona_presets WHERE persona_preset_id = ${preset.persona_preset_id}`;
      await personaRepository.removeTrigger(refs.personaId, ["_rt_fresh_alias"]);
    }
  });

  it("accepts only one competing claim for a word on the same server", async () => {
    const alter = await personaRepository.createAlterPersona({
      serverId: refs.serverId,
      nickname: "_rt_competing_alter",
      attributes: [],
      sampleDialoguesIn: [],
      sampleDialoguesOut: [],
    });
    if (!alter?.persona_id) throw new Error("Missing competing alter fixture");
    try {
      const results = await Promise.allSettled([
        personaRepository.addTrigger(refs.personaId, ["_rt_shared_claim"]),
        personaRepository.addTrigger(alter.persona_id, ["_RT_SHARED_CLAIM"]),
      ]);
      expect(results.filter((result) => result.status === "fulfilled" && result.value)).toHaveLength(1);
      const rejection = results.find((result) => result.status === "rejected");
      expect(rejection?.reason).toBeInstanceOf(PersonaTriggerConflictError);
      const winners = await testSql<Array<{ persona_nickname: string }>>`
        SELECT persona_nickname FROM personas JOIN persona_configs USING (persona_id)
        WHERE server_id = ${refs.serverId} AND EXISTS (
          SELECT FROM unnest(trigger_words) AS word WHERE lower(word) = '_rt_shared_claim'
        )
      `;
      expect(winners.map((row) => row.persona_nickname)).toEqual([rejection?.reason.owner]);
    } finally {
      await testSql`DELETE FROM personas WHERE persona_id = ${alter.persona_id}`;
      await personaRepository.removeTrigger(refs.personaId, ["_rt_shared_claim"]);
    }
  });

  it("updateTomori mutates the nickname and returns the updated row", async () => {
    const updated = await personaRepository.update(refs.personaId, { persona_nickname: "_rt_persona_renamed" });
    expect(updated).not.toBeNull();
    expect(updated?.persona_nickname).toBe("_rt_persona_renamed");
  });

  it("loadAllPersonasForServer reflects the nickname change", async () => {
    const personas = await personaRepository.loadAllForServer(FIXTURE_IDS.serverDiscId);
    const main = personas.find((p) => p.persona_id === refs.personaId);
    expect(main?.persona_nickname).toBe("_rt_persona_renamed");
  });
  it("resyncs main and alter presets without moving lineage, memories, or identity settings", async () => {
    const presetLineageId = 900_105;
    const [preset] = await testSql<TomoriPresetRow[]>`
      INSERT INTO persona_presets (
        persona_preset_name, persona_preset_desc, preset_lineage_id, preset_attribute_list,
        preset_attribute_public_flags, preset_sample_dialogues_in, preset_sample_dialogues_out,
        preset_language, preset_trigger_words
      ) VALUES (
        '_rt_resync_preset', '_rt_preset_prompt', ${presetLineageId}, ARRAY['_rt_preset_attribute']::TEXT[],
        ARRAY[true]::BOOLEAN[], ARRAY['_rt_input']::TEXT[], ARRAY['_rt_output']::TEXT[],
        'en-US', ARRAY['_rt_preset_trigger', '_rt_other_owner']::TEXT[]
      ) RETURNING *
    `;
    const alter = await personaRepository.createAlterPersona({
      serverId: refs.serverId,
      nickname: "_rt_resync_alter",
      triggerWords: ["_rt_other_owner"],
      attributes: [],
      sampleDialoguesIn: [],
      sampleDialoguesOut: [],
    });
    if (!alter?.persona_id) throw new Error("Could not create the resync alter fixture");
    try {
      for (const personaId of [refs.personaId, alter.persona_id]) {
        const [before] = await testSql`SELECT persona_lineage_id FROM personas WHERE persona_id = ${personaId}`;
        const lineageId = Number(before.persona_lineage_id);
        expect(lineageId).not.toBe(presetLineageId);
        await personaRepository.applyPresetPointerToPersona({
          personaId,
          nickname: `_rt_resync_${personaId}`,
          preset,
          personaLineageId: lineageId,
        });
        if (personaId === refs.personaId) {
          const personas = await personaRepository.loadAllForServer(FIXTURE_IDS.serverDiscId);
          expect(personas.find((p) => !p.is_alter)?.trigger_words).toEqual(["_rt_preset_trigger"]);
          expect(personas.find((p) => p.persona_id === alter.persona_id)?.trigger_words).toEqual(["_rt_other_owner"]);
        }
        await personaRepository.addAttributes(personaId, ["_rt_local_attribute"], false);
        await personaRepository.removeTrigger(personaId, ["_rt_preset_trigger"]);
        await personaRepository.addTrigger(personaId, [`_rt_local_${personaId}`, `_rt_second_${personaId}`]);
        const naming = { prefixes: { neutral: "Dear" }, suffixes: {}, addressTerms: { neutral: "friend" } };
        await personaRepository.updateNamingConfig(personaId, naming);
        await personaRepository.setContextNote(personaId, "_rt_keep_note", 4);
        await personaSpriteRepository.upsertSprite({
          personaId,
          spriteName: "Extra",
          spriteKey: "extra",
          avatarUrl: "data/avatars/presets/900105/sprites/extra-hash.png",
          usageInstructions: "",
          isIdentity: false,
        });
        await testSql`UPDATE personas SET applied_avatar_hash = 'old-hash' WHERE persona_id = ${personaId}`;
        const [memory] = await testSql`
          INSERT INTO server_memories (server_id, persona_id, persona_lineage_id, user_id, content)
          VALUES (${refs.serverId}, ${personaId}, ${lineageId}, ${refs.userId}, '_rt_keep_memory') RETURNING *
        `;
        const persona = (await personaRepository.loadAllForServer(FIXTURE_IDS.serverDiscId)).find(
          (item) => item.persona_id === personaId,
        );
        if (!persona) throw new Error("Missing persona in resync fixture");
        const result = await configPersonaOperations.resyncToPreset({
          persona,
          preset,
          serverDiscId: FIXTURE_IDS.serverDiscId,
          guildIdentity: null,
        });
        expect(result.status).toBe("success");
        const [stored] = await testSql`SELECT * FROM personas WHERE persona_id = ${personaId}`;
        expect(Number(stored.persona_lineage_id)).toBe(lineageId);
        expect(stored.is_pointer).toBe(true);
        expect(stored.applied_avatar_hash).toBeNull();
        const sprites = await testSql`SELECT * FROM persona_sprites WHERE persona_id = ${personaId}`;
        expect(sprites).toHaveLength(0);
        const [keptMemory] =
          await testSql`SELECT * FROM server_memories WHERE server_memory_id = ${memory.server_memory_id}`;
        expect(keptMemory).toEqual(memory);
        const resolved = (await personaRepository.loadAllForServer(FIXTURE_IDS.serverDiscId)).find(
          (item) => item.persona_id === personaId,
        );
        if (!resolved) throw new Error("Missing persona in resync fixture");
        expect(resolved.attribute_list).toEqual(preset.preset_attribute_list);
        expect(resolved.sample_dialogues_out).toEqual(preset.preset_sample_dialogues_out);
        expect(resolved.trigger_words).toEqual(persona.trigger_words);
        expect(resolved.naming_config).toEqual(naming);
        expect(resolved.context_note).toBe("_rt_keep_note");
        const exported = await presetRepository.exportPresetData(FIXTURE_IDS.serverDiscId, personaId);
        expect(exported.success).toBe(true);
        if (exported.success) {
          expect(exported.data.data.trigger_words).toEqual(persona.trigger_words);
          expect(exported.data.data.naming_config).toEqual(naming);
        }
        if (!resolved.is_alter) {
          const main = await personaRepository.loadState(FIXTURE_IDS.serverDiscId);
          expect(main?.trigger_words).toEqual(persona.trigger_words);
          expect(main?.naming_config).toEqual(naming);
        }
        await personaRepository.addAttributes(personaId, ["_rt_fork_again"], false);
        const forked = (await personaRepository.loadAllForServer(FIXTURE_IDS.serverDiscId)).find(
          (item) => item.persona_id === personaId,
        );
        if (!forked) throw new Error("Missing persona in resync fixture");
        expect(forked.is_pointer).toBe(false);
        expect(forked.trigger_words).toEqual(persona.trigger_words);
        expect(forked.naming_config).toEqual(naming);
      }
    } finally {
      if (alter?.persona_id) await testSql`DELETE FROM personas WHERE persona_id = ${alter.persona_id}`;
      await testSql`DELETE FROM persona_presets WHERE preset_lineage_id = ${presetLineageId}`;
    }
  });
});
