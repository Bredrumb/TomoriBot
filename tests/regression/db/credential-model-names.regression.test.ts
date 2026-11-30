import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { llmModelRepo } from "@/utils/db/repositories/LlmModelRepository";
import { cleanupFixtures, insertFixtures, type FixtureRefs } from "./setup/fixtures";
import { DB_TESTS_AVAILABLE, executeTestSqlFile, setupTestDb, testSql } from "./setup/testDb";

const MIGRATION = "src/db/migrations/147_redact_credential_model_names.sql";
const GOOGLE_KEY = "AQ.SyntheticTestKey0123456789abcdefghijklmnop_-";
const OPENAI_KEY = "sk-proj-1234567890abcdef1234567890";
const SEGMENTED_KEY = `${GOOGLE_KEY}.secondSegment_123`;
const BEARER = "Bearer abcdefghijklmnopqrstuvwxyz0123==";
const ORDINARY_MODEL = "gemini-2.5-flash-tuned";
const CAPS = {
  hasTools: false,
  seesImages: false,
  seesVideos: false,
  seesYoutube: false,
  supportsStructuredOutput: false,
};

// Regression: API keys pasted into model-name fields were stored as codenames, copied into the description columns
// that model pickers display, and copied into stats and samples.
describe.skipIf(!DB_TESTS_AVAILABLE)("credential-shaped model name redaction", () => {
  let fixture: FixtureRefs;
  let keyModelId: number;
  let ordinaryModelId: number;
  let embeddingModelId: number;
  let sampleId: number;
  let errorLogId: number;

  beforeAll(async () => {
    await setupTestDb();
    fixture = await insertFixtures(testSql);
    keyModelId = (await llmModelRepo.upsertScopedLlm(GOOGLE_KEY, CAPS, "google")) as number;
    ordinaryModelId = (await llmModelRepo.upsertScopedLlm(ORDINARY_MODEL, CAPS, "google")) as number;
    embeddingModelId = (await llmModelRepo.upsertScopedEmbeddingModel(OPENAI_KEY)) as number;

    for (const [metricKey, count] of [
      [GOOGLE_KEY, 5],
      [OPENAI_KEY, 7],
      ["[REDACTED]", 11],
      [ORDINARY_MODEL, 13],
    ] as const) {
      await testSql`
        INSERT INTO stat_counters (server_id, user_id, persona_lineage_id, metric, metric_key, bucket, count)
        VALUES (${fixture.serverId}, ${fixture.userId}, 0, 'tokens_in', ${metricKey}, '2026-11-01', ${count})
      `;
    }

    const [sample] = await testSql<{ metric_sample_id: number }[]>`
      INSERT INTO metric_samples (metric_name, fields)
      VALUES ('turn_usage', ${{ provider: "google", model: GOOGLE_KEY, input_tokens: 10 }})
      RETURNING metric_sample_id
    `;
    sampleId = sample.metric_sample_id;

    const [errorLog] = await testSql<{ error_log_id: number }[]>`
      INSERT INTO error_logs (error_type, error_message, error_metadata)
      VALUES ('ProviderStreamError', ${`Model ${OPENAI_KEY} failed with ${SEGMENTED_KEY} and ${BEARER} sent`},
              ${{ model: GOOGLE_KEY }})
      RETURNING error_log_id
    `;
    errorLogId = errorLog.error_log_id;

    await executeTestSqlFile(MIGRATION);
  });

  afterAll(async () => {
    await testSql`DELETE FROM stat_counters WHERE server_id = ${fixture.serverId}`;
    await testSql`DELETE FROM metric_samples WHERE metric_sample_id = ${sampleId}`;
    await testSql`DELETE FROM error_logs WHERE error_log_id = ${errorLogId}`;
    await testSql`DELETE FROM llms WHERE llm_id IN (${keyModelId}, ${ordinaryModelId})`;
    await testSql`DELETE FROM embedding_models WHERE embedding_model_id = ${embeddingModelId}`;
    await cleanupFixtures(testSql);
  });

  it("renames credential models and every displayed copy, leaving ordinary names alone", async () => {
    const rows = await testSql<
      { llm_id: number; llm_codename: string; llm_description: string; descriptions: unknown }[]
    >`
      SELECT llm_id, llm_codename, llm_description, descriptions FROM llms WHERE llm_id IN (${keyModelId}, ${ordinaryModelId})
    `;
    const byId = new Map(rows.map((row) => [row.llm_id, row]));
    const redacted = `redacted-model-${keyModelId}`;
    expect(byId.get(keyModelId)).toMatchObject({
      llm_codename: redacted,
      llm_description: redacted,
      descriptions: { "en-US": redacted },
    });
    expect(byId.get(ordinaryModelId)).toMatchObject({ llm_codename: ORDINARY_MODEL, llm_description: ORDINARY_MODEL });

    const [embedding] = await testSql<{ codename: string; model_family: string; model_description: string }[]>`
      SELECT codename, model_family, model_description FROM embedding_models WHERE embedding_model_id = ${embeddingModelId}
    `;
    expect(JSON.stringify(embedding)).not.toContain(OPENAI_KEY);
    expect(embedding.model_family).toBe(`redacted-model-${embeddingModelId}`);
  });

  it("merges credential-keyed counters into the redacted key without losing totals", async () => {
    const rows = await testSql<{ metric_key: string; count: string }[]>`
      SELECT metric_key, count FROM stat_counters WHERE server_id = ${fixture.serverId} AND metric = 'tokens_in'
    `;
    const counts = Object.fromEntries(rows.map((row) => [row.metric_key, Number(row.count)]));
    expect(counts).toEqual({ "[REDACTED]": 23, [ORDINARY_MODEL]: 13 });
  });

  it("scrubs whole credentials from metric samples and error logs while keeping valid JSON", async () => {
    const [sample] = await testSql<{ fields: Record<string, unknown> }[]>`
      SELECT fields FROM metric_samples WHERE metric_sample_id = ${sampleId}
    `;
    expect(sample.fields).toEqual({ provider: "google", model: "[REDACTED]", input_tokens: 10 });

    const [errorLog] = await testSql<{ error_message: string; error_metadata: Record<string, unknown> }[]>`
      SELECT error_message, error_metadata FROM error_logs WHERE error_log_id = ${errorLogId}
    `;
    for (const leaked of [OPENAI_KEY, "secondSegment_123", "abcdefghijklmnopqrstuvwxyz0123", "=="]) {
      expect(errorLog.error_message).not.toContain(leaked);
    }
    expect(errorLog.error_metadata).toEqual({ model: "[REDACTED]" });
  });
});
