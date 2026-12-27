---
title: "Voice System"
sidebar:
  label: "Overview"
  groupLabel: "Voice"
aiGenerated: true
---

TomoriBot uses shared speech-to-text (STT) and text-to-speech (TTS) dispatchers for live voice
calls, audio attachments, and native Discord voice messages. Default and Minimal calls feed captured
speech through normal chat generation before playing audio in the room.

All three call modes use one persona per session. On a new call, `/voice join` defaults to the main
persona. The optional `persona` picker checks trigger access in the destination voice channel.
Autocomplete tags the persona ID so a typed number can still match a nickname.
A typed name must match exactly one persona. The bot account
keeps the main persona's name and avatar in Discord's voice roster.

`VoiceSession` keeps the selected persona ID and memory lineage across moves, reconnects and
`/voice refresh`. Room activation checks that identity again after the connection is ready.
If the persona disappears, goes to jail or changes lineage, the call ends and post-call
extraction skips the old transcript. A temporary roster lookup failure skips the pending turn
and keeps an established call open. Changing personas requires a new call.

## Architecture and endpoints

Inbound transcription uses one target per server, either a hosted `transcription_models` row or a
default custom endpoint, plus an optional personal model per sender. Outbound configuration stores an
independent Voice Design target and Voice Clone target, each a custom endpoint or hosted model:

- `transcription`: powers inbound audio transcription.
- `speech`: powers outbound voice message synthesis.

Custom endpoints support `tts-clone` wrappers, native `breeze-tts-2` synthesis, and `openai-compatible-transcription`.
When an OpenAI-compatible speech server lists one Zyphra model, TomoriBot checks for native speaker
uploads or reference conditioning with the optional encoder helper. It saves the reported model ID
on supported connections. Synthesis uses that ID for every local
model name on the connection. Older connections use the configured `zonos3` ID until their next edit.
When the connection advertises the TomoriBot reference helper, the dispatcher submits a stored sample
to the helper and polls for reference codes. It saves the codes beside the sample, scoped to the connection,
URL, credential, model and helper protocol. Before writing codes to cloud storage, TomoriBot marks the
sample in PostgreSQL so deletion only lists the reference prefix for samples that may have codes.
Join gives first-use preparation its own deadline and restores the speech deadline for synthesis.
Other Zonos connections register the sample in a private session and store
the session and speaker IDs in `zonos_sample_speakers`. If Zonos loses that speaker, TomoriBot registers it again.
One-off uploads go directly to synthesis.
Hosted synthesis supports OpenRouter cloning and prompt-based Voice Design, ElevenLabs cloning,
direct Gemini Voice Design, and standard Vertex Voice Design with a `global` location.
Bundled persona references work with local engines that accept reference audio and OpenRouter clone
models. ElevenLabs uses saved samples or voices registered to its credential.
Hosted transcription adapters support OpenRouter `/audio/transcriptions`, ElevenLabs Scribe, the
Gemini Interactions API, and Vertex `generateContent` with a `global` location. Vertex Express has no admitted voice
lifecycle transport.

```mermaid
flowchart TD
  subgraph stt["INBOUND (STT)"]
    audio["Discord User Audio Attachment"] --> adm["admission.ts<br/>transcribeMessageAudioAttachment<br/>resolveTranscriptionTargets: personal model, then server model or endpoint"]
    adm --> adapter["Transcription Adapter<br/>(hosted OpenRouter / Gemini / Vertex, OpenAI-compatible, ElevenLabs)<br/>Caches transcript or posts transcript webhook"]
    adapter --> ctx["Context Assembly<br/>([System: This was sent as a voice message.] + transcript)"]
  end

  subgraph tts["OUTBOUND (TTS)"]
    cmd["/generate voice-message OR generate_voice_message Tool"] --> caps["voiceSourceCapabilities.ts<br/>resolveVoiceSourceCapabilities<br/>Determines accepted body shapes (clone vs design vs ElevenLabs)"]
    caps --> res["voiceSourceResolution.ts<br/>resolveCandidateVoiceSources<br/>Selects active voice source with deterministic priority"]
    res --> synth["voiceMessageSynthesis.ts<br/>synthesizeVoiceMessage<br/>Dispatches to backend adapter, returns generated audio and backend"]
    synth --> deliv["voiceMessageDelivery.ts<br/>deliverVoiceMessage<br/>Multipart payload, waveform, duration, bare MIME type, flags: 8192"]
    deliv --> chan["Discord Channel<br/>(resolved persona author, native bot or webhook transport)"]
  end
```

## Inbound transcription (STT)

When a Discord message includes an audio attachment, turn admission in `src/utils/chat/admission.ts`
initiates transcription via `transcribeMessageAudioAttachment`:

`resolveTranscriptionTargets` in `speechEndpointResolver.ts` lists the targets to try. The sender's
enabled personal model comes first. The server's hosted model, or else its default endpoint, follows
unless BYOK mode forbids server keys or the sender disabled `personal_server_fallback_enabled`. BYOK
mode also covers unregistered senders, who have no personal model and so get no target. Only a
failed attempt moves to the next target; an empty transcript is final. Provider options do not offer
transcription, so hosted targets always use a saved key.

A server holds either a hosted model in `server_speech_configs.transcription_model_id` or a default
transcription endpoint. The `/config` > Models STT slot lists both as providers, with endpoint
connections as `custom:<id>`, like the TTS slots. Selecting one clears the other in the same write
path, and `- No Model` clears both. Adding a Google,
Vertex, or OpenRouter key, in `/setup` or the providers panel, fills an empty transcription slot with
that provider's catalogue default, for the server and for a personal key alike; it never replaces an existing target. OpenRouter
registration accepts any codename its live `output_modalities=transcription` catalogue lists, while
Google and Vertex accept only seeded rows.

Hosted requests first transcode the attachment to mono 16 kHz MP3, because catalogue models differ
in the containers they accept and Discord voice messages are Ogg Opus. Each
attempt has a 60-second deadline matching OpenRouter's upstream limit and a 24 MB converted-audio
ceiling. Failures report through `reportProviderFailure` with the same expected-refusal rules as
hosted synthesis. OpenRouter requests pass through the provider request hook, which reads the
returned `usage.cost`.

Successful transcripts replace the effective input with the original text plus a voice-message
annotation. In transcript chat mode, supported
guild channels receive a user-identity webhook transcript; otherwise admission caches it as `user_stt`.
The server's `Speech Transcripts` setting (`false` by default) controls this mode. Failure notices have separate controls.

With transcript chat mode off, context assembly also transcribes history audio that has no cached
outcome, routed by its author and skipping full-privacy authors. An empty or failed attempt is cached
too, so later turns do not resubmit it. The cache lives in memory for 120 minutes, so after a restart
or expiry, audio still in the history window is transcribed and billed again.

If transcription fails, an audio-only turn is ignored, including when no endpoint is configured.
A message that also contains text can proceed using that text. Failure notices require an eligible
invocation and exclude missing-endpoint or missing-key failures. `evaluateAudioTranscriptionAdmission()`
owns this decision, while `src/utils/audio/audioAttachmentTranscription.ts` owns downloading and backend dispatch.

## Gemini Live calls

`/voice join mode:live` opens a Gemini Developer API session for the selected persona and one speaker.
Gemini handles the conversation and returns audio directly. An enabled personal Google text key
takes priority. The server key is eligible when both the server and the caller allow server billing.
The private join confirmation shows which key pays before the bot sends microphone audio to Gemini.
Each utterance and `/voice say` checks speaker access and the payer. Server-funded turns use the
server's chat cooldown and text quota.

At setup, `liveVoiceRoom.ts` sends the persona's name, prompt, attributes, memories and sample
dialogues in Gemini's system instructions. The examples guide every turn without adding messages to
the call history. Gemini [bills for active context on each turn](https://aistudio.google.com/docs/live-api/best-practices#session-context-window),
so the bot includes up to 8,000 characters of complete examples in saved order, skipping any that
do not fit. Name macros in examples use the caller's server display name and the persona's neutral
forms of address.

Memories follow the spoken-reply rules for channel scope and privacy. The instructions include the
server memories that apply in the voice channel, plus the caller's personal memories when personal
memories are enabled and the caller's privacy level is Minimal. Live cannot recall memories per
turn, so it also includes the dormant and tag-gated memories that text replies hold back until they
become relevant. Only the memory limits bound their size.

When the voice matches the preset's default, Live uses the preset language for
[accent and pronunciation](https://aistudio.google.com/docs/live-api/capabilities#change-voice-and-language).
The bot omits `speechConfig.languageCode` for English (Gemini's default) and for custom voice choices.

`/voice refresh` opens a new Gemini session with the current persona instructions and an empty
conversation on the same Discord connection. It also clears the call's memory transcript.

Setup requests input and output transcription, with the persona's name as custom vocabulary. The
room adds the speaker's words and the heard part of each reply to the post-call memory transcript.
With `Speech Transcripts` on, it also posts them in the room's chat. Gemini marks no input
transcript as final and does not order it against replies. The speaker's line therefore settles
when the reply ends, at the next input, or at teardown. The heard part comes from played Discord
frames.

The socket declares the enabled built-in voice tools at setup. A tool call runs as the admitted
speaker through the tool registry. Gemini can send `turnComplete` before a tool returns. The room
finishes the audio stream and keeps the speaker's turn open while calls are pending or Gemini
reports `IN_PROGRESS`. The bot rechecks access before sending results to Gemini.
Deliberate Tool Mode checks triggers against the `/voice say` text or Gemini's transcript of the
utterance. For speech, the check waits up to 1.5 seconds for transcript updates to pause.
Barge-in, Gemini cancellation and socket closure cancel pending calls. Channel reads return text.
Their audience checks last until the socket closes because Gemini can recall a channel read in a
later reply. A private read disables channel posting for the rest of that conversation.
Managers with an eligible Google key can choose a preset in `/config > Persona > Voice`. A blank
field uses the default on the next call. Another human joining, the speaker leaving, a room move or a
lost connection ends the call. Use `/voice join` again to start a fresh conversation.
If Gemini ends an active call, the bot tells the caller why by DM. If Discord refuses the DM because
the caller has DMs closed, the bot tries the voice channel's text chat.

With `diagnostics:true`, Live times microphone admission, PCM uploads, the silence hold, incoming
Gemini audio and successful Discord packet dispatch on the bot's clock. The report keeps separate
input and model turns because a Live server message carries no input ID. Overlapping turns can
lack a latency match. Usage updates keep the token counts Gemini supplied, including audio and
text breakdowns when available. The room posts the report on teardown after a successful join.

## Voice channel conversation

The command dispatcher acknowledges `/voice join` privately before command loading and database
checks. Voice joins, moves and turns enforce Trigger Access even when Always Reply is on.
For Default and Minimal calls, the join handler validates the caller, selected persona, room permissions and eligible routes
before warm-up. The bot rechecks the shared `Voice Message and Voice Chat` permission before each
probe, which uses normal provider accounting. On a fresh join with a human in the destination, the text probe uses the persona's
sample dialogues to write a greeting for the room. The prompt identifies the member
who ran the command by their server display name. When the inviter is in the room with Minimal
privacy, the greeting can mention their visible Discord activity, including a Spotify track or
custom status. The bot reads cached activity during warm-up if it has the Guild Presences intent.
Later spoken turns do not refresh it.

A failed text or transcription probe reports the last attempted provider's access or quota
refusal privately. A failed quota lookup has a separate notice. A successful fallback suppresses
earlier failures. An empty transcript is valid for the silent transcription probe.
The speech probe synthesizes the greeting when
usable and keeps the audio. The bot rechecks room access and route selections before connecting.
Once Discord confirms the room and the voice connection is ready, the bot accepts input and plays
any buffered greeting if someone is still there. The greeting opens the call history under the persona's name. If someone
cuts it short, the bot estimates how much was heard from the audible frames sent to Discord.
An interruption before the first word leaves the history empty. Moves and repeat joins skip the greeting.

`/voice refresh` stops playback, discards unfinished turns and clears the call history, recent tool results
and transcript used for post-call memory extraction. The next turn starts with the persona's usual
instructions and an empty conversation. Refresh plays no greeting. In every mode, the command also clears
the active channel's user and server STM entries. Earlier spoken turns cannot repopulate them after refresh.

Before warm-up and again before connecting, the bot checks the privacy levels of the caller and
everyone in the destination in one database read. Full privacy prevents the join. During a call,
Discord voice-state events add and remove listeners. A new listener's microphone stays closed
until their privacy check finishes. A Full result for someone still in the room ends the session.
Partial allows speech and excludes that participant's personal memories from spoken prompts.
In a quiet room, the runner waits one second to group arrivals and departures into one spoken
reaction. During a conversation, the next reply receives pending arrivals and departures as system
messages. If the room empties, the runner keeps pending departures for the next listener in that
session. Rejoining cancels that person's pending departure. A standalone
reaction uses an eligible listener's text and speech routes and follows the usual interruption rules.
Default and Minimal calls can admit one bot selected with `whitelist_bot` through the same microphone
checks as a person. Its arrival can open the conversation with its own greeting. It counts as a
listener for restricted channel history. Only human listeners keep the empty-room timer from starting.
Membership changes add no user dialogue or caption. The last person's departure triggers no reply.
If Discord restores an unavailable guild, the bot rebuilds the room roster from the new voice states.
Turns reuse the room's privacy decisions and the cached persona settings. History from speakers who
have left uses their current privacy settings.

Changing a privacy level requires leaving the call first. On split-shard deployments the settings
write asks the other live shard owners about membership. A concurrent privacy write invalidates
the affected listener's admission.

The guild's shard owner holds the session and its active room. Slash moves check whether the
caller participates in the current call or has moderator permissions there. For native moves,
Discord authorizes the actor and the gateway supplies the destination. The session suspends
intake during either kind of move and resumes after the destination passes its checks. An
ineligible native move or removal from the voice channel ends the call. A setup or warm-up failure before
a slash move leaves the active call in place. If the destination fails after warm-up, the bot
attempts to return to the original room. The restored call keeps its history and diagnostics.

Chat admission offers an explicit trigger for the call's persona to the active voice session when the
sender is in its room and can hear it. It does this before taking the source channel's generation
lock, including when the source is the voice channel's own chat. The latest waiting typed turn uses
the call's pending slot. A spoken reply or a successful hangup handles the message in the call.
Otherwise, admission continues through the normal text path. The room's transcript setting governs
the written reply, and the speaker's original message takes the place of a speaker caption.
Direct bot mentions still target the main persona. Other matching personas can reply in text.

Only eligible text turns for the call's persona expose `relay_to_vc(channel, text)` with the current public room's name and ID.
The voice runner waits for a gap and gives the model the request, the sender's Discord display name
and the public source channel name alongside recent call history and the names of current listeners. The call generates a spoken reply
with tools disabled. Server text and speech routes keep the conversation off the outside sender's
personal endpoints. The text tool receives only the playback outcome. A room change invalidates
the request even if the bot later returns to the same channel.

A turn from text uses the call history and the source message's media, including media from its
reply target when the target's author passes privacy and blacklist checks. Media keeps the normal
model and history limits in minimal mode too. The spoken prompt names the source channel and the
voice room. In Default mode it quotes text from up to ten posts before the trigger when the bot,
sender and call audience can read the history. Minimal skips that history fetch. The excerpt follows channel blocklist, author privacy, and refresh
rules and stays out of call history. In other channels, the selected persona's text prompt records the ongoing call and
omits the room and participants when the room is private.

`stat_counters` records `voice_turn` by call mode. Default and Minimal keep the usual text stats
and count a voice turn once playback confirms that the room heard speech. Live counts one
`voice_turn` and one `model_used` when the interaction finishes and Discord has sent reply audio.
Intermediate tool responses share that count. Gemini's last usage update at each turn ending or
session close supplies token counts independently of playback.

Each answered transcription and successful synthesis records `speech_transcribed` or
`speech_synthesized` per request, including warm-up requests and individual reply clauses.
The key combines `text` or `voice_call` with the model codename, separated by a colon. Custom
endpoints use their API style because user-entered model names can contain pasted keys.
Relay synthesis counts toward the sender's stats while using the server's credentials.

### Group conversations

With two or more admitted, undeafened participants, including the selected bot,
`voiceConversation.ts` checks the joined transcript for a direct address. Persona names and
trigger words work immediately. The background clip request also asks for English and Japanese
spellings. These stay in the call and never become text triggers. The runner compares opening
and closing names with other participants' display names. Typed requests bypass this check.

The runner skips generation for speech clearly addressed to someone else, closings and short
acknowledgments. A group request for quiet pauses the conversation until a direct address or a
group cue. A heard reply opens a short follow-up window for the speakers it answered. A closing
or two other human turns end the window early.

When the addressee is unclear, the runner waits for the turn to finish before asking the model
to speak or return `<listen>`. With multiple human listeners the prompt favors silence when unsure.
With a selected bot, the bot that spoke last gives the other the lead on new open questions.
A follow-up stays with the bot that was answering. Either bot can still recognize a misheard
name from context. A peer reply can invite a playful reaction at random.

These turns, follow-ups and peer turns use one streaming request with tools disabled. The speech
filter recognizes `<listen>` across chunks and waits until the end to treat it as silence.
If the stream also contains dialogue, playback starts as soon as a clause is ready. The chat
pipeline settles usage without retrying a declined turn. Overheard speech stays in the recent call history and skips captions, short-term
memory writes and post-call extraction. Normal privacy checks still apply on reuse.

Two nearby direct requests can share a reply before playback. The waiting microphone queue keeps
one turn per speaker for up to two speakers in arrival order. A newer request replaces that
speaker's waiting turn. Stale requests expire after 15 seconds. Two turns addressed to others
clear the queue. Each instance accepts up to four autonomous peer turns before it needs a human cue.

After two consecutive turns from others in the call history, a bot can interject on the next
eligible peer turn or open question it leads. It uses the normal transcript and asks for one
short sentence. For up to three seconds after commit and again after speech starts, ordinary
overlap can queue a human turn without cutting off the interjection. A request for quiet still
stops it. Otherwise human speech takes priority over the selected bot.

For an explicit group cue, only the lead bot answers.
At the start and when resuming after a request for quiet, the lower Discord ID goes first.
This lets both instances resume even if they disagree about who spoke last.

### Microphone timing

The receiver collects Opus per speaker and holds the first 150 ms of speech while the runner checks
admission. The minimum excludes Discord's silence packets. Shorter segments are discarded locally.
Speaker and room access, rate limits, and applicable cooldown and text quota must pass before any
audio leaves the bot. Discord's speaking-end event closes a segment, and continuous audio splits at
120 seconds.

Streaming routes wait for the provider to confirm session setup, then send PCM in 100 ms chunks and
commit at segment end. One Opus decoder keeps its state across chunks. The runner checks access
before sending each chunk, at commit, and before using a final transcript. Access loss closes the
stream and discards the segment. Join probes the realtime setup alongside the batch warm-up. If a
custom endpoint refuses setup, the call uses batch for that endpoint.

The runner keeps the whole segment for batch on the same target if the socket fails or a final
misses the one-second deadline after commit. Two failures keep that route on batch for the call.
Each speaker has one socket. Sockets close after ten seconds without another segment and stop taking
segments at nine minutes. Room resets and speaker departures close the affected sockets.

Provider failures in Default and Minimal skip the affected work. Participants can keep talking and
use any routes that still work. After fallback fails, the bot sends personal-provider notices to
the speaker by DM and shared-provider notices to the voice channel's text chat. It suppresses
repeats for the same route and reason for one minute.

Custom realtime URLs use the same remote endpoint policy as batch. The bot connects to an address
returned by validation and preserves the original Host and TLS server name. Upgrade redirects
fail. Provider credentials travel in headers, and failure details are redacted before logging.

After three consecutive Discord silence packets (60 ms), the runner can start batch transcription
while the segment is still open. It uses the transcript only after the segment ends. If the speaker
continues, the runner discards the early result and transcribes the whole segment at its end.
A provider may charge for the discarded request.

Batch requests can run concurrently for consecutive segments. The runner joins the transcripts in
speech order while it waits for the turn to end. A complete cue commits once the transcripts are
ready. Neutral endings wait 700 ms in English and 600 ms in Japanese. Incomplete phrases, including
ones that end in fillers such as `ummm` or `えーっと`, wait 2.5 seconds. In both modes,
a neutral transcript without a turn-detector verdict has a one-in-five chance per microphone turn to
release the reply after 450 ms. Interruptions during playback and the next two turns after an early
reply use the usual timing. A request to wait allows up
to ten seconds. The hold runs from the last non-silent packet. Speech from the same speaker extends the turn.
Laughs and sighs can accompany a speaker's next words in the prompt. A segment with only sounds
does not request a reply.

With `VOICE_TURN_DETECTOR_BASE_URL` set, the runner sends admitted microphone audio to the
[turn detection server](/self-hosting/local-endpoints/turn-detection/) alongside STT. At each
segment end it sends up to eight seconds of 16 kHz mono PCM16. It ends the clip at the last speech
frame and fills gaps between segments using packet arrival times. If the runner detects access
loss during a segment, it leaves that audio out of the current and later detector requests. The
request has 200 ms from segment end to return a valid score.

The runner treats scores above 0.5 as complete and scores at or below 0.5 as incomplete. The
score sets the hold for a neutral transcript. If it disagrees with a complete or incomplete
transcript cue, the runner uses the neutral hold. Requests to wait keep their hold. The runner
uses text cues alone when the detector is disabled, fails, or has yet to answer when the hold
expires.

Except for group speech with no clear addressee, text generation can start when the transcript
arrives, even during an unfinished phrase. The hold releases speech synthesis, written replies,
speaker captions, call history, text quota settlement, and tool execution. New speech from the same speaker before commit
cancels the attempt and releases its text quota reservation. The next transcript starts a reply
to the joined segments. A hosted provider may charge for work done before cancellation.

Once the first room of a new call is ready, the call requests fresh English and Japanese clip
catalogs from the persona's warmed text route. It asks for up to three listening sounds and three
reactions to repeated interruptions per language. The persona's traits and sample dialogue guide
the wording and whether they stay silent. In Default mode the same request asks for one farewell
per language when the model supports tools. For enabled web search, page reading, Discord channel
reading and posting, and reminder creation, it asks for up to two wait lines per action and up to
three generic wait lines shared across those actions. MCP calls use the generic lines, except that a
`Web Search` or `URL Fetcher` MCP uses the lines of the built-in tool it replaces.
The request runs in the background and follows the warm-up's text quota rules. The selected
speech route synthesizes the clips. After trimming silence, the call keeps listening sounds up to
400 ms and spoken lines up to 1,500 ms. Moves keep the cache. Leaving clears it.

The runner can play a clip in an incomplete or asked-to-wait pause. While a selected bot
speaks continuously, the listener can also play a short acknowledgment. A peer's overlapping
acknowledgment never starts a new reply. If two bots talk over each other for 600 ms, the bot
without the lead yields outside its interjection window. An early incomplete score can
trigger playback while STT runs if a previous segment in the turn established its script. English
and Japanese use different minimum speech lengths, delays, and spacing. A clip must start within
one second of the last packet. New speech stops the clip and follows the normal turn continuation
path. A released reply takes precedence. Before reply audio starts, the runner can play one wait
line per turn. It draws from the current action's clips and the shared generic clips in the
speaker's language. It picks an unheard phrase at random, then reuses the least recently heard
phrase that fits the action. If the only option repeats the last wait line, the bot stays quiet.
Reminders get a wait line only if the save is still pending after 750 ms. Hanging up can play the farewell. The wait
line follows the reply's overlap rules, and the reply plays after it. Cached clips stay out of
history and captions.

When a speaker cuts off an audible reply with new content, their first unfinished pause has a
one-in-four chance of a listening sound, even after a short phrase. The bot aims to start 200 ms
after the last speech packet in Japanese or 300 ms in English. The usual spacing between sounds
still applies. When the same speaker cuts off three successive audible replies, the bot can play
the reaction in the speaker's language before answering their latest turn. Listening sounds, stop
requests, and answers to a question the bot finished asking do not count. A completed reply or a
different speaker cutting in breaks the streak.

New speech can also cancel a committed reply before its first audio packet goes to Discord. The
next reply uses the extended turn or includes both speakers' turns. Commit updates the original
history entry and posts only new segment captions. Microphone input during playback can interrupt the reply
and opens a turn with the usual hold. `/voice say` bypasses STT and the hold. While a reply plays,
the newest `/voice say` input that passes room and trigger access checks waits in the pending slot.

Unless the caller selected `stay:true`, the session starts a five-minute disconnect timer when it begins listening in a room with no human
members or when the last human leaves. A human joining cancels the timer. A room move starts a new
occupancy check. If the timer expires while the gateway is offline, the bot checks who is in the
room when Discord reconnects before leaving.

Default and Minimal calls keep their history during a temporary connection loss. The runner cancels
the interrupted turn. Once the guild's shard is ready, the bot retries the voice connection if
Discord still places it in the same room. It checks room access and the current listeners' privacy
before accepting audio again. Recovery preserves the empty-room deadline.

Default and Minimal calls allow spontaneous topics unless the caller sets `nudges:false`.
The room's silence timer restarts on usable speech (including laughs and sighs), admitted typed
input and playback. The room reads the selected persona's [talkativeness](/architecture/subsystems/natural-nudges/)
at activation for timing and checks it again at expiry before generation. Each lull allows one
attempt until a human speaks or types again. A request for quiet requires a direct address.

`voiceNudges.ts` uses the runner's turn classifications and follow-up window to track engagement
in the session. Responses to a spoken nudge count most. Engagement fades by half every five minutes.
It can shorten the wait and the current cooldown, and makes a return to the recent topic more likely.
Moves keep the cooldown and quiet requests. The runner appends a topic suggestion after recent
call history and asks for one or two spoken sentences. Only optional group replies offer
`<listen>`. If the model returns it during a nudge, the runner skips playback without retrying.
The turn uses the last eligible speaker's or another eligible human listener's routes and text
quota, skips microphone cooldown and has no tools. New speech
cancels the nudge before its first audio packet. The local trigger supplies no user dialogue or
caption. A heard reply enters channel short-term memory and opens the group follow-up window
to all human listeners.

`voiceTurnRouting.ts` follows the usual BYOK and fallback rules. In `default` and `minimal` calls,
join checks and spoken turns resolve the text model against `voiceChannel.id`. The speaker's
personal text model takes priority, followed by `voice_llm_id`, the persona override, the channel
override and the server default. Greetings and spoken replies use the same channel ID to load the
channel prompt and context note. In `mode:live`, Gemini uses `GEMINI_LIVE_MODEL` for speech and
skips both channel instructions. `liveVoiceRoom.ts` calls `resolveVoiceTextRoute()` only for
background memory extraction.

The cached persona configuration supplies the server's voice overrides and speaker window.
Transcription and synthesis share one speaker policy read during route preparation.
Dispatch checks permission to spend on the chosen route.
The runner checks the current speaker again before external work.
Each greeting and spoken reply sets the request's thinking level to `none` after selecting
the provider configuration. Fallback models use the same override. The provider adapter
maps it to the [lowest supported effort](/architecture/subsystems/thinking-level/).
A room change, disconnect or speaker departure invalidates affected work. Turn cancellation
follows the request through transcription, chat generation, caption sends, and playback. Custom
endpoints identified as KoboldCpp through `/api/extra/version` get a unique generation key.
Cancellation also sends that key to `/api/extra/abort`, which targets the cancelled request on a
shared server. [KoboldCpp streaming documentation](https://koboldcpp.net/docs/api/streaming/#stopping-a-generation)

The runner presents the speaker's input to chat as an impersonated turn with a persona reply.
Retries carry both attribution flags so the prompt and reply belong to the persona. The voice
channel chat receives speaker captions and written replies only if transcripts were enabled when
the room became active and current settings, room permissions, and trigger access allow them.
Playback runs independently of caption delivery. The room can also receive service warnings.

The session holds recent conversation in memory independently of captions. The spoken prompt
uses the configured speaker-turn window (six by default) and retains the persona's instructions.
Default and Minimal replies skip attachment and expression rosters, sample dialogues, and semantic memory recall.
Neither warm-up nor spoken replies load reward or punishment conditioning. Voice
turns offer the built-in web search and URL fetch tools when the server and model allow them.
Default turns that get tools also offer the server's MCPs, but only the ones already
[connected](/architecture/subsystems/tool-system/#guild-mcp-integrations), because the call would stay
silent while one connects.
If an interruption cuts off the answer, the persona can still use the [lookup excerpt](/architecture/pipelines/tool-loop/#iteration-state)
for five more triggers in that room. Each contributing speaker must still be eligible to appear
in the conversation. Turns handed off from a text message and lookups made after a channel read
are excluded from excerpt collection.
Deliberate tool mode checks intent against the transcript. Tool progress notices follow the same
room disclosure checks as written replies. If the room cannot receive the notice, the configured
thought log may receive it under its usual channel privacy rules.
Eligible moves preserve the call history. Leaving the channel or restarting the process ends the session.

Each speaker's first eligible turn checks for a reunion with the selected persona. Once the speaker
hears part of a reply, later turns in the same call skip the lookup, including after a room move.
Heard replies still update the speaker's last interaction. A fresh call checks again.

In standard mode with a tool-capable model, warm-up prepares one short goodbye per language.
When the persona calls `hang_up`, the runner lets any spoken reply finish. If the reply produced
no audio, it plays the cached goodbye in the speaker's language when available. After playback
finishes, the runner records diagnostics and ends the call through the same teardown as `/voice leave`.

`interact_with_channel` uses the Cross-Channel Messaging setting. It tries the text resolver first and
matches a spoken name against visible text channels and active threads on a miss. When the speaker
leaves out the name on a read, it uses their latest post in the Discord message cache. A send
requires a named public channel or active public thread where the speaker and bot can post.
The persona sends the requested text with mentions disabled, even when call transcripts are off.

For reads, the bot and speaker
need access to read the target. A `View Channel` denial for either a role or an individual member
makes the target private for voice lookup, so every listener needs access. The same rule keeps a
restricted voice room's name and participants out of text prompts elsewhere in the server.
A private reply stays in the call. Playback stops if someone without access joins the room during
a private reply, if a listener loses access, or if a public lookup's source becomes private.
Private thread lookups require an active thread and a live connection to Discord's thread membership
updates. Captions and shared call memory omit private replies.

The tool reads up to 10 posts, skips hidden authors, and attaches up to four images and one video
from the newest visible posts. An enhanced-context restart restores the selected model's media
capabilities for the result.

Voice turns can create one-time reminders and self-tasks with `manage_task`. The session tracks
the new IDs. The guild owner's reminder lane waits up to 30 seconds for a due reminder to play in
the same call, then uses the original channel's text chat if playback fails or nobody eligible
can hear the task. A heard reminder settles its occurrence and records the pending check-ups
in the same database write. Follow-up prompts use elapsed time from the first spoken reminder.
An admitted turn by the recipient cancels the check-ups. A room
move carries them forward. If the recipient leaves, the call ends, or the shard owner changes,
the scheduler sends one plain reminder with a ping in the original channel. The persisted
check-up keeps the same Discord message nonce through a send retry.

When a text trigger falls back after silent playback, the text turn receives any task
confirmations already written by the voice turn. Task creation stays disabled on that fallback.

Spoken prompts in both modes use recent call history and skip saved short-term memory.
Both use the names recorded with the dialogue. Only the current speaker's eligible personal memories
enter the prompt. For a turn triggered by text, the author counts as the speaker. Greetings,
voice nudges and spoken reminders skip personal memory reads. Voice caches personal memories and naming
preferences by speaker and persona lineage, and lorebook entries by server and lineage. Edits evict
affected entries across shards. Disabling personalization skips the speaker's naming lookup.
Each turn applies its own channel and keyword filters. Voice skips guild participant searches,
profiles and pending reminder lists. Default can search server documents. Minimal
skips document embeddings and tools. Spoken turns with an empty tool list also skip trigger matching.
`/voice join`
requires a mode both when starting and when moving a call. Moves made through Discord's voice
member list keep the current mode. The runner passes the mode with each spoken turn, including
speculative attempts. Both modes include the persona prompt, server memories and matching lorebooks.

After playback, the bot saves eligible heard replies even with minimal mode on or
`Speech Transcripts` off. A turn with no audible reply stays out of later STM snapshots and summaries.
Spoken replies use twice the refresh interval of typed chat and share
the same channel counter.

The session also keeps a bounded transcript of admitted speech and heard replies across room
moves. At teardown, one background structured request uses the voice text route and its credential
owner to extract long-term memories when automatic saving is enabled. A Live call adds lines only
when that route bills the same payer as the Live key. The extractor excludes
Partial and Full privacy speakers, shares the text tool's save path, and confirms saves only when
the logs channel can receive a notice from every contributing room.

The bot logs the persona's spoken replies at info level even when captions and latency diagnostics
are off. For interrupted replies, it logs the estimated words heard and the interruption marker.

Opt-in latency diagnostics hold timing samples in the active room, independently of call history
and `Speech Transcripts`. The private join reply discloses collection. Closing the room detaches
the samples and posts one Markdown attachment to that room if the bot can still send there.
The report states whether minimal mode was on and records completed turns and microphone segments.
Its model table records reply, transcription, synthesis, and turn detection models observed in the
room, including warm-up and fallbacks. Model rows and per-segment timings show the saved label
for custom endpoints and the provider name for hosted models. Both OpenAI-compatible transcription adapters
use the registered model code and honor `extra_config.model` on older registrations.
Microphone turns report the time to the first dispatched reply packet from both the last received
packet and the last packet other than Discord's Opus silence frame. Both timestamps come from
the final transcribed segment for that input. Discord voice pings measure round trips between the bot and Discord.
It includes segment gaps, counts of trailing silence packets, STT routes and batch fallbacks,
commit-to-final times, total socket open time, hold classes, and continuations. It counts early
batch requests and how often the speaker resumed. An early STT request can have a negative offset
from the last microphone packet. When the turn
detector responds, the report includes its response times and the number of neutral turns it
moved to complete or incomplete. The report counts
started and discarded text attempts by their hold class at start. When text is ready before commit,
the saved time is the interval from request to first reply text. Listener feedback adds call-wide
clip requests and kept clips, plus room counts for clips played and skipped as late. Turn rows also
record tool call counts, time spent executing tools, and wait clips played or skipped. Channel look
diagnostics count attempts, refusal statuses, and media attached.

### Spoken reply playback

The text-generation prompt places the spoken reply instructions before the last two speaker turns.
The instructions describe the delivery cues supported by the selected voice. For models with
`paired-tags`, including Fish S3 Pro and Irodori v5, playback closes and reopens active tags
at clause boundaries. Call history keeps only the spoken words for these models and retains
supported emoji or fixed bracket cues on other engines.
Captions show the spoken words. Playback strips the persona's speaker labels at the start of each
line, including after a delivery cue. The next prompt uses the same rule before adding the speaker's
name to each persona reply. The speech filter also removes hidden reasoning, code, URLs, and citation
markers. Written replies can retain links and citations.

The first stable phrase goes to synthesis while the model continues writing. Local PCM and
streamed MP3 can reach the Discord player before the provider finishes a phrase. Complete-file
voices convert after each phrase arrives. FFmpeg normalizes the samples and the Opus encoder
supplies complete 20 ms packets through a bounded queue. Playback waits through gaps between
phrases and pads the last packet. The turn log records the first packet the player sends to Discord.

Each microphone stream has its own Opus decoder. Each synthesized phrase gets a separate encoder.
Gemini Live keeps both codecs for the life of the room. For streamed speech, the bot opens the
encoder before starting FFmpeg. If playback fails, it cancels the provider stream and waits for
FFmpeg to exit.

Playback continues at speech onset and pauses after 600 ms of continuous overlap from one speaker.
Playback resumes if the transcript contains only a sound, hesitation, or acknowledgement such as
`yeah, yeah` or `うんうん`. An acknowledgement counts as an answer when it starts after a completed
question and before the next clause becomes audible. A stop phrase or other words cancel playback
and generation. In the first second of playback, content from the speaker who prompted the reply
extends their original turn. A stop phrase starts a new turn.

A pause under 400 ms resumes from the paused frame. A longer pause replays the clause from its
start or moves on when more than 70% played. For an unfinished stream, playback waits until
enough frames arrive to establish the fraction or the clause ends. The player tracks each clause's
dispatched Opus packets. On interruption, move, or disconnect, the runner saves the completed clauses
and estimates how much of the current clause played. It excludes leading and trailing silence once
synthesis finishes. An open stream uses an estimated duration. The next reply reads the saved text
and interruption marker from call history.

## Outbound synthesis (TTS)

Outbound synthesis is driven by two pathways:

- The `generate_voice_message` LLM tool, available when the active persona has a compatible voice
  assignment.
- The `/generate voice-message` slash command, which drives the speech endpoint directly without an
  LLM call.

The command, tool availability, tool assembly, and execution resolve speech targets for the
triggering user independently of the chat provider. Both callers pass the discriminated target,
source, credential ownership, and fallback context to the shared dispatcher.

Synthesis attempts retain the managed provider identity separately from the catalog provider, so
command recovery copy follows the final attempt even after a personal-to-server fallback.

Both callers converge on shared synthesis and delivery modules:

| Module | Responsibility |
|---|---|
| `src/utils/speech/voiceSourceCapabilities.ts` | Resolves which request bodies an endpoint accepts. |
| `src/utils/speech/voiceSourceResolution.ts` | Matches voice sources to the two targets and applies persona priority. |
| `src/utils/speech/voiceMessageSynthesis.ts` | Dispatches synthesis and returns generated audio and its backend. |
| `src/utils/discord/webhook/voiceMessageDelivery.ts` | Transmits native Discord voice message payloads. |

After delivery, both callers either post the transcript caption (transcript chat mode) or store the
spoken text as a `voice` record in `minimal_notice_refs`, never both, so history never carries the
speech twice. Later turns read a stored record as speech whichever mode is active, the same way they
read a transcribed user voice message, with no provider or model line. The in-memory TTS transcript
cache is not read for context, because it cannot tell whether a caption was posted.

### Source resolution and endpoint capabilities

`resolveVoiceSourceCapabilities` inspects a custom endpoint or hosted model to determine supported
request formats:

- `acceptsCloneShape`: endpoint accepts reference audio clips (`ref_audio` and `ref_text`).
- `acceptsDesignShape`: endpoint accepts text prompt instructions (`instruct`).
- `cloneInstructionsAvailable`: clone endpoints that accept delivery directives via `instruct`.

Endpoints using `tts-clone` or `breeze-tts-2` declare a `voice_mode` of `clone`, `voice-design`, or
`auto`. An `auto` endpoint accepts both shapes. Breeze uses multipart `POST /v1/audio/speech`. Voice
source selection skips saved samples without a transcript when the Clone target is Breeze. The adapter
passes Breeze's 24 kHz signed 16-bit PCM stream to the call player, which resamples and encodes it for
Discord. Voice messages wrap the PCM in WAV. Call playback retries `409` busy responses twice.
ElevenLabs models speak a saved voice ID or create a clone from a stored sample. The one-off upload
option requires a model that accepts the audio with each request. ElevenLabs has no unspoken
direction field, so its models offer no clone instructions.

Server speech routing stores an independent Design target and Clone target in `server_speech_configs`.
Each mode selects either a custom endpoint or a hosted `speech_models` row; database validation
rejects selecting both. Design accepts local `voice-design` or `auto` endpoints, registered Gemini
Design models, and OpenRouter Design models. Clone accepts local `clone` or `auto` endpoints,
ElevenLabs models, and OpenRouter Clone models. Hosted rows are never `auto`, so a hosted selection fills one slot.
Transcription continues to use `is_default`.

`speechEndpointResolver.ts` returns a discriminated hosted-model or custom-endpoint target with its
credential owner. Explicit and default hosted targets share credential acquisition: built-in providers
decrypt their saved snapshot, while a registered provider option resolves its selected scope and
model through `selection.resolveCredentials`. The saved credential provider stays separate from the
catalog provider, so a managed target can have a null stored key. Custom endpoint keys remain
connection-bound. Personal `speech_design` and `speech_clone` assignments override their server
slots independently when enabled. Disabling one mode preserves its saved model and owner, while
resolution inherits the server target for that mode. Personal Breeze endpoints are available as explicit
`/generate voice-message` overrides. They accept voice material supplied with the invocation.

Unavailable Subscription funding leaves its voice target unresolved and returns the denial for that
mode alongside the targets. Availability checks and `/status` can still inspect the usable targets;
the voice command presents the funding denial when it prevents the requested source from being used,
including when sponsorship is revoked while its modal is open.
OpenRouter omits units from speech rates, so Subscription credit covers only built-in models with
known units. The spend guard estimates Fish by UTF-8 input bytes and reserves up to 120 output
seconds for Seed Audio or 52,000 audio tokens for Qwen Next. It rejects other speech models as
`pricing_unavailable` before synthesis. Each retry gets its own estimate.

The catalogue keeps one default per provider and voice mode: Flash TTS for Google and Vertex Design,
Seed Audio 1.0 for OpenRouter Design, paid Fish S3 Pro for OpenRouter Clone, and `eleven_v4` for
ElevenLabs Clone. Migration 171 moves server and personal S2.1 Pro selections to the matching
paid or free S3 Pro model. It replaces scoped S3 Pro Clone registrations with the built-in models
and clears incompatible S3 Pro Design registrations. Replacing a live ElevenLabs key keeps the
Clone choice, while re-adding an expired key selects `eleven_v4` again. Flash-Lite and free Fish
require explicit selection. Adding a provider, including the one chosen in `/setup`, applies its
default for each mode, using matching saved credentials. Google and Vertex replace the Design slot.
OpenRouter's Design default is additive: it fills Design only when the owner has no Design target, so
adding or re-keying OpenRouter never replaces a Gemini or Vertex design. Each mode is written in its own transaction, so a Design failure
after a successful Clone leaves Clone set; retrying is idempotent. Schema upgrades preserve existing
targets, so an existing OpenRouter owner's empty Design slot stays empty until they select a Design model or
add the OpenRouter key again, which reruns the defaults and fills it.
Credentials saved before hosted speech existed receive the same defaults once, for each server and
user with no speech target, registered speech endpoint, or personal speech assignment; each mode
takes the first eligible provider in the order Google, OpenRouter, Vertex.

Activating a registration replaces every slot its mode supports in one transaction. Auto replaces
both slots with the same endpoint. Clearing one slot preserves the other. Mode edits clear unsupported
selections, and endpoint or connection deletion clears its references. The migration selects the
former default by `updated_at DESC, custom_endpoint_id DESC` and fills only its supported slots.

Both generation callers resolve saved sources against selected custom or hosted targets before synthesis.
A persona's `voice_source_priority` defaults to Clone. If the preferred source or its matching target
is unavailable, the other usable pair wins. After an automatic clone fails with an unreadable sample
or a retryable provider error, the dispatcher can try the saved description once. Voice names are display text.

The command puts an uploaded reference first, then a typed description, then saved sources in persona
priority order. Its source selection applies only to that invocation. Submission rechecks the target
and saved source; stale forms require a new invocation. Revalidation includes target kind, model
identity, catalog and credential providers, credential owner, credential revision, and a hash of the
resolved key and usage context. Managed synthesis revalidates the admitted payer and key through the
option's credential callback immediately before provider work. Tool assembly records the selected
source and target identity in the turn context; execution checks them against fresh selections and
persona state before synthesis. Delivery direction and expressiveness apply
to the selected target. An explicit source or model prevents switching to the description.

Persona > Voice keeps both source sections and priority controls available without an active target.
The workspace exposes this page to server managers and the DM owner; non-manager guild views omit it.
The description preview uses the same fenced preview as other persona text editors. Saving or clearing
a description preserves the reference sample, ElevenLabs voice ID, and priority. The reference selector's **+ Add Sample** option opens the same upload modal as `/config` >
Models, bound to the persona. A successful upload is then assigned from a persona row read after the
upload, so voice edits made during it survive. If the persona was removed or the write fails, the sample stays in the library unassigned.
The quote below the selector points to reference management.
Clear actions name and remove only their own source, even if the provider changes before the click.
The priority effect names the effective source and target and explains why a secondary source is used.
Missing or incompatible targets produce a quote notice linking to `/config` > Models while authoring stays
available. The persona picker offers the ElevenLabs catalogue whenever the server has a registered
key. A saved ElevenLabs voice ID can use a personal key while personal Clone is enabled, or the server
key, even when another model fills Clone; it then speaks with that credential's stored ElevenLabs Clone model, or `eleven_v4`. With
another Clone model selected, the available sample and design sources rank above the ElevenLabs
voice.
Saved descriptions, preset imports, and hosted synthesis share the 1,000-character description limit.

### Stored voice bindings

`SpeechRepository.ts` persists Gemini voice IDs separately from persona prompts and ElevenLabs IDs.
Binding identity includes the persona, credential snapshot and revision, transport, prompt hash, and
Cloud project/location. The synthesis model is excluded, so Flash and Flash-Lite can share a binding.
A unique index retains one active identity during concurrent creation.

ElevenLabs clones are keyed by sample, credential, and credential revision. The credential lock
serializes first use across shards, so concurrent requests reuse the same clone. Deleting the sample
retires its bindings. Credential replacement and provider removal attempt cleanup with the old key
before its bindings can be lost. The voice library imports only owned Instant Voice Clones and
publishes the normalized sample and its binding together. The binding reuses the original ID on
the importing credential. Retirement removes that binding without deleting the account's voice.

Prompt edits and credential ciphertext replacement mark bindings for deletion. Changing source
priority preserves them. Persona deletion retains the remote voice ID as a pending deletion with no
persona reference. Bindings cascade when their credential snapshot is removed, so provider cleanup
uses the old credential before replacing or removing that snapshot. Persona removal attempts cleanup
after its database write succeeds. Subsequent operations retry known pending deletions for the same
owner and credential revision; a replacement key never attempts to delete an old revision's voices.
Pending rows from older revisions or other Cloud projects or locations remain available for manual
recovery but do not affect subsequent cleanup status or repeat the original operator error. Failures for the
current credential and project remain retryable and continue to report pending cleanup. Bindings are
excluded from configuration exports and have no in-memory cache.

`googleVoiceLifecycle.ts` creates saved identities lazily and retains the binding selected by the
database's unique index. Concurrent creators delete their surplus voices. A prompt check in the save
transaction rejects an identity created while the persona's description changed. Delivery direction
does not affect identity. Successful synthesis clears the old expiry estimate because provider use
extends the voice's lifetime. A recorded expiry, or a failed synthesis followed by a confirmed missing
voice lookup, permits one recreation. Authentication, quota, and transient failures preserve identity.

One-off descriptions create temporary stored voices and delete them in `finally`. Cleanup uses a
separate bounded signal so turn cancellation cannot skip it. Failed deletions remain in the binding
store and produce an operator error with provider-console recovery instructions. A crash before the
voice ID is saved, cancellation or an ambiguous timeout during creation, or credential removal after
failed cleanup can leave a remote voice that requires manual removal in the provider console.
Cleanup has no scheduler.

### Hosted dispatcher contract

The shared dispatcher implements hosted synthesis when a request supplies a resolved `target`.
Hosted requests enforce 2,000 script, 1,000 description, and 300 delivery-direction characters, a
240-second generation deadline, and a 10 MiB decoded output ceiling. `maxOutputBytes` can impose a
smaller destination attachment limit. Reference audio uses the existing sample download and WAV
conversion owners, with byte limits checked again after conversion. Oversized references are rejected
without trimming. These limits do not establish a monetary cap.

Selecting an OpenRouter speech model rechecks the live speech catalogue. Clone also requires an
endpoint with `supports_voice_cloning`. No flag identifies text-prompted design, so Design checks
catalogue membership only. The built-in specifications in `openrouterSpeechModels.ts` take precedence
over registrations. For other Clone models the owner chooses the same script markup as for
custom endpoints. The voice tool, command examples, call playback and synthesis all use this
choice. For `paired-tags`, synthesis keeps free-form bracket cues and the seven
[Fish S3 Pro tags](https://docs.fish.audio/developer-guide/models-pricing/models/s3-pro)
out of captions and strips them on fallback to a different markup.

Only Irodori v5 uses Japanese examples and a separate `style_caption` for Voice Design.
TomoriBot recognizes Irodori by the endpoint label, model name or URL. Migration 170 marks
existing v5 endpoints in `extra_config` so they still work under unrelated names.

OpenRouter Clone sends the script in `input`, direction in `instructions`, and the reference WAV
and optional transcript in `input_references`. Design sends one prompt in `input`,
`Speaker (<description>) says, <direction>: "<script>"`, replacing inner double quotes with single
quotes. Seed Audio 1.0 accepts a 2,048-character prompt with up to 1,100 script characters to stay
within its 120-second audio cap. Qwen Next and registered Design models share a 1,100-character
limit across the entire prompt. Overflow fails locally as `script_too_long`. Neither built-in Design
model keeps a remote voice, so each message generates a fresh voice without a `speech_voice_bindings` row.

Gemini and Vertex requests keep the voice description, spoken text, and
direction separate and validate WAV output. Response reads are bounded
before JSON/base64 allocation. Audio validation rejects empty, malformed, truncated, wrong-MIME, and
oversized output. Gemini and Vertex synthesis report size-limit failures separately from malformed audio.
Hosted credentials use fixed provider origins with redirects disabled. Cancellation
reaches creation, synthesis, response reads, reference downloads, and conversion. It cannot undo
provider work already accepted.

A request's `routing` context names the user whose personal provider may pay, or `null` when only the
server may, and whether its source was explicit. `statsUserId` names who the usage counts for when
that is someone else.
After a qualifying personal provider failure, the dispatcher may resolve fresh server targets once.
The user's `personal_server_fallback_enabled` setting and the server's BYOK restriction both apply.
The dispatcher tries a compatible server source before falling back from a failed sample to the
description. A missing or unreadable sample skips a second clone attempt. Description fallback
prefers the personal Design target when available and respects server routing restrictions.
Each provider call can incur a separate charge. Invalid input and cancellation stop retries.
Delivery runs after synthesis and cannot initiate another generation.

Results retain provider, model, credential scope, and operation usage for every attempt, including a
failed personal attempt before server fallback. Creation and synthesis usage remain separate.
OpenRouter can take from a few seconds to over half a minute to index a speech generation's cost, so
a background lookup polls the generation ID with backoff for up to about two minutes. It starts after
validation for attachments or after HTTP acceptance for live streams. The spend hold
stays reserved until that lookup reports the cost and records usage. A lookup that never settles logs
a retained warning and leaves the cost unknown. The dispatcher reports synthesis success
independently of Discord delivery. The command and tool own delivery and `audio_generated` metrics for their connected
custom and hosted paths. Command receipts and tool results report the final source and target label,
including a switch to the server or to the persona's description.

The dispatcher reports failed hosted, ElevenLabs and `tts-clone` attempts through `reportProviderFailure`.
Clip preparation skips a failure the dispatcher already reported. A failed personal attempt and
its failed server fallback each produce a record. Malformed responses, network
failures and unexpected HTTP 400 and 422 responses become `log.error` records. Content refusals,
including those returned as HTTP 400, produce a `provider_failure` metric and a retained warning.
Cancellation, timeouts, local input checks, authentication, quota, rate limits and hosted HTTP 500,
502, 503 and 504 responses follow the same warning path. Other unexpected HTTP errors remain operator errors. Voice
creation is not automatically repeated because a failed request may have created a stored voice
without returning its ID. A provider `invalid_request` is told apart from a local one by the status
it carries.

`/voice join` and `/generate voice-message` use the last speech attempt to name the provider that
refused the request and to select recovery tips. The same attempt controls access to `Show Full Error`.
Only the requester can inspect a personal provider response. A server credential requires
`Manage Server`. The modal and operator diagnostics use the response with the request credential
removed. A failure converting buffered audio during warm-up gets its own TomoriBot notice and log.
During a call, a blocked voice description or speech request keeps the provider footer.
Personal failures go to the speaker by DM. Server failures and local playback errors go to the room.
The playback notice names TomoriBot as its source.

The speech tool sends the model a safe code, localized reason and recovery steps. Provider bodies
stay out of tool results and ordinary replies. A content refusal stops fallback before audio
validation. Only a refusal during voice creation identifies the description as the cause. When
synthesis fails, the script or direction may also be responsible.

## Native Discord delivery constraints

Discord voice messages must comply with strict gateway and REST requirements handled by
`src/utils/discord/webhook/voiceMessageDelivery.ts`:

- **Voice message flag:** Payloads must set message flag 8192 (`MessageFlags.IsVoiceMessage`).
- **Multipart transmission:** Attachment metadata (`waveform` and `duration_secs`) must transmit
  via raw multipart `FormData`. Discord's standard `MessagePayload` serializes attachments through a
  wrapper that drops unrecognized fields.
- **REST body passthrough:** Bot REST paths must specify `passThroughBody` so the Discord REST
  manager does not convert the `FormData` body into JSON.
- **Bare MIME types:** Discord rejects voice waveform metadata when content types contain
  parameters. Content types are normalized to bare MIME strings (such as `audio/ogg` or `audio/wav`).
- **Webhook acknowledgement:** Webhook executions require `wait=true` to retrieve the created
  message ID.

### Identity resolution

The voice tool supplies the invoking persona and explicit delivery mode to the shared persona-post
resolver. Native audio, attachment-only audio, and captions inherit that persona's last successfully
delivered own appearance in the destination channel. Main-persona sprites use webhooks, including
identity sprites. Intervening messages do not replace remembered appearance. A confirmed base revert
does replace it. Explicit user impersonation remains separate from persona appearance.

When the turn includes the persona's sprite list, the voice tool can select a sprite explicitly
through its optional `sprite` parameter. The audio and transcript use that appearance; an empty
string selects the base appearance. Omitting the parameter keeps the inherited appearance. Sprite
selection affects appearance only; supported speech delivery directions use `voice_instructions`.

The slash command has no active persona turn. It supplies a resolved base author deliberately:
main-persona audio uses the bot, and alter audio uses the selected persona's base webhook identity.
Local avatars keep their data URI through managed webhook selection. Avatar recovery finishes before
the message POST, and receipts retain the actual selected webhook and delivered avatar, including a
generic-avatar fallback.

Both callers use the same native delivery helper. It records a successful receipt only after Discord
returns a message ID. Bot delivery clears webhook continuity; an alter's bot fallback records unknown
persona authorship and preserves that alter's remembered own appearance. Threads use their parent to
select a webhook and their own ID for delivery, receipts, and remembered appearance.

Native webhook delivery can recover through bot REST and then an ordinary attachment only after
proven non-delivery or a definite Discord refusal. Every message POST uses a transport with automatic
retries disabled. A lost response, abort during a request, uncertain server response, or success
response missing its message ID ends delivery without a second POST, caption, or attachment fallback.
An unconfirmed result records no successful receipt or delivery metric. The command and tool report
a delivery failure, and the native helper never restarts synthesis. Callers keep provider usage
separate from confirmed Discord delivery. Tool cancellation is checked
after asynchronous author selection and immediately before every POST, including attachment and
caption sends. Direct held presentation sends nothing; an admitted voice tool can deliver audio and
captions while ordinary response prose remains held. An uncertain tool delivery or caption also marks
the shared turn state, so response review and model fallback cannot generate another delivery.

## Related documentation

- [Text-to-Speech self-hosting](/self-hosting/local-endpoints/text-to-speech/)
- [Speech-to-Text self-hosting](/self-hosting/local-endpoints/speech-to-text/)

## Source pointers

- `src/utils/chat/admission.ts`: Audio attachment detection and transcription dispatch during
  turn admission.
- `src/utils/voice/voiceAdmission.ts` checks speaker and room access for Default, Minimal and Gemini Live turns.
- `src/utils/voice/voiceTurnRunner.ts` runs Default and Minimal turns.
- `src/utils/voice/voiceTurnRouting.ts` resolves a speaker's models, credentials and compatible voice
  without sending a provider request.
- `src/utils/voice/spokenReplyPlayback.ts`: Clause splitting, speech cleanup, and streamed synthesis for a spoken reply.
- `src/utils/chat/generationTurn.ts`: Per-attempt turn constraints, including the spoken-reply ceiling.
- `src/utils/speech/voiceSourceCapabilities.ts`: Speech endpoint capability resolution.
- `src/utils/speech/voiceSourceResolution.ts`: Candidate voice source discovery and prioritization.
- `src/utils/speech/voiceMessageSynthesis.ts`: Multi-backend synthesis dispatcher and attempt metadata.
- `src/utils/discord/webhook/voiceMessageDelivery.ts`: Native Discord voice message payload delivery.
- `src/tools/functionCalls/generateVoiceMessageTool.ts`: Built-in LLM voice message tool.
