---
title: "01: Context Assembly"
aiGenerated: true
---

Context assembly translates agnostic conversation items into a provider-native request and configures
generation parameters before opening the HTTP stream. It runs as the initial setup phase of
`BaseStreamAdapter.startStream()`.

## Flow and ownership

The tool loop stage [`streamOnce`](/architecture/pipelines/tool-loop/01-stream-once/) enters the
provider pipeline through `LLMProvider.streamToDiscord()`. That method instantiates the appropriate
`StreamAdapter` and delegates to `StreamOrchestrator.streamToDiscord()`, which calls
`adapter.startStream(config, context)`. The setup phase of `startStream()` builds the native request
payload before yielding raw chunks in [stage 02](/architecture/pipelines/provider/02-raw-chunk-generation/).

Context assembly handles five responsibilities:

1. **Context item translation:** `StreamContext.contextItems` (`StructuredContextItem[]`) are
   partitioned into system instructions and dialogue turns. Google adapters convert items into
   Gemini `Content[]` structures, while OpenAI-compatible adapters format standard message objects.
2. **Media processing:** Images are fetched and optimized via `fetchAndOptimizeImage()`, which drops
   any payload whose bytes are not PNG, JPEG, GIF, WebP, AVIF, or HEIF. Embed image URLs can serve
   video or HTML, and providers reject a request containing one. Motion Viewer (`process_gif`)
   extracts GIF frames with start and end times and returns them individually or in a grid.
   If the chat model lacks native video support, the tool samples video attachments into
   timestamped contact sheets. Models with image input receive the samples directly.
   Text-only models receive a description from the configured vision model.
   Google's adapters fetch and inline videos only when their size stays
   under `VIDEO_CONTEXT_MAX_INLINE_MB`; OpenRouter passes supported remote URLs or data URLs.
   Remote fetches execute through SSRF-validated network helpers.
3. **Dynamic tool declarations:** Tools prepared by `getAvailableToolsWithMCP()` pass through
   `src/tools/assembly.ts`. The assembler filters tools against model capabilities and emits native
   tool schemas attached to request options.
4. **Function history replay:** Paired calls and responses from `context.functionInteractionHistory`
   become provider-native tool exchanges. Google uses model and user turns; OpenAI-compatible APIs
   use assistant tool calls and tool-role responses. History entries retain visible pre-tool text
   and required replay fields, including Gemini thought signatures and DeepSeek reasoning content.
   `context.currentTurnModelParts` carries remaining assistant continuation parts.
5. **Stop strings and options:** `buildProviderStopStrings()` merges server `llm_stop_strings`,
   persona speaker-label patterns, and provider-native stop sequences. Generation parameters, such
   as temperature, max tokens, and thinking budgets, are applied to the request.

## Constraints and rationale

Adapters enforce strict structural constraints required by downstream model endpoints:

- **Tool response turn separation:** Vertex AI rejects user turns that combine `functionResponse`
  data with inline images or text. Google adapters emit the `functionResponse` in its own user turn
  and place tool-returned images in a subsequent user turn. OpenAI-compatible adapters construct a
  synthetic user message that carries tool images as optimized inline data URLs.
- **Expiring URL isolation:** Image serialization downloads and optimizes Discord attachments before
  embedding them, avoiding provider-side fetches of expiring URLs. Media handling remains
  provider-specific: Google's adapter can pass supported video links as `fileData`.
- **Unloaded chat images:** When an image's primary link fails, adapters try its `fallbackUri`. If no
  link loads, `UNLOADED_IMAGE_NOTICE` takes the image's place so the model does not describe an image
  it never received.
- **Google Gemma video input:** The Google adapter sends whole video files, which can include audio.
  [Gemma 4 31B and 26B A4B](https://gemma.ai/models/gemma-4/model-card/) accept video frames as
  images and lack audio input. Their catalog entries leave `seesVideos` off so `resolveMediaForModel`
  keeps the caption and media ID and omits the file. A fallback with video support can still use it.
- **OpenRouter video limit:** Requests include only the latest video with a supported URI scheme
  across user and assistant history, including multiple attachments in one turn. Earlier videos
  become omission notices while text and images remain. This conservative cap accommodates routes
  that accept one video per request until model-specific limits are available. Streaming, cost
  probes, and prompt inspection use the same serializer.
- **Expression requests:** Custom, OpenRouter and the Google SDK adapters report HTTP failures
  and pass `httpStatus` to `/expressions initialize`. The command stops on 429 and reports the
  number saved. If retries end on 503 with no expressions saved, it reports provider overload.
  Image download failures have separate diagnostics and do not trigger either notice.
- **Anthropic structured images:** Remote and inline images pass through the bounded image downloader
  and header validation before becoming base64 blocks. Unreadable, unsupported, or oversized images
  are skipped with retained warnings. Image labels preserve the original positions, and omission
  notices tell the model which images are unavailable. Successful results carry `skippedImages`, so
  expression initialization excludes those Discord IDs from writes and leaves them uninitialized.
  If every image fails, the request stops before provider submission. Diagnostics identify the
  zero-based image index, optional name, preparation stage, and available HTTP status; they exclude
  source URLs and image bytes. The base64 size cap follows
  [Anthropic's image limits](https://platform.claude.com/docs/en/build-with-claude/vision#request-limits).
- **Speaker guard reset:** Adapters initialize rolling tail buffers before streaming starts. Guard
  state belongs strictly to a single attempt and resets on each new call to `startStream()`.

## Source pointers

- `src/types/stream/interfaces.ts`: `BaseStreamAdapter`, `StreamConfig`, and `StreamContext`.
- `src/providers/google/googleStreamAdapter.ts`: `GoogleStreamAdapter.startStream` and `buildTokenCountPayload`.
- `src/providers/openaiCompatible/openaiCompatibleStreamAdapter.ts`: OpenAI-compatible context serialization.
- `src/providers/utils/stopStrings.ts`: `buildProviderStopStrings`.
- `src/tools/assembly.ts`: dynamic tool assembly and schema filtering.
