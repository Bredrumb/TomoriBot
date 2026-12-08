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

### Set up the server

1. In `/providers`, add the credentials or endpoints you want to use. In `/config` > `Models` >
   `Switch Models`, select a reply model, a `Speech to Text` model that understands your language,
   and a compatible `TTS (Voice Design)` or `TTS (Voice Clone)` model. You can mix hosted and
   local services.
2. Under `/config` > `Persona` > `Voice`, choose the main persona and save a voice description,
   reference sample, or named voice that matches its speech model. The main persona answers using
   its normal reply model settings, including any persona override.
3. In `/config` > `Plugins` > `Available Tools`, check `Voice Message and Voice Chat`. The
   same setting allows voice messages and calls.
4. Give the bot `View Channel`, `Connect`, `Speak`, `Send Messages`, and `Embed Links` in the
   voice channel.
   If you want written transcripts, give it `Manage Webhooks` there too.

Members can add supported personal providers in `/personal providers` and select models under
`/personal config` > `Models`. TomoriBot checks the models and keys available to each speaker.
If the server requires personal keys, set up the required personal models before joining. Where
server keys are allowed, personal failures can fall back according to your personal settings.

### Start, move, or end a call

Join a regular server voice channel and run `/voice join`. You can run the command in another
channel. Its setup reply is private and lists anything you need to fix. Stay in the voice channel
while TomoriBot checks and warms the reply, transcription, and speech models. Hosted warm-up can
use provider quota or credit. TomoriBot posts a listening notice in the voice channel's chat when
it is ready.

Speak after the notice. You can talk without a wake word or type with `/voice say` while in the
call. Take turns if several people are speaking. While TomoriBot is busy, only the newest waiting
turn is kept. Channel rules and server blocks apply. Full privacy skips microphone input, and
`/voice say` follows the usual rules for explicit requests.

`Speech Transcripts` is off by default under `/config` > `Behavior` > `Notice Behavior`.
The listening notice says whether the voice channel's chat will show speaker captions and
written replies. Turning the setting off stops new captions and written replies during the
call. If the notice said the call would stay out of chat, start a new call or move it to another
voice channel for a fresh notice before transcripts can appear. The persona still answers
aloud using recent conversation, six speaker turns by default. Server managers can change
that window in `/config` > `Models` > `TTS Parameters & Voices`.

Use `/voice leave` to end the call or `/voice join channel:…` to move it from the current room.
Current participants can use these controls. Moderators with `Move Members` in the current room
or `Manage Server` can use them from outside the call. An eligible move carries recent
conversation into the new room and posts a listening notice there. The same room checks apply
when a moderator moves the bot using Discord's voice controls. Earlier captions stay in the room
where they were posted. A new call after leaving or restarting starts with fresh call history.
If a slash move fails, TomoriBot tries to return to the original room. Wait for its new listening
notice before speaking again.

TomoriBot stays as long as someone is in the voice channel, even if everyone is silent or muted.
It leaves after five minutes with only bots in the channel.

Use `/voice join diagnostics:true` to get a latency report. Give the bot `Attach Files` in the
voice channel. When the bot moves or leaves, it posts one Markdown file in the room it just
left, with up to 100 recent turns. The file contains timing data and omits conversation text and
speaker names. Diagnostics are off for each new call unless you enable them. Moves carry the
setting unless you choose a different value with `/voice join`.

### Fix a call that will not start or answer

- **Join lists missing settings.** Follow the private warning. Check for a free place in the
  channel and make sure neither you nor the bot is server-muted. If sending the room notice
  fails, check the bot's `Send Messages` and `Embed Links` permissions in that room.
- **A model fails or times out during warm-up.** Check the selected model, provider key, and
  remaining quota or credit. For a reference voice, check the engine's sample and transcript
  requirements. Start local services, wait until they are ready, and try again. A failed setup or
  warm-up leaves a healthy call in place.
- **Typing works but the microphone does not.** Use `/voice say` to continue. Check that Discord
  detects your microphone, your privacy setting allows passive input, and your STT model supports
  the language you are speaking. OpenAI-compatible STT can use the endpoint's optional language
  hint. Its usefulness depends on the engine.
- **The persona starts speaking late or sounds flat.** Compatible streaming voices can start
  playing audio while a phrase is still being synthesized. Other voices finish a phrase before
  it can play. Supported delivery cues depend on the selected voice model and mode.

For a locally hosted bot, see [Docker voice troubleshooting](/self-hosting/docker-compose/#voice-troubleshooting).
If you use the hosted bot with your own services, register endpoints it can reach over public HTTPS.
See the [remote access profiles](/self-hosting/local-endpoints/proxies-and-remote-access/cloudflare-tunnel/).

## Text-to-speech
<!-- anchor: text-to-speech -->

Ask a persona to send a voice message or use `/generate voice-message`. The `Voice Message and Voice Chat`
permission is under `/config` > `Plugins` > `Available Tools`. Set the persona's voice under
`/config` > `Persona` > `Voice`.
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

An OpenAI-compatible speech server can supply named voices. Select its registered endpoint in the
`Voice Clone` model slot, then enter the server's voice name under `/config` > `Persona` > `Voice`.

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

In voice chat, ElevenLabs Scribe v3 and v2 and Google Gemini 3.5 Transcribe send audio while you
speak. OpenAI-compatible custom endpoints can stream if they support manual realtime transcription.
Hosted live models charge the realtime rate to the owner of the personal or server key in use.
Vertex, OpenRouter, and other custom endpoints transcribe each segment after you pause. If a
streaming request fails, TomoriBot transcribes the saved segment with the batch endpoint.

Captions for audio attachments and voice messages are off by default, and TomoriBot still uses
successful transcripts in conversation. Enable `Speech Transcripts` under `/config` > `Behavior` >
`Notice Behavior` to post them in chat. While captions are off, TomoriBot caches a transcript for two hours.
If the message is still in recent chat after that, or after a restart, transcription can be billed again.
