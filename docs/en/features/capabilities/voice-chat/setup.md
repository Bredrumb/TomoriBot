---
title: "Set Up Voice Chat"
sidebar:
  label: "Setup"
  order: 1
aiGenerated: true
---

TomoriBot can join a server voice channel, listen to everyone in it, and answer aloud as the main
persona or an Alter. Default and Minimal calls use three models. One hears you, one writes the reply,
and one speaks it. Each can be a hosted service or run on your own machine.

## Live demo
<!-- anchor: live-demo -->

<iframe
  src="https://www.youtube-nocookie.com/embed/aT7w9wrhPQ8"
  title="TomoriBot Voice Chat live demo"
  style="display: block; width: 100%; aspect-ratio: 16/9; border: 0; border-radius: 12px;"
  loading="lazy"
  referrerpolicy="strict-origin-when-cross-origin"
  allow="encrypted-media; picture-in-picture; fullscreen"
  allowfullscreen
></iframe>

[Watch the live demo on YouTube](https://youtu.be/aT7w9wrhPQ8)

## Set up the server
<!-- anchor: set-up-the-server -->

1. In `/providers`, add the keys or endpoints you plan to use.
2. In `/config` > `Models` > `Switch Models`, select a reply model, a `Speech to Text` model that
   understands your language, and a `TTS (Voice Design)` or `TTS (Voice Clone)` model.
3. In `/config` > `Persona` > `Voice`, save a voice for each persona you want to call. Depending on
   the speech model, you can use a written description, a reference sample, or a named voice.
4. In `/config` > `Plugins` > `Available Tools`, check `Voice Message and Voice Chat`.
5. Give the bot `View Channel`, `Connect`, `Speak`, and `Send Messages` in the voice channel. Add
   `Manage Webhooks` if you want written transcripts.

For Default and Minimal calls, server managers can set a different reply model, prompt, or context
note for each voice channel in `/config` > `Channels` > `Channel Overrides`. If the speaker uses a
personal key for text replies, their model takes priority. A persona model override also takes
priority over the channel model.

[Gemini Live](/features/capabilities/voice-chat/gemini-live/) uses its own model for one-on-one calls.

## Set up for your own use
<!-- anchor: set-up-for-your-own-use -->

Once the server is set up, any member can use their own keys for their part of the call. TomoriBot
uses your models when she hears and answers you, while everyone else keeps their own settings. If
the server requires members to bring their own keys, do this before you join.

1. In `/personal providers`, add your keys or endpoints.
2. In `/personal config` > `Models` > `Switch Models`, select a reply model, a `Speech to Text`
   model, and a `TTS (Voice Design)` or `TTS (Voice Clone)` model. Any model you skip uses the
   server's, unless the server requires your own keys.
3. In `/personal config` > `Models` > `Fallbacks`, choose under `Server Model Fallback` whether the
   server's model takes over when your provider fails.

## Choose speech models
<!-- anchor: choose-speech-models -->

Google, OpenRouter, ElevenLabs, and Vertex AI offer hosted speech models. See
[Voice: TTS & STT](/features/capabilities/media-generation/tts-and-stt/#text-to-speech) for what
each one offers.

| Speech-to-text model | In a call |
|---|---|
| ElevenLabs Scribe v3 and v2, Google Gemini 3.5 Transcribe | Transcribes while you speak, billed at the realtime rate to the owner of the key in use |
| OpenAI-compatible custom endpoints with manual realtime transcription | Transcribes while you speak |
| Vertex AI, OpenRouter, other custom endpoints | Transcribes each segment after you pause |

If a streaming request fails, TomoriBot transcribes the saved segment in one request instead.

Local engines run on your own computer with no per-use fees. An engine that streams starts
speaking before the whole line is ready, so replies sound sooner.

### Local text-to-speech
<!-- anchor: local-text-to-speech -->

| Engine | Voice clone | Voice design | Languages | Streams in calls |
|---|---|---|---|---|
| [Breeze TTS 2](/self-hosting/local-endpoints/text-to-speech/breeze/) | Yes | Yes | English, Mandarin | Yes |
| [ZONOS3-Mini](/self-hosting/local-endpoints/text-to-speech/zonos3-mini/) | Yes | No | [See upstream](https://github.com/Zyphra/ZONOS3-Mini#readme) | Yes |
| [Qwen3-TTS](/self-hosting/local-endpoints/text-to-speech/qwen3tts/) | Yes | Yes | Multilingual | NVIDIA only |
| [VoxCPM2](/self-hosting/local-endpoints/text-to-speech/voxcpm2/) | Yes | Yes | 30 languages | Yes |
| [Fish Audio S2 Pro](/self-hosting/local-endpoints/text-to-speech/fishs2/) | Yes | No | Multilingual | Yes |
| [CosyVoice 3](/self-hosting/local-endpoints/text-to-speech/cosyvoice3/) | Yes | No | 9 languages | Opt-in |
| [MOSS-TTS](/self-hosting/local-endpoints/text-to-speech/moss/) | Yes | English, Chinese | Multilingual | No |
| [Chatterbox](/self-hosting/local-endpoints/text-to-speech/chatterbox/) | Yes | No | English | No |
| [IrodoriTTS](/self-hosting/local-endpoints/text-to-speech/irodoritts/) (v5 Small, v4.1) | Yes | Yes | Japanese | No |

Hear samples and compare speeds in the [TTS Engine Comparison](/self-hosting/local-endpoints/text-to-speech/comparison/).

### Local speech-to-text
<!-- anchor: local-speech-to-text -->

| Engine | Languages | Transcribes while you speak |
|---|---|---|
| [WhisperX](/self-hosting/local-endpoints/speech-to-text/whisperx/) | Multilingual | Yes |
| [whisper.cpp](/self-hosting/local-endpoints/speech-to-text/whispercpp/) | Multilingual | No, after you pause |
| [KoboldCPP](/self-hosting/local-endpoints/speech-to-text/koboldcpp/) | Multilingual | No, after you pause |
| [Cohere Transcribe](/self-hosting/local-endpoints/speech-to-text/cohere-transcribe/) | 14 languages | No, after you pause |

If you host the bot yourself, a [local turn detector](/self-hosting/local-endpoints/turn-detection/)
helps it tell when you have finished speaking.

To use your own engines with the hosted bot, register an address it can reach over public HTTPS,
such as a [Cloudflare Tunnel](/self-hosting/local-endpoints/proxies-and-remote-access/cloudflare-tunnel/).

## Start your first call
<!-- anchor: start-your-first-call -->

Join a voice channel and run `/voice join`. To call an Alter, choose her from the `persona` list.
TomoriBot warms up all three models, and the private reply tells you when she is ready. See
[Talking in a Call](/features/capabilities/voice-chat/talking-in-a-call/) for what to do next, or
[Troubleshooting](/features/capabilities/voice-chat/troubleshooting/) if she does not answer.
