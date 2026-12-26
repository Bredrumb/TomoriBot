import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { buildDanbooruTagCard } from "@/tools/functionCalls/danbooruTools";
import { processEmbedsFromMessage } from "@/utils/chat/contextEmbeds";
import { minimalNoticeRefRepository } from "@/utils/db/repositories/MinimalNoticeRefRepository";
import { formatMinimalNoticeBody, resolveMinimalNoticeBodies } from "@/utils/discord/minimalNoticeBodies";
import { buildNoticeContainer } from "@/utils/discord/ui/statusComponents";
import { initializeLocalizer } from "@/utils/text/localizer";
import { cleanupFixtures, insertFixtures, type FixtureRefs } from "./setup/fixtures";
import { DB_TESTS_AVAILABLE, setupTestDb, testSql } from "./setup/testDb";

const MESSAGE_IDS = {
  serverMemory: "_rt_minimal_server_memory",
  personalMemory: "_rt_minimal_personal_memory",
  task: "_rt_minimal_task",
};

describe.skipIf(!DB_TESTS_AVAILABLE)("Minimal notice refs — regression", () => {
  let refs: FixtureRefs;
  let personalMemoryId: number;

  beforeAll(async () => {
    await setupTestDb();
    await initializeLocalizer();
    refs = await insertFixtures(testSql);

    const [serverMemory] = await testSql<Array<{ server_memory_id: number }>>`
      INSERT INTO server_memories (server_id, persona_id, persona_lineage_id, user_id, content, tags)
      VALUES (${refs.serverId}, ${refs.personaId}, ${refs.personaLineageId}, ${refs.userId}, 'Juno runs the art channel', ARRAY['art']::TEXT[])
      RETURNING server_memory_id
    `;
    const [personalMemory] = await testSql<Array<{ personal_memory_id: number }>>`
      INSERT INTO personal_memories (user_id, persona_lineage_id, content, tags)
      VALUES (${refs.userId}, ${refs.personaLineageId}, '{user} likes tea', ARRAY[]::TEXT[])
      RETURNING personal_memory_id
    `;
    const [reminder] = await testSql<Array<{ reminder_id: number }>>`
      INSERT INTO reminders (server_id, channel_disc_id, user_discord_id, user_nickname, reminder_purpose, reminder_time)
      VALUES (${refs.serverId}, '_rt_channel', '_rt_user', 'Mirri', 'water the plants', NOW() + INTERVAL '1 day')
      RETURNING reminder_id
    `;
    personalMemoryId = personalMemory.personal_memory_id;

    await minimalNoticeRefRepository.record(MESSAGE_IDS.serverMemory, {
      kind: "server_memory",
      id: serverMemory.server_memory_id,
    });
    await minimalNoticeRefRepository.record(MESSAGE_IDS.personalMemory, {
      kind: "personal_memory",
      id: personalMemoryId,
    });
    await minimalNoticeRefRepository.record(MESSAGE_IDS.task, { kind: "task", id: reminder.reminder_id });
  });

  afterAll(async () => {
    await testSql`DELETE FROM minimal_notice_refs WHERE message_disc_id LIKE '_rt_minimal_%'`;
    await cleanupFixtures(testSql);
  });

  it("resolves each kind against its own live row", async () => {
    const rows = await minimalNoticeRefRepository.resolveByMessageIds(Object.values(MESSAGE_IDS));

    const serverRow = rows.get(MESSAGE_IDS.serverMemory);
    expect(serverRow?.memory_content).toBe("Juno runs the art channel");
    expect(serverRow?.memory_tags).toEqual(["art"]);
    expect(rows.get(MESSAGE_IDS.personalMemory)?.memory_content).toBe("{user} likes tea");
    expect(rows.get(MESSAGE_IDS.task)?.reminder_purpose).toBe("water the plants");
    // IDs are per table, so a task must never pick up a memory that happens to share its number.
    expect(rows.get(MESSAGE_IDS.task)?.memory_content).toBeNull();
  });

  it("leaves no body once the referenced row is deleted", async () => {
    await testSql`DELETE FROM personal_memories WHERE personal_memory_id = ${personalMemoryId}`;

    const rows = await minimalNoticeRefRepository.resolveByMessageIds([MESSAGE_IDS.personalMemory]);
    const row = rows.get(MESSAGE_IDS.personalMemory);
    expect(row).toBeDefined();
    if (!row) return;
    expect(formatMinimalNoticeBody(row)).toBeNull();
  });

  it("restores the full Danbooru card only for the matching message ID in context", async () => {
    const id = "_rt_minimal_danbooru";
    const locale = "en-US";
    const body = buildDanbooruTagCard(locale, {
      results: [{ query: "mirri", tag: "mirri", category: "character", post_count: 30, status: "exact" }],
      characters: [{ tag: "mirri", signature_tags: ["red scarf", "white hat"] }],
    });
    expect(await minimalNoticeRefRepository.record(id, { kind: "danbooru_tags", body })).toBe(true);

    const options = { locale, titleKey: "tools.danbooru.tags_title", description: body };
    const minimal = buildNoticeContainer({ ...options, minimal: true });
    const bodies = await resolveMinimalNoticeBodies([
      { id, components: minimal },
      { id: "_rt_minimal_missing", components: minimal },
    ]);
    expect(bodies.get(id)).toEqual({ text: body });
    expect(bodies.has("_rt_minimal_missing")).toBe(false);

    const context = (components: readonly unknown[], minimalNoticeBody?: string) =>
      processEmbedsFromMessage({
        embeds: [],
        components,
        minimalNoticeBody,
        content: "",
        imageAttachments: [],
        isTomoriAuthoredMessage: true,
        selfDebugEnabled: false,
        tomoriNickname: "Juno",
      });
    const restored = context(minimal, bodies.get(id)?.text);
    expect(restored.content).toContain(body);
    expect(restored).toEqual(context(buildNoticeContainer(options)));
  });

  it("stores a text-only gesture's reason for its message without generation metadata", async () => {
    const messageId = "_rt_minimal_gesture";
    const body = "Thanks for the handmade scarf!";
    expect(await minimalNoticeRefRepository.record(messageId, { kind: "interaction_reason", body })).toBe(true);

    const row = (await minimalNoticeRefRepository.resolveByMessageIds([messageId])).get(messageId);
    expect(row).toMatchObject({
      ref_kind: "interaction_reason",
      notice_body: body,
      generation_source: null,
      generation_prompt: null,
    });
    if (!row) throw new Error("Missing gesture reason");
    expect(formatMinimalNoticeBody(row)).toBeNull();
  });

  it("hides both kinds of gesture reasons after 30 days even before pruning", async () => {
    const text = "_rt_minimal_text_reason";
    const illustrated = "_rt_minimal_illustrated_reason";
    const body = "Thanks for the scarf!";
    expect(await minimalNoticeRefRepository.record(text, { kind: "interaction_reason", body })).toBe(true);
    expect(
      await minimalNoticeRefRepository.record(illustrated, {
        kind: "generation",
        source: { provider: "openrouter", model: "fixture/first-model", interactionReason: body },
        prompt: "a red scarf",
      }),
    ).toBe(true);
    const ids = [text, illustrated];
    await testSql`
      UPDATE minimal_notice_refs SET created_at = NOW() - INTERVAL '30 days' + INTERVAL '1 minute'
      WHERE message_disc_id = ANY(${testSql.array(ids, "TEXT")})
    `;
    expect((await minimalNoticeRefRepository.resolveByMessageIds(ids)).size).toBe(2);
    await testSql`
      UPDATE minimal_notice_refs SET created_at = created_at - INTERVAL '2 minutes'
      WHERE message_disc_id = ANY(${testSql.array(ids, "TEXT")})
    `;
    const rows = await minimalNoticeRefRepository.resolveByMessageIds([...ids, MESSAGE_IDS.task]);
    expect(rows.has(MESSAGE_IDS.task)).toBe(true);
    expect(rows.has(text)).toBe(false);
    expect(rows.has(illustrated)).toBe(false);
    expect(await minimalNoticeRefRepository.pruneExpired()).toBeGreaterThanOrEqual(ids.length);
  });

  it("preserves the delivered generation source when model selections change", async () => {
    const messageId = "_rt_minimal_generation";
    const source = { provider: "openrouter", model: "fixture/first-model", interactionReason: "sharing snacks" };
    const prompt = "a lighthouse at dusk, {user} waving from the shore";
    expect(await minimalNoticeRefRepository.record(messageId, { kind: "generation", source, prompt })).toBe(true);
    expect(
      await minimalNoticeRefRepository.record(messageId, {
        kind: "generation",
        source: { provider: "novelai", model: "fixture/next-model" },
        prompt: "a different prompt",
      }),
    ).toBe(true);
    const row = (await minimalNoticeRefRepository.resolveByMessageIds([messageId])).get(messageId);
    expect(row?.generation_source).toEqual(source);
    expect(row?.generation_prompt).toBe(prompt);
    expect(row?.ref_id).toBeNull();
    if (!row) throw new Error("Missing generated media source");
    expect(formatMinimalNoticeBody(row)).toContain(source.model);
  });

  it("stores a voice message's spoken text without a provider or model", async () => {
    const messageId = "_rt_minimal_voice";
    const spokenText = "See you at the lighthouse tonight.";
    expect(await minimalNoticeRefRepository.record(messageId, { kind: "voice", spokenText })).toBe(true);

    const row = (await minimalNoticeRefRepository.resolveByMessageIds([messageId])).get(messageId);
    expect(row?.ref_kind).toBe("voice");
    expect(row?.generation_prompt).toBe(spokenText);
    expect(row?.generation_source).toBeNull();
    if (!row) throw new Error("Missing voice record");
    expect(formatMinimalNoticeBody(row)).toBeNull();
  });
});
