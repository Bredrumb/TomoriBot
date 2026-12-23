import type { SummaryEmbedOptions } from "@/types/discord/embed";
import {
  DISCORD_MESSAGE_TEXT_DISPLAY_TOTAL_MAX,
  getDiscordTextLength,
  measureComponentTextLength,
} from "@/utils/discord/ui/componentsV2Limits";
import { formatPanelProse } from "@/utils/discord/ui/panelProse";
import { buildDashboardPagePayload } from "@/utils/metrics/status/statusPageRenderer";
import { localizer } from "@/utils/text/localizer";

interface StatusListField {
  nameKey: string;
  lines: string[];
}

export interface StatusListPage extends Omit<SummaryEmbedOptions, "fields"> {
  fields: (SummaryEmbedOptions["fields"][number] | StatusListField)[];
}

function moreLine(count: number, locale: string): string {
  return localizer(locale, "commands.config.panel.text_overrides_more_summary", { count });
}

// Lines are measured after wrapping because the panel adds a newline and an indent at every wrap.
function lineLength(line: string): number {
  return getDiscordTextLength(formatPanelProse(line)) + 1;
}

function fitLists(lists: string[][], budget: number, locale: string): string[] {
  const lengths = lists.map((lines) => lines.map(lineLength));
  // lineLength() counts a newline per line, so each list gets one back because its last line has none.
  let room = budget + lists.length;
  if (lengths.flat().reduce((total, length) => total + length, 0) <= room) {
    return lists.map((lines) => lines.join("\n"));
  }

  const moreLength = (count: number) => (count === 0 ? 0 : lineLength(moreLine(count, locale)));
  const states = lists.map((lines, index) => ({
    lines,
    lengths: lengths[index],
    shown: 0,
    used: moreLength(lines.length),
  }));
  for (const state of states) room -= state.used;

  const growing = new Set(states);
  while (growing.size > 0) {
    const state = [...growing].reduce((shortest, candidate) => (candidate.used < shortest.used ? candidate : shortest));
    const missing = state.lines.length - state.shown;
    const growth = state.lengths[state.shown] + moreLength(missing - 1) - moreLength(missing);
    if (growth > room) {
      growing.delete(state);
      continue;
    }
    room -= growth;
    state.used += growth;
    state.shown += 1;
    if (state.shown === state.lines.length) growing.delete(state);
  }

  return states.map(({ lines, shown }) =>
    (shown === lines.length ? lines : [...lines.slice(0, shown), moreLine(lines.length - shown, locale)]).join("\n"),
  );
}

export function fitStatusListPage(page: StatusListPage, locale: string): SummaryEmbedOptions {
  const withListValues = (values: string[]): SummaryEmbedOptions => {
    const remaining = [...values];
    return {
      ...page,
      fields: page.fields.map((field) =>
        "lines" in field ? { nameKey: field.nameKey, value: remaining.shift() ?? "", inline: false } : field,
      ),
    };
  };

  const fixedText = measureComponentTextLength(
    buildDashboardPagePayload({ locale, page: withListValues([]) }).components,
  );
  const lists = page.fields.flatMap((field) => ("lines" in field ? [field.lines] : []));
  return withListValues(fitLists(lists, DISCORD_MESSAGE_TEXT_DISPLAY_TOTAL_MAX - fixedText, locale));
}
