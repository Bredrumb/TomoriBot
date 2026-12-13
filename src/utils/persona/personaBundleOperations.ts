import { randomUUID } from "node:crypto";
import type { PersonaSpriteRow, TomoriState } from "@/types/db/schema";
import type { PresetExport } from "@/types/preset/presetExport";
import { MAX_LINK_CUSTOM_EXPRESSIONS_PER_SERVER } from "@/constants/expressionLimits";
import { personaRepository, personaSpriteRepository, serverRepository } from "@/utils/db/repositories";
import { ExpressionWriteError } from "@/utils/db/repositories/ServerRepository";
import {
  loadVoiceSampleById,
  insertVoiceSample,
  updateVoiceSamplePath,
  deleteVoiceSample,
} from "@/utils/db/repositories/SpeechRepository";
import { log } from "@/utils/misc/logger";
import { memoryGuard } from "@/utils/security/rateLimiter";
import {
  loadStoredPersonaAvatarBuffer,
  uploadPersonaSpriteToStorage,
  deletePersonaSpriteFromStorage,
  isSharedPresetAssetReference,
} from "@/utils/storage/avatarStorage";
import { loadCharRefAsBase64, uploadCharRef, deleteCharRef } from "@/utils/storage/charrefStorage";
import {
  loadStoredVoiceSampleBuffer,
  storeVoiceSample,
  deleteStoredVoiceSample,
} from "@/utils/storage/voiceSampleStorage";
import { prepareLinkExpressionMedia } from "@/utils/storage/expressionMedia";
import {
  buildPersonaBundle,
  type PersonaBundle,
  type PersonaBundleExpression,
  type PersonaBundleVoice,
} from "@/utils/persona/personaBundleArchive";
import type { SpriteArchiveBuildEntry } from "@/utils/persona/spriteArchive";
import { normalizeStickerNameForLoose } from "@/utils/text/stickerNames";

const EXPRESSION_NAME_MAX = 100;

export async function exportPersonaBundle(input: {
  persona: TomoriState;
  preset: PresetExport;
  avatar: Buffer;
}): Promise<Buffer> {
  const personaId = input.persona.persona_id;
  if (!personaId || memoryGuard.checkMemory().status === "critical") throw new Error("Bundle export is unavailable");
  const sprites: SpriteArchiveBuildEntry[] = [];
  for (const sprite of await personaSpriteRepository.listForPersona(personaId)) {
    const buffer = await loadStoredPersonaAvatarBuffer(sprite.avatar_url);
    if (!buffer) throw new Error("Bundle sprite could not be loaded");
    sprites.push({ sprite, pngBuffer: buffer });
  }
  let characterReference: Buffer | null = null;
  if (input.persona.char_ref_url) {
    const base64 = await loadCharRefAsBase64(input.persona.char_ref_url, "personas", personaId);
    if (!base64) throw new Error("Bundle character reference could not be loaded");
    characterReference = Buffer.from(base64, "base64");
  }
  let voice: PersonaBundleVoice | null = null;
  if (input.persona.speech_voice_sample_id) {
    const sample = await loadVoiceSampleById(input.persona.speech_voice_sample_id);
    if (!sample || sample.server_id !== input.persona.server_id) throw new Error("Bundle voice sample is unavailable");
    const buffer = await loadStoredVoiceSampleBuffer(sample.file_path);
    if (!buffer) throw new Error("Bundle voice sample could not be loaded");
    voice = { name: sample.name, ref_text: sample.ref_text ?? null, durationMs: sample.duration_ms, buffer };
  }
  const customExpressions = (await serverRepository.loadCustomExpressions(input.persona.server_id))
    .flatMap((row) =>
      row.delivery_kind === "link" && row.restricted && row.original_link && row.persona_ids.includes(personaId)
        ? [{ name: row.name, description: row.description, emotion_key: row.emotion_key, link: row.original_link }]
        : [],
    )
    // The manifest caps imported links, so export only the oldest links up to that limit.
    .slice(0, MAX_LINK_CUSTOM_EXPRESSIONS_PER_SERVER);
  return await buildPersonaBundle({
    preset: input.preset,
    avatar: input.avatar,
    sprites,
    characterReference,
    voice,
    customExpressions,
  });
}

function suffixedExpressionName(name: string, attempt: number): string {
  if (attempt === 1) return name;
  const suffix = ` ${attempt}`;
  let base = "";
  for (const character of name) {
    if (base.length + character.length + suffix.length > EXPRESSION_NAME_MAX) break;
    base += character;
  }
  return `${base.trimEnd()}${suffix}`;
}

export async function restorePersonaBundleExpressions(input: {
  persona: TomoriState;
  expressions: PersonaBundleExpression[];
  nativeStickerNames: string[];
}): Promise<{ restored: number; skipped: number }> {
  const personaId = input.persona.persona_id;
  const serverId = input.persona.server_id;
  if (!personaId) return { restored: 0, skipped: input.expressions.length };
  const existing = await serverRepository.loadCustomExpressions(serverId);
  const byLink = new Map<string, { id: string; revision: number; restricted: boolean; personaIds: number[] }>();
  for (const row of existing) {
    if (row.delivery_kind === "link" && row.original_link) {
      byLink.set(row.original_link, {
        id: row.custom_expression_id,
        revision: row.revision,
        restricted: row.restricted,
        personaIds: row.persona_ids,
      });
    }
  }
  const takenNames = new Set([
    ...existing.map((row) => row.name_key),
    ...input.nativeStickerNames.map(normalizeStickerNameForLoose),
  ]);
  let restored = 0;
  let linkLimitReached = false;
  for (const expression of input.expressions) {
    try {
      const media = await prepareLinkExpressionMedia(expression.link);
      const link = media.original_link;
      const match = byLink.get(link);
      if (match) {
        if (match.restricted && !match.personaIds.includes(personaId)) {
          await serverRepository.setCustomExpressionPersona(serverId, match.id, match.revision, personaId, true);
          byLink.set(link, { ...match, revision: match.revision + 1, personaIds: [...match.personaIds, personaId] });
        }
        restored++;
        continue;
      }
      if (linkLimitReached) continue;
      const id = randomUUID();
      for (let attempt = 1; attempt <= takenNames.size + 1; attempt++) {
        const name = suffixedExpressionName(expression.name, attempt);
        const nameKey = normalizeStickerNameForLoose(name);
        if (takenNames.has(nameKey)) continue;
        takenNames.add(nameKey);
        try {
          await serverRepository.saveCustomExpression(serverId, id, null, {
            name,
            description: expression.description,
            emotion_key: expression.emotion_key,
            media,
            nativeStickerNames: input.nativeStickerNames,
            allowedPersonaId: personaId,
          });
        } catch (error) {
          if (error instanceof ExpressionWriteError && error.code === "collision") continue;
          throw error;
        }
        byLink.set(link, { id, revision: 1, restricted: true, personaIds: [personaId] });
        restored++;
        break;
      }
    } catch (error) {
      if (error instanceof ExpressionWriteError && error.code === "link_limit") {
        linkLimitReached = true;
        continue;
      }
      log.warn("Persona bundle custom expression was skipped", error, { personaId, serverId });
    }
  }
  return { restored, skipped: input.expressions.length - restored };
}

export async function restorePersonaBundleAssets(input: {
  persona: TomoriState;
  serverDiscId: string;
  bundle: PersonaBundle;
  previousSprites?: PersonaSpriteRow[];
  previousCharRef?: string | null;
}): Promise<boolean> {
  const personaId = input.persona.persona_id;
  if (!personaId) return false;
  const uploadedSprites: string[] = [];
  let charRefUrl: string | null = null;
  let sampleId: number | null = null;
  let samplePath: string | null = null;
  let samplePathPublished = false;
  try {
    const previousSprites = input.previousSprites ?? (await personaSpriteRepository.listForPersona(personaId));
    const sprites: Parameters<typeof personaRepository.replaceBundleAssets>[0]["sprites"] = [];
    for (const entry of input.bundle.sprites) {
      const reference = await uploadPersonaSpriteToStorage({
        personaId,
        serverDiscId: input.serverDiscId,
        label: entry.meta.sprite_key,
        buffer: entry.pngBuffer,
      });
      if (!reference) throw new Error("Bundle sprite upload failed");
      uploadedSprites.push(reference);
      sprites.push({ ...entry.meta, avatar_url: reference });
    }
    if (input.bundle.characterReference) {
      charRefUrl = await uploadCharRef({
        entityType: "personas",
        entityId: personaId,
        buffer: input.bundle.characterReference,
      });
      if (!charRefUrl) throw new Error("Bundle character reference upload failed");
    }
    if (input.bundle.voice) {
      const voice = input.bundle.voice;
      sampleId = await insertVoiceSample(input.persona.server_id, voice.name, voice.ref_text, voice.durationMs);
      if (!sampleId) throw new Error("Bundle voice sample insert failed");
      samplePath = await storeVoiceSample({ serverId: input.persona.server_id, sampleId, buffer: voice.buffer });
      if (!samplePath) throw new Error("Bundle voice sample upload failed");
      await updateVoiceSamplePath(sampleId, samplePath);
      samplePathPublished = true;
    }
    const saved = await personaRepository.replaceBundleAssets({
      personaId,
      serverDiscId: input.serverDiscId,
      sprites,
      charRefUrl,
      voice: sampleId && input.bundle.voice ? { sampleId, name: input.bundle.voice.name } : null,
    });
    if (!saved) throw new Error("Bundle asset transaction failed");
    const previousCharRef = input.previousCharRef === undefined ? input.persona.char_ref_url : input.previousCharRef;
    const cleanup = await Promise.allSettled([
      ...previousSprites
        .filter((sprite) => !isSharedPresetAssetReference(sprite.avatar_url))
        .map((sprite) => deletePersonaSpriteFromStorage(sprite.avatar_url)),
      ...(previousCharRef && !isSharedPresetAssetReference(previousCharRef)
        ? [deleteCharRef(previousCharRef, "personas", personaId)]
        : []),
    ]);
    if (cleanup.some((result) => result.status === "rejected" || !result.value)) {
      log.warn("Persona bundle restored with previous sprite storage cleanup failures", undefined, { personaId });
    }
    return true;
  } catch (error) {
    log.error("Persona bundle asset restore failed", error, {
      personaId,
      metadata: { serverDiscId: input.serverDiscId },
    });
    const rowDeletion = sampleId ? deleteVoiceSample(sampleId) : Promise.resolve(false);
    const stagedPath = samplePath;
    const [row, ...cleanup] = await Promise.allSettled([
      rowDeletion,
      ...uploadedSprites.map((reference) => deletePersonaSpriteFromStorage(reference)),
      ...(charRefUrl ? [deleteCharRef(charRefUrl, "personas", personaId)] : []),
      ...(stagedPath
        ? [
            samplePathPublished
              ? rowDeletion.then((hasZonosReferences) => deleteStoredVoiceSample(stagedPath, hasZonosReferences))
              : deleteStoredVoiceSample(stagedPath),
          ]
        : []),
    ]);
    if (row.status === "rejected" || cleanup.some((result) => result.status === "rejected" || result.value === false)) {
      log.warn("Persona bundle staging cleanup was incomplete", row.status === "rejected" ? row.reason : undefined, {
        personaId,
      });
    }
    return false;
  }
}
