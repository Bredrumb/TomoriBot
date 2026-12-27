import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { SERVER_SKILL_LIMIT } from "@/types/serverSkill";
import { skillRepository, userRepository } from "@/utils/db/repositories";
import { FIXTURE_IDS, cleanupFixtures, insertFixtures, type FixtureRefs } from "./setup/fixtures";
import { DB_TESTS_AVAILABLE, setupTestDb, testSql } from "./setup/testDb";

describe.skipIf(!DB_TESTS_AVAILABLE)("Server — regression", () => {
  let refs: FixtureRefs;

  beforeAll(async () => {
    await setupTestDb();
    refs = await insertFixtures(testSql);
  });

  afterAll(async () => {
    await cleanupFixtures(testSql);
  });

  it("keeps manual skills out of discovery and rejects stale bulk removal after a concurrent edit", async () => {
    const { serverId } = refs;
    const manual = { name: "Café", purpose: "", prompt: "Describe a café." };
    const visible = { name: "Check", purpose: "Check the plan", prompt: "List any missing steps." };
    await testSql.begin((tx) => skillRepository.replace(serverId, [manual], tx));
    expect(await skillRepository.add(serverId, { ...manual, name: "CAFE\u0301" })).toBe("duplicate");
    expect(await skillRepository.add(serverId, visible)).toBe("success");
    const [first, second] = await skillRepository.list(serverId);
    expect(await skillRepository.options(serverId)).toEqual([
      { skill_id: second.skill_id, name: visible.name, purpose: visible.purpose },
    ]);
    expect(await skillRepository.findByName(serverId, "CHECK")).toEqual(second);
    expect(await skillRepository.edit(serverId, second, manual)).toBe("duplicate");
    const edited = { ...visible, purpose: "" };
    expect(await skillRepository.edit(serverId, second, edited)).toBe("success");
    expect(await skillRepository.options(serverId)).toBeEmpty();
    expect(await skillRepository.edit(serverId, second, visible)).toBe("stale");
    expect(await skillRepository.remove(serverId, [first, second])).toBe("stale");
    expect(await skillRepository.remove(serverId, [first])).toBe("success");
    expect(await skillRepository.list(serverId)).toEqual([{ ...edited, skill_id: second.skill_id }]);
  });

  it("admits only one concurrent skill addition when the guild has one slot left", async () => {
    const { serverId } = refs;
    const skill = (name: string) => ({ name, purpose: "", prompt: "Continue the scene." });
    const skills = Array.from({ length: SERVER_SKILL_LIMIT - 1 }, (_, i) => skill(`Scene ${i}`));
    await testSql.begin((tx) => skillRepository.replace(serverId, skills, tx));
    const results = await Promise.all([
      skillRepository.add(serverId, skill("First")),
      skillRepository.add(serverId, skill("Second")),
    ]);
    expect(results.sort()).toEqual(["limit", "success"]);
    expect(await skillRepository.list(serverId)).toHaveLength(SERVER_SKILL_LIMIT);
  });

  it("isBlacklisted returns false for a user not in the blacklist", async () => {
    const result = await userRepository.isBlacklisted(FIXTURE_IDS.serverDiscId, FIXTURE_IDS.userDiscId);
    expect(result).toBe(false);
  });

  it("isBlacklisted returns false for a completely unknown server+user pair", async () => {
    const result = await userRepository.isBlacklisted("_rt_unknown_server", "_rt_unknown_user");
    expect(result).toBe(false);
  });

  it("blacklist membership and member IDs reflect insertion and removal", async () => {
    await testSql`
      INSERT INTO personalization_blacklist (server_id, user_disc_id)
      VALUES (${refs.serverId}, ${FIXTURE_IDS.userDiscId})
      ON CONFLICT DO NOTHING
    `;

    expect(await userRepository.isBlacklisted(FIXTURE_IDS.serverDiscId, FIXTURE_IDS.userDiscId)).toBe(true);
    expect(await userRepository.getBlacklistedMemberIds(refs.serverId)).toContain(FIXTURE_IDS.userDiscId);

    await testSql`
      DELETE FROM personalization_blacklist
      WHERE server_id = ${refs.serverId} AND user_disc_id = ${FIXTURE_IDS.userDiscId}
    `;

    expect(await userRepository.isBlacklisted(FIXTURE_IDS.serverDiscId, FIXTURE_IDS.userDiscId)).toBe(false);
    expect(await userRepository.getBlacklistedMemberIds(refs.serverId)).not.toContain(FIXTURE_IDS.userDiscId);
  });

  // Runs sqlSetupServer's alter-rename UPDATE directly because setup() requires a Guild and seeded preset.
  it("setup's guard renames a colliding alter so the default-named main persona can insert", async () => {
    const defaultName = "Tomori";

    const [alter] = await testSql`
      INSERT INTO personas (server_id, persona_nickname, is_alter)
      VALUES (${refs.serverId}, ${defaultName}, true)
      RETURNING persona_id
    `;

    await testSql`
      UPDATE personas
      SET persona_nickname = persona_nickname || ' [dup-' || persona_id::TEXT || ']'
      WHERE server_id = ${refs.serverId}
        AND is_alter = true
        AND lower(btrim(persona_nickname)) = lower(btrim(${defaultName}))
    `;

    const [renamed] = await testSql`
      SELECT persona_nickname FROM personas WHERE persona_id = ${alter.persona_id}
    `;
    expect(renamed.persona_nickname).toBe(`${defaultName} [dup-${alter.persona_id}]`);

    // The fixture main persona keeps its own name: the guard is scoped to alters.
    const [mainPersona] = await testSql`
      SELECT persona_nickname FROM personas WHERE persona_id = ${refs.personaId}
    `;
    expect(mainPersona.persona_nickname).toBe("_rt_persona");

    const [claimed] = await testSql`
      INSERT INTO personas (server_id, persona_nickname, is_alter)
      VALUES (${refs.serverId}, ${defaultName}, true)
      RETURNING persona_id
    `;
    expect(claimed.persona_id).toBeGreaterThan(0);

    await testSql`
      DELETE FROM personas WHERE persona_id IN (${alter.persona_id}, ${claimed.persona_id})
    `;
  });

  it("setup's guard is a no-op when no alter holds the default name", async () => {
    const [before] = await testSql`
      SELECT count(*)::int AS n FROM personas WHERE server_id = ${refs.serverId}
    `;

    await testSql`
      UPDATE personas
      SET persona_nickname = persona_nickname || ' [dup-' || persona_id::TEXT || ']'
      WHERE server_id = ${refs.serverId}
        AND is_alter = true
        AND lower(btrim(persona_nickname)) = lower(btrim('Tomori'))
    `;

    const [after] = await testSql`
      SELECT count(*)::int AS n FROM personas
      WHERE server_id = ${refs.serverId} AND persona_nickname LIKE '% [dup-%'
    `;
    expect(after.n).toBe(0);
    expect(before.n).toBeGreaterThan(0);
  });
});
