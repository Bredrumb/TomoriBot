---
title: "02: Raw Chunk Generation"
aiGenerated: true
---

The provider adapter opens the HTTP stream and yields provider-native chunks to the orchestrator.
It owns transport recovery and provider-specific preprocessing before stage 03 classifies each chunk.

## Flow and ownership

Request construction and streaming both happen inside `BaseStreamAdapter.startStream()`.
[Stage 01](/architecture/pipelines/provider/01-context-assembly/) describes request construction;
this stage covers opening and consuming the response. The adapter uses its provider SDK or fetch
implementation. Custom endpoints retain the SSRF-guarded fetch path on every retry.

The OpenAI-compatible adapter clears its per-attempt connection timeout when response headers
arrive. The [tool loop](/architecture/pipelines/tool-loop/01-stream-once/) owns the first-token
and idle deadlines, so a stream can continue as long as it makes progress.

The adapter wraps responses in `RawStreamChunk` objects with provider identity and metadata.
The [orchestrator](/architecture/pipelines/provider/04-orchestrator-state-machine/) consumes them
and calls the same adapter's `processChunk()` for
[normalization](/architecture/pipelines/provider/03-chunk-normalization/). The raw data stays in
that adapter's format until normalization.

Preprocessing handles quirks that affect delivery order or text safety. For example, Google's adapter
splits a response containing both text and a function call so the orchestrator can deliver the text
before handing the call to the tool loop. Adapters also remove overlapping text and, when the speaker
guard is enabled, hold back text that could begin another speaker's turn. Guard state belongs to one
stream and resets when a new stream starts.

OpenRouter can send usage after a tool call or content filter ends a response. The orchestrator
stops reading on either signal, so the adapter holds it until usage arrives, the SSE end marker
appears, or the body closes. This preserves the reported cost and token counts for both outcomes.

OpenRouter rechecks video and YouTube capabilities when serializing context, including context
reused by a fallback model. Unsupported video parts become a text notice. Direct video support
does not imply YouTube support. The single-video limit selects the latest supported input, so
an unsupported YouTube link cannot displace an earlier direct video.

## Custom Responses API

The connection and model ID select the request format, including on a personal override or fallback.
A mirrored base URL cannot identify a model. Streaming, structured calls, captions, summaries and
preset generation use the selected route. Learned parameter exclusions are scoped to its full URL.

`CustomResponsesStreamAdapter` sends `store: false` and retains output items privately for the
current attempt. Only a completed response can dispatch functions. The tool loop handles one call
per pass, so the adapter returns any remaining calls before sending another request. It replays
the output items once, including opaque reasoning, and pairs each result with its original
`call_id`. Usage belongs to the upstream response and is counted on the first call only.

## Shared parameter degradation
<!-- anchor: shared-parameter-degradation -->

Chat stream adapters can retry an explicit rejection of an optional parameter before output begins.
The failure can arrive over HTTP or in an error event after an SSE stream opens with `200 OK`.
Each adapter owns transport and cleanup. Once the retry produces output or usage, the
[parameter cache](/architecture/subsystems/caching/) applies the confirmed changes to later requests.
The cache ignores fields dropped in response to a generic error.

OpenRouter and OpenAI-compatible adapters also probe optional fields when an error gives no clear
cause. Each named rejection updates the request that failed and discards pending probes, so later
attempts keep earlier removals. When the endpoint requests `max_completion_tokens`, the adapter
sends the current `max_tokens` limit under that name. The queue compares bodies directly to skip
duplicates without copying inline media.

Custom Chat Completions also uses this rename for structured JSON, preset generation and
conversation summaries. An explicit HTTP 400 or 422 rejection can trigger one retry with the
same limit and all other fields intact. Private structured reviews use the learned name but
make only one attempt. The Responses API uses `max_output_tokens` throughout.

Only a specific rejection of image input or tools can remove that input for the current stream.
Generic probes keep both. On OpenRouter they also preserve the routing requirement that the backend
support the requested parameters. The cache never records image or tool rejections.

The Google and Vertex adapters share one media retry outside this ladder
(`src/providers/utils/geminiMediaFallback.ts`). When Gemini says an image could not be decoded or a
YouTube video has no supported format, the adapter replaces parts of the rejected kind with a text
notice and resends once. Gemini does not identify which attachment failed.

Fields needed to preserve the reply contract must remain mandatory. Dropping a field that changes
tool-call or reasoning replay requirements can produce a successful response that breaks the next
tool-loop request. The adapter declares these fields through `mandatoryBodyKeys`; safe optional
fields can be probed separately.

Removed images leave a text notice telling the model that an attachment was removed and that it
must not guess its contents. Known image limitations belong in the model's capability configuration;
degradation handles unexpected rejection without updating stored capabilities.

Error eligibility depends on the provider. OpenRouter permits degradation on a 502 because routing
can select an incompatible backend. Direct OpenAI-compatible adapters do not treat a 502 alone as
an incompatibility signal. NVIDIA also permits retries for opaque server errors, which its backend
can use for unsupported input. The classifier and adapter options own the exact conditions.
When a custom Chat Completions endpoint rejects reasoning with function tools, the adapter retries with
`reasoning_effort: "none"`. If that request succeeds with tools still present, later requests
that include tools send the same override, even on `Auto`. Tool-free requests keep the configured
thinking level. If the endpoint lists the effort values it accepts, the adapter retries without
`reasoning_effort` for that request. Other levels can still work, so the cache keeps no exclusion.

## Stream commitment and failures
<!-- anchor: stream-commitment-and-failures -->

A transparent retry is allowed only before the adapter commits meaningful output to its consumer:
text, reasoning, a tool-call delta, or usage. Keepalives and empty chunks do not commit the attempt.
After commitment, restarting could duplicate output or tool activity already observed downstream.

Before retrying an SSE rejection, the adapter closes the failed response and resets its per-attempt
accumulators and output guards. It suppresses that recoverable error. After commitment, or when no
retry is justified, errors pass through the normal error-chunk path to the orchestrator and the
[chat fallback flow](/architecture/pipelines/chat/06-per-turn/03-run-generation-turn/).
Degradation and recovery appear in structured logs without adding Discord notices or thought-log
entries of their own.

## Source pointers

- `src/types/stream/interfaces.ts`: `BaseStreamAdapter` and `RawStreamChunk` contracts.
- `src/providers/google/googleStreamAdapter.ts`: SDK streaming and text/function-call ordering.
- `src/providers/utils/paramDegradation.ts`: retry bodies, rejection classification, and image notices.
- `src/providers/openaiCompatible/openaiCompatibleStreamAdapter.ts` and
  `openaiCompatibleTypes.ts` in the same directory: shared transport and provider policy options.
- `src/providers/openrouter/openrouterStreamAdapter.ts`: router-specific transport and retry policy.
