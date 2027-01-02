---
title: "Adding a Persona Preset"
sidebar:
  order: 10
aiGenerated: true
---

How to add an official persona preset to the seed catalog. Locale variants of an existing preset are
covered in [Adding a Locale](/contributing/localization/new-locale/).

## Prepare the media

For new or changed images or voice clips, open a PR in [TomoriAssets](https://github.com/Bredrumb/TomoriAssets)
first. Put PNGs in `personas/<name>/`, using one avatar at the top level and subfolders for
sprites and character references. Each PNG can be up to 1 MiB. Run `bun run compress-media`
and `bun run check-media-size` in that repository.

To test before publication, run `bun run setup:assets` in TomoriBot, then copy your media into
`src/db/seed/catalog/personas/<name>/`. Git ignores those copies. Keep your originals in TomoriAssets.
Once a maintainer publishes the bundle, copy its `assets.manifest.json` to the TomoriBot root
and run `bun run setup:assets` again. Include that manifest in the TomoriBot PR. Changes to
prompts, locales or sprite instructions alone need only the TomoriBot PR.

## Steps

1. Create `src/db/seed/catalog/personas/<name>/` with one file per catalog language (`en-US.ts`,
   `ja.ts`, `pt-BR.ts`, `es-419.ts`, `zh-TW.ts`, `vi.ts`, `zh-CN.ts`), each exporting
   `persona: PersonaInput`, and register each in `personas/index.ts`. There is no directory scan.
   Required fields:
   - Use the same `lineageId` in every language variant so they share a `persona_lineage_id`, which
     scopes the persona's memories. The picker shows one language for the whole list and falls back
     to English only when that language has no presets, so a missing variant hides the preset in
     that locale. `bun run check-seed-catalogs` fails until every language is covered.
   - `name`, `desc`, `attributes`, paired `sampleDialoguesIn` / `sampleDialoguesOut`, `language`,
     `avatarPath`, `triggerWords`.
   - By default, only the first attribute is public. To choose which attributes other personas can see,
     set `attributePublicFlags` to one boolean per attribute, in the same order. Use `true` for public
     attributes and `false` for private ones.
   - Add the lineage to `OFFICIAL_LINEAGE_IDS` in `personaSeed.ts`.
   - Optional `isNsfw: true` hides the preset from `/persona default` and `/setup`; the
     age-restricted `/nsfw persona default` lists only NSFW presets. Personas created from it copy the flag, and only
     `/nsfw persona import` accepts a file that carries it.
2. Set `avatarPath` to `src/db/seed/catalog/personas/<name>`. The seeder picks the first image
   alphabetically in this folder.
3. Optionally add sprites under `sprites/` and list them per locale file:

   ```ts
   sprites: [
     { name: "mad", file: "sprites/mad.png", usageInstructions: "Use when angry or annoyed." },
     { name: "shy", file: "sprites/shy.png", isIdentity: false },
   ],
   ```

   `name` becomes the `sprite_key`, `file` is relative to `avatarPath`, `usageInstructions` is prompt
   guidance, and `isIdentity` renders the name as `sprite (Persona)`.
   Optionally add a full-body character reference for reference-based image generation, in every
   locale file: `characterReference: "character-reference/front.png"`. Keep it in a subfolder, because an
   image directly in the folder could become the avatar; `bun run check-seed-catalogs` enforces this.
4. Add the lineage's Natural Nudges defaults to `PRESET_NATURAL_NUDGE_DEFAULTS` in
   `src/db/seed/catalog/personas/naturalNudges.ts`, keyed by `preset_lineage_id`. Every language
   variant shares one entry, and the seeder fails without it. `idleNudges` takes one to a few
   `PersonaAuthoredIdleNudge` definitions (at most 20), each with:
   - `id`: a stable slug of up to 24 letters, digits, `_`, or `-`, unique within the list. Never
     rename it once shipped, because the runtime key and a persona's local on/off choice use it.
   - `category`: `ping_user`, `revive_topic`, `start_topic`, or `play_scene`. Skip the prerequisite the
     category already implies (`CATEGORY_IMPLIED_PREREQUISITES`), and keep `recommended_tools` free of
     a tool a `tool:<name>` prerequisite already requires. The `/config` editor saves them that way.
   - `title`, `brief`, `agenda_hint`: English text shared by every language variant, with `{persona}`, `{target}`, and
     `{partner}` placeholders. Write from the character's attributes and interests, and require a
     `tool:<name>` prerequisite for any brief that needs a tool, such as `tool:image` for a picture or
     `tool:web_search` for current facts.
   - Avoid a Ping User or Play Scene entry unless the brief needs a target or a partner.
   Entries add to the built-in and server nudges and share their frequency and daily limit. Interests
   drive Active Nudges, so idle nudges do not repeat them.
5. Add or edit shared system prompt presets in `src/db/seed/catalog/systemPrompts.ts` if needed.
6. In TomoriAssets, put each voice clip in `personas/<name>/voice/` as `<locale>.wav` or
   `<locale>.flac`. Use mono 16-bit audio at 16 kHz or higher and retain the original sample rate
   where possible. WAV has a 1 MiB limit. Use lossless FLAC for larger clips up to 3 MiB.
   Set `ttsVoice.designPrompt` and the reference's `name`, `file`, and
   `transcript` in the matching locale file.
   Transcribe the final clip and update the transcript if you trim the audio.

## How presets reach servers

Applying a preset through `/setup` or `/persona default` creates a copy-on-write pointer:
`personas.is_pointer = true` with `preset_lineage_id` and `preset_language`. Reads resolve text and
config from the live `persona_presets` row, so seed edits reach every pointer persona after the next
boot.

- **Sprites** upload once to the immutable `presets/` storage prefix into `preset_sprites`, and every
  pointer persona resolves them live. Removing a sprite from the array removes it everywhere.
- **Avatars** upload once to `presets/`, recording `preset_avatar_shared_url` and
  `preset_avatar_hash`. Pointer alters resolve that URL live. A pointer main persona uses the bot's
  guild avatar, which `reconcilePresetMainAvatars` re-uploads per guild when
  `applied_avatar_hash != preset_avatar_hash`.
- **Character references** upload once to `presets/`, recording `preset_char_ref_shared_url`.
  Pointer personas resolve it live; a fork keeps it, and changing the avatar removes it.
- **Gemini Live voices** come from `src/db/seed/catalog/personas/liveVoices.ts`. Choose a prebuilt
  voice in [AI Studio](https://aistudio.google.com/live?model=gemini-live-1) and enter its ID under
  the preset's lineage and language. Omit the entry to use Gemini's default. Pointer personas inherit
  the voice. Forking copies it into `persona_voice_configs`, and resyncing clears the local override.
- The first local content edit, including changing the main avatar in `/config`, turns the pointer into an independent
  copy that keeps `persona_id` and `persona_lineage_id`. Memory writes do not. `/persona default`
  restores the pointer and discards local changes.
- `/persona export` writes a self-contained copy stamped with `preset_lineage_id`. Import re-links to
  the official pointer only when the content exactly matches the seeded preset of that lineage.

## Verify

For dialogue edits alone, read each exchange in context and run `bun run check-seed-catalogs`.
It checks pairing and the neutral address term required by `{user_term}`. Keep example wording
out of tests.

For a new preset, run the following checks.

```bash
bun run check-seed-catalogs   # names, paired dialogues, attributes, sprite files, prompts, nudge defaults
bun run check
bun run lint
bun run test tests/unit/naturalNudges/idleNudges.test.ts
```

Then seed a dev database and check `/setup`, `/persona default`, `/persona export`, and
`/persona import`. Check that a pointer persona shows the seeded values. Edit only its trigger words, then
change the preset's prompt and invalidate the cache. The persona should use the new prompt and keep
your trigger words. Editing an attribute should turn it into an independent copy. Open `/config` >
`Persona` > `Nudges` to see the seeded idle nudges. See
[Persona Presets](/architecture/subsystems/persona-presets/) for the pointer model.
