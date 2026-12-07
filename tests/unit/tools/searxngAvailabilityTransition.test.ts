import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test";
import { isSearxngAvailable, searxngSearch } from "@/tools/restAPIs/searxng/searxngService";
import { log } from "@/utils/misc/logger";
import { useEnvSandbox } from "../../helpers/env";

const BASE_URL_ENV = "SEARXNG_BASE_URL";
const originalFetch = globalThis.fetch;

// Only log.error is captured because error is the only level the production JSONL sink keeps.
const errorTypes: string[] = [];

let healthy = true;
let errorSpy: ReturnType<typeof spyOn<typeof log, "error">>;

useEnvSandbox([BASE_URL_ENV]);

beforeAll(() => {
  process.env[BASE_URL_ENV] = "http://searxng:8080/";

  errorSpy = spyOn(log, "error").mockImplementation(async (_msg, _err, context) => {
    errorTypes.push((context?.errorType as string) ?? "");
  });
  // Only /healthz is probed here, so the stub can ignore the request entirely.
  globalThis.fetch = (async (_input: string | URL | Request, _init?: RequestInit) =>
    new Response(null, { status: healthy ? 200 : 503 })) as typeof fetch;
});

afterAll(() => {
  errorSpy.mockRestore();
  globalThis.fetch = originalFetch;
});

// Steps run in one ordered test because transition state is module-level, and force=true skips the 60s health cache
// so each step re-probes.
describe("SearXNG availability transition logging", () => {
  it("reports each flip once and stays quiet in between", async () => {
    healthy = false;
    expect(await isSearxngAvailable(true)).toBe(false);
    // An outage present at the first resolution still has to be announced: `dispatcher.ts`
    // skips an unavailable engine silently, so nothing else would surface it.
    expect(errorTypes).toEqual(["SearxngUnavailable"]);

    expect(await isSearxngAvailable(true)).toBe(false);
    expect(errorTypes).toEqual(["SearxngUnavailable"]);

    healthy = true;
    expect(await isSearxngAvailable(true)).toBe(true);
    expect(errorTypes).toEqual(["SearxngUnavailable", "SearxngRecovered"]);

    expect(await isSearxngAvailable(true)).toBe(true);
    expect(errorTypes).toEqual(["SearxngUnavailable", "SearxngRecovered"]);
  });

  it("stays silent when no SearXNG server is configured", async () => {
    const before = errorTypes.length;
    delete process.env[BASE_URL_ENV];

    expect(await isSearxngAvailable(true)).toBe(false);
    expect(errorTypes.length).toBe(before);
  });

  it("returns a refused search to the fallback chain without filing a separate incident", async () => {
    const before = errorTypes.length;
    const refused = Object.assign(new Error("Connection refused"), { code: "ECONNREFUSED" });
    const fetch = spyOn(globalThis, "fetch").mockRejectedValueOnce(refused);
    try {
      const result = await searxngSearch("fixture", "general", { baseUrl: "http://searxng:8080" });
      expect(result).toMatchObject({ success: false, error: refused.message });
      expect(errorTypes.length).toBe(before);
    } finally {
      fetch.mockRestore();
    }
  });
});
