import { humanizerSettingsFromDegree, pickHumanizerSettings } from "@/constants/humanizer";
import { getServerExportSchema } from "@/types/db/dataExport";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  configRepository,
  personaRepository,
  exportRepository,
  serverRepository,
  skillRepository,
  importRepository,
} from "@/utils/db/repositories";
import { updateMemberPermissions } from "@/utils/moderation/moderationOperations";
import { SERVER_MEMBER_PERMISSION_DEFINITIONS } from "@/utils/discord/memberPermissionsConfigMapping";
import { FIXTURE_IDS, cleanupFixtures, insertFixtures, type FixtureRefs } from "./setup/fixtures";
import { DB_TESTS_AVAILABLE, setupTestDb, testSql } from "./setup/testDb";

function normalizeJsonb(value: unknown): unknown {
  return typeof value === "string" ? JSON.parse(value) : value;
}

describe.skipIf(!DB_TESTS_AVAILABLE)("Config — regression", () => {
  let refs: FixtureRefs;

  beforeAll(async () => {
    await setupTestDb();
    refs = await insertFixtures(testSql);
  });

  afterAll(async () => {
    await cleanupFixtures(testSql);
  });

  it("loadTomoriState config has expected default values", async () => {
    const state = await personaRepository.loadState(FIXTURE_IDS.serverDiscId);
    expect(state?.config).not.toBeNull();
    expect(state?.config.message_fetch_limit).toBe(40);
    expect(state && pickHumanizerSettings(state.config)).toEqual(humanizerSettingsFromDegree(1));
    expect(state?.config.server_memteaching_enabled).toBe(false);
    expect(state?.config.persona_export_enabled).toBe(false);
    expect(state?.config.tool_use_enabled ?? true).toBe(true);
  });

  it("keeps an existing 80-message limit on upgrade until the setting is reset", async () => {
    const base = "../../../src/db/migrations/167_message_fetch_limit_default";
    const up = await Bun.file(new URL(`${base}.sql`, import.meta.url)).text();
    const down = await Bun.file(new URL(`${base}.down.sql`, import.meta.url)).text();
    await testSql.begin(async (tx) => {
      await tx.unsafe(down);
      const [before] = await tx`UPDATE server_chat_configs SET message_fetch_limit = DEFAULT
        WHERE server_id = ${refs.serverId} RETURNING message_fetch_limit`;
      expect(before.message_fetch_limit).toBe(80);
      await tx.unsafe(up);
      const [saved] = await tx`SELECT message_fetch_limit FROM server_chat_configs WHERE server_id = ${refs.serverId}`;
      expect(saved.message_fetch_limit).toBe(80);
      const [reset] = await tx`UPDATE server_chat_configs SET message_fetch_limit = DEFAULT
        WHERE server_id = ${refs.serverId} RETURNING message_fetch_limit`;
      expect(reset.message_fetch_limit).toBe(40);
    });
  });

  it("reads Motion Viewer changes from both configuration entry points and portable backups", async () => {
    const { serverDiscId } = FIXTURE_IDS;
    const defaults = {
      motion_viewer_enabled: true,
      motion_viewer_gif_mode: "individual" as const,
      motion_viewer_max_input_mb: null,
      motion_viewer_grid_resolution: 1280,
      motion_viewer_frames_per_grid: 9,
      motion_viewer_max_grids: 2,
    };
    const custom = {
      motion_viewer_enabled: false,
      motion_viewer_gif_mode: "grid" as const,
      motion_viewer_max_input_mb: 3,
      motion_viewer_grid_resolution: 768,
      motion_viewer_frames_per_grid: 7,
      motion_viewer_max_grids: 4,
    };
    expect((await personaRepository.loadState(serverDiscId))?.config).toMatchObject(defaults);
    try {
      const inherited = await exportRepository.exportWorkspaceConfig(serverDiscId);
      if (!inherited.success || inherited.data?.type !== "workspace_config")
        throw new Error("Expected workspace export");
      expect(inherited.data.data.capabilities).toMatchObject(defaults);
      const serverExport = await exportRepository.exportServerData(serverDiscId);
      if (!serverExport.success || serverExport.data?.type !== "server") throw new Error("Expected server export");
      expect(serverExport.data.data.config).toMatchObject(defaults);
      expect(await configRepository.updateCapabilitiesConfig(refs.serverId, custom)).toBe(true);
      expect((await personaRepository.loadState(serverDiscId))?.config).toMatchObject(custom);
      expect((await personaRepository.loadAllForServer(serverDiscId))[0]?.config).toMatchObject(custom);
      const portable = await exportRepository.exportWorkspaceConfig(serverDiscId);
      if (!portable.success || portable.data?.type !== "workspace_config") throw new Error("Expected workspace export");
      expect(portable.data.data.capabilities).toMatchObject(custom);
      if (!portable.data.data.capabilities) throw new Error("Missing capabilities in workspace export");
      const backupWithoutLimit = { capabilities: { ...portable.data.data.capabilities } };
      delete backupWithoutLimit.capabilities.motion_viewer_max_input_mb;
      expect((await importRepository.importWorkspaceConfig(serverDiscId, backupWithoutLimit)).success).toBe(true);
      expect((await personaRepository.loadState(serverDiscId))?.config).toMatchObject(custom);
      expect(await configRepository.updateCapabilitiesConfig(refs.serverId, defaults)).toBe(true);
      expect((await personaRepository.loadState(serverDiscId))?.config).toMatchObject(defaults);
      const backup = { ...portable.data, data: { capabilities: portable.data.data.capabilities } };
      expect((await importRepository.importWorkspaceConfig(serverDiscId, backup)).success).toBe(true);
      expect((await personaRepository.loadState(serverDiscId))?.config).toMatchObject(custom);
      const inheritedBackup = { ...inherited.data, data: { capabilities: inherited.data.data.capabilities } };
      expect((await importRepository.importWorkspaceConfig(serverDiscId, inheritedBackup)).success).toBe(true);
      expect((await personaRepository.loadAllForServer(serverDiscId))[0]?.config).toMatchObject(defaults);
    } finally {
      await configRepository.updateCapabilitiesConfig(refs.serverId, defaults);
    }
  });

  it("retires legacy persona teaching columns without changing the remaining member permissions", async () => {
    const base = "../../../src/db/migrations/141_retire_persona_teaching_permissions";
    const up = await Bun.file(new URL(`${base}.sql`, import.meta.url)).text();
    const down = await Bun.file(new URL(`${base}.down.sql`, import.meta.url)).text();
    await testSql.begin(async (tx) => {
      await tx.unsafe(down);
      await tx.unsafe(down);
      await tx`
        UPDATE server_member_permissions_configs
        SET attribute_memteaching_enabled = true, sampledialogue_memteaching_enabled = true
        WHERE server_id = ${refs.serverId}
      `;
      const [before] = await tx`SELECT server_memteaching_enabled, prompt_snapshot_enabled, persona_export_enabled
        FROM server_member_permissions_configs WHERE server_id = ${refs.serverId}`;
      await tx.unsafe(up);
      await tx.unsafe(up);
      const retired = await tx`
        SELECT column_name FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'server_member_permissions_configs'
          AND column_name IN ('attribute_memteaching_enabled', 'sampledialogue_memteaching_enabled')
      `;
      expect(retired).toHaveLength(0);
      const [after] = await tx`SELECT server_memteaching_enabled, prompt_snapshot_enabled, persona_export_enabled
        FROM server_member_permissions_configs WHERE server_id = ${refs.serverId}`;
      expect(after).toEqual(before);
    });
  });

  it("persists the persona export permission through moderation, both persona readers, and configuration backups", async () => {
    const state = await personaRepository.loadState(FIXTURE_IDS.serverDiscId);
    if (!state) throw new Error("Expected fixture persona");
    const selectedValues = SERVER_MEMBER_PERMISSION_DEFINITIONS.filter((def) => def.getState(state.config)).map(
      (def) => def.value,
    );
    try {
      expect(
        (
          await updateMemberPermissions({
            guildId: FIXTURE_IDS.serverDiscId,
            serverId: refs.serverId,
            currentState: state.config,
            selectedValues: [...selectedValues, "personaexport"],
          })
        ).status,
      ).toBe("success");
      expect((await personaRepository.loadState(FIXTURE_IDS.serverDiscId))?.config.persona_export_enabled).toBe(true);
      expect(
        (await personaRepository.loadAllForServer(FIXTURE_IDS.serverDiscId))[0]?.config.persona_export_enabled,
      ).toBe(true);
      const backup = await serverRepository.toExportShape(FIXTURE_IDS.serverDiscId);
      expect(backup?.member_permissions?.persona_export_enabled).toBe(true);
      const portable = await exportRepository.exportWorkspaceConfig(FIXTURE_IDS.serverDiscId);
      expect(portable.success).toBe(true);
      if (!portable.success || portable.data?.type !== "workspace_config")
        throw new Error("Expected configuration export");
      expect(portable.data.data.memory?.persona_export_enabled).toBe(true);
      expect(
        await configRepository.updateMemberPermissionsConfig(refs.serverId, { persona_export_enabled: false }),
      ).toBe(true);
      expect((await importRepository.importWorkspaceConfig(FIXTURE_IDS.serverDiscId, portable.data)).success).toBe(
        true,
      );
      expect((await personaRepository.loadState(FIXTURE_IDS.serverDiscId))?.config.persona_export_enabled).toBe(true);
      await configRepository.updateMemberPermissionsConfig(refs.serverId, { persona_export_enabled: false });
      if (!backup) throw new Error("Expected server backup");
      expect(await serverRepository.fromExportShape(FIXTURE_IDS.serverDiscId, backup)).toBe(true);
      expect((await personaRepository.loadState(FIXTURE_IDS.serverDiscId))?.config.persona_export_enabled).toBe(true);
    } finally {
      await configRepository.updateMemberPermissionsConfig(refs.serverId, { persona_export_enabled: false });
    }
  });

  it("preserves independent reply reaction settings through the workspace export and import", async () => {
    const off = { fast_regeneration_retry_enabled: false, fast_regeneration_continue_enabled: false };
    const retryOnly = { ...off, fast_regeneration_retry_enabled: true };
    const continueOnly = { ...off, fast_regeneration_continue_enabled: true };
    const { serverDiscId } = FIXTURE_IDS;
    expect((await personaRepository.loadState(serverDiscId))?.config).toMatchObject(off);
    try {
      expect(await configRepository.updateTriggerBehaviorConfig(refs.serverId, retryOnly)).toBe(true);
      expect((await personaRepository.loadState(serverDiscId))?.config).toMatchObject(retryOnly);
      expect((await personaRepository.loadAllForServer(serverDiscId))[0]?.config).toMatchObject(retryOnly);
      const portable = await exportRepository.exportWorkspaceConfig(serverDiscId);
      if (!portable.success || portable.data?.type !== "workspace_config") throw new Error("Expected workspace export");
      expect(portable.data.data.triggers).toMatchObject(retryOnly);
      expect(await configRepository.updateTriggerBehaviorConfig(refs.serverId, continueOnly)).toBe(true);
      expect((await importRepository.importWorkspaceConfig(serverDiscId, portable.data)).success).toBe(true);
      expect((await personaRepository.loadState(serverDiscId))?.config).toMatchObject(retryOnly);
    } finally {
      await configRepository.updateTriggerBehaviorConfig(refs.serverId, off);
    }
  });

  it("defaults new server member memory management rows to opt-in", async () => {
    const [column] = await testSql<Array<{ column_default: string | null }>>`
      SELECT column_default
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'server_member_permissions_configs'
        AND column_name = 'server_memteaching_enabled'
    `;

    expect(column?.column_default?.toLowerCase()).toContain("false");
  });

  it("updateTomoriConfig mutates a config field by server ID", async () => {
    const result = await configRepository.updateChatConfig(refs.serverId, humanizerSettingsFromDegree(3));
    expect(result).toBe(true);
  });

  it("loadTomoriState reflects the config mutation", async () => {
    const state = await personaRepository.loadState(FIXTURE_IDS.serverDiscId);
    expect(state && pickHumanizerSettings(state.config)).toEqual(humanizerSettingsFromDegree(3));
  });

  it("updateChannelScopeConfig persists TEXT[] channel ids without array-literal corruption", async () => {
    const result = await configRepository.updateChannelScopeConfig(refs.serverId, {
      rp_channel_ids: ["_rt_rp_1", "_rt_rp_2"],
      private_channel_ids: ["_rt_private_1"],
      crosschannel_blocklist_ids: ["_rt_blocked_1"],
    });
    expect(result).toBe(true);

    const [row] = await testSql<
      Array<{ rp_channel_ids: string[]; private_channel_ids: string[]; crosschannel_blocklist_ids: string[] }>
    >`
      SELECT rp_channel_ids, private_channel_ids, crosschannel_blocklist_ids
      FROM server_channel_scope_configs
      WHERE server_id = ${refs.serverId}
    `;

    expect(row.rp_channel_ids).toEqual(["_rt_rp_1", "_rt_rp_2"]);
    expect(row.private_channel_ids).toEqual(["_rt_private_1"]);
    expect(row.crosschannel_blocklist_ids).toEqual(["_rt_blocked_1"]);
  });

  it("round-trips voice stage selections and speaker windows through backups and both public exports", async () => {
    const [llm] = await testSql`SELECT llm_id FROM llms WHERE NOT is_deprecated ORDER BY llm_id LIMIT 1`;
    const [stt] = await testSql`
      INSERT INTO custom_endpoint_connections (server_id, label, capability, api_style, endpoint_url)
      VALUES (${refs.serverId}, '_rt_voice_stt', 'transcription', 'openai-compatible-transcription', 'http://127.0.0.1:9')
      RETURNING connection_id
    `;
    const [tts] = await testSql`
      INSERT INTO custom_endpoint_connections (server_id, label, capability, api_style, endpoint_url)
      VALUES (${refs.serverId}, '_rt_voice_tts', 'speech', 'openai-compatible-tts', 'http://127.0.0.1:9')
      RETURNING connection_id
    `;
    const selection = {
      voice_llm_id: llm.llm_id as number,
      voice_stt_connection_id: stt.connection_id as number,
      voice_tts_connection_id: tts.connection_id as number,
      voice_reply_speaker_turns: 12,
    };
    const cleared = {
      voice_llm_id: null,
      voice_stt_connection_id: null,
      voice_tts_connection_id: null,
      voice_reply_speaker_turns: 6,
    };
    try {
      expect(await configRepository.updateSpeechConfig(refs.serverId, selection)).toBe(true);
      expect((await personaRepository.loadState(FIXTURE_IDS.serverDiscId))?.config).toMatchObject(selection);
      const personas = await personaRepository.loadAllForServer(FIXTURE_IDS.serverDiscId);
      expect(personas.find(({ persona_id }) => persona_id === refs.personaId)?.config).toMatchObject(selection);
      const backup = await configRepository.toExportShape(FIXTURE_IDS.serverDiscId);
      expect(backup?.speech).toMatchObject(selection);
      if (!backup?.speech) throw new Error("Expected configuration backup");
      expect(await configRepository.updateSpeechConfig(refs.serverId, cleared)).toBe(true);
      expect(await configRepository.fromExportShape(FIXTURE_IDS.serverDiscId, backup)).toBe(true);
      expect(await configRepository.getSpeechConfig(refs.serverId)).toMatchObject(selection);

      const portable = await exportRepository.exportWorkspaceConfig(FIXTURE_IDS.serverDiscId);
      if (!portable.success || portable.data?.type !== "workspace_config")
        throw new Error("Expected configuration export");
      expect(portable.data.data.speech).toMatchObject(selection);
      expect(await configRepository.updateSpeechConfig(refs.serverId, cleared)).toBe(true);
      expect(
        (await importRepository.importWorkspaceConfig(FIXTURE_IDS.serverDiscId, portable.data, ["speech"])).success,
      ).toBe(true);
      expect(await configRepository.getSpeechConfig(refs.serverId)).toMatchObject(selection);

      const full = await exportRepository.exportServerData(FIXTURE_IDS.serverDiscId, refs.personaId);
      if (!full.success || full.data?.type !== "server") throw new Error("Expected full server export");
      expect(full.data.data.config).toMatchObject(selection);
      expect(await configRepository.updateSpeechConfig(refs.serverId, cleared)).toBe(true);
      expect((await importRepository.importServerData(FIXTURE_IDS.serverDiscId, full.data.data)).success).toBe(true);
      expect(await configRepository.getSpeechConfig(refs.serverId)).toMatchObject(selection);

      const olderSpeech = { ...backup.speech };
      delete olderSpeech.voice_llm_id;
      delete olderSpeech.voice_stt_connection_id;
      delete olderSpeech.voice_tts_connection_id;
      delete olderSpeech.voice_reply_speaker_turns;
      expect(await configRepository.fromExportShape(FIXTURE_IDS.serverDiscId, { ...backup, speech: olderSpeech })).toBe(
        true,
      );
      expect(await configRepository.getSpeechConfig(refs.serverId)).toMatchObject(cleared);
    } finally {
      await configRepository.updateSpeechConfig(refs.serverId, cleared);
      await testSql`DELETE FROM custom_endpoint_connections WHERE connection_id IN (${stt.connection_id}, ${tts.connection_id})`;
    }
  });

  it("exports portable skills and replaces them only when their section is selected", async () => {
    const { serverId } = refs;
    const { serverDiscId } = FIXTURE_IDS;
    const entries = [
      { name: "Scene", purpose: "", prompt: "Continue the scene.\n{input}" },
      { name: "Hint", purpose: "When asked for a hint", prompt: "Suggest one next step." },
    ];
    await testSql.begin((tx) => skillRepository.replace(serverId, entries, tx));
    const exported = await exportRepository.exportWorkspaceConfig(serverDiscId);
    if (!exported.success || exported.data?.type !== "workspace_config") throw new Error("Expected workspace export");
    expect(exported.data.data.skills).toEqual({ entries });

    const localOnly = { name: "Local", purpose: "", prompt: "Tell a local story." };
    await testSql.begin((tx) => skillRepository.replace(serverId, [localOnly], tx));
    const before = await skillRepository.list(serverId);
    expect((await importRepository.importWorkspaceConfig(serverDiscId, exported.data, ["access"])).success).toBe(true);
    const invalid = { skills: { entries: [entries[0], { ...entries[0], name: "SCENE" }] } };
    expect((await importRepository.importWorkspaceConfig(serverDiscId, invalid, ["skills"])).success).toBe(false);
    expect(await skillRepository.list(serverId)).toEqual(before);
    expect((await importRepository.importWorkspaceConfig(serverDiscId, exported.data, ["skills"])).success).toBe(true);
    const restored = await skillRepository.list(serverId);
    expect(restored.map(({ name, purpose, prompt }) => ({ name, purpose, prompt }))).toEqual(entries);
    expect(
      (await importRepository.importWorkspaceConfig(serverDiscId, { skills: { entries: [] } }, ["skills"])).success,
    ).toBe(true);
    expect(await skillRepository.list(serverId)).toBeEmpty();
  });

  it("preserves style snippets through media transfer and refuses stale replacements", async () => {
    const styles = [
      { name: "Rainy Afternoon", purpose: "Nostalgic scenes", prompt: "soft, {muted colors}\nWatercolor." },
      { name: "Dusk", purpose: "Twilight", prompt: "soft light", isDefault: true as const },
    ];
    const serverId = refs.serverId;
    expect(await configRepository.loadImageStyleSnippets(serverId)).toEqual([]);
    expect(await configRepository.replaceImageStyleSnippets(serverId, [], styles)).toBe("success");
    expect(await configRepository.replaceImageStyleSnippets(serverId, [], [])).toBe("stale");
    expect(await configRepository.loadImageStyleSnippets(serverId)).toEqual(styles);
    const exported = await exportRepository.exportWorkspaceConfig(FIXTURE_IDS.serverDiscId);
    if (!exported.success || exported.data?.type !== "workspace_config")
      throw new Error("Expected configuration export");
    expect(exported.data.data.media?.image_style_snippets).toEqual(styles);
    for (const invalid of [
      [...styles, { ...styles[0], name: "rainy afternoon" }],
      styles.map((style) => ({ ...style, isDefault: true as const })),
      [{ ...styles[0], purpose: `sk-${"x".repeat(32)}` }],
    ]) {
      const result = await importRepository.importWorkspaceConfig(FIXTURE_IDS.serverDiscId, {
        media: { image_style_snippets: invalid },
      });
      expect(result.success).toBe(false);
    }
    expect(await configRepository.replaceImageStyleSnippets(serverId, styles, [])).toBe("success");
    expect(
      (await importRepository.importWorkspaceConfig(FIXTURE_IDS.serverDiscId, exported.data, ["media"])).success,
    ).toBe(true);
    const [stored] =
      await testSql`SELECT jsonb_typeof(image_style_snippets) AS kind FROM server_novelai_imagegen_configs WHERE server_id = ${serverId}`;
    expect(stored.kind).toBe("array");
    expect(await configRepository.loadImageStyleSnippets(serverId)).toEqual(styles);
    const combined = await exportRepository.exportServerData(FIXTURE_IDS.serverDiscId, refs.personaId);
    const { data } = getServerExportSchema().parse(combined.data);
    expect(data.config.image_style_snippets).toEqual(styles);
    expect(await configRepository.replaceImageStyleSnippets(serverId, styles, [])).toBe("success");
    expect((await importRepository.importServerData(FIXTURE_IDS.serverDiscId, data, refs.personaId)).success).toBe(
      true,
    );
    expect(await configRepository.replaceImageStyleSnippets(serverId, styles, [])).toBe("success");
  });

  it("split config updates persist TEXT[] and JSONB array fields with explicit casts", async () => {
    const [chatUpdated, modelUpdated, naiUpdated] = await Promise.all([
      configRepository.updateChatConfig(refs.serverId, {
        llm_stop_strings: ["_rt_stop"],
        fallback_model_refs: [{ type: "llm", id: 1 }],
      }),
      configRepository.updateModelConfig(refs.serverId, {
        llm_disabled_params: ["temperature"],
        fallback_llm_ids: [1, 2],
      }),
      configRepository.updateNovelaiImagegenConfig(refs.serverId, {
        image_default_positive_tags: ["_rt_style"],
        image_default_negative_tags: ["_rt_negative"],
      }),
    ]);

    expect(chatUpdated).toBe(true);
    expect(modelUpdated).toBe(true);
    expect(naiUpdated).toBe(true);

    const [row] = await testSql<
      Array<{
        llm_stop_strings: string[];
        fallback_model_refs: unknown;
        llm_disabled_params: string[];
        fallback_llm_ids: unknown;
        image_default_positive_tags: string[];
        image_default_negative_tags: string[];
      }>
    >`
      SELECT
        scc.llm_stop_strings,
        scc.fallback_model_refs,
        smc.llm_disabled_params,
        smc.fallback_llm_ids,
        snaic.image_default_positive_tags,
        snaic.image_default_negative_tags
      FROM server_chat_configs scc
      JOIN server_model_configs smc USING (server_id)
      JOIN server_novelai_imagegen_configs snaic USING (server_id)
      WHERE scc.server_id = ${refs.serverId}
    `;

    expect(row.llm_stop_strings).toEqual(["_rt_stop"]);
    expect(normalizeJsonb(row.fallback_model_refs)).toEqual([{ type: "llm", id: 1 }]);
    expect(row.llm_disabled_params).toEqual(["temperature"]);
    expect(normalizeJsonb(row.fallback_llm_ids)).toEqual([1, 2]);
    expect(row.image_default_positive_tags).toEqual(["_rt_style"]);
    expect(row.image_default_negative_tags).toEqual(["_rt_negative"]);
  });

  it("updateCapabilitiesAndMemberPermissionsConfig writes each column to its owning split table", async () => {
    const result = await configRepository.updateCapabilitiesAndMemberPermissionsConfig(refs.serverId, {
      memberPermissions: {
        personal_memories_enabled: false,
        self_teaching_enabled: false,
      },
      capabilities: {
        imagegen_enabled: false,
      },
    });
    expect(result).toBe(true);

    const [row] = await testSql<
      Array<{
        personal_memories_enabled: boolean;
        self_teaching_enabled: boolean;
        imagegen_enabled: boolean;
      }>
    >`
      SELECT
        smpc.personal_memories_enabled,
        smpc.self_teaching_enabled,
        scc.imagegen_enabled
      FROM server_member_permissions_configs smpc
      JOIN server_capabilities_configs scc USING (server_id)
      WHERE smpc.server_id = ${refs.serverId}
    `;

    expect(row.personal_memories_enabled).toBe(false);
    expect(row.self_teaching_enabled).toBe(false);
    expect(row.imagegen_enabled).toBe(false);
  });

  it("updateTomoriConfig returns null for unknown server", async () => {
    const result = await configRepository.updateChatConfig(999_999_999, humanizerSettingsFromDegree(1));
    expect(result).toBe(false);
  });
});
