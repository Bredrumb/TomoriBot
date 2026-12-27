import { afterAll, describe, expect, it, spyOn } from "bun:test";
import { SafeHttpFetchEngine } from "@/tools/fetchUrl/safeHttpFetchEngine";
import type { ToolContext } from "@/types/tool/interfaces";
import { ResponseSizeError } from "@/utils/security/boundedResponse";
import * as remoteFetch from "@/utils/security/userRemoteFetch";
import { useEnvSandbox } from "../../helpers/env";
import { createPersona } from "../../helpers/fixtures";
import { crawl4aiCrawlWithCookies, crawl4aiMarkdown } from "@/tools/restAPIs/crawl4ai/crawl4aiService";
import type { Crawl4aiMarkdownRequest } from "@/tools/restAPIs/crawl4ai/types";
import { FETCH_LIMITS } from "@/utils/security/rateLimiter";

const MIB = 1024 * 1024;
const request: Crawl4aiMarkdownRequest = { url: "https://example.com/", f: "fit" };

let route: (path: string) => Response = () => new Response("unset", { status: 500 });
const crawler = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: (incoming) => route(new URL(incoming.url).pathname),
});
const config = { baseUrl: `http://127.0.0.1:${crawler.port}`, timeoutMs: 10_000 };

afterAll(() => {
  crawler.stop(true);
});

function endlessBody(totalBytes: number, counter: { produced: number }): ReadableStream<Uint8Array> {
  return new ReadableStream({
    pull(controller) {
      counter.produced += 256 * 1024;
      controller.enqueue(new Uint8Array(256 * 1024).fill(0x61));
      if (counter.produced >= totalBytes) controller.close();
    },
  });
}

describe("fetch response limits", () => {
  useEnvSandbox(["RUN_ENV", "MAX_FETCH_SIZE_MB"]);

  it("uses the deployment default for missing or invalid limits and honors positive integers", async () => {
    const values = [undefined, "1", "", "invalid", "0", "-1", "0.5", "5junk", "Infinity", "1e309", "9007199254740992"];
    for (const [mode, fallback] of [
      ["production", 5],
      ["development", 50],
    ] as const) {
      process.env.RUN_ENV = mode;
      for (const [index, value] of values.entries()) {
        if (value === undefined) delete process.env.MAX_FETCH_SIZE_MB;
        else process.env.MAX_FETCH_SIZE_MB = value;
        const fresh: typeof import("@/utils/security/rateLimiter") = await import(
          `@/utils/security/rateLimiter.ts?mode=${mode}&case=${index}`
        );
        expect(fresh.FETCH_LIMITS.MAX_FETCH_SIZE_MB, `${mode}, MAX_FETCH_SIZE_MB=${value}`).toBe(
          value === "1" ? 1 : fallback,
        );
      }
    }
  });

  it("stops a native fetch at the byte limit when content-length is missing", async () => {
    const counter = { produced: 0 };
    const limit = FETCH_LIMITS.MAX_FETCH_SIZE_MB * MIB;
    const totalBytes = limit + 16 * MIB;
    using _fetch = spyOn(remoteFetch, "fetchUserRemoteUrl").mockResolvedValue(
      new Response(endlessBody(totalBytes, counter)),
    );
    const context: ToolContext = {
      channel: { id: "fixture-channel" } as ToolContext["channel"],
      client: {} as ToolContext["client"],
      locale: "en-US",
      provider: "google",
      tomoriState: createPersona(),
    };

    await expect(new SafeHttpFetchEngine().fetch(request.url, {}, context)).rejects.toBeInstanceOf(ResponseSizeError);
    expect(counter.produced).toBeGreaterThan(limit);
    expect(counter.produced).toBeLessThan(totalBytes);
  });
});

describe("Crawl4AI response handling", () => {
  it("accepts a well-formed /md response", async () => {
    route = () =>
      Response.json({ url: request.url, filter: "fit", query: null, cache: "0", markdown: "# Page", success: true });

    const result = await crawl4aiMarkdown(request, config);

    expect(result.success).toBe(true);
    expect(result.data?.markdown).toBe("# Page");
  });

  it("stops reading an oversized /md body that has no content-length", async () => {
    const counter = { produced: 0 };
    const totalBytes = (FETCH_LIMITS.MAX_FETCH_SIZE_MB + 16) * MIB;
    route = () => new Response(endlessBody(totalBytes, counter), { headers: { "content-type": "application/json" } });

    const result = await crawl4aiMarkdown(request, config);

    expect(result.success).toBe(false);
    expect(counter.produced).toBeGreaterThan(FETCH_LIMITS.MAX_FETCH_SIZE_MB * MIB);
    expect(counter.produced).toBeLessThan(totalBytes);
  });

  it("refuses malformed JSON and unexpected shapes from either endpoint", async () => {
    const bodies = [
      () => new Response("{not json"),
      () => Response.json({ url: request.url, filter: "fit", markdown: 42, success: true }),
      () => Response.json({ url: request.url, filter: "unknown", markdown: "x", success: true }),
      () => Response.json(["not", "an", "object"]),
      () => Response.json({ success: true, results: "nope" }),
      () =>
        Response.json({ success: true, results: [{ url: request.url, success: true, markdown: { raw_markdown: 7 } }] }),
    ];
    const accepted: number[] = [];
    for (const [index, body] of bodies.entries()) {
      route = body;
      const viaMd = await crawl4aiMarkdown(request, config);
      const viaCrawl = await crawl4aiCrawlWithCookies(request, [{ name: "session", value: "fixture" }], config);
      if (viaMd.success || viaCrawl.success) accepted.push(index);
    }

    expect(accepted).toEqual([]);
  });

  it("bounds an oversized error body and still reports the status", async () => {
    const counter = { produced: 0 };
    route = () => new Response(endlessBody(64 * MIB, counter), { status: 500 });

    const result = await crawl4aiMarkdown(request, config);

    expect(result).toMatchObject({ success: false, statusCode: 500 });
    expect(counter.produced).toBeLessThan(64 * MIB);
  });
});
