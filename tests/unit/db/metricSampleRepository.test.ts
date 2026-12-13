import { afterEach, beforeAll, beforeEach, describe, expect, it, spyOn } from "bun:test";
import type { sql } from "@/utils/db/client";
import * as leases from "@/utils/cluster/shardLeases";
import { useEnvSandbox } from "../../helpers/env";
import { stubLogMembers } from "../../helpers/mockSurface";

const queries: string[] = [];
const insertValues: unknown[][] = [];
const deleteValues: unknown[][] = [];
const STORED_METRIC_NAMES = ["cache_sizes", "memory_recall", "rag_retrieval", "turn_usage"];
let insertRejection: Error | null = null;

// Injected SQL client avoids `mock.module` because Bun registers module mocks permanently across test files.
function fakeSql(strings: TemplateStringsArray, ...values: unknown[]): Promise<unknown[]> {
  const text = strings.join(" ? ").replace(/\s+/g, " ").trim();
  queries.push(text);
  if (text.startsWith("INSERT")) insertValues.push(values);
  if (text.startsWith("DELETE")) deleteValues.push(values);
  if (insertRejection && text.startsWith("INSERT")) {
    return Promise.reject(insertRejection);
  }
  if (text.startsWith("WITH RECURSIVE metric_names")) {
    return Promise.resolve(STORED_METRIC_NAMES.map((metric_name) => ({ metric_name })));
  }
  return Promise.resolve([]);
}

const injectedSql = fakeSql as unknown as typeof sql;

stubLogMembers({ warn: () => {} });

let MetricSampleRepository: typeof import("@/utils/db/repositories/MetricSampleRepository").MetricSampleRepository;

beforeAll(async () => {
  ({ MetricSampleRepository } = await import("@/utils/db/repositories/MetricSampleRepository"));
});

useEnvSandbox(["METRIC_SAMPLE_PRUNE_INTERVAL_MS", "METRIC_SAMPLE_RETENTION_DAYS"]);

let primarySpy: ReturnType<typeof spyOn<typeof leases, "isPrimaryProcess">>;

beforeEach(() => {
  primarySpy = spyOn(leases, "isPrimaryProcess").mockReturnValue(true);
  queries.length = 0;
  insertValues.length = 0;
  deleteValues.length = 0;
  insertRejection = null;
});

afterEach(() => {
  primarySpy.mockRestore();
});

const inserts = () => queries.filter((q) => q.startsWith("INSERT"));
const pruneRounds = () => queries.filter((q) => q.startsWith("WITH RECURSIVE metric_names"));

describe("MetricSampleRepository", () => {
  it("redacts stored metric credentials without changing numeric fields or the caller payload", async () => {
    const repository = new MetricSampleRepository(injectedSql);
    const key = `sk-proj-${"synthetic".repeat(5)}`;
    const password = "synthetic-database-password";
    for (const model of [
      key,
      JSON.stringify({ apiKey: password }),
      `https://example.com/metrics?api_key=${password}`,
    ]) {
      const fields = {
        model,
        provider: "google",
        source: "estimated",
        input_tokens: 1250,
        output_tokens: 0,
        cache_read_tokens: "unknown",
        cache_write_tokens: "unknown",
      };
      await repository.recordSample("turn_usage", fields);

      const stored = insertValues.at(-1);
      const serialized = JSON.stringify(stored);
      expect(serialized).not.toContain(key);
      expect(serialized).not.toContain(password);
      expect(stored?.[1]).toMatchObject({
        provider: fields.provider,
        source: fields.source,
        input_tokens: fields.input_tokens,
        output_tokens: fields.output_tokens,
        cache_read_tokens: fields.cache_read_tokens,
        cache_write_tokens: fields.cache_write_tokens,
      });
      expect(typeof stored?.[1]).toBe("object");
      expect(fields.model).toBe(model);
    }
  });

  it("records a sample and prunes on the first write", async () => {
    const repository = new MetricSampleRepository(injectedSql);
    await repository.recordSample("cache_sizes", { heap_used_mb: 312 });

    expect(inserts()).toHaveLength(1);
    expect(inserts()[0]).toContain("INSERT INTO metric_samples");
    expect(pruneRounds()).toHaveLength(1);
  });

  it("prunes each stored metric by name, keeping per-turn recall and RAG series for 14 days", async () => {
    const repository = new MetricSampleRepository(injectedSql);
    await repository.recordSample("cache_sizes", { heap_used_mb: 312 });

    expect(new Map(deleteValues.map(([name, days]) => [name, days]))).toEqual(
      new Map<unknown, unknown>([
        ["cache_sizes", 30],
        ["memory_recall", 14],
        ["rag_retrieval", 14],
        ["turn_usage", 30],
      ]),
    );
  });

  it("never keeps a short-retention metric longer than a smaller configured default", async () => {
    process.env.METRIC_SAMPLE_RETENTION_DAYS = "7";
    const repository = new MetricSampleRepository(injectedSql);
    await repository.recordSample("cache_sizes", { heap_used_mb: 312 });

    expect(deleteValues.map(([, days]) => days)).toEqual(STORED_METRIC_NAMES.map(() => 7));
  });

  // Production has no pg_cron and skips schema management, so this gate is the only safeguard against unbounded growth.
  it("prunes again once the interval has elapsed", async () => {
    process.env.METRIC_SAMPLE_PRUNE_INTERVAL_MS = "1";
    const repository = new MetricSampleRepository(injectedSql);

    await repository.recordSample("cache_sizes", { heap_used_mb: 1 });
    await new Promise((resolve) => setTimeout(resolve, 5));
    await repository.recordSample("cache_sizes", { heap_used_mb: 2 });

    expect(pruneRounds()).toHaveLength(2);
  });

  it("does not prune twice inside the interval", async () => {
    process.env.METRIC_SAMPLE_PRUNE_INTERVAL_MS = String(60 * 60 * 1000);
    const repository = new MetricSampleRepository(injectedSql);

    await repository.recordSample("cache_sizes", { heap_used_mb: 1 });
    await repository.recordSample("cache_sizes", { heap_used_mb: 2 });
    await repository.recordSample("cache_sizes", { heap_used_mb: 3 });

    expect(inserts()).toHaveLength(3);
    expect(pruneRounds()).toHaveLength(1);
  });

  it("falls back to the default retention when the env value is not a positive integer", async () => {
    process.env.METRIC_SAMPLE_RETENTION_DAYS = "not-a-number";
    const repository = new MetricSampleRepository(injectedSql);

    await expect(repository.recordSample("cache_sizes", { heap_used_mb: 1 })).resolves.toBeUndefined();
    expect(pruneRounds()).toHaveLength(1);
  });

  // A telemetry sink must never be able to break the interval that feeds it, and must not retry
  // into a pool that is already retiring queries.
  it("swallows an insert failure without rejecting or pruning", async () => {
    insertRejection = new Error("Idle timeout reached after 30s");
    const repository = new MetricSampleRepository(injectedSql);

    await expect(repository.recordSample("cache_sizes", { heap_used_mb: 1 })).resolves.toBeUndefined();
    expect(inserts()).toHaveLength(1);
    expect(pruneRounds()).toHaveLength(0);
  });
  it("keeps recording local samples but stops pruning after primary loss", async () => {
    let primary = false;
    const gate = spyOn(leases, "isPrimaryProcess").mockImplementation(() => primary);
    process.env.METRIC_SAMPLE_PRUNE_INTERVAL_MS = "1";
    const repository = new MetricSampleRepository(injectedSql);
    try {
      await repository.recordSample("cache_sizes", { discord_guilds: 8 });
      expect(inserts()).toHaveLength(1);
      expect(pruneRounds()).toHaveLength(0);
      primary = true;
      await repository.recordSample("cache_sizes", { discord_guilds: 9 });
      expect(pruneRounds()).toHaveLength(1);
      primary = false;
      await repository.recordSample("cache_sizes", { discord_guilds: 10 });
      expect(inserts()).toHaveLength(3);
      expect(pruneRounds()).toHaveLength(1);
    } finally {
      gate.mockRestore();
    }
  });
});
