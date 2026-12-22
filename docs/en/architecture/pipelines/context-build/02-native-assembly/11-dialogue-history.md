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
  notes --> loop["For each message in history:<br/>1. Emit date spacer if day boundary crossed<br/>2. Emit active note if index matches note target depth<br/>3. Map role (user vs model) and sender metadata<br/>4. Record media sources, indices and omissions in mediaDescriptors<br/>5. Format text: author label (resolve) + content (preserve macros)<br/>6. Push item (tagged DIALOGUE_HISTORY)"]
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
- **Stickers** carry their name on the image attachment. History simplification converts a persona
  webhook's bare sticker CDN link into that image so the persona never sees a link to copy.
  For custom expressions, dialogue history matches stored images and videos by their
  `expression-<id>` filename and shared links by exact URL. A link on its own gets no media ID.
  Recognition requires the [server sticker list](/architecture/pipelines/context-build/02-native-assembly/05-server-stickers/)
  in the prompt. The resolver expands the tool reminder before inserting sticker names so names
  cannot trigger macros.
- **Deterministic humanization**: When the Force Lowercase or Punctuation Splits toggle is on, model-role historical turns pass through `applyStableHumanizer`. It applies only the deterministic casing and semicolon normalization those toggles imply, never the randomized comma noise, preserving prefix stability for provider prompt caching.

NovelAI reads the item's `completionText` projection. History simplification preserves original
message prose in `completionContent` before adding reply references, reactions, and media hints.
Generated notices supply semantic prose or an empty string; `completionSpeaker: false` keeps
narration free of a speaker label. Merging carries this projection alongside ordinary `content`.
Other providers continue to use the annotated parts. NovelAI's fitter polishes and counts the
projection separately; see [NovelAI limitations](/architecture/integrations/novelai/limitations/).

### Media hints

`appendDialogueHistoryContext` records a `MediaDescriptor` for each image or video. Each attachment
keeps its source even when a reply includes both a quoted image and the sender's own sticker.
The media ID identifies the message that tools can fetch. For forwards and cross-channel replies
this can be the wrapper, so the ID alone cannot establish who sent an image.

Images from the same message share a media ID. `MessageIdMap` records their one-based indices before
filtering. This lets `generate_image` find a selected upload after a message edit or reject the request
if the upload disappeared.

For each model attempt, `resolveMediaForModel` combines attribution, sticker names, visibility
guidance and the caption and prompt of generated media into one hint. It labels grouped images next
to their content and keeps the indices in the hint when the model cannot see them. Only tools
available to the attempt and allowed by Deliberate Tool Mode appear in the hint. A persona's media
and labels stay together in a user turn so providers that move assistant images cannot separate the
labels from the images.

The media window is the smaller of the memory guard's window and the configured message fetch limit.
Within it, only the newest `MEDIA_IMAGE_MESSAGE_LIMIT` posts with counted images render those images
(default 3). Native stickers and emojis do not count. Only the latest occurrence of a duplicate
image renders. Omitted images retain their original references.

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
