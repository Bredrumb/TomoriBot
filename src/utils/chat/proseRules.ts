import { ContextItemTag, type StructuredContextItem } from "@/types/misc/context";

export const RULESET_VERSION = 4;
const MAX_PROSE_CHARS = 8192;
const PRIOR_REPLIES = 3;

type RuleId =
  | "negation_reframe"
  | "closing_reframe"
  | "repeated_opening"
  | "question_ending"
  | "question_cluster"
  | "stock_phrase"
  | "em_dash";
export type ProseHits = Partial<Record<RuleId, number>>;

export function recentPersonaReplies(
  history: readonly StructuredContextItem[],
  personaId: number | undefined,
): string[] {
  const replies: string[] = [];
  if (personaId === undefined) return replies;
  for (let i = history.length - 1; i >= 0 && replies.length < PRIOR_REPLIES; i--) {
    const item = history[i];
    if (!item || item.role !== "model" || item.sender?.type !== "persona" || item.sender.id !== String(personaId))
      continue;
    if (item.metadataTag !== ContextItemTag.DIALOGUE_HISTORY) continue;
    const first = item.parts[0];
    if (first?.type !== "text") continue;
    const text = first.text
      .slice(0, MAX_PROSE_CHARS + 256)
      .replace(/^\[System: .*/gm, "")
      .trimStart()
      .replace(/^[^:\n]{1,100}: /, "")
      .trim();
    if (text) replies.unshift(text);
  }
  return replies;
}

const REFRAME =
  /\b(i'm|you're|we're|they're|he's|she's|it's|that's|(?:i|you|we|they|he|she|it|that|this) (?:am|are|is|was|were))(?: not|n't) [^,.;!?\n]{1,64}[,.;]\s+\1 /g;
const CAUSAL_REFRAME = /\b(i|you|we|they|he|she) didn't \w+ because [^,.;!?\n]{1,64}[,.;]\s+\1 \w+ because /g;
const FRAGMENT_REFRAME = /(?:^|[.!?]\s+)not (?:a|an|the) [^,.;!?\n]{1,48}\.\s+(?:a|an|the) /g;
const BUT_REFRAME = /\bnot (?:[^,.;!?\n]{1,48},|(?:just|only|merely) [^,.;!?\n]{1,48}) but /g;
const CLOSING_REFRAME =
  /[.!?]\s+(it's|that's|this is|it is|that is) not(?: [a-z][a-z'-]*){1,3}[,.]\s+\1(?: [a-z][a-z'-]*){1,3}!+["'”)]*$/;
const STOCK =
  /\b(?:a shiver (?:ran|runs) down|(?:let|lets) out a breath|air (?:was|is|grew) thick|a (?:brief|fleeting) moment|a mixture of|(?:couldn't|can't) help but|breath hitch(?:ed|es)|air crackl(?:ed|es) with|(?:scent of|smell(?:s|ed)? (?:of|like)) ozone)\b/g;

function summarize(text: string) {
  const prose = text
    .slice(0, MAX_PROSE_CHARS)
    .replace(/(\x60{3}|~~~)[\s\S]*?(?:\1|$)/g, " ")
    .replace(/\x60[^\x60\n]*\x60|^ {0,3}>.*$|https?:\/\/\S+/gm, " ")
    .replace(/[*_~]/g, "")
    .replace(/’/g, "'")
    .toLowerCase()
    .trim();
  const openings = new Map<string, number>();
  for (const sentence of prose.split(/[.!?。！？\n]+/)) {
    const words = sentence.trimStart().match(/^[“"'(]*(\p{L}[\p{L}']* [\p{L}']+ [\p{L}']+)/u)?.[1];
    if (words) openings.set(words, (openings.get(words) ?? 0) + 1);
  }
  return {
    openings,
    closingReframe: text.length <= MAX_PROSE_CHARS && CLOSING_REFRAME.test(prose),
    reframes: [REFRAME, CAUSAL_REFRAME, FRAGMENT_REFRAME, BUT_REFRAME].reduce(
      (total, pattern) => total + (prose.match(pattern)?.length ?? 0),
      0,
    ),
    phrases: prose.match(STOCK) ?? [],
    dashes: prose.match(/\u2014/g)?.length ?? 0,
    questions: prose.match(/[?？][?!？！]*/g)?.length ?? 0,
    question: text.length <= MAX_PROSE_CHARS && /[?？]["'”」』)]*$/.test(prose),
  };
}

export function checkProse(text: string, prior: readonly string[]): ProseHits {
  const draft = summarize(text);
  const history = prior.slice(-PRIOR_REPLIES).map(summarize);
  const hits: ProseHits = {};
  if (draft.reframes) {
    const count = history.reduce((sum, item) => sum + item.reframes, draft.reframes);
    if (count >= 2) hits.negation_reframe = count;
    else if (draft.closingReframe) hits.closing_reframe = 1;
  }
  for (const [opening, uses] of draft.openings) {
    const count = history.reduce((sum, item) => sum + Number(item.openings.has(opening)), uses);
    if (count >= 3) hits.repeated_opening = Math.max(hits.repeated_opening ?? 0, count);
  }
  if (draft.question) {
    let streak = 1;
    for (let i = history.length - 1; i >= 0 && history[i]?.question; i--) streak++;
    if (streak >= 3) hits.question_ending = streak;
    else if (draft.questions >= 3 && (history.at(-1)?.questions ?? 0) >= 3) hits.question_cluster = draft.questions;
  }
  if (draft.phrases.length >= 3) hits.stock_phrase = draft.phrases.length;
  for (const phrase of new Set(draft.phrases)) {
    const count = [draft, ...history].reduce((sum, item) => sum + item.phrases.filter((p) => p === phrase).length, 0);
    if (count >= 2) hits.stock_phrase = Math.max(hits.stock_phrase ?? 0, count);
  }
  if (draft.dashes >= 4 && history.every((item) => draft.dashes >= item.dashes + 2)) hits.em_dash = draft.dashes;
  return hits;
}
