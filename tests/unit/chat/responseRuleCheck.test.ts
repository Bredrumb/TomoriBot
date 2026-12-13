import { afterAll, afterEach, describe, expect, it, spyOn } from "bun:test";
import { Type, type CallableTool } from "@google/genai";
import type { GuildMcpServerRow } from "@/types/db/schema";
import { checkResponseRules, parseRuleReport, type RuleCheckState } from "@/utils/chat/responseRuleCheck";
import { getGuildMcpManager } from "@/utils/mcp/guildMcpManager";
import { mcpRepository } from "@/utils/db/repositories";
import { toolRepository } from "@/utils/db/repositories/ToolRepository";
import { log } from "@/utils/misc/logger";

const prose = "🦊 A quiet character waits by the door while the rain falls outside.";
const analysis = () => ({
  score: 80,
  band: "light",
  word_count: 14,
  violations: [
    {
      type: "Violation",
      rule: "slop_phrase",
      match: "PRIVATE_SNIPPET",
      context: "PRIVATE_CONTEXT",
      penalty: 3,
      start: 2,
      end: 7,
    },
  ],
  counts: { slop_phrases: 1 },
  total_penalty: 3,
  weighted_sum: 3,
  density: 0.2,
  advice: ["PRIVATE_ADVICE"],
});
const checker: CallableTool = {
  tool: async () => ({
    functionDeclarations: [
      {
        name: "lint_reply",
        parameters: { type: Type.OBJECT, properties: { text: { type: Type.STRING } }, required: ["text"] },
      },
    ],
  }),
  callTool: async () => {
    throw new Error("Author route must not run");
  },
};
const row: GuildMcpServerRow = {
  server_id: 42,
  guild_mcp_id: 7,
  name: "fixture-checker",
  url: "https://example.com/mcp",
  key_version: 1,
  is_enabled: true,
  server_type: "prose_linter",
  last_discovered_tool_names: ["lint_reply"],
};
const reference = { scope: "workspace", registrationId: 7, toolName: "lint_reply" } as const;

describe("optional response rule evidence", () => {
  const guild = getGuildMcpManager();
  const realDiscovery = guild.getRegisteredTool.bind(guild);
  const registration = spyOn(mcpRepository, "loadGuildMcpConfigsResult").mockResolvedValue({
    status: "fresh",
    configs: [row],
  });
  const discovery = spyOn(guild, "getRegisteredTool").mockResolvedValue(checker);
  const invoke = spyOn(guild, "callInternalRuleChecker").mockResolvedValue({
    content: [{ type: "text", text: JSON.stringify(analysis()) }],
  });
  const errors = spyOn(log, "error").mockImplementation(async () => {});
  const info = spyOn(log, "info").mockImplementation(() => {});
  afterEach(() => {
    registration.mockResolvedValue({ status: "fresh", configs: [row] });
    discovery.mockResolvedValue(checker);
    invoke.mockResolvedValue({ content: [{ type: "text", text: JSON.stringify(analysis()) }] });
    for (const spy of [registration, discovery, invoke, errors, info]) spy.mockClear();
  });
  afterAll(() => {
    for (const spy of [registration, discovery, invoke, errors, info]) spy.mockRestore();
  });

  it("checks repeated corrections locally without treating a single correction as a finding", async () => {
    const signal = new AbortController().signal;
    for (const text of [
      "I'm not angry, I'm tired.",
      "It wasn’t fear. It was hunger.",
      "Not a promise. A curse.",
      "He didn't leave because she asked, he left because he wanted to.",
      "You're not brave, you're stubborn.",
      "It's not just a map but a key.",
      "Not only bright, but warm.",
    ]) {
      const state: RuleCheckState = { calls: 0 };
      expect(await checkResponseRules(42, null, text, state, signal)).toEqual({ status: "clean" });
      state.priorReplies = ["Not a gift. A loan."];
      expect(await checkResponseRules(42, null, text, state, signal)).toMatchObject({
        status: "report",
        evidence: { negation_reframe: 2 },
      });
      expect(await checkResponseRules(42, { scope: "none" }, text, state, signal)).toEqual({ status: "disabled" });
    }
    expect(registration).not.toHaveBeenCalled();
    expect(discovery).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
  });

  it("distinguishes an emphatic closing contrast from a standalone correction", async () => {
    const signal = new AbortController().signal;
    const check = (text: string) => checkResponseRules(42, null, text, { calls: 0 }, signal);
    expect(await check("I planned that. **It’s not luck, it’s skill!**")).toMatchObject({
      evidence: { closing_reframe: 1 },
    });
    expect(await check("Watch closely. That's not a trick. That's real magic!")).toMatchObject({
      evidence: { closing_reframe: 1 },
    });
    expect(await check("It's not Tuesday, it's Wednesday!")).toEqual({ status: "clean" });
    expect(await check("I checked. It's not Tuesday, it's Wednesday.")).toEqual({ status: "clean" });
    expect(await check("I planned that. It's not luck, it's skill! Now watch.")).toEqual({ status: "clean" });
  });

  it("distinguishes a pile of stock descriptions from an isolated detail or quotation", async () => {
    const check = (text: string, ...priorReplies: string[]) =>
      checkResponseRules(42, null, text, { calls: 0, priorReplies }, new AbortController().signal);
    const description = "Her breath hitched. The air crackled with tension. A shiver ran down her spine.";
    expect(await check(description)).toMatchObject({ evidence: { stock_phrase: 3 } });
    expect(await check(`> ${description}`)).toEqual({ status: "clean" });
    expect(await check("Smells like ozone, rain, and wet stone.")).toEqual({ status: "clean" });
    expect(await check("Ozone absorbs UV light.", "What is ozone?")).toEqual({ status: "clean" });
    expect(await check("A brief moment passed.", "For a brief moment, I forgot.")).toMatchObject({
      evidence: { stock_phrase: 2 },
    });
  });

  it("flags a string of questions only when the previous reply also kept asking", async () => {
    const signal = new AbortController().signal;
    const check = (...priorReplies: string[]) =>
      checkResponseRules(42, null, "What?! Was it the wind? Is someone there?", { calls: 0, priorReplies }, signal);
    const prior = "Where? When? Why? Tell me.";
    expect(await check(prior)).toMatchObject({ evidence: { question_cluster: 3 } });
    expect(await check(prior, "Hang on.")).toEqual({ status: "clean" });
    expect(await check("Really?!?")).toEqual({ status: "clean" });
    expect(await check()).toEqual({ status: "clean" });
  });

  it("bounds the dialogue window, ignores Markdown examples and respects recurring voice", async () => {
    const check = (text: string, ...priorReplies: string[]) =>
      checkResponseRules(42, null, text, { calls: 0, priorReplies }, new AbortController().signal);
    expect(await check("**Will you stay**?", "All right?", "Where?")).toMatchObject({
      evidence: { question_ending: 3 },
    });
    expect(await check("Ready?", "Yes?", "No.", "Really?")).toEqual({ status: "clean" });
    expect(await check("I take the key.", "*I take the coat.*", "I take the bag.")).toMatchObject({
      evidence: { repeated_opening: 3 },
    });
    expect(await check("For a brief moment, she froze.", "For a brief moment, he waited.")).toMatchObject({
      evidence: { stock_phrase: 2 },
    });
    const dramatic = "a\u2014b\u2014c\u2014d\u2014e";
    expect(await check(dramatic)).toMatchObject({ evidence: { em_dash: 4 } });
    expect(await check(dramatic, dramatic)).toEqual({ status: "clean" });
    const contrast = "Not a trick. A test.";
    expect(await check(contrast, contrast, "One.", "Two.", "Three.")).toEqual({ status: "clean" });
    expect(await check(contrast, `> ${contrast}`, `\`${contrast}\``, `\`\`\`\n${contrast}\n\`\`\``)).toEqual({
      status: "clean",
    });
    expect(await check("not ".repeat(24000) + contrast, contrast)).toEqual({ status: "clean" });
  });

  it("accepts structured, JSON text or plain text reports and rejects tool errors, media and oversize output", () => {
    expect(parseRuleReport({ content: [], structuredContent: analysis() })).toEqual(analysis());
    expect(parseRuleReport({ content: [{ type: "text", text: JSON.stringify(analysis()) }] })).toEqual(analysis());
    expect(parseRuleReport({ content: [{ type: "text", text: "Line 1: hedge word" }] })).toBe("Line 1: hedge word");
    expect(parseRuleReport({ content: [{ type: "text", text: "  " }] })).toBeNull();
    for (const raw of [
      { isError: true, content: [{ type: "text", text: "PRIVATE_FAILURE" }] },
      { content: [{ type: "image", data: "", mimeType: "image/png" }] },
      { content: [{ type: "text", text: "x".repeat(40000) }] },
      { content: Array.from({ length: 9 }, () => ({ type: "text", text: "x" })) },
    ])
      expect(() => parseRuleReport(raw)).toThrow();
  });

  it("reuses exact text on the same connection and bounds changed candidates to two calls", async () => {
    const state: RuleCheckState = { calls: 0 };
    const signal = new AbortController().signal;
    expect((await checkResponseRules(42, { scope: "none" }, prose, state, signal)).status).toBe("disabled");
    expect((await checkResponseRules(42, reference, prose, state, signal)).status).toBe("report");
    expect((await checkResponseRules(42, reference, prose, state, signal)).status).toBe("report");
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke.mock.calls[0]?.slice(1, 3)).toEqual(["lint_reply", prose]);
    await checkResponseRules(42, reference, `${prose} Again.`, state, signal);
    expect((await checkResponseRules(42, reference, `${prose} Finally.`, state, signal)).status).toBe("exhausted");
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(info.mock.calls)).not.toContain("PRIVATE_");
    expect(errors).not.toHaveBeenCalled();
  });

  it("treats a foreign, disabled, removed or retyped registration as no checker, even for cached text", async () => {
    const state: RuleCheckState = { calls: 0 };
    const signal = new AbortController().signal;
    await checkResponseRules(42, reference, prose, state, signal);
    for (const configs of [
      [],
      [{ ...row, server_id: 99 }],
      [{ ...row, is_enabled: false }],
      [{ ...row, guild_mcp_id: 8 }],
      [{ ...row, server_type: null }],
    ]) {
      registration.mockResolvedValue({ status: "fresh", configs });
      expect((await checkResponseRules(42, reference, prose, state, signal)).status).toBe("disabled");
    }
    expect(discovery).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(errors).not.toHaveBeenCalled();
  });

  it("detects removal during discovery and invalidates reuse after connection replacement", async () => {
    const signal = new AbortController().signal;
    const state: RuleCheckState = { calls: 0 };
    await checkResponseRules(42, reference, prose, state, signal);
    discovery.mockResolvedValue({ ...checker });
    await checkResponseRules(42, reference, prose, state, signal);
    expect(invoke).toHaveBeenCalledTimes(2);
    registration
      .mockResolvedValueOnce({ status: "fresh", configs: [row] })
      .mockResolvedValueOnce({ status: "fresh", configs: [] });
    expect((await checkResponseRules(42, reference, prose, { calls: 0 }, signal)).status).toBe("failed");
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it("reports transport and malformed checker errors once without private payloads", async () => {
    for (const raw of [
      { isError: true, content: [{ type: "text", text: "PRIVATE_FAILURE" }] },
      { content: [{ type: "image", data: "PRIVATE_MEDIA", mimeType: "image/png" }] },
    ]) {
      invoke.mockResolvedValue(raw);
      expect((await checkResponseRules(42, reference, prose, { calls: 0 }, new AbortController().signal)).status).toBe(
        "failed",
      );
    }
    invoke.mockRejectedValue(new Error("PRIVATE_PROVIDER_BODY"));
    await checkResponseRules(42, reference, prose, { calls: 0 }, new AbortController().signal);
    expect(errors).toHaveBeenCalledTimes(3);
    expect(JSON.stringify([errors.mock.calls, info.mock.calls])).not.toContain("PRIVATE_");
  });

  it("preserves an already reported repository failure and normalizes private connection failures at one owner", async () => {
    registration.mockResolvedValue({ status: "unavailable", configs: [] });
    expect((await checkResponseRules(42, reference, prose, { calls: 0 }, new AbortController().signal)).status).toBe(
      "failed",
    );
    expect(errors).not.toHaveBeenCalled();
    registration.mockResolvedValue({ status: "fresh", configs: [row] });
    discovery.mockImplementation(realDiscovery);
    const decrypt = spyOn(toolRepository, "decryptMcpAuthToken").mockRejectedValue(
      new Error("PRIVATE_CREDENTIAL_FAILURE"),
    );
    // Stubbed because the unit lane's database may lack guild_mcp_servers, which adds a second error log.
    const recordFailure = spyOn(toolRepository, "recordMcpConnectFailure").mockResolvedValue({
      status: "failing",
      failingSince: new Date(),
    });
    try {
      expect((await checkResponseRules(42, reference, prose, { calls: 0 }, new AbortController().signal)).status).toBe(
        "failed",
      );
      expect(errors).toHaveBeenCalledTimes(1);
      expect(JSON.stringify([errors.mock.calls, info.mock.calls])).not.toContain("PRIVATE_");
    } finally {
      decrypt.mockRestore();
      recordFailure.mockRestore();
    }
  });

  it("cancels hung discovery or execution, discards late results and logs no operational error", async () => {
    for (const stage of ["discovery", "execution"]) {
      const controller = new AbortController();
      if (stage === "discovery")
        discovery.mockImplementation(async () => {
          controller.abort();
          return new Promise(() => {});
        });
      else {
        discovery.mockResolvedValue(checker);
        invoke.mockImplementation(async (_row, _tool, _text, signal) => {
          controller.abort();
          expect(signal.aborted).toBe(true);
          return new Promise(() => {});
        });
      }
      expect((await checkResponseRules(42, reference, prose, { calls: 0 }, controller.signal)).status).toBe(
        "cancelled",
      );
    }
    expect(errors).not.toHaveBeenCalled();
  });

  it("reports a saved bot-wide checker as failed without calling any service", async () => {
    expect(
      (
        await checkResponseRules(
          42,
          { scope: "global", serviceName: "fixture", toolName: "check_slop" },
          prose,
          { calls: 0 },
          new AbortController().signal,
        )
      ).status,
    ).toBe("failed");
    expect(discovery).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
  });

  it("bounds a stalled checker deadline separately from turn cancellation", async () => {
    const actualTimeout = AbortSignal.timeout.bind(AbortSignal);
    const timeout = spyOn(AbortSignal, "timeout").mockImplementation(() => actualTimeout(5));
    discovery.mockImplementation(async () => new Promise(() => {}));
    try {
      expect((await checkResponseRules(42, reference, prose, { calls: 0 }, new AbortController().signal)).status).toBe(
        "failed",
      );
      expect(invoke).not.toHaveBeenCalled();
      expect(errors).toHaveBeenCalledTimes(1);
    } finally {
      timeout.mockRestore();
    }
  });
});
