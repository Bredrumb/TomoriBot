import { ContextItemTag, type StructuredContextItem } from "@/types/misc/context";
import type { ContextBudget } from "@/utils/provider/contextBudget";
import { computeSafeInputBudget } from "@/utils/text/contextTruncator";
import { charsToTokensJson, charsToTokensText } from "@/utils/text/tokenEstimate";

type ContextSegmentId = "instructions" | "persona" | "server" | "memory" | "people" | "conversation" | "tools";

const CONTEXT_SEGMENT_ORDER: readonly ContextSegmentId[] = [
  "instructions",
  "persona",
  "server",
  "memory",
  "people",
  "conversation",
  "tools",
];

export type ContextCellId = ContextSegmentId | "free" | "reserved";

// Colored squares are used because Discord strips ansi block colors on mobile, and only nine squares exist so
// segments cannot exceed seven.
const CONTEXT_CELL_SQUARES: Readonly<Record<ContextCellId, string>> = {
  instructions: "🟥",
  persona: "🟧",
  server: "🟨",
  memory: "🟩",
  people: "🟦",
  conversation: "🟪",
  tools: "🟫",
  free: "⬛",
  reserved: "⬜",
};

const CONTEXT_SEGMENT_CIRCLES: Readonly<Record<ContextSegmentId, string>> = {
  instructions: "🔴",
  persona: "🟠",
  server: "🟡",
  memory: "🟢",
  people: "🔵",
  conversation: "🟣",
  tools: "🟤",
};

const TAG_SEGMENTS: Readonly<Record<ContextItemTag, ContextSegmentId>> = {
  [ContextItemTag.SYSTEM_INSTRUCTION_BLOCK]: "instructions",
  [ContextItemTag.SPOKEN_REPLY_INSTRUCTION]: "instructions",
  [ContextItemTag.SYSTEM_HUMANIZER_RULES]: "instructions",
  [ContextItemTag.SYSTEM_CHANNEL_PROMPT]: "instructions",
  [ContextItemTag.SYSTEM_FUNCTION_GUIDE]: "instructions",
  [ContextItemTag.CONTEXT_NOTE_INJECTION]: "instructions",
  [ContextItemTag.SYSTEM_PERSONALITY]: "persona",
  [ContextItemTag.SYSTEM_PERSONA_PROMPT]: "persona",
  [ContextItemTag.KNOWLEDGE_PERSONA_SPRITES]: "persona",
  [ContextItemTag.DIALOGUE_SAMPLE]: "persona",
  [ContextItemTag.KNOWLEDGE_SERVER_INFO]: "server",
  [ContextItemTag.KNOWLEDGE_SERVER_EMOJIS]: "server",
  [ContextItemTag.KNOWLEDGE_SERVER_STICKERS]: "server",
  [ContextItemTag.KNOWLEDGE_SERVER_CONDITIONING]: "server",
  [ContextItemTag.KNOWLEDGE_SERVER_MEMORIES]: "memory",
  [ContextItemTag.KNOWLEDGE_SERVER_DOCUMENTS]: "memory",
  [ContextItemTag.KNOWLEDGE_RECALLED_MEMORIES]: "memory",
  [ContextItemTag.KNOWLEDGE_LOREBOOK_BEFORE]: "memory",
  [ContextItemTag.KNOWLEDGE_LOREBOOK_AFTER]: "memory",
  [ContextItemTag.KNOWLEDGE_USER_MEMORIES]: "memory",
  [ContextItemTag.KNOWLEDGE_SHORT_TERM_MEMORY]: "memory",
  [ContextItemTag.KNOWLEDGE_TOOL_RESULTS]: "tools",
  [ContextItemTag.KNOWLEDGE_PERSONA_USER_BLOCKS]: "people",
  [ContextItemTag.KNOWLEDGE_USER_STATUS]: "people",
  [ContextItemTag.KNOWLEDGE_CURRENT_CONTEXT]: "people",
  [ContextItemTag.KNOWLEDGE_USERS_IN_CONVERSATION]: "people",
  [ContextItemTag.DIALOGUE_HISTORY]: "conversation",
  [ContextItemTag.KNOWLEDGE_VERBATIM_TOOL_DEFINITIONS]: "tools",
};

interface ContextSegmentUsage {
  id: ContextSegmentId;
  tokens: number;
}

const SERVER_DEFINITION_TAGS = [
  ContextItemTag.KNOWLEDGE_SERVER_EMOJIS,
  ContextItemTag.KNOWLEDGE_SERVER_STICKERS,
] as const;

export interface ContextUsage {
  segments: ContextSegmentUsage[];
  inputTokens: number;
  serverDefinitions: Array<{ tag: (typeof SERVER_DEFINITION_TAGS)[number]; tokens: number }>;
  toolDefinitions: { builtIn: number; mcp: number };
}

export function measureToolSchemaTokens(providerTools: readonly Record<string, unknown>[] | null): number {
  return providerTools?.length ? charsToTokensJson(JSON.stringify(providerTools).length) : 0;
}

// Media parts are skipped because their token cost differs per provider.
export function measureContextUsage(
  contextItems: readonly StructuredContextItem[],
  providerTools: readonly Record<string, unknown>[] | null,
  mcpToolSchemaFraction = 0,
): ContextUsage {
  const charsBySegment = new Map<ContextSegmentId, number>();
  const definitionChars = new Map<ContextItemTag, number>();
  let verbatimMcpChars = 0;
  for (const item of contextItems) {
    // Untagged items come from SillyTavern preset routing, which carries prompt instructions.
    const segmentId = item.metadataTag ? TAG_SEGMENTS[item.metadataTag] : "instructions";
    const textChars = item.parts.reduce((total, part) => total + (part.type === "text" ? part.text.length : 0), 0);
    charsBySegment.set(segmentId, (charsBySegment.get(segmentId) ?? 0) + textChars);
    if (item.metadataTag === ContextItemTag.KNOWLEDGE_VERBATIM_TOOL_DEFINITIONS) {
      verbatimMcpChars += textChars * (item.mcpToolSchemaFraction ?? 0);
    }
    if (
      item.metadataTag === ContextItemTag.KNOWLEDGE_SERVER_EMOJIS ||
      item.metadataTag === ContextItemTag.KNOWLEDGE_SERVER_STICKERS
    ) {
      definitionChars.set(item.metadataTag, (definitionChars.get(item.metadataTag) ?? 0) + textChars);
    }
  }

  const toolSchemaTokens = measureToolSchemaTokens(providerTools);
  const verbatimToolChars = charsBySegment.get("tools") ?? 0;
  const verbatimToolTokens = charsToTokensText(verbatimToolChars);
  const mcpTokens =
    Math.round(toolSchemaTokens * mcpToolSchemaFraction) +
    Math.round((verbatimToolTokens * verbatimMcpChars) / Math.max(1, verbatimToolChars));

  const segments = CONTEXT_SEGMENT_ORDER.flatMap((id) => {
    const chars = charsBySegment.get(id) ?? 0;
    const tokens = (chars > 0 ? charsToTokensText(chars) : 0) + (id === "tools" ? toolSchemaTokens : 0);
    return tokens > 0 ? [{ id, tokens }] : [];
  });

  const serverDefinitions = SERVER_DEFINITION_TAGS.flatMap((tag) => {
    const chars = definitionChars.get(tag) ?? 0;
    return chars > 0 ? [{ tag, tokens: charsToTokensText(chars) }] : [];
  });
  return {
    segments,
    inputTokens: segments.reduce((total, segment) => total + segment.tokens, 0),
    serverDefinitions,
    toolDefinitions: { builtIn: toolSchemaTokens + verbatimToolTokens - mcpTokens, mcp: mcpTokens },
  };
}

export const CONTEXT_GRID_COLUMNS = 10;
export const CONTEXT_GRID_ROWS = 20;
const CONTEXT_GRID_CELLS = CONTEXT_GRID_COLUMNS * CONTEXT_GRID_ROWS;

interface ContextGridPart {
  id: ContextCellId;
  tokens: number;
  glyph: string;
}

export interface ContextGrid {
  parts: ContextGridPart[];
  capacityTokens: number;
  tokensPerCell: number;
  hasCircles: boolean;
  rows: string[];
}

// Free space tracks the truncation budget so free cells match history drops, and segments under one cell draw a
// circle so their floor stays distinct.
export function layoutContextGrid(usage: ContextUsage, budget: ContextBudget | null): ContextGrid {
  const parts: Array<{ id: ContextCellId; tokens: number }> = usage.segments.map(({ id, tokens }) => ({ id, tokens }));

  if (budget) {
    const safeInputBudget = Math.max(
      0,
      budget.exact
        ? budget.contextLength - budget.outputReserve
        : computeSafeInputBudget(budget.contextLength, budget.outputReserve),
    );
    parts.push({ id: "free", tokens: Math.max(0, safeInputBudget - usage.inputTokens) });
    parts.push({ id: "reserved", tokens: Math.max(0, budget.contextLength - safeInputBudget) });
  }

  const capacityTokens = parts.reduce((total, part) => total + part.tokens, 0);
  const tokensPerCell = capacityTokens / CONTEXT_GRID_CELLS;

  const glyphParts = parts.map(({ id, tokens }) => ({
    id,
    tokens,
    glyph:
      id !== "free" && id !== "reserved" && tokens < tokensPerCell
        ? CONTEXT_SEGMENT_CIRCLES[id]
        : CONTEXT_CELL_SQUARES[id],
  }));

  // Free space may honestly be zero, so it is the one part without a floor.
  const cellCounts = allocateCells(
    parts.map((part) => part.tokens),
    CONTEXT_GRID_CELLS,
    (index) => parts[index].id !== "free",
  );
  const cells = glyphParts.flatMap((part, index) => Array<string>(cellCounts[index]).fill(part.glyph));

  const rows: string[] = [];
  for (let start = 0; start < cells.length; start += CONTEXT_GRID_COLUMNS) {
    rows.push(cells.slice(start, start + CONTEXT_GRID_COLUMNS).join(""));
  }

  return {
    parts: glyphParts,
    capacityTokens,
    tokensPerCell,
    hasCircles: glyphParts.some((part) => part.glyph !== CONTEXT_CELL_SQUARES[part.id]),
    rows,
  };
}

function allocateCells(
  weights: readonly number[],
  totalCells: number,
  keepVisible: (index: number) => boolean,
): number[] {
  const totalWeight = weights.reduce((total, weight) => total + weight, 0);
  if (totalWeight <= 0 || totalCells <= 0) return weights.map(() => 0);

  const exact = weights.map((weight) => (weight / totalWeight) * totalCells);
  const counts = exact.map((value, index) => {
    const floor = Math.floor(value);
    return weights[index] > 0 && keepVisible(index) ? Math.max(1, floor) : floor;
  });

  let allocated = counts.reduce((total, count) => total + count, 0);

  // The one-cell floor can overshoot, so give cells back from the largest part first.
  while (allocated > totalCells) {
    let donor = 0;
    for (let index = 1; index < counts.length; index++) {
      if (counts[index] > counts[donor]) donor = index;
    }
    counts[donor] -= 1;
    allocated -= 1;
  }

  // Measured from the allocated count, not the floor, so a part the one-cell floor already lifted
  // does not take a leftover cell from a larger part.
  const byRemainder = exact
    .map((value, index) => ({ index, remainder: value - counts[index] }))
    .sort((left, right) => right.remainder - left.remainder);
  for (let cursor = 0; allocated < totalCells && byRemainder.length > 0; cursor++) {
    counts[byRemainder[cursor % byRemainder.length].index] += 1;
    allocated += 1;
  }

  return counts;
}
