---
title: "SillyTavern Support"
# Keyword-rich <title> targeting "SillyTavern character cards in Discord"
# queries; replaces Starlight's default for this page only. H1 and sidebar
# keep the plain title.
head:
  - tag: title
    content: "TomoriBot | Use SillyTavern Character Cards in Discord"
# Hand-written search snippet; overrides the auto-derived description from
# routeData.ts middleware.
description: "Import SillyTavern character cards and prompt presets into Discord with TomoriBot. Bring your existing characters to your server."
sidebar:
  order: 2
aiGenerated: true
---

TomoriBot can import assets from [SillyTavern](https://github.com/SillyTavern/SillyTavern):
Prompt Manager presets (which control prompt structure), character cards (the character definition),
and lorebooks (embedded Character Books or standalone world info files).
If you have never used SillyTavern, you can safely skip this page.

## Character card import

Bring an existing SillyTavern character into Discord with `/persona import`, which converts the
card automatically. To create a fresh persona inspired by the character instead, pass the card to
`/persona generate`.

| Format | Recognized by |
|---|---|
| PNG card | Embedded `chara` or `char` metadata |
| v2-style JSON | Root-level `name`, `description`, `first_mes` |
| v3 JSON | `spec: "chara_card_v3"` with a nested `data` object |
| `.charx` (Character Card V3 package) | A ZIP with `card.json`. Bundled icons, sprites, audio, and video are skipped; add an avatar in `/config` > Persona > Identity & Personality and sprites in `/config` > Persona > Sprites |

| Imported field | Default limit |
|---|---|
| Each text field | 5,000 characters |
| Attributes | 200 |
| Sample dialogues | 100 per side |
| Trigger words | 100 |

For field mapping and conversion, see the
[card-support architecture](/architecture/integrations/sillytavern/card-support/).

:::tip
A card's Character Book becomes that persona's [lorebook](/features/knowledge/memory/lorebooks/). Disabled entries stay disabled. Re-importing the card replaces the persona's whole lorebook, including entries you added yourself.
:::

## Character card export

Use `/persona export` and choose an `output_format`:

| Format | Opens in | Includes |
|---|---|---|
| `SillyTavern-compatible PNG` | SillyTavern | Avatar, personality, sample dialogues, persona prompt, and persona lorebook. No triggers, nudges, voice settings, or lorebook channel limits |
| `TomoriBot Card`, `Raw JSON` | TomoriBot | All TomoriBot persona settings |
| `TomoriBot Bundle` (ZIP) | TomoriBot | Persona settings plus sprites, character reference media, and assigned voice reference audio |

The SillyTavern card has no opening greeting, so add one in SillyTavern before starting a chat.

## Prompt Presets
<!-- anchor: prompt-presets -->

A SillyTavern Prompt Manager preset controls the order and layout of the prompt sent to the
model. Open `/config` > Plugins > SillyTavern Presets to import presets, toggle individual
nodes, switch active presets, or restore default formatting.

:::tip
Importing a preset with a name that already exists replaces that preset, including the nodes you had toggled on or off, and activates the new one. Give each variant a different name if you want to keep both.
:::

### What a preset controls

- Prompt ordering and marker placement
- Custom prompt nodes
- Post-history and depth-injection nodes
- Initial enabled state for imported nodes

### What a preset does not replace

A preset structures prompt layout; it does not replace the text sources that fill it:

- System instructions and persona fields: `/config` > Behavior > General Behavior,
  `/config` > Persona > Advanced, and `/config` > Persona > Identity & Personality.
- Live chat history, retrieved document context, and activated lorebook entries.
- Automatic context: server memories, emoji and sticker data, participant lists, and
  short-term memories.

### How native blocks map

| Native block | Filled from |
|---|---|
| `main` | The channel prompt override, when configured |
| `charDescription` | `/config` > Persona > Advanced |
| `charPersonality`, `dialogueExamples` | `/config` > Persona > Identity & Personality |
| `chatHistory` | Live channel message history |
| `worldInfoBefore`, `worldInfoAfter` | Lorebook entries for that placement, then retrieved document context |

### System prompt rule

An active imported preset fully controls the system prompt. TomoriBot's built-in prompt and your
custom prompt from `/config` > Behavior > General Behavior are not sent, and the system prompt
buttons there are locked. Your custom prompt returns when you turn the preset off.

### Preset macros
<!-- anchor: preset-macros -->

Use [preset macros](/features/prompt-macros/#sillytavern-preset-macros) to insert
persona details, the latest user message, or server time into a preset node.

### Conditional instructions
<!-- anchor: conditional-instructions -->

Use [preset conditionals](/features/prompt-macros/#preset-conditionals) to choose
instructions based on a value, such as whether the persona has a description.

### Compatibility Notes

- Nodes disabled in `prompt_order` remain inactive until enabled in `/config` > Plugins > SillyTavern Presets. Empty and comment-only nodes are never sent.
- Marker order is literal: placing `chatHistory` ahead of `dialogueExamples` places chat history first. World info markers position Always On lore; activated lore, retrieved documents, presence, and the clock stay near the latest four speaker turns. Fresh or cross-channel short-term memory also stays near those messages, or closer if configured.
- Post-history injections merge into existing conversation history rather than sending as standalone messages.
- Regex post-processing, preset-defined sampling parameters (temperature, top-p), and layered presets are not supported. Legacy text-completion presets import with ST-only blocks dropped.

In `/help`, choose `Plugins`, then `SillyTavern Presets`, for the Discord guide. For internal
preset processing, see the
[preset-system architecture](/architecture/integrations/sillytavern/preset-system/).
