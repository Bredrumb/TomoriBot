import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import * as leases from "@/utils/cluster/shardLeases";
import { MetricSampleRepository } from "@/utils/db/repositories/MetricSampleRepository";
import { useEnvSandbox } from "../../helpers/env";
import { DB_TESTS_AVAILABLE, setupTestDb, testSql } from "./setup/testDb";

const MARKER = "_rt_metric_retention";

useEnvSandbox(["METRIC_SAMPLE_PRUNE_INTERVAL_MS", "METRIC_SAMPLE_RETENTION_DAYS"]);

async function insertAged(metricName: string, ageDays: number): Promise<void> {
  await testSql`
    INSERT INTO metric_samples (metric_name, fields, created_at)
    VALUES (${metricName}, ${{ marker: MARKER, age_days: ageDays }}, CURRENT_TIMESTAMP - MAKE_INTERVAL(days => ${ageDays}))
  `;
}

describe.skipIf(!DB_TESTS_AVAILABLE)("metric sample retention", () => {
  beforeAll(async () => {
    await setupTestDb();
  });

  afterAll(async () => {
    await testSql`DELETE FROM metric_samples WHERE fields->>'marker' = ${MARKER}`;
  });

  test("prunes each stored metric by its own window and keeps turn_usage for 30 days", async () => {
    for (const [metricName, ageDays] of [
      ["memory_recall", 10],
      ["memory_recall", 20],
      ["rag_retrieval", 15],
      ["turn_usage", 20],
      ["turn_usage", 40],
      ["cache_sizes", 40],
    ] as const) {
      await insertAged(metricName, ageDays);
    }
    const primary = spyOn(leases, "isPrimaryProcess").mockReturnValue(true);
    try {
      await new MetricSampleRepository(testSql).recordSample("panel_failure", { marker: MARKER, age_days: 0 });
    } finally {
      primary.mockRestore();
    }

    const remaining = await testSql<{ metric_name: string; age_days: string }[]>`
      SELECT metric_name, fields->>'age_days' AS age_days
      FROM metric_samples
      WHERE fields->>'marker' = ${MARKER}
      ORDER BY metric_name, (fields->>'age_days')::int
    `;
    expect(remaining.map((row) => `${row.metric_name}:${row.age_days}`)).toEqual([
      "memory_recall:10",
      "panel_failure:0",
      "turn_usage:20",
    ]);
  });
});
