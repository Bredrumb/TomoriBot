---
title: "02: Admission Check"
aiGenerated: true
---

The admission stage decides whether an incoming message proceeds into a generation turn, gets queued
behind active work, or terminates immediately. It loads early server and persona state required
for turn planning.

## Flow and ownership

`evaluateChatAdmission()` in `src/utils/chat/admission.ts` inspects each normalized `ChatIncoming`.
It returns a discriminated `ChatAdmission`: runnable (`"run"`) or non-runnable (`"ignore"`, `"blocked"`,
`"queued"`, or `"error"`).

```mermaid
flowchart TD
  inc["ChatIncoming"] -->|"Suppressed / bot / easter egg?"| ign1["ignore"]
  inc -->|"Privacy-FULL / blacklisted / scope?"| blk1["blocked"]
  inc -->|"Sendability checks failed?"| blk2["blocked"]
  inc --> load["Load early TomoriState & allPersonas"]
  load -->|"Audio attachment present?"| stt["STT transcription & inline content mutation"]
  stt --> gate["evaluateAdmissionQueueAndTriggerGate()"]
  load --> gate
  gate -->|"Stop phrase from the active turn's speaker?"| stop["cancelNaturalStopTurn() → ignore"]
  gate -->|"Channel locked: eligible same-user follow-up?"| follow["queueFollowUpForLockedTurn() → queued"]
  gate -->|"Channel locked: eligible trigger & quota?"| busy["enqueueBusyChannelMessage() → queued"]
  gate -->|"Channel free & trigger matches"| run["RunnableChatAdmission { disposition: run }"]
```

### Channel scope and DM resolution

Guild channels resolve server scope directly from `guild.id`. DMs have no guild, so TomoriBot maps
each DM to a synthetic server whose identifier is the human recipient's Discord ID.

`resolveAdmissionChannelScope()` derives this identifier from `DMChannel.recipientId`, which is a property
of the channel rather than the message author. For automated turns (such as reminders or cross-channel
boomerangs), `systemTriggerIdentity` from the schedule's database record takes precedence. This ensures
turns triggered by one of Tomori's own recent messages still resolve the human user's server row.

### Sendability validation

Before loading persona configuration or calling models, guild channels pass three delivery checks in
`resolveBotSendBlock()` (`src/utils/discord/botSendBlock.ts`):

1. **Permission bits**: verifies `ViewChannel` plus `SendMessages` in standard text channels or
   `SendMessagesInThreads` in thread channels. discord.js does not apply Discord's rule that a member
   without `ViewChannel` loses every other permission, so a private channel still reports the send bit.
2. **Guild timeout**: checks `member.isCommunicationDisabled()` on the cached bot member. A timed-out bot
   retains its permission bits in Discord's bitfield, but Discord rejects sends with HTTP error 50013.
   Checking the cached member avoids a remote API call.
3. **Recent refusal cache**: checks `getBlockedSendRetryAt()` from `sendFailureCache`. This backstop catches
   channels where Discord recently refused a send with 50013 or 50001, skipping generations until
   `SEND_FAILURE_RETRY_MS` expires or a subsequent send succeeds.

These refusals are silent in the channel. `/respond` runs the same checks before acknowledging and answers
with an ephemeral notice instead of starting a turn that admission would drop. `/ping` adds the same notice
to its latency reply and makes that reply ephemeral.

### Message-proxy admission

For opted-in users, admission creates a service-scoped expectation before checking the proxy bot's guild presence. A verified repost can then replace the original while it is held. PluralKit attests the exact original; PluralBuddy cannot pair concurrent originals from one host. Verified proxy reposts pass the webhook gate, while persona and Matrix handling require a managed webhook. Privacy, quota, and cooldown checks use the attested host account. See [message-proxy integration](/architecture/integrations/message-proxy/) for matching and queue constraints.

### Persona-authored triggers

A persona's webhook post is posted by the channel's shared managed webhook, so its author ID is never a person. An organic persona-to-persona reply is credited to the person who started the self-reply chain (`joinSelfReplyChain`); with no recorded originator, admission ignores the message as `persona_chain_without_origin`. A system turn (Natural Nudges, scheduled tasks) that anchors on any webhook post other than a Matrix relay is credited to the bot account instead, and `getTopUsers` leaves the bot off leaderboards. Neither path greets anyone with a reunion note.

The member who starts a conversation pays for its replies. Each trigger has its own cascade count.
Ordinary chat, another bot's post and slash command responses leave both the payer and count alone.
A turn that borrows a message for a system task records no payer.

Admission remembers which chain a persona post joined. Queue replay, another persona answering the
same post and an empty-response retry all reuse that chain. When a turn finishes, its delivery
receipts identify replies that Discord may report after another turn starts. A requested scene
passes its own chain to each speaker because the latest channel message can belong to an exhausted
conversation.

`/impersonate persona` posts and `/generate voice-message` captions start a separate chain for the
invoker. Gemini Live captions, written replies to typed call messages and `interact_with_channel`
posts use the member who spoke or typed. A cross-channel post can trigger replies only where the
speaker has Trigger Access.

`joinSelfReplyChain` matches these posts by Discord message ID. If the gateway event arrives first,
admission waits for the send result. For one minute after an unconfirmed send, admission skips
automatic replies to unmatched persona posts in that channel. A confirmed message ID still identifies
its payer. A definite refusal leaves the conversation alone.

### Audio transcription

When a message contains audio attachments and voice transcription is enabled,
`evaluateAudioTranscriptionAdmission()` transcribes the attachment through the sender's personal
transcription model or the server's target (see [Voice System](/architecture/integrations/voice/)).

In chat mode on supported guild channels, it sends the transcript via a webhook mirroring the user's
name and avatar. Otherwise, it stores the text in `voiceTranscriptCache`. In both modes, it updates
`message.content` in place with the transcript text so downstream context builders see the spoken words.

### Admission queue and trigger gating

`evaluateAdmissionQueueAndTriggerGate()` in `src/utils/chat/admissionQueue.ts` evaluates whether the channel
is currently busy:

- **Stop phrase from the active turn's speaker**: a message that is only a stop phrase, such as
  `stop`, `wait...`, or `もういいよ`, does what `/kill` does to the channel. It posts nothing unless it
  killed a media generation, which gets the same billing notice that `/kill` shows.
  The phrase may start or end with one persona trigger word or a mention of the bot, as in
  `tomori, stop`.
  `cancelNaturalStopTurn()` aborts the turn, clears the queue, and admission returns `"ignore"`.
  Admission records the turn's abort signal when the message arrives and cancels only that turn, so a
  stop that finishes admission after its turn ended does not touch the next one. Webhook authors cannot
  stop a turn, because a Matrix bridge webhook shares one author ID across all of its users.
- **Channel is locked**:
  - If the message is an eligible conversational follow-up from the same user, it enqueues the message
    via `queueFollowUpForLockedTurn()`, signals an interrupt to active streaming, and returns `"queued"`.
    A correction that contains a stop word, such as `wait, I meant tomorrow`, takes this path. A bare
    stop phrase that did not stop the turn is never a follow-up, but it can still queue below when it
    matches a trigger.
  - If the message matches a trigger and passes rate limits and cooldowns, it enqueues the message via
    `enqueueBusyChannelMessage()` for FIFO replay and returns `"queued"`.
- **Channel is free**: verifies access rules, advances `updateAutochatCounter()` for qualifying messages in
  configured counter channels, and evaluates reply criteria. If admitted, the message returns disposition
  `"run"` and proceeds to the channel lock.

## Constraints and rationale

- **Fail-early resource protection**: sendability checks and user blacklist gates run before STT transcription
  and model requests, avoiding quota consumption on delivery targets that cannot receive a response.
- **Author-agnostic DM keys**: relying on channel recipient metadata and `systemTriggerIdentity` rather
  than message author protects DM state resolution during automated self-replies and reminders.
- **In-place content mutation**: writing transcribed text into `message.content` lets downstream prompt
  and memory builders process audio identically to standard text messages.
- **One reply-target resolution**: `resolveReferencedMessage()` loads the replied-to message once
  (cache, then REST) and verifies its webhook. The trigger gate and turn planning read that instance
  from the admission instead of the channel cache, because the capped message cache can evict the
  target while a turn waits and webhook trust is recorded per message object. A queued message is
  admitted again when it replays, so it resolves its target afresh.

## Source pointers

- `src/utils/chat/admission.ts`: `evaluateChatAdmission()` and channel scope resolution.
- `src/utils/chat/admissionQueue.ts`: `evaluateAdmissionQueueAndTriggerGate()`, stop phrase matching, and busy-channel decisions.
- `src/utils/discord/stream/sendFailureCache.ts`: refusal tracking preventing wasted generation turns.
- `src/utils/chat/triggerProcessor.ts`: trigger matching.
