import { readFile, stat } from "node:fs/promises";
import { basename, isAbsolute, relative, resolve } from "node:path";
import * as ts from "typescript";
import { auditDocProse, DOC_PROSE_DEFAULT_PATHS, DOC_PROSE_RULES_PATH } from "./lib/docProse";
import { isVerboseOutput } from "./lib/gateOutput";

const DEFAULT_PATHS = [
  "src",
  "scripts",
  "tests",
  "apps",
  "docs",
  "docker",
  "servers",
  ".github",
  "Dockerfile",
  "docker-compose.yaml",
  "bunfig.toml",
];
const DEFAULT_EXCEPTIONS_PATH = "scripts/checks/comment-policy-exceptions.json";
const POLICY_DOC_PATH = "docs/en/contributing/policies/comments.md";
const DASH_PATTERN = /—|–| -- /;
const DASH_SCAN_PATTERN = /—|–| -- /g;
const LOCALE_PATH_PATTERN = /(?:^|\/)src\/locales\//;
const HASH_COMMENT_FILE_PATTERN = /(?:^|[\\/])(?:dockerfile|[^\\/]+\.dockerfile)$|\.(?:ya?ml|sh|ps1|py|toml)$/i;
const DOCKERFILE_PATH_PATTERN = /(?:^|[\\/])(?:dockerfile|[^\\/]+\.dockerfile)$/i;
const SQL_PATH_PATTERN = /\.sql$/i;
const COMMENT_MARKER_PREFIX = { "#": /^#+/, "--": /^-{2,}/, "//": /^\/\/+/ } as const;
const NUMBERED_PREFIX_PATTERNS = [
  String.raw`\d+[a-z]?(?:\.\d+[a-z]?)*(?:-\d+[a-z]?)*\.`,
  String.raw`\d+\.\d+[a-z]?`,
  String.raw`\d+[a-z]?(?:\.\d+[a-z]?)*(?:-\d+[a-z]?)*\)`,
];
// Only a bare `2.` or `2)` may precede a lowercase word, because `2.5 seconds` is a measurement rather than a step.
const NUMBERED_LINE_PATTERN = new RegExp(
  String.raw`^(?://|#|--)\s*(?:(?:${NUMBERED_PREFIX_PATTERNS.join("|")})\s+(?=[A-Z])|\d+[a-z]?[.)]\s+(?=[a-z_\x60])|(?:Step|Phase|Stage|Pass)\s*#?\d+[a-z]?(?:\.\d+)*\s*[:.)])`,
);
const RULE_HEAD_PATTERN = /^(?:\/\/|\*|#|--)\s*Rule\s*#?\d+(?:\s*(?:,|&|and)\s*#?\d+)*\s*[:,]?/;
const ACTION_HEADS = [
  "Abort",
  "Get",
  "Set",
  "Check",
  "Clear",
  "Return",
  "Create",
  "Delete",
  "Emit",
  "Ensure",
  "Update",
  "Load",
  "Fetch",
  "Filter",
  "Build",
  "Hold",
  "Initialize",
  "Validate",
  "Parse",
  "Call",
  "Send",
  "Add",
  "Remove",
  "Convert",
  "Apply",
  "Merge",
  "Normalize",
  "Start",
  "Stop",
  "Handle",
  "Process",
  "Try",
  "Query",
  "Fallback",
  "Exercise",
  "Copy",
  "Install",
  "Prepare",
  "Record",
  "Reset",
  "Resolve",
  "Run",
  "Skip",
  "Switch",
  "Throw",
  "Trim",
  "Wait",
  "Backfill",
  "Drop",
  "Grant",
  "Insert",
  "Recreate",
  "Rename",
  "Restore",
  "Revert",
  "Seed",
];
const ACTION_HEAD_PATTERN = new RegExp(String.raw`^(?://|#|--)\s*(?:${ACTION_HEADS.join("|")})\b`);
const REASON_SIGNALS = [
  "because",
  "cannot",
  "compatibility",
  "fallback",
  "invariant",
  "means",
  "must",
  "otherwise",
  "prevents?",
  "so",
  "unless",
  "until",
  "without",
  "workaround",
];
// A summary that says when, after, or before something happens is describing behavior the
// body already shows, so these only exempt a line comment, never a docblock's echoed summary.
const CONDITION_SIGNALS = ["after", "before", "only", "requires?", "when"];
const RATIONALE_PATTERN = new RegExp(
  String.raw`\b(?:${[...REASON_SIGNALS, ...CONDITION_SIGNALS].join("|")})\b|[:(]`,
  "i",
);
// Units are contract information a caller cannot infer from a name or type.
const UNIT_SIGNALS = ["bytes", "characters", "days", "hours", "milliseconds", "minutes", "seconds"];
const REASON_PATTERN = new RegExp(String.raw`\b(?:${[...REASON_SIGNALS, ...UNIT_SIGNALS].join("|")})\b|[:(]`, "i");
const SECTION_DIVIDER_PATTERN = /^(?:\/\/|#|--)\s*(?:[-=─]{3,}|[-=─]{2,}\s*[^-=─]+\s*[-=─]{2,})\s*$/;
const PROPERTY_HEADING_PATTERN = /^[\p{L}\p{N}_]+(?:[ \t:_-]+[\p{L}\p{N}_]+)*:?$/u;
const LICENSE_HEADER_PATTERN =
  /\bCopyright(?:\s+\(c\))?|\bSPDX-License-Identifier\s*:|\bLicensed under the\b|\bPermission is hereby granted\b/i;
// A suppression comment repeats at every site it silences, and each one is a separate lint
// decision rather than rationale copied between call sites.
const INLINE_SUPPRESSION_PATTERN =
  /biome-ignore|@ts-expect-error|@ts-ignore|eslint-disable|oxlint-disable|yaml-language-server:|shellcheck\s|noqa\b|type:\s*ignore|pyright:|pylint:|ruff:|hadolint\s|pragma:\s*no\s*cover|mypy:|fmt:|isort:/i;
const TEST_PATH_PATTERN = /(?:^|\/)tests\//;
const MONTH_NAMES = "January|February|March|April|May|June|July|August|September|October|November|December";
// Only parenthesized stamps match, because a subject date such as a deprecation deadline is written into the sentence.
const META_DATE_PATTERN = new RegExp(
  String.raw`\((?:[^()]*?\s)?(?:${MONTH_NAMES})(?:\s+\d{1,2},?)?\s+20\d{2}\b[^()]*\)`,
);
const TOMBSTONE_PATTERN =
  /\b(?:was|were)\s+here\b|\b(?:added|dropped|moved|removed|renamed|superseded)\b[^.]*?\bby\s+migration\s+\d+/i;
// Case matters because the uppercase marker labels retired code, while "Deprecated models" describes live behavior.
const DEPRECATED_MARKER_PATTERN = /^(?:\/\/|#|--)\s*DEPRECATED\b/;
const NEW_COMMENT_MAX_LINES = 2;
const EXPANDED_COMMENT_WORD_DELTA = 5;
const STOPWORDS = new Set([
  "after",
  "also",
  "and",
  "are",
  "because",
  "before",
  "but",
  "can",
  "cannot",
  "does",
  "each",
  "for",
  "from",
  "has",
  "have",
  "into",
  "its",
  "must",
  "not",
  "only",
  "other",
  "still",
  "than",
  "that",
  "the",
  "their",
  "them",
  "then",
  "there",
  "these",
  "this",
  "those",
  "through",
  "until",
  "was",
  "when",
  "where",
  "which",
  "while",
  "with",
  "without",
  "would",
]);

// Thresholds are passed via this interface instead of ambient env reads so self-tests stay deterministic under
// maintainer overrides.
export interface CommentAuditLimits {
  duplicateMinWords: number;
  duplicateMinChars: number;
  longBlockMinLines: number;
}

export const DEFAULT_AUDIT_LIMITS: CommentAuditLimits = {
  // Short fallback notes repeat by design while repeated sentence rationales are copies, and the char floor prevents
  // short identifier runs from triggering on word count alone.
  duplicateMinChars: 60,
  duplicateMinWords: 12,
  longBlockMinLines: 8,
};

// Whole-string digit matching is used instead of `parseInt` so typos like `12words` or `2.5` fall back to the default
// instead of setting unintended thresholds.
function readPositiveIntEnv(name: string, fallback: number): number {
  const raw = Bun.env[name]?.trim();
  if (!raw || !/^\d+$/.test(raw)) {
    return fallback;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

// Only the CLI entry point calls this so temporary recalibration env overrides never leak into helpers or tests.
export function resolveAuditLimits(): CommentAuditLimits {
  const limits = { ...DEFAULT_AUDIT_LIMITS };
  limits.duplicateMinWords = readPositiveIntEnv("COMMENT_AUDIT_DUPLICATE_MIN_WORDS", limits.duplicateMinWords);
  limits.duplicateMinChars = readPositiveIntEnv("COMMENT_AUDIT_DUPLICATE_MIN_CHARS", limits.duplicateMinChars);
  limits.longBlockMinLines = readPositiveIntEnv("COMMENT_AUDIT_LONG_BLOCK_LINES", limits.longBlockMinLines);
  return limits;
}

export type CommentPolicyRule =
  | "duplicate-comment"
  | "expounded-comment"
  | "meta-date"
  | "tombstone-comment"
  | "long-comment-block"
  | "long-new-comment"
  | "orphaned-comment"
  | "disallowed-jsdoc"
  | "new-multi-sentence"
  | "numbered-narration"
  | "obvious-narration"
  | "prose-dash"
  | "redundant-heading"
  | "rule-scaffolding"
  | "stale-exception"
  | "unexplained-comment";

export interface CommentPolicyFinding {
  file: string;
  line: number;
  message: string;
  rule: CommentPolicyRule;
  severity: "error" | "warning";
  text: string;
}

export interface CommentPolicyException {
  file: string;
  reason: string;
  rule: Exclude<
    CommentPolicyRule,
    | "expounded-comment"
    | "meta-date"
    | "obvious-narration"
    | "redundant-heading"
    | "stale-exception"
    | "tombstone-comment"
    | "unexplained-comment"
  >;
  text: string;
}

interface InspectionAuditBlocks {
  blocks: CommentBlock[];
}

export interface CommentPolicyOptions {
  auditLimits?: CommentAuditLimits;
  auditNarration?: boolean;
  baseSources?: ReadonlyMap<string, string>;
  changedLines?: ReadonlyMap<string, ReadonlySet<number>>;
  exceptionPath?: string;
  paths?: string[];
  repoRoot?: string;
}

export interface CommentPolicyResult {
  filesChecked: number;
  findings: CommentPolicyFinding[];
  usedExceptions: CommentPolicyException[];
}

interface CommentLine {
  file: string;
  kind: "block" | "line";
  line: number;
  standalone: boolean;
  text: string;
}

interface CommentToken {
  kind: "block" | "line";
  line: number;
  standalone: boolean;
  inline: boolean;
  text: string;
}

interface CommentBlock {
  file: string;
  startLine: number;
  lines: string[];
  lineNumbers: number[];
  words: number;
  chars: number;
  normalized: string;
}

interface ParsedArguments {
  auditNarration: boolean;
  baseRef?: string;
  docProse: boolean;
  verboseOutput: boolean;
  paths: string[];
  staged: boolean;
}

interface RawExceptionFile {
  exceptions?: unknown;
}

export async function checkCommentPolicy(options: CommentPolicyOptions = {}): Promise<CommentPolicyResult> {
  const repoRoot = resolve(options.repoRoot ?? process.cwd());
  const paths = options.paths?.length ? options.paths : DEFAULT_PATHS;
  const exceptionPath = resolve(repoRoot, options.exceptionPath ?? DEFAULT_EXCEPTIONS_PATH);
  const exceptions = await loadExceptions(exceptionPath);
  const files = await discoverTypeScriptFiles(repoRoot, paths);
  const scannedFiles = new Set(files.map((file) => normalizePath(relative(repoRoot, file))));
  const findings: CommentPolicyFinding[] = [];
  const usedExceptionKeys = new Set<string>();
  const auditBlocks: InspectionAuditBlocks = { blocks: [] };
  const auditLimits = options.auditLimits ?? DEFAULT_AUDIT_LIMITS;

  const applyExceptions = (candidates: CommentPolicyFinding[]): CommentPolicyFinding[] =>
    candidates.filter((finding) => {
      const exception = exceptions.find((entry) => exceptionKey(entry) === findingKey(finding));
      if (!exception) return true;
      usedExceptionKeys.add(exceptionKey(exception));
      return false;
    });

  for (const absolutePath of files) {
    const file = normalizePath(relative(repoRoot, absolutePath));
    const source = await Bun.file(absolutePath).text();

    if (isMarkdownPath(absolutePath)) {
      for (const finding of applyExceptions(collectMarkdownDashFindings(source, file))) {
        findings.push(finding);
      }
      continue;
    }

    const fileFindings = inspectCommentPolicySource(source, file, {
      ...options,
      baseSource: options.baseSources?.get(file),
    });
    // Standalone servers, paired installers, per-cloud workflows, and frozen migrations cannot share helpers, so
    // cross-file duplicate checks stay on TypeScript.
    if (options.auditNarration && !isMarkerCommentPath(file)) {
      auditBlocks.blocks.push(...collectCommentBlocks(source, file));
    }

    for (const finding of applyExceptions(fileFindings)) {
      findings.push(finding);
    }
  }

  if (options.auditNarration) {
    findings.push(...findDuplicateCommentBlocks(auditBlocks.blocks, auditLimits));
  }

  for (const exception of exceptions) {
    if (scannedFiles.has(normalizePath(exception.file)) && !usedExceptionKeys.has(exceptionKey(exception))) {
      findings.push({
        file: exception.file,
        line: 0,
        message: `Exception no longer matches a violation: ${exception.reason}`,
        rule: "stale-exception",
        severity: "error",
        text: exception.text,
      });
    }
  }

  return {
    filesChecked: files.length,
    findings: findings.sort(
      (left, right) =>
        left.file.localeCompare(right.file) || left.line - right.line || left.rule.localeCompare(right.rule),
    ),
    usedExceptions: exceptions.filter((entry) => usedExceptionKeys.has(exceptionKey(entry))),
  };
}

export function inspectCommentPolicySource(
  source: string,
  file = "fixture.ts",
  options: Pick<CommentPolicyOptions, "auditLimits" | "auditNarration" | "changedLines"> & {
    baseSource?: string;
  } = {},
): CommentPolicyFinding[] {
  const limits = options.auditLimits ?? DEFAULT_AUDIT_LIMITS;
  if (isMarkerCommentPath(file)) {
    const tokens = collectMarkerCommentTokens(source, file);
    const commentLines: CommentLine[] = tokens.map((token) => ({
      file,
      kind: token.kind,
      line: token.line,
      standalone: token.standalone,
      text: token.text,
    }));
    return [
      ...commentLines.flatMap((line) => inspectCommentLine(line, options)),
      ...collectMarkerStructuralCommentFindings(tokens, file),
      ...(options.auditNarration && isSqlPath(file) ? collectSqlFileHeadings(tokens, file) : []),
      ...(options.auditNarration ? collectLongCommentBlockFindings(source, file, limits) : []),
      ...collectNewCommentFindings(source, file, options.changedLines),
      ...collectExpoundedCommentFindings(source, options.baseSource, file, options.changedLines),
    ];
  }
  assertParseable(source, file);
  const headings = options.auditNarration ? collectRedundantHeadings(source, file) : [];
  return [
    ...collectLocaleStringFindings(source, file),
    ...collectCommentLines(source, file).flatMap((line) => inspectCommentLine(line, options)),
    ...collectStructuralCommentFindings(source, file),
    ...collectJsDocFindings(source, file),
    ...(options.auditNarration ? collectLongCommentBlockFindings(source, file, limits) : []),
    ...headings,
    ...collectNewCommentFindings(source, file, options.changedLines).filter(
      (finding) => finding.rule !== "unexplained-comment" || !headings.some((heading) => heading.line === finding.line),
    ),
    ...collectExpoundedCommentFindings(source, options.baseSource, file, options.changedLines),
  ];
}

export function inspectAuditCorpusSources(
  sources: ReadonlyMap<string, string>,
  limits: CommentAuditLimits = DEFAULT_AUDIT_LIMITS,
): CommentPolicyFinding[] {
  const findings: CommentPolicyFinding[] = [];
  const blocks: CommentBlock[] = [];
  for (const [file, source] of sources) {
    findings.push(...inspectCommentPolicySource(source, file, { auditLimits: limits, auditNarration: true }));
    blocks.push(...collectCommentBlocks(source, file));
  }
  findings.push(...findDuplicateCommentBlocks(blocks, limits));
  return findings;
}

function describeDuplicateLocations(blocks: CommentBlock[]): string {
  return blocks.map((block) => `at ${block.file}:${block.startLine}`).join("\n");
}

export function findDuplicateCommentBlocks(
  blocks: CommentBlock[],
  limits: CommentAuditLimits = DEFAULT_AUDIT_LIMITS,
): CommentPolicyFinding[] {
  const byNormalized = new Map<string, CommentBlock[]>();
  for (const block of blocks) {
    if (!block.normalized) continue;
    const group = byNormalized.get(block.normalized) ?? [];
    group.push(block);
    byNormalized.set(block.normalized, group);
  }

  const findings: CommentPolicyFinding[] = [];
  for (const group of byNormalized.values()) {
    if (group.length < 2) continue;
    const eligible = group.every(
      (block) => block.words >= limits.duplicateMinWords && block.chars >= limits.duplicateMinChars,
    );
    if (!eligible) continue;
    const ordered = [...group].sort(
      (left, right) => left.file.localeCompare(right.file) || left.startLine - right.startLine,
    );
    const anchor = ordered[ordered.length - 1];
    if (!anchor) continue;
    findings.push({
      file: anchor.file,
      line: anchor.startLine,
      message: `This rationale is repeated at ${ordered.length} locations; keep one copy or move it to the code path they share.`,
      rule: "duplicate-comment",
      severity: "warning",
      text: [anchor.lines[0] ?? "", describeDuplicateLocations(ordered)].join("\n"),
    });
  }
  return findings;
}

export function collectLongCommentBlockFindings(
  source: string,
  file: string,
  limits: CommentAuditLimits = DEFAULT_AUDIT_LIMITS,
): CommentPolicyFinding[] {
  if (TEST_PATH_PATTERN.test(file)) {
    return [];
  }
  return collectCommentBlocks(source, file)
    .filter((block) => block.lines.length >= limits.longBlockMinLines)
    .map((block) => ({
      file,
      line: block.startLine,
      message: `This comment runs ${block.lines.length} lines; keep the constraint and move the narrative into the code, a named helper, or the commit message.`,
      rule: "long-comment-block" as const,
      severity: "warning" as const,
      text: block.lines[0] ?? "",
    }));
}

function maskCommentDataSpans(prose: string): string {
  return prose
    .replace(/`[^`]*`/g, (match) => " ".repeat(match.length))
    .replace(/https?:\/\/\S+/g, (match) => " ".repeat(match.length))
    .replace(/&(?:#\d+|#x[0-9a-f]+|[a-z][a-z0-9]{1,15});/gi, (match) => " ".repeat(match.length));
}

function hasMultipleSentences(prose: string): boolean {
  const masked = maskCommentDataSpans(prose);
  return /[.!?]["')\]]*\s+[A-Z]/.test(masked) || /;\s*\S/.test(masked);
}

// Older long blocks count as new only when most lines changed, so small edits inside them do not force a rewrite.
export function collectNewCommentFindings(
  source: string,
  file: string,
  changedLines: ReadonlyMap<string, ReadonlySet<number>> | undefined,
): CommentPolicyFinding[] {
  const changed = changedLines?.get(file);
  if (!changed?.size) {
    return [];
  }

  const findings: CommentPolicyFinding[] = [];
  const lengthFinding = (startLine: number, lineCount: number, text: string): CommentPolicyFinding => ({
    file,
    line: startLine,
    message: `This new comment runs ${lineCount} lines; keep only the sentence that states the constraint, or record an exception with its reason.`,
    rule: "long-new-comment",
    severity: "error",
    text,
  });

  const marker = lineCommentMarker(file);
  for (const block of collectCommentBlocks(source, file)) {
    const changedCount = block.lineNumbers.filter((line) => changed.has(line)).length;
    if (changedCount === 0) continue;
    if (block.lines.length > NEW_COMMENT_MAX_LINES && changedCount * 2 <= block.lineNumbers.length) continue;

    const text = `${marker} ${block.lines[0] ?? ""}`;
    if (block.lines.length > NEW_COMMENT_MAX_LINES) {
      findings.push(lengthFinding(block.startLine, block.lines.length, text));
    }
    const prose = block.lines.join(" ");
    if (hasMultipleSentences(prose)) {
      findings.push({
        file,
        line: block.startLine,
        message: "Keep one sentence per comment without semicolon-joined clauses.",
        rule: "new-multi-sentence",
        severity: "error",
        text,
      });
    }
    const firstLine: CommentLine = { file, kind: "line", line: block.startLine, standalone: true, text };
    if (!RATIONALE_PATTERN.test(prose) && !REASON_PATTERN.test(prose) && !isNarrationCandidate(firstLine)) {
      findings.push({
        file,
        line: block.startLine,
        message: "This new comment states no reason, condition, or unit; name the constraint it protects or remove it.",
        rule: "unexplained-comment",
        severity: "warning",
        text,
      });
    }
  }

  return findings;
}

function contentWords(normalized: string): Set<string> {
  return new Set(normalized.split(/[^a-z0-9_]+/).filter((word) => word.length >= 3 && !STOPWORDS.has(word)));
}

function blockAnchorLine(sourceLines: readonly string[], block: CommentBlock, marker: string): string | undefined {
  const endLine = block.lineNumbers.at(-1) ?? block.startLine;
  for (let index = endLine; index < Math.min(sourceLines.length, endLine + 4); index += 1) {
    const trimmed = (sourceLines[index] ?? "").trim();
    if (!trimmed) continue;
    if (trimmed.startsWith(marker) || (marker === "//" && trimmed.startsWith("/*"))) continue;
    if (trimmed.length < 8 || /^(?:try|else|\}\s*else|finally|do)\b[\s{]*$/.test(trimmed)) return undefined;
    return trimmed;
  }
  return undefined;
}

function sharesCommentOrigin(
  base: CommentBlock,
  baseAnchor: string | undefined,
  current: CommentBlock,
  currentAnchor: string | undefined,
): boolean {
  if (baseAnchor && baseAnchor === currentAnchor) {
    return true;
  }
  if (base.normalized.length >= 25 && current.normalized.startsWith(base.normalized.slice(0, 25))) {
    return true;
  }
  const baseWords = contentWords(base.normalized);
  if (baseWords.size < 3) {
    return false;
  }
  const currentWords = contentWords(current.normalized);
  let shared = 0;
  for (const word of baseWords) {
    if (currentWords.has(word)) shared += 1;
  }
  return shared * 2 >= baseWords.size;
}

export function collectExpoundedCommentFindings(
  source: string,
  baseSource: string | undefined,
  file: string,
  changedLines: ReadonlyMap<string, ReadonlySet<number>> | undefined,
): CommentPolicyFinding[] {
  const changed = changedLines?.get(file);
  if (!baseSource || !changed?.size) {
    return [];
  }
  const baseBlocks = collectCommentBlocks(baseSource, file).filter((block) => block.words > 0);
  const currentBlocks = collectCommentBlocks(source, file).filter((block) => block.words > 0);
  if (baseBlocks.length === 0 || currentBlocks.length === 0) {
    return [];
  }

  const unchangedCounts = new Map<string, number>();
  for (const block of currentBlocks) {
    if (!block.lineNumbers.some((line) => changed.has(line))) {
      unchangedCounts.set(block.normalized, (unchangedCounts.get(block.normalized) ?? 0) + 1);
    }
  }
  const editedBase: CommentBlock[] = [];
  for (const block of baseBlocks) {
    const remaining = unchangedCounts.get(block.normalized) ?? 0;
    if (remaining > 0) {
      unchangedCounts.set(block.normalized, remaining - 1);
    } else {
      editedBase.push(block);
    }
  }
  if (editedBase.length === 0) {
    return [];
  }

  const marker = lineCommentMarker(file);
  const baseLines = baseSource.split(/\r?\n/);
  const currentLines = source.split(/\r?\n/);
  const baseAnchors = editedBase.map((block) => blockAnchorLine(baseLines, block, marker));
  const usedBase = new Set<number>();
  const findings: CommentPolicyFinding[] = [];

  for (const current of currentBlocks) {
    if (!current.lineNumbers.some((line) => changed.has(line))) continue;
    if (editedBase.some((base, index) => !usedBase.has(index) && base.normalized === current.normalized)) {
      const exactIndex = editedBase.findIndex(
        (base, index) => !usedBase.has(index) && base.normalized === current.normalized,
      );
      if (exactIndex !== -1) usedBase.add(exactIndex);
      continue;
    }
    const currentAnchor = blockAnchorLine(currentLines, current, marker);
    const matchIndex = editedBase.findIndex(
      (base, index) => !usedBase.has(index) && sharesCommentOrigin(base, baseAnchors[index], current, currentAnchor),
    );
    if (matchIndex === -1) continue;
    usedBase.add(matchIndex);
    const base = editedBase[matchIndex];
    if (!base || current.words < base.words + EXPANDED_COMMENT_WORD_DELTA) continue;
    findings.push({
      file,
      line: current.startLine,
      message: `This edit expanded an existing comment (${base.words} -> ${current.words} words); leave it alone, remove it if the code now states it, or replace it with a shorter constraint.`,
      rule: "expounded-comment",
      severity: "warning",
      text: `${marker} ${current.lines[0] ?? ""}`,
    });
  }

  return findings;
}

async function loadExceptions(path: string): Promise<CommentPolicyException[]> {
  const parsed = JSON.parse(await readFile(path, "utf8")) as RawExceptionFile;
  if (!Array.isArray(parsed.exceptions)) {
    throw new Error(`${path}: exceptions must be an array`);
  }

  const exceptions = parsed.exceptions.map((entry, index) => {
    if (!isCommentPolicyException(entry)) {
      throw new Error(`${path}: invalid exception at index ${index}`);
    }
    return entry;
  });
  const keys = new Set<string>();
  for (const exception of exceptions) {
    const key = exceptionKey(exception);
    if (keys.has(key)) {
      throw new Error(`${path}: duplicate exception for ${exception.file}`);
    }
    keys.add(key);
  }
  return exceptions;
}

function isCommentPolicyException(value: unknown): value is CommentPolicyException {
  if (!value || typeof value !== "object") {
    return false;
  }
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.file === "string" &&
    typeof entry.reason === "string" &&
    typeof entry.text === "string" &&
    (entry.rule === "disallowed-jsdoc" ||
      entry.rule === "orphaned-comment" ||
      entry.rule === "numbered-narration" ||
      entry.rule === "prose-dash" ||
      entry.rule === "rule-scaffolding")
  );
}

function collectStructuralCommentFindings(source: string, file: string): CommentPolicyFinding[] {
  const sourceLines = source.split(/\r?\n/);
  const findings: CommentPolicyFinding[] = [];
  const record = (line: number, message: string, text: string): void => {
    findings.push({
      file,
      line,
      message,
      rule: "orphaned-comment",
      severity: "error",
      text: text.trim(),
    });
  };

  for (let index = 0; index < sourceLines.length; index++) {
    const line = sourceLines[index] ?? "";
    const previousIsLineComment = index > 0 && /^\s*\/\//.test(sourceLines[index - 1] ?? "");
    const nextIsLineComment = index + 1 < sourceLines.length && /^\s*\/\//.test(sourceLines[index + 1] ?? "");

    if (/^\s*\/\/[ \t]{2,}\S/.test(line) && !previousIsLineComment) {
      record(
        index + 1,
        "This looks like a continuation whose opening line was removed; restore, rewrite, or normalize the paragraph.",
        line,
      );
    }

    if (/^\s*\/\/\s*$/.test(line) && !(previousIsLineComment && nextIsLineComment)) {
      record(index + 1, "Remove the empty comment left at the boundary of a deleted section banner.", line);
    }
  }

  for (const token of collectCommentTokens(source, file)) {
    if (token.kind !== "block" || !token.text.startsWith("/**")) {
      continue;
    }
    const content = token.text
      .replace(/^\/\*\*/, "")
      .replace(/\*\/$/, "")
      .split(/\r?\n/)
      .map((line) => line.replace(/^\s*\*\s?/, "").trim())
      .filter(Boolean);
    if (content.length === 0) {
      record(token.line, "Remove the empty JSDoc block left after deleting its summary or tags.", token.text);
    }
  }

  return findings;
}

// Raw source text is scanned instead of cooked literal values so line numbers stay accurate inside multi-line
// help-locale templates.
function collectLocaleStringFindings(source: string, file: string): CommentPolicyFinding[] {
  if (!LOCALE_PATH_PATTERN.test(file)) {
    return [];
  }

  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const sourceLines = source.split(/\r?\n/);
  const flaggedLines = new Map<number, string>();

  const record = (node: ts.Node): void => {
    const raw = node.getText(sourceFile);
    const start = node.getStart(sourceFile);
    for (const match of raw.matchAll(DASH_SCAN_PATTERN)) {
      if (match.index === undefined) continue;
      const { line } = sourceFile.getLineAndCharacterOfPosition(start + match.index);
      flaggedLines.set(line + 1, (sourceLines[line] ?? "").trim());
    }
  };

  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node)) {
      record(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);

  return Array.from(flaggedLines, ([line, text]) => ({
    file,
    line,
    message: "Replace prose dashes in locale text with punctuation that states the relationship.",
    rule: "prose-dash" as const,
    severity: "error" as const,
    text,
  }));
}

// Spans are blanked with spaces in place rather than deleted so surviving dashes keep their original column for
// reporting.
function blankMarkdownDataSpans(line: string): string {
  let masked = line;

  const blank = (pattern: RegExp): void => {
    masked = masked.replace(pattern, (match) => " ".repeat(match.length));
  };

  // Inline code spans hold quoted output, flags, and identifiers copied from another system.
  blank(/`[^`]*`/g);
  // Bare and Markdown-target URLs, where a dash is part of the address.
  blank(/<https?:\/\/[^>]*>/g);
  blank(/\]\([^)]*\)/g);
  blank(/https?:\/\/\S+/g);
  // CLI flags such as `--no-build-isolation` written outside a code span.
  blank(/(?:^|\s)--[A-Za-z0-9][\w-]*/g);
  // Discord's subtext marker, which is syntax at the head of a rendered line.
  blank(/^\s*-#\s/g);
  // Blank standalone N/A table dashes because they relate no clauses, leaving prose in the same cell intact.
  blank(/(?<=\|)\s*[—–]\s*(?=\|)/g);

  return masked;
}

export function collectMarkdownDashFindings(source: string, file: string): CommentPolicyFinding[] {
  const findings: CommentPolicyFinding[] = [];
  let fenceMarker: string | null = null;

  source.split(/\r?\n/).forEach((raw, index) => {
    const fence = raw.match(/^\s*(```+|~~~+)/);
    if (fence) {
      if (fenceMarker === null) {
        fenceMarker = fence[1][0];
      } else if (fence[1][0] === fenceMarker) {
        fenceMarker = null;
      }
      return;
    }
    if (fenceMarker !== null) return;

    if (!DASH_PATTERN.test(blankMarkdownDataSpans(raw))) return;

    findings.push({
      file,
      line: index + 1,
      message: "Replace prose dashes in docs with punctuation that states the relationship.",
      rule: "prose-dash" as const,
      severity: "error" as const,
      text: raw.trim(),
    });
  });

  return findings;
}

function inspectCommentLine(
  comment: CommentLine,
  options: Pick<CommentPolicyOptions, "auditNarration" | "changedLines">,
): CommentPolicyFinding[] {
  if (comment.line <= 10 && LICENSE_HEADER_PATTERN.test(comment.text)) {
    return [];
  }

  const findings: CommentPolicyFinding[] = [];
  if (DASH_PATTERN.test(comment.text)) {
    findings.push({
      file: comment.file,
      line: comment.line,
      message: "Replace prose dashes with punctuation that states the relationship.",
      rule: "prose-dash",
      severity: "error",
      text: comment.text.trim(),
    });
  }

  if (comment.kind === "line" && comment.standalone && NUMBERED_LINE_PATTERN.test(comment.text)) {
    findings.push({
      file: comment.file,
      line: comment.line,
      message: "Remove procedural numbering; keep only rationale the code cannot express.",
      rule: "numbered-narration",
      severity: "error",
      text: comment.text.trim(),
    });
  }

  if (RULE_HEAD_PATTERN.test(comment.text.trim())) {
    findings.push({
      file: comment.file,
      line: comment.line,
      message: "Remove prompt-style Rule N scaffolding.",
      rule: "rule-scaffolding",
      severity: "error",
      text: comment.text.trim(),
    });
  }

  const changed = options.changedLines?.get(comment.file)?.has(comment.line);
  if ((options.auditNarration || changed) && META_DATE_PATTERN.test(comment.text)) {
    findings.push({
      file: comment.file,
      line: comment.line,
      message: "Remove the date of when this work happened; keep only dates that belong to the subject.",
      rule: "meta-date",
      severity: "warning",
      text: comment.text.trim(),
    });
  }
  if ((options.auditNarration || changed) && isTombstone(comment.text.trim())) {
    findings.push({
      file: comment.file,
      line: comment.line,
      message:
        "This records code that no longer exists; remove it unless it guards a state real databases or callers can still be in.",
      rule: "tombstone-comment",
      severity: "warning",
      text: comment.text.trim(),
    });
  }

  if (isNarrationCandidate(comment)) {
    if (options.auditNarration || changed) {
      findings.push({
        file: comment.file,
        line: comment.line,
        message: SECTION_DIVIDER_PATTERN.test(comment.text)
          ? "Replace the section banner with a named function or remove it."
          : "This reads like a translation of the next statement; add rationale or remove it.",
        rule: "obvious-narration",
        severity: changed ? "error" : "warning",
        text: comment.text.trim(),
      });
    }
  }

  return findings;
}

function collectJsDocFindings(source: string, file: string): CommentPolicyFinding[] {
  return collectCommentTokens(source, file)
    .filter((token) => token.kind === "block" && token.text.startsWith("/**"))
    .filter((token) => !(token.line <= 10 && LICENSE_HEADER_PATTERN.test(token.text)))
    .filter((token) => !/^\/\*\*\s+@public[ \t]+[^\s*][^\r\n]*?\s*\*\/$/.test(token.text))
    .map((token) => ({
      file,
      line: token.line,
      message: "Remove JSDoc or retain an invisible constraint as a line comment.",
      rule: "disallowed-jsdoc" as const,
      severity: "error" as const,
      text: token.text.split(/\r?\n/)[0] ?? "",
    }));
}

function normalizePropertyHeading(value: string): string {
  return value
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .replace(/[ \t:_-]+/g, " ")
    .trim();
}

function propertyHeadingName(property: ts.ObjectLiteralElementLike | undefined): string | undefined {
  const name = property?.name;
  if (name && (ts.isIdentifier(name) || ts.isStringLiteral(name))) return normalizePropertyHeading(name.text);
}

function collectRedundantHeadings(source: string, file: string): CommentPolicyFinding[] {
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest);
  const findings: CommentPolicyFinding[] = [];
  const lineAt = (offset: number): number => sourceFile.getLineAndCharacterOfPosition(offset).line + 1;
  const record = (range: ts.CommentRange, message: string): void => {
    findings.push({
      file,
      line: lineAt(range.pos),
      message,
      rule: "redundant-heading",
      severity: "warning",
      text: source.slice(range.pos, range.end),
    });
  };

  const path = normalizePath(file);
  const fileLabels = new Set([path, path.replace(/^src\//, ""), basename(path)]);
  for (const range of ts.getLeadingCommentRanges(source, 0) ?? []) {
    if (range.kind !== ts.SyntaxKind.SingleLineCommentTrivia) continue;
    const label = source
      .slice(range.pos + 2, range.end)
      .trim()
      .replace(/^`([^`]+)`$/, "$1");
    if (fileLabels.has(normalizePath(label))) record(range, "This heading repeats the file name.");
  }

  const visit = (node: ts.Node): void => {
    if (ts.isObjectLiteralExpression(node)) {
      for (const [index, property] of node.properties.entries()) {
        const ranges = ts.getLeadingCommentRanges(source, property.getFullStart()) ?? [];
        const range = ranges.at(-1);
        if (range?.kind !== ts.SyntaxKind.SingleLineCommentTrivia) continue;
        const line = lineAt(range.pos);
        const previous = ranges.at(-2);
        if (line + 1 !== lineAt(property.getStart(sourceFile)) || (previous && lineAt(previous.end) + 1 === line)) {
          continue;
        }
        const label = source.slice(range.pos + 2, range.end).trim();
        if (!PROPERTY_HEADING_PATTERN.test(label)) continue;
        const heading = normalizePropertyHeading(label);
        const first = propertyHeadingName(property);
        const second = propertyHeadingName(node.properties[index + 1]);
        const prefix = `${heading} `;
        if (first === heading || (first?.startsWith(prefix) && second?.startsWith(prefix))) {
          record(range, "This heading repeats the following property names.");
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return findings;
}

function isTombstone(text: string): boolean {
  return TOMBSTONE_PATTERN.test(text) || DEPRECATED_MARKER_PATTERN.test(text);
}

function isNarrationCandidate(comment: CommentLine): boolean {
  if (comment.kind !== "line" || !comment.standalone || INLINE_SUPPRESSION_PATTERN.test(comment.text)) {
    return false;
  }
  if (SECTION_DIVIDER_PATTERN.test(comment.text)) {
    return true;
  }
  return ACTION_HEAD_PATTERN.test(comment.text) && !RATIONALE_PATTERN.test(comment.text);
}

function exceptionKey(exception: CommentPolicyException): string {
  return `${exception.rule}\0${normalizePath(exception.file)}\0${exception.text.trim()}`;
}

function findingKey(finding: CommentPolicyFinding): string {
  return `${finding.rule}\0${normalizePath(finding.file)}\0${finding.text.trim()}`;
}

function assertParseable(source: string, file: string): void {
  try {
    const loader = file.toLowerCase().endsWith(".tsx") ? "tsx" : "ts";
    new Bun.Transpiler({ loader }).transformSync(source);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`${file}: TypeScript parse failed: ${message}`);
  }
}

function collectCommentLines(source: string, file: string): CommentLine[] {
  const tokens = collectCommentTokens(source, file);
  return tokens.flatMap((token) => {
    if (token.kind === "line") {
      return [
        {
          file,
          kind: token.kind,
          line: token.line,
          standalone: token.standalone,
          text: token.text,
        },
      ];
    }
    return token.text.split(/\r?\n/).map((text, offset) => ({
      file,
      kind: token.kind,
      line: token.line + offset,
      standalone: token.standalone,
      text: text.trimStart(),
    }));
  });
}

function collectCommentTokens(source: string, file: string): CommentToken[] {
  const scriptKind = file.toLowerCase().endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, scriptKind);
  const ranges = new Map<string, ts.CommentRange>();

  const addRanges = (found: ts.CommentRange[] | undefined): void => {
    for (const range of found ?? []) {
      ranges.set(`${range.pos}:${range.end}`, range);
    }
  };
  const addStandaloneMatches = (
    pattern: RegExp,
    kind: ts.SyntaxKind.MultiLineCommentTrivia | ts.SyntaxKind.SingleLineCommentTrivia,
  ): void => {
    for (const match of source.matchAll(pattern)) {
      const text = match[1];
      if (match.index === undefined || text === undefined) {
        continue;
      }
      const pos = match.index + match[0].indexOf(text);
      const end = pos + text.length;
      ranges.set(`${pos}:${end}`, {
        end,
        hasTrailingNewLine: true,
        kind,
        pos,
      });
    }
  };
  const visit = (node: ts.Node): void => {
    addRanges(ts.getLeadingCommentRanges(source, node.getFullStart()));
    addRanges(ts.getTrailingCommentRanges(source, node.getEnd()));
    for (const child of node.getChildren(sourceFile)) {
      visit(child);
    }
  };

  visit(sourceFile);
  addRanges(ts.getLeadingCommentRanges(source, sourceFile.end));
  addStandaloneMatches(/^[\t ]*(\/\/[^\r\n]*)/gm, ts.SyntaxKind.SingleLineCommentTrivia);
  addStandaloneMatches(/^[\t ]*(\/\*(?!\*)[^\r\n]*\*\/)[\t ]*$/gm, ts.SyntaxKind.MultiLineCommentTrivia);
  addStandaloneMatches(/^[\t ]*(\/\*\*[\s\S]*?\*\/)/gm, ts.SyntaxKind.MultiLineCommentTrivia);

  const inlineCommentKeys = collectInlineCommentKeys(source);
  return [...ranges.values()]
    .map((range) => normalizeCommentRange(source, range))
    .filter((range): range is ts.CommentRange => range !== undefined)
    .sort((left, right) => left.pos - right.pos)
    .map((range) => {
      const startLocation = sourceFile.getLineAndCharacterOfPosition(range.pos);
      const lineStart = source.lastIndexOf("\n", Math.max(0, range.pos - 1)) + 1;
      const prefix = source.slice(lineStart, range.pos);
      return {
        kind: range.kind === ts.SyntaxKind.SingleLineCommentTrivia ? "line" : "block",
        line: startLocation.line + 1,
        standalone: prefix.trim().length === 0,
        inline: inlineCommentKeys.has(`${range.pos}:${range.end}`),
        text: source.slice(range.pos, range.end),
      };
    });
}

// A dedicated scanner pass tracks preceding code on each line because flattened comment ranges cannot distinguish
// trailing notes from standalone blocks below.
function collectInlineCommentKeys(source: string): Set<string> {
  const keys = new Set<string>();
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, ts.LanguageVariant.Standard, source);
  let codeOnLine = false;
  let pending: string[] = [];

  const flushLine = (): void => {
    for (const key of pending) {
      keys.add(key);
    }
    pending = [];
    codeOnLine = false;
  };

  for (let kind = scanner.scan(); kind !== ts.SyntaxKind.EndOfFileToken; kind = scanner.scan()) {
    const text = scanner.getTokenText();
    if (kind === ts.SyntaxKind.NewLineTrivia || text.includes("\n")) {
      flushLine();
      continue;
    }
    if (kind === ts.SyntaxKind.WhitespaceTrivia) {
      continue;
    }
    if (kind === ts.SyntaxKind.SingleLineCommentTrivia) {
      if (codeOnLine) {
        const start = scanner.getTokenPos();
        pending.push(`${start}:${start + text.length}`);
      }
      continue;
    }
    if (kind === ts.SyntaxKind.MultiLineCommentTrivia) {
      continue;
    }
    codeOnLine = true;
  }
  flushLine();
  return keys;
}

function collectMarkerStructuralCommentFindings(tokens: readonly CommentToken[], file: string): CommentPolicyFinding[] {
  const marker = escapeRegExp(lineCommentMarker(file));
  const continuationPattern = new RegExp(String.raw`^${marker}[ \t]{2,}\S`);
  const emptyPattern = new RegExp(String.raw`^${marker}\s*$`);
  const standalone = tokens.filter((token) => token.standalone);
  const lineSet = new Set(standalone.map((token) => token.line));
  const findings: CommentPolicyFinding[] = [];
  const record = (line: number, message: string, text: string): void => {
    findings.push({
      file,
      line,
      message,
      rule: "orphaned-comment",
      severity: "error",
      text: text.trim(),
    });
  };

  for (const token of standalone) {
    const previousIsComment = lineSet.has(token.line - 1);
    const nextIsComment = lineSet.has(token.line + 1);
    if (continuationPattern.test(token.text) && !previousIsComment) {
      record(
        token.line,
        "This looks like a continuation whose opening line was removed; restore, rewrite, or normalize the paragraph.",
        token.text,
      );
    }
    if (emptyPattern.test(token.text) && !(previousIsComment && nextIsComment)) {
      record(token.line, "Remove the empty comment left at the boundary of a deleted section banner.", token.text);
    }
  }
  return findings;
}

function findUnclosedPythonTripleQuote(line: string, current: '"""' | "'''" | null): '"""' | "'''" | null {
  let state = current;
  let singleQuote: "'" | '"' | null = null;
  for (let index = 0; index < line.length; index += 1) {
    const ch = line[index];
    if (ch === "\\") {
      index += 1;
      continue;
    }
    if (state !== null) {
      if (line.slice(index, index + 3) === state) {
        state = null;
        index += 2;
      }
      continue;
    }
    if (singleQuote !== null) {
      if (ch === singleQuote) {
        singleQuote = null;
      }
      continue;
    }
    if (ch === "#") {
      break;
    }
    const triple = line.slice(index, index + 3);
    if (triple === '"""' || triple === "'''") {
      state = triple;
      index += 2;
      continue;
    }
    if (ch === "'" || ch === '"') {
      singleQuote = ch;
    }
  }
  return state;
}

function matchShellHeredocDelimiter(line: string): string | null {
  let quote: "'" | '"' | null = null;
  let arithDepth = 0;
  for (let index = 0; index < line.length; index += 1) {
    const ch = line[index];
    if (quote === "'") {
      if (ch === "'") {
        quote = null;
      }
      continue;
    }
    if (ch === "\\") {
      index += 1;
      continue;
    }
    if (quote === '"') {
      if (ch === '"') {
        quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === "(" && line[index + 1] === "(") {
      arithDepth += 1;
      index += 1;
      continue;
    }
    if (arithDepth > 0 && ch === ")" && line[index + 1] === ")") {
      arithDepth -= 1;
      index += 1;
      continue;
    }
    if (arithDepth > 0) {
      continue;
    }
    if (ch === "#" && (index === 0 || /\s/.test(line[index - 1] ?? ""))) {
      break;
    }
    if (ch === "<" && line[index + 1] === "<" && line[index - 1] !== "<" && line[index + 2] !== "<") {
      const rest = line.slice(index + 2);
      const match = /^-?\s*(?:'([^'\s]+)'|"([^"\s]+)"|\\?([A-Za-z_][A-Za-z0-9_.-]*))(?=$|[\s;|&)><])/.exec(rest);
      const delimiter = match?.[1] ?? match?.[2] ?? match?.[3];
      if (delimiter) {
        return delimiter;
      }
    }
  }
  return null;
}

// Dollar-quoted bodies are scanned as code because each one here is plpgsql or EXECUTE text, so a dollar-quoted data
// literal holding `--` lines would need its own state.
function collectSqlCommentTokens(source: string): CommentToken[] {
  const tokens: CommentToken[] = [];
  let quote: "'" | '"' | null = null;
  let backslashEscapes = false;
  let line = 1;
  let lineHasCode = false;

  for (let index = 0; index < source.length; index += 1) {
    const ch = source[index];
    if (ch === "\n") {
      line += 1;
      lineHasCode = false;
      continue;
    }
    if (quote) {
      if (backslashEscapes && ch === "\\") {
        index += 1;
        if (source[index] === "\n") line += 1;
        continue;
      }
      if (ch === quote) {
        if (source[index + 1] === quote) index += 1;
        else quote = null;
      }
      continue;
    }
    if (ch === "-" && source[index + 1] === "-") {
      const newline = source.indexOf("\n", index);
      const end = newline === -1 ? source.length : newline;
      tokens.push({
        inline: lineHasCode,
        kind: "line",
        line,
        standalone: !lineHasCode,
        text: source.slice(index, end).trimEnd(),
      });
      index = end - 1;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      backslashEscapes = ch === "'" && /[eE]/.test(source[index - 1] ?? "") && !/\w/.test(source[index - 2] ?? "");
    }
    if (!/\s/.test(ch ?? "")) lineHasCode = true;
  }
  return tokens;
}

function collectSqlFileHeadings(tokens: readonly CommentToken[], file: string): CommentPolicyFinding[] {
  const first = tokens.find((token) => token.standalone);
  if (!first || first.line > 3) return [];
  const name = basename(file).replace(/\.sql$/i, "");
  const number = /^(\d+)_/.exec(name)?.[1];
  const stem = name.replace(/\.down$/i, "");
  const namesMigration =
    number !== undefined &&
    new RegExp(String.raw`^--\s*(?:Migration|Rollback)\b[^:]*?\b0*${Number(number)}\b`, "i").test(first.text);
  if (!first.text.includes(stem) && !namesMigration) return [];
  return [
    {
      file,
      line: first.line,
      message: "This heading repeats the file name.",
      rule: "redundant-heading",
      severity: "warning",
      text: first.text,
    },
  ];
}

function collectMarkerCommentTokens(source: string, file: string): CommentToken[] {
  return isSqlPath(file) ? collectSqlCommentTokens(source) : collectHashCommentTokens(source, file);
}

// Standalone hash comments only: skipping non-run YAML block scalars, heredocs, here-strings,
// Python triple-quoted strings, shebangs, and Dockerfile parser directives prevents false hits on data.
function collectHashCommentTokens(source: string, file: string): CommentToken[] {
  const isYaml = /\.ya?ml$/i.test(file);
  const isPy = /\.py$/i.test(file);
  const isSh = /\.sh$/i.test(file);
  const isPs1 = /\.ps1$/i.test(file);
  const isDocker = DOCKERFILE_PATH_PATTERN.test(file);
  const lines = source.split(/\r?\n/);
  const tokens: CommentToken[] = [];
  let yamlBlock: { indent: number; isRun: boolean } | null = null;
  let heredocEnd: string | null = null;
  let pyTriple: '"""' | "'''" | null = null;
  let psHereEnd: "'@" | '"@' | null = null;
  let seenDockerInstruction = false;

  for (let index = 0; index < lines.length; index += 1) {
    const raw = lines[index] ?? "";
    const line = index + 1;
    const trimmed = raw.trim();

    if (isYaml && yamlBlock) {
      if (trimmed.length > 0) {
        const indent = raw.match(/^\s*/)?.[0].length ?? 0;
        if (indent <= yamlBlock.indent) {
          yamlBlock = null;
          heredocEnd = null;
        }
      }
      if (yamlBlock) {
        if (!yamlBlock.isRun) {
          continue;
        }
        if (heredocEnd) {
          if (trimmed === heredocEnd) {
            heredocEnd = null;
          }
          continue;
        }
        if (trimmed.startsWith("#")) {
          if (!trimmed.startsWith("#!")) {
            tokens.push({ inline: false, kind: "line", line, standalone: true, text: trimmed });
          }
          continue;
        }
        heredocEnd = matchShellHeredocDelimiter(raw);
        continue;
      }
    }

    if (isSh) {
      if (heredocEnd) {
        if (trimmed === heredocEnd) {
          heredocEnd = null;
        }
        continue;
      }
      if (line === 1 && trimmed.startsWith("#!")) {
        continue;
      }
      if (!trimmed.startsWith("#")) {
        heredocEnd = matchShellHeredocDelimiter(raw);
        continue;
      }
    }

    if (isPs1) {
      if (psHereEnd) {
        if (raw.startsWith(psHereEnd)) {
          psHereEnd = null;
        }
        continue;
      }
      if (!trimmed.startsWith("#")) {
        const hereMatch = /@(['"])\s*$/.exec(raw);
        if (hereMatch?.[1]) {
          psHereEnd = hereMatch[1] === "'" ? "'@" : '"@';
        }
        continue;
      }
    }

    if (isPy) {
      if (line === 1 && trimmed.startsWith("#!")) {
        continue;
      }
      if (pyTriple !== null) {
        pyTriple = findUnclosedPythonTripleQuote(raw, pyTriple);
        continue;
      }
      if (!trimmed.startsWith("#")) {
        pyTriple = findUnclosedPythonTripleQuote(raw, null);
        continue;
      }
    }

    if (isDocker) {
      if (!seenDockerInstruction && /^#\s*(?:syntax|escape|check)\s*=/i.test(trimmed)) {
        continue;
      }
      if (trimmed.length > 0 && !trimmed.startsWith("#")) {
        seenDockerInstruction = true;
      }
    }

    if (isYaml && !trimmed.startsWith("#")) {
      const scalarMatch = /^(\s*(?:-\s+)*)([A-Za-z0-9_.-]+)\s*:\s*[|>][+-]?\d*[+-]?\s*(?:#.*)?$/.exec(raw);
      if (scalarMatch) {
        yamlBlock = { indent: scalarMatch[1].length, isRun: scalarMatch[2] === "run" };
        continue;
      }
    }

    if (trimmed.startsWith("#")) {
      tokens.push({ inline: false, kind: "line", line, standalone: true, text: trimmed });
    }
  }

  return tokens;
}

// JSDoc blocks are excluded because the line-length rule would otherwise compete with dedicated JSDoc rules over the
// same text.
function collectCommentBlocks(source: string, file: string): CommentBlock[] {
  const marker = lineCommentMarker(file);
  const standalone = (
    isMarkerCommentPath(file) ? collectMarkerCommentTokens(source, file) : collectCommentTokens(source, file)
  )
    .filter((token) => token.kind === "line" && token.standalone)
    .sort((left, right) => left.line - right.line);
  const blocks: CommentBlock[] = [];
  let current: { endLine: number; lines: string[]; lineNumbers: number[]; startLine: number } | null = null;

  const flush = (): void => {
    if (!current) return;
    const key = blockKey(current.lines);
    blocks.push({
      chars: key.prose.length,
      file,
      lines: current.lines,
      lineNumbers: current.lineNumbers,
      normalized: key.prose,
      startLine: current.startLine,
      words: key.words,
    });
    current = null;
  };

  for (const token of standalone) {
    if (token.inline || INLINE_SUPPRESSION_PATTERN.test(token.text)) {
      continue;
    }
    const content = token.text.replace(COMMENT_MARKER_PREFIX[marker], "").trim();
    if (current && token.line === current.endLine + 1) {
      current.endLine = token.line;
      if (content) {
        current.lines.push(content);
        current.lineNumbers.push(token.line);
      }
      continue;
    }
    flush();
    current = {
      endLine: token.line,
      lines: content ? [content] : [],
      lineNumbers: content ? [token.line] : [],
      startLine: token.line,
    };
  }
  flush();
  return blocks;
}

// Line breaks, indentation, and case are stripped because identical prose wrapped at different column widths must
// match as one rationale.
function blockKey(lines: string[]): { prose: string; words: number } {
  const prose = lines.join(" ").replace(/\s+/g, " ").trim().toLowerCase();
  return { prose, words: countCommentWords(prose) };
}

function countCommentWords(normalized: string): number {
  return normalized.split(/[^A-Za-z0-9_'’-]+/).filter(Boolean).length;
}

function normalizeCommentRange(source: string, range: ts.CommentRange): ts.CommentRange | undefined {
  const text = source.slice(range.pos, range.end);
  if (
    (range.kind === ts.SyntaxKind.SingleLineCommentTrivia && text.startsWith("//")) ||
    (range.kind === ts.SyntaxKind.MultiLineCommentTrivia && text.startsWith("/*"))
  ) {
    return range;
  }

  const scanner = ts.createScanner(ts.ScriptTarget.Latest, false, ts.LanguageVariant.Standard, text);
  const expectedMarker = range.kind === ts.SyntaxKind.SingleLineCommentTrivia ? "//" : "/*";
  for (let tokenKind = scanner.scan(); tokenKind !== ts.SyntaxKind.EndOfFileToken; tokenKind = scanner.scan()) {
    if (scanner.getTokenText().startsWith(expectedMarker)) {
      return {
        ...range,
        end: range.pos + scanner.getTextPos(),
        pos: range.pos + scanner.getTokenPos(),
      };
    }
  }
  return undefined;
}

async function discoverTypeScriptFiles(repoRoot: string, paths: string[]): Promise<string[]> {
  const discovered = new Set<string>();
  for (const input of paths) {
    const absoluteInput = isAbsolute(input) ? input : resolve(repoRoot, input);
    const inputStat = await stat(absoluteInput).catch(() => undefined);

    if (inputStat?.isFile()) {
      if (isScannablePath(absoluteInput)) {
        discovered.add(resolve(absoluteInput));
      }
      continue;
    }
    if (inputStat?.isDirectory()) {
      const patterns = ["**/*.{ts,tsx,md,mdx,yml,yaml,sh,ps1,py,toml,sql,Dockerfile}", "**/Dockerfile"];
      for (const pattern of patterns) {
        const glob = new Bun.Glob(pattern);
        for await (const path of glob.scan({
          absolute: true,
          cwd: absoluteInput,
          onlyFiles: true,
        })) {
          if (isScannablePath(path) && !isExcludedPath(path)) {
            discovered.add(resolve(path));
          }
        }
      }
      continue;
    }

    const glob = new Bun.Glob(normalizePath(input));
    for await (const path of glob.scan({
      absolute: true,
      cwd: repoRoot,
      onlyFiles: true,
    })) {
      if (isScannablePath(path) && !isExcludedPath(path)) {
        discovered.add(resolve(path));
      }
    }
  }
  return filterGitIgnoredFiles(repoRoot, [...discovered].sort());
}

function isTypeScriptPath(path: string): boolean {
  return /\.tsx?$/i.test(path) && !/\.d\.ts$/i.test(path);
}

function isMarkdownPath(path: string): boolean {
  return /\.mdx?$/i.test(path);
}

function isHashCommentPath(path: string): boolean {
  return HASH_COMMENT_FILE_PATTERN.test(path);
}

function isSqlPath(path: string): boolean {
  return SQL_PATH_PATTERN.test(path);
}

function isMarkerCommentPath(path: string): boolean {
  return isHashCommentPath(path) || isSqlPath(path);
}

function lineCommentMarker(path: string): "#" | "--" | "//" {
  if (isSqlPath(path)) return "--";
  return isHashCommentPath(path) ? "#" : "//";
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isScannablePath(path: string): boolean {
  return isTypeScriptPath(path) || isMarkdownPath(path) || isMarkerCommentPath(path);
}

function isExcludedPath(path: string): boolean {
  return /(?:^|[\\/])(?:\.git|dist|node_modules|\.venv|venv|__pycache__)(?:[\\/]|$)/.test(path);
}

async function filterGitIgnoredFiles(repoRoot: string, paths: string[]): Promise<string[]> {
  if (paths.length === 0) {
    return paths;
  }
  const relativePaths = paths.map((path) => normalizePath(relative(repoRoot, path)));
  const process = Bun.spawn({
    cmd: ["git", "check-ignore", "--stdin", "-z"],
    cwd: repoRoot,
    stderr: "pipe",
    stdin: "pipe",
    stdout: "pipe",
  });
  process.stdin.write(`${relativePaths.join("\0")}\0`);
  process.stdin.end();
  const [exitCode, stdout, stderr] = await Promise.all([
    process.exited,
    new Response(process.stdout).text(),
    new Response(process.stderr).text(),
  ]);
  if (exitCode === 128) {
    return paths;
  }
  if (exitCode !== 0 && exitCode !== 1) {
    throw new Error(`git check-ignore failed: ${stderr.trim()}`);
  }
  const ignored = new Set(stdout.split("\0").filter(Boolean));
  return paths.filter((_, index) => !ignored.has(relativePaths[index]));
}

// Diffs include working tree and untracked files (or staged changes) because gates run pre-commit when committed-only
// diffs miss edits.
async function collectChangedState(
  repoRoot: string,
  mode: { baseRef?: string; staged: boolean },
  paths: string[],
): Promise<{ baseSources: Map<string, string>; changedLines: Map<string, Set<number>> }> {
  const args = ["diff", "--unified=0", "--no-color"];
  let baseRev: string | undefined;
  if (mode.staged) {
    args.push("--cached");
    baseRev = (await runGitOptional(repoRoot, ["rev-parse", "--verify", "HEAD"]))?.trim();
  } else if (mode.baseRef) {
    baseRev = (await runGit(repoRoot, ["merge-base", mode.baseRef, "HEAD"])).trim();
    args.push(baseRev);
  }
  args.push("--", ...paths);
  const stdout = await runGit(repoRoot, args);

  const changed = new Map<string, Set<number>>();
  let file: string | undefined;
  for (const line of stdout.split(/\r?\n/)) {
    if (line.startsWith("+++ b/")) {
      file = normalizePath(line.slice(6));
      continue;
    }
    if (!file || !line.startsWith("@@")) {
      continue;
    }
    const match = /\+(\d+)(?:,(\d+))?/.exec(line);
    if (!match) {
      continue;
    }
    const start = Number.parseInt(match[1], 10);
    const count = match[2] ? Number.parseInt(match[2], 10) : 1;
    const lines = changed.get(file) ?? new Set<number>();
    for (let offset = 0; offset < count; offset += 1) {
      lines.add(start + offset);
    }
    changed.set(file, lines);
  }

  const baseCandidates = [...changed.keys()].filter((entry) => isTypeScriptPath(entry) || isMarkerCommentPath(entry));
  const baseSources = baseRev ? await loadBaseSources(repoRoot, baseRev, baseCandidates) : new Map<string, string>();

  if (!mode.staged) {
    const untracked = await runGit(repoRoot, ["ls-files", "--others", "--exclude-standard", "-z", "--", ...paths]);
    for (const file of untracked.split("\0").filter(Boolean)) {
      const lineCount = (await Bun.file(resolve(repoRoot, file)).text()).split(/\r?\n/).length;
      changed.set(normalizePath(file), new Set(Array.from({ length: lineCount }, (_, index) => index + 1)));
    }
  }
  return { baseSources, changedLines: changed };
}

async function loadBaseSources(repoRoot: string, baseRev: string, files: string[]): Promise<Map<string, string>> {
  const sources = new Map<string, string>();
  if (files.length === 0) {
    return sources;
  }
  const proc = Bun.spawn({
    cmd: ["git", "cat-file", "--batch"],
    cwd: repoRoot,
    stderr: "pipe",
    stdin: "pipe",
    stdout: "pipe",
  });
  proc.stdin.write(`${files.map((file) => `${baseRev}:${file}`).join("\n")}\n`);
  proc.stdin.end();
  const [exitCode, rawStdout] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).arrayBuffer(),
    new Response(proc.stderr).text(),
  ]);
  if (exitCode !== 0) {
    return sources;
  }

  const bytes = new Uint8Array(rawStdout);
  const decoder = new TextDecoder();
  let offset = 0;
  for (const file of files) {
    const newline = bytes.indexOf(10, offset);
    if (newline === -1) break;
    const header = decoder.decode(bytes.subarray(offset, newline));
    offset = newline + 1;
    if (header.endsWith(" missing")) {
      continue;
    }
    const parts = header.split(" ");
    const kind = parts[1];
    const size = Number.parseInt(parts[2] ?? "", 10);
    if (!Number.isSafeInteger(size) || size < 0 || offset + size > bytes.length) {
      break;
    }
    if (kind === "blob") {
      sources.set(file, decoder.decode(bytes.subarray(offset, offset + size)));
    }
    offset += size + (bytes[offset + size] === 10 ? 1 : 0);
  }
  return sources;
}

async function runGitOptional(repoRoot: string, args: string[]): Promise<string | undefined> {
  const proc = Bun.spawn({
    cmd: ["git", ...args],
    cwd: repoRoot,
    stderr: "pipe",
    stdout: "pipe",
  });
  const [exitCode, stdout] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  return exitCode === 0 ? stdout : undefined;
}

async function runGit(repoRoot: string, args: string[]): Promise<string> {
  const process = Bun.spawn({
    cmd: ["git", ...args],
    cwd: repoRoot,
    stderr: "pipe",
    stdout: "pipe",
  });
  const [exitCode, stdout, stderr] = await Promise.all([
    process.exited,
    new Response(process.stdout).text(),
    new Response(process.stderr).text(),
  ]);
  if (exitCode !== 0) {
    throw new Error(`git ${args[0]} failed: ${stderr.trim()}`);
  }
  return stdout;
}

function parseArguments(args: string[]): ParsedArguments {
  const parsed: ParsedArguments = {
    auditNarration: false,
    docProse: false,
    verboseOutput: isVerboseOutput(),
    paths: [],
    staged: false,
  };
  for (let index = 0; index < args.length; index += 1) {
    const value = args[index];
    if (value === "--audit") {
      parsed.auditNarration = true;
      continue;
    }
    // Shared detail flag forwarded by `vl` across gates; any unknown flag below throws rather than scanning as a path.
    if (value === "--verbose" || value === "--no-verbose") {
      parsed.verboseOutput = value === "--verbose";
      continue;
    }
    if (value === "--staged") {
      parsed.staged = true;
      continue;
    }
    if (value === "--docs") {
      parsed.docProse = true;
      continue;
    }
    if (value === "--base") {
      const baseRef = args[index + 1];
      if (!baseRef) {
        throw new Error("--base requires a Git ref");
      }
      parsed.baseRef = baseRef;
      index += 1;
      continue;
    }
    if (value.startsWith("--")) {
      throw new Error(`Unknown flag: ${value}`);
    }
    parsed.paths.push(value);
  }
  if (parsed.baseRef && parsed.staged) {
    throw new Error("Use either --base or --staged, not both");
  }
  // `audit-comments` always passes `--base HEAD`, so `audit-comments --docs` must not reject it.
  if (parsed.docProse && parsed.staged) {
    throw new Error("--docs scans whole files; it cannot be combined with --staged");
  }
  return parsed;
}

async function runDocProseAudit(repoRoot: string, paths: string[]): Promise<void> {
  const result = await auditDocProse(repoRoot, paths.length ? paths : DOC_PROSE_DEFAULT_PATHS);
  console.log(`Prose rules: ${DOC_PROSE_RULES_PATH}`);
  if (!result.engineRan) {
    console.log("uvx not found, so only the repository patterns ran. Install uv to run slop-guard as well.");
  }
  for (const finding of result.findings) {
    const location = finding.line ? `${finding.file}:${finding.line}` : finding.file;
    const rule = finding.ruleId ? `${finding.rule}, lint-prose ${finding.ruleId}` : finding.rule;
    console.log(`WARN ${location} [${rule}] ${finding.match}${finding.advice ? ` ${finding.advice}` : ""}`);
  }
  if (result.findings.length > 0) {
    console.error(`Doc prose audit: ${result.findings.length} finding(s) in ${result.filesChecked} file(s).`);
    process.exitCode = 1;
    return;
  }
  console.log(`Doc prose audit passed: ${result.filesChecked} file(s).`);
}

function normalizePath(path: string): string {
  return path.replaceAll("\\", "/");
}

async function main(): Promise<void> {
  const repoRoot = process.cwd();
  const args = parseArguments(process.argv.slice(2));
  if (args.docProse) {
    await runDocProseAudit(repoRoot, args.paths);
    return;
  }
  const paths = args.paths.length ? args.paths : DEFAULT_PATHS;
  const changedState =
    args.baseRef || args.staged
      ? await collectChangedState(repoRoot, { baseRef: args.baseRef, staged: args.staged }, paths)
      : undefined;
  const result = await checkCommentPolicy({
    auditLimits: resolveAuditLimits(),
    auditNarration: args.auditNarration,
    baseSources: changedState?.baseSources,
    changedLines: changedState?.changedLines,
    paths,
    repoRoot,
  });

  const errors = result.findings.filter((finding) => finding.severity === "error");
  const warnings = result.findings.length - errors.length;

  // Print finding listings only when errors exist or --verbose is set because quiet warnings report only a count.
  const printsDetail = errors.length > 0 || warnings === 0 || args.verboseOutput;
  if (printsDetail) {
    console.log(`Comment policy guide: ${POLICY_DOC_PATH}`);

    for (const finding of result.findings) {
      const label = finding.severity === "error" ? "ERROR" : "WARN";
      console.log(`${label} ${finding.file}:${finding.line} [${finding.rule}] ${finding.message}`);
      console.log(`  ${finding.text}`);
    }
  }

  if (errors.length > 0) {
    console.error(
      `Comment policy failed: ${errors.length} error(s), ` +
        `${warnings} warning(s), ${result.filesChecked} file(s) checked.`,
    );
    process.exitCode = 1;
    return;
  }
  console.log(
    `Comment policy passed: ${result.filesChecked} file(s), ` +
      `${result.usedExceptions.length} exception(s), ${warnings} warning(s).` +
      (warnings > 0 && !args.verboseOutput ? ` Re-run with \`bun run audit-comments --verbose\` to list them.` : ""),
  );
}

if (import.meta.main) {
  await main();
}
