import { readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { parseFile } from "music-metadata";
import manifest from "../../assets.manifest.json";
import { MAX_VOICE_DESIGN_PROMPT_LENGTH } from "../../src/constants/speech";
import { personaSections } from "../../src/db/seed/catalog/personas";
import { validateNaiPresets } from "../../src/db/seed/catalog/naiSeed";
import { validatePersonas } from "../../src/db/seed/catalog/personaSeed";
import { validateModelDriftReview, validateModels } from "../../src/db/seed/catalog/modelSeed";
import { validateSystemPrompts } from "../../src/db/seed/catalog/systemPromptSeed";

function validateStartupSeedOrder(): string[] {
  const errors: string[] = [];
  const initializeDatabaseSource = readFileSync(
    new URL("../../src/utils/db/initializeDatabase.ts", import.meta.url),
    "utf8",
  );
  const runtimeDatabaseSource = readFileSync(new URL("../../src/init/database.ts", import.meta.url), "utf8");
  const expectedCalls = [
    "await seedModelsFromCatalog(client);",
    "await seedPersonasFromCatalog(client);",
    "await seedSystemPromptsFromCatalog(client);",
    "await seedNaiPresetsFromCatalog(client);",
  ];

  let previousIndex = -1;
  for (const call of expectedCalls) {
    const index = initializeDatabaseSource.indexOf(call);
    if (index === -1) {
      errors.push(`initializeDatabase: missing startup seed call ${call}`);
      continue;
    }
    if (index < previousIndex) {
      errors.push("initializeDatabase: startup seed calls must run models → personas → system prompts → NAI presets");
      break;
    }
    previousIndex = index;
  }

  const spriteIndex = runtimeDatabaseSource.indexOf("seedPersonaSpritesFromCatalog(client)");
  const avatarIndex = runtimeDatabaseSource.indexOf("seedPersonaAvatarsFromCatalog(client)");
  if (spriteIndex === -1 || avatarIndex === -1 || avatarIndex < spriteIndex) {
    errors.push("Runtime preset sprite seed must run before the preset avatar seed");
  }

  if (initializeDatabaseSource.includes("executeSqlDirectory(")) {
    errors.push(
      "initializeDatabase: SQL seed-directory loading should stay removed; seed catalogs own startup seeding",
    );
  }

  return errors;
}

// Sprite names must be unique per persona (case-insensitive) because they collapse to a unique sprite_key in the DB
// at seed time.
function validatePresetSprites(): string[] {
  const errors: string[] = [];
  for (const section of personaSections) {
    for (const persona of section.rows) {
      if (!persona.sprites) {
        continue;
      }
      const seenNames = new Set<string>();
      for (const sprite of persona.sprites) {
        const trimmedName = sprite.name?.trim() ?? "";
        if (trimmedName.length === 0 || trimmedName.length > 64) {
          errors.push(`preset_sprites/${persona.name}: invalid sprite name "${sprite.name}" (1-64 chars)`);
        }
        const nameKey = trimmedName.toLowerCase();
        if (seenNames.has(nameKey)) {
          errors.push(`preset_sprites/${persona.name}: duplicate sprite name "${sprite.name}"`);
        }
        seenNames.add(nameKey);
        if (!sprite.file?.trim()) {
          errors.push(`preset_sprites/${persona.name}/${sprite.name}: missing image file`);
        }
      }
    }
  }
  return errors;
}

// A reference beside the avatar would be picked up as the avatar, because the avatar seed takes the first image in
// avatarPath.
function validatePresetCharacterReferences(): string[] {
  return personaSections.flatMap((section) =>
    section.rows
      .filter((persona) => persona.characterReference !== undefined && !persona.characterReference.includes("/"))
      .map((persona) => `persona_presets/${persona.name}: characterReference must sit in a subfolder of avatarPath`),
  );
}

// The picker lists one language per NSFW side, so a lineage without a language that side uses vanishes for its locale.
function validatePresetLanguageCoverage(): string[] {
  const personas = personaSections.flatMap((section) => section.rows);
  const errors: string[] = [];
  for (const nsfw of [false, true]) {
    const side = personas.filter((persona) => (persona.isNsfw ?? false) === nsfw);
    const languages = new Set(side.map((persona) => persona.language));
    for (const lineageId of new Set(side.map((persona) => persona.lineageId))) {
      const variants = side.filter((persona) => persona.lineageId === lineageId);
      const missing = [...languages].filter((language) => !variants.some((persona) => persona.language === language));
      if (missing.length > 0) {
        errors.push(`persona_presets/${variants[0]?.name}: lineage ${lineageId} has no ${missing.join(", ")} variant`);
      }
    }
  }
  return errors;
}

function validatePresetMedia(): string[] {
  const paths = new Set(Object.keys(manifest.personas.files).map((name) => `${manifest.personas.target}/${name}`));
  const avatars = new Set(
    [...paths].map((path) => posix.dirname(path)).filter((dir) => posix.dirname(dir) === manifest.personas.target),
  );
  const missing = new Set<string>();
  for (const { rows } of personaSections) {
    for (const persona of rows) {
      if (!avatars.has(persona.avatarPath)) missing.add(persona.avatarPath);
      const files = persona.sprites?.map((sprite) => sprite.file) ?? [];
      if (persona.characterReference) files.push(persona.characterReference);
      if (persona.ttsVoice) files.push(persona.ttsVoice.reference.file);
      for (const file of files) {
        const path = `${persona.avatarPath}/${file}`;
        if (!paths.has(path)) missing.add(path);
      }
    }
  }
  return Array.from(missing, (path) => `Missing preset media in assets.manifest.json for ${path}`);
}

async function validatePresetTtsVoices(): Promise<string[]> {
  const errors: string[] = [];
  for (const persona of personaSections.flatMap((section) => section.rows)) {
    if (!persona.ttsVoice) continue;
    const { designPrompt, reference } = persona.ttsVoice;
    const label = `persona_presets/${persona.name}: TTS voice`;
    if (!designPrompt.trim() || designPrompt.length > MAX_VOICE_DESIGN_PROMPT_LENGTH) {
      errors.push(`${label} design prompt must have 1-${MAX_VOICE_DESIGN_PROMPT_LENGTH} characters`);
    }
    if (!reference.transcript.trim()) {
      errors.push(`${label} reference needs a transcript`);
    }
    if (!reference.name.trim()) {
      errors.push(`${label} reference needs a display name`);
    }
    const stem = `voice/${persona.language}`;
    if (reference.file !== `${stem}.wav` && reference.file !== `${stem}.flac`) {
      errors.push(`${label} reference file must be ${stem}.wav or ${stem}.flac`);
      continue;
    }
    const file = join(persona.avatarPath, reference.file);
    try {
      const { format } = await parseFile(file);
      const flac = reference.file.endsWith(".flac");
      if (
        format.container !== (flac ? "FLAC" : "WAVE") ||
        format.codec !== (flac ? "FLAC" : "PCM") ||
        format.numberOfChannels !== 1 ||
        format.bitsPerSample !== 16 ||
        !format.sampleRate ||
        format.sampleRate < 16_000 ||
        !format.duration
      ) {
        errors.push(`${label} reference must contain mono 16-bit PCM WAV or FLAC audio at 16 kHz or higher: ${file}`);
      }
    } catch {
      errors.push(`${label} reference could not be read: ${file}`);
    }
  }
  return errors;
}

// CI defers drift review to its last step so a drift PR still runs lifecycle and tests first.
const deferDriftReview = process.argv.includes("--defer-drift-review");

const violations = [
  ...validateModels(),
  ...(deferDriftReview ? [] : validateModelDriftReview()),
  ...validatePersonas(),
  ...validatePresetSprites(),
  ...validatePresetCharacterReferences(),
  ...validatePresetLanguageCoverage(),
  ...validatePresetMedia(),
  ...(await validatePresetTtsVoices()),
  ...validateSystemPrompts(),
  ...validateNaiPresets(),
  ...validateStartupSeedOrder(),
];

if (violations.length > 0) {
  console.error("[check-seed-catalogs] seed catalog invariant violations:");
  for (const v of violations) console.error(`  - ${v}`);
  process.exit(1);
}
console.log("[check-seed-catalogs] seed catalogs OK");
