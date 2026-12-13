import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { executeMigrationStatements } from "@/db/migrationRunner";
import { llmModelRepo, llmProviderRepo, serverRepository, userNamingRepository } from "@/utils/db/repositories";
import { DB_TESTS_AVAILABLE, setupTestDb, testSql } from "./setup/testDb";

const PROBE_SERVER = "_jsonb_encoding_probe";
const fallbackMigration = Bun.file(
  new URL("../../../src/db/migrations/161_normalize_fallback_model_refs.sql", import.meta.url),
);

describe.skipIf(!DB_TESTS_AVAILABLE)("JSONB encoding", () => {
  let personaId: number;
  let serverId: number;

  beforeAll(async () => {
    await setupTestDb();
    await testSql`DELETE FROM servers WHERE server_disc_id = ${PROBE_SERVER}`;
    const [server] = await testSql`
      INSERT INTO servers (server_disc_id) VALUES (${PROBE_SERVER}) RETURNING server_id`;
    serverId = server.server_id;
    const [persona] = await testSql`
      INSERT INTO personas (server_id, persona_nickname, persona_lineage_id)
      VALUES (${serverId}, '_jsonb_probe', 55443322) RETURNING persona_id`;
    personaId = persona.persona_id;
  });

  afterAll(async () => {
    await testSql`DELETE FROM servers WHERE server_disc_id = ${PROBE_SERVER}`;
    await testSql`DELETE FROM llms WHERE llm_codename = '_rt_jsonb_fallback'`;
  });

  it("stores persona naming config as JSONB objects reachable by SQL operators", async () => {
    await userNamingRepository.savePersonaConfig(personaId, {
      prefixes: { neutral: "Chief" },
      suffixes: { masculine: "-kun" },
      addressTerms: { neutral: "fam" },
    });

    const [row] = await testSql`
      SELECT
        jsonb_typeof(prefixes) AS prefixes_kind,
        jsonb_typeof(suffixes) AS suffixes_kind,
        jsonb_typeof(address_terms) AS address_terms_kind,
        prefixes ->> 'neutral' AS prefix_value
      FROM persona_naming_configs WHERE persona_id = ${personaId}`;

    expect(row.prefixes_kind).toBe("object");
    expect(row.suffixes_kind).toBe("object");
    expect(row.address_terms_kind).toBe("object");
    expect(row.prefix_value).toBe("Chief");
  });

  it("keeps saved and migrated legacy-only fallbacks visible to model cleanup", async () => {
    const [model] = await testSql<[{ llm_id: number }]>`
      INSERT INTO llms (llm_provider, llm_codename, is_scoped_registration)
      VALUES ('openrouter', '_rt_jsonb_fallback', true) RETURNING llm_id`;
    const id = model.llm_id;
    expect(await llmModelRepo.isLlmStillReferenced(id)).toBe(false);
    await testSql`INSERT INTO saved_provider_configs (server_id, provider) VALUES (${serverId}, 'openrouter')`;
    const saved = await llmProviderRepo.loadSavedProviderConfig(serverId, "openrouter");
    if (!saved) throw new Error("Missing saved provider fixture");
    expect(
      await llmProviderRepo.upsertSavedProviderConfig(serverId, {
        ...saved,
        fallback_model_refs: [{ type: "llm", id }],
      }),
    ).toBe(true);
    const [row] = await testSql`
      SELECT jsonb_typeof(fallback_model_refs) AS kind FROM saved_provider_configs
      WHERE server_id = ${serverId} AND provider = 'openrouter'`;
    expect(row.kind).toBe("array");
    expect(await llmModelRepo.isLlmStillReferenced(id)).toBe(true);

    await testSql`UPDATE saved_provider_configs SET fallback_model_refs =
      ${[{ type: "custom_endpoint", id }, { type: "llm", id: id + 1 }]}
      WHERE server_id = ${serverId} AND provider = 'openrouter'`;
    expect(await llmModelRepo.isLlmStillReferenced(id)).toBe(false);
    await testSql`INSERT INTO server_model_configs (server_id, fallback_llm_ids)
      VALUES (${serverId}, to_jsonb(${JSON.stringify([id])}::text))`;
    await executeMigrationStatements(testSql, await fallbackMigration.text());
    expect(await llmModelRepo.isLlmStillReferenced(id)).toBe(true);
  });

  it("repairs encoded fallback chains once, preserving order, unreadable values and restored arrays", async () => {
    const chain = [
      { type: "custom_endpoint", id: 4 },
      { type: "llm", id: 8 },
    ];
    const encoded = JSON.stringify(chain);
    await testSql`
      INSERT INTO saved_provider_configs (server_id, provider, fallback_model_refs)
      VALUES (${serverId}, 'google', to_jsonb(${encoded}::text)),
             (${serverId}, 'novelai', to_jsonb('[broken'::text))`;
    await testSql`INSERT INTO server_chat_configs (server_id, fallback_model_refs)
      VALUES (${serverId}, to_jsonb(${encoded}::text))`;
    const migration = await fallbackMigration.text();
    await executeMigrationStatements(testSql, migration);
    await executeMigrationStatements(testSql, migration);
    const saved = await testSql<Array<{ fallback_model_refs: unknown }>>`
      SELECT fallback_model_refs FROM saved_provider_configs
      WHERE server_id = ${serverId} AND provider IN ('google', 'novelai') ORDER BY provider`;
    expect(saved.map((row) => row.fallback_model_refs)).toEqual([chain, "[broken"]);
    const backup = await serverRepository.toExportShape(PROBE_SERVER);
    if (!backup?.chat) throw new Error("Missing chat config");
    expect(backup.chat.fallback_model_refs).toEqual(chain);
    expect(await serverRepository.fromExportShape(PROBE_SERVER, backup)).toBe(true);
    const [restored] = await testSql`
      SELECT fallback_model_refs, llm_logit_biases FROM server_chat_configs WHERE server_id = ${serverId}`;
    expect(restored.fallback_model_refs).toEqual(chain);
    expect(restored.llm_logit_biases).toEqual(backup.chat.llm_logit_biases);
  });

  it("stores custom endpoint extra_config as a JSONB object", async () => {
    await llmProviderRepo.upsertCustomEndpoint({
      serverId,
      userId: null,
      label: "_jsonb_probe_endpoint",
      capability: "text",
      apiStyle: "openai-compatible",
      endpointUrl: "https://example.invalid/v1",
      modelName: "jsonb-probe-model",
      requiresAuth: false,
      extraConfig: { headers: { "x-probe": "1" } },
    });

    const [row] = await testSql`
      SELECT jsonb_typeof(ce.extra_config) AS kind, ce.extra_config #>> '{headers,x-probe}' AS header_value
      FROM custom_endpoints ce
      JOIN custom_endpoint_connections cec ON ce.connection_id = cec.connection_id
      WHERE cec.server_id = ${serverId} AND cec.label = '_jsonb_probe_endpoint'`;

    expect(row.kind).toBe("object");
    expect(row.header_value).toBe("1");
  });
});
