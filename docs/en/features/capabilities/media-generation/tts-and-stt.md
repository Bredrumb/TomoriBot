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

If the persona starts repeating herself or giving odd replies, run `/voice refresh` while you're in the call.
She drops the earlier conversation, including her opening greeting, and waits for you to speak or type again.
It also clears the voice channel's short-term memory, including exchanges that other text chats could recall.
The command posts a public confirmation where you run it.
The server blacklist blocks both `/voice refresh` and `/voice leave`, even for moderators.

### Talk one-on-one with Gemini Live

Join a voice channel by yourself and choose `Live` in `/voice join`. Gemini hears your microphone
and answers aloud as the main persona. The bot needs `Voice Message and Voice Chat` enabled and
permission to view, join, speak and send messages in the room. Wait for the listening notice before
speaking. You can interrupt a reply or type with `/voice say`.

Enable Google as your personal text provider to use your own Gemini Developer API key. A server
Google key can pay when the server and your personal settings allow it. The paying project needs
access to Gemini Live 1. To choose a preset for a persona, open `/config > Persona > Voice > Live voice`.
Leave the name blank to use Google's default.

The persona's sample dialogues guide every Live reply, whether you speak or type. Gemini counts
the examples toward each turn's cost. Keep your favorite examples near the top of the list so
they fit within the 8,000-character limit. If you edit them during a call, run `/voice refresh`
to load the changes and clear the conversation.

Live also knows the persona's server memories and your eligible personal memories, and they count
toward each turn's cost too. Memories saved during a call load after `/voice refresh` or in your
next call.

With tools enabled, you can ask Gemini to search the web, read a URL, set a reminder, read recent
text from a Discord channel, post to a channel or hang up. The server's tool settings and Discord
permissions apply. Deliberate Tool Mode matches your tool trigger whether you say it or type it
with `/voice say`. After Gemini reads a private channel, use `/voice refresh` to clear that
conversation before asking it to post elsewhere.

Live keeps the conversation on the connection. With `Speech Transcripts` on, your words and the part
of each reply you heard appear in the room's chat. TomoriBot can save long-term memories from the
call when its voice text model is paid the same way as Live, such as your own keys for both.
Use `/voice leave` to finish. The call also ends if you leave, another person joins or the bot moves.

For a timing report, give the bot `Attach Files` in the voice channel and start with
`/voice join mode:Live diagnostics:True`. When the call ends, look for `voice-latency.md` in the
room's chat. Compare the delay after your last microphone packet, the wait for Gemini's first
audio, and the time until the bot sends the first reply packet to Discord. The report also shows
audio buffering, interruptions and the token counts Gemini returns. Only a listening client can
measure when the first word reaches your speakers.

### Set up the server

Default and Minimal calls use separate models for transcription, replies and speech.

1. In `/providers`, add the credentials or endpoints you want to use. In `/config` > `Models` >
   `Switch Models`, select a reply model, a `Speech to Text` model that understands your language,
   and a compatible `TTS (Voice Design)` or `TTS (Voice Clone)` model. You can mix hosted and
   local services.
2. Under `/config` > `Persona` > `Voice`, choose the main persona and save a voice description,
   reference sample, or named voice that matches its speech model. The main persona answers using
   its normal reply model settings, including any persona override.
3. In `/config` > `Plugins` > `Available Tools`, check `Voice Message and Voice Chat`. The
   same setting allows voice messages and calls.
4. Give the bot `View Channel`, `Connect`, `Speak`, and `Send Messages` in the voice channel.
   For written transcripts, also give it `Manage Webhooks` there.

Members can add supported personal providers in `/personal providers` and select models under
`/personal config` > `Models`. TomoriBot checks the models and keys available to each speaker.
If the server requires personal keys, set up the required personal models before joining. Where
server keys are allowed, personal failures can fall back according to your personal settings.

### Start, move, or end a call

Choose `Default` or `Minimal` in `/voice join`. Select a `channel` to send TomoriBot there, even from outside voice.
If you leave it blank, stay in your current voice channel until setup finishes. TomoriBot skips the opening greeting
when the destination has no human listeners. She still checks the reply, transcription, and speech models. Hosted warm-up can
use provider quota or credit. The private reply tells you when TomoriBot is ready and whether
the call uses transcripts, minimal mode, or latency diagnostics.

If you invite TomoriBot into your voice channel with `Minimal` privacy, her opening greeting
can mention a Discord activity you share, such as your current Spotify track. She checks it once
when you start the call.

When you're alone with TomoriBot, talk without a wake word. She may start answering during a
brief pause. If you need more time, say "hold on" or "ちょっと待って".

In a group, you can talk without saying the persona's name. She uses the conversation to decide
when to answer. If several people are on the call, she's more likely to stay quiet when she's
unsure. She can use side conversations as context. Deciding whether to answer can use text credits
even when she stays quiet. Muted listeners count toward the group. Deafened listeners don't.

To get her attention or ask her to use a tool in Default mode, say her name at the start or end
of your question. Try "Mirri, what do you think?" or "ミリちゃん、どう思う？" She treats your next
turn as a follow-up for about six seconds after her reply, or eight if she asked you a question.

In Default and Minimal calls, the persona may start a topic during a pause. Anyone can answer
right away without saying her name. She waits longer in groups and as the call goes on. After
a lively exchange, she may speak up sooner and pick up the same topic. If nobody answers,
she waits for someone to speak before trying again. Say "be quiet" to pause these nudges until
you address her again.

Set `nudges:false` in `/voice join` to turn off spontaneous topics for the call. Moves keep the
setting unless you change it. Greetings and reminders still work.
[`Talkativeness`](/features/chatting-personality/natural-nudges/) affects how long a persona waits
and how often she speaks up. `Silent` turns off voice nudges.
Nudges can use the last eligible speaker's or another listener's text and speech credits.
They appear in the voice channel's chat when `Speech Transcripts` is on.

You can also type with `/voice say` from inside the call. This addresses the bot you selected.
While she's busy, the newest eligible request waits. Channel rules and server blocks apply.

To invite two TomoriBot accounts, run `/voice join` on each one and select the other account
in `whitelist_bot`. Choose `Default` or `Minimal`. Give them distinct names so you can address
one at a time. If you're the only person, the bots can answer you even when you leave out their
names. They take turns leading new open questions. You can ask a follow-up or name the bot
you want to hear from. Each can answer the other up to four times before waiting for you.
A bot that has been listening for two turns may jump in with a short reply. If you speak over
it, it can keep talking for up to three seconds while it listens to you.
Say "guys, stop" or "二人とも待って" to pause the exchange.
Call one by name to ask a question or say "go on" to let them continue. The bots decide
independently, so they can still talk over each other or miss a cue.

When another person joins, the persona greets them. If someone leaves while people are talking,
the persona hears about it with the next turn. In a quiet call, she can react to whoever is still there.
You can interrupt her as usual.

If anyone in the room uses `Full` privacy, TomoriBot declines the call. If someone with `Full`
privacy joins an active call, TomoriBot leaves. People with `Partial` privacy can participate.
Leave the voice channel before changing your privacy level in `/personal config`.

`Speech Transcripts` is off by default under `/config` > `Behavior` > `Notice Behavior`.
Turning the setting off stops new captions and written replies during the call. If the room
started with transcripts off, start a new call or move to another voice channel after turning them
on. The persona answers aloud using recent conversation, six speaker turns by default. Server
managers can change that window in `/config` > `Models` > `TTS Parameters & Voices`.

While you can hear the call, mention the main persona, reply to her, or use her trigger words in
any server text channel or thread. She answers aloud and can see images, videos, and GIFs in your
message and the message you replied to if her reply model supports them. She knows where you
typed. In Default mode she can also use recent posts from that channel when everyone in the call
can read them.
With `Speech Transcripts` on, her answer appears in the voice channel's chat unless it uses
restricted channel history.
If the answer cannot play, she replies in the original channel. People outside the call can still
chat with her by text. She can tell them she is in a call, and keeps private rooms and their
participants unnamed.

When you are outside every voice channel in the server, you can ask the main persona to pass
a message to her call. For example, "Mirri, tell the people in your call that dinner is ready."
She gets your request and display name, along with the source channel name when it is public.
She uses the conversation in the call to choose her words. This works in Default and Minimal calls
with Cross-Channel Messaging enabled and server-funded voice replies available. You need permission
to join and speak in the room. If the room is busy, she waits for a gap. Her reply in text tells
you whether she finished speaking.

Ask the persona to look something up during a call when the server allows web search and the reply
model supports tools. The persona can search the web and read pages, and may say a short line while it
looks something up. Links and citations can appear in written replies. Search and page-reading
notices go to the voice channel's chat when it shows transcripts. Otherwise they go to the logs
channel if one is set and the room's privacy settings allow it.

With Cross-Channel Messaging on, try "Mirri, I just posted a cat picture in general."
The persona may say a short wait line, then read up to 10 recent posts and react to their pictures
or videos if her model supports them. If you leave out the channel name, she can use your latest
post that Discord still has cached. If several names sound alike, she'll ask which one you meant.
She reads a private channel only when everyone in the call can read it and keeps her reply out of
written captions and call memory. To look up an archived private thread, reopen it first.

You can also say "Mirri, send a message to general saying hi." The persona can post in a public channel
or active public thread where you can both send messages. This works with transcripts off.
Say "general" for a name like ┣-️💬general.

Ask for a [reminder or task](/features/capabilities/scheduled-tasks/) during a call. The persona
speaks it when it's due if the same call is still running and you can hear it. If you don't
answer a reminder, she checks back after 10 seconds. Speak or use `/voice say` to stop the check-ups.
If you leave before she hears back, the reminder goes to the original voice channel's chat.

TomoriBot can save heard replies to the voice channel's short-term memory even when `Speech Transcripts` is off.

After a call ends, TomoriBot may save [long-term memories](/features/knowledge/memory/long-term-memory/)
when the server allows automatic saving. Any confirmation goes to the logs channel, if one is set
and the rooms' privacy settings allow it.

Use `/voice leave` to end the call. To move it, choose the destination `channel` and a `mode` in `/voice join`.
With voice tools enabled, you can also ask the persona to hang up.
Current participants can use these controls. Moderators with `Move Members` in the current room
or `Manage Server` can use them from outside the call. An eligible move carries recent
conversation into the new room. The same room checks apply when a moderator moves the bot using
Discord's voice controls. Disconnecting the bot through Discord ends the call. Earlier captions
stay in the room where they were posted. A new call after leaving or restarting starts with fresh
call history.
If a slash move fails, TomoriBot tries to return to the original room. The private reply reports
whether it could return.

In Default mode, a tool-capable model can use enabled tools such as web search. Minimal mode skips
tools and server document searches. Both modes use the recent call conversation and leave Discord
profiles, pending reminder lists and saved short-term memory out of spoken replies. When you speak
or trigger a spoken reply from text, only your eligible personal memories are used. The persona's
sample dialogues guide the opening greeting and prepared voice lines. Spoken replies use the call history
without those examples. Voice chat leaves saved rewards and punishments out of its prompts.

In both modes, the greeting and spoken replies request thinking off. Models that require thinking
use their lowest available effort. Typed chat still uses your saved thinking level.

Use `stay:true` when joining in Default or Minimal mode to keep TomoriBot connected after everyone
leaves. Moves keep this setting unless you set `stay` explicitly. With the default `stay:false`,
the bot leaves after five minutes with only bots in the channel. Silent or muted people still
count as participants. With either setting, TomoriBot can resume the conversation after a
temporary network outage if Discord still shows it in the same room. It checks everyone's
privacy again before listening.

Use `/voice join diagnostics:true` to get a latency report. Give the bot `Attach Files` in the
voice channel. When the bot moves or leaves, it posts one Markdown file in the room it just left,
with up to 100 recent turns. The report times the first reply packet from both the last microphone
packet and the last packet before any trailing Discord silence packets. For the first audible word,
measure from a listening Discord client.
The report also lists the models used, throughput, and whether minimal mode was on. It omits
conversation text and speaker names. Diagnostics are off for each new call unless you enable
them. Moves carry the setting unless you choose a different value with `/voice join`.

### Fix a call that will not start or answer

- **Join lists missing settings.** Follow the private warning. Check for a free place in the
  channel and make sure neither you nor the bot is server-muted.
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

[Irodori v5 Small](/self-hosting/local-endpoints/text-to-speech/irodori5/) supports Japanese voice
cloning and Voice Design. Use the Irodori v5 markup setting to keep delivery cues out of captions.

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
