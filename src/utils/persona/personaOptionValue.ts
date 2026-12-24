const GENERATION_PERSONA_ID_PREFIX = "tomoribot:generate:persona-selection:";

export function parsePersonaOptionId(value: unknown): number | null {
  if (typeof value !== "string" || !/^[1-9]\d*$/.test(value)) {
    return null;
  }
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0 || String(id) !== value) {
    return null;
  }
  return id;
}

export function generationPersonaOptionValue(personaId: number): string {
  return `${GENERATION_PERSONA_ID_PREFIX}${personaId}`;
}

function findPersonaByNickname<T extends { persona_nickname?: string | null }>(
  personas: readonly T[],
  nickname: string,
): T | null {
  const typed = nickname.trim().toLowerCase();
  if (!typed) return null;
  const named = personas.filter((p) => p.persona_nickname?.trim().toLowerCase() === typed);
  return named.length === 1 ? (named[0] ?? null) : null;
}

export function resolveGenerationPersona<T extends { persona_id?: number; persona_nickname?: string | null }>(
  personas: readonly T[],
  value: string,
): T | null {
  if (!value.startsWith(GENERATION_PERSONA_ID_PREFIX)) return findPersonaByNickname(personas, value);
  const id = parsePersonaOptionId(value.slice(GENERATION_PERSONA_ID_PREFIX.length));
  return id === null ? null : (personas.find((persona) => persona.persona_id === id) ?? null);
}

// Nickname fallback is required because Discord submits raw typed text when the user does not pick an autocomplete
// suggestion.
export function resolveSelectedPersona<T extends { persona_id?: number; persona_nickname?: string | null }>(
  personas: readonly T[],
  rawPersonaOption: unknown,
): T | null {
  const personaId = parsePersonaOptionId(rawPersonaOption);
  const picked = personaId === null ? undefined : personas.find((p) => p.persona_id === personaId);
  if (picked) return picked;
  return typeof rawPersonaOption === "string" ? findPersonaByNickname(personas, rawPersonaOption) : null;
}
