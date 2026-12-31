import type { LorebookEntryInput, LorebookEntryRow } from "@/modules/lorebooks/db/types";
import type { TomoriPresetRow, TomoriState } from "@/types/db/schema";
import type { PresetExportData } from "@/types/preset/presetExport";
import { personaRepository } from "@/utils/db/repositories/PersonaRepository";
import { deleteCharRef } from "@/utils/storage/charrefStorage";
import { log } from "@/utils/misc/logger";
import { setGuildBotAvatar, setGuildBotNickname } from "@/utils/discord/guildIdentity";
import { convertToPNG } from "@/utils/image/imageProcessor";
import {
  deletePersonaAvatarFromStorage,
  deletePersonaSpriteFromStorage,
  uploadPersonaAvatarToStorage,
} from "@/utils/storage/avatarStorage";

export type PersonaReplacementSource =
  | { kind: "preset"; preset: TomoriPresetRow; avatar: Buffer | null }
  | { kind: "card"; card: PresetExportData; avatar: Buffer | null };

export async function replacePersonaCharacter(options: {
  persona: TomoriState;
  guildId: string;
  source: PersonaReplacementSource;
  lorebookEntries?: readonly LorebookEntryInput[];
  expectedLorebookEntries?: readonly LorebookEntryRow[];
}) {
  const { persona, guildId, source, lorebookEntries, expectedLorebookEntries } = options;
  if (lorebookEntries && !expectedLorebookEntries) return null;
  const personaId = persona.persona_id;
  const lineageId = Number(persona.persona_lineage_id);
  if (!personaId || !Number.isSafeInteger(lineageId) || lineageId <= 0) return null;

  const avatar =
    source.avatar && (source.kind === "card" || !persona.is_alter) ? await convertToPNG(source.avatar) : null;
  let avatarUrl: string | undefined;
  if (source.kind === "card" && avatar) {
    const uploaded = await uploadPersonaAvatarToStorage({
      personaId,
      serverDiscId: guildId,
      label: "persona replacement",
      buffer: avatar,
    });
    if (!uploaded) return null;
    avatarUrl = uploaded;
  }
  const replaced = await personaRepository.replaceCharacter({
    personaId,
    serverId: persona.server_id,
    guildId,
    expectedLineageId: lineageId,
    expectedIsAlter: persona.is_alter,
    expectedNickname: persona.persona_nickname,
    lorebook:
      lorebookEntries && expectedLorebookEntries
        ? { expected: expectedLorebookEntries, entries: lorebookEntries }
        : undefined,
    ...(source.kind === "card" ? { card: source.card, avatarUrl } : { preset: source.preset }),
  });
  if (!replaced) {
    if (avatarUrl) await deletePersonaAvatarFromStorage(avatarUrl);
    return null;
  }

  const { previousSprites, previousAvatarUrl, previousCharRef, skippedTriggers } = replaced;
  try {
    await Promise.all(previousSprites.map((url) => deletePersonaSpriteFromStorage(url)));
    if (previousAvatarUrl && (source.kind === "preset" || (avatarUrl && avatarUrl !== previousAvatarUrl))) {
      await deletePersonaAvatarFromStorage(previousAvatarUrl);
    }
    if (previousCharRef && (source.kind === "preset" || previousCharRef !== source.card.char_ref_url)) {
      await deleteCharRef(previousCharRef, "personas", personaId);
    }
  } catch (error) {
    log.warn("Failed to clean up replaced persona images", { personaId, error });
  }

  if (persona.is_alter) return { personaId, skippedTriggers, identitySync: null };
  const nickname = source.kind === "card" ? source.card.tomori_nickname : source.preset.persona_preset_name;
  const nicknameResult = await setGuildBotNickname(guildId, nickname);
  const avatarResult =
    avatar || source.kind === "preset"
      ? await setGuildBotAvatar(guildId, avatar ? `data:image/png;base64,${avatar.toString("base64")}` : null)
      : null;
  if (source.kind === "preset" && avatarResult?.success) {
    await personaRepository.markServerMainAvatarSynced(guildId);
  }
  return {
    personaId,
    skippedTriggers,
    identitySync: { nicknameUpdated: nicknameResult.success, avatarUpdated: avatarResult?.success ?? true },
  };
}
