import { readFile, stat } from "node:fs/promises";
import { relative, resolve } from "node:path";

export const DOC_PROSE_DEFAULT_PATHS = ["docs/en/contributing"];
export const DOC_PROSE_RULES_PATH = ".agents/skills/lint-prose/SKILL.md";
const SLOP_GUARD_CONFIG_PATH = ".agents/skills/lint-prose/slop-guard.jsonl";
// Pinned because the engine's word and phrase lists are code, not config: an upgrade can change
// what the calibrated rule set reports without any file in this repository changing.
const SLOP_GUARD_PACKAGE = "slop-guard==0.5.0";

// Only calibrated lint-prose rules are kept here because structural and density rules penalize the checklists and
// tables contributor guides use.
const ENGINE_RULE_IDS: Record<string, number | undefined> = {
  slop_word: 5,
  slop_phrase: 20,
  tone: 29,
  weasel: 2,
  ai_disclosure: undefined,
  placeholder: undefined,
  setup_resolution: 29,
  closing_aphorism: 4,
  copula_chain: 6,
  contrast_pair: 7,
};

// Allow literal uses like "the DB test harness" here because slop-guard's built-in word list cannot be configured.
const ALLOWED_ENGINE_WORDS = new Set(["harness"]);

interface RepoPattern {
  rule: string;
  ruleId: number;
  pattern: RegExp;
  advice: string;
  accept?: (match: string, file: string) => boolean;
}

const HEADING_MINOR_WORDS = new Set([
  "a",
  "an",
  "and",
  "as",
  "at",
  "but",
  "by",
  "for",
  "from",
  "in",
  "into",
  "nor",
  "of",
  "on",
  "or",
  "per",
  "the",
  "to",
  "via",
  "vs",
  "with",
]);

// Local patterns cover lint-prose rules the external engine omits or matches only as exact words.
const REPO_PATTERNS: RepoPattern[] = [
  { rule: "plain_words", ruleId: 20, pattern: /\bin order to\b/gi, advice: 'Write "to".' },
  { rule: "plain_words", ruleId: 20, pattern: /\bdue to the fact that\b/gi, advice: 'Write "because".' },
  {
    rule: "plain_words",
    ruleId: 20,
    pattern: /\bit is (?:worth|important to) not(?:e|ing)\b/gi,
    advice: "Delete the preamble.",
  },
  { rule: "plain_words", ruleId: 11, pattern: /\butiliz(?:e|es|ed|ing|ation)\b/gi, advice: 'Write "use".' },
  {
    rule: "plain_words",
    ruleId: 11,
    pattern: /\bfacilitat(?:e|es|ed|ing)\b/gi,
    advice: 'Write "help" or name the action.',
  },
  { rule: "plain_words", ruleId: 11, pattern: /\bin the event that\b/gi, advice: 'Write "if".' },
  { rule: "plain_words", ruleId: 6, pattern: /\b(?:serves|stands) as\b/gi, advice: 'Write "is".' },
  {
    rule: "ai_vocabulary",
    ruleId: 5,
    // `enhanced` is excluded before "context" because Enhanced Context Restart is a feature name.
    pattern:
      /\b(?:showcas(?:es|ed|ing)|underscoring|foster(?:s|ed|ing)|leverag(?:es|ed|ing)|bolster(?:s|ed|ing)?|garner(?:s|ed|ing)?|enhanc(?:e|es|ing|ements?)|enhanced(?![- ]context))\b/gi,
    advice: "Name the concrete effect.",
  },
  {
    rule: "hedging",
    ruleId: 21,
    pattern: /\b(?:can|could|may|might) (?:potentially|possibly)\b/gi,
    advice: 'Keep one hedge, such as "may".',
  },
  {
    rule: "setup_sentence",
    ruleId: 29,
    pattern:
      /(?:^|(?<=[.!?]\s))This (?:page|guide|section|document) (?:explains|describes|covers|outlines|walks through|details|shows)\b/gm,
    advice: "State the content directly; keep the sentence only if it routes readers elsewhere.",
  },
  {
    rule: "heading_case",
    ruleId: 17,
    pattern: /^#{1,6} .+$/gm,
    accept: isTitleCaseHeading,
    advice: "Use sentence case.",
  },
  {
    rule: "curly_quote",
    ruleId: 19,
    pattern: /[“”‘’]/g,
    // Translated pages keep curly quotes because zh and pt-BR typography uses them.
    accept: (_match, file) => !/^docs\/(?!en\/)[^/]+\//.test(file),
    advice: "Use straight quotes.",
  },
  {
    rule: "chatbot_artifact",
    ruleId: 35,
    pattern:
      /utm_source=(?:chatgpt|openai|copilot)|referrer=grok\.com|contentReference\[oaicite|oai_citation|\bturn\d+(?:search|view|news|file)\d+\b|【\d+(?::\d+)?†|\b20\d\d-(?:XX|xx)-(?:XX|xx)\b|\bINSERT_[A-Z_]+\b/g,
    advice: "Remove the chat interface leftover.",
  },
];

export interface DocProseFinding {
  file: string;
  // Optional because whole-page findings such as copula chains have no single line number.
  line?: number;
  rule: string;
  ruleId?: number;
  match: string;
  advice?: string;
}

export interface DocProseResult {
  filesChecked: number;
  findings: DocProseFinding[];
  // False when uvx is missing, so callers know only repository patterns ran.
  engineRan: boolean;
}

interface EngineViolation {
  rule: string;
  match: string;
  context: string;
  start: number;
  end: number;
}

interface EngineResult {
  source: string;
  violations: EngineViolation[];
  advice: string[];
}

export async function auditDocProse(repoRoot: string, paths: string[]): Promise<DocProseResult> {
  const files = await collectMarkdownFiles(repoRoot, paths);
  const sources = new Map<string, string>();
  for (const file of files) {
    sources.set(file, await readFile(resolve(repoRoot, file), "utf8"));
  }

  const findings: DocProseFinding[] = [];
  for (const [file, source] of sources) {
    findings.push(...collectRepoPatternFindings(file, source));
  }

  const uvx = Bun.which("uvx");
  if (uvx && files.length > 0) {
    findings.push(...(await runEngine(uvx, repoRoot, files, sources)));
  }

  findings.sort((left, right) => left.file.localeCompare(right.file) || (left.line ?? 0) - (right.line ?? 0));
  return { filesChecked: files.length, findings, engineRan: Boolean(uvx) };
}

export function collectRepoPatternFindings(file: string, source: string): DocProseFinding[] {
  const prose = maskMarkdownCode(source);
  const findings: DocProseFinding[] = [];
  for (const { rule, ruleId, pattern, advice, accept } of REPO_PATTERNS) {
    for (const match of prose.matchAll(pattern)) {
      if (accept && !accept(match[0], file)) continue;
      findings.push({
        file,
        line: lineAt(prose, match.index ?? 0),
        rule,
        ruleId,
        match: match[0],
        advice,
      });
    }
  }
  return findings;
}

// Two capitalized words after the first are required so a heading that is one proper noun, such as
// "Google Gemini", passes.
function isTitleCaseHeading(heading: string): boolean {
  const words = heading.replace(/^#+\s+/, "").match(/\p{L}[\p{L}'-]*/gu) ?? [];
  const laterWords = words.slice(1).filter((word) => !HEADING_MINOR_WORDS.has(word.toLowerCase()));
  return laterWords.length >= 2 && laterWords.every((word) => /^\p{Lu}/u.test(word));
}

// Code spans are replaced with spaces instead of deleted so match offsets keep exact line numbers.
export function maskMarkdownCode(source: string): string {
  const blank = (text: string) => text.replace(/[^\n]/g, " ");
  return source.replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[^\n]*$/gm, blank).replace(/`[^`\n]+`/g, blank);
}

async function runEngine(
  uvx: string,
  repoRoot: string,
  files: string[],
  sources: Map<string, string>,
): Promise<DocProseFinding[]> {
  const proc = Bun.spawn(
    [uvx, "--quiet", "--from", SLOP_GUARD_PACKAGE, "sg", "--json", "--config", SLOP_GUARD_CONFIG_PATH, ...files],
    { cwd: repoRoot, stdout: "pipe", stderr: "pipe" },
  );
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  // Without --threshold the engine exits 0 whatever it finds, so any non-zero exit is a crash.
  if (exitCode !== 0) {
    throw new Error(`slop-guard exited with code ${exitCode}: ${stderr.trim()}`);
  }

  const parsed = JSON.parse(stdout) as EngineResult | EngineResult[];
  const results = Array.isArray(parsed) ? parsed : [parsed];
  const findings: DocProseFinding[] = [];
  for (const result of results) {
    const file = normalizePath(result.source);
    const source = sources.get(file) ?? "";
    for (const violation of result.violations) {
      if (violation.rule === "slop_word" && ALLOWED_ENGINE_WORDS.has(violation.match.toLowerCase())) {
        continue;
      }
      const isSpan = violation.end - violation.start < source.length;
      findings.push({
        file,
        line: isSpan ? lineAt(source, violation.start) : undefined,
        rule: violation.rule,
        ruleId: ENGINE_RULE_IDS[violation.rule],
        match: isSpan ? violation.match : violation.context,
      });
    }
  }
  return findings;
}

async function collectMarkdownFiles(repoRoot: string, paths: string[]): Promise<string[]> {
  const files = new Set<string>();
  for (const path of paths) {
    const absolute = resolve(repoRoot, path);
    const info = await stat(absolute);
    if (info.isFile()) {
      files.add(normalizePath(relative(repoRoot, absolute)));
      continue;
    }
    for await (const match of new Bun.Glob("**/*.{md,mdx}").scan({ cwd: absolute })) {
      files.add(normalizePath(relative(repoRoot, resolve(absolute, match))));
    }
  }
  return [...files].sort();
}

function lineAt(source: string, offset: number): number {
  let line = 1;
  for (let index = 0; index < offset && index < source.length; index += 1) {
    if (source.charCodeAt(index) === 10) line += 1;
  }
  return line;
}

function normalizePath(path: string): string {
  return path.replaceAll("\\", "/");
}
