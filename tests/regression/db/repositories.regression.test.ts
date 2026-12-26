import { afterAll, beforeAll, beforeEach, describe, expect, it } from "bun:test";
import { PrivacyLevel } from "@/types/db/schema";
import { getChannelLlmCacheEntry, setChannelLlmCache } from "@/utils/cache/channelLlmCacheStore";
import { forgetCachedLlm } from "@/utils/cache/llmCacheStore";
import { clearUserCache, getCachedUserRow } from "@/utils/cache/userCache";
import { configRepository, llmModelRepo, userRepository } from "@/utils/db/repositories";
import { loadServerOverrides, removeServerOverrides } from "@/utils/db/repositories/ServerOverrideRepository";
import { FIXTURE_IDS, cleanupFixtures, insertFixtures, type FixtureRefs } from "./setup/fixtures";
import { DB_TESTS_AVAILABLE, setupTestDb, testSql } from "./setup/testDb";

// Discord ID used only within this file; cleaned up by the `_rt_%` wildcard in cleanupFixtures.
const REPO_USER_ID = "_rt_repo_test_001";

describe.skipIf(!DB_TESTS_AVAILABLE)("Repositories — delegation & cache regression", () => {
  let refs: FixtureRefs;

  beforeAll(async () => {
    await setupTestDb();
    refs = await insertFixtures(testSql);
  });

  afterAll(async () => {
    clearUserCache();
    await cleanupFixtures(testSql);
  });

  describe("UserRepository.loadByDiscordId", () => {
    it("returns null for a non-existent user", async () => {
      const result = await userRepository.loadByDiscordId("_rt_nonexistent_repo");
      expect(result).toBeNull();
    });

    it("returns the fixture user row", async () => {
      const user = await userRepository.loadByDiscordId(FIXTURE_IDS.userDiscId);
      expect(user).not.toBeNull();
      expect(user?.user_disc_id).toBe(FIXTURE_IDS.userDiscId);
    });
  });

  describe("UserRepository.findByNormalizedNickname", () => {
    it("finds the fixture user by normalized nickname", async () => {
      const results = await userRepository.findByNormalizedNickname("_rt_user");
      const match = results.find((u) => u.user_disc_id === FIXTURE_IDS.userDiscId);
      expect(match).not.toBeUndefined();
    });

    it("returns empty array for an unknown nickname", async () => {
      const results = await userRepository.findByNormalizedNickname("_rt_absolutely_nobody");
      expect(results).toHaveLength(0);
    });
  });

  describe("UserRepository.getPrivacyLevel", () => {
    it("returns MINIMAL for the fixture user by default", async () => {
      const level = await userRepository.getPrivacyLevel(FIXTURE_IDS.userDiscId);
      expect(level).toBe(PrivacyLevel.MINIMAL);
    });
  });

  describe("UserRepository.isBlacklisted / getBlacklistedMemberIds", () => {
    it("fixture user is not blacklisted in the fixture server", async () => {
      const result = await userRepository.isBlacklisted(FIXTURE_IDS.serverDiscId, FIXTURE_IDS.userDiscId);
      expect(result).toBe(false);
    });

    it("getBlacklistedMemberIds returns an array (may be empty)", async () => {
      const ids = await userRepository.getBlacklistedMemberIds(refs.serverId);
      expect(Array.isArray(ids)).toBe(true);
    });
  });

  describe("UserRepository.register (cache side-effect)", () => {
    it("creates a new row and invalidates the cache without explicit invalidation call", async () => {
      clearUserCache();
      await getCachedUserRow(REPO_USER_ID);

      const user = await userRepository.register(REPO_USER_ID, "_rt_repo_name", "en");
      expect(user).not.toBeNull();
      expect(user?.user_disc_id).toBe(REPO_USER_ID);

      const fresh = await getCachedUserRow(REPO_USER_ID);
      expect(fresh).not.toBeNull();
      expect(fresh?.user_disc_id).toBe(REPO_USER_ID);
    });

    it("is idempotent and leaves an uncustomized nickname unset", async () => {
      const again = await userRepository.register(REPO_USER_ID, "_rt_different_name", "en");
      expect(again?.user_nickname).toBeNull();
    });

    it("exports an unset nickname without freezing a Discord ID", async () => {
      const shape = await userRepository.toExportShape(REPO_USER_ID);
      expect(shape?.user_nickname).toBeNull();
    });
  });

  describe("UserRepository.setPrivacyLevel (cache side-effect)", () => {
    it("updates the row and the cache reflects the new level without manual invalidation", async () => {
      await getCachedUserRow(REPO_USER_ID);

      const updated = await userRepository.setPrivacyLevel(REPO_USER_ID, PrivacyLevel.PARTIAL);
      expect(updated?.privacy_level).toBe(PrivacyLevel.PARTIAL);

      const cached = await getCachedUserRow(REPO_USER_ID);
      expect(cached?.privacy_level).toBe(PrivacyLevel.PARTIAL);
    });
  });

  describe("UserRepository.update (cache side-effect)", () => {
    it("patches a field and the cache reflects the change without manual invalidation", async () => {
      const row = await userRepository.loadByDiscordId(REPO_USER_ID);
      if (!row || row.user_id === undefined) throw new Error("Expected REPO_USER_ID to exist after register()");

      await getCachedUserRow(REPO_USER_ID);

      const updated = await userRepository.update(row.user_id, { user_nickname: "_rt_repo_renamed" });
      expect(updated?.user_nickname).toBe("_rt_repo_renamed");

      const cached = await getCachedUserRow(REPO_USER_ID);
      expect(cached?.user_nickname).toBe("_rt_repo_renamed");
    });
  });

  describe("UserRepository.toExportShape / fromExportShape", () => {
    it("toExportShape returns null for a non-existent user", async () => {
      const shape = await userRepository.toExportShape("_rt_nonexistent_export");
      expect(shape).toBeNull();
    });

    it("toExportShape returns an export shape for a known user", async () => {
      const shape = await userRepository.toExportShape(REPO_USER_ID);
      expect(shape).not.toBeNull();
      expect(shape?.user_nickname).toBe("_rt_repo_renamed");
      expect(shape?.privacy_level).toBe(PrivacyLevel.PARTIAL);
    });

    it("fromExportShape round-trips — restores a previously exported shape", async () => {
      const original = await userRepository.toExportShape(REPO_USER_ID);
      if (!original) throw new Error("Expected toExportShape to return data");

      const row = await userRepository.loadByDiscordId(REPO_USER_ID);
      if (!row || row.user_id === undefined) throw new Error("Row should exist");
      await userRepository.update(row.user_id, { user_nickname: "_rt_repo_temp" });

      const success = await userRepository.fromExportShape(REPO_USER_ID, original);
      expect(success).toBe(true);

      const restored = await userRepository.loadByDiscordId(REPO_USER_ID);
      expect(restored?.user_nickname).toBe("_rt_repo_renamed");
      expect(restored?.privacy_level).toBe(PrivacyLevel.PARTIAL);
    });
  });

  // Bun SQL returns Postgres NUMERIC columns as strings on raw SELECT, so raw rows must be coerced like llmSchema.
  const coerceLlmPriceColumns = <T extends Record<string, unknown>>(row: T): T => ({
    ...row,
    input_price_per_million:
      row.input_price_per_million == null ? row.input_price_per_million : Number(row.input_price_per_million),
    output_price_per_million:
      row.output_price_per_million == null ? row.output_price_per_million : Number(row.output_price_per_million),
  });

  describe("LlmRepository.loadAvailableLlms", () => {
    it("returns the same rows as the direct repository SQL call", async () => {
      const direct = await testSql`SELECT * FROM llms WHERE is_deprecated = false ORDER BY llm_id ASC`;
      const via = await llmModelRepo.loadAvailableLlms();
      expect(via).toEqual(direct.map(coerceLlmPriceColumns));
    });

    it("with includeDeprecated=true returns >= non-deprecated count", async () => {
      const active = await llmModelRepo.loadAvailableLlms(false);
      const all = await llmModelRepo.loadAvailableLlms(true);
      if (!active || !all) throw new Error("loadAvailableLlms returned null");
      expect(all.length).toBeGreaterThanOrEqual(active.length);
    });
  });

  describe("LlmRepository.loadLlmById", () => {
    it("returns the same row as direct SQL on a cache miss", async () => {
      const allLlms = await llmModelRepo.loadAvailableLlms();
      if (!allLlms?.[0] || allLlms[0].llm_id === undefined) throw new Error("No seeded LLMs found");
      const id = allLlms[0].llm_id;
      forgetCachedLlm(id);

      const direct = await testSql`SELECT * FROM llms WHERE llm_id = ${id} LIMIT 1`;
      const via = await llmModelRepo.loadById(id);
      expect(via).toEqual(coerceLlmPriceColumns(direct[0]));
    });

    it("returns null for a non-existent ID", async () => {
      const result = await llmModelRepo.loadById(999_999_999);
      expect(result).toBeNull();
    });
  });

  it("loads chat config after a column is added to a cached SELECT *", async () => {
    const { resetDatabaseConnection } = await import("@/utils/db/client");
    const first = await configRepository.getChatConfig(refs.serverId);
    expect(first?.server_id).toBe(refs.serverId);

    try {
      await testSql`ALTER TABLE server_chat_configs ADD COLUMN _rt_cached_plan_probe INTEGER`;
      const second = await configRepository.getChatConfig(refs.serverId);
      expect(second?.server_id).toBe(refs.serverId);
    } finally {
      await testSql`ALTER TABLE server_chat_configs DROP COLUMN IF EXISTS _rt_cached_plan_probe`;
      resetDatabaseConnection();
    }
  });

  describe("Server override inventory and removal", () => {
    it("lists explicit settings, rolls back stale batches and clears only the requested values", async () => {
      const { serverId, personaId } = refs;
      const guildId = FIXTURE_IDS.serverDiscId;
      const channelId = "123456789012345678";
      const otherChannel = "123456789012345679";
      const [first, second] = await testSql<{ llm_id: number }[]>`SELECT llm_id FROM llms ORDER BY llm_id LIMIT 2`;
      await testSql`UPDATE server_model_configs SET llm_id = ${first.llm_id} WHERE server_id = ${serverId}`;
      await testSql`UPDATE server_chat_configs SET context_note = 'server note' WHERE server_id = ${serverId}`;
      await testSql`UPDATE persona_configs SET persona_prompt = 'persona instructions' WHERE persona_id = ${personaId}`;
      await testSql`INSERT INTO channel_whitelist (server_id, channel_disc_id) VALUES (${serverId}, ${otherChannel})`;
      expect((await loadServerOverrides(guildId))?.entries).toEqual([]);

      await testSql`INSERT INTO channel_whitelist (server_id, channel_disc_id, cooldown_type, cooldown_length)
        VALUES (${serverId}, ${channelId}, 0, 0)`;
      await testSql`INSERT INTO channel_prompt_overrides (server_id, channel_disc_id, channel_prompt, channel_prompt_mode)
        VALUES (${serverId}, ${channelId}, 'use short replies', 'replace')`;
      await testSql`INSERT INTO channel_context_notes (server_id, channel_disc_id, context_note, context_note_depth)
        VALUES (${serverId}, ${channelId}, 'channel note', 0)`;
      await testSql`INSERT INTO channel_llm_overrides (server_id, channel_disc_id, llm_id)
        VALUES (${serverId}, ${channelId}, ${first.llm_id})`;
      await testSql`INSERT INTO persona_context_note_configs (persona_id, context_note, context_note_depth)
        VALUES (${personaId}, 'persona note', 2)`;
      await testSql`UPDATE persona_configs SET llm_id = ${first.llm_id}, humanizer_streaming_enabled = false,
        humanizer_pacing_enabled = false, humanizer_sentence_split_enabled = false, humanizer_lowercase_enabled = true,
        humanizer_punctuation_split_enabled = false WHERE persona_id = ${personaId}`;
      await configRepository.updateAutoTriggerConfig(serverId, {
        autoch_disc_ids: [channelId, otherChannel],
        autoch_persona_overrides: [{ channel_disc_id: channelId, persona_id: personaId }],
      });
      const state = await loadServerOverrides(guildId);
      if (!state) throw new Error("Missing fixture server");
      expect(state.entries.map((item) => item.kind).sort()).toEqual([
        "auto",
        "cooldown",
        "model",
        "model",
        "note",
        "note",
        "prompt",
        "style",
      ]);
      expect(state.model?.llm_id).toBe(first.llm_id);
      expect(state.style.humanizer_lowercase_enabled).toBe(false);
      expect(state.entries.find((entry) => entry.kind === "cooldown")).toMatchObject({ type: 0, seconds: 0 });
      expect(state.entries.find((entry) => entry.kind === "note" && entry.target.scope === "channel")).toMatchObject({
        depth: 0,
      });
      expect(state.entries.find((entry) => entry.kind === "style")).toMatchObject({
        settings: { humanizer_lowercase_enabled: true },
        target: { main: true },
      });

      const models = state.entries.filter((entry) => entry.kind === "model");
      const [cached] = await llmModelRepo.getLlmsByIds([first.llm_id]);
      setChannelLlmCache(serverId, channelId, cached);
      await testSql`UPDATE persona_configs SET llm_id = ${second.llm_id} WHERE persona_id = ${personaId}`;
      expect(await removeServerOverrides(state, models)).toBe(false);
      expect(getChannelLlmCacheEntry(serverId, channelId)?.llm_id).toBe(first.llm_id);
      const fresh = await loadServerOverrides(guildId);
      if (!fresh) throw new Error("Missing fixture server");
      expect(fresh.entries.filter((entry) => entry.kind === "model")).toHaveLength(2);
      expect(
        await removeServerOverrides(
          fresh,
          fresh.entries.filter((entry) => entry.kind === "model"),
        ),
      ).toBe(true);
      expect(getChannelLlmCacheEntry(serverId, channelId)).toBeUndefined();
      expect((await loadServerOverrides(guildId))?.entries).toHaveLength(6);
      for (const entry of fresh.entries) {
        if (entry.kind !== "model") expect(await removeServerOverrides(fresh, [entry])).toBe(true);
      }
      expect((await loadServerOverrides(guildId))?.entries).toEqual([]);
      const [channel] = await testSql`SELECT cooldown_type, cooldown_length FROM channel_whitelist
        WHERE server_id = ${serverId} AND channel_disc_id = ${channelId}`;
      expect(channel).toMatchObject({ cooldown_type: null, cooldown_length: null });
      const [trigger] =
        await testSql`SELECT autoch_disc_ids FROM server_auto_trigger_configs WHERE server_id = ${serverId}`;
      expect(trigger.autoch_disc_ids).toEqual([channelId, otherChannel]);
      const [persona] = await testSql`SELECT persona_prompt FROM persona_configs WHERE persona_id = ${personaId}`;
      expect(persona.persona_prompt).toBe("persona instructions");
      const [chat] = await testSql`SELECT context_note FROM server_chat_configs WHERE server_id = ${serverId}`;
      expect(chat.context_note).toBe("server note");
    });
  });

  describe("ConfigRepository auto-trigger writes", () => {
    beforeEach(async () => {
      await testSql`DELETE FROM server_auto_trigger_configs WHERE server_id = ${refs.serverId}`;
    });

    it("creates missing channel settings and preserves them when the threshold changes", async () => {
      const channelId = "123456789012345678";
      expect(
        await configRepository.updateAutoTriggerConfig(refs.serverId, {
          autoch_disc_ids: [channelId],
          autoch_persona_overrides: [{ channel_disc_id: channelId, persona_id: refs.personaId }],
        }),
      ).toBe(true);
      expect(await configRepository.setAutoChatThreshold(refs.serverId, refs.personaId, 6, 9, 8)).not.toBeNull();

      const [config] = await testSql`SELECT * FROM server_auto_trigger_configs WHERE server_id = ${refs.serverId}`;
      expect(config).toMatchObject({ autoch_disc_ids: [channelId], autoch_threshold: 6, autoch_threshold_max: 9 });
      const [override] = await testSql`
        SELECT persona_id FROM server_auto_trigger_persona_overrides
        WHERE server_id = ${refs.serverId} AND channel_disc_id = ${channelId}
      `;
      expect(override?.persona_id).toBe(refs.personaId);
    });

    it("can set the threshold and initialize the runtime counter before any channels are configured", async () => {
      const runtime = await configRepository.setAutoChatThreshold(refs.serverId, refs.personaId, 6, 9, 7);
      expect(runtime).toMatchObject({ autoch_counter: 0, autoch_next_target: 7 });
      const [config] = await testSql`SELECT * FROM server_auto_trigger_configs WHERE server_id = ${refs.serverId}`;
      expect(config).toMatchObject({ autoch_disc_ids: [], autoch_threshold: 6, autoch_threshold_max: 9 });
    });
  });

  describe("LlmRepository.getLlmsByIds", () => {
    it("returns the same rows as the direct repository SQL call", async () => {
      const allLlms = await llmModelRepo.loadAvailableLlms();
      if (!allLlms || allLlms.length < 2) throw new Error("Need at least 2 seeded LLMs");
      const ids = allLlms.slice(0, 2).map((l) => {
        if (l.llm_id === undefined) throw new Error("Seeded LLM row is missing llm_id");
        return l.llm_id;
      });

      const direct = await testSql.unsafe<{ llm_id: number }[]>(
        `SELECT * FROM llms WHERE llm_id IN (${ids.map((_, index) => `$${index + 1}`).join(", ")})`,
        ids,
      );
      const via = await llmModelRepo.getLlmsByIds(ids);
      expect(via.map((l) => l.llm_id).sort()).toEqual(direct.map((l) => l.llm_id).sort());
    });
  });

  it.skip("[REGRESSION PROBE] missing invalidation in register() would fail cache test", async () => {
    // To prove: remove the `invalidateUserCache` call from UserRepository.register()
    // and confirm the cache-side-effect test above fails.
    clearUserCache();
    await getCachedUserRow(REPO_USER_ID);
    await userRepository.register(REPO_USER_ID, "_rt_probe", "en");
    const fresh = await getCachedUserRow(REPO_USER_ID);
    expect(fresh).not.toBeNull();
  });

  it.skip("[REGRESSION PROBE] wrong delegation in loadAvailableLlms() would fail parity test", async () => {
    // To prove: make llmRepository.loadAvailableLlms() return [] unconditionally
    // and confirm the parity test above fails.
    const direct = await llmModelRepo.loadAvailableLlms();
    const via = await llmModelRepo.loadAvailableLlms();
    expect(via).toEqual(direct);
  });
});
