import { type HumanizerSettings, humanizerSettingsFromDegree } from "@/constants/humanizer";
import { SETUP_FEATURES, type SetupFeature } from "@/types/db/schema";
import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test";
import type { Guild } from "discord.js";
import { configRepository } from "@/utils/db/repositories/ConfigRepository";
import { SERVER_SINGLETON_RESET_TABLES } from "@/utils/db/repositories/ResetRepository";
import { serverRepository } from "@/utils/db/repositories/ServerRepository";
import { skillRepository } from "@/utils/db/repositories/SkillRepository";
import { getStarterSkills } from "@/utils/skills/starterSkills";
import { initializeLocalizer } from "@/utils/text/localizer";
import * as cacheStore from "@/utils/cache/tomoriStateCacheStore";
import { encryptApiKey } from "@/utils/security/crypto";
import { cleanupFixtures, insertFixtures } from "./setup/fixtures";
import { DB_TESTS_AVAILABLE, executeTestSqlFile, setupTestDb, testSql } from "./setup/testDb";

const CATALOG_SERVER_ID = "_rt_setup_catalog_001";
const OPENROUTER_SERVER_ID = "_rt_setup_openrouter_001";
const BYOK_SERVER_ID = "_rt_setup_byok_001";
const CUSTOM_SERVER_ID = "_rt_setup_custom_001";
const PROMPT_SERVER_ID = "_rt_setup_prompt_001";
const ORPHAN_SERVER_ID = "_rt_setup_orphan_001";
const ROLLBACK_SERVER_ID = "_rt_setup_rollback_001";
const CACHE_SERVER_ID = "_rt_setup_cache_001";
const SKILL_SERVER_ID = "_rt_setup_skills_001";
const SKILL_DM_ID = "_rt_setup_skills_dm_001";
const NUKE_SERVER_ID = "_rt_setup_nuke_001";
const FEATURE_SERVER_IDS = ["_rt_setup_features_all", "_rt_setup_features_none", "_rt_setup_features_bundles"];

describe.skipIf(!DB_TESTS_AVAILABLE)("Server setup transaction regression", () => {
  let presetId = 1;
  let catalogProvider = "openai";

  beforeAll(async () => {
    await setupTestDb();
    await insertFixtures(testSql);

    const presetRows = await testSql<Array<{ persona_preset_id: number }>>`
      SELECT persona_preset_id FROM persona_presets ORDER BY persona_preset_id ASC LIMIT 1
    `;
    if (presetRows[0]) {
      presetId = presetRows[0].persona_preset_id;
    }

    const llmRows = await testSql<Array<{ llm_provider: string }>>`
      SELECT llm_provider FROM llms WHERE is_default = true AND is_deprecated = false ORDER BY llm_id ASC LIMIT 1
    `;
    if (llmRows[0]) {
      catalogProvider = llmRows[0].llm_provider;
    }
  });

  afterAll(async () => {
    await testSql`
      DELETE FROM servers
      WHERE server_disc_id IN (
        ${CATALOG_SERVER_ID},
        ${OPENROUTER_SERVER_ID},
        ${BYOK_SERVER_ID},
        ${CUSTOM_SERVER_ID},
        ${PROMPT_SERVER_ID},
        ${ORPHAN_SERVER_ID},
        ${ROLLBACK_SERVER_ID},
        ${CACHE_SERVER_ID},
        ${SKILL_SERVER_ID},
        ${SKILL_DM_ID},
        ${NUKE_SERVER_ID}
        , ${FEATURE_SERVER_IDS[0]}, ${FEATURE_SERVER_IDS[1]}, ${FEATURE_SERVER_IDS[2]}
      )
    `;
    await cleanupFixtures(testSql);
  });

  it("seeds editable manual skills only in guilds and preserves edits through migration", async () => {
    await initializeLocalizer();
    const guild = { emojis: { cache: new Map() }, stickers: { cache: new Map() } } as unknown as Guild;
    const config = {
      presetId,
      tomoriName: "Juno",
      timezoneOffset: 0,
      humanizer: 1,
      features: [],
      locale: "en-US",
      registrationLocale: "en-US",
      providerAccess: { mode: "user-byok" as const },
    };
    await serverRepository.setup(guild, { ...config, serverId: SKILL_SERVER_ID });
    await serverRepository.setup(null, { ...config, serverId: SKILL_DM_ID });
    const serverId = await serverRepository.loadServerIdByDiscId(SKILL_SERVER_ID);
    const dmId = await serverRepository.loadServerIdByDiscId(SKILL_DM_ID);
    if (serverId === null || dmId === null) throw new Error("Missing setup fixture");
    expect(await skillRepository.list(dmId)).toBeEmpty();
    const starters = await skillRepository.list(serverId);
    expect(starters.map(({ name, purpose, prompt }) => ({ name, purpose, prompt }))).toEqual(
      getStarterSkills(config.locale),
    );
    expect(await skillRepository.options(serverId)).toBeEmpty();

    await skillRepository.remove(serverId, starters);
    expect(await skillRepository.list(serverId)).toBeEmpty();
    const migration = "src/db/migrations/160_server_skills.sql";
    await executeTestSqlFile(migration);
    const upgraded = await skillRepository.list(serverId);
    expect(upgraded.length).toBeGreaterThan(0);
    expect(await skillRepository.options(serverId)).toBeEmpty();
    expect(await skillRepository.list(dmId)).toBeEmpty();
    const [first, ...rest] = upgraded;
    const edited = { name: "Guide", purpose: "", prompt: "Offer a hint." };
    expect(await skillRepository.edit(serverId, first, edited)).toBe("success");
    await skillRepository.remove(serverId, rest);
    await executeTestSqlFile("src/db/migrations/160_server_skills.down.sql");
    await executeTestSqlFile(migration);
    expect(await skillRepository.list(serverId)).toEqual([{ ...edited, skill_id: first.skill_id }]);
    expect(await serverRepository.nukeServer(serverId, SKILL_SERVER_ID, { preservePersonas: true })).toBe(true);
    expect(await skillRepository.list(serverId)).toBeEmpty();
  });

  it("persists selected setup features and both bundles without changing web search", async () => {
    const disabled = {
      emoji_usage_enabled: false,
      sticker_usage_enabled: false,
      conditioning_interactions_enabled: false,
      danbooru_enabled: false,
      dice_rolling_enabled: false,
      manage_message_enabled: false,
      thread_creation_enabled: false,
      user_blocking_enabled: false,
      user_info_updates_enabled: false,
      short_term_memory_enabled: false,
      response_drafting_enabled: false,
      idle_nudges_enabled: false,
      active_nudges_enabled: false,
    };
    const cases: Array<{ features: SetupFeature[]; expected: Record<string, boolean> }> = [
      { features: [...SETUP_FEATURES], expected: Object.fromEntries(Object.keys(disabled).map((key) => [key, true])) },
      { features: [], expected: disabled },
      {
        features: ["expressions", "self_message_management"],
        expected: {
          ...disabled,
          emoji_usage_enabled: true,
          sticker_usage_enabled: true,
          manage_message_enabled: true,
          thread_creation_enabled: true,
        },
      },
    ];
    for (const [index, { features, expected }] of cases.entries()) {
      const serverId = FEATURE_SERVER_IDS[index];
      await serverRepository.setup(null, {
        serverId,
        presetId,
        humanizer: 1,
        tomoriName: "FeaturePersona",
        timezoneOffset: 0,
        features,
        locale: "en-US",
        registrationLocale: "en-US",
        providerAccess: { mode: "user-byok" },
      });
      const [saved] = await testSql<Array<Record<string, boolean>>>`
        SELECT c.emoji_usage_enabled, c.sticker_usage_enabled, c.conditioning_interactions_enabled,
          c.danbooru_enabled, c.dice_rolling_enabled, c.manage_message_enabled, c.thread_creation_enabled,
          c.user_blocking_enabled, c.user_info_updates_enabled, c.short_term_memory_enabled,
          c.response_drafting_enabled,
          c.web_search_enabled, n.idle_nudges_enabled, n.active_nudges_enabled
        FROM server_capabilities_configs c
        JOIN servers s USING (server_id)
        JOIN server_natural_nudge_configs n USING (server_id)
        WHERE s.server_disc_id = ${serverId}
      `;
      expect(saved).toEqual({ ...expected, web_search_enabled: true });
    }
  });

  it("sets up a workspace in catalog mode with default models and saved provider config", async () => {
    const { encrypted, version } = await encryptApiKey("test-catalog-key");

    await serverRepository.setup(null, {
      serverId: CATALOG_SERVER_ID,
      presetId,
      humanizer: 1,
      tomoriName: "TomoriCatalog",
      timezoneOffset: 0,
      features: [...SETUP_FEATURES],
      locale: "en-US",
      registrationLocale: "en-US",
      providerAccess: {
        mode: "catalog",
        provider: catalogProvider,
        encryptedApiKey: encrypted,
        keyVersion: version,
      },
      systemPrompt: null,
    });

    const [modelConfig] = await testSql<Array<{ llm_id: number | null; api_key: Buffer | null }>>`
      SELECT mc.llm_id, mc.api_key
      FROM server_model_configs mc
      JOIN servers s ON s.server_id = mc.server_id
      WHERE s.server_disc_id = ${CATALOG_SERVER_ID}
    `;
    expect(modelConfig).toBeDefined();
    expect(modelConfig.llm_id).toBeGreaterThan(0);
    expect(modelConfig.api_key).not.toBeNull();

    const [byokConfig] = await testSql<Array<{ user_byok_mode: boolean }>>`
      SELECT bc.user_byok_mode
      FROM server_byok_configs bc
      JOIN servers s ON s.server_id = bc.server_id
      WHERE s.server_disc_id = ${CATALOG_SERVER_ID}
    `;
    expect(byokConfig.user_byok_mode).toBe(false);

    const [noticeConfig] = await testSql<Array<{ tool_notice_hidden_keys: string[] }>>`
      SELECT nec.tool_notice_hidden_keys
      FROM server_notice_embeds_configs nec
      JOIN servers s ON s.server_id = nec.server_id
      WHERE s.server_disc_id = ${CATALOG_SERVER_ID}
    `;
    expect(noticeConfig.tool_notice_hidden_keys).toEqual(["image_analysis"]);

    const [savedConfig] = await testSql<Array<{ provider: string; llm_id: number | null }>>`
      SELECT spc.provider, spc.llm_id
      FROM saved_provider_configs spc
      JOIN servers s ON s.server_id = spc.server_id
      WHERE s.server_disc_id = ${CATALOG_SERVER_ID} AND spc.provider = ${catalogProvider}
    `;
    expect(savedConfig).toBeDefined();
    expect(savedConfig.llm_id).toBe(modelConfig.llm_id);
  });

  it("initializes OpenRouter text and vision selections in active and saved configuration", async () => {
    const { encrypted, version } = await encryptApiKey("test-openrouter-key");
    await serverRepository.setup(null, {
      serverId: OPENROUTER_SERVER_ID,
      presetId,
      humanizer: 1,
      tomoriName: "Mirri",
      timezoneOffset: 0,
      features: [...SETUP_FEATURES],
      locale: "en-US",
      registrationLocale: "en-US",
      providerAccess: {
        mode: "catalog",
        provider: "openrouter",
        encryptedApiKey: encrypted,
        keyVersion: version,
      },
    });
    const [selection] = await testSql`
      SELECT text_model.llm_codename AS text_model, vision_model.llm_codename AS vision_model,
        mc.llm_id = spc.llm_id AS same_text, mc.vision_llm_id = spc.vision_llm_id AS same_vision
      FROM servers s JOIN server_model_configs mc USING (server_id)
      JOIN saved_provider_configs spc ON spc.server_id = s.server_id AND spc.provider = 'openrouter'
      JOIN llms text_model ON text_model.llm_id = mc.llm_id
      JOIN llms vision_model ON vision_model.llm_id = mc.vision_llm_id
      WHERE s.server_disc_id = ${OPENROUTER_SERVER_ID}
    `;
    expect(selection).toEqual({
      text_model: "~deepseek/deepseek-flash-latest",
      vision_model: "google/gemini-3.1-flash-lite",
      same_text: true,
      same_vision: true,
    });
  });

  it("sets up a user-byok workspace with a quarter-hour timezone and no server provider rows", async () => {
    await serverRepository.setup(null, {
      serverId: BYOK_SERVER_ID,
      presetId,
      humanizer: 1,
      tomoriName: "TomoriByok",
      timezoneOffset: 5.75,
      features: [...SETUP_FEATURES],
      locale: "en-US",
      registrationLocale: "en-US",
      providerAccess: {
        mode: "user-byok",
      },
      systemPrompt: null,
    });

    const [byokConfig] = await testSql<Array<{ user_byok_mode: boolean; timezone_offset: number }>>`
      SELECT bc.user_byok_mode, cc.timezone_offset
      FROM server_byok_configs bc
      JOIN servers s ON s.server_id = bc.server_id
      JOIN server_chat_configs cc ON cc.server_id = s.server_id
      WHERE s.server_disc_id = ${BYOK_SERVER_ID}
    `;
    expect(byokConfig.user_byok_mode).toBe(true);
    expect(byokConfig.timezone_offset).toBe(5.75);

    const [modelConfig] = await testSql<Array<{ llm_id: number | null; api_key: Buffer | null }>>`
      SELECT mc.llm_id, mc.api_key
      FROM server_model_configs mc
      JOIN servers s ON s.server_id = mc.server_id
      WHERE s.server_disc_id = ${BYOK_SERVER_ID}
    `;
    expect(modelConfig.llm_id).toBeNull();
    expect(modelConfig.api_key).toBeNull();

    const savedRows = await testSql<Array<{ provider: string }>>`
      SELECT spc.provider
      FROM saved_provider_configs spc
      JOIN servers s ON s.server_id = spc.server_id
      WHERE s.server_disc_id = ${BYOK_SERVER_ID}
    `;
    expect(savedRows.length).toBe(0);
  });

  it("sets up a workspace in custom-endpoint mode with connection, synthetic model, and scoped registration", async () => {
    await serverRepository.setup(null, {
      serverId: CUSTOM_SERVER_ID,
      presetId,
      humanizer: 2,
      tomoriName: "TomoriCustom",
      timezoneOffset: 1,
      features: [...SETUP_FEATURES],
      locale: "en-US",
      registrationLocale: "en-US",
      providerAccess: {
        mode: "custom-endpoint",
        connection: {
          label: "_rt_custom_ep",
          apiStyle: "openai-compatible",
          endpointUrl: "http://localhost:11434/v1",
          encryptedAuthToken: null,
          keyVersion: 1,
        },
        textModel: {
          modelCode: "llama-3.3-70b",
          numCtx: 8192,
          capabilities: ["tools", "vision", "assistant_prefill", "verbatim_tool_calling"],
        },
      },
      systemPrompt: null,
    });

    const [conn] = await testSql<Array<{ connection_id: number; endpoint_url: string }>>`
      SELECT cec.connection_id, cec.endpoint_url
      FROM custom_endpoint_connections cec
      JOIN servers s ON s.server_id = cec.server_id
      WHERE s.server_disc_id = ${CUSTOM_SERVER_ID}
    `;
    expect(conn).toBeDefined();
    expect(conn.endpoint_url).toBe("http://localhost:11434/v1");

    const customProvider = `custom:${conn.connection_id}`;
    const [syntheticModel] = await testSql<
      Array<{
        llm_id: number;
        has_tools: boolean;
        sees_images: boolean;
        supports_assistant_prefill: boolean;
        verbatim_tool_calling: boolean;
      }>
    >`
      SELECT llm_id, has_tools, sees_images, supports_assistant_prefill, verbatim_tool_calling
      FROM llms
      WHERE llm_provider = ${customProvider} AND llm_codename = 'llama-3.3-70b'
    `;
    expect(syntheticModel).toBeDefined();
    expect(syntheticModel.has_tools).toBe(true);
    expect(syntheticModel.sees_images).toBe(true);
    expect(syntheticModel.supports_assistant_prefill).toBe(true);
    expect(syntheticModel.verbatim_tool_calling).toBe(true);

    const [scopedReg] = await testSql<Array<{ scoped_model_registration_id: number }>>`
      SELECT smr.scoped_model_registration_id
      FROM scoped_model_registrations smr
      JOIN servers s ON s.server_id = smr.server_id
      WHERE s.server_disc_id = ${CUSTOM_SERVER_ID} AND smr.llm_id = ${syntheticModel.llm_id}
    `;
    expect(scopedReg).toBeDefined();

    const [ep] = await testSql<
      Array<{
        model_ref_id: number | null;
        num_ctx: number | null;
        supports_assistant_prefill: boolean;
        verbatim_tool_calling: boolean;
      }>
    >`
      SELECT ce.model_ref_id, ce.num_ctx, ce.supports_assistant_prefill, ce.verbatim_tool_calling
      FROM custom_endpoints ce
      WHERE ce.connection_id = ${conn.connection_id}
    `;
    expect(ep).toBeDefined();
    expect(ep.model_ref_id).toBe(syntheticModel.llm_id);
    expect(ep.num_ctx).toBe(8192);
    expect(ep.supports_assistant_prefill).toBe(true);
    expect(ep.verbatim_tool_calling).toBe(true);

    const [modelConfig] = await testSql<Array<{ llm_id: number | null; api_key: Buffer | null }>>`
      SELECT mc.llm_id, mc.api_key
      FROM server_model_configs mc
      JOIN servers s ON s.server_id = mc.server_id
      WHERE s.server_disc_id = ${CUSTOM_SERVER_ID}
    `;
    expect(modelConfig.llm_id).toBe(syntheticModel.llm_id);
    expect(modelConfig.api_key).not.toBeNull();

    const [chatConfig] = await testSql<Array<HumanizerSettings>>`
      SELECT cc.humanizer_streaming_enabled, cc.humanizer_pacing_enabled,
        cc.humanizer_sentence_split_enabled, cc.humanizer_lowercase_enabled, cc.humanizer_punctuation_split_enabled
      FROM server_chat_configs cc
      JOIN servers s ON s.server_id = cc.server_id
      WHERE s.server_disc_id = ${CUSTOM_SERVER_ID}
    `;
    expect({ ...chatConfig }).toEqual(humanizerSettingsFromDegree(2));
  });

  it("refuses a custom endpoint API style that lacks text capability", async () => {
    const call = serverRepository.setup(null, {
      serverId: "_rt_setup_invalid_style",
      presetId,
      humanizer: 1,
      tomoriName: "TomoriInvalid",
      timezoneOffset: 0,
      features: [...SETUP_FEATURES],
      locale: "en-US",
      registrationLocale: "en-US",
      providerAccess: {
        mode: "custom-endpoint",
        connection: {
          label: "_rt_invalid_ep",
          apiStyle: "comfyui",
          endpointUrl: "http://localhost:8188",
          encryptedAuthToken: null,
          keyVersion: 1,
        },
        textModel: {
          modelCode: "sd-checkpoint",
        },
      },
      systemPrompt: null,
    });

    await expect(call).rejects.toThrow("does not support text capability");
  });

  it("writes NULL for built-in system prompt and custom string for preset prompt", async () => {
    await serverRepository.setup(null, {
      serverId: PROMPT_SERVER_ID,
      presetId,
      humanizer: 1,
      tomoriName: "TomoriPrompt",
      timezoneOffset: 0,
      features: [...SETUP_FEATURES],
      locale: "en-US",
      registrationLocale: "en-US",
      providerAccess: {
        mode: "user-byok",
      },
      systemPrompt: "You are a specialized mathematical tutor.",
    });

    const [chatConfig] = await testSql<Array<{ system_prompt: string | null }>>`
      SELECT cc.system_prompt
      FROM server_chat_configs cc
      JOIN servers s ON s.server_id = cc.server_id
      WHERE s.server_disc_id = ${PROMPT_SERVER_ID}
    `;
    expect(chatConfig.system_prompt).toBe("You are a specialized mathematical tutor.");

    const [byokChatConfig] = await testSql<Array<{ system_prompt: string | null }>>`
      SELECT cc.system_prompt
      FROM server_chat_configs cc
      JOIN servers s ON s.server_id = cc.server_id
      WHERE s.server_disc_id = ${BYOK_SERVER_ID}
    `;
    expect(byokChatConfig.system_prompt).toBeNull();
  });

  it("preserves alter personas and renames duplicates during orphan recovery", async () => {
    const [orphanServer] = await testSql<Array<{ server_id: number }>>`
      INSERT INTO servers (server_disc_id)
      VALUES (${ORPHAN_SERVER_ID})
      RETURNING server_id
    `;

    const [collidingAlter] = await testSql<Array<{ persona_id: number }>>`
      INSERT INTO personas (server_id, persona_nickname, is_alter)
      VALUES (${orphanServer.server_id}, 'TomoriDuplicate', true)
      RETURNING persona_id
    `;

    await serverRepository.setup(null, {
      serverId: ORPHAN_SERVER_ID,
      presetId,
      humanizer: 1,
      tomoriName: "TomoriDuplicate",
      timezoneOffset: 0,
      features: [...SETUP_FEATURES],
      locale: "en-US",
      registrationLocale: "en-US",
      providerAccess: {
        mode: "user-byok",
      },
      systemPrompt: null,
    });

    const personas = await testSql<Array<{ persona_nickname: string; is_alter: boolean }>>`
      SELECT persona_nickname, is_alter
      FROM personas
      WHERE server_id = ${orphanServer.server_id}
      ORDER BY is_alter ASC
    `;
    expect(personas.length).toBe(2);
    expect(personas[0].is_alter).toBe(false);
    expect(personas[0].persona_nickname).toBe("TomoriDuplicate");
    expect(personas[1].is_alter).toBe(true);
    expect(personas[1].persona_nickname).toBe(`TomoriDuplicate [dup-${collidingAlter.persona_id}]`);
  });

  it("rolls back every earlier write including orphan cleanup deletes upon late failure", async () => {
    const [server] = await testSql<Array<{ server_id: number }>>`
      INSERT INTO servers (server_disc_id)
      VALUES (${ROLLBACK_SERVER_ID})
      RETURNING server_id
    `;

    await testSql`
      INSERT INTO personas (server_id, persona_nickname, is_alter)
      VALUES (${server.server_id}, 'SurvivingAlter', true)
    `;

    await testSql`
      INSERT INTO server_chat_configs (server_id, context_note)
      VALUES (${server.server_id}, '_rt_must_survive_rollback')
      ON CONFLICT (server_id) DO UPDATE SET context_note = EXCLUDED.context_note
    `;

    // Null emoji id: trips the server_emojis NOT NULL constraint at the end of the setup transaction.
    const failingGuild = {
      emojis: {
        cache: new Map([["broken", { id: null as unknown as string, name: "boom", animated: false }]]),
      },
      stickers: {
        cache: new Map(),
      },
    } as unknown as Guild;

    const setupPromise = serverRepository.setup(failingGuild, {
      serverId: ROLLBACK_SERVER_ID,
      presetId,
      humanizer: 1,
      tomoriName: "TomoriFails",
      timezoneOffset: 0,
      features: [...SETUP_FEATURES],
      locale: "en-US",
      registrationLocale: "en-US",
      providerAccess: {
        mode: "user-byok",
      },
      systemPrompt: null,
    });

    await expect(setupPromise).rejects.toThrow();

    const [preservedChat] = await testSql<Array<{ context_note: string | null }>>`
      SELECT context_note FROM server_chat_configs WHERE server_id = ${server.server_id}
    `;
    expect(preservedChat).toBeDefined();
    expect(preservedChat.context_note).toBe("_rt_must_survive_rollback");

    const mainPersonas = await testSql<Array<{ persona_id: number }>>`
      SELECT persona_id FROM personas WHERE server_id = ${server.server_id} AND is_alter = false
    `;
    expect(mainPersonas.length).toBe(0);
  });

  it("never invalidates state cache during setup write transaction", async () => {
    const invalidateSpy = spyOn(cacheStore, "invalidateTomoriStateCache");

    await serverRepository.setup(null, {
      serverId: CACHE_SERVER_ID,
      presetId,
      humanizer: 1,
      tomoriName: "TomoriCacheCheck",
      timezoneOffset: 0,
      features: [...SETUP_FEATURES],
      locale: "en-US",
      registrationLocale: "en-US",
      providerAccess: {
        mode: "user-byok",
      },
      systemPrompt: null,
    });

    expect(invalidateSpy).not.toHaveBeenCalled();
    invalidateSpy.mockRestore();
  });

  it("keeps every setup-seeded config row writable after a persona-preserving nuke", async () => {
    async function seededSingletonTables(serverId: number): Promise<string[]> {
      const seeded: string[] = [];
      for (const { table } of SERVER_SINGLETON_RESET_TABLES) {
        const rows = await testSql.unsafe(`SELECT 1 FROM ${table} WHERE server_id = $1`, [serverId]);
        if (rows.length > 0) seeded.push(table);
      }
      return seeded;
    }

    await serverRepository.setup(null, {
      serverId: NUKE_SERVER_ID,
      presetId,
      humanizer: 1,
      tomoriName: "TomoriNuke",
      timezoneOffset: 0,
      features: [...SETUP_FEATURES],
      locale: "en-US",
      registrationLocale: "en-US",
      providerAccess: {
        mode: "user-byok",
      },
      systemPrompt: null,
    });
    const serverId = await serverRepository.loadServerIdByDiscId(NUKE_SERVER_ID);
    if (serverId === null) throw new Error("Setup did not create the server row");
    const seededBySetup = await seededSingletonTables(serverId);

    expect(await serverRepository.nukeServer(serverId, NUKE_SERVER_ID, { preservePersonas: true })).toBe(true);

    expect(await seededSingletonTables(serverId)).toEqual(seededBySetup);
    expect(await configRepository.updateChatConfig(serverId, { timezone_offset: 2 })).toBe(true);
  });
});
