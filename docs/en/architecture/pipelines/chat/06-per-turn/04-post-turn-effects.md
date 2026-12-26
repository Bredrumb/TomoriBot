---
title: "06.4: Post-Turn Effects"
aiGenerated: true
---

The post-turn stage executes side effects after generation finishes. It coordinates empty-response
retries, text quota settlement, self-reply tracking, short-term memory caching, thought logging,
cross-channel boomerangs, and usage statistics.

## Flow and ownership

`runPostTurnEffects()` in `src/utils/chat/postTurnEffects.ts` runs after `runGenerationTurn()` settles:

```mermaid
flowchart TD
  in["ChatTurnContext & GenerationTurnResult"] --> s1["1. recordReunionPresence()<br/>commits or releases triggerer presence claim"]
  s1 --> s2["2. maybeScheduleEmptyResponseRetry()<br/>re-enters tomoriChat(skipLock=true) on empty output"]
  s2 --> s3["3. settleTextQuota()<br/>keeps the reservation for a reply or releases it"]
  s3 --> s4["4. updateSelfReplyBookkeeping()<br/>updates last-responded persona and chain counters"]
  s4 --> s5["5. writeShortTermMemory()<br/>captures dialogue and schedules a summary when due"]
  s5 --> s6["6. emitThoughtLog()<br/>sends reasoning or BYOK attribution embeds"]
  s6 --> s7["7. scheduleBoomerangFollowUp()<br/>schedules cross-channel re-entry via setImmediate"]
  s7 --> s8["8. rememberLastReplyUsage()<br/>caches prompt token usage for /context inspection"]
  s8 --> s9["9. recordUsageStats()<br/>fire-and-forget dispatch of turn & token metrics"]
```

### Side effect sequence

1. **Reunion presence**: `recordReunionPresence()` commits or releases the direct-triggerer presence
   claim before an empty response retry rebuilds context. Voice replies record presence when
   playback delivers speech. An interruption before the first word leaves the reunion available.
2. **Empty-response retry**: if `result.status === "empty_response"` and `retryCount < MAX_EMPTY_RESPONSE_RETRIES` (2):
   - Waits `EMPTY_RESPONSE_RETRY_DELAY_MS` (1000ms).
   - If caused by a speaker guard trigger or foreign speaker label leak, it prepends a speaker-guard directive
     via `buildSpeakerGuardRetryDirective()`.
   - Re-enters `tomoriChat()` with `skipLock=true`, incremented `retryCount`, pinned persona, and carried
     expression delivery receipts so already-posted stickers or reactions are not duplicated.
   - Keeps `interact_with_target` disabled if the turn already used it. A retry can finish the
     text reply without repeating the gesture or charging for another illustration.
   - Upon retry exhaustion, deliberate turns post a warning embed while passive autochat turns stay silent.
3. **Text quota settlement**: `settleTextQuota()` checks whether text quota was reserved during admission
   and whether the turn delivered text or any provider call answered. Either keeps the reserved unit as the
   charge and marks the trigger key consumed in `textQuotaTriggerStates`, so a turn that only called tools,
   hit the iteration cap, or was stopped still counts as one reply. The last turn of a plan releases an unspent reservation through
   `releaseTextQuotaForTrigger()`. A lone personal-route turn keeps it, because a queued server persona job
   from the same trigger may still spend it.
4. `updateSelfReplyBookkeeping()` records the last persona to reply on the turn's chain. A delivered
   turn consumes one slot whether it sends text, a tool response such as a voice message, or both.
   Scene turns, reminders and manual turns that are neither persona jobs nor member requests are exempt.
5. **Short-term memory write**. `writeShortTermMemory()` records delivered dialogue per persona
   and advances the scope's cadence counter. A turn that ends in an error or timeout can contribute
   delivered text. An eligible reply can also schedule a
   [background summary](/architecture/pipelines/memory/stm/02-summary-upgrade/) using the finishing
   attempt's credentials. For spoken turns, the write waits for the voice runner to confirm what
   played. The write runs in the background and includes committed replies interrupted during
   generation when the room heard audio.
6. **Thought log emission**: if a thought-log channel is configured in a guild text channel, `emitThoughtLog()`
   sends reasoning and duration details via `sendThoughtLogEmbed()`. When personal BYOK or the model randomizer
   was used, the embed names the user's provider or the model that answered, and a turn without reasoning
   still gets a standalone attribution embed. Like tool notices and image diagnostics, it
   copies only when `canMirrorToThoughtLog()` confirms the log is in the same guild and everyone there can
   already read the source channel (or a public thread's parent) with no `ViewChannel` deny overwrite.
   The bot cannot list who reads the log, so a private thread, a private-listed channel, or an
   undeterminable audience is never mirrored. Each refusal logs its reason, at warn level only for an
   undeterminable audience.
7. **Boomerang follow-up**: if the turn invoked the cross-channel message tool, `scheduleBoomerangFollowUp()`
   consumes the pending boomerang. It schedules a re-entry in the source channel via `setImmediate`,
   retaining the original invoker for human requests. Cross-channel dispatches and thread-creation
   reports preserve the source turn's `borrowsTriggerMessage` flag. Borrowed system turns carry no
   human invoker, so an anchor author's blacklist, role whitelist, and personal credentials do not
   govern generation in either channel. `suppressSelfReply: true` suppresses the follow-up's gateway echo.
8. **Last reply token cache**: `rememberLastReplyUsage()` caches the prompt token count in `lastReplyUsageCache`
   so the `/context` command can display prompt token consumption.
9. **Usage statistics**: `recordUsageStats()` dispatches fire-and-forget database writes recording model
   usage, token counts, and delivery-gated expression stats (emojis and sprites).

## Constraints and rationale

- **Non-blocking failure tolerance**: errors in secondary side effects (such as memory writes, thought logs,
  or usage stats) are caught and logged, so completed replies are never disrupted by cache or logging errors.
- **Single quota settlement**: a trigger sequence reserves at most one text quota unit and settles it
  once. It refunds the unit only when no provider call succeeded, because a provider that answered has billed
  the work even when no text reached the channel.
- **Coordinated re-entrancy**: recursive calls explicitly declare lock behavior: empty-response retries reuse
  the active lock (`skipLock=true`), whereas cross-channel boomerangs defer execution until after lock release
  via `setImmediate`.

## Response review accounting

With Response Drafting On, `GenerationTurnResult.usageEntries` carries actual author and reviewer
usage across failed attempts, discarded drafts and cancellation. `recordUsageStats` drains
that ledger before requiring delivered dialogue and retains a recorder for late usage. Late verdicts
cannot authorize delivery. Missing usage stays unknown; discarded draft length supplies no estimate.
Reviewer counters are a subset of total tokens, so cost attribution does not bill them twice. DMs
retain their exclusion from persistent guild telemetry. Off keeps ordinary usage accounting.

For reviewed text turns, Discord-accepted presentation populates `personaResponses` for memory
and reply quotas.
Superseded drafts and held narration consume neither. Expression receipts and tool telemetry still
describe their actual effects independently of prose review.

`proseMetrics.ts` checks delivered replies locally even when drafting or rule evidence is off.
When recent conversation is enabled, delivery reuses the reviewer's history window. If drafting is
off or review failed before selecting history, it uses the privacy-filtered chat context.
Delivery counts stay separate from draft and revision verdicts, findings, omitted reports and
author and reviewer token totals. Each process flushes one nonempty `response_prose` sample per
hour to `metric_samples` and drains remaining counts on shutdown. Its `groups` array splits counts
by author model, locale and word count (under 10, 10-50, over 50). Delivery uses the sent text's
length and drafting uses the original draft's length when rewritten. Custom models share the
`other` bucket. No text, excerpts or conversation identifiers enter these counters.

Compare rule hits per delivered reply within a `ruleset_version`. Separate English phrase results
by locale, which identifies the turn's language setting and may differ from the reply language.
A pattern disappearing after revision does not establish that it caused the rewrite.

## Source pointers

- `src/utils/chat/postTurnEffects.ts`: `runPostTurnEffects()` and side effect helpers.
- `src/utils/voice/voiceTurnRunner.ts`: heard reply handoff after playback.
- `src/utils/cache/shortTermMemoryCache.ts`: short-term memory caching and cadence tracking.
- `src/utils/quota/textQuotaManager.ts`: text quota reservation and release.
- `src/utils/chat/textQuotaState.ts`: per-trigger reservation state and release helper.
- `src/utils/discord/thoughtLog.ts`: thought-log and provider attribution embeds.
