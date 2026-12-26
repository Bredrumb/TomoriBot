---
title: "Voice Chat Troubleshooting"
sidebar:
  label: "Troubleshooting"
  order: 4
aiGenerated: true
---

Fix a call that will not start, a persona that will not answer, or replies that arrive slowly.

## Reset the conversation
<!-- anchor: reset-the-conversation -->

If the persona repeats herself or gives odd replies, run `/voice refresh` while you are in the call.
She forgets the call so far, including her greeting and the voice channel's short-term memory, then
waits for you to speak or type. The command posts a public confirmation. The server blacklist blocks
`/voice refresh` and `/voice leave`, even for moderators.

## Fix a call that will not start or answer
<!-- anchor: fix-a-call-that-will-not-start-or-answer -->

- **`/voice join` lists missing settings.** Follow the private warning. Check that the channel has
  room and that neither you nor the bot is server-muted.
- **Trigger Access blocks the call.** Ask a server manager to open `/config` > `Behavior` >
  [Trigger Access](/features/setup-administration/server-moderation/#trigger-access). If the server
  limits channels, the list must include the voice channel even when you run `/voice join` in an
  allowed text channel. If the selected persona has its own list under `Personas`, add the voice
  channel there too. If the server limits roles, you need one of those roles yourself.
  These limits apply even with Always Reply on.
- **Only your account is blocked.** Ask a server manager to check `/moderation` > `User Blacklist`
  for a server blacklist entry or a mute or block for the persona you want to call.
- **Privacy blocks the call.** Everyone in the call needs `Partial` or `None` in
  `/personal config` > `Privacy`. Anyone who wants to keep `Full` privacy can leave the voice
  channel before the call starts.
- **A model fails during warm-up.** Check the selected model, its key, and your remaining quota or
  credit. For a reference voice, check the engine's sample and transcript requirements. Start local
  engines and wait until they are ready. A failed warm-up leaves a running call in place.
- **Typing works but your microphone does not.** Use `/voice say` meanwhile. Check that Discord
  detects your microphone, your privacy setting allows listening, and your speech-to-text model
  supports your language.

For a bot you host in Docker, see [Docker voice troubleshooting](/self-hosting/docker-compose/#voice-troubleshooting).

## Replies are too slow
<!-- anchor: replies-are-too-slow -->

The reply model usually takes the longest, so start there. A [latency report](#latency-report)
shows which step is slow.

- **Pick a fast reply model.** Small, fast models such as DeepSeek Flash on DeepSeek or Claude Haiku
  on Anthropic answer sooner than larger ones. Spoken replies already skip thinking.
- **Run the reply model yourself.** A [local model](/self-hosting/local-endpoints/setup-local-llm/)
  on a strong GPU skips the trip to a hosted service.
- **Choose a voice that streams.** A voice that
  [streams in calls](/features/capabilities/voice-chat/setup/#local-text-to-speech) starts speaking
  before the whole line is ready. Other voices finish each phrase before it plays.
- **Transcribe while you speak.** A
  [speech-to-text engine](/features/capabilities/voice-chat/setup/#local-speech-to-text) that
  transcribes as you talk saves the wait after you stop.

## Latency report
<!-- anchor: latency-report -->

Give the bot `Attach Files` in the voice channel and start with `/voice join diagnostics:true`.
When the call ends or moves, she posts `voice-latency.md` in that room's chat. It times each step
from the end of your speech to her first reply audio, and lists the models used. It leaves out what
was said and who said it.

The report cannot measure when her first word reaches your speakers. Measure that from a Discord
client in the call.
