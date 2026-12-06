---
title: "Voice: TTS & STT"
sidebar:
  order: 3
---

TomoriBot can send voice replies with text-to-speech (TTS) and understand audio messages through
speech-to-text (STT). Choose speech providers in `/providers` or configure your own Google,
OpenRouter, or ElevenLabs speech models in `/personal providers`.

## Text-to-speech
<!-- anchor: text-to-speech -->

Ask a persona to send a voice message or use `/generate voice-message`. Enable voice messages under
`/config` > `Permissions` and configure the persona's voice under `/config` > `Persona` > `Voice`.
A persona sends at most one voice message per reply.

There are two TTS types:

- **Voice design** creates a voice from a written description, such as "a warm, soft-spoken voice."
- **Voice clone** uses a reference recording to create a voice that resembles the sample.

Each type needs a compatible model. Save a description or assign a reference on the persona's Voice
page, where you can also choose which type to prefer. If the preferred option is unavailable,
TomoriBot can use the other saved option. Descriptions are included in exported persona cards; voice
reference assignments are not.

:::tip
Use `voice_design` or `voice_sample` on `/generate voice-message` to try a voice for one message
without changing the persona's saved voice.
:::

### Providers and models

Google supports voice design, OpenRouter offers voice design and cloning models, and ElevenLabs
offers cloning models. Configure models under `/config` > `Models` > `Switch Models`, or choose
personal models under `/personal config`. Personal model failures may use the server's model if server fallback is enabled.
An explicitly selected one-off model does not fall back to another model.

ElevenLabs offers cloud voices and transcription. Add its key through `/providers` and assign a
voice to each persona. Adding the key selects `eleven_v4` for Voice Clone. You can switch to
`eleven_v4_turbo` (faster, half the credits per character), `eleven_v3`, or
`eleven_multilingual_v2` (for voices tuned before v3). The v3 and v4 models act out bracket cues
such as `[whispers]`; `eleven_multilingual_v2` removes them before speaking. You can also add a key
in `/personal providers` and choose ElevenLabs models in `/personal config`. A persona voice from
another account uses the server key if server fallback is enabled. When you switch to another Clone model, personas can
still use their ElevenLabs voice if the selected models cannot speak their sample or description.
Remove the ElevenLabs key in `/providers` to stop those requests on the server account.

ElevenLabs can also speak a persona's saved voice sample. Assign the sample from the voice library
and select ElevenLabs for Clone. The first request creates a voice in the account whose key is in
use. This needs Instant Voice Cloning and a free voice slot. Personas that share a sample reuse
the same clone on that account. The account owner can download the clip from ElevenLabs.

To bring an existing Instant Voice Clone into TomoriBot, select an ElevenLabs model for Voice Clone
in `/config` > `Models` > `Switch Models`. Then open `TTS Parameters & Voices` and select
`Import from ElevenLabs`. The workspace's ElevenLabs account must own the clone. The import joins
its uploaded clips into one library sample.
Assign that sample to a persona to use it with another Clone model.

For local voice cloning and voice design, see the
[Text-to-Speech guides](/self-hosting/local-endpoints/text-to-speech/). Local cloning requires a
reference sample. Choose **+ Add Sample** in the voice list under `/config` > `Persona` > `Voice` to
upload one and give it to that persona in one step, or manage the whole library under `/config` >
`Models` > `TTS Parameters & Voices`.

## Speech-to-text
<!-- anchor: speech-to-text -->

A transcription model turns audio attachments into text TomoriBot can use in conversation. Choose it
separately from TTS under `/config` > `Models` > `Switch Models` by picking a provider, then a model.
Choose `- No Model` to stop transcription on the server's key. Google, Vertex AI, OpenRouter, and
ElevenLabs offer hosted transcription models, and adding one of their keys picks its default model when nothing
else transcribes yet. OpenRouter lists many transcription models; register any of them by its model
ID in `/providers`. ElevenLabs offers `scribe_v3` (the default) and the older `scribe_v2`. Custom
transcription endpoints are server-only. For local options, see the
[Speech-to-Text guides](/self-hosting/local-endpoints/speech-to-text/).

You can also pick a personal transcription model under `/personal config`. Your own voice messages
then use your key first and fall back to the server's model if server fallback is enabled. Hosted
transcription is billed by the provider for every voice message it transcribes.

Transcripts are off by default, and the text still reaches the conversation context. Enable
`Speech Transcripts` under `/config` > `Behavior` > `Notice Behavior` to post them in chat. While
they are off, TomoriBot remembers each transcript for two hours, so a voice message still in recent
chat after that, or after a restart, is transcribed and billed again.
