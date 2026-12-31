import { beforeEach, afterEach, describe, expect, it, setSystemTime, spyOn } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { AssembledServerConfig } from "@/types/db/schema";
import { ToolRegistry, type ToolStateForContext } from "@/tools/toolRegistry";
import { ManageLongTermMemoryTool } from "@/tools/functionCalls/manageLongTermMemoryTool";
import type { Tool } from "@/types/tool/interfaces";
import { DOCUMENT_HINT_TEMPLATE } from "@/utils/text/context/dialogueHistory";
import { CONDITIONING_INTERACTION_RESPONSE_TEMPLATE } from "@/utils/conditioning/conditioningInteractionContext";
import { personaSections } from "@/db/seed/catalog/personas";
import { systemPromptSections } from "@/db/seed/catalog/systemPrompts";
import { DEFAULT_SYSTEM_PROMPT } from "@/utils/text/context/templates";
import { SPACER_TEMPLATE } from "@/utils/text/context/timeAwareness";
import { findUnsupportedPresetMacros } from "@/utils/text/stPresetEngine";
import {
  createToolPromptMacroResolver,
  createToolPromptMacroResolverForState,
  type PromptCapabilityValues,
  type ToolPromptMacroContext,
  resolvePromptCapabilityValues,
  UNAVAILABLE_TOOL_TEXT,
} from "@/utils/tools/toolPromptMacros";
import { renderPromptConditionals, renderStConditionals } from "@/utils/tools/promptConditionals";
import { createPersona } from "../../helpers/fixtures";

const ENABLED_CAPABILITIES: PromptCapabilityValues = {
  tool_use: true,
  self_teaching: true,
  personal_memories: true,
  emoji_usage: true,
  sticker_usage: true,
  web_search: true,
  manage_message: true,
  thread_creation: true,
  image_generation: true,
  video_generation: true,
  voice_message: true,
  user_blocking: true,
  short_term_memory: true,
  time_awareness: true,
};

const TOOL_STATE = {
  server_id: "1",
  activePersonaHasElevenlabsVoice: false,
  llm: {
    llm_codename: "test",
    has_tools: true,
    sees_images: false,
    sees_videos: false,
    sees_youtube: false,
    supports_structoutput: false,
  },
  config: {
    emoji_usage_enabled: true,
    sticker_usage_enabled: true,
    web_search_enabled: true,
    self_teaching_enabled: true,
    manage_message_enabled: true,
    imagegen_enabled: true,
    videogen_enabled: true,
    voice_message_enabled: true,
    user_blocking_enabled: true,
    user_info_updates_enabled: true,
    thread_creation_enabled: true,
    conditioning_interactions_enabled: false,
    dice_rolling_enabled: false,
    task_management_enabled: true,
    cross_channel_messaging_enabled: true,
    danbooru_enabled: true,
    motion_viewer_enabled: true,
  },
} satisfies ToolStateForContext;

async function render(
  text: string,
  values: Partial<Record<`${"capability" | "tool" | "tool_family"}:${string}`, boolean>>,
): Promise<{ text: string; warnings: string[] }> {
  const warnings: string[] = [];
  const rendered = await renderPromptConditionals(text, {
    evaluate: (predicate) => ("name" in predicate ? values[`${predicate.namespace}:${predicate.name}`] : undefined),
    warn: (message) => warnings.push(message),
  });
  return { text: rendered, warnings };
}

describe("prompt conditionals", () => {
  it("selects capability and tool branches", async () => {
    const result = await render(
      "A{{if capability:self_teaching}}B{{else}}C{{/if}}{{if tool:web_search}}D{{/if}}{{if tool_family:url_fetch}}F{{/if}}E",
      {
        "capability:self_teaching": true,
        "tool:web_search": false,
        "tool_family:url_fetch": true,
      },
    );

    expect(result.text).toBe("ABFE");
    expect(result.warnings).toEqual([]);
  });

  it("supports inversion and nested blocks", async () => {
    const result = await render(
      "{{if !capability:self_teaching}}off{{else}}on{{if tool:update_long_term_memory}}+update{{/if}}{{/if}}",
      {
        "capability:self_teaching": true,
        "tool:update_long_term_memory": true,
      },
    );

    expect(result.text).toBe("on+update");
  });

  it("preserves selected branch whitespace verbatim", async () => {
    const result = await render("before\n{{if capability:web_search}}  kept\n{{/if}}after", {
      "capability:web_search": true,
    });

    expect(result.text).toBe("before\n  kept\nafter");
  });

  it("treats unknown predicates as false even when inverted", async () => {
    const result = await render("{{if !capability:not_real}}unsafe{{else}}fallback{{/if}}", {});

    expect(result.text).toBe("fallback");
    expect(result.warnings).toEqual(["Unknown prompt condition: !capability:not_real"]);
  });

  it("omits malformed and unclosed conditional blocks", async () => {
    const malformed = await render("before{{if capability:self_teaching}}hidden{{else extra}}fallback{{/if}}after", {
      "capability:self_teaching": true,
    });
    const unclosed = await render("before{{if capability:self_teaching}}hidden", {
      "capability:self_teaching": true,
    });

    expect(malformed.text).toBe("beforeafter");
    expect(malformed.warnings).toHaveLength(1);
    expect(unclosed.text).toBe("before");
    expect(unclosed.warnings).toHaveLength(1);
  });

  it.each([
    "24:00-04:00",
    "23:00-04:60",
    "9:00-12:00",
    "23:00",
    "08:00-08:00",
  ])("omits both branches of an invalid time range %s", async (range) => {
    const block = `{{if !time:${range}}}yes{{else}}no{{/if}}`;
    const result = await render(`before${block}after`, {});
    expect(result.text).toBe("beforeafter");
    expect(result.warnings).toHaveLength(1);
    expect(findUnsupportedPresetMacros(block)).toHaveLength(1);
  });

  it("does not leave an empty paragraph where a block rendered to nothing", async () => {
    const input = "intro.\n\n{{if tool:absent}}skipped{{/if}}\n\noutro.";
    const result = await render(input, {});

    expect(result.text).toBe("intro.\n\noutro.");
  });

  it("collapses only one separator when consecutive blocks all render to nothing", async () => {
    const input = "intro.\n\n{{if tool:absent}}a{{/if}}{{if tool:absent}}b{{/if}}\n\noutro.";
    const result = await render(input, {});

    expect(result.text).toBe("intro.\n\noutro.");
  });

  it("keeps the separator when the block renders content", async () => {
    const input = "intro.\n\n{{if tool:present}}kept{{/if}}\n\noutro.";
    const result = await render(input, { "tool:present": true });

    expect(result.text).toBe("intro.\n\nkept\n\noutro.");
  });

  it("preserves authored blank lines inside a selected branch", async () => {
    const input = "{{if tool:present}}one\n\n\n\ntwo{{/if}}";
    const result = await render(input, { "tool:present": true });

    expect(result.text).toBe("one\n\n\n\ntwo");
  });

  it("leaves an inline removal alone when no blank-line separator surrounds it", async () => {
    const input = "before {{if tool:absent}}gone{{/if}} after";
    const result = await render(input, {});

    expect(result.text).toBe("before  after");
  });

  it("leaves legacy handlebars conditionals untouched", async () => {
    const input = "{{#if self_teaching}}legacy{{/if}}";
    const result = await render(input, {});

    expect(result.text).toBe(input);
  });
});

describe("prompt macro resolver condition integration", () => {
  let loadTools: ReturnType<typeof spyOn<typeof ToolRegistry, "getAvailableToolsWithMCP">>;

  beforeEach(() => {
    loadTools = spyOn(ToolRegistry, "getAvailableToolsWithMCP").mockResolvedValue({
      builtInTools: [],
      mcpFunctionNames: [],
      totalCount: 0,
    });
  });
  afterEach(() => {
    loadTools.mockRestore();
    setSystemTime();
  });

  function resolverForTools(
    names: string[],
    overrides?: ToolPromptMacroContext,
    mcpToolFamilies: Record<string, string> = {},
  ) {
    const memoryActions = [
      ...(names.includes("create_long_term_memory") ? ["create"] : []),
      ...(names.includes("update_long_term_memory") ? ["update", "delete"] : []),
    ];
    const builtInTools: Tool[] = names
      .filter((name) => name !== "create_long_term_memory" && name !== "update_long_term_memory")
      .map((name) => ({
        name,
        description: name,
        category: "search",
        parameters: { type: "object", properties: {}, required: [] },
        isAvailableFor: () => true,
        execute: async () => ({ success: true }),
      }));
    if (memoryActions.length > 0) builtInTools.push(new ManageLongTermMemoryTool().withActions(memoryActions));
    const mcpFunctionNames = Object.keys(mcpToolFamilies);
    loadTools.mockResolvedValue({
      builtInTools,
      mcpFunctionNames,
      totalCount: builtInTools.length + mcpFunctionNames.length,
      mcpToolFamilies,
    });
    return createToolPromptMacroResolver({
      provider: "google",
      stateForContext: TOOL_STATE,
      capabilities: ENABLED_CAPABILITIES,
      ...overrides,
    });
  }

  it.each([
    ["23:00-04:00", "17:14", 5.75, "out"],
    ["23:00-04:00", "17:15", 5.75, "in"],
    ["23:00-04:00", "18:15", 5.75, "in"],
    ["23:00-04:00", "22:14", 5.75, "in"],
    ["23:00-04:00", "22:15", 5.75, "out"],
    ["09:30-12:00", "13:00", -3.5, "in"],
    ["09:30-12:00", "15:30", -3.5, "out"],
  ] as const)("checks %s at %s UTC with server offset %s", async (range, utc, offset, expected) => {
    setSystemTime(new Date(`2030-01-01T${utc}:00Z`));
    const resolver = createToolPromptMacroResolverForState(createPersona({ config: { timezone_offset: offset } }));
    const block = `{{if time:${range}}}in{{else}}out{{/if}}`;
    expect(await resolver.expand(block)).toBe(expected);
    expect(loadTools).not.toHaveBeenCalled();
  });

  it("uses one clock across expansions and nests inverted ranges with capability conditions", async () => {
    setSystemTime(new Date("2030-01-01T22:59:59Z"));
    const resolver = createToolPromptMacroResolverForState(createPersona({ config: { tool_use_enabled: false } }));
    const prompt = "{{if !time:23:00-04:00}}{{if !capability:tool_use}}day{{/if}}{{/if}}";
    expect(await resolver.expand(prompt)).toBe("day");
    setSystemTime(new Date("2030-01-01T23:00:00Z"));
    expect(await resolver.expand(prompt)).toBe("day");
  });

  it("disables both normal and inverted time ranges when time awareness is off", async () => {
    const resolver = createToolPromptMacroResolverForState(
      createPersona({ config: { time_awareness_enabled: false } }),
    );
    expect(
      await resolver.expand("{{if time:23:00-04:00}}night{{else}}off{{/if}}{{if !time:23:00-04:00}}day{{/if}}"),
    ).toBe("off");
  });

  it("renders the current default like the rollback fallback with the available tools", async () => {
    const migration = readFileSync(
      join(process.cwd(), "src/db/migrations/061_default_system_prompt_read_time.down.sql"),
      "utf8",
    );
    const literal = migration.match(/SET system_prompt = E'((?:''|[^'])*)'\s+WHERE/s)?.[1];

    if (!literal) throw new Error("Missing default prompt in the rollback");
    const resolver = resolverForTools(["create_long_term_memory", "update_long_term_memory"]);
    const rollbackPrompt = literal.replaceAll("''", "'").replaceAll("\\n", "\n");
    expect(await resolver.expand(rollbackPrompt)).toBe(await resolver.expand(DEFAULT_SYSTEM_PROMPT));
  });

  it("evaluates capability blocks before expanding surviving tool macros", async () => {
    const resolver = resolverForTools(["create_long_term_memory"]);

    expect(await resolver.expand("{{if capability:self_teaching}}Use {memory_tool}.{{/if}}")).toBe(
      "Use `manage_long_term_memory` with action `create`.",
    );
  });

  it("does not name a tool through a static macro when the turn cannot call it", async () => {
    const failures: string[] = [];
    for (const hasTools of [true, false]) {
      const resolver = resolverForTools(["create_long_term_memory"], {
        stateForContext: { ...TOOL_STATE, llm: { ...TOOL_STATE.llm, has_tools: hasTools } },
      });
      const expanded = await resolver.expand("Use {memory_tool}, then {task_tool}.");
      const expected = `Use ${hasTools ? "`manage_long_term_memory` with action `create`" : UNAVAILABLE_TOOL_TEXT}, then ${UNAVAILABLE_TOOL_TEXT}.`;
      if (expanded !== expected) failures.push(`has_tools=${hasTools}: ${expanded}`);
    }
    expect(failures).toEqual([]);
  });

  it("gates every static tool macro in the seeded prompts", async () => {
    const resolver = createToolPromptMacroResolver({
      provider: "google",
      stateForContext: { ...TOOL_STATE, llm: { ...TOOL_STATE.llm, has_tools: false } },
      capabilities: ENABLED_CAPABILITIES,
    });
    const prompts = [
      ...systemPromptSections.flatMap((section) => section.rows).map((row) => [row.name, row.promptText]),
      ...personaSections
        .flatMap((section) => section.rows)
        .map((row) => [`${row.name} (${row.language})`, row.attributes.join("\n")]),
    ];
    const failures: string[] = [];
    for (const [name, text] of prompts) {
      if ((await resolver.expand(text)).includes(UNAVAILABLE_TOOL_TEXT)) failures.push(name);
    }
    expect(failures).toEqual([]);
  });

  it("removes the default memory instructions when tool use is disabled", async () => {
    const resolver = createToolPromptMacroResolver({
      capabilities: { ...ENABLED_CAPABILITIES, tool_use: false },
    });

    const expanded = await resolver.expand(DEFAULT_SYSTEM_PROMPT);

    expect(expanded.trim()).toBe(DEFAULT_SYSTEM_PROMPT.split("{{if")[0].trim());
    expect(expanded).toContain("{bot}");
    expect(expanded).not.toContain("docs.tomoribot.app");
    expect(expanded).not.toContain("review_capabilities");
    expect(expanded).not.toContain("{{if");
  });

  it("filters the runtime tool set by deliberate tool permissions", async () => {
    const resolver = resolverForTools(["create_long_term_memory", "web_search"], {
      deliberateToolAllowedNames: ["web_search"],
    });

    const expanded = await resolver.expand(
      "{{if tool:create_long_term_memory}}memory{{else}}no-memory{{/if}}/{{if tool:web_search}}search{{/if}}",
    );

    expect(expanded).toBe("no-memory/search");
  });

  it("names a tool in a context hint only when the turn exposes it", async () => {
    const hints = [
      { template: DOCUMENT_HINT_TEMPLATE, toolName: "read_file" },
      { template: SPACER_TEMPLATE, toolName: "reveal_message_metadata" },
      { template: CONDITIONING_INTERACTION_RESPONSE_TEMPLATE, toolName: "interact_with_target" },
    ];
    const failures: string[] = [];
    for (const { template, toolName } of hints) {
      for (const allowed of [true, false]) {
        const resolver = resolverForTools([toolName, "web_search"], {
          deliberateToolAllowedNames: allowed ? [toolName] : ["web_search"],
        });
        const expanded = await resolver.expand(template);
        if (expanded.includes(toolName) !== allowed || /\{(?:\{|conditioning_interaction_tool)/u.test(expanded)) {
          failures.push(`${toolName} allowed=${allowed}: ${expanded}`);
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it("hides tool branches when the active model cannot call tools", async () => {
    const resolver = resolverForTools(["create_long_term_memory"], {
      stateForContext: { ...TOOL_STATE, llm: { ...TOOL_STATE.llm, has_tools: false } },
    });

    expect(await resolver.expand("{{if tool:create_long_term_memory}}memory{{else}}none{{/if}}")).toBe("none");
  });

  it("renders and expands each default memory instruction when its tool is available", async () => {
    const resolver = resolverForTools(["create_long_term_memory", "update_long_term_memory"]);

    const expanded = await resolver.expand(DEFAULT_SYSTEM_PROMPT);

    expect(expanded).toContain("`manage_long_term_memory` with action `create`");
    expect(expanded).toContain("`manage_long_term_memory` with action `update`");
    expect(expanded).not.toContain("{{if");
  });

  it("renders self-diagnostic guidance for bundled and guild URL fetch tools", async () => {
    const bundled = await resolverForTools([
      "create_long_term_memory",
      "update_long_term_memory",
      "review_capabilities",
      "fetch_url",
    ]).expand(DEFAULT_SYSTEM_PROMPT);
    const guild = await resolverForTools(["review_capabilities"], {}, { read_webpage: "url_fetcher" }).expand(
      DEFAULT_SYSTEM_PROMPT,
    );

    expect(bundled).toContain("`review_capabilities`");
    expect(bundled).toContain("`fetch_url`");
    expect(bundled).toContain("https://docs.tomoribot.app/llms.txt");
    const paragraphs = bundled.trim().split("\n\n");
    expect(paragraphs[0]).toContain("{bot}");
    const memory = paragraphs.findIndex((text) => text.includes("`manage_long_term_memory` with action `create`"));
    expect(memory).toBeGreaterThan(0);
    expect(paragraphs.findIndex((text) => text.includes("`review_capabilities`"))).toBeGreaterThan(memory);
    expect(guild).toContain("`read_webpage`");
    expect(guild).not.toContain("`fetch_url`");
    expect(guild).not.toContain(UNAVAILABLE_TOOL_TEXT);
  });

  it("renders the image generation preset without the tag-based blocks when only generate_image is available", async () => {
    const preset = systemPromptSections
      .flatMap((section) => section.rows)
      .find((row) => row.name === "Default + Image Generation Expert");
    const resolver = resolverForTools(["generate_image"]);

    const expanded = await resolver.expand(preset?.promptText ?? "");

    expect(expanded).toContain("`generate_image`");
    expect(expanded).not.toContain("generate_image_nai");
    expect(expanded).not.toContain("danbooru_search");
    expect(expanded).not.toContain("{{");
    expect(expanded).not.toMatch(/\n[^\S\n]*\n[^\S\n]*\n/);
  });

  it("renders NovelAI instructions with the unified tool name when a NovelAI model is available", async () => {
    const preset = systemPromptSections
      .flatMap((section) => section.rows)
      .find((row) => row.name === "Default + Image Generation Expert");
    const resolver = resolverForTools(["generate_image"]);
    const available = await loadTools("google", TOOL_STATE);
    available.builtInTools[0].parameters.properties.artist = { type: "string" };

    const expanded = await resolver.expand(preset?.promptText ?? "");

    expect(expanded).not.toContain("generate_image_nai");
    expect(expanded).toContain("`spoken_text`");
    expect(expanded).toContain("`Text:`");
    expect(expanded).toContain("`generate_image`");
    expect(expanded).not.toContain("{{");
  });

  it("does not infer URL-fetch availability from unrelated read tools", async () => {
    const resolver = resolverForTools(["review_capabilities", "read_file"]);

    const expanded = await resolver.expand(DEFAULT_SYSTEM_PROMPT);

    expect(expanded).toContain("`review_capabilities`");
    expect(expanded).not.toContain("docs.tomoribot.app");
  });

  it("maps public capability names independently from database column names", () => {
    const values = resolvePromptCapabilityValues(
      {
        tool_use_enabled: false,
        self_teaching_enabled: false,
        personal_memories_enabled: true,
        emoji_usage_enabled: true,
        sticker_usage_enabled: false,
        web_search_enabled: true,
        manage_message_enabled: false,
        thread_creation_enabled: true,
        conditioning_interactions_enabled: false,
        dice_rolling_enabled: false,
        task_management_enabled: true,
        cross_channel_messaging_enabled: true,
        danbooru_enabled: true,
        motion_viewer_enabled: true,
        imagegen_enabled: false,
        videogen_enabled: true,
        voice_message_enabled: false,
        user_blocking_enabled: true,
        short_term_memory_enabled: false,
        time_awareness_enabled: true,
      } as AssembledServerConfig,
      true,
    );

    expect(values).toMatchObject({
      tool_use: false,
      self_teaching: false,
      sticker_usage: false,
      image_generation: false,
      video_generation: true,
      short_term_memory: false,
    });
  });

  it("reports tool_use off when the active model cannot call tools even with the server switch on", () => {
    const config = { tool_use_enabled: true } as AssembledServerConfig;

    expect([true, false].map((hasTools) => resolvePromptCapabilityValues(config, hasTools).tool_use)).toEqual([
      true,
      false,
    ]);
  });
});

describe("SillyTavern conditional compatibility reporting", () => {
  it("accepts both conditional dialects", () => {
    expect(
      findUnsupportedPresetMacros(
        "{{if capability:self_teaching}}memory{{else}}none{{/if}} {{if !tool:web_search}}offline{{/if}}",
      ),
    ).toEqual([]);
    expect(findUnsupportedPresetMacros("{{#if self_teaching}}legacy{{/if}}")).toEqual([]);
    expect(findUnsupportedPresetMacros("{{#if time}}{{if time:23:00-04:00}}{{isotime}}{{/if}}{{/if}}")).toEqual([]);
  });
});

describe("shared SillyTavern conditional tree", () => {
  function renderSt(text: string, values: Record<string, string> = {}) {
    const warnings: string[] = [];
    const rendered = renderStConditionals(text, {
      resolveCondition: (expression) => values[expression] ?? "",
      warn: (message) => warnings.push(message),
    });
    return { text: rendered, warnings };
  }

  it.each(["", "false", " FALSE ", "0", " 0 "])("treats %j as falsy and inverts unless", (value) => {
    expect(
      renderSt("{{#if flag}}yes{{else}}no{{/if}}/{{#unless flag}}off{{else}}on{{/unless}}", { flag: value }).text,
    ).toBe("no/off");
  });

  it.each(["true", "1", "text", "00"])("treats %j as truthy", (value) => {
    expect(renderSt("{{#if flag}}yes{{else}}no{{/if}}", { flag: value }).text).toBe("yes");
  });

  it("pairs shared closers across both nesting directions", async () => {
    const input =
      "{{#if {{description}}}}A{{if capability:web_search}}B{{#unless missing}}C{{/unless}}{{else}}D{{/if}}{{else}}E{{/if}}";
    const first = renderSt(input, { "{{description}}": "present" });
    expect(first.text).toBe("A{{if capability:web_search}}BC{{else}}D{{/if}}");
    const second = await render(first.text, { "capability:web_search": true });
    expect(second.text).toBe("ABC");
    expect(first.warnings).toEqual([]);
    expect(second.warnings).toEqual([]);
  });

  it("renders native conditionals alongside preserved Handlebars blocks", async () => {
    const input = "{{#unless flag}}legacy{{/unless}}/{{if tool:search}}live{{else}}off{{/if}}";
    expect((await render(input, { "tool:search": true })).text).toBe("{{#unless flag}}legacy{{/unless}}/live");
  });

  it("closes unclosed Handlebars blocks at the node end", () => {
    const result = renderSt("before{{#if flag}}yes{{#unless missing}}nested", { flag: "1" });
    expect(result.text).toBe("beforeyesnested");
    expect(result.warnings).toHaveLength(2);
  });

  it.each([
    "{{#if flag}}a{{else}}b{{else}}c{{/if}}",
    "{{#if flag}}a{{else extra}}b{{/if}}",
    "{{#unless flag}}a{{/if}}",
    "{{#if flag}}a{{/unless}}",
    "{{#if}}a{{/if}}",
    "{{#unless}}a{{/unless}}",
    "{{#if flag}}a{{/if extra}}",
  ])("omits malformed blocks: %s", (block) => {
    const result = renderSt(`before${block}after`, { flag: "1" });
    expect(result.text).toBe("beforeafter");
    expect(result.warnings).toHaveLength(1);
    expect(findUnsupportedPresetMacros(block)).toHaveLength(1);
  });

  it("omits unterminated opening tags without repeatedly scanning their nested braces", () => {
    const input = `prefix${"{{#if ".repeat(10_000)}`;
    const result = renderSt(input);
    expect(result.text).toBe("prefix");
    expect(result.warnings).toHaveLength(1);
    expect(findUnsupportedPresetMacros(input)).toHaveLength(1);
  });

  it("drops stray else and both closers with warnings", () => {
    const result = renderSt("a{{else}}b{{/if}}c{{/unless}}d");
    expect(result.text).toBe("abcd");
    expect(result.warnings).toHaveLength(3);
  });

  it("bounds nesting without applying text transformations on overflow", () => {
    const valid = `${"{{#if flag}}".repeat(32)}kept${"{{/if}}".repeat(32)}`;
    expect(renderSt(valid, { flag: "1" }).text).toBe("kept");
    const input = `{{setvar::flag::1}}{{#if flag}}${valid}{{/if}}`;
    let transforms = 0;
    const warnings: string[] = [];
    expect(
      renderStConditionals(input, {
        resolveCondition: () => "1",
        transformText: () => {
          transforms++;
          return "changed";
        },
        warn: (message) => warnings.push(message),
      }),
    ).toBe(input);
    expect(transforms).toBe(0);
    expect(warnings).toHaveLength(1);
    expect(findUnsupportedPresetMacros(input).length).toBeGreaterThan(0);
  });

  it("keeps paragraph separators consistent with native conditionals", () => {
    expect(renderSt("intro.\n\n{{#if absent}}gone{{/if}}\n\noutro.").text).toBe("intro.\n\noutro.");
  });
});
