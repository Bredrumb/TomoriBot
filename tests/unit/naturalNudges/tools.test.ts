import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { loadAvailableToolNames } from "@/modules/natural-nudges/runtime/tools";
import * as searxngService from "@/tools/restAPIs/searxng/searxngService";
import { ToolRegistry } from "@/tools/toolRegistry";
import { WebSearchTool } from "@/tools/webSearch/webSearchTool";
import * as dbClient from "@/utils/db/client";
import * as speechEndpointResolver from "@/utils/provider/speechEndpointResolver";
import * as crypto from "@/utils/security/crypto";
import { useEnvSandbox } from "../../helpers/env";
import { createLlmRow, createPersona } from "../../helpers/fixtures";
import { enableGuildMcp } from "../../helpers/guildMcp";

useEnvSandbox(["BRAVE_API_KEY", "SEARXNG_BASE_URL"]);

describe("search in the tools a nudge can count on", () => {
  const spies: Array<{ mockRestore: () => void }> = [];

  beforeEach(() => {
    delete process.env.BRAVE_API_KEY;
    delete process.env.SEARXNG_BASE_URL;
    ToolRegistry.clearRegistry();
    ToolRegistry.registerTool(new WebSearchTool());
    spies.push(
      spyOn(dbClient, "sql").mockImplementation((async () => []) as unknown as typeof dbClient.sql),
      spyOn(speechEndpointResolver, "resolveSpeechTargets").mockResolvedValue({ design: null, clone: null }),
      spyOn(crypto, "hasOptApiKey").mockResolvedValue(false),
      spyOn(searxngService, "isSearxngAvailable").mockResolvedValue(false),
    );
  });
  afterEach(() => {
    for (const spy of spies.splice(0)) spy.mockRestore();
    ToolRegistry.clearRegistry();
  });

  const canSearch = async (provider = "google", webSearchEnabled = true) =>
    (
      await loadAvailableToolNames(
        createPersona({
          llm: createLlmRow({ llm_provider: provider }),
          config: { web_search_enabled: webSearchEnabled },
        }),
      )
    ).has("web_search");

  it("leaves search out until an engine is set up", async () => {
    expect(await canSearch()).toBe(false);
    expect(await canSearch("openrouter")).toBe(true);
    process.env.BRAVE_API_KEY = "fixture-key";
    expect(await canSearch()).toBe(true);
    delete process.env.BRAVE_API_KEY;
    process.env.SEARXNG_BASE_URL = "http://searxng.example:8080";
    expect(await canSearch()).toBe(true);
    expect(await canSearch("google", false)).toBe(false);
  });

  it("counts a search MCP while it is connected", async () => {
    using _mcp = enableGuildMcp("lookup_topics", "web_search");
    expect(await canSearch()).toBe(true);
    expect(await canSearch("google", false)).toBe(false);
  });

  it.each([
    ["General Purpose", null],
    ["URL Fetcher", "url_fetcher"],
  ])("does not count a connected %s MCP", async (_, serverType) => {
    using _mcp = enableGuildMcp("lookup_topics", serverType);
    expect(await canSearch()).toBe(false);
  });

  it("falls back to the engine that is set up when the search MCP is down", async () => {
    using mcp = enableGuildMcp("lookup_topics", "web_search");
    mcp.connect.mockResolvedValue(null);
    expect(await canSearch()).toBe(false);
    process.env.SEARXNG_BASE_URL = "http://searxng.example:8080";
    expect(await canSearch()).toBe(true);
  });
});
