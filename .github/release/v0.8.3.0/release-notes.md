# v0.8.3.0 | Voice Chat Update

![Release Picture](voice-chat.webp)

Advanced Merry Christmas! Although from where I'm from there's 0 snow, and the *heat*? *Abnormal*. 

This update carries the long-awaited Voice Chat feature (thank you Pali for your contributions!), where you can bring your Main persona into a Discord and talk to them in realtime (works in group VCs too)! It is also made to not be simple turn-by-turn so its as "hooman" as it can be, you can interrupt/talk over each other, it can talk on its own, and use tools. Update was worth 2 semantic version numbers, so here you go:

## Voice Chat
Use `/voice join` and TomoriBot joins your voice channel, listens, and answers aloud as the main persona. Get started with the [voice chat setup guide](https://docs.tomoribot.app/en/features/capabilities/voice-chat/setup/).

Three call modes:
- `Default`: can use tools
    - **Reminders in VC**: she says them out loud when they're due. If you've left the call by then, it falls back to a text reminder
    - **Web search**
    - **Peek at and interact with channels**: "I just posted a cat picture in general" or "send a message to general saying hi"
    - **Hang up**: ask her to end the call
- `Minimal`: no tools or document search, cheaper and snappier, best for local setups
- `Live`: one-on-one with Gemini Live (more below)

A call requires three models: 
- Speech-To-Text: turns your voice to text
- Text Generation: one writes the reply (your usual text model, biggest possible bottleneck)
- Text-to-Speech: turns the text into your chosen voice
Each can be a hosted service or a local engine on your own machine, so you can mix and match cost, speed, and quality

When she joins, she warms up your speech and text models by generating a greeting, plus pre-recorded in-character listening sounds and filler lines for tool calls (eg. "Lemme search that up") so she can talk while she works instead of going dead silent
- In a group she recognizes when someone addresses her directly and listens to side conversations without butting in every time
- Talk while she's talking and she'll stop (push to talk recommended if there's lots of background voices)
- Little "yeah, yeah"s or "うんうん"s while she talks won't cut her off. She pauses briefly and carries on, while an actual sentence or "stop" ends her reply. If she gets cut off mid-sentence she picks the line back up instead of starting over
- *She makes little listening sounds while you talk, and reacts if you keep interrupting her
- She greets people who join and notices when someone leaves
- During Silence she may bring something up on her own, paced by the persona's `Talkativeness`. She brings up topics more often when people actually engage with them, and backs off when they don't (like Nudges!)

### Interactions outside VC
- People outside the call can ask her to pass a message along to everyone in the call
- `/voice say`: join in by typing if you don't have a mic
- `/voice refresh`: clears the call's conversation history and the channel's short-term memory without disconnecting
- Two TomoriBots in one call: whitelist each other with `whitelist_bot` and they'll take turns and banter, with safeguards so they don't talk to each other forever (say "guys, stop" to pause them)

### Memory, transcripts and privacy
- After the call, a background pass extracts memories from the conversation
- Optional written captions in the voice channel's chat, through `Speech Transcripts` (`/config` > `Behavior` > `Notice Behavior`)
- `Full` privacy prevents calls (she won't join, and leaves if a `Full` privacy user joins later). `Partial` privacy leaves out your personal memories and keeps you out of post-call memory extraction

### Gemini Live
One-on-one calls where one model Gemini hears your voice directly and answers aloud, no separate STT or TTS needed. Reliable and available for free in Gemini but assistant-y voice (ew)

### Speech Optimizations + QoL
- New voice engine support: ZONOS3-Mini, Breeze TTS 2 streaming, and IrodoriTTS v5
- TomoriBot now starts speaking before the whole reply finishes generating. Streaming engines include Breeze TTS 2, ZONOS3-Mini, VoxCPM2, Fish Audio S2 Pro, CosyVoice 3 (opt-in), and Qwen3-TTS (NVIDIA only). Compare them in the [TTS Engine Comparison](https://docs.tomoribot.app/en/self-hosting/local-endpoints/text-to-speech/comparison/)
- TomoriBot now starts transcribing during the silence after you stop talking, which cuts down response latency
- Voice turns skip database lookups they don't need, like short-term memory, participants, and pending reminders, so replies come back faster
- Optional [local turn detector](https://docs.tomoribot.app/en/self-hosting/local-endpoints/turn-detection/) helps TomoriBot tell when you've finished speaking in calls

## Server Skills
**TLDR**: save reusable prompts for your server and run them with `/skill`

Managers can save and manage prompts with `/skills`, and members run them with `/skill`, with optional input and persona selection. All servers start with a few starter skills. Fill in a skill's **When to Use** and your personas can also use it as a tool call by themselves when it fits the conversation (one skill per reply).

## Self-Hosting Changes
- Persona artwork, voice clips, and fonts now live in TomoriAssets instead of this repo. `bun run setup`, `bun run update`, and Docker image builds download the pinned versions automatically. To move those assets out, the repo's history was rewritten. **Don't run `bun run update` or `git pull` on an old clone**: Git will try to replay the old history and bury you in conflicts.

Check whether you're affected:
```sh
git fetch origin
git merge-base --is-ancestor HEAD origin/main && echo "All good, update normally" || echo "Old history, follow the steps below"
```

If you're affected, run this in your TomoriBot folder:
```sh
bun run backup                # Docker users: docker compose run --rm tomoribot bun run backup
git fetch origin
git checkout main
git reset --hard origin/main
bun run setup:assets          # Docker users: docker compose build && docker compose up -d
```

Re-cloning works too: clone fresh, copy your `.env` (and `data/` if you use local storage) into it, then run `bun run setup`. Your `.env`, database, `backups/`, and `data/` aren't tracked by Git, so the reset keeps them, but it **does** discard edits you made to TomoriBot's own files, so copy those somewhere else first. After this, `bun run update` works as usual.

If you have your own commits or GitHub fork, "Sync fork" won't work. Reset as above, re-apply your commits with `git cherry-pick <commit>`, then `git push --force` to your fork.

## QoL and Bug Fixes
- Personas can no longer see each other's tool call embeds for tasks, user info, and memory management
- "Replying to..." embeds are now hidden if the message they're replying to is already directly above them
- The `/roll` command's result is now visible to the bot by default
- You can no longer import a persona if all of its trigger words overlap with other personas in the server
- TomoriBot now recognizes a temporary outage when NVIDIA reports that no servers are available to run your model. If you see **Provider Overloaded**, try again shortly or switch providers
- OpenRouter speech models now register by request shape and prefer saved voice samples. Existing personas on those models switch to Voice Clone automatically
- Each default persona now has a canon voice: a voice design prompt plus reference voice samples for each language, so they sound like themselves in calls and voice messages right away
- New servers now start with a default message fetch limit of 40 instead of 80 (existing servers keep their current limit)
- Fixed bug wherein Suzel used the wrong sprites in some expressions
- Fixed bug wherein some tool hints showed incorrect usage guidance
- Fixed bug wherein Idle Nudges would sometimes fetch stale Discord presences
- Fixed bug wherein the triggered persona would be unable to reference its own character/avatar when using the `generate_image` tool
- Fixed NovelAI subscription caching mixing up state across bot processes
