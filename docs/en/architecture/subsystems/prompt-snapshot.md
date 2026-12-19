---
title: "Prompt Snapshot"
aiGenerated: true
---

`assemblePromptInspection()` reconstructs the prompt for a manual text reply using the current channel
history, persona and settings. It powers three commands.

- `/tool prompt snapshot` exports the reconstructed prompt and sampling parameters.
- `/context` shows context usage and offers snapshot downloads.
- `/tool estimate cost` counts the prompt and available tool schemas for the main persona.

## Permission model and privacy

Snapshot downloads and `/context` require a server. Any server member can see token counts and
segment proportions in `/context`. Downloads contain server prompts and participant memories, so
`canViewPromptText()` in `src/utils/text/promptInspection/delivery.ts` requires `ManageGuild` or the
`prompt_snapshot_enabled` member permission.

Cost estimates also work in DMs, where the invoker's Discord ID identifies the configuration.
They never return prompt text.

The shared author filter excludes messages from users with Full privacy, server-blacklisted users
and users the persona has blocked. It also excludes their linked proxy posts. A persona block can
leave a notice with the member's display name.

## Faithfulness to runtime execution

The invoker supplies the name, personal provider, tool settings and short-term memory for the turn.
The latest visible message supplies the tool trigger. Inspection reconstructs what the persona
would see now. It cannot recover a previous request.

Live chat and inspection use `historySimplifier.ts` for reset boundaries, reply targets, forwarded
messages, reactions, speaker names, date changes, media and system notices. Both restore saved
generation prompts and persona speech. Self-debug notices follow the persona's setting. A Natural
Nudges agenda appears only for the answering persona's newest opener.

Both paths resolve the planned model and Deliberate Tool Mode scope before `buildContext()`. They
share participant resolution, channel notes, roleplay restrictions, prompt layout, manual
continuation and server prefill. For ordinary providers, media resolution precedes history
truncation, which reserves room for the prefill or trailing directive. NovelAI uses its native fitter.

Inspection has no active generation or voice call.

- It fetches a fresh Discord window and reads the channel anchor without changing it. It uses cached
  voice transcripts only. It omits voice-call history, spoken instructions and relay tools.
- It reads reunion information without claiming a greeting or recording presence. It peeks at
  existing text lookup results without advancing their lifetime or creating a channel entry.
- It has no queue, regeneration anchor, borrowed trigger, reminder, conditioning interaction,
  co-responder list, manual system override or retry state. It does not simulate tool-loop restarts,
  fallback models, retry trimming or key rotation.

Inspection uses cached model limits and subscription facts. Opening a snapshot does not renew
credential activity or fetch authenticated model limits. A cold NovelAI subscription cache makes
fitted inspection unavailable until a normal request populates it. The snapshot and context commands
explain when fitting is unavailable.
Cost estimates skip subscription fitting for NovelAI because it has no usage charge. For metered
providers the cost command verifies the model and provider against the counting credential.
Both provider probes and character estimates use the assembled tool schemas.

NovelAI inspection uses native context captured before preset reassembly, the resolved personal or
server credential, and the saved response prefill. It runs the provider's allowlist, renderer, and
exact fitter without selecting a rotation key. Both formats include the final flat prompt and a
report of included, excluded, and trimmed identities, before and after input counts, the window, and
the requested and fitted output caps.
Both formats omit credential identities. Missing credentials or tokenizer assets prevent inspection.

GLM and Xialong JSON exports use `prompt` with completion parameters; Kayra and Erato use `input`
with native `parameters`. The `fitting` report accompanies each request. Its section identities
refer to source context items, so omitted instructions and trimmed memories can be distinguished
from included content. `inputTokens` is the exact local count of the final prompt; `window` is the
credential's model allowance, and `outputCap` is the fitted request limit. Native framing and
sentence-completion reserves are reported separately. These reserves consume context space but
are not added to the request's output cap.

## Output formats

Snapshots can be exported in two formats:

### Text format (`format: text`)

Generates human-readable plain text annotated with configuration locator headers:

```text
=== Persona Attributes (`/config` > Persona > Identity & Personality) ===
...attribute definitions...

=== Server Memories (`/memories`) ===
...memory entries...

=== Conversation History (system-managed) ===
...dialogue turns...
```

Header markers identify configuration commands and are annotations for readers. NovelAI text exports instead begin with the actual rendered prompt, followed by the fitting report.

### JSON format (`format: json` or `json_tools`)

Serializes the reconstructed context into provider-native request shapes:

- Google-family, Anthropic, and OpenAI-compatible serializers use request-building adapters. NovelAI exports its fitted completion or native request parameters and fitting report. Other providers without a probe builder use a generic OpenAI-style representation. Transport retries and continuation requests are outside the snapshot.
- Large media payloads are replaced with placeholders (`[BASE64_HIDDEN]`) to limit export file sizes.
- `format: json_tools` also appends provider-formatted tool definitions generated via `adapter.getAllToolsInProviderFormat()`.

### Request configuration block

Exports include provider sampling parameters constructed by `buildRequestConfig()`. They lead the file instead of the Discord message: in JSON they follow `model`, and in text they sit under a `=== Request Config (annotation, NOT part of the prompt) ===` header. For NovelAI they are the prepared request's actual parameters, including preset defaults, the fitted output cap, and foreign-speaker stops, and the fitting report follows the prompt (text) or sits under `fitting` (JSON). The server, channel, persona, provider, model, preset, and capture time also stay out of the Discord card, so the card cannot be mistaken for the prompt: text files carry them under a `=== Snapshot Info ... ===` header, and JSON files omit them so the payload stays shaped like the provider request.

- Lists active parameters (such as `temperature`, `top_p`, `max_output_tokens`, and stop sequences).
- Includes provider-specific thinking configurations (such as Anthropic adaptive thinking or Gemini thinking budgets).
- Notes explicitly disabled parameters (`disabled_params`) and tool availability.

Request configuration is reconstructed separately from streaming. NVIDIA thinking settings use the
live builder. Provider-specific transport flags, Z.ai sampling normalization and custom endpoint
options can differ. A provider without a registered tool adapter uses the OpenRouter schema format.

### Delivery

`deliverPromptSnapshot()` answers on the deferred ephemeral reply rather than by DM, because a snapshot is a one-time debugging view and not a backup. It sends a Components V2 card: Discord draws plain attachments above embeds, so the file is a File component placed after the text, which keeps it at the bottom. The card ends with a warning not to share the file, since it can contain memories and chat text.

## Context usage panel (`/context`)

The `/context` command renders a 10x20 emoji grid where each cell represents 0.5% of the model's context window:

- **Token measurement**: NovelAI uses the exact rendered input count from its fitter, with approximate segment shares. Other providers use character estimates through `tokenEstimate.ts`.
- **Segment categorization**: Maps `ContextItemTag` values into seven visual categories. The server
  info legend lists the token estimates for emoji and sticker definitions. The Tools legend
  shows how much of the schema estimate comes from built-in tools and MCP servers.
- **Window budgeting**: Ordinary providers reserve output and the generic truncation margin. NovelAI reserves its fitted output cap, native framing, and sentence-completion headroom against the actual subscription window.
- **Fitting summary**: The panel and download card share before and after input counts and report
  context removed during fitting. Generic counts use the truncator's text-only estimate after
  history selection. NovelAI also reports cuts made for its memory allowance and reductions to the
  reply cap. Downloads carry the resulting prompt.
- **Dynamic interaction**: Snapshot buttons route through global interaction handlers (`context:v1:snapshot:<personaId>:<format>`), re-evaluating member permissions on each click.

## Source pointers

- `src/commands/tool/prompt/snapshot.ts`: Snapshot export command.
- `src/commands/tool/estimate/cost.ts` supplies the counting transports and pricing.
- `src/commands/context.ts`: Context usage command.
- `src/utils/text/promptInspection/assemble.ts`: Shared prompt inspection assembly (`assemblePromptInspection`).
- `src/utils/text/promptInspection/delivery.ts`: Permission validation (`canViewPromptText`) and file delivery.
- `src/utils/text/promptInspection/serialize.ts`: Plain text and native JSON formatting.
- `src/utils/discord/ui/contextUsagePanel.ts`: Grid layout and legend rendering.
- `src/utils/provider/contextBudget.ts`: Generic truncation budgets.
- `src/providers/novelai/promptFitting.ts`: Shared NovelAI preparation and fitting.
