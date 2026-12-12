---
title: "02.11: Dialogue History"
aiGenerated: true
---

The dialogue history contributor formats recent conversation turns, records capability-neutral media descriptors, and injects context notes and date spacers at designated dialogue depths.

## Flow and ownership

The contributor `appendDialogueHistoryContext` in `src/utils/text/context/dialogueHistory.ts` appends directly to `contextItems`:

```mermaid
flowchart TD
  hist["simplifiedMessageHistory"] --> win["Calculate media window & duplicate image indices"]
  win --> notes["Assemble active context notes<br/>(persona, channel, global, verbatim, reunion)"]
  notes --> loop["For each message in history:<br/>1. Emit date spacer if day boundary crossed<br/>2. Emit active note if index matches note target depth<br/>3. Map role (user vs model) and sender metadata<br/>4. Attach capability-neutral mediaDescriptors (within window & image limits)<br/>5. Format text: author label (resolve) + content (preserve macros)<br/>6. Push item (tagged DIALOGUE_HISTORY)"]
```

### Turn mapping and formatting

- **Role mapping**: Messages from the active persona map to `model`. During user impersonation, messages from the impersonated user ID map to `model`. All other messages map to `user`.
- **Blocked users**: Messages from users with an active persona-scoped block (`block_type = 'block'`) are replaced in history by a single `[System: ...]` notice, and reply quote annotations targeting them are suppressed.
- **Reply quotes**: Referenced message text includes recognized notices and embed previews, even when the message is outside the history window. Diagnostic embeds and unshared dice rolls stay excluded.
- **Text formatting**: Lines format as `${authorName}: ${content}`. Author names resolve macros (`identityMacroMode: "resolve"`), whereas message bodies preserve `{bot}` and `{user}` literals (`identityMacroMode: "preserve"`). This prevents template drafts typed by users from collapsing into persona names.
- **File hints**: each `documentAttachments` entry adds a `[System: ...]` part built from
  `DOCUMENT_HINT_TEMPLATE`. The native builder expands the template once with the turn's tool macro
  resolver, so the instruction to call `read_file` appears only when the turn exposes it; otherwise the
  hint says the contents are unavailable. The filename and media ID are filled in after expansion, so a
  filename is never parsed as a macro.
- **Sticker hints**: a message carrying a sticker or custom expression gets a `[System: ...]` part
  from `STICKER_HINT_TEMPLATE` that names it and `{sticker_tool}`, so the persona notices it can
  answer in kind. Native stickers carry their name on the image attachment. History simplification
  turns the bare sticker CDN link a persona webhook posts into that named image, so the persona never
  sees its own sticker as a link to copy. Custom expressions are recognized from the sticker list's
  expressions: stored media by its `expression-<id>` filename, link expressions by their exact link.
  The native builder adds the hint only when the
  [server sticker list](/architecture/pipelines/context-build/02-native-assembly/05-server-stickers/)
  is in the prompt, which keeps it out of DMs, impersonation, and servers with nothing sendable.
  Names fill in after macro expansion, so a sticker name is never parsed as a macro.
- **Deterministic humanization**: When the Force Lowercase or Punctuation Splits toggle is on, model-role historical turns pass through `applyStableHumanizer`. It applies only the deterministic casing and semicolon normalization those toggles imply, never the randomized comma noise, preserving prefix stability for provider prompt caching.

NovelAI reads the item's `completionText` projection. History simplification preserves original
message prose in `completionContent` before adding reply references, reactions, and media hints.
Generated notices supply semantic prose or an empty string; `completionSpeaker: false` keeps
narration free of a speaker label. Merging carries this projection alongside ordinary `content`.
Other providers continue to use the annotated parts. NovelAI's fitter polishes and counts the
projection separately; see [NovelAI limitations](/architecture/integrations/novelai/limitations/).

### Media descriptor emission

Instead of adapting media to a specific model's vision capabilities during context build, this stage records capability-neutral `MediaDescriptor` objects:

- **Media window**: Capped by `Math.min(memoryGuard.getMediaWindow(), configuredMessageFetchLimit)`.
- **Rendered image limits**: Messages with counted images (attachments other than emojis or stickers) are limited to the most recent `MEDIA_IMAGE_MESSAGE_LIMIT` (default 3 messages). Images exceeding this limit emit a `[System: N image(s) omitted due to rendered-image limit]` note.
- **Deduplication**: When an identical image appears multiple times within the window, earlier occurrences are omitted so only the latest occurrence renders.
- **Image selection**: Images from one post share a media ID. The prompt labels each image in a group with its one-based index. `MessageIdMap` records the original order before duplicate suppression so `generate_image` can find the selected upload after a message edit or reject the request if that upload disappeared.
- **Per-attempt resolution**: Concrete adaptation runs later in `resolveMediaForModel` during each generation attempt. That stage determines whether a descriptor becomes provider image/video parts, a blind-model notice, or a notice that names `{image_analysis_tool}` only when that attempt's model and the turn's Deliberate Tool Mode allowlist expose it.

### Context note and spacer injection

The registry applies note ordering at depths measured from the end of simplified history (`totalMessages - depth`), after each message's date spacer. These saved depths count items, independently of speaker-turn counting for the tail slot:

- **Persona and channel notes**: Persona notes and channel notes are additive; both inject when configured. The global server context note is a fallback used only when neither persona nor channel configures a note.
- **User references**: Saved persona, channel, and global notes resolve `{@userId}` with the active persona's naming preferences.
- **Verbatim tool-calling nudge**: When `shouldInjectVerbatimToolCallingNudge(tomoriState)` is true, injects `VERBATIM_TOOL_CALLING_NUDGE` at depth 3 to guide custom endpoint models on verbatim tool syntax.
- **Reunion note**: Injects a precomputed reunion note at `TIME_AWARENESS_NOTE_DEPTH` (3) when a returning triggerer has an eligible absence gap. A turn answering another persona (a self-reply chain or a later scene turn) skips it and records no presence, because the person who started the chain did not address that persona.
- **Date spacers**: Injects an absolute-date `[System: ...]` separator before any message whose server-calendar day differs from the preceding timestamped turn. The pointer to `reveal_message_metadata` sits inside `{{if tool:reveal_message_metadata}}`.

Verified proxy history uses the persisted message index to recover the stable member identity and attested host. Superseded originals are excluded. Reply references outside the history window use the same attribution lookup. Host blocks filter these messages, while names and memories belong to the member. See [message-proxy integration](/architecture/integrations/message-proxy/).

## Constraints and rationale

- **Capability-neutral history**: Decoupling media descriptors from provider vision capabilities allows the same assembled context to be evaluated across fallback models without rebuilding history.
- **Prompt cache preservation**: Bypassing randomized punctuation noise keeps history deterministic. A context note deeper than the tail slot moves relative to history each chat turn and reduces cache reuse. Relative date-spacer wording such as "yesterday" changes at server-day boundaries. Anchored selection and budget truncation are owned upstream by [Build Context](/architecture/pipelines/chat/06-per-turn/01-build-context/).
- **Hints follow the tool list**: a hint that tells the model to call a tool wraps that instruction in `{{if tool:...}}`, because history is simplified before the Deliberate Tool Mode allowlist exists. A hint written into message text at simplification time would name tools the turn never exposes.
- **Macro preservation**: Preserving identity macros in user message bodies prevents corruption when users ask personas to draft or edit prompts containing `{user}` or `{bot}`.
- **Preset reassembly**: Dialogue items are tagged `DIALOGUE_HISTORY` and `CONTEXT_NOTE_INJECTION`, which SillyTavern preset reassembly maps to the `chatHistory` marker.

## Source pointers

- `src/utils/text/context/dialogueHistory.ts`: `appendDialogueHistoryContext`.
- `src/utils/text/context/history.ts`: media descriptor filtering, timestamp formatting, and image limits.
- `src/utils/text/context/mediaResolver.ts`: `resolveMediaForModel` for per-attempt media adaptation.
- `src/utils/tools/verbatimToolCalling.ts`: `VERBATIM_TOOL_CALLING_NUDGE`.
- `src/utils/text/context/timeAwareness.ts`: `buildDateSpacer` and `TIME_AWARENESS_NOTE_DEPTH`.
