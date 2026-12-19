---
title: "Tool-Loop Pipeline"
sidebar:
  label: "Overview"
  groupLabel: "Tool Loop"
  order: 300
aiGenerated: true
---

`runToolLoop` drives the streaming and tool dispatch loop for one LLM generation attempt.
The chat per-turn stage [Run Generation Turn](/architecture/pipelines/chat/06-per-turn/03-run-generation-turn/)
calls `runToolLoop` for each model fallback and key rotation attempt, after context and provider
configuration are prepared. The loop coordinates repeated generation passes, tool execution,
context-enrichment restarts, and result assembly until the model finishes, a stop signal arrives,
or a guard limit is reached. The result carries delivered dialogue to post-turn effects, which own
[background short-term memory summaries](/architecture/pipelines/memory/stm/02-summary-upgrade/).

## Two tiers of loop control
<!-- anchor: two-tiers-of-loop-control -->

Generation control is split into two distinct tiers:

1. **Outer attempt control (`runGenerationTurn`):**
   `runGenerationTurn` manages the fallback chain and API key rotation. When a generation attempt
   fails with a retryable status (`error` or `timeout`), it selects the next available key or advances
   to the next model in the fallback chain. Messages the failed attempt posted stay in Discord, and the
   replacement attempt continues the reply from that text instead of regenerating it.
   It also owns server-route fallback admission and model failure notice delivery.

2. **Inner generation and tool dispatch (`runToolLoop`):**
   `runToolLoop` operates within a single generation attempt. It repeatedly calls the provider adapter,
   dispatches requested tools, handles context-enrichment restart signals, and accumulates dialogue state.
   The loop continues until the provider emits a final response, hits a fatal error, or terminates through
   tool policy.

NovelAI text models use the stream and result stages without tool dispatch. Their provider-owned
streaming session handles bounded fragment continuation with one total output budget. The tool
loop carries no NovelAI continuation state.

## Stage flow
<!-- anchor: stage-flow -->

```mermaid
flowchart TD
  stream["Provider stream"] -->|"Final response or stop"| res["Result assembly"]
  stream -->|"Tool call"| check["Allowlist and execution checks"]
  check --> dispatch["Tool dispatch"]
  dispatch -->|"Tool history"| stream
  dispatch -->|"Context enrichment"| restart["Restart with enriched context"]
  restart --> stream
  dispatch -->|"Tool completion or failure limit"| res
```

## Stage index
<!-- anchor: stage-index -->

| Stage | Symbol | Purpose |
|---|---|---|
| [01: Stream Once](/architecture/pipelines/tool-loop/01-stream-once/) | `streamOnce` | Executes one provider generation pass with a rolling inactivity timeout |
| [02: Execute Tool Call](/architecture/pipelines/tool-loop/02-execute-tool-call/) | `executeToolCall` | Validates, gates, dispatches tools, delivers expressions, and records history |
| [03: Enhanced Context Restart](/architecture/pipelines/tool-loop/03-enhanced-context-restart/) | `handleEnhancedContextRestart` | Consumes context-enrichment signals from tool results and restarts the generation pass |
| [04: Build Result](/architecture/pipelines/tool-loop/04-build-result/) | `buildResult` | Assembles `GenerationTurnResult`, merging NovelAI scene metadata and resolving thought log identity |

## Iteration state
<!-- anchor: iteration-state -->

The loop retains tool call/response history and provider-native assistant parts for the next stream. Visible text before a tool call belongs to its history entry so replay does not ask the model to repeat it. A successful entry keeps the tool's `message` beside its `data`, so a reused outcome after fallback and the next pass both see the continuation instruction as well as the payload. Delivery state also records tools that already sent an expression or another channel response; an empty follow-up can then settle without treating that delivered output as a failure.

Provider results accumulate for final text, usage, and thought-log attribution. Error counters bound repeated tool failures. The exact state shape belongs to `runToolLoop` and `ToolHistoryEntry`.

Built-in web searches and URL reads return excerpts in `ToolResult.lookupText`. The persona can use
the three most recent excerpts for the next five distinct triggers in that text channel or voice
room. Each excerpt holds up to 4,000 characters. They sit together in a fixed reference block above
dialogue, including after the original request scrolls out of the prompt. The block changes when
a result arrives, expires or loses access. The excerpts live in process memory. Voice counts a
trigger when the speaker's turn commits and releases its excerpts when the room session ends.
Captions, short-term memory and post-call memory use the original dialogue.

## Termination conditions and policy
<!-- anchor: termination-conditions-and-policy -->

The loop terminates through one of four pathways:

1. **Provider completion (`completed`):**
   The model completes its response without requesting further tools. The accumulated response text and
   details are packaged into the final result.

2. **Cancellation or interruption:**
   A `/kill` command or a stop phrase from the turn's speaker yields `stopped_by_user`. If a new user
   message arrives while streaming, the stream yields `follow_up_interrupt` so the turn can yield to the
   incoming message.

3. **Tool-driven completion:**
   - **Explicit end turn:** If a tool result sets `endTurn: true`, the turn finishes immediately with
     `completed`.
   - **Pre-tool-text exit policy (`shouldEndAfterPreToolText`):**
     When a successful tool follows visible text streamed to Discord:
     - Tools in `TOOLS_SUPPRESS_FOLLOWUP_AFTER_PRETOOL_TEXT` end the turn if no follow-up is required.
     - Other tools and providers continue normally.
   - **Empty response resolution (`isSettledAfterTool`):**
     After visible text or direct tool output, an empty response can complete the turn if the
     preceding tool requires no follow-up. If an earlier provider attempt still owes a tool
     answer, a reaction or sticker alone leaves the turn eligible for an empty-response retry.

4. **Guard ceilings:**
   Reaching `MAX_FUNCTION_CALL_ITERATIONS` terminates the turn with `timeout`. Reaching
   `MAX_CONSECUTIVE_TOOL_ERRORS` emits the localized tool error embed and terminates with `error`.

## Verbatim tool-calling mode
<!-- anchor: verbatim-tool-calling-mode -->

For models using verbatim tool calling (assistant text with code-span or fenced tool invocations),
the provider stream adapter (`CustomStreamAdapter`) parses the tool call from text into standard
`FunctionCall` objects before yielding to the orchestrator. Normal and verbatim tool calls enter
`runToolLoop` identically at `streamResult.status === "function_call"`. Gating, timeouts, restarts,
and history assembly apply equally to both. Prompt-level verbatim adaptation (injecting the schema dump
and calling format nudge) is owned by `runGenerationTurn` during context preparation
([Verbatim Tool Definitions](/architecture/pipelines/context-build/02-native-assembly/07b-verbatim-tool-definitions/)).

## Iteration guards
<!-- anchor: iteration-guards -->

Stream and tool deadlines bound each external operation. Stream inactivity deadlines advance on progress, while first-token waiting has a separate budget. An aborted stream receives a bounded settling window before cleanup; late sends can outlive that window. Iteration and consecutive-error ceilings prevent indefinitely repeating tool requests. `toolLoop.ts` owns their values; [Stream Once](/architecture/pipelines/tool-loop/01-stream-once/) explains timeout and cancellation ownership.

## Pending response completion

With Response Drafting On, `runToolLoop` shares function history and review state across attempts.
Pre-tool narration stays pending and joins the final candidate. `completeResponse` reviews that
candidate before replaying approved presentation or requesting the bounded revision. Revision clears
pending presentation and model parts while keeping actual tool outcomes, including each tool's
message and data. Successful tools are not replayed to reconstruct a reply. Tool-only turns do not
invent prose.

Each pass receives the room left under the turn's
[held-prose ceiling](/architecture/pipelines/provider/04-orchestrator-state-machine/#held-response-presentation).
A pass that stops at that ceiling aborts its provider request, because an adapter that does not
cancel its reader on early return would keep generating undeliverable text. The reviewer packet
labels a cut candidate `pending_cut_at_length_limit` and is told the kept text will be delivered as
cut. A cut pass without reported usage records estimated author usage. After delivery,
`completeResponse` posts the ordinary `flush_limit` notice unless the replay already posted it or the
operator's `send_message_limit` caused the cut, which stays silent as it does when streaming.

Cancellation discards held text and retains the existing queued stop/follow-up handling. Result
assembly includes accepted dialogue and the actual-usage ledger; presentation carries no second
usage copy. The [tool checkpoint](/architecture/pipelines/tool-loop/02-execute-tool-call/#actual-request-review) runs before dispatch,
with correction budgets independent of final-response review.

## Source pointers
<!-- anchor: source-pointers -->

- `src/utils/chat/toolLoop.ts`: `runToolLoop`, `shouldEndAfterPreToolText`, `isSettledAfterTool`.
- `src/utils/chat/generationTurn.ts`: `runGenerationTurn` (outer fallback and key rotation coordinator).
- `src/types/provider/interfaces.ts`: `StreamResult` interface and statuses.
- `src/utils/chat/types.ts`: `GenerationTurnResult`, `ToolHistoryEntry`, and `ChatTurnContext`.
