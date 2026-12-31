---
title: "Multiple Personas"
# Keyword-rich <title> targeting "AI companion Discord" queries; replaces
# Starlight's default "{title} | TomoriBot" for this page only. H1 and sidebar
# keep the plain title. The homepage title bets on "AI agent" + "roleplay";
# this page carries the "companion" keyword instead.
head:
  - tag: title
    content: "TomoriBot | AI Companions & Personas for Your Discord Server"
# Hand-written search snippet; overrides the auto-derived description from
# routeData.ts middleware.
description: "Run multiple AI companions in one Discord server. Custom personas with their own avatars, triggers, and speaking styles."
sidebar:
  order: 2
---


TomoriBot's personality lives in a persona: her name, avatar, traits, speaking style,
and behavior. You can run multiple personas at once, each as a distinct character with
its own trigger words and webhook avatar. For
facts and memories that each persona can hold, see [Memory](/features/knowledge/memory/long-term-memory/).

## Persona Management
- `/config` > Persona: configure existing personas
- `/persona create`: build a custom persona from scratch.
- `/persona generate`: have the AI generate a persona from a prompt and an image (requires
  a provider that supports structured output). You can also provide an existing TomoriBot
  preset or SillyTavern card (see [SillyTavern Support](/features/integrations/sillytavern-support/)).
- `/persona default`: switch to one of the built-in default characters.
- `/persona export`: back up or share persona files.
- `/persona import`: import a shared character card (Sillytavern, etc.) or a TomoriBot card as a Main persona or an Alter persona.
- `/persona replace` lets a server administrator change a character while keeping its memories,
  main or alter role, and channel assignments. Choose a built-in character or upload an SFW PNG or
  JSON card. Export the old character first if you want to keep its settings and sprites.
  A JSON card keeps the current avatar.
- `/persona remove`: delete an alter persona.

When replacing a character, the lorebook stays as it is unless you choose **Import** or **Clear**.
Import reads the entries in the card. An empty list clears the book. Review the confirmation
carefully because personas with the same memory lineage on that server share the book.

### Moving a persona to another server

To keep a custom persona's memory identity, run `/persona export` in the original server and
import the new TomoriBot file on the same bot. Choose to preserve memories during import.
An older card without proof of its identity starts fresh in a server that hasn't used it before.

The file contains no personal memories. Anyone you share it with can use it to bring back the
same persona, which can recall its personal memories of people who chat with it in either server.
Server memories stay in their original server.

### Main and alter personas

By default, a server can have 50 personas, including the main persona and up to 49 alters.
Hosts can change the limit with `MAX_PERSONAS_PER_SERVER`. At the limit, you can still replace
the main persona. To add another alter, remove one with `/persona remove` first.

The **Main** persona is the bot's face in the server: the name and avatar in the member list, and the persona that answers when someone @mentions the bot directly. **Alter** personas let multiple characters coexist in one server:

- Each alter has its own personality, trigger words, and webhook avatar, so different
  characters post under their own name and image in the same channel.
- A new alter needs at least one trigger word that no other persona uses. If all of its
  trigger words are taken, the bot refuses to add it and names the persona that already
  uses each one. Add a new word with the `triggers` option of `/persona default` or
  `/persona import`.
- Multiple alters can reply to a single message, up to the limit set in
  `/config` > Behavior > Trigger Behavior.
- Replying directly to a webhook message continues the conversation with that specific persona.

### Choosing speakers for a scene

In `/generate scene`, choose two different personas with `persona_1` and `persona_2`.
Use `persona_3` for a third speaker. Type a name to search the personas you can use in
that channel. In the form, set the number of rounds and add any instructions. Each round
follows the order you chose.

## Shaping Personality

Fine-tune how a persona looks, talks, and behaves through `/config`. In servers, this requires
`Manage Server`, including viewing or editing attributes and sample dialogues. DM owners can
configure their own persona.

### Attributes
<!-- anchor: attributes -->

Open `/config` > Persona > Identity & Personality to define personality traits or physical
details (such as `friendly`, `red hair`, or `ends sentences with *Nya~*`).

:::tip
When you add or edit an attribute, check `Public attribute` under `Visibility` so other personas can
see that detail when they share a conversation. Keep secrets private, and mark details other
characters would notice, such as appearance or mannerisms, as public.
:::

### Sample Dialogues
<!-- anchor: sample-dialogues -->

Open `/config` > Persona > Identity & Personality to teach her speaking style by example.
Use name macros to refer to the person who triggered the reply or to the active persona.
See [Prompt Macros](/features/prompt-macros/#names).

```text
{user}: What's your favorite hobby?
{bot}: Fufu~ I like knitting tiny clothes for tiny plushies~♥
```

Tips for effective sample dialogues:

- Write natural exchanges that show rather than tell.
- Demonstrate the tone and vocabulary you want her to use.
- Add variety across several examples so she generalizes well.

### Name and Avatar

Open `/config` > Persona > Identity & Personality to set what she calls herself and upload
her profile picture.

### Naming Habits

Server managers can open `/config` > Persona > Naming Habits to set how a persona addresses
members:

- Configure separate masculine, feminine, and neutral prefixes, suffixes, and address terms.
- Different personas can address the same user with different titles (such as one calling
  them "Captain" and another calling them "Senpai").
- Personal overrides follow each user across servers; see
  [Personalization](/features/knowledge/personalization/).

## Sprites (emotion avatars)
<!-- anchor: sprites-emotion-avatars -->

Sprites are alternate avatars a persona switches to during conversation to reflect emotions
(such as `happy`, `mad`, or `embarrassed`).

When replying, she picks the sprite matching her emotion. To use one, she starts the reply
line with `PersonaName (label):`, and Discord delivers that message with the matching sprite
avatar. If no sprite fits, she replies with her default avatar.

Manage sprites in `/config` > Persona > Sprites (requires Manage Server):

- **Add or replace**: select the persona, provide a label, upload an image (PNG, JPG, or GIF),
  and optionally write usage instructions describing when to display it.
- **Edit**: update an existing sprite's label, image, or instructions.
- **Delete**: remove sprites you no longer want.
- **Export and import**: share or back up the persona's complete sprite pack. Large packs export as several ZIP files; import each file to restore the full pack. If one sprite cannot fit, replace it with a smaller image before exporting.

The `Save as Identity` toggle displays the message author as `Label (Persona)` in Discord,
useful for characters with multiple forms.

## Per-channel persona picks

To choose which persona replies to you in a specific channel without changing server-wide
settings, use Personal Spotlight; see
[Personalization](/features/knowledge/personalization/#personal-spotlight).
