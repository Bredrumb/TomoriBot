import type { Persona } from "./model";

export interface Curation {
  legacyPicks: readonly string[] | null;
  overrides: ReadonlyMap<string, boolean>;
}

export function parseCuratedOverrides(value: unknown): Map<string, boolean> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return new Map();
  return new Map(Object.entries(value).filter((entry): entry is [string, boolean] => typeof entry[1] === "boolean"));
}

export function isCurated(person: Pick<Persona, "id" | "curated">, { legacyPicks, overrides }: Curation): boolean {
  return overrides.get(person.id) ?? legacyPicks?.includes(person.id) ?? person.curated ?? false;
}
