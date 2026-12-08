import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { DB_TESTS_AVAILABLE, executeTestSqlFile, setupTestDb, testSql } from "./setup/testDb";

describe.skipIf(!DB_TESTS_AVAILABLE)("OpenAI-compatible video retirement", () => {
  const migration = "src/db/migrations/154_retire_openai_compatible_video_endpoints.sql";
  const serverDiscId = "_rt_retired_custom_video";
  const userDiscId = "_rt_retired_custom_video_user";

  async function clearFixtures() {
    await testSql`DELETE FROM servers WHERE server_disc_id = ${serverDiscId}`;
    await testSql`DELETE FROM users WHERE user_disc_id = ${userDiscId}`;
  }

  async function connection(
    owner: { serverId: number } | { userId: number },
    label: string,
    capability: "text" | "image" | "video",
    apiStyle: "openai-compatible" | "comfyui",
  ): Promise<number> {
    const [row] = await testSql`
      INSERT INTO custom_endpoint_connections (server_id, user_id, label, capability, api_style, endpoint_url)
      VALUES (
        ${"serverId" in owner ? owner.serverId : null},
        ${"userId" in owner ? owner.userId : null},
        ${label}, ${capability}, ${apiStyle}, ${`https://${label}.example.test/v1`}
      )
      RETURNING connection_id
    `;
    return row.connection_id;
  }

  beforeAll(async () => {
    await setupTestDb();
    await clearFixtures();
  });

  afterAll(clearFixtures);

  it("deletes OpenAI-compatible video connections with their credentials and models, and keeps the rest", async () => {
    const [{ server_id: serverId }] = await testSql`
      INSERT INTO servers (server_disc_id) VALUES (${serverDiscId}) RETURNING server_id
    `;
    const [{ user_id: userId }] = await testSql`
      INSERT INTO users (user_disc_id) VALUES (${userDiscId}) RETURNING user_id
    `;
    const retired = await connection({ serverId }, "juno", "video", "openai-compatible");
    const comfyUiVideo = await connection({ serverId }, "comfy", "video", "comfyui");
    const kept = [
      await connection({ serverId }, "juno", "text", "openai-compatible"),
      await connection({ serverId }, "juno", "image", "openai-compatible"),
      comfyUiVideo,
    ];
    const personalRetired = await connection({ userId }, "mirri", "video", "openai-compatible");
    for (const id of [retired, ...kept]) {
      await testSql`INSERT INTO saved_provider_configs (server_id, provider) VALUES (${serverId}, ${`custom:${id}`})`;
    }
    await testSql`
      INSERT INTO user_saved_provider_configs (user_id, provider) VALUES (${userId}, ${`custom:${personalRetired}`})
    `;
    const videoModels = new Map<number, number>();
    for (const id of [retired, comfyUiVideo]) {
      const [model] = await testSql`
        INSERT INTO video_generation_models (provider, codename, is_scoped_registration)
        VALUES (${`custom:${id}`}, 'fixture/video', true)
        RETURNING video_model_id
      `;
      await testSql`
        INSERT INTO custom_endpoints (connection_id, model_name, model_ref_id)
        VALUES (${id}, 'fixture/video', ${model.video_model_id})
      `;
      videoModels.set(id, model.video_model_id);
    }
    await testSql`
      INSERT INTO server_model_configs (server_id, video_model_id) VALUES (${serverId}, ${videoModels.get(retired)})
      ON CONFLICT (server_id) DO UPDATE SET video_model_id = EXCLUDED.video_model_id
    `;

    await executeTestSqlFile(migration);
    await executeTestSqlFile(migration);

    const connections = await testSql`
      SELECT connection_id FROM custom_endpoint_connections WHERE server_id = ${serverId} OR user_id = ${userId}
    `;
    expect(connections.map((row: { connection_id: number }) => row.connection_id).sort()).toEqual([...kept].sort());
    const serverConfigs = await testSql`SELECT provider FROM saved_provider_configs WHERE server_id = ${serverId}`;
    expect(serverConfigs.map((row: { provider: string }) => row.provider).sort()).toEqual(
      kept.map((id) => `custom:${id}`).sort(),
    );
    expect(await testSql`SELECT 1 FROM user_saved_provider_configs WHERE user_id = ${userId}`).toHaveLength(0);
    const remainingModels = await testSql`
      SELECT video_model_id FROM video_generation_models WHERE video_model_id IN ${testSql([...videoModels.values()])}
    `;
    expect(remainingModels.map((row: { video_model_id: number }) => row.video_model_id)).toEqual([
      videoModels.get(comfyUiVideo),
    ]);
    const [modelConfig] = await testSql`SELECT video_model_id FROM server_model_configs WHERE server_id = ${serverId}`;
    expect(modelConfig.video_model_id).toBeNull();
  });
});
