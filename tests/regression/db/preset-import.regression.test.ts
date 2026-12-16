import { taggedMemoryToLorebook } from "@/modules/lorebooks/imports";
import type { Client } from "discord.js";
import { createHash } from "node:crypto";
import { encryptApiKey } from "@/utils/security/crypto";
import { saveSpeechVoiceBinding, loadSpeechVoiceBinding } from "@/utils/db/repositories/SpeechRepository";
import { importAlterPreset } from "@/utils/persona/importAlterPreset";
import { signLineageProof, verifyLineageProof } from "@/utils/persona/lineageProof";
import { keyManager } from "@/utils/security/keyManager";
import { embedMetadataInPNG, extractMetadataFromPNG } from "@/utils/image/pngMetadata";
import { afterAll, afterEach, beforeAll, describe, expect, it, spyOn } from "bun:test";
import {
  UNPAIRED_SAMPLE_DIALOGUE_SENTINEL,
  type PresetExport,
  type PresetExportData,
} from "@/types/preset/presetExport";
import { presetRepository, personaRepository, personaSpriteRepository } from "@/utils/db/repositories";
import { naturalNudgeRepository } from "@/modules/natural-nudges/db/repositories";
import type { PersonaAuthoredIdleNudge } from "@/modules/natural-nudges/db/types";
import { FIXTURE_IDS, cleanupFixtures, insertFixtures, type FixtureRefs } from "./setup/fixtures";
import { DB_TESTS_AVAILABLE, setupTestDb, testSql } from "./setup/testDb";

import { personaSpriteSchema } from "@/types/db/schema";
import { buildPersonaBundle, readPersonaBundle } from "@/utils/persona/personaBundleArchive";
import { restorePersonaBundleAssets } from "@/utils/persona/personaBundleOperations";
import * as avatarStorage from "@/utils/storage/avatarStorage";

const CARD_NUDGES: PersonaAuthoredIdleNudge[] = [
  {
    id: "stargazing",
    category: "start_topic",
    title: "Stargazing",
    brief: "Have {persona} mention a constellation it saw.",
    agenda_hint: null,
    prerequisites: [],
    recommended_tools: [],
  },
  {
    id: "tea_break",
    category: "revive_topic",
    title: "Tea break",
    brief: "Have {persona} bring the tea conversation back up.",
    agenda_hint: "Get someone to share a tea preference",
    prerequisites: ["hanging_conversation"],
    recommended_tools: ["interact_with_recent_message"],
  },
];

const retiredTool = "update_short_term_memory";
const LEGACY_CARD_NUDGES = CARD_NUDGES.map((nudge) => ({
  ...nudge,
  prerequisites: [...nudge.prerequisites, `tool:${retiredTool}`],
  recommended_tools: [retiredTool, ...nudge.recommended_tools],
}));

const OTHER_CARD_NUDGES: PersonaAuthoredIdleNudge[] = [
  {
    id: "shelf_talk",
    category: "play_scene",
    title: "Shelf talk",
    brief: "Have {persona} describe a model kit on its shelf.",
    agenda_hint: null,
    prerequisites: [],
    recommended_tools: [],
  },
];

const CARD_PRESET_ATTRIBUTE = "_rt_card_nudge_attr";
const CARD_PRESET_DIALOGUE_IN = "_rt_card_nudge_in";
const CARD_PRESET_DIALOGUE_OUT = "_rt_card_nudge_out";
const CARD_PRESET_TRIGGER = "_rt_card_nudge_trigger";
const CARD_PRESET_PROMPT = "_rt_card_nudge_prompt";

function cardData(nickname: string, overrides: Partial<PresetExportData> = {}): PresetExportData {
  return {
    tomori_nickname: nickname,
    attribute_list: [CARD_PRESET_ATTRIBUTE],
    attribute_public_flags: [true],
    sample_dialogues_in: [CARD_PRESET_DIALOGUE_IN],
    sample_dialogues_out: [CARD_PRESET_DIALOGUE_OUT],
    trigger_words: [CARD_PRESET_TRIGGER],
    persona_prompt: CARD_PRESET_PROMPT,
    physical_appearance_tags: [],
    char_ref_url: null,
    nai_attg_author: null,
    nai_attg_title: null,
    nai_attg_tags: null,
    nai_attg_genre: null,
    nai_attg_stars: null,
    ...overrides,
  };
}

async function insertCardPreset(
  presetName: string,
  presetLineageId: number,
  idleNudges: PersonaAuthoredIdleNudge[],
): Promise<void> {
  await testSql`
    INSERT INTO persona_presets (
      persona_preset_name, persona_preset_desc, preset_language, preset_lineage_id,
      preset_attribute_list, preset_attribute_public_flags, preset_sample_dialogues_in,
      preset_sample_dialogues_out, preset_trigger_words, natural_nudge_idle_nudges
    )
    VALUES (
      ${presetName}, ${CARD_PRESET_PROMPT}, 'en-US', ${presetLineageId},
      ARRAY[${CARD_PRESET_ATTRIBUTE}]::TEXT[], ARRAY[true]::BOOLEAN[],
      ARRAY[${CARD_PRESET_DIALOGUE_IN}]::TEXT[], ARRAY[${CARD_PRESET_DIALOGUE_OUT}]::TEXT[],
      ARRAY[${CARD_PRESET_TRIGGER}]::TEXT[], ${idleNudges}::jsonb
    )
    ON CONFLICT (persona_preset_name) DO UPDATE SET
      persona_preset_desc = EXCLUDED.persona_preset_desc,
      preset_lineage_id = EXCLUDED.preset_lineage_id,
      preset_attribute_list = EXCLUDED.preset_attribute_list,
      preset_attribute_public_flags = EXCLUDED.preset_attribute_public_flags,
      preset_sample_dialogues_in = EXCLUDED.preset_sample_dialogues_in,
      preset_sample_dialogues_out = EXCLUDED.preset_sample_dialogues_out,
      preset_trigger_words = EXCLUDED.preset_trigger_words,
      natural_nudge_idle_nudges = EXCLUDED.natural_nudge_idle_nudges
  `;
}

async function cardBundle(data: PresetExportData) {
  const avatar = Buffer.from(await Bun.file("src/db/seed/catalog/personas/default/default.png").arrayBuffer());
  return await readPersonaBundle(
    await buildPersonaBundle({
      preset: { version: "1.0.0", type: "preset", exported_at: new Date().toISOString(), data },
      avatar,
      sprites: [
        {
          sprite: personaSpriteSchema.parse({
            persona_id: 1,
            sprite_name: "Bundle",
            sprite_key: "bundle",
            usage_instructions: "When cheerful",
            is_identity: false,
            avatar_url: "_rt_bundle.png",
          }),
          pngBuffer: avatar,
        },
      ],
      characterReference: null,
      voice: null,
      customExpressions: [],
    }),
  );
}

async function resetMainPersona(personaId: number): Promise<void> {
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
    WHERE persona_id = ${personaId}
  `;
  await testSql`DELETE FROM persona_attributes WHERE persona_id = ${personaId}`;
  await testSql`
    INSERT INTO persona_configs (persona_id, trigger_words, persona_prompt)
    VALUES (${personaId}, ARRAY['_rt_trigger']::TEXT[], NULL)
    ON CONFLICT (persona_id) DO UPDATE SET
      trigger_words = EXCLUDED.trigger_words,
      persona_prompt = EXCLUDED.persona_prompt
  `;
  await testSql`DELETE FROM persona_natural_nudge_configs WHERE persona_id = ${personaId}`;
}

describe.skipIf(!DB_TESTS_AVAILABLE)("Preset import - regression", () => {
  let refs: FixtureRefs;

  beforeAll(async () => {
    await setupTestDb();
    refs = await insertFixtures(testSql);
  });

  afterAll(async () => {
    await cleanupFixtures(testSql);
  });

  describe("imported memory lineages", () => {
    const sourceServer = "_rt_lineage_source";
    const presetId = 900_615;
    let source: PresetExport;
    let sourceId: number;

    beforeAll(async () => {
      const [server] = await testSql`INSERT INTO servers (server_disc_id) VALUES (${sourceServer}) RETURNING server_id`;
      const [persona] = await testSql`
        INSERT INTO personas (server_id, persona_nickname, is_alter) VALUES (${server.server_id}, 'Juno', false)
        RETURNING persona_id, persona_lineage_id
      `;
      sourceId = Number(persona.persona_lineage_id);
      await testSql`INSERT INTO persona_configs (persona_id, trigger_words) VALUES (${persona.persona_id}, ARRAY['juno'])`;
      await testSql`INSERT INTO server_memories (server_id, persona_lineage_id, content)
        VALUES (${server.server_id}, ${sourceId}, 'The observatory opens at sunset.')`;
      await testSql`INSERT INTO personal_memories (user_id, persona_lineage_id, content)
        VALUES (${refs.userId}, ${sourceId}, 'I like stargazing.')`;
      const result = await presetRepository.exportPresetData(sourceServer);
      if (!result.success) throw new Error(result.error);
      source = result.data;
      await insertCardPreset("_rt_lineage_preset", presetId, []);
    });

    afterEach(async () => {
      await resetMainPersona(refs.personaId);
      await testSql`UPDATE personas SET persona_lineage_id = ${refs.personaLineageId} WHERE persona_id = ${refs.personaId}`;
      await testSql`DELETE FROM server_memories WHERE server_id = ${refs.serverId}`;
    });

    afterAll(async () => {
      await testSql`DELETE FROM servers WHERE server_disc_id = ${sourceServer}`;
      await testSql`DELETE FROM persona_presets WHERE preset_lineage_id = ${presetId}`;
    });

    async function importBoth(data: PresetExportData, identityMode: "preserve" | "fork" = "preserve") {
      const serverDiscId = FIXTURE_IDS.serverDiscId;
      const alter = await importAlterPreset({
        client: {} as Client,
        guild: null,
        serverDiscId,
        presetData: data,
        identityMode,
        avatarImageBuffer: null,
      });
      if (!alter.ok) throw new Error(alter.reason);
      const [alterRow] = await testSql`
        DELETE FROM personas WHERE persona_id = ${alter.personaId} RETURNING persona_lineage_id, is_pointer
      `;
      const main = await presetRepository.importPresetData(serverDiscId, data, identityMode);
      if (!main.success) throw new Error(main.error);
      const [mainRow] = await testSql`
        SELECT persona_lineage_id, is_pointer FROM personas WHERE persona_id = ${refs.personaId}
      `;
      return [
        { id: Number(mainRow.persona_lineage_id), pointer: mainRow.is_pointer, outcome: main.lineageOutcome },
        { id: Number(alterRow.persona_lineage_id), pointer: alterRow.is_pointer, outcome: alter.lineageOutcome },
      ];
    }

    it("signs with the current key and preserves the proof through JSON, PNG and bundle validation", async () => {
      const proof = source.data.lineage_proof;
      expect(source.data.persona_lineage_id).toBe(sourceId);
      expect(proof).toStartWith(`v${keyManager.getCurrentVersion()}.`);
      expect(verifyLineageProof(sourceId, proof)).toBe(true);
      const png = Buffer.from(await Bun.file("src/db/seed/catalog/personas/default/default.png").arrayBuffer());
      for (const file of [
        JSON.parse(JSON.stringify(source)),
        extractMetadataFromPNG(embedMetadataInPNG(png, source)),
        (await cardBundle(source.data)).preset,
      ]) {
        expect(presetRepository.validatePresetFile(file).data).toMatchObject({
          persona_lineage_id: sourceId,
          lineage_proof: proof,
        });
      }
    });

    it("lets a signed export carry memories to a new server for both targets", async () => {
      for (const result of await importBoth(source.data)) {
        expect(result).toEqual({ id: sourceId, pointer: false, outcome: "kept" });
      }
    });

    it("ignores oversized and non-string proofs without losing the file's lineage claim", () => {
      for (const lineage_proof of ["x".repeat(62), null, 7, [source.data.lineage_proof]]) {
        const result = presetRepository.validatePresetFile({ ...source, data: { ...source.data, lineage_proof } });
        expect(result.valid).toBe(true);
        expect(result.data?.persona_lineage_id).toBe(sourceId);
        expect(result.data?.lineage_proof).toBeUndefined();
      }
    });

    it("replaces an unverified foreign lineage even when the user has personal memories for it", async () => {
      const edited = { ...source.data, lineage_proof: signLineageProof(refs.personaLineageId) };
      for (const result of await importBoth(edited)) {
        expect(result.outcome).toBe("not_carried");
        expect(result.id).toBeGreaterThan(0);
        expect([sourceId, refs.personaLineageId]).not.toContain(result.id);
      }
    });

    it("restores an unsigned lineage from a current persona and later from server memories alone", async () => {
      const legacy = cardData("Mirri", { persona_lineage_id: refs.personaLineageId });
      for (const result of await importBoth(legacy)) {
        expect(result).toMatchObject({ id: refs.personaLineageId, outcome: "kept" });
      }
      await testSql`INSERT INTO server_memories (server_id, persona_lineage_id, content)
        VALUES (${refs.serverId}, ${refs.personaLineageId}, 'The telescope is on the roof.')`;
      const replaced = await presetRepository.importPresetData(FIXTURE_IDS.serverDiscId, source.data);
      expect(replaced.success).toBe(true);
      for (const result of await importBoth(legacy)) {
        expect(result).toMatchObject({ id: refs.personaLineageId, outcome: "kept" });
      }
    });

    it.each(["signed", "unsigned"])("resolves %s foreign lineages on official pointers", async (kind) => {
      const signed = kind === "signed";
      const card = cardData("Mirri", {
        persona_lineage_id: sourceId,
        lineage_proof: signed ? source.data.lineage_proof : undefined,
        preset_lineage_id: presetId,
      });
      for (const result of await importBoth(card)) {
        expect(result).toEqual({
          id: signed ? sourceId : presetId,
          pointer: true,
          outcome: signed ? "kept" : "not_carried",
        });
      }
    });

    it("matches short-term history by Discord server ID when the proof is no longer valid", async () => {
      const data = { ...source.data, lineage_proof: "invalid" };
      const imported = await presetRepository.importPresetData(FIXTURE_IDS.serverDiscId, source.data);
      if (!imported.success) throw new Error(imported.error);
      const [history] = await testSql`
        INSERT INTO short_term_memories (server_disc_id, channel_disc_id, scope_kind, persona_id, persona_lineage_id)
        VALUES (${FIXTURE_IDS.serverDiscId}, '_rt_lineage_channel', 'server', ${refs.personaId}, ${sourceId}) RETURNING stm_id
      `;
      try {
        const replacement = await presetRepository.importPresetData(
          FIXTURE_IDS.serverDiscId,
          cardData("Mirri"),
          "fork",
        );
        if (!replacement.success) throw new Error(replacement.error);
        for (const result of await importBoth(data)) {
          expect(result).toMatchObject({ id: sourceId, outcome: "kept" });
        }
      } finally {
        await testSql`DELETE FROM short_term_memories WHERE stm_id = ${history.stm_id}`;
      }
    });

    it("never admits the global sentinel even with a matching proof and server counter", async () => {
      await testSql`INSERT INTO stat_counters (server_id, user_id, persona_lineage_id, metric, metric_key, bucket, count)
        VALUES (${refs.serverId}, ${refs.userId}, 0, 'command_used', 'config', CURRENT_DATE, 1)`;
      for (const result of await importBoth(
        cardData("Mirri", { persona_lineage_id: 0, lineage_proof: signLineageProof(0) }),
      )) {
        expect(result.outcome).toBe("not_carried");
        expect(result.id).toBeGreaterThan(0);
        expect(result.id).not.toBe(refs.personaLineageId);
      }
    });

    it("forks a signed export without reusing either lineage", async () => {
      for (const result of await importBoth(source.data, "fork")) {
        expect(result.outcome).toBe("fresh");
        expect(result.id).toBeGreaterThan(0);
        expect([sourceId, refs.personaLineageId]).not.toContain(result.id);
      }
    });

    it("keeps the main lineage and creates an independent alter when the file omits the ID", async () => {
      const [main, alter] = await importBoth(cardData("Mirri"));
      expect(main).toMatchObject({ id: refs.personaLineageId, outcome: "kept" });
      expect(alter.outcome).toBe("fresh");
      expect(alter.id).not.toBe(refs.personaLineageId);
    });
  });

  it("keeps official-preset alter bundles independent and preserves filtered triggers after media restore", async () => {
    const presetLineageId = 900_612;
    const uniqueTrigger = "_rt_bundle_unique";
    const naming = { prefixes: { neutral: "Dear" }, suffixes: {}, addressTerms: {} };
    await insertCardPreset("_rt_bundle_alter_preset", presetLineageId, []);
    await testSql`UPDATE persona_presets SET preset_trigger_words = ARRAY[${CARD_PRESET_TRIGGER}, ${uniqueTrigger}]::text[],
      preset_naming_config = ${naming}::jsonb WHERE preset_lineage_id = ${presetLineageId}`;
    await personaRepository.setPersonaConfig(refs.personaId, [CARD_PRESET_TRIGGER], null);
    const upload = spyOn(avatarStorage, "uploadPersonaSpriteToStorage").mockResolvedValue(
      "_rt_bundle_alter_sprite.png",
    );
    let alterId: number | null = null;
    try {
      for (const identityMode of ["preserve", "fork"] as const) {
        const bundle = await cardBundle(
          cardData(`_rt_bundle_alter_${identityMode}`, {
            preset_lineage_id: presetLineageId,
            persona_lineage_id: presetLineageId,
            lineage_proof: signLineageProof(presetLineageId),
            trigger_words: [CARD_PRESET_TRIGGER, uniqueTrigger],
            naming_config: naming,
          }),
        );
        expect(await presetRepository.findMatchingOfficialPresetForImport(bundle.preset.data)).not.toBeNull();
        const imported = await importAlterPreset({
          client: {} as Client,
          guild: null,
          serverDiscId: FIXTURE_IDS.serverDiscId,
          presetData: bundle.preset.data,
          identityMode,
          avatarImageBuffer: null,
          importMode: "bundle",
        });
        if (!imported.ok) throw new Error("Expected alter bundle import");
        alterId = imported.personaId;
        expect(imported.triggers).toEqual([uniqueTrigger]);
        expect(imported.skippedTriggers).toEqual([CARD_PRESET_TRIGGER]);
        const target = (await personaRepository.loadAllForServer(FIXTURE_IDS.serverDiscId)).find(
          (p) => p.persona_id === alterId,
        );
        if (!target) throw new Error("Expected imported alter");
        expect(
          await restorePersonaBundleAssets({ persona: target, serverDiscId: FIXTURE_IDS.serverDiscId, bundle }),
        ).toBe(true);
        const [stored] = await testSql`SELECT p.is_pointer, p.persona_lineage_id, p.preset_lineage_id, c.trigger_words
          FROM personas p JOIN persona_configs c USING (persona_id) WHERE persona_id = ${alterId}`;
        expect(stored.is_pointer).toBe(false);
        expect(Number(stored.preset_lineage_id)).toBe(presetLineageId);
        expect(Number(stored.persona_lineage_id) === presetLineageId).toBe(identityMode === "preserve");
        expect(stored.trigger_words).toEqual(imported.triggers);
        const exported = await presetRepository.exportPresetData(FIXTURE_IDS.serverDiscId, alterId);
        if (!exported.success) throw new Error("Expected alter bundle export");
        expect(exported.data.data.naming_config).toEqual(naming);
        await personaRepository.removePersona(alterId);
        alterId = null;
      }
    } finally {
      upload.mockRestore();
      if (alterId) await personaRepository.removePersona(alterId);
      await testSql`DELETE FROM persona_presets WHERE preset_lineage_id = ${presetLineageId}`;
      await resetMainPersona(refs.personaId);
    }
  });

  it("keeps main bundle sprite references through failed restoration and clears stale appearance fields", async () => {
    const presetLineageId = 900_613;
    await insertCardPreset("_rt_bundle_main_preset", presetLineageId, []);
    const bundle = await cardBundle(cardData("_rt_bundle_main", { preset_lineage_id: presetLineageId }));
    expect(await presetRepository.findMatchingOfficialPresetForImport(bundle.preset.data)).not.toBeNull();
    await personaRepository.setCharRef(refs.personaId, null);
    await personaRepository.setPhysicalAppearanceTags(refs.personaId, ["_rt_old_appearance"]);
    await personaRepository.setNaiAttg(refs.personaId, {
      nai_attg_author: "_rt_old_author",
      nai_attg_title: "_rt_old_title",
      nai_attg_tags: "_rt_old_tags",
      nai_attg_genre: "_rt_old_genre",
      nai_attg_stars: 4,
    });
    await personaSpriteRepository.upsertSprite({
      personaId: refs.personaId,
      spriteKey: "old",
      spriteName: "Old",
      avatarUrl: "_rt_old_sprite.png",
      usageInstructions: "",
      isIdentity: false,
    });
    const upload = spyOn(avatarStorage, "uploadPersonaSpriteToStorage")
      .mockResolvedValueOnce(null)
      .mockResolvedValue("_rt_new_sprite.png");
    const remove = spyOn(avatarStorage, "deletePersonaSpriteFromStorage").mockResolvedValue(true);
    try {
      for (const retry of [false, true]) {
        const previousSprites = await personaSpriteRepository.listForPersona(refs.personaId);
        expect(previousSprites.map((sprite) => sprite.avatar_url)).toEqual(["_rt_old_sprite.png"]);
        const imported = await presetRepository.importPresetData(
          FIXTURE_IDS.serverDiscId,
          bundle.preset.data,
          "preserve",
          "bundle",
        );
        expect(imported.success).toBe(true);
        if (!imported.success) throw new Error("Expected main bundle import");
        expect(imported.mainPersonaIsPointer).toBe(false);
        const target = await personaRepository.loadState(FIXTURE_IDS.serverDiscId);
        if (!target) throw new Error("Expected imported main");
        expect(
          await restorePersonaBundleAssets({
            persona: target,
            serverDiscId: FIXTURE_IDS.serverDiscId,
            bundle,
            previousSprites,
            previousCharRef: null,
          }),
        ).toBe(retry);
        const sprites = await personaSpriteRepository.listForPersona(refs.personaId);
        expect(sprites.map((sprite) => sprite.avatar_url)).toEqual([
          retry ? "_rt_new_sprite.png" : "_rt_old_sprite.png",
        ]);
        const [stored] =
          await testSql`SELECT p.is_pointer, p.preset_lineage_id, i.physical_appearance_tags, t.nai_attg_author,
          t.nai_attg_title, t.nai_attg_tags, t.nai_attg_genre, t.nai_attg_stars FROM personas p
          JOIN persona_imagegen_configs i USING (persona_id) JOIN persona_textgen_configs t USING (persona_id)
          WHERE persona_id = ${refs.personaId}`;
        expect(stored.is_pointer).toBe(false);
        expect(Number(stored.preset_lineage_id)).toBe(presetLineageId);
        expect(stored.physical_appearance_tags).toEqual([]);
        for (const field of ["nai_attg_author", "nai_attg_title", "nai_attg_tags", "nai_attg_genre", "nai_attg_stars"])
          expect(stored[field]).toBeNull();
        expect(remove).toHaveBeenCalledTimes(retry ? 1 : 0);
      }
      expect(remove).toHaveBeenCalledWith("_rt_old_sprite.png");
    } finally {
      upload.mockRestore();
      remove.mockRestore();
      await personaSpriteRepository.deleteAllForPersona(refs.personaId);
      await testSql`DELETE FROM persona_presets WHERE preset_lineage_id = ${presetLineageId}`;
      await resetMainPersona(refs.personaId);
    }
  });

  it.each<{ name: string; inputs: string[]; outputs: string[]; expectedInputs: string[] }>([
    { name: "assistant-only", inputs: [], outputs: ["_rt_reply"], expectedInputs: [UNPAIRED_SAMPLE_DIALOGUE_SENTINEL] },
    {
      name: "partially paired",
      inputs: ["_rt_input"],
      outputs: ["_rt_reply", "_rt_second_reply", "_rt_third_reply"],
      expectedInputs: ["_rt_input", UNPAIRED_SAMPLE_DIALOGUE_SENTINEL, UNPAIRED_SAMPLE_DIALOGUE_SENTINEL],
    },
    { name: "paired", inputs: ["_rt_input"], outputs: ["_rt_reply"], expectedInputs: ["_rt_input"] },
    {
      name: "already marked",
      inputs: [UNPAIRED_SAMPLE_DIALOGUE_SENTINEL],
      outputs: ["_rt_reply"],
      expectedInputs: [UNPAIRED_SAMPLE_DIALOGUE_SENTINEL],
    },
    { name: "empty", inputs: [], outputs: [], expectedInputs: [] },
  ])("exports $name dialogues as importable PNG and JSON without changing stored examples", async ({
    inputs,
    outputs,
    expectedInputs,
  }) => {
    const persona = await personaRepository.createAlterPersona({
      serverId: refs.serverId,
      nickname: "_rt_dialogue_export",
      attributes: [],
      sampleDialoguesIn: inputs,
      sampleDialoguesOut: outputs,
    });
    if (!persona?.persona_id) throw new Error("Missing dialogue fixture");
    try {
      const exported = await presetRepository.exportPresetData(FIXTURE_IDS.serverDiscId, persona.persona_id);
      if (!exported.success) throw new Error("Missing dialogue export");
      expect(exported.data.data.sample_dialogues_in).toEqual(expectedInputs);
      expect(exported.data.data.sample_dialogues_out).toEqual(outputs);
      const png = Buffer.from(await Bun.file("src/db/seed/catalog/personas/default/default.png").arrayBuffer());
      for (const payload of [
        JSON.parse(JSON.stringify(exported.data)),
        extractMetadataFromPNG(embedMetadataInPNG(png, exported.data)),
      ]) {
        const validated = presetRepository.validatePresetFile(payload);
        expect(validated.valid).toBe(true);
        expect(validated.data?.sample_dialogues_in).toEqual(expectedInputs);
        expect(validated.data?.sample_dialogues_out).toEqual(outputs);
      }
      const [stored] = await testSql`
        SELECT sample_dialogues_in, sample_dialogues_out FROM personas WHERE persona_id = ${persona.persona_id}
      `;
      expect(stored.sample_dialogues_in).toEqual(inputs);
      expect(stored.sample_dialogues_out).toEqual(outputs);
    } finally {
      await testSql`DELETE FROM personas WHERE persona_id = ${persona.persona_id}`;
    }
  });

  it("rejects exports with sample inputs that have no assistant reply", async () => {
    const persona = await personaRepository.createAlterPersona({
      serverId: refs.serverId,
      nickname: "_rt_input_only_export",
      attributes: [],
      sampleDialoguesIn: ["_rt_input"],
      sampleDialoguesOut: [],
    });
    if (!persona?.persona_id) throw new Error("Missing dialogue fixture");
    try {
      expect(await presetRepository.exportPresetData(FIXTURE_IDS.serverDiscId, persona.persona_id)).toEqual({
        success: false,
        error: "commands.persona.export.error_validation_failed",
      });
    } finally {
      await testSql`DELETE FROM personas WHERE persona_id = ${persona.persona_id}`;
    }
  });

  it("round-trips bounded voice descriptions and priority through PNG and JSON for main and alter imports", async () => {
    await personaRepository.setVoiceConfig(refs.personaId, {
      speech_voice_design_prompt: "Warm narration",
      voice_source_priority: "design",
      speech_voice_sample_id: null,
      speech_voice_id: "synthetic-provider-id",
      speech_voice_name: "Synthetic",
    });
    const key = await encryptApiKey("synthetic-card-credential");
    const [credential] = await testSql`
      INSERT INTO saved_provider_configs (server_id, provider, api_key, key_version)
      VALUES (${refs.serverId}, 'google', ${key.encrypted}, ${key.version})
      RETURNING saved_config_id, credential_revision
    `;
    const identity = {
      persona_id: refs.personaId,
      saved_config_id: credential.saved_config_id,
      user_saved_config_id: null,
      credential_revision: credential.credential_revision,
      transport: "google" as const,
      project: "",
      location: "",
      prompt_hash: createHash("sha256").update("Warm narration").digest("hex"),
    };
    await saveSpeechVoiceBinding(identity, "voice_original_card_identity", null);
    const exported = await presetRepository.exportPresetData(FIXTURE_IDS.serverDiscId);
    if (!exported.success) throw new Error("Missing export");
    expect(exported.data.data.speech_voice_design_prompt).toBe("Warm narration");
    expect(exported.data.data.voice_source_priority).toBe("design");
    for (const key of ["speech_voice_sample_id", "speech_voice_id", "speech_voice_bindings", "api_key"])
      expect(exported.data.data).not.toHaveProperty(key);
    expect(JSON.stringify(exported.data)).not.toContain("voice_original_card_identity");
    expect(JSON.stringify(exported.data)).not.toContain("synthetic-card-credential");
    const png = Buffer.from(await Bun.file("src/db/seed/catalog/personas/default/default.png").arrayBuffer());
    const payloads = [
      JSON.parse(JSON.stringify(exported.data)),
      extractMetadataFromPNG(embedMetadataInPNG(png, exported.data)),
    ];
    for (const [index, payload] of payloads.entries()) {
      const binding = await saveSpeechVoiceBinding(identity, `voice_import_${index}`, null);
      const validated = presetRepository.validatePresetFile(payload);
      if (!validated.valid || !validated.data) throw new Error("Invalid portable voice");
      const result = await presetRepository.importPresetData(FIXTURE_IDS.serverDiscId, validated.data);
      expect(result.success).toBe(true);
      expect(await loadSpeechVoiceBinding(identity)).toBeNull();
      const [retired] = await testSql`
        SELECT voice_id, pending_delete FROM speech_voice_bindings
        WHERE speech_voice_binding_id = ${binding.speech_voice_binding_id}
      `;
      expect(retired).toEqual({ voice_id: binding.voice_id, pending_delete: true });
      const alter = await importAlterPreset({
        client: {} as Client,
        guild: null,
        serverDiscId: FIXTURE_IDS.serverDiscId,
        presetData: { ...validated.data, tomori_nickname: `Juno ${index}`, trigger_words: [`juno_${index}`] },
        identityMode: "fork",
        avatarImageBuffer: null,
      });
      expect(alter.ok).toBe(true);
      if (!alter.ok) throw new Error("Alter import failed");
      expect(await testSql`SELECT * FROM speech_voice_bindings WHERE persona_id = ${alter.personaId}`).toHaveLength(0);
      for (const personaId of [refs.personaId, alter.personaId]) {
        const [voice] = await testSql`SELECT * FROM persona_voice_configs WHERE persona_id = ${personaId}`;
        expect(voice).toMatchObject({
          speech_voice_design_prompt: "Warm narration",
          voice_source_priority: "design",
          speech_voice_sample_id: null,
          speech_voice_id: null,
        });
        const reexported = await presetRepository.exportPresetData(FIXTURE_IDS.serverDiscId, personaId);
        expect(reexported.success && reexported.data.data.speech_voice_design_prompt).toBe("Warm narration");
      }
      await testSql`DELETE FROM personas WHERE persona_id = ${alter.personaId}`;
    }
    expect(
      presetRepository.validatePresetData({ ...exported.data.data, speech_voice_design_prompt: "x".repeat(1001) })
        .valid,
    ).toBe(false);
    const legacy = { ...exported.data.data };
    delete legacy.speech_voice_design_prompt;
    delete legacy.voice_source_priority;
    expect((await presetRepository.importPresetData(FIXTURE_IDS.serverDiscId, legacy)).success).toBe(true);
    const [voice] = await testSql`SELECT * FROM persona_voice_configs WHERE persona_id = ${refs.personaId}`;
    expect(voice).toMatchObject({ speech_voice_design_prompt: null, voice_source_priority: "clone" });
  });

  it("imports normalized main-branch preset trigger words into persona_configs", async () => {
    const presetData: PresetExportData = {
      tomori_nickname: "_rt_imported_persona",
      attribute_list: ["_rt_import_attr"],
      attribute_public_flags: [true],
      sample_dialogues_in: ["_rt_user_line"],
      sample_dialogues_out: ["_rt_persona_line"],
      trigger_words: ['"_rt_legacy_trigger"', "`_rt_legacy_trigger`", "_rt_second_legacy_trigger"],
      persona_prompt: "_rt_persona_prompt",
      persona_lineage_id: refs.personaLineageId,
      physical_appearance_tags: [],
      char_ref_url: null,
      nai_attg_author: null,
      nai_attg_title: null,
      nai_attg_tags: null,
      nai_attg_genre: null,
      nai_attg_stars: null,
    };

    const result = await presetRepository.importPresetData(FIXTURE_IDS.serverDiscId, presetData, "preserve");

    expect(result.success).toBe(true);
    if (result.success) expect(result.mainPersonaIsPointer).toBe(false);

    const [personaConfig] = await testSql<Array<{ trigger_words: string[]; persona_prompt: string | null }>>`
      SELECT trigger_words, persona_prompt
      FROM persona_configs
      WHERE persona_id = ${refs.personaId}
      LIMIT 1
    `;

    expect(personaConfig?.trigger_words).toEqual(["_rt_legacy_trigger", "_rt_second_legacy_trigger"]);
    expect(personaConfig?.persona_prompt).toBe("_rt_persona_prompt");

    const attributeRows = await testSql<Array<{ attribute_text: string; is_public: boolean }>>`
      SELECT attribute_text, is_public
      FROM persona_attributes
      WHERE persona_id = ${refs.personaId}
      ORDER BY attribute_order
    `;

    expect(attributeRows).toEqual([{ attribute_text: "_rt_import_attr", is_public: true }]);

    const exportResult = await presetRepository.exportPresetData(FIXTURE_IDS.serverDiscId);
    expect(exportResult.success).toBe(true);
    if (exportResult.success) {
      expect(exportResult.data.data.attribute_public_flags).toEqual([true]);
    }
  });

  it("re-links an exact official preset import to a pointer", async () => {
    const presetLineageId = 900_002;
    const presetName = "_rt_import_pointer_preset";

    try {
      await testSql`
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
          '_rt_import_pointer_prompt',
          ${presetLineageId},
          ARRAY['_rt_import_pointer_attr']::TEXT[],
          ARRAY[true]::BOOLEAN[],
          ARRAY['_rt_import_pointer_in']::TEXT[],
          ARRAY['_rt_import_pointer_out']::TEXT[],
          'en-US',
          ARRAY['_rt_import_pointer_trigger']::TEXT[],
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
      `;

      const presetData: PresetExportData = {
        tomori_nickname: "_rt_import_pointer_persona",
        attribute_list: ["_rt_import_pointer_attr"],
        attribute_public_flags: [true],
        sample_dialogues_in: ["_rt_import_pointer_in"],
        sample_dialogues_out: ["_rt_import_pointer_out"],
        trigger_words: ["_rt_import_pointer_trigger"],
        persona_prompt: "_rt_import_pointer_prompt",
        persona_lineage_id: presetLineageId,
        preset_lineage_id: presetLineageId,
        physical_appearance_tags: [],
        char_ref_url: null,
        nai_attg_author: null,
        nai_attg_title: null,
        nai_attg_tags: null,
        nai_attg_genre: null,
        nai_attg_stars: null,
      };

      const result = await presetRepository.importPresetData(FIXTURE_IDS.serverDiscId, presetData, "preserve");
      expect(result.success).toBe(true);
      if (result.success) expect(result.mainPersonaIsPointer).toBe(true);

      const [personaRow] = await testSql<
        Array<{
          is_pointer: boolean;
          preset_lineage_id: number | string | bigint | null;
          preset_language: string | null;
        }>
      >`
        SELECT is_pointer, preset_lineage_id, preset_language
        FROM personas
        WHERE persona_id = ${refs.personaId}
      `;

      expect(personaRow.is_pointer).toBe(true);
      expect(Number(personaRow.preset_lineage_id)).toBe(presetLineageId);
      expect(personaRow.preset_language).toBe("en-US");

      const exportResult = await presetRepository.exportPresetData(FIXTURE_IDS.serverDiscId);
      expect(exportResult.success).toBe(true);
      if (exportResult.success) {
        expect(exportResult.data.data.preset_lineage_id).toBe(presetLineageId);
        expect(exportResult.data.data.attribute_list).toEqual(["_rt_import_pointer_attr"]);
      }
      const importedLore = taggedMemoryToLorebook({ content: "The manor overlooks the sea.", tags: ["manor"] }, true);
      if (!importedLore) throw new Error("Missing fixture lore");
      expect(await presetRepository.findMatchingOfficialPresetForImport(presetData)).not.toBeNull();
      expect(
        await presetRepository.findMatchingOfficialPresetForImport({ ...presetData, lorebook_entries: [importedLore] }),
      ).toBeNull();
      const voicedData = {
        ...presetData,
        speech_voice_design_prompt: "Warm narration",
        voice_source_priority: "clone" as const,
      };
      const voiced = await presetRepository.importPresetData(FIXTURE_IDS.serverDiscId, voicedData);
      expect(voiced.success).toBe(true);
      if (voiced.success) expect(voiced.mainPersonaIsPointer).toBe(false);
      const [voice] =
        await testSql`SELECT p.is_pointer, v.speech_voice_design_prompt, v.voice_source_priority FROM personas p JOIN persona_voice_configs v USING (persona_id) WHERE p.persona_id = ${refs.personaId}`;
      expect(voice).toMatchObject({
        is_pointer: false,
        speech_voice_design_prompt: "Warm narration",
        voice_source_priority: "clone",
      });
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

  it("round-trips persona-authored idle nudges through JSON and PNG without availability state or server custom nudges", async () => {
    const customTitle = "_rt_server_custom_nudge";
    try {
      await resetMainPersona(refs.personaId);
      expect(await naturalNudgeRepository.replacePersonaIdleNudges(refs.personaId, CARD_NUDGES)).toBe("success");
      expect(await naturalNudgeRepository.setPersonaIdleNudgeAvailability(refs.personaId, "tea_break", false)).toBe(
        "success",
      );
      await testSql`
        INSERT INTO server_natural_nudge_custom_idle_nudges (
          server_id, category, title, brief, agenda_hint, prerequisites, recommended_tools, enabled
        ) VALUES (
          ${refs.serverId}, 'start_topic', ${customTitle}, 'Server-only nudge content.', NULL,
          ARRAY[]::TEXT[], ARRAY[]::TEXT[], true
        )
      `;

      const exported = await presetRepository.exportPresetData(FIXTURE_IDS.serverDiscId);
      if (!exported.success) throw new Error("Missing export");
      expect(exported.data.data.natural_nudge_idle_nudges).toEqual(CARD_NUDGES);
      expect(JSON.stringify(exported.data)).not.toContain(customTitle);
      expect(JSON.stringify(exported.data)).not.toContain('"enabled"');

      const png = Buffer.from(await Bun.file("src/db/seed/catalog/personas/default/default.png").arrayBuffer());
      const legacyExport = {
        ...exported.data,
        data: { ...exported.data.data, natural_nudge_idle_nudges: LEGACY_CARD_NUDGES },
      };
      const payloads = [
        JSON.parse(JSON.stringify(legacyExport)),
        extractMetadataFromPNG(embedMetadataInPNG(png, legacyExport)),
      ];
      for (const payload of payloads) {
        const validated = presetRepository.validatePresetFile(payload);
        if (!validated.valid || !validated.data) throw new Error("Invalid portable idle nudges");
        expect(validated.data.natural_nudge_idle_nudges).toEqual(CARD_NUDGES);

        const result = await presetRepository.importPresetData(FIXTURE_IDS.serverDiscId, validated.data);
        expect(result.success).toBe(true);
        const config = (await naturalNudgeRepository.loadPersonaConfigs([refs.personaId])).get(refs.personaId);
        expect(config).toMatchObject({
          idle_nudges: CARD_NUDGES,
          disabled_idle_nudge_ids: [],
          idle_nudges_override: true,
        });
        expect(await naturalNudgeRepository.setPersonaIdleNudgeAvailability(refs.personaId, "tea_break", false)).toBe(
          "success",
        );
      }
    } finally {
      await testSql`DELETE FROM server_natural_nudge_custom_idle_nudges WHERE server_id = ${refs.serverId}`;
      await resetMainPersona(refs.personaId);
    }
  });

  it("replaces the previous character's authored definitions and availability on main import", async () => {
    try {
      await resetMainPersona(refs.personaId);
      expect(await naturalNudgeRepository.replacePersonaIdleNudges(refs.personaId, OTHER_CARD_NUDGES)).toBe("success");
      expect(await naturalNudgeRepository.setPersonaIdleNudgeAvailability(refs.personaId, "shelf_talk", false)).toBe(
        "success",
      );

      const imported = cardData("_rt_card_import_main", {
        persona_lineage_id: refs.personaLineageId,
        natural_nudge_idle_nudges: CARD_NUDGES,
      });
      const result = await presetRepository.importPresetData(FIXTURE_IDS.serverDiscId, imported);
      expect(result.success).toBe(true);
      if (result.success) expect(result.mainPersonaIsPointer).toBe(false);

      expect((await naturalNudgeRepository.loadPersonaConfigs([refs.personaId])).get(refs.personaId)).toMatchObject({
        idle_nudges: CARD_NUDGES,
        disabled_idle_nudge_ids: [],
        idle_nudges_override: true,
      });

      const reexported = await presetRepository.exportPresetData(FIXTURE_IDS.serverDiscId);
      if (!reexported.success) throw new Error("Missing export");
      expect(reexported.data.data.natural_nudge_idle_nudges).toEqual(CARD_NUDGES);

      const legacy = cardData("_rt_card_import_legacy", { persona_lineage_id: refs.personaLineageId });
      const legacyResult = await presetRepository.importPresetData(FIXTURE_IDS.serverDiscId, legacy);
      expect(legacyResult.success).toBe(true);
      expect((await naturalNudgeRepository.loadPersonaConfigs([refs.personaId])).get(refs.personaId)).toMatchObject({
        idle_nudges: [],
        disabled_idle_nudge_ids: [],
      });
    } finally {
      await resetMainPersona(refs.personaId);
    }
  });

  it("matches a seeded authored list semantically and treats an explicit empty or edited list as a customization", async () => {
    const presetName = "_rt_card_nudge_preset";
    const presetLineageId = 900_004;
    try {
      await resetMainPersona(refs.personaId);
      await insertCardPreset(presetName, presetLineageId, CARD_NUDGES);
      const baseCard = cardData("_rt_card_nudge_pointer", {
        persona_lineage_id: refs.personaLineageId,
        preset_lineage_id: presetLineageId,
      });

      const absent = await presetRepository.importPresetData(FIXTURE_IDS.serverDiscId, baseCard);
      expect(absent.success).toBe(true);
      if (absent.success) expect(absent.mainPersonaIsPointer).toBe(true);

      const exported = await presetRepository.exportPresetData(FIXTURE_IDS.serverDiscId);
      if (!exported.success) throw new Error("Missing export");
      expect(exported.data.data.natural_nudge_idle_nudges).toEqual(CARD_NUDGES);
      expect(
        await testSql`SELECT 1 FROM persona_natural_nudge_configs WHERE persona_id = ${refs.personaId}`,
      ).toHaveLength(0);
      const [pointerRow] = await testSql`
        SELECT is_pointer FROM personas WHERE persona_id = ${refs.personaId}
      `;
      expect(pointerRow.is_pointer).toBe(true);

      const reorderedList = CARD_NUDGES.map((nudge) => ({
        recommended_tools: nudge.recommended_tools,
        prerequisites: nudge.prerequisites,
        agenda_hint: nudge.agenda_hint,
        brief: nudge.brief,
        title: nudge.title,
        category: nudge.category,
        id: nudge.id,
      }));
      const equivalent = await presetRepository.importPresetData(FIXTURE_IDS.serverDiscId, {
        ...baseCard,
        natural_nudge_idle_nudges: reorderedList,
      });
      expect(equivalent.success).toBe(true);
      if (equivalent.success) expect(equivalent.mainPersonaIsPointer).toBe(true);

      const editedList = [{ ...CARD_NUDGES[0], title: "Edited title" }, CARD_NUDGES[1]];
      const edited = await presetRepository.importPresetData(FIXTURE_IDS.serverDiscId, {
        ...baseCard,
        natural_nudge_idle_nudges: editedList,
      });
      expect(edited.success).toBe(true);
      if (edited.success) expect(edited.mainPersonaIsPointer).toBe(false);
      expect((await naturalNudgeRepository.loadPersonaConfigs([refs.personaId])).get(refs.personaId)).toMatchObject({
        idle_nudges: editedList,
        idle_nudges_override: true,
      });

      const empty = await presetRepository.importPresetData(FIXTURE_IDS.serverDiscId, {
        ...baseCard,
        natural_nudge_idle_nudges: [],
      });
      expect(empty.success).toBe(true);
      if (empty.success) expect(empty.mainPersonaIsPointer).toBe(false);
      expect((await naturalNudgeRepository.loadPersonaConfigs([refs.personaId])).get(refs.personaId)).toMatchObject({
        idle_nudges: [],
        idle_nudges_override: true,
      });
    } finally {
      await testSql`DELETE FROM persona_presets WHERE persona_preset_name = ${presetName}`;
      await resetMainPersona(refs.personaId);
    }
  });

  it("rejects malformed authored lists before writing on main and alter imports", async () => {
    const duplicateList = [CARD_NUDGES[0], { ...CARD_NUDGES[1], id: CARD_NUDGES[0].id }];
    try {
      await resetMainPersona(refs.personaId);
      expect(await naturalNudgeRepository.replacePersonaIdleNudges(refs.personaId, OTHER_CARD_NUDGES)).toBe("success");
      expect(await naturalNudgeRepository.setPersonaIdleNudgeAvailability(refs.personaId, "shelf_talk", false)).toBe(
        "success",
      );

      const malformedMain = cardData("_rt_malformed_main", {
        persona_lineage_id: refs.personaLineageId,
        natural_nudge_idle_nudges: duplicateList,
      });
      const rejectedMain = await presetRepository.importPresetData(FIXTURE_IDS.serverDiscId, malformedMain);
      expect(rejectedMain.success).toBe(false);
      if (!rejectedMain.success) expect(rejectedMain.error).toBe("commands.persona.import.error_invalid_format");

      const [mainRow] = await testSql`
        SELECT persona_nickname FROM personas WHERE persona_id = ${refs.personaId}
      `;
      expect(mainRow.persona_nickname).toBe("_rt_persona");
      expect((await naturalNudgeRepository.loadPersonaConfigs([refs.personaId])).get(refs.personaId)).toMatchObject({
        idle_nudges: OTHER_CARD_NUDGES,
        disabled_idle_nudge_ids: ["shelf_talk"],
      });

      const personasBefore = await testSql`SELECT persona_id FROM personas WHERE server_id = ${refs.serverId}`;
      const rejectedAlter = await importAlterPreset({
        client: {} as Client,
        guild: null,
        serverDiscId: FIXTURE_IDS.serverDiscId,
        presetData: cardData("_rt_malformed_alter", { natural_nudge_idle_nudges: duplicateList }),
        identityMode: "fork",
        avatarImageBuffer: null,
      });
      expect(rejectedAlter.ok).toBe(false);
      const personasAfter = await testSql`SELECT persona_id FROM personas WHERE server_id = ${refs.serverId}`;
      expect(personasAfter).toHaveLength(personasBefore.length);
    } finally {
      await resetMainPersona(refs.personaId);
    }
  });

  it("restores explicit definitions on alter import and leaves an old card without owned definitions", async () => {
    const createdPersonaIds: number[] = [];
    try {
      await resetMainPersona(refs.personaId);

      const imported = await importAlterPreset({
        client: {} as Client,
        guild: null,
        serverDiscId: FIXTURE_IDS.serverDiscId,
        presetData: cardData("_rt_alter_with_nudges", { natural_nudge_idle_nudges: LEGACY_CARD_NUDGES }),
        identityMode: "fork",
        avatarImageBuffer: null,
      });
      expect(imported.ok).toBe(true);
      if (!imported.ok) throw new Error("Alter import failed");
      createdPersonaIds.push(imported.personaId);
      expect(
        (await naturalNudgeRepository.loadPersonaConfigs([imported.personaId])).get(imported.personaId),
      ).toMatchObject({
        idle_nudges: CARD_NUDGES,
        disabled_idle_nudge_ids: [],
        idle_nudges_override: true,
      });
      const reexported = await presetRepository.exportPresetData(FIXTURE_IDS.serverDiscId, imported.personaId);
      if (!reexported.success) throw new Error("Missing alter export");
      expect(reexported.data.data.natural_nudge_idle_nudges).toEqual(CARD_NUDGES);

      const legacy = await importAlterPreset({
        client: {} as Client,
        guild: null,
        serverDiscId: FIXTURE_IDS.serverDiscId,
        presetData: cardData("_rt_alter_without_nudges", { trigger_words: ["_rt_alter_without_nudges"] }),
        identityMode: "fork",
        avatarImageBuffer: null,
      });
      expect(legacy.ok).toBe(true);
      if (!legacy.ok) throw new Error("Legacy alter import failed");
      createdPersonaIds.push(legacy.personaId);
      expect((await naturalNudgeRepository.loadPersonaConfigs([legacy.personaId])).get(legacy.personaId)).toMatchObject(
        {
          idle_nudges: [],
          disabled_idle_nudge_ids: [],
          idle_nudges_override: false,
        },
      );
    } finally {
      for (const personaId of createdPersonaIds) {
        await testSql`DELETE FROM personas WHERE persona_id = ${personaId}`;
      }
      await resetMainPersona(refs.personaId);
    }
  });

  it("refuses an alter import whose triggers all belong to the main persona without inserting it", async () => {
    await resetMainPersona(refs.personaId);
    const personasBefore = await testSql`SELECT persona_id FROM personas WHERE server_id = ${refs.serverId}`;
    const result = await importAlterPreset({
      client: {} as Client,
      guild: null,
      serverDiscId: FIXTURE_IDS.serverDiscId,
      presetData: cardData("_rt_alter_without_own_trigger", { trigger_words: ["_rt_trigger"] }),
      identityMode: "fork",
      avatarImageBuffer: null,
    });
    expect(result).toEqual({
      ok: false,
      reason: "no_triggers",
      taken: [{ trigger: "_rt_trigger", ownerNickname: "_rt_persona" }],
    });
    expect(await testSql`SELECT persona_id FROM personas WHERE server_id = ${refs.serverId}`).toHaveLength(
      personasBefore.length,
    );
  });
});
