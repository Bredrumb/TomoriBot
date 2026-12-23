import { DISCORD_BUTTON_LABEL_MAX } from "@/utils/discord/ui/componentsV2Limits";
import { truncateDiscordText } from "@/utils/text/discordTextLimits";
import { localizer, resolveSupportedLocale } from "@/utils/text/localizer";

interface NamedPersona {
  persona_nickname: string;
}

export interface PersonaPage<T> {
  personas: T[];
  first: string;
  last: string;
}

function nameCollator(locale: string) {
  return new Intl.Collator(resolveSupportedLocale(locale), { sensitivity: "base", numeric: true });
}

export function sortPersonasByName<T extends NamedPersona>(personas: readonly T[], locale: string): T[] {
  const { compare } = nameCollator(locale);
  return [...personas].sort((a, b) => compare(a.persona_nickname, b.persona_nickname));
}

export function personaPageLabel(page: Pick<PersonaPage<unknown>, "first" | "last">, locale: string): string {
  const { first, last } = page;
  const label = first === last ? first : localizer(locale, "general.pagination.range", { first, last });
  return truncateDiscordText(label, DISCORD_BUTTON_LABEL_MAX);
}

export function paginatePersonas<T extends NamedPersona>(
  personas: readonly T[],
  locale: string,
  pageSize: number,
): PersonaPage<T>[] {
  if (!Number.isInteger(pageSize) || pageSize < 1) throw new RangeError("Invalid persona page size");
  const language = resolveSupportedLocale(locale);
  const { compare } = nameCollator(language);
  const segmenter = new Intl.Segmenter(language, { granularity: "grapheme" });
  const sorted = sortPersonasByName(personas, language).map((persona) => {
    const letters: string[] = [];
    for (const { segment } of segmenter.segment(persona.persona_nickname)) {
      if (/^\p{Nd}$/u.test(segment) && /^\p{Nd}+$/u.test(letters.at(-1) ?? "")) {
        letters[letters.length - 1] += segment;
      } else {
        letters.push(segment);
      }
    }
    return { persona, letters };
  });
  const pages: PersonaPage<T>[] = [];

  function split(entries: typeof sorted, depth: number) {
    const letterAt = ({ letters }: (typeof entries)[number]) => letters[depth] ?? "";
    const byPrefix = entries.toSorted((a, b) => compare(letterAt(a), letterAt(b)));
    const groups: { start: number; end: number; label: string }[] = [];
    for (let i = 0; i < byPrefix.length; ) {
      let next = i + 1;
      const letter = letterAt(byPrefix[i]);
      while (next < byPrefix.length && compare(letter, letterAt(byPrefix[next])) === 0) next++;
      const { letters } = byPrefix[i];
      const label = letters[0].toLocaleUpperCase(language) + letters.slice(1, depth + 1).join("");
      groups.push({ start: i, end: next, label });
      i = next;
    }

    const best: { count: number; sumOfSquares: number; next: number }[] = [];
    best[groups.length] = { count: 0, sumOfSquares: 0, next: groups.length };
    for (let i = groups.length - 1; i >= 0; i--) {
      best[i] = { count: Infinity, sumOfSquares: Infinity, next: i + 1 };
      for (let j = i; j < groups.length; j++) {
        const size = groups[j].end - groups[i].start;
        if (size > pageSize && j > i) break;
        const count = 1 + best[j + 1].count;
        const sumOfSquares = size ** 2 + best[j + 1].sumOfSquares;
        if (count < best[i].count || (count === best[i].count && sumOfSquares < best[i].sumOfSquares)) {
          best[i] = { count, sumOfSquares, next: j + 1 };
        }
      }
    }

    for (let i = 0; i < groups.length; i = best[i].next) {
      const first = groups[i];
      const last = groups[best[i].next - 1];
      const selection = byPrefix.slice(first.start, last.end);
      if (selection.length <= pageSize) {
        const personas = selection
          .map(({ persona }) => persona)
          .sort((a, b) => compare(a.persona_nickname, b.persona_nickname));
        pages.push({ personas, first: first.label, last: last.label });
      } else if (selection[0].letters[depth] !== undefined) {
        split(selection, depth + 1);
      } else {
        const count = Math.ceil(selection.length / pageSize);
        const boundary = (n: number) => Math.round((n * selection.length) / count);
        for (let j = 0; j < count; j++) {
          const personas = selection.slice(boundary(j), boundary(j + 1)).map(({ persona }) => persona);
          pages.push({ personas, first: first.label, last: first.label });
        }
      }
    }
  }
  split(sorted, 0);
  return pages;
}
