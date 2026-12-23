import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, mock, spyOn } from "bun:test";
import { getAvailableToolsWithMCP, type ToolStateForContext } from "@/tools/availability";
import type { GuildMcpServerRow } from "@/types/db/schema";
import { ManageLongTermMemoryTool } from "@/tools/functionCalls/manageLongTermMemoryTool";
import { ManageMessageTool } from "@/tools/functionCalls/manageMessageTool";
import { ManageTaskTool } from "@/tools/functionCalls/manageTaskTool";
import { ReviewCapabilitiesTool } from "@/tools/functionCalls/reviewCapabilities";
import type { CallableTool } from "@google/genai";
import * as braveService from "@/tools/restAPIs/brave/braveSearchService";
import { ToolRegistry } from "@/tools/toolRegistry";
import { WebSearchTool } from "@/tools/webSearch/webSearchTool";
import type { StreamingContext, ToolContext, Tool } from "@/types/tool/interfaces";
import * as guildMcpConfigCache from "@/utils/cache/guildMcpConfigCache";
import * as dbClient from "@/utils/db/client";
import * as embedHelper from "@/utils/discord/embedHelper";
import { getGuildMcpManager } from "@/utils/mcp/guildMcpManager";
import * as speechEndpointResolver from "@/utils/provider/speechEndpointResolver";
import * as crypto from "@/utils/security/crypto";
import { log } from "@/utils/misc/logger";
import { useEnvSandbox } from "../../helpers/env";
import { createPersona, createSpokenTurn } from "../../helpers/fixtures";
import { stubLogMembers } from "../../helpers/mockSurface";
import { createToolPromptMacroResolver } from "@/utils/tools/toolPromptMacros";
import { applyDeliberateToolAllowlist } from "@/utils/tools/deliberateToolMode";
import { applyAssistantPrefill } from "@/utils/chat/assistantPrefill";
import { resolveMediaForModel } from "@/utils/text/context/mediaResolver";
import { initializeLocalizer } from "@/utils/text/localizer";
import { localizedCopy } from "../../helpers/localeCases";

stubLogMembers({ warn: () => {}, info: () => {} });
useEnvSandbox(["BRAVE_API_KEY", "SEARXNG_BASE_URL"]);

function builtIn(name: string): Tool {
  return {
    name,
    description: `${name} fixture`,
    category: "search",
    requiresFeatureFlag: name === "manage_message" ? "manage_message" : "web_search",
    parameters: { type: "object", properties: {}, required: [] },
    isAvailableFor: () => true,
    execute: async () => ({ success: true }),
  };
}

const NATIVE_SEARCH = builtIn("web_search");
const BUILT_INS = [NATIVE_SEARCH, builtIn("fetch_url"), builtIn("manage_message")];
const SEARXNG_URL = "http://searxng.example:8080";

function stateForContext(): ToolStateForContext {
  const persona = createPersona();
  return {
    server_id: String(persona.server_id),
    activePersonaHasElevenlabsVoice: false,
    llm: persona.llm,
    config: persona.config,
  };
}

function guildServer(name: string, serverType: string | null): GuildMcpServerRow {
  return {
    guild_mcp_id: name === "reader" ? 1 : 2,
    server_id: 1,
    name,
    url: `https://${name}.example/mcp`,
    key_version: 1,
    is_enabled: true,
    server_type: serverType,
  };
}

describe("guild MCP replacement availability without a bundled MCP manager", () => {
  const guild = getGuildMcpManager();
  const pool = (guild as unknown as { pool: Map<string, import("@/types/tool/mcpTypes").GuildMCPConnection> }).pool;
  const effects: string[] = [];
  const declarations = new Map<string, string[]>();
  const schemas = new Map<string, Record<string, unknown>>();
  const calledArguments: Array<Record<string, unknown>> = [];
  const calledTimeouts: number[] = [];
  let remoteResult: unknown;
  let onRemoteCall: (() => void) | undefined;
  const connectForReal = guild.getRegisteredTool.bind(guild);
  const connect = async (config: GuildMcpServerRow) => {
    const functionNames = declarations.get(config.name) ?? [];
    const callable: CallableTool = {
      tool: async () => ({
        functionDeclarations: functionNames.map((name) => ({
          name,
          parametersJsonSchema: schemas.get(name) ?? {
            type: "object",
            properties: { target: { type: "string", format: "uri" } },
          },
        })),
      }),
      callTool: async () => [],
    };
    pool.set(`${config.server_id}:${config.name}`, {
      guildMcpId: config.guild_mcp_id ?? 0,
      serverId: config.server_id,
      name: config.name,
      client: {
        callTool: async (
          call: { arguments: Record<string, unknown> },
          _schema: unknown,
          { timeout }: { timeout: number },
        ) => {
          effects.push(config.name);
          calledArguments.push(call.arguments);
          calledTimeouts.push(timeout);
          onRemoteCall?.();
          if (remoteResult instanceof Error) throw remoteResult;
          return remoteResult;
        },
      },
      callableTool: callable,
      functionNames,
      connectedAt: 0,
      lastUsedAt: 0,
    });
    return callable;
  };
  const discovery = spyOn(guild, "getRegisteredTool");
  const enabledConfigs = spyOn(guildMcpConfigCache, "getGuildMcpConfigReadResult");
  // Backend-slot lookups only gate media tools, which this suite does not register.
  const slots = spyOn(dbClient, "sql").mockImplementation((async () => []) as unknown as typeof dbClient.sql);
  const speech = spyOn(speechEndpointResolver, "resolveSpeechTargets").mockResolvedValue({ design: null, clone: null });
  const optKey = spyOn(crypto, "hasOptApiKey").mockResolvedValue(false);

  beforeAll(initializeLocalizer);
  beforeEach(() => {
    delete process.env.BRAVE_API_KEY;
    delete process.env.SEARXNG_BASE_URL;
    onRemoteCall = undefined;
    discovery.mockClear();
    discovery.mockImplementation(connect);
    declarations.clear();
    remoteResult = { content: [{ type: "text", text: "fixture" }] };
    schemas.clear();
    calledArguments.length = 0;
    calledTimeouts.length = 0;
    effects.length = 0;
    pool.clear();
    ToolRegistry.clearRegistry();
    for (const tool of BUILT_INS) ToolRegistry.registerTool(tool);
    enabledConfigs.mockResolvedValue({ status: "fresh", configs: [] });
  });

  it("keeps selected unfamiliar schemas, macros, deliberate filtering and follow-up on the same service", async () => {
    const row = guildServer("reader", "url_fetcher");
    enabledConfigs.mockResolvedValue({ status: "fresh", configs: [row] });
    for (const name of ["fetch", "visit_site"]) {
      declarations.set("reader", [name]);
      const state = stateForContext();
      state.config.web_search_enabled = true;
      const available = await getAvailableToolsWithMCP(BUILT_INS, "google", state);
      const result = applyDeliberateToolAllowlist({
        providerLabel: "fixture",
        ...available,
        allowedToolNames: ["fetch_url"],
      });
      expect(result.mcpFunctionNames).toEqual([name]);
      const schemas = await (await guild.getGuildMCPTools(Number(state.server_id)))[0]?.tool();
      expect(schemas?.functionDeclarations?.[0]?.parametersJsonSchema).toEqual({
        type: "object",
        properties: { target: { type: "string", format: "uri" } },
      });
      const resolver = createToolPromptMacroResolver({
        provider: "google",
        stateForContext: state,
        deliberateToolAllowedNames: ["fetch_url"],
      });
      expect(await resolver.expand("Use {url_fetch_tool}")).toContain(name);
      expect(await ToolRegistry.requiresFollowUp(name, Number(state.server_id))).toBe(true);
    }
  });

  afterAll(() => {
    for (const spy of [discovery, enabledConfigs, slots, speech, optKey]) spy.mockRestore();
  });

  it("keeps native search and fetch when the guild selects no replacement", async () => {
    const result = await getAvailableToolsWithMCP(BUILT_INS, "google", stateForContext());

    expect(result.builtInTools.map((tool) => tool.name)).toEqual(["web_search", "fetch_url", "manage_message"]);
    expect(result.mcpFunctionNames).toEqual([]);
  });

  it("retains guild MCP tools when the model-slot query loses a retired connection", async () => {
    enabledConfigs.mockResolvedValue({ status: "fresh", configs: [guildServer("notes", null)] });
    declarations.set("notes", ["lookup_notes"]);
    slots.mockImplementationOnce((async () => {
      throw Object.assign(new Error("Retired connection"), { code: "ERR_POSTGRES_LIFETIME_TIMEOUT" });
    }) as unknown as typeof dbClient.sql);

    const result = await getAvailableToolsWithMCP(BUILT_INS, "google", stateForContext());

    expect(result.mcpFunctionNames).toContain("lookup_notes");
    expect(result.builtInTools.map((tool) => tool.name)).toContain("web_search");
  });

  it("advertises a selected url_fetcher in place of fetch_url and hides colliding names", async () => {
    declarations.set("reader", ["fetch"]);
    declarations.set("notes", ["manage_message", "lookup_notes"]);
    enabledConfigs.mockResolvedValue({
      status: "fresh",
      configs: [guildServer("reader", "url_fetcher"), guildServer("notes", null)],
    });

    const result = await getAvailableToolsWithMCP(BUILT_INS, "google", stateForContext());

    expect(result.builtInTools.map((tool) => tool.name)).toEqual(["web_search", "manage_message"]);
    expect(result.mcpFunctionNames).toEqual(["fetch", "lookup_notes"]);
  });
  function context(enabled = true): ToolContext {
    return {
      channel: { id: "fixture" } as ToolContext["channel"],
      client: {} as ToolContext["client"],
      tomoriState: createPersona({ config: { web_search_enabled: enabled } }),
      locale: "en-US",
      provider: "google",
      suppressProgressNotices: true,
    };
  }

  it("reports configured capabilities during a diagnostic-only Deliberate Tool Mode turn", async () => {
    const capabilities = new ReviewCapabilitiesTool();
    ToolRegistry.clearRegistry();
    for (const tool of [capabilities, new ManageTaskTool(), new ManageLongTermMemoryTool(), new ManageMessageTool()]) {
      ToolRegistry.registerTool(tool);
    }
    const current = context();
    current.tomoriState.config.self_teaching_enabled = true;
    current.tomoriState.config.manage_message_enabled = true;
    current.streamContext = {
      disableYouTubeProcessing: false,
      deliberateToolAllowedNames: ["review_capabilities", "fetch_url"],
    };
    const result = await capabilities.execute({ capability_type: "chat" }, current);
    expect(result).toMatchObject({
      success: true,
      data: { built_in_tools: expect.arrayContaining(["manage_task", "manage_long_term_memory", "manage_message"]) },
    });

    current.streamContext.disableReminderTool = true;
    current.tomoriState.config.self_teaching_enabled = false;
    const restricted = await capabilities.execute({ capability_type: "chat" }, current);
    expect(restricted.success).toBe(true);
    const tools = (restricted.data as { built_in_tools: string[] }).built_in_tools;
    expect(tools).toContain("manage_message");
    expect(tools).not.toContain("manage_task");
    expect(tools).not.toContain("manage_long_term_memory");
  });

  it("reserves disabled built-ins and aliases and keeps non-colliding tools executable", async () => {
    declarations.set("notes", ["manage_message", "remember_this_fact", "lookup_notes"]);
    enabledConfigs.mockResolvedValue({ status: "fresh", configs: [guildServer("notes", null)] });
    const current = stateForContext();
    current.config.manage_message_enabled = false;
    const available = await getAvailableToolsWithMCP(BUILT_INS, "google", current);
    expect(available.mcpFunctionNames).toEqual(["lookup_notes"]);
    const executionContext = context();
    executionContext.tomoriState.config.manage_message_enabled = false;
    for (const name of ["manage_message", "remember_this_fact"]) {
      expect((await ToolRegistry.executeTool(name, {}, executionContext)).success).toBe(false);
    }
    expect(effects).toEqual([]);
    expect((await ToolRegistry.executeTool("lookup_notes", {}, executionContext)).success).toBe(true);
    expect(effects).toEqual(["notes"]);
  });

  for (const [family, canonical, names] of [
    ["url_fetcher", "fetch_url", ["fetch_url", "fetch", "visit_site"]],
    ["web_search", "web_search", ["web_search", "lookup_topics"]],
  ] as const) {
    for (const name of names)
      it(`routes selected ${family} tool ${name} with its discovered schema and switch`, async () => {
        declarations.set("reader", [name]);
        enabledConfigs.mockResolvedValue({ status: "fresh", configs: [guildServer("reader", family)] });
        const available = await getAvailableToolsWithMCP(BUILT_INS, "google", stateForContext());
        expect(available.builtInTools.some((tool) => tool.name === canonical)).toBe(false);
        expect(available.mcpFunctionNames).toContain(name);
        const declarationsForProvider = await guild.getGuildMCPTools(1);
        expect((await declarationsForProvider[0]?.tool())?.functionDeclarations?.[0]?.parametersJsonSchema).toEqual({
          type: "object",
          properties: { target: { type: "string", format: "uri" } },
        });
        expect((await ToolRegistry.executeTool(name, { query: "fixture" }, context())).success).toBe(true);
        effects.length = 0;
        for (let replay = 0; replay < 2; replay++)
          expect((await ToolRegistry.executeTool(name, {}, context(false))).success).toBe(false);
        expect(effects).toEqual([]);
        const disabled = stateForContext();
        disabled.config.web_search_enabled = false;
        expect((await getAvailableToolsWithMCP(BUILT_INS, "google", disabled)).mcpFunctionNames).not.toContain(name);
      });
  }

  it("blocks schema-identified metadata URLs before remote execution", async () => {
    declarations.set("reader", ["visit_site"]);
    enabledConfigs.mockResolvedValue({ status: "fresh", configs: [guildServer("reader", "url_fetcher")] });
    expect(
      (await ToolRegistry.executeTool("visit_site", { target: "http://169.254.169.254/latest" }, context())).success,
    ).toBe(false);
    expect(effects).toEqual([]);
  });

  it("previews only the selected web search query while preserving the remote arguments", async () => {
    declarations.set("reader", ["lookup_topics"]);
    schemas.set("lookup_topics", {
      type: "object",
      properties: { query: { type: "string" }, limit: { type: "integer" } },
    });
    enabledConfigs.mockResolvedValue({ status: "fresh", configs: [guildServer("reader", "web_search")] });
    const current = context();
    current.suppressProgressNotices = false;
    const args = { query: "jasmine\ntea", limit: 3 };
    const send = spyOn(embedHelper, "sendStandardEmbed").mockResolvedValue();
    try {
      await ToolRegistry.executeTool("lookup_topics", args, current);
      const [, locale, options] = send.mock.calls[0];
      expect(embedHelper.createStandardEmbed(locale, options).toJSON()).toEqual({
        title: localizedCopy(locale, "tools.search.category_search_title", {
          category: localizedCopy(locale, "tools.search.category_labels.text"),
          query: "jasmine tea",
        }),
      });
      expect(calledArguments).toEqual([args]);
    } finally {
      send.mockRestore();
    }
  });

  it("preserves query and nested URL schemas without rewriting remote arguments", async () => {
    declarations.set("reader", ["lookup_topics"]);
    schemas.set("lookup_topics", {
      type: "object",
      properties: { terms: { type: "array", items: { type: "string" } }, limit: { type: "integer" } },
      required: ["terms"],
    });
    enabledConfigs.mockResolvedValue({ status: "fresh", configs: [guildServer("reader", "web_search")] });
    const args = { terms: ["fixture"], limit: 3 };
    expect((await ToolRegistry.executeTool("lookup_topics", args, context())).success).toBe(true);
    expect(calledArguments).toEqual([args]);
    schemas.set("lookup_topics", {
      type: "object",
      properties: { sources: { type: "array", items: { type: "object", properties: { url: { type: "string" } } } } },
    });
    expect(
      (
        await ToolRegistry.executeTool(
          "lookup_topics",
          { sources: [{ url: "http://169.254.169.254/latest" }] },
          context(),
        )
      ).success,
    ).toBe(false);
    expect(effects).toEqual(["reader"]);
  });

  it("keeps enabled built-ins from being intercepted by hidden general names", async () => {
    declarations.set("notes", ["manage_message", "fetch_url", "web_search", "remember_this_fact"]);
    enabledConfigs.mockResolvedValue({ status: "fresh", configs: [guildServer("notes", null)] });
    for (const name of ["manage_message", "fetch_url", "web_search"])
      expect((await ToolRegistry.executeTool(name, {}, context())).success).toBe(true);
    expect(effects).toEqual([]);
    expect(await guild.getGuildMCPTools(1)).toEqual([]);
  });

  it("keeps advertised built-ins and aliases executable when MCP reads are unavailable or stale", async () => {
    process.env.SEARXNG_BASE_URL = SEARXNG_URL;
    const memory = { ...builtIn("manage_long_term_memory"), requiresFeatureFlag: "self_teaching" };
    ToolRegistry.registerTool(memory);
    const manage = BUILT_INS.find((tool) => tool.name === "manage_message");
    if (!manage) throw new Error("Missing managed-message fixture");
    const manageEffect = spyOn(manage, "execute");
    const memoryEffect = spyOn(memory, "execute");
    try {
      for (const status of ["unavailable", "stale"] as const) {
        enabledConfigs.mockResolvedValue(
          status === "unavailable"
            ? { status, configs: [] }
            : { status, configs: [guildServer("reader", "url_fetcher")] },
        );
        const state = stateForContext();
        state.config.manage_message_enabled = true;
        state.config.self_teaching_enabled = true;
        const available = await getAvailableToolsWithMCP([...BUILT_INS, memory], "google", state);
        expect(available.builtInTools).toContain(manage);
        expect(available.builtInTools).toContain(memory);
        expect(available.builtInTools.some((tool) => tool.name === "fetch_url" || tool.name === "web_search")).toBe(
          false,
        );
        expect(available.mcpFunctionNames).toEqual([]);
        const current = context();
        current.tomoriState.config.manage_message_enabled = true;
        current.tomoriState.config.self_teaching_enabled = true;
        expect((await ToolRegistry.executeTool("manage_message", {}, current)).success).toBe(true);
        expect((await ToolRegistry.executeTool("remember_this_fact", {}, current)).success).toBe(true);
        expect(manageEffect).toHaveBeenCalledTimes(1);
        expect(memoryEffect).toHaveBeenCalledTimes(1);
        for (const name of ["fetch_url", "web_search", "fetch", "lookup_notes"]) {
          const result = await ToolRegistry.executeTool(name, {}, current);
          expect(result.success).toBe(false);
          expect(result.error).toBe(localizedCopy("en-US", "tools.execution.unavailable", { tool: name }));
        }
        current.tomoriState.config.manage_message_enabled = false;
        current.tomoriState.config.self_teaching_enabled = false;
        expect((await ToolRegistry.executeTool("manage_message", {}, current)).success).toBe(false);
        expect((await ToolRegistry.executeTool("remember_this_fact", {}, current)).success).toBe(false);
        expect(manageEffect).toHaveBeenCalledTimes(1);
        expect(memoryEffect).toHaveBeenCalledTimes(1);
        expect(effects).toEqual([]);
        manageEffect.mockClear();
        memoryEffect.mockClear();
      }
    } finally {
      manageEffect.mockRestore();
      memoryEffect.mockRestore();
    }
  });

  it("validates remote envelopes before storage and retains structured results and errors", async () => {
    declarations.set("notes", ["lookup_notes"]);
    enabledConfigs.mockResolvedValue({ status: "fresh", configs: [guildServer("notes", null)] });
    remoteResult = { content: [{ type: "text", text: 7 }] };
    const invalid = await ToolRegistry.executeTool("lookup_notes", {}, context());
    expect(invalid.success).toBe(false);
    expect((invalid.data as Record<string, unknown> | undefined)?.rawResult).toBeUndefined();
    remoteResult = { content: [], structuredContent: { count: 7 } };
    const structured = await ToolRegistry.executeTool("lookup_notes", {}, context());
    expect(structured.success).toBe(true);
    expect(JSON.parse(String((structured.data as Record<string, unknown> | undefined)?.summary))).toEqual({ count: 7 });
    remoteResult = { content: [{ type: "text", text: "E_FIXTURE" }], isError: true };
    const failed = await ToolRegistry.executeTool("lookup_notes", {}, context());
    expect(failed.success).toBe(false);
    expect(failed.error).toContain("E_FIXTURE");
  });

  it("refuses ambiguous registrations and does not switch an unavailable URL fetcher to native", async () => {
    declarations.set("reader", ["lookup_topics"]);
    declarations.set("notes", ["lookup_topics"]);
    enabledConfigs.mockResolvedValue({
      status: "fresh",
      configs: [guildServer("reader", null), guildServer("notes", null)],
    });
    expect((await ToolRegistry.executeTool("lookup_topics", {}, context())).success).toBe(false);
    expect((await getAvailableToolsWithMCP(BUILT_INS, "google", stateForContext())).mcpFunctionNames).toEqual([]);
    enabledConfigs.mockResolvedValue({
      status: "fresh",
      configs: [guildServer("reader", "web_search"), guildServer("notes", "web_search")],
    });
    expect((await ToolRegistry.executeTool("web_search", {}, context())).success).toBe(false);
    process.env.SEARXNG_BASE_URL = SEARXNG_URL;
    expect((await ToolRegistry.executeTool("web_search", {}, context())).success).toBe(true);
    expect(effects).toEqual([]);
    enabledConfigs.mockResolvedValue({ status: "fresh", configs: [guildServer("reader", "url_fetcher")] });
    declarations.set("reader", []);
    expect((await ToolRegistry.executeTool("fetch_url", {}, context())).success).toBe(false);
  });

  function callStream(): StreamingContext {
    return { disableYouTubeProcessing: false, spokenTurn: createSpokenTurn({ mcpTools: true }) };
  }

  describe("in a voice call", () => {
    const offered = async () =>
      (await getAvailableToolsWithMCP(BUILT_INS, "google", stateForContext(), callStream())).mcpFunctionNames;
    const run = (streamContext?: ToolContext["streamContext"], onStart?: (mcpType?: string) => void) =>
      ToolRegistry.executeTool("lookup_notes", {}, { ...context(), streamContext }, onStart);

    beforeEach(() => {
      declarations.set("notes", ["lookup_notes"]);
      enabledConfigs.mockResolvedValue({ status: "fresh", configs: [guildServer("notes", null)] });
    });

    it("answers without an MCP that is still connecting, then offers it on the next turn", async () => {
      const handshake = Promise.withResolvers<void>();
      discovery.mockImplementation(async (config) => {
        await handshake.promise;
        return connect(config);
      });
      expect(await offered()).toEqual([]);
      expect(discovery).toHaveBeenCalledTimes(1);
      expect((await run(callStream())).success).toBe(false);
      expect(await guild.getGuildMCPTools(1)).toEqual([]);

      handshake.resolve();
      await Bun.sleep(0);
      expect(await offered()).toEqual(["lookup_notes"]);
      expect((await run(callStream())).success).toBe(true);
    });

    it("names tools in prompt text without waiting for an MCP to connect", async () => {
      discovery.mockReturnValue(new Promise(() => {}));
      const tomoriState = createPersona();
      const streamContext = callStream();
      await applyAssistantPrefill({
        contextItems: [],
        prefill: { text: "Let me use {web_search_tool}.", source: "manual" },
        tomoriState,
        streamContext,
      });
      expect(discovery).toHaveBeenCalledTimes(1);
      await resolveMediaForModel(
        [{ role: "user", parts: [{ type: "text", text: "Look!" }], linkedStickerNames: ["wave"] }],
        tomoriState,
        undefined,
        streamContext,
      );
      expect(discovery).toHaveBeenCalledTimes(2);
    });

    it("keeps an MCP from idling out while turns can use it", async () => {
      await connect(guildServer("notes", null));
      await offered();
      expect(pool.get("1:notes")?.lastUsedAt).toBeGreaterThan(0);
    });

    it("allows 10 seconds for an MCP call, less than in text chat", async () => {
      await run();
      await run(callStream());
      expect(calledTimeouts[1]).toBe(10_000);
      expect(calledTimeouts[0]).toBeGreaterThan(10_000);
    });

    it.each([
      ["Web Search", "web_search", "web_search"],
      ["URL Fetcher", "url_fetcher", "url_fetcher"],
      ["General Purpose", null, "general"],
    ])("announces a %s MCP call before it runs", async (_, serverType, announced) => {
      enabledConfigs.mockResolvedValue({ status: "fresh", configs: [guildServer("notes", serverType)] });
      await connect(guildServer("notes", serverType));
      await run(callStream(), (mcpType) => effects.push(`start ${mcpType}`));
      expect(effects).toEqual([`start ${announced}`, "notes"]);
    });

    it("fails at once when the MCP drops as its call starts", async () => {
      await connect(guildServer("notes", null));
      const dropped = () => {
        pool.clear();
        discovery.mockReturnValue(new Promise(() => {}));
      };
      expect((await run(callStream(), dropped)).success).toBe(false);
      expect(effects).toEqual([]);
    });

    it("still owes an answer after a call to an MCP that has dropped", async () => {
      expect(await ToolRegistry.requiresFollowUp("lookup_notes", 1, "connected")).toBe(true);
      expect(await ToolRegistry.requiresFollowUp("manage_message", 1, "connected")).toBe(false);
      expect(discovery).not.toHaveBeenCalled();
    });
  });

  describe("built-in search behind a search MCP", () => {
    const args = { query: "jasmine tea", limit: 3 };
    const failure = { content: [{ type: "text", text: "E_FIXTURE" }], isError: true };
    let nativeSearch: ReturnType<typeof spyOn<Tool, "execute">>;

    beforeEach(() => {
      process.env.SEARXNG_BASE_URL = SEARXNG_URL;
      declarations.set("reader", ["lookup_topics"]);
      schemas.set("lookup_topics", { type: "object", properties: { query: { type: "string" } } });
      enabledConfigs.mockResolvedValue({ status: "fresh", configs: [guildServer("reader", "web_search")] });
      nativeSearch = spyOn(NATIVE_SEARCH, "execute").mockResolvedValue({ success: true, message: "built-in results" });
    });
    afterEach(() => nativeSearch.mockRestore());

    async function offeredSearchTools(streamContext?: ToolContext["streamContext"]): Promise<string[]> {
      const offered = await getAvailableToolsWithMCP(BUILT_INS, "google", stateForContext(), streamContext);
      return [...offered.builtInTools.map(({ name }) => name), ...offered.mcpFunctionNames].filter(
        (name) => name === "web_search" || name === "lookup_topics",
      );
    }

    it.each([
      ["cannot be reached", async () => null, undefined],
      ["needs a new sign-in", connectForReal, "needs_reauthorization"],
    ] as const)("replaces an MCP that %s for the turn, but only with an engine set up", async (_, connection, status) => {
      discovery.mockImplementation(connection);
      enabledConfigs.mockResolvedValue({
        status: "fresh",
        configs: [{ ...guildServer("reader", "web_search"), oauth_status: status }],
      });
      expect(await offeredSearchTools()).toEqual(["web_search"]);
      expect(await ToolRegistry.executeTool("web_search", args, context())).toMatchObject({
        success: true,
        message: "built-in results",
      });

      delete process.env.SEARXNG_BASE_URL;
      expect(await offeredSearchTools()).toEqual([]);
      expect((await ToolRegistry.executeTool("web_search", args, context())).success).toBe(false);
      expect(nativeSearch).toHaveBeenCalledTimes(1);
    });

    it.each([
      ["answers with an error", failure],
      ["breaks off", new Error("connection reset")],
    ])("runs the same query as a text search when the MCP %s", async (_, outcome) => {
      remoteResult = outcome;
      expect(await ToolRegistry.executeTool("lookup_topics", args, context())).toMatchObject({
        success: true,
        message: "built-in results",
      });
      expect(effects).toEqual(["reader"]);
      expect(nativeSearch.mock.calls.map(([passed]) => passed)).toEqual([{ query: "jasmine tea" }]);
    });

    it.each([
      ["no built-in engine is set up", "web_search", args, undefined],
      ["the call has no text query", "web_search", { terms: ["jasmine tea"] }, SEARXNG_URL],
      ["the MCP is not a search MCP", null, args, SEARXNG_URL],
    ])("keeps the MCP's own error when %s", async (_, serverType, callArgs, engineUrl) => {
      if (engineUrl) process.env.SEARXNG_BASE_URL = engineUrl;
      else delete process.env.SEARXNG_BASE_URL;
      enabledConfigs.mockResolvedValue({ status: "fresh", configs: [guildServer("reader", serverType)] });
      remoteResult = failure;
      const result = await ToolRegistry.executeTool("lookup_topics", callArgs, context());
      expect(result).toMatchObject({ success: false, error: "E_FIXTURE" });
      expect(nativeSearch).not.toHaveBeenCalled();
    });

    it("takes over in a voice call under the wait line that is already playing", async () => {
      await connect(guildServer("reader", "web_search"));
      remoteResult = failure;
      const onStart = mock((_mcpType?: string) => {});
      const current = { ...context(), streamContext: callStream() };
      expect((await ToolRegistry.executeTool("lookup_topics", args, current, onStart)).message).toBe(
        "built-in results",
      );
      expect(onStart.mock.calls).toEqual([["web_search"]]);
    });

    it("accepts an empty answer from a working MCP", async () => {
      remoteResult = { content: [] };
      expect((await ToolRegistry.executeTool("lookup_topics", args, context())).success).toBe(true);
      expect(nativeSearch).not.toHaveBeenCalled();
    });

    it("counts OpenRouter as an engine only for a chat model that runs through it", async () => {
      delete process.env.SEARXNG_BASE_URL;
      remoteResult = failure;
      const search = (provider: string) => ToolRegistry.executeTool("lookup_topics", args, { ...context(), provider });
      expect((await search("google")).success).toBe(false);
      expect((await search("openrouter")).message).toBe("built-in results");
    });

    it("answers a call that uses no MCPs without connecting to the MCP", async () => {
      const streamContext = { disableYouTubeProcessing: false, spokenTurn: createSpokenTurn() };
      expect(await offeredSearchTools(streamContext)).toEqual(["web_search"]);
      expect((await ToolRegistry.executeTool("web_search", args, { ...context(), streamContext })).success).toBe(true);
      expect(nativeSearch).toHaveBeenCalledTimes(1);
      expect(discovery).not.toHaveBeenCalled();
    });

    it("runs a built-in search it offered after the MCP reconnects, and refuses one it did not offer", async () => {
      const streamContext = { disableYouTubeProcessing: false };
      const current = { ...context(), streamContext };
      discovery.mockImplementation(async () => null);
      expect(await offeredSearchTools(streamContext)).toEqual(["web_search"]);
      discovery.mockImplementation(connect);
      expect((await ToolRegistry.executeTool("web_search", args, current)).success).toBe(true);

      expect(await offeredSearchTools(streamContext)).toEqual(["lookup_topics"]);
      expect((await ToolRegistry.executeTool("web_search", args, current)).success).toBe(false);
      expect(nativeSearch).toHaveBeenCalledTimes(1);
    });

    it.each(["text", "voice"] as const)("keeps the offered built-in search in %s after MCP connects", async (mode) => {
      const streamContext = mode === "voice" ? callStream() : { disableYouTubeProcessing: false };
      declarations.set("reader", ["web_search"]);
      discovery.mockResolvedValue(null);
      const offered = await getAvailableToolsWithMCP(BUILT_INS, "google", stateForContext(), streamContext);
      expect(offered.builtInTools.map(({ name }) => name)).toContain("web_search");
      expect(offered.mcpFunctionNames).not.toContain("web_search");

      await connect(guildServer("reader", "web_search"));
      discovery.mockImplementation(connect);
      const run = (enabled = true) =>
        ToolRegistry.executeTool("web_search", args, { ...context(enabled), streamContext });
      expect(await run()).toMatchObject({ success: true, message: "built-in results" });
      expect(await run(false)).toMatchObject({ success: false });
      expect(effects).toEqual([]);
      expect(nativeSearch).toHaveBeenCalledTimes(1);

      const next = await getAvailableToolsWithMCP(BUILT_INS, "google", stateForContext(), streamContext);
      expect(next.mcpFunctionNames).toContain("web_search");
      expect((await run()).success).toBe(true);
      expect(effects).toEqual(["reader"]);
      expect(nativeSearch).toHaveBeenCalledTimes(1);
    });

    describe("with a Brave key", () => {
      let brave: ReturnType<typeof spyOn<typeof braveService, "braveWebSearch">>;
      let send: ReturnType<typeof spyOn<typeof embedHelper, "sendStandardEmbed">>;
      let errors: ReturnType<typeof spyOn<typeof log, "error">>;

      beforeEach(() => {
        ToolRegistry.clearRegistry();
        ToolRegistry.registerTool(new WebSearchTool());
        delete process.env.SEARXNG_BASE_URL;
        process.env.BRAVE_API_KEY = "fixture-brave-key";
        remoteResult = failure;
        brave = spyOn(braveService, "braveWebSearch").mockResolvedValue({ success: false, error: "fixture" });
        send = spyOn(embedHelper, "sendStandardEmbed").mockResolvedValue();
        errors = spyOn(log, "error").mockResolvedValue(undefined);
      });
      afterEach(() => {
        for (const spy of [brave, send, errors]) spy.mockRestore();
      });

      it("posts one progress notice across the MCP and the engine that takes over", async () => {
        await ToolRegistry.executeTool("lookup_topics", args, { ...context(), suppressProgressNotices: false });
        expect(brave).toHaveBeenCalledTimes(1);
        expect(send.mock.calls.map(([, , options]) => options.titleKey)).toEqual([
          "tools.search.category_search_title",
          "general.errors.web_search_failed.title",
        ]);
      });

      it("contacts no engine once the turn is cancelled", async () => {
        const turn = new AbortController();
        onRemoteCall = () => turn.abort();
        const cancelled = { ...context(), abortSignal: turn.signal };
        expect((await ToolRegistry.executeTool("lookup_topics", args, cancelled)).success).toBe(false);
        expect(effects).toEqual(["reader"]);
        expect(brave).not.toHaveBeenCalled();
      });
    });
  });

  it("revalidates removal and disabling before using a pooled registration", async () => {
    declarations.set("reader", ["fetch"]);
    enabledConfigs.mockResolvedValue({ status: "fresh", configs: [guildServer("reader", "url_fetcher")] });
    await getAvailableToolsWithMCP(BUILT_INS, "google", stateForContext());
    enabledConfigs.mockResolvedValue({ status: "fresh", configs: [] });
    expect((await ToolRegistry.executeTool("fetch", {}, context())).success).toBe(false);
    expect(effects).toEqual([]);
    expect((await ToolRegistry.executeTool("fetch_url", {}, context())).success).toBe(true);
  });
});
