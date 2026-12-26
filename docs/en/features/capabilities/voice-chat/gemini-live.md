---
title: "Gemini Live"
sidebar:
  order: 3
aiGenerated: true
---

Gemini Live is a one-on-one call where Gemini hears your voice directly and answers aloud as the
persona you choose, with no separate transcription or speech model. It needs a Google key with access to
Gemini Live 1.

## Start a Live call
<!-- anchor: start-a-live-call -->

1. Enable Google as your personal text provider to use your own Gemini key. A server Google key can
   pay instead when the server and your personal settings allow it.
2. Check `Voice Message and Voice Chat` and give the bot the permissions from
   [setup](/features/capabilities/voice-chat/setup/#set-up-the-server).
3. Join a voice channel by yourself and run `/voice join mode:Live`. Choose an Alter from the
   `persona` list or leave it blank for the main persona. Wait for the listening notice before you speak.

Pick the persona's voice under `/config` > `Persona` > `Voice` > `Live voice`, or leave it blank for
Google's default. You can interrupt a reply or type with `/voice say`. The call ends when you run
`/voice leave`, leave the room, or someone else joins.

When the server pays for the call, its chat cooldown applies. If you start speaking during
the cooldown, the call stays open, but Gemini won't hear that turn. Check the voice channel's
chat for the retry time, then pause and repeat what you said. With `/voice say`, only you
see the warning.

## What Gemini knows
<!-- anchor: what-gemini-knows -->

Gemini follows the persona's sample dialogues and knows the persona's server memories and your eligible
personal memories. All of these count toward the cost of every turn. Keep your favorite sample
dialogues near the top, since only the first 8,000 characters fit. Run `/voice refresh` to load
edits or memories saved during the call.

With tools enabled, Gemini can search the web, read a page, set a reminder, read or post in a
Discord channel, or hang up. After it reads a private channel, run `/voice refresh` before asking it
to post somewhere else.

With `Speech Transcripts` on, your words and the part of each reply you heard appear in the room's
chat. TomoriBot can save long-term memories from the call when its voice text model is paid the
same way as Live, such as with your own keys for both.
