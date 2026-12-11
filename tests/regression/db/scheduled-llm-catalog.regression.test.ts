import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { seedModelsFromCatalog } from "@/db/seed/catalog/modelSeed";
import { getCachedLLM, initializeLLMCache } from "@/utils/cache/llmCache";
import { replaceCachedLlms } from "@/utils/cache/llmCacheStore";
import { llmModelRepo } from "@/utils/db/repositories/LlmModelRepository";
import { cleanupFixtures, insertFixtures } from "./setup/fixtures";
import { DB_TESTS_AVAILABLE, setupTestDb, testSql } from "./setup/testDb";

const BEFORE_CUTOFFS = "2026-12-14";

function scheduledModels() {
  return testSql<
    {
      llm_id: number;
      llm_provider: string;
      llm_codename: string;
      llm_description: string;
      is_deprecated: boolean;
      input: number;
      output: number;
    }[]
  >`
    SELECT llm_id, llm_provider, llm_codename, llm_description, is_deprecated,
           input_price_per_million::float8 AS input, output_price_per_million::float8 AS output
    FROM llms
    WHERE (llm_provider = 'google' AND llm_codename = 'gemini-2.5-pro')
       OR (llm_provider IN ('google', 'vertex', 'vertexexpress')
           AND llm_codename IN ('gemini-4-argon', 'gemini-3.6-flash', 'gemini-3.7-flash', 'gemini-3.8-flash'))
    ORDER BY llm_provider, llm_codename
  `;
}

describe.skipIf(!DB_TESTS_AVAILABLE)("Scheduled LLM catalog changes", () => {
  beforeAll(setupTestDb);
  afterAll(async () => {
    await cleanupFixtures(testSql);
    await seedModelsFromCatalog(testSql);
    replaceCachedLlms([]);
  });

  it("applies each cutoff during runtime and produces the same catalog during database initialization", async () => {
    await seedModelsFromCatalog(testSql, BEFORE_CUTOFFS);
    const before = await scheduledModels();
    const argon = before.find((row) => row.llm_provider === "google" && row.llm_codename === "gemini-4-argon");
    if (!argon) throw new Error("Google Argon missing from the catalog");
    expect(argon.is_deprecated).toBe(false);
    const { serverId } = await insertFixtures(testSql);
    await testSql`
      UPDATE server_chat_configs SET response_reviewer_llm_id = ${argon.llm_id} WHERE server_id = ${serverId}
    `;
    await testSql`
      INSERT INTO server_natural_nudge_configs (server_id, llm_id, checker_llm_id)
      VALUES (${serverId}, ${argon.llm_id}, ${argon.llm_id})
    `;

    expect(await llmModelRepo.applyScheduledLlmChanges(BEFORE_CUTOFFS, testSql)).toBe(0);
    await initializeLLMCache();
    expect(getCachedLLM(argon.llm_id)?.is_deprecated).toBe(false);
    await llmModelRepo.applyScheduledLlmChanges("2026-12-15", testSql);
    expect(getCachedLLM(argon.llm_id)?.is_deprecated).toBe(true);
    const afterArgon = await scheduledModels();
    expect(afterArgon).toEqual(
      before.map((row) =>
        row.llm_id === argon.llm_id
          ? { ...row, is_deprecated: true, llm_description: expect.stringContaining("gemini-4-carbon") }
          : row,
      ),
    );
    const [pins] = await testSql`
      SELECT response_reviewer_llm_id, llm_id, checker_llm_id
      FROM server_chat_configs JOIN server_natural_nudge_configs USING (server_id)
      WHERE server_id = ${serverId}
    `;
    expect(pins).toEqual({ response_reviewer_llm_id: null, llm_id: null, checker_llm_id: null });

    expect(await llmModelRepo.applyScheduledLlmChanges("2026-12-31", testSql)).toBe(0);
    await llmModelRepo.applyScheduledLlmChanges("2027-01-01", testSql);
    const afterPricing = await scheduledModels();
    expect(afterPricing).toEqual(
      afterArgon.map((row) => (row.llm_codename === "gemini-4-argon" ? row : { ...row, input: 1.5, output: 7.5 })),
    );

    await llmModelRepo.applyScheduledLlmChanges("2027-01-28", testSql);
    const afterRetirement = await scheduledModels();
    expect(afterRetirement).toEqual(
      afterPricing.map((row) =>
        row.llm_provider === "vertex" && ["gemini-3.6-flash", "gemini-3.7-flash"].includes(row.llm_codename)
          ? { ...row, is_deprecated: true, llm_description: expect.stringContaining("gemini-4-hydrogen") }
          : row,
      ),
    );
    expect(await llmModelRepo.applyScheduledLlmChanges("2027-01-28", testSql)).toBe(0);

    await seedModelsFromCatalog(testSql, "2027-01-28");
    expect(await scheduledModels()).toEqual(afterRetirement);
  });
});
