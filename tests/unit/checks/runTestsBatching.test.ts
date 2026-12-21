import { describe, expect, it } from "bun:test";
import { join } from "node:path";
import { buildFileBatches, MAX_TEST_BATCH_ARG_CHARS, planLanes } from "../../../scripts/checks/runTests";

describe("runTests focused paths", () => {
  it("refuses a missing focused path instead of passing with the files that exist", () => {
    const missing = "tests/unit/checks/missingFocusedPath.test.ts";
    const result = Bun.spawnSync(
      ["bun", "scripts/checks/runTests.ts", "tests/unit/tools/reviewCapabilities.test.ts", missing],
      {
        cwd: join(import.meta.dir, "../../.."),
        env: { ...process.env, DATABASE_URL: "postgres://review@127.0.0.1/review" },
        stdout: "pipe",
        stderr: "pipe",
      },
    );

    expect(result.exitCode).toBe(1);
    expect(result.stderr.toString()).toContain(missing);
  }, 60_000);
});

describe("runTests batching", () => {
  it("splits shared unit and regression file lists within the command-line budget while keeping order", async () => {
    const unitFiles = Array.from(
      { length: 450 },
      (_, index) => `tests/unit/feature/exampleSuiteNumber_${String(index).padStart(3, "0")}.test.ts`,
    );
    const dbFiles = Array.from(
      { length: 450 },
      (_, index) => `tests/regression/db/exampleRegression_${String(index).padStart(3, "0")}.regression.test.ts`,
    );

    const lanes = await planLanes([...unitFiles, ...dbFiles]);
    const unitLane = lanes.find((lane) => lane.id === "unit");
    const dbLane = lanes.find((lane) => lane.id === "db");

    expect(unitLane).toBeDefined();
    expect(dbLane).toBeDefined();
    expect(unitLane?.batches.length).toBeGreaterThan(1);
    expect(dbLane?.batches.length).toBeGreaterThan(1);

    for (const lane of [unitLane, dbLane]) {
      for (const batch of lane?.batches ?? []) {
        const quotedChars = batch.files.reduce((sum, file) => sum + file.length + 3, 0);
        expect(quotedChars).toBeLessThanOrEqual(MAX_TEST_BATCH_ARG_CHARS);
      }
    }

    expect(unitLane?.batches.flatMap((batch) => batch.files)).toEqual(unitFiles);
    expect(dbLane?.batches.flatMap((batch) => batch.files)).toEqual(dbFiles);
  });

  it("runs the schema restore alone after every other database batch", async () => {
    const recovery = "tests/regression/db/encryption-recovery.regression.test.ts";
    const stats = "tests/regression/db/stat.regression.test.ts";
    const refresh = "tests/regression/db/pluralbuddy-oauth-refresh.regression.test.ts";
    const lanes = await planLanes([recovery, stats, refresh]);
    const batches = lanes.find((lane) => lane.id === "db")?.batches;
    expect(batches?.slice(0, -1).flatMap((batch) => batch.files)).toEqual([stats, refresh]);
    expect(batches?.at(-1)?.files).toEqual([recovery]);
  });

  it("keeps an oversized single path in its own batch without looping or dropping files", () => {
    const oversized = `tests/unit/${"a".repeat(MAX_TEST_BATCH_ARG_CHARS)}.test.ts`;
    const normal = "tests/unit/small.test.ts";

    const batches = buildFileBatches([normal, oversized, normal]);

    expect(batches).toEqual([{ files: [normal] }, { files: [oversized] }, { files: [normal] }]);
  });

  it("returns no batches for an empty file list", () => {
    expect(buildFileBatches([])).toEqual([]);
  });
});
