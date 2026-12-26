---
title: "Talking in a Call"
sidebar:
  order: 2
aiGenerated: true
---

Once TomoriBot is in your voice channel, just talk. She listens to everyone, decides when to
answer, and can search the web, read channels, or set reminders while you chat. Finish
[setup](/features/capabilities/voice-chat/setup/) first.

## Start, move, or end a call
<!-- anchor: start-move-or-end-a-call -->

Run `/voice join` and choose a `mode`. Stay in the voice channel until setup finishes. Warming up
hosted models can use provider quota or credit.

| Option | What it does |
|---|---|
| `mode` | `Default` can use tools. `Minimal` skips tools and server document searches. `Live` starts [Gemini Live](/features/capabilities/voice-chat/gemini-live/). |
| `channel` | Sends her to another voice channel, or moves a call that is already running. |
| `persona` | Choose an Alter from the list or type her full name. Leave this blank to start a call with the main persona. |
| `stay` | `true` keeps her connected after everyone leaves. Otherwise she leaves after five minutes with only bots in the room. |
| `nudges` | `false` stops her from starting topics on her own. |
| `whitelist_bot` | Lets another TomoriBot account join the conversation. |
| `diagnostics` | Posts a [latency report](/features/capabilities/voice-chat/troubleshooting/#latency-report) when the call ends. |

When you call an Alter, Discord still shows the main persona's name and avatar in the voice
channel. Moving or refreshing the call keeps the same persona. To switch, run `/voice leave`
and start a new call.

A move keeps `stay`, `nudges`, and `diagnostics` unless you change them, and brings recent
conversation into the new room. With privacy set to `None`, her greeting can mention a Discord
activity you share, such as your Spotify track. She skips the greeting when no humans are listening.

Use `/voice leave` to end the call, or ask her to hang up. Anyone in the call can move or end it.
Moderators with `Move Members` or `Manage Server` can do it from outside. Disconnecting her through
Discord also ends the call. After a short network outage she picks up where she left off.

## Talk with her
<!-- anchor: talk-with-her -->

- **Alone:** talk without a wake word. If you need more time to think, say "hold on" or "ちょっと待って".
- **In a group:** she follows the conversation and decides when to answer, and stays quiet more
  often when she is unsure. Deciding can use text credits even when she stays quiet.
- **To get her attention** or ask for a tool in `Default` mode, say her name at the start or end:
  "Mirri, what do you think?" For about six seconds after she answers, you can follow up without
  her name.
- **Interrupt** her any time by speaking, or type with `/voice say` from inside the call.

She greets people who join and notices when someone leaves.

If the server's chat cooldown blocks you, a warning in the voice channel's chat says when to try
again and disappears after the cooldown. In group calls it shows your display name without pinging
you. For `/voice say`, it appears in your private command reply.

### Spontaneous topics
<!-- anchor: spontaneous-topics -->

During a pause, she may bring up a topic. Anyone can answer without her name. Say "be quiet" to
stop until you talk to her again, or set `nudges:false` for the whole call.
[`Talkativeness`](/features/chatting-personality/natural-nudges/) sets how often she speaks up,
and `Silent` turns it off. Nudges can use a listener's text and speech credits.

### Two TomoriBots in one call
<!-- anchor: two-tomoribots-in-one-call -->

Run `/voice join` on each bot and select the other in `whitelist_bot`. Give them different names
so you can call on one at a time. They take turns with open questions and can reply to each other
up to four times before waiting for you. Say "guys, stop" or "二人とも待って" to pause them, and
"go on" to let them continue.

## Talk from a text channel
<!-- anchor: talk-from-a-text-channel -->

In a Default or Minimal call, reply to the persona or use her trigger words in any text channel.
Mentioning the bot directly addresses the main persona, even during a call with an Alter.
The persona in the call answers aloud and can see images in your message if her model supports
them. If her voice cannot play, she replies in text instead.

From outside every voice channel, you can ask her to pass on a message: "Mirri, tell the people in
your call that dinner is ready." This needs `Cross-Channel Messaging` and permission to join and
speak in that room.

## Ask her to do things
<!-- anchor: ask-her-to-do-things -->

In `Default` mode, with the matching tools enabled:

- **Look something up:** "Mirri, what's the weather in Tokyo?" She may say a short line while she searches.
- **Read a channel:** "Mirri, I just posted a cat picture in general." She reads up to 10 recent
  posts. She reads a private channel only when everyone in the call can read it.
- **Post a message:** "Mirri, send a message to general saying hi." This works in public channels
  where you can both post.
- **Set a [reminder](/features/capabilities/scheduled-tasks/):** she says it aloud when it is due.
  If you have left the call, it goes to the voice channel's chat instead.
- **Use the server's
  [MCPs](/features/capabilities/tools-and-extensions/mcp-servers/#mcps-in-voice-calls):** "Mirri, what's
  next on our task board?" Everyone in the call hears the answer.

## Transcripts, privacy, and memory
<!-- anchor: transcripts-privacy-and-memory -->

Turn on `Speech Transcripts` under `/config` > `Behavior` > `Notice Behavior` to show what everyone
said in the voice channel's chat. It is off by default. If you turn it on during a call, start a
new call or move to another room to see it.

If anyone in the room uses `Full` privacy, TomoriBot will not join, and she leaves if such a person
joins later. `Partial` privacy is fine. Leave voice before changing your privacy in `/personal config`.

Her spoken replies go into the voice channel's short-term memory even with transcripts off. When a
call ends, she can save
[long-term memories](/features/knowledge/memory/long-term-memory/) if the server allows it. To keep
replies quick, spoken answers skip thinking and use only your own personal memories.
