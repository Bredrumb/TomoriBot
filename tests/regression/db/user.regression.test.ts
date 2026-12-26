import { afterAll, afterEach, beforeAll, describe, expect, it, spyOn } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import { type ChatInputCommandInteraction, Client } from "discord.js";
import { execute as executePersonalNuke } from "@/commands/personal/nuke";
import { type ErrorContext, PrivacyLevel, type UserRow } from "@/types/db/schema";
import {
  getChannelContextNoteCacheEntry,
  setChannelContextNoteCache,
} from "@/utils/cache/channelContextNoteCacheStore";
import { getCachedGuildMcpConfigs } from "@/utils/cache/guildMcpConfigCache";
import { getPersonaSpriteCacheEntry, setPersonaSpriteCache } from "@/utils/cache/personaSpriteCacheStore";
import {
  filterUnwarmedStmUsers,
  getShortTermMemoriesForUser,
  preWarmUserStmEntries,
} from "@/utils/cache/shortTermMemoryCache";
import { getCachedActivePreset } from "@/utils/cache/stPresetCache";
import { getCachedTomoriState } from "@/utils/cache/tomoriStateCache";
import { cache as tomoriStateCache } from "@/utils/cache/tomoriStateCacheStore";
import { userRepository } from "@/utils/db/repositories";
import { buildErrorLogPayload, ErrorLogRepository } from "@/utils/db/repositories/ErrorLogRepository";
import { sql } from "@/utils/db/client";
import { log } from "@/utils/misc/logger";
import { storeExpressionMedia } from "@/utils/storage/expressionStorage";
import { initializeLocalizer } from "@/utils/text/localizer";
import { makeFakeInteraction } from "../../helpers/fakeInteraction";
import { createPersona } from "../../helpers/fixtures";
import { localizedCopy } from "../../helpers/localeCases";
import { FIXTURE_IDS, cleanupFixtures, insertFixtures, type FixtureRefs } from "./setup/fixtures";
import { DB_TESTS_AVAILABLE, setupTestDb, testSql } from "./setup/testDb";

describe.skipIf(!DB_TESTS_AVAILABLE)("User — regression", () => {
  let refs: FixtureRefs;

  beforeAll(async () => {
    await setupTestDb();
    refs = await insertFixtures(testSql);
  });

  afterAll(async () => {
    await cleanupFixtures(testSql);
  });

  it("loadUserRow returns null for a non-existent user", async () => {
    const result = await userRepository.loadByDiscordId("_rt_nonexistent_9999");
    expect(result).toBeNull();
  });

  it("loadUserRow returns the fixture user", async () => {
    const user = await userRepository.loadByDiscordId(FIXTURE_IDS.userDiscId);
    expect(user).not.toBeNull();
    expect(user?.user_disc_id).toBe(FIXTURE_IDS.userDiscId);
    expect(user?.user_nickname).toBe("_rt_user");
  });

  it("loadUserRowsByNormalizedNickname finds by exact nickname", async () => {
    const results = await userRepository.findByNormalizedNickname("_rt_user");
    const match = results.find((u) => u.user_disc_id === FIXTURE_IDS.userDiscId);
    expect(match).not.toBeUndefined();
  });

  it("registerUser creates a new user row", async () => {
    const user = await userRepository.register(FIXTURE_IDS.regUserDiscId, "_rt_reg_name", "en");
    expect(user).not.toBeNull();
    expect(user?.user_disc_id).toBe(FIXTURE_IDS.regUserDiscId);
    expect(user?.user_nickname).toBeNull();
  });

  it("registerUser is idempotent and does not freeze a later Discord display name", async () => {
    const first = await userRepository.register(FIXTURE_IDS.regUserDiscId, "_rt_reg_name", "en");
    const second = await userRepository.register(FIXTURE_IDS.regUserDiscId, "_rt_different_name", "en");
    expect(second?.user_id).toBe(first?.user_id);
    expect(second?.user_nickname).toBeNull();
  });

  it("registerUser returns the row a concurrent first registration committed", async () => {
    const userDiscId = "_rt_user_race_001";
    const { pending } = await testSql.begin(async (tx) => {
      await tx`INSERT INTO users (user_disc_id, language_pref, registration_locale) VALUES (${userDiscId}, 'en', 'en')`;
      const [holder] = await tx<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
      const registration = userRepository.register(userDiscId, "_rt_race_name", "en");
      for (let attempt = 0; attempt < 200; attempt++) {
        const [blocked] = await testSql<{ waiting: boolean }[]>`
          SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE ${holder.pid} = ANY(pg_blocking_pids(pid))) AS waiting
        `;
        if (blocked?.waiting) return { pending: registration };
        await Bun.sleep(10);
      }
      throw new Error("Registration never waited on the uncommitted insert");
    });
    expect((await pending)?.user_disc_id).toBe(userDiscId);
  });

  it("setPrivacyLevel updates the row and returns the updated user", async () => {
    const updated = await userRepository.setPrivacyLevel(FIXTURE_IDS.regUserDiscId, PrivacyLevel.PARTIAL);
    expect(updated).not.toBeNull();
    expect(updated?.privacy_level).toBe(PrivacyLevel.PARTIAL);
  });

  it("batch privacy reads keep a registered user's level and default a newcomer to Minimal", async () => {
    const newcomer = "_rt_voice_newcomer";
    const levels = await userRepository.getPrivacyLevels([FIXTURE_IDS.regUserDiscId, newcomer]);
    expect(levels.get(FIXTURE_IDS.regUserDiscId)).toBe(PrivacyLevel.PARTIAL);
    expect(levels.get(newcomer)).toBe(PrivacyLevel.MINIMAL);
  });

  it("loadUserRow reflects the privacy level change", async () => {
    const user = await userRepository.loadByDiscordId(FIXTURE_IDS.regUserDiscId);
    expect(user?.privacy_level).toBe(PrivacyLevel.PARTIAL);
  });

  it("updateUser patches arbitrary fields", async () => {
    const userRow = await userRepository.loadByDiscordId(FIXTURE_IDS.regUserDiscId);
    if (!userRow || userRow.user_id === undefined) throw new Error("Expected registered user to exist");
    const updated = await userRepository.update(userRow.user_id, { user_nickname: "_rt_renamed" });
    expect(updated?.user_nickname).toBe("_rt_renamed");
  });

  it("re-registering preserves an explicitly saved nickname", async () => {
    const user = await userRepository.register(FIXTURE_IDS.regUserDiscId, "_rt_live_display_name", "en");
    expect(user?.user_nickname).toBe("_rt_renamed");
  });

  // /personal nuke is the Privacy Policy erasure route, so opt-out must survive deletion to avoid silently
  // re-enabling collection.
  describe("nukeUser", () => {
    const NUKE_DISC_ID = "_rt_user_nuke_target";
    const OTHER_DISC_ID = "_rt_user_nuke_bystander";
    const DM_CHANNEL_ID = "_rt_nuke_dm_channel";

    beforeAll(async () => {
      await initializeLocalizer();
    });

    afterEach(async () => {
      const ownerIds = testSql([NUKE_DISC_ID, OTHER_DISC_ID]);
      await testSql`DELETE FROM servers WHERE server_disc_id IN ${ownerIds}`;
      await testSql`DELETE FROM users WHERE user_disc_id IN ${ownerIds}`;
      await testSql`DELETE FROM short_term_memories WHERE user_disc_id IN ${ownerIds}`;
      await testSql`DELETE FROM personalization_blacklist WHERE user_disc_id IN ${ownerIds}`;
    });

    async function registerUser(userDiscId: string): Promise<UserRow & { user_id: number }> {
      const user = await userRepository.register(userDiscId, "_rt_nuke", "en-US");
      if (!user?.user_id) throw new Error("Expected registered user");
      return { ...user, user_id: user.user_id };
    }

    async function insertDmSetup(ownerDiscId: string): Promise<{ serverId: number; personaId: number }> {
      const [{ server_id: serverId }] = await testSql<[{ server_id: number }]>`
        INSERT INTO servers (server_disc_id) VALUES (${ownerDiscId}) RETURNING server_id
      `;
      const personaId = await insertPersona(serverId, "_rt_dm_main", false);
      await testSql`
        INSERT INTO server_memories (server_id, persona_id, persona_lineage_id, content)
        VALUES (${serverId}, ${personaId}, ${refs.personaLineageId}, '_rt_dm_fact')
      `;
      await testSql`
        INSERT INTO saved_provider_configs (server_id, provider, api_key)
        VALUES (${serverId}, 'google', ${Buffer.from("_rt_encrypted_key")})
      `;
      await testSql`
        INSERT INTO server_skills (server_id, name, name_key, prompt)
        VALUES (${serverId}, '_rt_skill', '_rt_skill', '_rt_dm_prompt')
      `;
      return { serverId, personaId };
    }

    async function insertPersona(serverId: number, nickname: string, isAlter: boolean): Promise<number> {
      const [persona] = await testSql<[{ persona_id: number }]>`
        INSERT INTO personas (server_id, persona_nickname, is_alter, persona_lineage_id)
        VALUES (${serverId}, ${nickname}, ${isAlter}, ${refs.personaLineageId}) RETURNING persona_id
      `;
      return persona.persona_id;
    }

    async function countRowsByTable(serverId: number): Promise<Record<string, number>> {
      const tables = await testSql<Array<{ table_name: string }>>`
        SELECT table_name FROM information_schema.columns JOIN information_schema.tables USING (table_schema, table_name)
        WHERE table_schema = 'public' AND column_name = 'server_id' AND table_type = 'BASE TABLE'
      `;
      const counts: Record<string, number> = {};
      for (const { table_name: table } of tables) {
        const [{ rows }] = await testSql.unsafe(`SELECT count(*)::int AS rows FROM ${table} WHERE server_id = $1`, [
          serverId,
        ]);
        if (rows > 0) counts[table] = rows;
      }
      return counts;
    }

    async function runPersonalNuke(user: UserRow) {
      const { interaction, calls } = makeFakeInteraction();
      interaction.user.id = user.user_disc_id;
      interaction.options.getString = () => "yes";
      await executePersonalNuke(
        new Client({ intents: [] }),
        interaction as unknown as ChatInputCommandInteraction,
        user,
        "en-US",
      );
      return calls;
    }

    it("erases personal rows, severs server-owned ones, and keeps the opt-out", async () => {
      const [server] = await testSql<Array<{ server_id: number }>>`
        SELECT server_id FROM servers WHERE server_disc_id = ${FIXTURE_IDS.serverDiscId}
      `;
      const [target] = await testSql<Array<{ user_id: number }>>`
        INSERT INTO users (user_disc_id) VALUES (${NUKE_DISC_ID}) RETURNING user_id
      `;
      const [bystander] = await testSql<Array<{ user_id: number }>>`
        INSERT INTO users (user_disc_id) VALUES (${OTHER_DISC_ID}) RETURNING user_id
      `;

      await testSql`
        INSERT INTO personal_memories (user_id, persona_lineage_id, content)
        VALUES (${target.user_id}, 0, '_rt_personal_fact')
      `;
      const [serverMemory] = await testSql<Array<{ server_memory_id: number }>>`
        INSERT INTO server_memories (server_id, persona_lineage_id, user_id, content)
        VALUES (${server.server_id}, 0, ${target.user_id}, '_rt_server_fact')
        RETURNING server_memory_id
      `;
      await testSql`
        INSERT INTO personalization_blacklist (server_id, user_disc_id)
        VALUES (${server.server_id}, ${NUKE_DISC_ID})
      `;
      await testSql`
        INSERT INTO short_term_memories (scope_kind, server_disc_id, user_disc_id, channel_disc_id, summary)
        VALUES ('user', ${FIXTURE_IDS.serverDiscId}, ${NUKE_DISC_ID}, '_rt_chan', '_rt_user_stm'),
               ('user', ${FIXTURE_IDS.serverDiscId}, ${OTHER_DISC_ID}, '_rt_chan', '_rt_other_stm'),
               ('server', ${FIXTURE_IDS.serverDiscId}, NULL, '_rt_chan', '_rt_server_stm')
      `;

      await testSql`
        INSERT INTO reminders (server_id, channel_disc_id, user_discord_id, user_nickname,
                               reminder_purpose, reminder_time, created_by_user_id)
        VALUES (${server.server_id}, '_rt_chan', ${OTHER_DISC_ID}, '_rt_bystander',
                '_rt_authored_by_target', NOW(), ${target.user_id}),
               (${server.server_id}, '_rt_chan', ${NUKE_DISC_ID}, '_rt_nuke',
                '_rt_aimed_at_target', NOW(), ${bystander.user_id}),
               (${server.server_id}, '_rt_chan', ${OTHER_DISC_ID}, '_rt_bystander',
                '_rt_unrelated', NOW(), ${bystander.user_id})
      `;

      const result = await userRepository.nukeUser(target.user_id);
      expect(result?.userDiscId).toBe(NUKE_DISC_ID);
      expect(result?.remindersDeleted).toBe(2);
      expect(result?.dmSetup).toBeNull();

      expect(await userRepository.loadByDiscordId(NUKE_DISC_ID)).toBeNull();

      const personal = await testSql`SELECT 1 FROM personal_memories WHERE user_id = ${target.user_id}`;
      expect(personal.length).toBe(0);

      const [survivor] = await testSql<Array<{ user_id: number | null; content: string }>>`
        SELECT user_id, content FROM server_memories WHERE server_memory_id = ${serverMemory.server_memory_id}
      `;
      expect(survivor.content).toBe("_rt_server_fact");
      expect(survivor.user_id).toBeNull();

      const remaining = await testSql<Array<{ reminder_purpose: string }>>`
        SELECT reminder_purpose FROM reminders WHERE channel_disc_id = '_rt_chan'
      `;
      expect(remaining.map((row) => row.reminder_purpose)).toEqual(["_rt_unrelated"]);

      const optOut = await testSql`
        SELECT 1 FROM personalization_blacklist WHERE user_disc_id = ${NUKE_DISC_ID}
      `;
      expect(optOut.length).toBe(1);

      const stmRows = await testSql<Array<{ scope_kind: string; user_disc_id: string | null }>>`
        SELECT scope_kind, user_disc_id FROM short_term_memories WHERE channel_disc_id = '_rt_chan'
        ORDER BY scope_kind
      `;
      expect(stmRows).toEqual([
        { scope_kind: "server", user_disc_id: null },
        { scope_kind: "user", user_disc_id: OTHER_DISC_ID },
      ]);

      await testSql`DELETE FROM short_term_memories WHERE channel_disc_id = '_rt_chan'`;
      await testSql`DELETE FROM reminders WHERE channel_disc_id = '_rt_chan'`;
      await testSql`DELETE FROM server_memories WHERE server_memory_id = ${serverMemory.server_memory_id}`;
      await testSql`DELETE FROM personalization_blacklist WHERE user_disc_id = ${NUKE_DISC_ID}`;
      await testSql`DELETE FROM users WHERE user_disc_id = ${OTHER_DISC_ID}`;
    });

    it("returns null for a user that does not exist", async () => {
      expect(await userRepository.nukeUser(-1)).toBeNull();
    });

    it("clears cached short-term memories and their hydration marker after command erasure", async () => {
      const userDiscId = "_rt_user_nuke_cached";
      const user = await userRepository.register(userDiscId, "_rt_cached", "en-US");
      if (!user?.user_id) throw new Error("Expected registered user");
      await testSql`
        INSERT INTO short_term_memories (scope_kind, user_disc_id, channel_disc_id, summary)
        VALUES ('user', ${userDiscId}, '_rt_nuke_cached_channel', '_rt_cached_summary')
      `;
      await preWarmUserStmEntries(userDiscId);
      expect(getShortTermMemoriesForUser(userDiscId)).toHaveLength(1);
      expect(filterUnwarmedStmUsers([userDiscId])).toEqual([]);

      const queries = spyOn(sql, "unsafe");
      try {
        await runPersonalNuke(user);
        expect(
          queries.mock.calls.filter(([query]) => /^\s*DELETE\s+FROM\s+short_term_memories\b/i.test(query)),
        ).toHaveLength(0);
      } finally {
        queries.mockRestore();
      }

      expect(await userRepository.loadByDiscordId(userDiscId)).toBeNull();
      expect(getShortTermMemoriesForUser(userDiscId)).toEqual([]);
      expect(filterUnwarmedStmUsers([userDiscId])).toEqual([userDiscId]);
      await preWarmUserStmEntries(userDiscId);
      expect(getShortTermMemoriesForUser(userDiscId)).toEqual([]);
    });

    it("erases the person's DM setup and nothing from other DM setups or servers", async () => {
      const owner = await registerUser(NUKE_DISC_ID);
      const dm = await insertDmSetup(NUKE_DISC_ID);
      const otherDm = await insertDmSetup(OTHER_DISC_ID);
      await testSql`
        INSERT INTO legacy_channel_scope_tags (source_table, row_id, server_id, channel_tags)
        VALUES ('server_memories', -1, ${dm.serverId}, ARRAY['_rt_tag'])
      `;
      await testSql`
        INSERT INTO server_memories (server_id, persona_lineage_id, user_id, content)
        VALUES (${refs.serverId}, ${refs.personaLineageId}, ${owner.user_id}, '_rt_server_fact')
      `;
      await testSql`
        INSERT INTO personalization_blacklist (server_id, user_disc_id)
        VALUES (${dm.serverId}, ${NUKE_DISC_ID}), (${refs.serverId}, ${NUKE_DISC_ID})
      `;
      const readOthers = async () => [await countRowsByTable(otherDm.serverId), await countRowsByTable(refs.serverId)];
      const others = await readOthers();
      expect(await countRowsByTable(dm.serverId)).toMatchObject({
        servers: 1,
        personas: 1,
        server_memories: 1,
        saved_provider_configs: 1,
        server_skills: 1,
        legacy_channel_scope_tags: 1,
      });

      const result = await userRepository.nukeUser(owner.user_id);

      expect(await countRowsByTable(dm.serverId)).toEqual({});
      expect(await readOthers()).toEqual(others);
      expect(await userRepository.isBlacklisted(FIXTURE_IDS.serverDiscId, NUKE_DISC_ID)).toBe(true);
      expect(result?.dmSetup).toMatchObject({ serverId: dm.serverId, personaIds: [dm.personaId] });

      await testSql`DELETE FROM server_memories WHERE content = '_rt_server_fact'`;
    });

    it.each(["servers", "users"])("keeps everything when deleting from %s fails", async (table) => {
      const owner = await registerUser(NUKE_DISC_ID);
      const dm = await insertDmSetup(NUKE_DISC_ID);
      await testSql`
        INSERT INTO personal_memories (user_id, persona_lineage_id, content)
        VALUES (${owner.user_id}, 0, '_rt_personal_fact')
      `;
      await testSql`
        INSERT INTO short_term_memories (scope_kind, user_disc_id, channel_disc_id, summary)
        VALUES ('user', ${NUKE_DISC_ID}, ${DM_CHANNEL_ID}, '_rt_dm_summary')
      `;
      const before = await countRowsByTable(dm.serverId);
      await testSql.unsafe(`
        CREATE OR REPLACE FUNCTION _rt_nuke_injected_failure() RETURNS TRIGGER AS $fn$
        BEGIN RAISE EXCEPTION '_rt injected nuke failure'; END;
        $fn$ LANGUAGE plpgsql;
      `);
      await testSql.unsafe(`
        CREATE TRIGGER _rt_nuke_injected_failure_trg BEFORE DELETE ON ${table}
        FOR EACH STATEMENT EXECUTE FUNCTION _rt_nuke_injected_failure();
      `);

      try {
        await expect(userRepository.nukeUser(owner.user_id)).rejects.toThrow("_rt injected nuke failure");

        expect(await countRowsByTable(dm.serverId)).toEqual(before);
        expect(await userRepository.loadByDiscordId(NUKE_DISC_ID)).not.toBeNull();
        expect(await testSql`SELECT 1 FROM personal_memories WHERE user_id = ${owner.user_id}`).toHaveLength(1);
        expect(await testSql`SELECT 1 FROM short_term_memories WHERE user_disc_id = ${NUKE_DISC_ID}`).toHaveLength(1);
      } finally {
        await testSql.unsafe(`DROP TRIGGER IF EXISTS _rt_nuke_injected_failure_trg ON ${table}`);
        await testSql.unsafe("DROP FUNCTION IF EXISTS _rt_nuke_injected_failure()");
      }
    });

    it("evicts everything cached for the DM setup", async () => {
      const owner = await registerUser(NUKE_DISC_ID);
      const { serverId, personaId } = await insertDmSetup(NUKE_DISC_ID);
      await testSql`
        INSERT INTO st_presets (server_id, preset_name, raw_json, is_active) VALUES (${serverId}, '_rt_preset', '{}', true)
      `;
      await testSql`
        INSERT INTO guild_mcp_servers (server_id, name, url) VALUES (${serverId}, '_rt_mcp', 'https://mcp.example.test')
      `;
      const persona = createPersona({ server_id: serverId, persona_id: personaId });
      tomoriStateCache.set(NUKE_DISC_ID, { personas: [persona], mainPersona: persona, cachedAt: Date.now() });
      setPersonaSpriteCache(personaId, []);
      setChannelContextNoteCache(serverId, DM_CHANNEL_ID, { note: "_rt_dm_note", depth: 0 });
      expect(await getCachedTomoriState(NUKE_DISC_ID)).not.toBeNull();
      expect(await getCachedActivePreset(serverId)).not.toBeNull();
      expect(await getCachedGuildMcpConfigs(serverId)).toHaveLength(1);

      await runPersonalNuke(owner);

      expect(await getCachedTomoriState(NUKE_DISC_ID)).toBeNull();
      expect(getPersonaSpriteCacheEntry(personaId)).toBeUndefined();
      expect(getChannelContextNoteCacheEntry(serverId, DM_CHANNEL_ID)).toBeUndefined();
      expect(await getCachedActivePreset(serverId)).toBeNull();
      expect(await getCachedGuildMcpConfigs(serverId)).toEqual([]);
    });

    it("records later errors without the erased user, persona and server", async () => {
      const owner = await registerUser(NUKE_DISC_ID);
      const { serverId, personaId } = await insertDmSetup(NUKE_DISC_ID);
      await userRepository.nukeUser(owner.user_id);

      const record = async (context: ErrorContext) => {
        const payload = buildErrorLogPayload("_rt_erased_reference", undefined, context);
        expect(await new ErrorLogRepository().insertErrorLog(payload)).toBe("written");
        const [row] = await testSql<Array<Record<string, number | null>>>`
          DELETE FROM error_logs WHERE error_message = '_rt_erased_reference' RETURNING user_id, persona_id, server_id
        `;
        return row;
      };

      expect(await record({ userId: owner.user_id, personaId, serverId })).toEqual({
        user_id: null,
        persona_id: null,
        server_id: null,
      });
      expect(await record({ userId: refs.userId, personaId: refs.personaId, serverId: refs.serverId })).toEqual({
        user_id: refs.userId,
        persona_id: refs.personaId,
        server_id: refs.serverId,
      });
    });

    describe("stored files", () => {
      const OWNED_IMAGES = `data/avatars/servers/${NUKE_DISC_ID}`;
      const OTHER_IMAGES = `data/avatars/servers/${OTHER_DISC_ID}`;
      const PRESET_IMAGES = "data/avatars/presets/_rt_nuke";
      const createdFiles: string[] = [];

      afterEach(async () => {
        for (const file of [OWNED_IMAGES, OTHER_IMAGES, PRESET_IMAGES, ...createdFiles.splice(0)]) {
          await rm(file, { recursive: true, force: true });
        }
      });

      async function writeStoredFile(file: string): Promise<string> {
        await Bun.write(file, "_rt_stored_file");
        createdFiles.push(file);
        return file;
      }

      it("deletes files the DM setup owns and keeps shared or foreign ones", async () => {
        const owner = await registerUser(NUKE_DISC_ID);
        const { serverId, personaId } = await insertDmSetup(NUKE_DISC_ID);
        const alterId = await insertPersona(serverId, "_rt_dm_alter", true);
        const [sampleId, foreignSampleId] = [2_000_000_001, 2_000_000_002];
        const expressionId = randomUUID();
        const expression = await storeExpressionMedia(serverId, expressionId, Buffer.from("_rt"), "image/png", "png");
        createdFiles.push(`data/${expression}`);
        const files = {
          portrait: await writeStoredFile(`${OWNED_IMAGES}/personas/${personaId}/1.png`),
          sprite: await writeStoredFile(`${OWNED_IMAGES}/personas/${personaId}/sprites/2.png`),
          presetSprite: await writeStoredFile(`${PRESET_IMAGES}/avatar-3.png`),
          foreignSprite: await writeStoredFile(`${OTHER_IMAGES}/personas/1/4.png`),
          characterReference: await writeStoredFile(`data/charreferences/personas/${personaId}/_rt_5.png`),
          exportedCharacterReference: await writeStoredFile(`data/charreferences/personas/${alterId}/_rt_6.png`),
          voiceSample: await writeStoredFile(`data/voice-samples/${serverId}/${sampleId}.wav`),
          foreignVoiceSample: await writeStoredFile(`data/voice-samples/${refs.serverId}/${foreignSampleId}.wav`),
          expression: `data/${expression}`,
        };
        await testSql`UPDATE personas SET webhook_avatar_url = ${files.portrait} WHERE server_id = ${serverId}`;
        await testSql`
          INSERT INTO persona_sprites (persona_id, sprite_name, sprite_key, avatar_url)
          VALUES (${personaId}, 'own', 'own', ${files.sprite}), (${personaId}, 'preset', 'preset', ${files.presetSprite}),
                 (${personaId}, 'foreign', 'foreign', ${files.foreignSprite})
        `;
        await testSql`
          INSERT INTO persona_imagegen_configs (persona_id, char_ref_url)
          VALUES (${personaId}, ${files.characterReference}), (${alterId}, ${files.exportedCharacterReference}),
                 (${refs.personaId}, ${files.exportedCharacterReference})
        `;
        await testSql`
          INSERT INTO voice_samples (sample_id, server_id, name, file_path)
          VALUES (${sampleId}, ${serverId}, '_rt_sample', ${files.voiceSample}),
                 (${foreignSampleId}, ${serverId}, '_rt_foreign_sample', ${files.foreignVoiceSample})
        `;
        await testSql`
          INSERT INTO custom_expressions (custom_expression_id, server_id, name, name_key, description, emotion_key,
                                          source_kind, delivery_kind, storage_reference, mime_type, extension, byte_size)
          VALUES (${expressionId}, ${serverId}, '_rt_wave', '_rt_wave', '_rt_wave', 'joy',
                  'upload', 'stored', ${expression}, 'image/png', 'png', 3)
        `;

        await runPersonalNuke(owner);

        const kept = [];
        for (const [name, file] of Object.entries(files)) if (await Bun.file(file).exists()) kept.push(name);
        expect(kept).toEqual(["presetSprite", "foreignSprite", "exportedCharacterReference", "foreignVoiceSample"]);
        await testSql`DELETE FROM persona_imagegen_configs WHERE persona_id = ${refs.personaId}`;
      });

      it("reports success with one warning when a portrait two personas share cannot be deleted", async () => {
        const owner = await registerUser(NUKE_DISC_ID);
        const { serverId, personaId } = await insertDmSetup(NUKE_DISC_ID);
        await insertPersona(serverId, "_rt_dm_alter", true);
        const undeletable = `${OWNED_IMAGES}/personas/${personaId}/1.png`;
        await mkdir(undeletable, { recursive: true });
        await testSql`UPDATE personas SET webhook_avatar_url = ${undeletable} WHERE server_id = ${serverId}`;
        const warn = spyOn(log, "warn");
        const error = spyOn(log, "error");

        try {
          const calls = await runPersonalNuke(owner);

          expect(JSON.stringify(calls)).toContain(localizedCopy("en-US", "commands.personal.nuke.success_title"));
          expect(warn).toHaveBeenCalledTimes(1);
          expect(error).not.toHaveBeenCalled();
          expect(await countRowsByTable(serverId)).toEqual({});
        } finally {
          warn.mockRestore();
          error.mockRestore();
        }
      });
    });
  });

  describe("mergeWebhookUsersIntoBot", () => {
    const BOT_DISC_ID = "_rt_user_cleanup_bot";
    const WEBHOOK_DISC_IDS = ["_rt_user_cleanup_hook_a", "_rt_user_cleanup_hook_b"];

    afterAll(async () => {
      await testSql`DROP TABLE IF EXISTS webhook_user_cleanup`;
      await testSql`DELETE FROM users WHERE user_disc_id IN ${testSql([BOT_DISC_ID, ...WEBHOOK_DISC_IDS])}`;
    });

    it("moves queued webhook spend onto the bot and keeps the emptied queue table", async () => {
      const bot = await userRepository.register(BOT_DISC_ID, "_rt_cleanup_bot", "en");
      const hooks = await Promise.all(WEBHOOK_DISC_IDS.map((id) => userRepository.register(id, "_rt_hook", "en")));
      const botUserId = bot?.user_id;
      const hookUserIds = hooks.map((hook) => hook?.user_id);
      if (botUserId === undefined || hookUserIds.includes(undefined)) throw new Error("Expected registered users");

      for (const [userId, count] of [
        [botUserId, 1],
        [hookUserIds[0], 2],
        [hookUserIds[1], 4],
      ] as const) {
        await testSql`
          INSERT INTO stat_counters (server_id, user_id, persona_lineage_id, metric, metric_key, bucket, count)
          VALUES (${refs.serverId}, ${userId}, ${refs.personaLineageId}, 'message_sent', '', CURRENT_DATE, ${count})
        `;
      }
      await testSql`CREATE TABLE IF NOT EXISTS webhook_user_cleanup (user_id INT PRIMARY KEY)`;
      await testSql`INSERT INTO webhook_user_cleanup ${testSql(hookUserIds.map((user_id) => ({ user_id })))}`;

      expect(await userRepository.hasPendingWebhookUserCleanup()).toBe(true);
      const deleted = await userRepository.mergeWebhookUsersIntoBot(botUserId);
      expect(deleted?.toSorted()).toEqual(WEBHOOK_DISC_IDS);

      const [counter] = await testSql<Array<{ count: string }>>`
        SELECT count FROM stat_counters
        WHERE server_id = ${refs.serverId} AND user_id = ${botUserId} AND metric = 'message_sent'
      `;
      expect(Number(counter?.count)).toBe(7);
      expect(await testSql`SELECT 1 FROM users WHERE user_disc_id IN ${testSql(WEBHOOK_DISC_IDS)}`).toHaveLength(0);

      // The production runtime role cannot drop the table, so a drained queue must read as no pending work.
      const [table] = await testSql<Array<{ present: boolean }>>`
        SELECT to_regclass('public.webhook_user_cleanup') IS NOT NULL AS present
      `;
      expect(table?.present).toBe(true);
      expect(await userRepository.hasPendingWebhookUserCleanup()).toBe(false);
      expect(await userRepository.mergeWebhookUsersIntoBot(botUserId)).toBeNull();
    });
  });

  // Manual regression probe: enable and inject `WHERE 1=0` into loadUserRow to verify the harness fails.
  it.skip("[REGRESSION PROBE] loadUserRow returns the correct row after rename", async () => {
    const user = await userRepository.loadByDiscordId(FIXTURE_IDS.regUserDiscId);
    expect(user?.user_nickname).toBe("_rt_renamed");
  });
});
