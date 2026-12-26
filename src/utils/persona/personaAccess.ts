import type { WhitelistCheckResult } from "@/types/misc/channelWhitelist";
import { whitelistRepository } from "@/utils/db/repositories/WhitelistRepository";
import { userRepository, type PersonalSpotlightStatus } from "@/utils/db/repositories/UserRepository";
import type { TomoriState } from "@/types/db/schema";

export function isPersonaJailed(persona: TomoriState): boolean {
  return !!persona.jailed_until && persona.jailed_until.getTime() > Date.now();
}

export function canPersonaSpeak(persona: TomoriState): boolean {
  return !isPersonaJailed(persona);
}

export function isCurrentSpeaker(planned: TomoriState, roster: readonly TomoriState[]): boolean {
  return roster.some(
    (persona) =>
      persona.persona_id === planned.persona_id &&
      persona.persona_lineage_id === planned.persona_lineage_id &&
      persona.is_alter === planned.is_alter &&
      canPersonaSpeak(persona),
  );
}

export function isPersonaAllowedForTrigger(
  whitelistStatus: WhitelistCheckResult | null | undefined,
  spotlightStatus: PersonalSpotlightStatus | null | undefined,
  personaId: number | null | undefined,
): boolean {
  return (
    whitelistRepository.isPersonaAllowedByWhitelistStatus(whitelistStatus, personaId) &&
    userRepository.isPersonaAllowedByPersonalSpotlight(spotlightStatus, personaId)
  );
}

export function filterPersonasForTrigger<T extends { persona_id?: number | null | undefined }>(
  personas: readonly T[],
  whitelistStatus: WhitelistCheckResult | null | undefined,
  spotlightStatus: PersonalSpotlightStatus | null | undefined,
): T[] {
  return personas.filter((persona) => isPersonaAllowedForTrigger(whitelistStatus, spotlightStatus, persona.persona_id));
}
