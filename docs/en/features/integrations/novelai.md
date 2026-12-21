---
title: "NovelAI"
sidebar:
  order: 4
aiGenerated: true
---

NovelAI connects text models (`GLM 4.6`, `Xialong`, `Kayra`, `Erato`) and anime image generation.
You can use NovelAI for both, or pair its image generation with another chat provider.

## Text models and subscription
<!-- anchor: text-models-and-subscription -->

| Model | Notes |
|---|---|
| `GLM 4.6` | Default |
| `Xialong` | Needs Opus. Selecting it checks your saved key, or the key you add next |
| `Erato` | Needs Opus |
| `Kayra` | |

The serving key's subscription sets the context allowance. Server managers can check Opus generation
allowance with `/novelai usage`.

NovelAI's [Chat Format guide](https://docs.novelai.net/en/text/chatformat/) describes the
story-style approach used for `Kayra` and `Erato`; `GLM 4.6` and `Xialong` use separate chat
templates. The filtering and polishing below are TomoriBot's adaptations.

## Sampling presets
<!-- anchor: sampling-presets -->

Switching text models, for the server or for yourself, loads that model's preset and turns on
temperature, top-k, top-p, and min-p with the preset's values.

| Model | Preset |
|---|---|
| `Kayra` | `Carefree-Kayra` |
| `Erato` | `Erato-Shosetsu` |
| `Xialong` | `Default-Xialong` |
| `GLM 4.6` | Its own defaults |

Change presets or samplers in `/config` > `Models` > `Text Samplers & Parameters`. Your edits stay
until you switch models, even if you replace the key.

## Context and settings
<!-- anchor: context-and-settings -->

Omitted settings stay saved in `/config` > `Behavior` > `General Behavior` for other providers.

| Content or setting | NovelAI handling |
|---|---|
| Persona attributes, sample dialogue, conversation, and memories | Kept, including visible personal and short-term memories. Privacy and memory-tag filters still apply. |
| Lorebooks | Kept as entry contents. Always On lore stays with persistent information; activated lore sits above the last four speaker turns. |
| System, persona, and channel prompts; context notes; humanizer rules; conditioning; SillyTavern instructions | Omitted. Xialong uses NovelAI's system prompt. |
| Status, time/channel/server info, documents, and emoji/sticker/sprite inventories | Omitted. |
| Memory-tool nudges | Omitted, including nudges built before a personal override or fallback. |
| ATTG metadata and quality stars | ATTG means Author, Title, Tags, and Genre. Xialong puts metadata first in its persistent information and defaults to 4 stars. Erato uses configured stars; Kayra omits stars. |
| Response prefills | Kept when allowed by the prefill controls. |
| Tools and media | No text-model tool calls or image/video input. Slash commands and separate image-generation commands remain available. |
| Token limits | Counted locally with room reserved for replies. Configured reply length takes priority over preset length and may be reduced to fit. |

Known foreign speaker labels and standalone `---` or `***` lines stop output, even with the shared
speaker-stop setting off. The responding persona's names, aliases, and sprite labels remain allowed.
The local guard preserves code; literal API stops can still match inside generated code.

## Context trimming
<!-- anchor: context-trimming -->

Memories and lore share up to 20% of the context window. Older memories leave first; undated entries
use their source order. Always On lore can also be trimmed. If the prompt still does not fit,
TomoriBot trims it in this order:

| Order | Content removed | Content protected |
|---|---|---|
| 1 | Extra sample dialogue | One available sample exchange |
| 2 | Memories and lore | No minimum |
| 3 | Old conversation history | Up to two recent history exchanges |

Persona attributes, ATTG metadata, and the current turn also stay protected. Generation fails if the
protected context cannot fit. Trimming leaves saved memories, lore, and messages unchanged.

`/tool prompt snapshot` shows the final prompt, token counts, reply cap, and trimming report.

## Text polishing and Discord delivery
<!-- anchor: text-polishing-and-discord-delivery -->

NovelAI models write in the style of their prompt, so TomoriBot tidies the copy of history,
memories, lore, and sample dialogue it sends to them. Saved text, other providers, and grammar are
left alone.

| Tidied | Left as is |
|---|---|
| Sentence and line starts are capitalized, and persona names use their configured casing | Code, URLs, mentions, Discord markup, lists, headings, quotes, tables, and separators |
| Missing final periods are added: `*kisses juno*` becomes `*Kisses Juno.*` | Lines starting with code, URLs, mentions, emoji, or non-Latin letters |
| Memories drop owner labels, IDs, and tag prefixes | Endings with emoji, kaomoji, code, or links get no period |
| Reply references, reactions, and admin notices are removed. Gestures become actions | Literal user text containing `System:` |
| | Response prefills and continuation fragments |

Your humanizer settings still control casing, punctuation, and message splitting in Discord.

## Image generation
<!-- anchor: image-generation -->

Choose NovelAI models under `/config` > `Models` > `Change Usable Image Models`, or under
`/personal config` for your own provider. Generate directly with `/novelai generate image`, or ask in
chat when the text model supports tools.

### References
<!-- anchor: references -->

Tell TomoriBot which parts of a reference to use, for example: draw Mirri from her character sheet
wearing the outfit in the second image of my post. You can also request an avatar.

| Copy from a reference | Models |
|---|---|
| Character or art style (both from one image count as one reference) | V4.5, V5 |
| Outfit | V5 |

- NovelAI [charges 5 extra Anlas per reference image](https://docs.novelai.net/en/image/precisereference/).
- NovelAI blends references of different people into one person, so TomoriBot uses a character
  reference for one person per image and draws everyone else from their descriptions.

### Redraw part of an image
<!-- anchor: redraw-part-of-an-image -->

Name the area and describe what should replace it, without extra reference images. This uses a
server V4 or V4.5 model and sends the source image to Google Gemini to find the area, so the server
needs Google credentials.

### Prompts and text in images
<!-- anchor: prompts-and-text-in-images -->

The `Default + Image Generation Expert` preset writes imageboard-style tags, with short descriptions
for interactions or text placement. In group scenes, shared scenery and camera directions stay
separate from each character's appearance and actions.

For readable speech, ask TomoriBot to include the exact dialogue. It goes in a trailing `Text:`
section, and signs or screens can be described in the scene prompt.

| Model | Text languages |
|---|---|
| V4, V4.5 | English |
| V5 | English, Japanese, Chinese |

Keep requested text short and avoid `no text` among positive tags. Placement and typography,
including vertical Japanese writing, are suggestions rather than guarantees.
