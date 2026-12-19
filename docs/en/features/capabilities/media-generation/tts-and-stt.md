---
title: "Voice: TTS & STT"
sidebar:
  order: 3
---

TomoriBot can talk with you in a server voice channel, send voice messages, and transcribe audio
attachments. Text-to-speech (TTS) gives the persona a voice. Speech-to-text (STT) turns your audio
into words the persona can use to answer.

## Talk in a voice channel
<!-- anchor: talk-in-a-voice-channel -->

TomoriBot can join a voice channel and talk with everyone in it. See
[Set Up Voice Chat](/features/capabilities/voice-chat/setup/) to get started.

## Text-to-speech
<!-- anchor: text-to-speech -->

Ask a persona to send a voice message or use `/generate voice-message`. The `Voice Message and Voice Chat`
permission is under `/config` > `Plugins` > `Available Tools`. Set the persona's voice under
`/config` > `Persona` > `Voice`.
A persona sends at most one voice message per reply.

Synced personas with a preset voice can speak as soon as you select a compatible TTS model.
After assigning a custom reference, choose the character's preset reference in the voice picker
to switch back.

There are two TTS types:

- **Voice design** creates a voice from a written description, such as "a warm, soft-spoken voice."
- **Voice clone** uses a reference recording to create a voice that resembles the sample.

Each type needs a compatible model. When both are available, TomoriBot tries the reference first
by default. To prefer the description, open `/config` > `Persona` > `Voice` > `Prioritize Voice Source`
and choose `Voice Design`. Exported persona cards include the description and priority but leave
out reference recordings.

If the reference is unreadable or the clone provider fails, TomoriBot can try the saved description
once. Providers may charge for both attempts. Choosing a source or model explicitly prevents this
switch.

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

An OpenAI-compatible speech server can supply named voices. Select its registered endpoint in the
`Voice Clone` model slot, then enter the server's voice name under `/config` > `Persona` > `Voice`.

For ZONOS3-Mini, choose `openai-compatible-tts` in `/providers`. TomoriBot detects the server
when you save the connection. You can give the speech model any name.
Choose a reference sample under `/config` > `Persona` > `Voice`. TomoriBot registers the clip
on first use and reuses the speaker for later requests. See the
[ZONOS3-Mini setup guide](/self-hosting/local-endpoints/text-to-speech/zonos3-mini/).
Voice calls stream PCM from ZONOS, and voice messages use WAV.

If your server supports mood controls, enter one mood such as `calm` or `excited` in the delivery field.

[IrodoriTTS](/self-hosting/local-endpoints/text-to-speech/irodoritts/) supports Japanese voice
cloning and Voice Design. With v5 Small, use the Irodori v5 markup setting to keep delivery cues out of captions.

For local voice cloning and voice design, see the
[Text-to-Speech guides](/self-hosting/local-endpoints/text-to-speech/). For engines that clone from a
reference sample, choose **+ Add Sample** in the voice list under `/config` > `Persona` > `Voice` to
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
transcription endpoints are server-only.

For Parakeet Shadow, register the server root in `/providers` with `parakeet-transcription`.
For OpenAI-compatible transcription servers such as WhisperX, set an optional `Language Hint`
when registering the model. Use a two-letter language code such as `ja` or `en`, or leave it
blank for automatic detection. For local options, see the
[Speech-to-Text guides](/self-hosting/local-endpoints/speech-to-text/).

You can also pick a personal transcription model under `/personal config`. Your own voice messages
then use your key first and fall back to the server's model if server fallback is enabled. Hosted
transcription is billed by the provider for every voice message it transcribes.

In voice chat, ElevenLabs Scribe v3 and v2 and Google Gemini 3.5 Transcribe send audio while you
speak. OpenAI-compatible custom endpoints can stream if they support manual realtime transcription.
Hosted live models charge the realtime rate to the owner of the personal or server key in use.
Vertex, OpenRouter, and other custom endpoints transcribe each segment after you pause. If a
streaming request fails, TomoriBot transcribes the saved segment with the batch endpoint.

Captions for audio attachments and voice messages are off by default, and TomoriBot still uses
successful transcripts in conversation. Enable `Speech Transcripts` under `/config` > `Behavior` >
`Notice Behavior` to post them in chat. While captions are off, TomoriBot caches a transcript for two hours.
If the message is still in recent chat after that, or after a restart, transcription can be billed again.
