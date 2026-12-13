import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type CommentPolicyFinding,
  collectMarkdownDashFindings,
  DEFAULT_AUDIT_LIMITS,
  inspectAuditCorpusSources,
  inspectCommentPolicySource,
  resolveAuditLimits,
} from "./checkCommentPolicy";
import { collectRepoPatternFindings, maskMarkdownCode } from "./lib/docProse";

// Env override keys are cleared and restored per file because locally exported COMMENT_AUDIT_* recalibration vars
// would skew test assertions.
const AUDIT_OVERRIDE_KEYS = [
  "COMMENT_AUDIT_DUPLICATE_MIN_WORDS",
  "COMMENT_AUDIT_DUPLICATE_MIN_CHARS",
  "COMMENT_AUDIT_LONG_BLOCK_LINES",
] as const;
const savedAuditOverrides = new Map<string, string | undefined>();

beforeAll(() => {
  for (const key of AUDIT_OVERRIDE_KEYS) {
    savedAuditOverrides.set(key, Bun.env[key]);
    delete Bun.env[key];
  }
});

afterAll(() => {
  for (const [key, value] of savedAuditOverrides) {
    if (value === undefined) {
      delete Bun.env[key];
    } else {
      Bun.env[key] = value;
    }
  }
});

describe("comment policy", () => {
  it("finds authored prose dashes without matching strings or regexes", () => {
    const source = [
      'const prose = "Keep — string";',
      "const matcher = /[—–]/u;",
      "const value = 1; // Keep rationale — callers depend on it",
      "",
    ].join("\n");

    const findings = inspectCommentPolicySource(source);

    expect(findings.map((finding) => finding.rule)).toEqual(["prose-dash"]);
  });

  it("finds prose dashes in locale strings, which ship to users as prose", () => {
    const source = ["export const ja = {", "  note: `ご注意 — TXTファイル`,", "};", ""].join("\n");

    const findings = inspectCommentPolicySource(source, "src/locales/ja/commands/tool.ts");

    expect(findings.map((finding) => finding.rule)).toEqual(["prose-dash"]);
  });

  it("reports the offending line inside a multi-line locale template", () => {
    const source = ["export const en = {", "  help: `First line", "Second line", "tiny — 0.5 GB`,", "};", ""].join(
      "\n",
    );

    const findings = inspectCommentPolicySource(source, "src/locales/en-US/commands/help.ts");

    expect(findings).toHaveLength(1);
    expect(findings[0]?.line).toBe(4);
  });

  it("leaves non-locale string literals alone", () => {
    const source = ['const label = "Keep — string";', ""].join("\n");

    expect(inspectCommentPolicySource(source, "src/utils/misc/labels.ts")).toEqual([]);
  });

  it("parses TSX without treating rendered text as a comment", () => {
    const source = [
      "const View = () => (",
      '  <section title="Keep — rendered text">',
      "    {/* Keep rationale — callers depend on this boundary */}",
      "  </section>",
      ");",
    ].join("\n");

    const findings = inspectCommentPolicySource(source, "fixture.tsx");

    expect(findings.map((finding) => finding.rule)).toEqual(["prose-dash"]);
  });

  it("finds numbered narration but leaves JSDoc ordered lists alone", () => {
    const source = [
      "// 1. Parse the value",
      "const value = parseValue();",
      "/**",
      " * Resolution order:",
      " * 1. Cache",
      " * 2. Database",
      " */",
      "export function read(): string {",
      '  return "ok";',
      "}",
      "",
    ].join("\n");

    const findings = inspectCommentPolicySource(source);

    expect(findings.map((finding) => finding.rule)).toEqual(["numbered-narration", "disallowed-jsdoc"]);
  });

  it("finds compound, sub-indexed, and parenthesized narration", () => {
    const source = [
      "// 11a.2. Capture the avatar",
      "// 13.5 Check the fallback",
      "// 2) Process the result",
      "const value = true;",
      "",
    ].join("\n");

    const findings = inspectCommentPolicySource(source);

    expect(findings.filter((finding) => finding.rule === "numbered-narration")).toHaveLength(3);
  });

  it("finds prompt-style rule scaffolding", () => {
    const source = [
      "// Rule 20: Constants at the top",
      "const first = 1;",
      "// Rule #7: Validate the partial data",
      "const second = 2;",
      "// Rule #8 and #9: Normalize the result",
      "const third = 3;",
      "",
    ].join("\n");
    const findings = inspectCommentPolicySource(source);

    expect(findings.map((finding) => finding.rule)).toEqual([
      "rule-scaffolding",
      "rule-scaffolding",
      "rule-scaffolding",
    ]);
  });

  it("reports obvious narration during audits", () => {
    const findings = inspectCommentPolicySource(
      "// Parse and validate composite-key format\nconst value = parseKey();\n",
      "fixture.ts",
      { auditNarration: true },
    );

    expect(findings).toEqual([
      expect.objectContaining({
        rule: "obvious-narration",
        severity: "warning",
      }),
    ]);
  });

  it("promotes new narration to an error", () => {
    const changedLines = new Map([["fixture.ts", new Set([1])]]);
    const findings = inspectCommentPolicySource(
      "// Build the payload\nconst payload = buildPayload();\n",
      "fixture.ts",
      { changedLines },
    );

    expect(findings).toEqual([
      expect.objectContaining({
        rule: "obvious-narration",
        severity: "error",
      }),
    ]);
  });

  it("does not flag action-headed rationale", () => {
    const findings = inspectCommentPolicySource(
      "// Set env vars before lazy imports so module constants see them.\nconst value = true;\n",
      "fixture.ts",
      { auditNarration: true },
    );

    expect(findings).toEqual([]);
  });

  it("reports section banners only when narration auditing is active", () => {
    const source = "// ---------- Helpers ----------\nconst value = true;\n";

    expect(inspectCommentPolicySource(source)).toEqual([]);
    expect(
      inspectCommentPolicySource(source, "fixture.ts", {
        auditNarration: true,
      }).map((finding) => finding.rule),
    ).toEqual(["obvious-narration"]);
  });

  it("warns when a heading repeats the file path or adjacent property names", () => {
    const file = "src/locales/en-US/commands/moderation.ts";
    const source = [
      "// locales/en-US/commands/moderation.ts",
      "// Assembler: edit the individual command files.",
      "",
      "export default {",
      "  // Whitelist: Channels",
      '  whitelist_channels_count: "Channels",',
      '  "whitelist-channels-description": "Allowed channels",',
      "  // Member access",
      '  memberAccess: "Members",',
      "};",
    ].join("\n");

    expect(inspectCommentPolicySource(source, file)).toEqual([]);
    const changedLines = new Map([[file, new Set([5, 8])]]);
    expect(inspectCommentPolicySource(source, file, { auditNarration: true, changedLines })).toEqual(
      [1, 5, 8].map((line) => expect.objectContaining({ line, rule: "redundant-heading", severity: "warning" })),
    );
  });

  it("leaves rationale, unrelated labels, inline notes, and template contents alone", () => {
    const source = [
      "export default {",
      "  // Discord denies this route for members without Manage Server.",
      "  // Member access",
      '  memberAccess: "Members", // Whitelist: Channels',
      '  whitelist_channels_count: "Channels",',
      '  whitelist_channels_description: "Allowed channels",',
      "  // Voice options",
      '  voice_options_title: "Voice",',
      '  duration: "Duration",',
      "  help: `Example",
      "  // Voice options",
      '  voice_options_title: "Voice",',
      '  voice_options_description: "Available voices",',
      "  `,",
      "};",
    ].join("\n");

    expect(
      inspectCommentPolicySource(source, "src/locales/en-US/commands/moderation.ts", { auditNarration: true }),
    ).toEqual([]);
  });

  it("rejects JSDoc while allowing single-line public directives and license headers", () => {
    const source = [
      "/** Copyright example */",
      "/** @public dynamic timer */",
      "export const timer = 1;",
      "/** Description */",
      "export const value = 1;",
      "/** @public */",
      "export const invalid = 1;",
      "/**",
      " * @public dynamic timer",
      " */",
      "export const multiline = 1;",
    ].join("\n");
    expect(inspectCommentPolicySource(source).filter((finding) => finding.rule === "disallowed-jsdoc")).toHaveLength(3);
  });

  it("finds a continuation left without its opening comment", () => {
    const findings = inspectCommentPolicySource(
      "const value = true;\n//    because the deleted opener carried the subject.\n",
    );

    expect(findings).toEqual([
      expect.objectContaining({
        rule: "orphaned-comment",
        severity: "error",
      }),
    ]);
  });

  it("allows an indented continuation when its opening line remains", () => {
    const source = [
      "// Keep the first line because it supplies the subject,",
      "//    and indent the continuation to make wrapping visible.",
      "const value = true;",
      "",
    ].join("\n");

    expect(inspectCommentPolicySource(source)).toEqual([]);
  });

  it("finds empty boundary comments but allows paragraph separators", () => {
    const orphaned = inspectCommentPolicySource("const value = true;\n//\n// Rationale remains.\n");
    expect(orphaned.map((finding) => finding.rule)).toEqual(["orphaned-comment"]);

    const paragraphBreak = "// First rationale paragraph.\n//\n// Second rationale paragraph.\nconst value = true;\n";
    expect(inspectCommentPolicySource(paragraphBreak)).toEqual([]);
  });

  it("finds empty JSDoc left after partial cleanup", () => {
    const findings = inspectCommentPolicySource("/**\n *\n */\nexport function value(): void {}\n");

    expect(findings.map((finding) => finding.rule)).toEqual(["orphaned-comment", "disallowed-jsdoc"]);
  });
});

describe("new comments", () => {
  const changedAll = (source: string) =>
    new Map([["fixture.ts", new Set(source.split("\n").map((_, index) => index + 1))]]);
  const rulesFor = (source: string, changedLines = changedAll(source)) =>
    inspectCommentPolicySource(source, "fixture.ts", { changedLines }).map((finding) => [
      finding.rule,
      finding.severity,
    ]);

  const FOUR_LINE_BLOCK = [
    "// Discord groups consecutive webhook messages by username,",
    "// so a copied sprite keeps its label in the name. The context",
    "// rebuild recovers the label from that name, because a sprite",
    "// record would count as the source persona's own sprite.",
    "const value = true;",
    "",
  ].join("\n");

  it("limits new comments to two lines and one sentence without semicolon-joined clauses", () => {
    expect(
      rulesFor("// The cache stays warm because callers reuse it. Another sentence.\nconst value = true;\n"),
    ).toEqual([["new-multi-sentence", "error"]]);
    expect(
      rulesFor(
        "// The cache stays warm because callers reuse it; a cold miss reloads from disk.\nconst value = true;\n",
      ),
    ).toEqual([["new-multi-sentence", "error"]]);
    expect(
      rulesFor(
        "// Escapes &amp; and `echo a; echo b` because https://example.test/a;b=1 stays literal.\nconst value = true;\n",
      ),
    ).toEqual([]);
    expect(
      rulesFor(
        "// The cache stays warm because\n// callers reuse it across requests.\n// This continues the rationale.\nconst value = true;\n",
      ),
    ).toEqual([
      ["long-new-comment", "error"],
      ["new-multi-sentence", "error"],
    ]);
  });

  it("checks a two-line block when its second line is edited", () => {
    const twoLineEdited = [
      "// The prompt rule against repeats is advisory, so case differences still",
      "// count as the same subject; symbol-only labels stay distinct.",
      "const value = true;",
      "",
    ].join("\n");
    expect(rulesFor(twoLineEdited, new Map([["fixture.ts", new Set([2])]]))).toEqual([["new-multi-sentence", "error"]]);
  });

  it("leaves an older long block alone when only one of its lines changed without expanding", () => {
    expect(rulesFor(FOUR_LINE_BLOCK, new Map([["fixture.ts", new Set([2])]]))).toEqual([]);
  });

  it("warns when an edit expounds an existing comment instead of leaving, shrinking, or removing it", () => {
    const baseSource = [
      "// The prompt rule against repeats is advisory, so case differences still",
      "// count as the same subject.",
      "function topicKey(topic: string): string {",
      "  return topic.toLowerCase();",
      "}",
      "",
    ].join("\n");
    const expanded = [
      "// The prompt rule against repeats is advisory, so case differences still",
      "// count as the same subject, while symbol-only labels keep their symbols.",
      "function topicKey(topic: string): string {",
      "  return topic.toLowerCase();",
      "}",
      "",
    ].join("\n");
    const shortened = [
      "// Case differences count as the same subject because the prompt rule is advisory.",
      "function topicKey(topic: string): string {",
      "  return topic.toLowerCase();",
      "}",
      "",
    ].join("\n");
    const removed = ["function topicKey(topic: string): string {", "  return topic.toLowerCase();", "}", ""].join("\n");

    expect(
      inspectCommentPolicySource(expanded, "fixture.ts", {
        baseSource,
        changedLines: new Map([["fixture.ts", new Set([2])]]),
      }).map((finding) => [finding.rule, finding.severity]),
    ).toEqual([["expounded-comment", "warning"]]);
    expect(
      inspectCommentPolicySource(shortened, "fixture.ts", {
        baseSource,
        changedLines: new Map([["fixture.ts", new Set([1])]]),
      }),
    ).toEqual([]);
    expect(
      inspectCommentPolicySource(removed, "fixture.ts", {
        baseSource,
        changedLines: new Map([["fixture.ts", new Set([1])]]),
      }),
    ).toEqual([]);
  });

  it("warns when a comment above the same statement is rewritten into a much longer explanation", () => {
    const baseSource = [
      "// Return immediately on a pending stop because no fallback runs.",
      "if (hasStopRequest(channelId)) {",
      "  return stopResult;",
      "}",
      "",
    ].join("\n");
    const rewrittenLonger = [
      "// A pending stop runs no fallback, while the bounded settle still lets",
      "// already-posted text reach short-term memory when review mode is off.",
      "if (hasStopRequest(channelId)) {",
      "  return stopResult;",
      "}",
      "",
    ].join("\n");

    expect(
      inspectCommentPolicySource(rewrittenLonger, "fixture.ts", {
        baseSource,
        changedLines: new Map([["fixture.ts", new Set([1, 2])]]),
      }).map((finding) => [finding.rule, finding.severity]),
    ).toEqual([["expounded-comment", "warning"]]);
  });

  it("catches expanded narration verbs such as Emit, Hold, Skip, and Abort on changed lines", () => {
    expect(rulesFor("// Emit the buffered chunk\nreturn chunk;\n")).toEqual([["obvious-narration", "error"]]);
    expect(rulesFor("// Hold the pending token\nreturn null;\n")).toEqual([["obvious-narration", "error"]]);
    expect(rulesFor("// Abort the active request\nabortController.abort();\n")).toEqual([
      ["obvious-narration", "error"],
    ]);
  });

  it("warns when a new comment states no reason, without repeating a narration error", () => {
    expect(rulesFor("// The resolver reads the clean nickname\nconst value = true;\n")).toEqual([
      ["unexplained-comment", "warning"],
    ]);
    expect(rulesFor("// Discord drops blank names, so the fallback is a letter\nconst value = true;\n")).toEqual([]);
    expect(rulesFor("// Build the payload\nconst payload = buildPayload();\n")).toEqual([
      ["obvious-narration", "error"],
    ]);
  });

  it("does not judge comments outside the change", () => {
    expect(inspectCommentPolicySource(FOUR_LINE_BLOCK, "fixture.ts", { auditNarration: true })).toEqual([]);
  });
});

describe("audit block signals", () => {
  // Long enough to clear the duplicate word and character floors, and distinct enough that a
  // copy is unmistakable.
  const SUBSTANTIVE = [
    "The provider returns a partial payload when the stream closes early, so the",
    "recovered keys stay merged into the accumulator instead of replacing it.",
  ].join("\n");

  const source = (comment: string): string =>
    [...comment.split("\n").map((line) => (line ? `// ${line}` : "//")), "const value = true;", ""].join("\n");

  it("reports one finding per duplicate across two files", () => {
    const shared = "First line of the shared note.\nSecond line of the shared note.";
    const findings = inspectAuditCorpusSources(
      new Map([
        ["src/alpha.ts", source(shared)],
        ["src/beta.ts", source(shared)],
      ]),
    ).filter((finding) => finding.rule === "duplicate-comment");

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      file: "src/beta.ts",
      severity: "warning",
    });
    expect(findings[0]?.text).toContain("at src/alpha.ts:1");
    expect(findings[0]?.text).toContain("at src/beta.ts:1");
  });

  it("matches duplicates after normalizing comment markers, wrapping, and indentation", () => {
    const findings = inspectAuditCorpusSources(
      new Map([
        [
          "src/alpha.ts",
          [
            "// Discord rejects a second acknowledgement, so modal branches return",
            "// before deferral and the interaction stays unanswered.",
            "const value = true;",
            "",
          ].join("\n"),
        ],
        [
          "src/beta.ts",
          [
            "    //   discord rejects a second acknowledgement, so modal branches return",
            "    //     before deferral and the interaction stays unanswered.",
            "    const other = false;",
            "",
          ].join("\n"),
        ],
      ]),
    ).filter((finding) => finding.rule === "duplicate-comment");

    expect(findings).toHaveLength(1);
    expect(findings[0]?.text).toContain("at src/alpha.ts:1");
  });

  it("matches the same sentence reflowed onto different line breaks", () => {
    // Wrap the same sentence at different columns because line breaks depend on indent and must normalize away.
    const findings = inspectAuditCorpusSources(
      new Map([
        [
          "src/alpha.ts",
          [
            "// Discord rejects a second acknowledgement",
            "// for the same interaction, so modal branches",
            "// return before deferral and the interaction",
            "// stays unanswered.",
            "const value = true;",
            "",
          ].join("\n"),
        ],
        [
          "src/beta.ts",
          [
            "// Discord rejects a second acknowledgement for the same",
            "// interaction, so modal branches return before deferral",
            "// and the interaction stays unanswered.",
            "const other = false;",
            "",
          ].join("\n"),
        ],
      ]),
    ).filter((finding) => finding.rule === "duplicate-comment");

    expect(findings).toHaveLength(1);
  });

  it("leaves a repeated one-liner alone", () => {
    const short = "Fallback: keep the last good value.";
    const findings = inspectAuditCorpusSources(
      new Map([
        ["src/alpha.ts", source(short)],
        ["src/beta.ts", source(short)],
        ["src/gamma.ts", source(short)],
      ]),
    ).filter((finding) => finding.rule.startsWith("duplicate"));

    expect(findings).toEqual([]);
  });

  it("leaves one long unique rationale block alone", () => {
    const findings = inspectAuditCorpusSources(
      new Map([
        [
          "src/alpha.ts",
          source(
            [
              "The provider returns a partial payload when the stream closes early, so the",
              "recovered keys stay merged into the accumulator instead of replacing it.",
              "Dropping the merge would lose every argument the model already emitted.",
            ].join("\n"),
          ),
        ],
      ]),
    ).filter((finding) => finding.rule === "duplicate-comment");

    expect(findings).toEqual([]);
  });

  it("reports one warning listing every locale that copies the same rationale", () => {
    const shared =
      "The two policy leaves register only on the hosted instance, so a self-hosted bot advertises the license alone.";
    const files = ["en-US", "ja", "pt-BR"].map((locale) => `src/locales/${locale}/commands/legal.ts`);
    const findings = inspectAuditCorpusSources(new Map(files.map((file) => [file, source(shared)]))).filter(
      (finding) => finding.rule === "duplicate-comment",
    );

    expect(findings).toEqual([expect.objectContaining({ severity: "warning" })]);
    for (const file of files) expect(findings[0]?.text).toContain(`at ${file}:1`);
  });

  it("reports a duplicate inside one locale tree against the source tree", () => {
    const findings = inspectAuditCorpusSources(
      new Map([
        ["src/locales/en-US/commands/legal.ts", source(SUBSTANTIVE)],
        ["src/locales/ja/commands/legal.ts", source(SUBSTANTIVE)],
        ["src/utils/legal.ts", source(SUBSTANTIVE)],
      ]),
    ).filter((finding) => finding.rule === "duplicate-comment");

    expect(findings).toHaveLength(1);
  });

  it("reports repetition inside a single file", () => {
    const source = [
      "// The write path has to record the cause here, because the route only reports that the",
      "// write failed and the failure reason is dropped before it reaches the caller.",
      "const first = true;",
      "// The write path has to record the cause here, because the route only reports that the",
      "// write failed and the failure reason is dropped before it reaches the caller.",
      "const second = true;",
      "",
    ].join("\n");

    const findings = inspectAuditCorpusSources(new Map([["src/alpha.ts", source]])).filter(
      (finding) => finding.rule === "duplicate-comment",
    );

    expect(findings).toHaveLength(1);
    expect(findings[0]?.text).toContain("at src/alpha.ts:4");
  });

  it("ignores suppression comments, which repeat once per suppressed site", () => {
    const suppression = [
      "// biome-ignore lint/style/noNonNullAssertion: the lookup above guarantees the row exists",
      "const value = record!;",
    ].join("\n");
    const findings = inspectAuditCorpusSources(
      new Map([
        ["src/alpha.ts", `${suppression}\n`],
        ["src/beta.ts", `${suppression}\n`],
      ]),
    ).filter((finding) => finding.rule === "duplicate-comment");

    expect(findings).toEqual([]);
  });

  it("reports a long consecutive line-comment block only during audits", () => {
    const source = [
      "// Paragraph one records how the incident was found and what it cost.",
      "//",
      "// Paragraph two records the measurement that led to the current guard.",
      "// Paragraph three records the fallback the first fix left behind.",
      "// Paragraph four records the operator response the guard expects now.",
      "// Paragraph five records the ordering the retry path must preserve.",
      "// Paragraph six records the cancellation behavior callers depend on.",
      "// Paragraph seven records the compatibility window still supported.",
      "// Paragraph eight records the security boundary the guard enforces.",
      "// Paragraph nine records the units the threshold is expressed in.",
      "// Paragraph ten records the configuration knob that widens it.",
      "// Paragraph eleven records the metric that reports a trip.",
      "const value = true;",
      "",
    ].join("\n");

    expect(inspectCommentPolicySource(source)).toEqual([]);
    expect(
      inspectCommentPolicySource(source, "fixture.ts", {
        auditLimits: DEFAULT_AUDIT_LIMITS,
        auditNarration: true,
      }).map((finding) => finding.rule),
    ).toEqual(["long-comment-block"]);
  });

  it("keeps a long JSDoc block out of the length rule", () => {
    const source = [
      "/**",
      " * Resolution order is part of the exported contract, so the list stays ordered:",
      " * first the in-process cache, then the shared cache, then the database,",
      " * then a network refresh, then the compiled defaults, then the caller value.",
      " * Each step is documented because plugins override the chain by name.",
      " * A plugin that returns early skips every later step in this list.",
      " * The order is asserted by the resolution order contract test.",
      " * That test is the reason the order cannot be simplified.",
      " * It runs on every provider registration in the suite.",
      " * The list is long on purpose and the policy keeps it.",
      " */",
      "export function resolveValue(): string {",
      '  return "ok";',
      "}",
      "",
    ].join("\n");

    expect(
      inspectCommentPolicySource(source, "fixture.ts", {
        auditLimits: DEFAULT_AUDIT_LIMITS,
        auditNarration: true,
      }),
    ).toEqual([expect.objectContaining({ rule: "disallowed-jsdoc" })]);
  });

  it("reports the length rule as a warning that never fails the command", () => {
    const source = [
      "// Paragraph one records how the incident was found and what it cost.",
      "//",
      "// Paragraph two records the measurement that led to the current guard.",
      "// Paragraph three records the fallback the first fix left behind.",
      "// Paragraph four records the operator response the guard expects now.",
      "// Paragraph five records the ordering the retry path must preserve.",
      "// Paragraph six records the cancellation behavior callers depend on.",
      "// Paragraph seven records the compatibility window still supported.",
      "// Paragraph eight records the security boundary the guard enforces.",
      "// Paragraph nine records the units the threshold is expressed in.",
      "// Paragraph ten records the configuration knob that widens it.",
      "// Paragraph eleven records the metric that reports a trip.",
      "const value = true;",
      "",
    ].join("\n");

    const findings = inspectCommentPolicySource(source, "fixture.ts", {
      auditLimits: DEFAULT_AUDIT_LIMITS,
      auditNarration: true,
    });

    expect(findings).toEqual([
      expect.objectContaining({
        line: 1,
        rule: "long-comment-block",
        severity: "warning",
      }),
    ]);
  });
});

describe("markdown prose dashes", () => {
  const linesFlagged = (...lines: string[]): number[] =>
    collectMarkdownDashFindings(lines.join("\n"), "docs/en/example.md").map((finding) => finding.line);

  it("flags authored prose", () => {
    expect(linesFlagged("The cache is lazy — nothing sweeps it.")).toEqual([1]);
  });

  it("skips fenced blocks, which hold output copied from another system", () => {
    expect(linesFlagged("```bash", "tomori — help", "```", "Prose — here")).toEqual([4]);
  });

  it("skips inline code, links, and CLI flags, where a dash is part of the value", () => {
    expect(
      linesFlagged(
        "Pass `--flag — value` verbatim.",
        "Run pip install --no-build-isolation now.",
        "See [the guide](https://example.com/a — b) first.",
        "Read https://example.com/a—b for context.",
      ),
    ).toEqual([]);
  });

  it("skips Discord's subtext marker but not prose on the same line", () => {
    expect(linesFlagged("-# Subtext only")).toEqual([]);
    expect(linesFlagged("-# Subtext — with prose")).toEqual([1]);
  });

  it("skips a lone dash marking an empty table cell but not prose beside it", () => {
    expect(linesFlagged("| Env var | `RUN_ENV` | — | production only |")).toEqual([]);
    expect(linesFlagged("| Relay | Bidirectional — images and files |")).toEqual([1]);
  });
});

describe("audit limit overrides", () => {
  const withOverrides = <T>(overrides: Record<string, string>, body: () => T): T => {
    const saved = new Map<string, string | undefined>();
    for (const [key, value] of Object.entries(overrides)) {
      saved.set(key, Bun.env[key]);
      Bun.env[key] = value;
    }
    try {
      return body();
    } finally {
      for (const [key, value] of saved) {
        if (value === undefined) {
          delete Bun.env[key];
        } else {
          Bun.env[key] = value;
        }
      }
    }
  };

  it("defaults to the calibrated limits", () => {
    expect(resolveAuditLimits()).toEqual(DEFAULT_AUDIT_LIMITS);
  });

  it("reads a whole positive integer override", () => {
    const limits = withOverrides(
      {
        COMMENT_AUDIT_DUPLICATE_MIN_CHARS: "30",
        COMMENT_AUDIT_DUPLICATE_MIN_WORDS: "4",
        COMMENT_AUDIT_LONG_BLOCK_LINES: "5",
      },
      resolveAuditLimits,
    );

    expect(limits).toEqual({
      duplicateMinChars: 30,
      duplicateMinWords: 4,
      longBlockMinLines: 5,
    });
  });

  it("falls back per variable when a value is only partly numeric", () => {
    const limits = withOverrides(
      {
        COMMENT_AUDIT_DUPLICATE_MIN_CHARS: "60.5",
        COMMENT_AUDIT_DUPLICATE_MIN_WORDS: "12words",
        COMMENT_AUDIT_LONG_BLOCK_LINES: "0",
      },
      resolveAuditLimits,
    );

    expect(limits).toEqual(DEFAULT_AUDIT_LIMITS);
  });
});

describe("audit command line", () => {
  // The fixture lives outside the repository so `git check-ignore` filtering in file discovery
  // cannot swallow it, and so a failing run cannot leave scratch files in the working tree.
  const LONG_BLOCK = [
    "// Detect speaker transitions: the model is generating another character's turn.",
    "// Both Kayra and GLM need this: Kayra has no API stop sequences, and GLM",
    "// does not emit user tokens in completions mode, so it just starts",
    "// writing a name and a colon instead of a control token.",
    "//",
    "// Kayra treats a dinkus as a scene break, so the model considers its turn",
    "// complete once it emits one and the adapter stops there instead of letting",
    "// the next narrative zone bleed into the same response.",
    "//",
    "// The known-name form only fires for speakers the adapter collected from",
    "// dialogue history, which keeps mid-sentence proper nouns from tripping it.",
    "//",
    "// The colon form accepts any label, because an unknown speaker label still",
    "// means the model left its own turn behind.",
    "const value = true;",
    "",
  ].join("\n");

  const withoutAuditOverrides = (extra: Record<string, string> = {}): Record<string, string> => {
    const env = Object.fromEntries(
      Object.entries(Bun.env).filter(([key, value]) => !key.startsWith("COMMENT_AUDIT_") && value !== undefined),
    ) as Record<string, string>;
    return { ...env, ...extra };
  };

  const runChecker = async (
    args: string[],
    env: Record<string, string> = {},
  ): Promise<{ stderr: string; stdout: string; code: number }> => {
    const directory = await mkdtemp(join(tmpdir(), "comment-policy-"));
    try {
      const fixture = join(directory, "longBlock.ts");
      await writeFile(fixture, LONG_BLOCK, "utf8");
      const process = Bun.spawn({
        cmd: ["bun", "run", "scripts/checks/checkCommentPolicy.ts", ...args, fixture],
        cwd: join(import.meta.dir, "..", ".."),
        env: withoutAuditOverrides(env),
        stderr: "pipe",
        stdout: "pipe",
      });
      const [code, stdout, stderr] = await Promise.all([
        process.exited,
        new Response(process.stdout).text(),
        new Response(process.stderr).text(),
      ]);
      return { code, stderr, stdout };
    } finally {
      await rm(directory, { force: true, recursive: true });
    }
  };

  it("reports block signals as warnings only under --audit", async () => {
    const audited = await runChecker(["--audit", "--verbose"]);
    expect(audited.stdout).toContain("[long-comment-block]");
    expect(audited.code).toBe(0);

    const plain = await runChecker([]);
    expect(plain.stdout).not.toContain("[long-comment-block]");
    expect(plain.code).toBe(0);
  });

  it("prints only the count without --verbose", async () => {
    const quiet = await runChecker(["--audit"]);

    expect(quiet.stdout).not.toContain("[long-comment-block]");
    expect(quiet.stdout).toContain("1 warning(s)");
    expect(quiet.code).toBe(0);
  });

  it("falls back to the calibrated limits when an override is malformed", async () => {
    // Fixture is 11 lines so a bare `parseInt("5.5") === 5` bug would hide the warning.
    const malformed = await runChecker(["--audit", "--verbose"], {
      COMMENT_AUDIT_DUPLICATE_MIN_WORDS: "12words",
      COMMENT_AUDIT_LONG_BLOCK_LINES: "5.5",
    });

    expect(malformed.stdout).toContain("This comment runs 11 lines");
    expect(malformed.code).toBe(0);
  });

  it("keeps the documented audit command reviewable and scoped to the working change", async () => {
    const packageJson = (await Bun.file(join(import.meta.dir, "..", "..", "package.json")).json()) as {
      scripts?: Record<string, string>;
    };
    const script = packageJson.scripts?.["audit-comments"] ?? "";
    expect(script).toContain("--verbose");
    expect(script).toContain("--base HEAD");
  });

  it("judges uncommitted and untracked comments under --base", async () => {
    const directory = await mkdtemp(join(tmpdir(), "comment-policy-git-"));
    const git = async (...args: string[]) => {
      const process = Bun.spawn({ cmd: ["git", ...args], cwd: directory, stderr: "pipe", stdout: "pipe" });
      expect(await process.exited).toBe(0);
    };
    const longBlock = ["// one", "// two", "// three", "// four", "const value = true;", ""].join("\n");
    try {
      await mkdir(join(directory, "scripts", "checks"), { recursive: true });
      await mkdir(join(directory, "src"));
      await writeFile(join(directory, "scripts", "checks", "comment-policy-exceptions.json"), '{"exceptions":[]}');
      await writeFile(join(directory, "src", "committed.ts"), "const value = true;\n");
      await writeFile(
        join(directory, "src", "expounded.ts"),
        "// Return early because the channel is already locked.\nif (isChannelLocked(id)) return;\n",
      );
      await git("init", "--quiet");
      await git(
        "-c",
        "user.name=Mirri",
        "-c",
        "user.email=mirri@example.test",
        "commit",
        "--quiet",
        "--allow-empty",
        "-m",
        "base",
      );
      await git("add", "src/committed.ts", "src/expounded.ts");
      await git("-c", "user.name=Mirri", "-c", "user.email=mirri@example.test", "commit", "--quiet", "-m", "file");
      await writeFile(join(directory, "src", "committed.ts"), longBlock);
      await writeFile(
        join(directory, "src", "expounded.ts"),
        "// Return early because the channel is already locked, while queued callers wait for the next drain.\nif (isChannelLocked(id)) return;\n",
      );
      await writeFile(join(directory, "src", "untracked.ts"), longBlock);

      const process = Bun.spawn({
        cmd: ["bun", "run", join(import.meta.dir, "checkCommentPolicy.ts"), "--base", "HEAD", "--verbose", "src"],
        cwd: directory,
        env: withoutAuditOverrides(),
        stderr: "pipe",
        stdout: "pipe",
      });
      const [code, stdout] = await Promise.all([process.exited, new Response(process.stdout).text()]);

      expect(stdout).toContain("ERROR src/committed.ts:1 [long-new-comment]");
      expect(stdout).toContain("WARN src/expounded.ts:1 [expounded-comment]");
      expect(stdout).toContain("ERROR src/untracked.ts:1 [long-new-comment]");
      expect(code).toBe(1);
    } finally {
      await rm(directory, { force: true, recursive: true });
    }
  }, 60_000);
});

describe("doc prose repository patterns", () => {
  it("reports filler on its own line and ignores code", () => {
    const source = [
      "Run `in order to` literally.",
      "```ts",
      "// utilize the cache",
      "```",
      "Call it in order to warm the cache.",
    ].join("\n");

    const findings = collectRepoPatternFindings("doc.md", source);

    expect(findings.map(({ line, match, ruleId }) => ({ line, match, ruleId }))).toEqual([
      { line: 5, match: "in order to", ruleId: 20 },
    ]);
  });

  it("reports title-case headings but not sentence case or a lone proper noun", () => {
    const source = ["## Export Your Data", "## Export your data", "## Google Gemini", "### How to Trigger Her"].join(
      "\n",
    );

    const findings = collectRepoPatternFindings("doc.md", source);

    expect(findings.map(({ line, ruleId }) => ({ line, ruleId }))).toEqual([
      { line: 1, ruleId: 17 },
      { line: 4, ruleId: 17 },
    ]);
  });

  it("reports chatbot leftovers and AI verb forms without flagging literal terms", () => {
    const source = [
      "Built by leveraging [the guide](https://example.dev/a?utm_source=chatgpt.com).",
      "An enhanced context restart keeps names with underscores.",
      "Quote “this” here.",
    ].join("\n");

    const english = collectRepoPatternFindings("docs/en/doc.md", source);
    const translated = collectRepoPatternFindings("docs/zh-TW/doc.md", source);

    expect(english.map(({ line, ruleId }) => ({ line, ruleId }))).toEqual([
      { line: 1, ruleId: 5 },
      { line: 3, ruleId: 19 },
      { line: 3, ruleId: 19 },
      { line: 1, ruleId: 35 },
    ]);
    expect(translated.map(({ ruleId }) => ruleId)).toEqual([5, 35]);
  });

  it("keeps offsets stable while masking", () => {
    const source = "a `code` b\n```\nx\n```\nc";
    expect(maskMarkdownCode(source).length).toBe(source.length);
    expect(maskMarkdownCode(source).split("\n")).toHaveLength(source.split("\n").length);
  });
});

describe("hash-comment files", () => {
  it("enforces policy rules on Dockerfiles while skipping parser directives", () => {
    const source = [
      "# syntax=docker/dockerfile:1",
      "# --- SECURITY FIX ---",
      "# Copy package files",
      "# Alpine ships none — bundle fonts here",
      "# 1. Build the image",
      "FROM oven/bun:1.4.0-alpine",
      "",
    ].join("\n");

    const findings = inspectCommentPolicySource(source, "Dockerfile", { auditNarration: true });

    expect(findings.map(({ line, rule, severity }) => ({ line, rule, severity }))).toEqual([
      { line: 2, rule: "obvious-narration", severity: "warning" },
      { line: 3, rule: "obvious-narration", severity: "warning" },
      { line: 4, rule: "prose-dash", severity: "error" },
      { line: 5, rule: "numbered-narration", severity: "error" },
    ]);
  });

  it("scans YAML comments and run scripts without mistaking prompt block scalars for comments", () => {
    const source = [
      "# yaml-language-server: $schema=https://example.test/schema.json",
      "jobs:",
      "  review:",
      "    steps:",
      "      - name: Prompt",
      "        with:",
      "          prompt: |-",
      "            ## Heading — inside prompt data",
      "            # 1. Not a comment",
      "      - name: Script",
      "        run: |",
      "          # shellcheck disable=SC2016",
      "          # 1. Numbered step inside run block",
      "          cat <<'EOF'",
      "          # 2. Not a comment inside heredoc",
      "          EOF",
      "",
    ].join("\n");

    const findings = inspectCommentPolicySource(source, ".github/workflows/ci.yml", { auditNarration: true });

    expect(findings.map(({ line, rule }) => ({ line, rule }))).toEqual([{ line: 13, rule: "numbered-narration" }]);
  });

  it("skips shebangs, Python triple-quoted strings, and PowerShell here-strings", () => {
    const pySource = [
      "#!/usr/bin/env python3",
      '"""',
      "# 1. Docstring line — not a comment",
      '"""',
      "# 2. Real numbered comment",
      "x = 1",
      "",
    ].join("\n");
    const psSource = [
      "$doc = @'",
      "# 1. Here-string line — not a comment",
      "'@",
      "# 2. Real PowerShell comment",
      "",
    ].join("\n");

    expect(inspectCommentPolicySource(pySource, "servers/tool.py").map(({ line, rule }) => ({ line, rule }))).toEqual([
      { line: 5, rule: "numbered-narration" },
    ]);
    expect(
      inspectCommentPolicySource(psSource, "servers/install.ps1").map(({ line, rule }) => ({ line, rule })),
    ).toEqual([{ line: 4, rule: "numbered-narration" }]);
  });

  it("enforces new-comment limits and orphaned-comment rules on hash comments", () => {
    const source = [
      "#    orphaned continuation",
      "FROM alpine",
      "# First sentence. Second sentence.",
      "# Line two",
      "# Line three",
      "RUN true",
      "",
    ].join("\n");
    const changedLines = new Map([["Dockerfile", new Set([3, 4, 5])]]);

    const findings = inspectCommentPolicySource(source, "Dockerfile", { changedLines });

    expect(findings.map(({ line, rule, severity }) => ({ line, rule, severity }))).toEqual([
      { line: 1, rule: "orphaned-comment", severity: "error" },
      { line: 3, rule: "long-new-comment", severity: "error" },
      { line: 3, rule: "new-multi-sentence", severity: "error" },
      { line: 3, rule: "unexplained-comment", severity: "warning" },
    ]);
  });

  it("closes YAML sequence-item block scalars at the key column rather than the dash column", () => {
    const source = [
      "steps:",
      "  - prompt: |-",
      "      ## Heading — inside prompt",
      "    run: |",
      "      # 1. Sibling run violation",
      "  - run: |",
      "      echo ok",
      "    with:",
      "      prompt: |-",
      "        ## Heading — inside sibling prompt",
      "",
    ].join("\n");

    expect(
      inspectCommentPolicySource(source, ".github/workflows/test.yml").map(({ line, rule }) => ({ line, rule })),
    ).toEqual([{ line: 5, rule: "numbered-narration" }]);
  });

  it("tracks single-line Python quotes before treating triple quotes or hashes as delimiters", () => {
    const source = [
      'cleaned = text.replace(\'"""\', "")',
      "# 1. Comment after single-quoted triple quotes",
      'prefix = "#"; note = """',
      "# 2. Inside multiline string — not a comment",
      '"""',
      "# Broken — dash after closing triple quotes",
      "",
    ].join("\n");

    expect(inspectCommentPolicySource(source, "servers/test.py").map(({ line, rule }) => ({ line, rule }))).toEqual([
      { line: 2, rule: "numbered-narration" },
      { line: 6, rule: "prose-dash" },
    ]);
  });

  it("handles shell bitshifts and hyphenated heredoc delimiters without swallowing later comments", () => {
    const source = [
      "#!/usr/bin/env bash",
      "mask=$((1 << SHIFT))",
      "# 1. Comment after arithmetic bitshift",
      "cat <<'END-MARKER'",
      "# 2. Inside hyphenated heredoc — not a comment",
      "END-MARKER",
      "# Broken — dash after hyphenated heredoc",
      "",
    ].join("\n");

    expect(inspectCommentPolicySource(source, "scripts/test.sh").map(({ line, rule }) => ({ line, rule }))).toEqual([
      { line: 3, rule: "numbered-narration" },
      { line: 7, rule: "prose-dash" },
    ]);
  });
});

describe("sql-comment files", () => {
  const lineRules = (findings: CommentPolicyFinding[]) =>
    findings
      .map(({ line, rule }) => ({ line, rule }))
      .sort((left, right) => left.line - right.line || left.rule.localeCompare(right.rule));

  it("scans line and plpgsql comments while skipping string literals", () => {
    const source = [
      "-- Migration 042: Example title",
      "INSERT INTO t (a) VALUES ('-- 1. Not a comment'), (E'it\\'s -- still data');",
      "-- 2. updated_at trigger for t",
      "-- Step 1: Add the column",
      "-- Backfill rows from the old table",
      "-- legacy_col was dropped by migration 011",
      "-- Add RP channel IDs (February 2026)",
      "DO $$",
      "BEGIN",
      "  -- 2.5 seconds covers the measured lock window — so wait",
      "END $$;",
      "SELECT 1; -- trailing note — with dash",
      "",
    ].join("\n");

    expect(
      lineRules(inspectCommentPolicySource(source, "src/db/migrations/042_example.sql", { auditNarration: true })),
    ).toEqual([
      { line: 1, rule: "redundant-heading" },
      { line: 3, rule: "numbered-narration" },
      { line: 4, rule: "numbered-narration" },
      { line: 5, rule: "obvious-narration" },
      { line: 6, rule: "tombstone-comment" },
      { line: 7, rule: "meta-date" },
      { line: 10, rule: "prose-dash" },
      { line: 12, rule: "prose-dash" },
    ]);
  });

  it("separates retired-code markers and measurements from live descriptions", () => {
    const source = [
      "// DEPRECATED: kept for rows written by the old panel.",
      "// Deprecated models stay hidden unless the scope opts in.",
      "// 2. call the hook",
      "// 2.5 seconds covers the measured reconnect window.",
      "export const value = 1;",
      "",
    ].join("\n");

    expect(lineRules(inspectCommentPolicySource(source, "src/example.ts", { auditNarration: true }))).toEqual([
      { line: 1, rule: "tombstone-comment" },
      { line: 3, rule: "numbered-narration" },
    ]);
  });
});
