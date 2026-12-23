import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import type { CallableTool } from "@google/genai";
import { loadAvailableToolNames } from "@/modules/natural-nudges/runtime/tools";
import * as searxngService from "@/tools/restAPIs/searxng/searxngService";
import { ToolRegistry } from "@/tools/toolRegistry";
import { WebSearchTool } from "@/tools/webSearch/webSearchTool";
import type { GuildMcpServerRow } from "@/types/db/schema";
import type { GuildMCPConnection } from "@/types/tool/mcpTypes";
import * as guildMcpConfigCache from "@/utils/cache/guildMcpConfigCache";
import * as dbClient from "@/utils/db/client";
import { getGuildMcpManager } from "@/utils/mcp/guildMcpManager";
import * as speechEndpointResolver from "@/utils/provider/speechEndpointResolver";
import * as crypto from "@/utils/security/crypto";
import { useEnvSandbox } from "../../helpers/env";
import { createLlmRow, createPersona } from "../../helpers/fixtures";

useEnvSandbox(["BRAVE_API_KEY", "SEARXNG_BASE_URL"]);

const MCP_ROW: GuildMcpServerRow = {
  guild_mcp_id: 1,
  server_id: 1,
  name: "library",
  url: "https://library.example/mcp",
  key_version: 1,
  is_enabled: true,
};

describe("search in the tools a nudge can count on", () => {
  const manager = getGuildMcpManager();
  const pool = (manager as unknown as { pool: Map<string, GuildMCPConnection> }).pool;
  const spies: Array<{ mockRestore: () => void }> = [];

  beforeEach(() => {
    delete process.env.BRAVE_API_KEY;
    delete process.env.SEARXNG_BASE_URL;
    pool.clear();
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
    pool.clear();
    ToolRegistry.clearRegistry();
  });

  function enableMcp(serverType: string | null, connects = true): void {
    const callableTool: CallableTool = {
      tool: async () => ({ functionDeclarations: [{ name: "lookup_topics" }] }),
      callTool: async () => [],
    };
    spies.push(
      spyOn(guildMcpConfigCache, "getGuildMcpConfigReadResult").mockResolvedValue({
        status: "fresh",
        configs: [{ ...MCP_ROW, server_type: serverType }],
      }),
      spyOn(manager, "getRegisteredTool").mockImplementation(async () => {
        if (!connects) return null;
        pool.set("1:library", {
          guildMcpId: 1,
          serverId: 1,
          name: MCP_ROW.name,
          client: { callTool: async () => ({}) },
          callableTool,
          functionNames: ["lookup_topics"],
          connectedAt: 0,
          lastUsedAt: 0,
        });
        return callableTool;
      }),
    );
  }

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
    enableMcp("web_search");
    expect(await canSearch()).toBe(true);
    expect(await canSearch("google", false)).toBe(false);
  });

  it.each([
    ["General Purpose", null],
    ["URL Fetcher", "url_fetcher"],
  ])("does not count a connected %s MCP", async (_, serverType) => {
    enableMcp(serverType);
    expect(await canSearch()).toBe(false);
  });

  it("falls back to the engine that is set up when the search MCP is down", async () => {
    enableMcp("web_search", false);
    expect(await canSearch()).toBe(false);
    process.env.SEARXNG_BASE_URL = "http://searxng.example:8080";
    expect(await canSearch()).toBe(true);
  });
});
