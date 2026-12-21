---
title: "Voice: TTS & STT"
sidebar:
  order: 3
---

TomoriBot can send voice messages and transcribe audio attachments. Text-to-speech (TTS) gives the
persona a voice. Speech-to-text (STT) turns your audio into words the persona can answer. To talk
live in a voice channel, see [Set Up Voice Chat](/features/capabilities/voice-chat/setup/).

## Text-to-speech
<!-- anchor: text-to-speech -->

Ask the persona for a voice message, or use `/generate voice-message`. She sends at most one voice
message per reply.

| To | Go to |
|---|---|
| Allow voice messages | `/config` > `Plugins` > `Available Tools` > `Voice Message and Voice Chat` |
| Set the persona's voice | `/config` > `Persona` > `Voice` |
| Choose the server's TTS models | `/config` > `Models` > `Switch Models` > `TTS (Voice Design)` or `TTS (Voice Clone)` |
| Choose your own TTS models | `/personal config` > `Models` > `Switch Models` |
| Manage voice samples | `/config` > `Models` > `TTS Parameters & Voices` |

:::tip
Use `voice_design` or `voice_sample` on `/generate voice-message` to try a voice for one message
without changing the persona's saved voice.
:::

### Voice types
<!-- anchor: voice-types -->

| Type | Built from | Example |
|---|---|---|
| Voice Design | A written description | "a warm, soft-spoken voice" |
| Voice Clone | A reference recording | A clean clip of one speaker |

Each type needs a compatible model. When a persona has both, TomoriBot tries the recording first. To
prefer the description, set `Prioritize Voice Source` to `Voice Design` under `/config` > `Persona` >
`Voice`. If the recording is unreadable or the clone provider fails, TomoriBot tries the description
once, and providers may charge for both attempts. Choosing a source or model explicitly skips this
retry.

Synced personas with a preset voice can speak as soon as you select a compatible model. After
assigning your own recording, choose the character's preset reference in the voice picker to switch
back. Exported persona cards keep the description and priority but leave out recordings.

### Providers
<!-- anchor: tts-providers -->

| Provider | Voice Design | Voice Clone | Details |
|---|---|---|---|
| Google Gemini, Vertex AI | Yes | No | [Voice & Audio](/features/setup-administration/providers-and-models/#voice-and-audio) |
| OpenRouter | Yes | Yes | [Voice & Audio](/features/setup-administration/providers-and-models/#voice-and-audio) |
| ElevenLabs | No | Yes | [ElevenLabs](/features/setup-administration/providers-and-models/#elevenlabs) |
| Local engines | Some | Yes | [Text-to-Speech guides](/self-hosting/local-endpoints/text-to-speech/) |

If your personal model fails, TomoriBot uses the server's model when server fallback is on. A model
picked for one message never falls back.

## Speech-to-text
<!-- anchor: speech-to-text -->

A transcription model turns audio attachments and voice messages into text the persona can use.

| To | Go to |
|---|---|
| Choose the server's model | `/config` > `Models` > `Switch Models` > `Speech to Text` |
| Stop transcribing on the server's key | Choose `- No Model` in that slot |
| Choose your own model | `/personal config` > `Models` > `Switch Models` > `Speech to Text` |
| Show transcripts in chat | `/config` > `Behavior` > `Notice Behavior` > `Speech Transcripts` |

| Provider | Models |
|---|---|
| Google Gemini, Vertex AI | Gemini transcription models |
| OpenRouter | Any transcription model, added by its model ID in `/providers` |
| ElevenLabs | `scribe_v3` (default), `scribe_v2` |
| Local engines (server only) | [Speech-to-Text guides](/self-hosting/local-endpoints/speech-to-text/) |

Adding a hosted provider's key picks its default model when nothing else transcribes. The provider
bills every voice message it transcribes. Your own model uses your key first and the server's model
if server fallback is on. For transcription during calls, see
[Set Up Voice Chat](/features/capabilities/voice-chat/setup/#choose-speech-models).

`Speech Transcripts` is off by default, and TomoriBot still uses successful transcripts in
conversation. While it is off, a transcript is cached for two hours. If the message is still in
recent chat after that, or after a restart, transcription can be billed again.
