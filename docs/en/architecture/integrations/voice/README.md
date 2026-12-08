---
title: "Voice System"
sidebar:
  label: "Overview"
  groupLabel: "Voice"
aiGenerated: true
---

TomoriBot uses shared speech-to-text (STT) and text-to-speech (TTS) dispatchers for live voice
calls, audio attachments, and native Discord voice messages. Live calls use the main persona
and feed captured speech through normal chat generation before playing audio in the room.

## Architecture and endpoints

Inbound transcription uses one target per server, either a hosted `transcription_models` row or a
default custom endpoint, plus an optional personal model per sender. Outbound configuration stores an
independent Voice Design target and Voice Clone target, each a custom endpoint or hosted model:

- `transcription`: powers inbound audio transcription.
- `speech`: powers outbound voice message synthesis.

Custom endpoints support local engines (such as `tts-clone` and `openai-compatible-transcription`).
Hosted synthesis adapters support OpenRouter Fish cloning, ElevenLabs cloning, OpenRouter Seed Audio
Voice Design, direct Gemini Voice Design, and standard Vertex Voice Design with a `global` location.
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

## Voice channel conversation

The command dispatcher acknowledges `/voice join` privately before command loading and database
checks. The join handler validates the caller, main persona, room permissions and eligible routes
before warm-up. The bot rechecks the shared `Voice Message and Voice Chat` permission before
each probe, which uses normal provider accounting. It discards the outputs and rechecks room
access and route selections before connecting. A call accepts input only after the listening notice reaches
the voice channel's own chat.

The guild's shard owner holds the session and its active room. Slash moves check whether the
caller participates in the current call or has moderator permissions there. For native moves,
Discord authorizes the actor and the gateway supplies the destination. The session suspends
intake during either kind of move. An eligible destination receives its own listening notice
before intake resumes. If eligibility or notice delivery fails after a native move, the session
ends. A setup or warm-up failure before a slash move leaves the active call in place. If the
destination fails after warm-up, the bot attempts to return to the original room and posts a
fresh listening notice before accepting input there. The restored call keeps its history and
diagnostics.

The receiver collects Opus per speaker and holds the first 150 ms of speech while the runner checks
admission. The minimum excludes Discord's silence packets. Shorter segments are discarded locally.
Speaker and room access, rate limits, and applicable cooldown and text quota must pass before any
audio leaves the bot. Discord's speaking-end event closes a segment, and continuous audio splits at
120 seconds.

Streaming routes wait for the provider to confirm session setup, then send PCM in 100 ms chunks and
commit at segment end. One Opus decoder keeps its state across chunks. The runner checks access at
commit and again before using a final transcript. Join probes the realtime setup alongside the batch
warm-up. If a custom endpoint refuses setup, the call uses batch for that endpoint.

The runner keeps the whole segment for batch on the same target if the socket fails or a final
misses the one-second deadline after commit. Two failures keep that route on batch for the call.
Each speaker has one socket. Sockets close after ten seconds without another segment and stop taking
segments at nine minutes. Room resets and speaker departures close the affected sockets.

Custom realtime URLs use the same remote endpoint policy as batch. The bot connects to an address
returned by validation and preserves the original Host and TLS server name. Upgrade redirects
fail. Provider credentials travel in headers, and failure details are redacted before logging.

The runner joins a speaker's segment transcripts while it waits for the turn to end. A complete
cue commits as soon as STT returns. Neutral endings wait 700 ms in English and 600 ms in Japanese.
Incomplete phrases wait two seconds, and a request to wait allows up to ten seconds. The hold
runs from the last packet and speech from the same speaker extends the turn. Laughs and sighs
can accompany a speaker's next words in the prompt. A segment with only sounds does not request
a reply.

New speech can cancel a reply before its first audio packet reaches the player. The next reply
uses the extended turn or includes both speakers' turns. Admission updates the original history
entry and posts only new segment captions. `/voice say` bypasses STT and the hold. While a reply
plays, the queue keeps the newest eligible waiting input.

The session starts a five-minute disconnect timer when it begins listening in a room with no human
members or when the last human leaves. A human joining cancels the timer. A room move starts a new
occupancy check, and a brief voice reconnect preserves the current timer.

`voiceTurnRouting.ts` uses the ordinary server and personal provider rules, including BYOK,
fallback, and the main persona's model selection. Saved voice-channel overrides apply to the
server route for their stage. The runner checks the current speaker again before external work.
A room change, disconnect or speaker departure invalidates affected work. Turn cancellation
follows the request through transcription, chat generation, caption sends, and playback.

The runner presents the speaker's input to chat as an impersonated turn with a persona reply.
Retries carry both attribution flags so the prompt and reply belong to the persona. The voice
channel chat receives speaker captions and written replies only if the listening notice disclosed
transcripts and the current setting and room permissions allow them. A room disclosed as private
needs a fresh listening notice to begin posting transcripts. Playback runs independently of
caption delivery. The room can also receive service warnings.

The session holds recent conversation in memory independently of captions. The spoken prompt
uses the configured speaker-turn window (six by default) and retains the persona's instructions.
It skips tools, attachment and expression rosters, sample dialogues, and semantic memory recall.
Eligible moves preserve the call history. Leave, disconnect, and process restart end the session.

Opt-in latency diagnostics hold timing samples in the active room, independently of call history
and `Speech Transcripts`. The listening notice discloses collection. Closing the room detaches
the samples and posts one Markdown attachment to that room if the bot can still send there.
The report records completed turns and microphone segments. It includes segment gaps, counts of
trailing silence packets, STT routes and batch fallbacks, commit-to-final times, total socket open
time, hold classes, and continuations.

### Spoken reply playback

The same text-generation prompt describes delivery cues the selected voice supports. A streamed
filter keeps supported tags or emoji in the synthesis request, or moves a leading direction to the
adapter's direction field. Captions and call history omit technical cues. Hidden reasoning and
code stay out of speech.

The first stable phrase goes to synthesis while the model continues writing. Local PCM and
streamed MP3 can reach the Discord player before the provider finishes a phrase. Complete-file
voices convert after each phrase arrives. FFmpeg normalizes the samples and the Opus encoder
supplies complete 20 ms packets through a bounded queue. Playback waits through gaps between
phrases and pads the last packet. The turn log records when the first packet is queued. Measuring
the first audible word requires a listener in Discord.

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

Endpoints using the `tts-clone` API style declare a `voice_mode` of `clone`, `voice-design`, or
`auto`. An `auto` endpoint accepts both clone and design request shapes on a single endpoint URL.
ElevenLabs models speak a saved voice ID or create a clone from a stored sample. The one-off upload
option requires a model that accepts the audio with each request. ElevenLabs has no unspoken
direction field, so its models offer no clone instructions.

Server speech routing stores an independent Design target and Clone target in `server_speech_configs`.
Each mode selects either a custom endpoint or a hosted `speech_models` row; database validation
rejects selecting both. Design accepts local `voice-design` or `auto` endpoints, registered Gemini
Design models, and admitted OpenRouter Design models. Clone accepts local `clone` or `auto` endpoints,
ElevenLabs models, and admitted Fish models. Hosted rows are never `auto`, so a hosted selection fills one slot.
Transcription continues to use `is_default`.

`speechEndpointResolver.ts` returns a discriminated hosted-model or custom-endpoint target with its
credential owner. Explicit and default hosted targets share credential acquisition: built-in providers
decrypt their saved snapshot, while a registered provider option resolves its selected scope and
model through `selection.resolveCredentials`. The saved credential provider stays separate from the
catalog provider, so a managed target can have a null stored key. Custom endpoint keys remain
connection-bound. Personal `speech_design` and `speech_clone` assignments override their server
slots independently when enabled. Disabling one mode preserves its saved model and owner, while
resolution inherits the server target for that mode. Personal local endpoints are unsupported.

The catalogue keeps one default per provider and voice mode: Flash TTS for Google and Vertex Design,
Seed Audio 1.0 for OpenRouter Design, paid Fish S2.1 Pro for OpenRouter Clone, and `eleven_v4` for
ElevenLabs Clone. `speechModelScriptMarkup` in `speechEndpointResolver.ts` tells the script prompt
whether a hosted model performs bracket cues; ElevenLabs strips them before `eleven_multilingual_v2`
speaks. Replacing a live ElevenLabs key keeps the Clone choice, while re-adding an expired key selects
`eleven_v4` again. Flash-Lite and free
Fish require explicit selection. Adding a provider, including the one chosen in `/setup`, applies its
default for each mode, using matching saved credentials. Google and Vertex replace the Design slot.
OpenRouter's Design default is additive: it fills Design only when the owner has no Design target, so
adding or re-keying OpenRouter never replaces a Gemini or Vertex design. Each mode is written in its own transaction, so a Design failure
after a successful Clone leaves Clone set; retrying is idempotent. Schema upgrades preserve existing
targets, so an existing OpenRouter owner's empty Design slot stays empty until they select Seed or
add the OpenRouter key again, which reruns the defaults and fills it.
Credentials saved before hosted speech existed receive the same defaults once, for each server and
user with no speech target, registered speech endpoint, or personal speech assignment; each mode
takes the first eligible provider in the order Google, OpenRouter, Vertex.

Activating a registration replaces every slot its mode supports in one transaction. Auto replaces
both slots with the same endpoint. Clearing one slot preserves the other. Mode edits clear unsupported
selections, and endpoint or connection deletion clears its references. The migration selects the
former default by `updated_at DESC, custom_endpoint_id DESC` and fills only its supported slots.

Both generation callers resolve saved sources against selected custom or hosted targets before synthesis.
A persona's `voice_source_priority` defaults to Design; if that saved source or its matching target
is unavailable, the other usable pair wins. Existing Auto personas with a sample and no
`VoiceDesign` marker migrate to Clone priority. Voice names are display text.

The command puts an uploaded reference first, then a typed description, then saved sources in persona
priority order. Its source selection applies only to that invocation. Submission rechecks the target
and saved source; stale forms require a new invocation. Revalidation includes target kind, model
identity, catalog and credential providers, credential owner, credential revision, and a hash of the
resolved key and usage context. Managed synthesis revalidates the admitted payer and key through the
option's credential callback immediately before provider work. Tool assembly records the selected
source and target identity in the turn context; execution checks them against fresh selections and
persona state before synthesis. Delivery direction and expressiveness apply
to the selected target. Neither caller retries synthesis through the other slot after a failure.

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

OpenRouter Clone requests inline reference bytes and MP3 output. Seed interprets `input` instead of
reading it aloud and ignores `instructions`, so an OpenRouter Design request sends one composed prompt,
`Speaker (<description>) says, <direction>: "<script>"`, with inner double quotes turned into single
quotes. `openrouterSpeechModels.ts` records each admitted model's request shape, Fish's bracket-tag
script markup (other hosted models take plain scripts), Seed's
2,048-character prompt ceiling (shared by the description, direction, and script), and a
1,100-character script ceiling measured against OpenRouter's 120-second audio cap, which it enforces
with a 400 before generating. Either overflow fails before any request as `script_too_long`, which shows a dedicated notice and does not start server
fallback. Seed keeps no remote voice, so it samples the voice again for every message and never writes
`speech_voice_bindings`. Selecting an OpenRouter model rechecks the live catalogue; Clone also requires
an endpoint with `supports_voice_cloning`, while Design checks presence only because no endpoint flag
describes text-prompted design. Gemini and Vertex requests keep the voice description, spoken text, and
direction separate and validate WAV output. Response reads are bounded
before JSON/base64 allocation. Audio validation rejects empty, malformed, truncated, wrong-MIME, and
oversized output. Gemini and Vertex synthesis report size-limit failures separately from malformed audio.
Hosted credentials use fixed provider origins with redirects disabled. Cancellation
reaches creation, synthesis, response reads, reference downloads, and conversion. It cannot undo
provider work already accepted.

A request's `routing` context identifies the triggering user and whether its source was explicit.
After a qualifying personal provider failure, the dispatcher may resolve fresh server targets once.
The user's `personal_server_fallback_enabled` setting and the server's BYOK restriction both apply.
Saved persona sources are resolved again against server targets in persona priority order; an explicit
source stays fixed and requires a compatible target. Invalid input, cancellation, and successful
synthesis do not start fallback. Delivery runs after synthesis and cannot initiate another generation.

Results retain provider, model, credential scope, and operation usage for every attempt, including a
failed personal attempt before server fallback. Creation and synthesis usage remain separate.
OpenRouter can take from a few seconds to over half a minute to index a speech generation's cost, so
a background lookup polls the generation ID with backoff for up to about two minutes. It starts after
validation for attachments or after HTTP acceptance for live streams. The spend hold
stays reserved until that lookup reports the cost and records usage. A lookup that never settles logs
a retained warning and leaves the cost unknown. The dispatcher reports synthesis success
independently of Discord delivery. The command and tool own delivery and `audio_generated` metrics for their connected
custom and hosted paths. Command receipts and tool results report the final source and target label,
including server fallback: a custom endpoint's label or a hosted model's codename.

The dispatcher reports every failed hosted or ElevenLabs attempt through `reportProviderFailure`, so a
failed personal attempt and its server fallback each produce a record. Provider 400 and 422 responses,
malformed responses, and network failures become `log.error` records carrying the provider status and
response body, with the request's own key removed. Cancellation, timeouts, local input checks,
authentication, quota, rate-limit refusals, and hosted HTTP 500, 502, 503, and 504 responses become a
`provider_failure` metric and a warning. Other unexpected HTTP errors remain operator errors. Voice
creation is not automatically repeated because a failed request may have created a stored voice
without returning its ID. A provider `invalid_request` is told apart from a local one by the status
it carries. The command's failure notice offers that same detail behind **Show Full Error**, gated
like the chat error modal: Manage Server for a server credential, and only the requester for a personal
one. The voice tool returns a classified reason, a safe provider code when available, and recovery
guidance to the model. Recognized content rejections, including `PROHIBITED_CONTENT`, are preserved
before audio validation and do not trigger server fallback. Raw provider detail stays out of tool
results because the model reads them.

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
- `src/utils/voice/voiceTurnRunner.ts` runs admitted voice turns.
- `src/utils/voice/voiceTurnRouting.ts` resolves a speaker's models, credentials and compatible voice
  without sending a provider request.
- `src/utils/voice/spokenReplyPlayback.ts`: Clause splitting, speech cleanup, and streamed synthesis for a spoken reply.
- `src/utils/chat/generationTurn.ts`: Per-attempt turn constraints, including the spoken-reply ceiling.
- `src/utils/speech/voiceSourceCapabilities.ts`: Speech endpoint capability resolution.
- `src/utils/speech/voiceSourceResolution.ts`: Candidate voice source discovery and prioritization.
- `src/utils/speech/voiceMessageSynthesis.ts`: Multi-backend synthesis dispatcher and attempt metadata.
- `src/utils/discord/webhook/voiceMessageDelivery.ts`: Native Discord voice message payload delivery.
- `src/tools/functionCalls/generateVoiceMessageTool.ts`: Built-in LLM voice message tool.
