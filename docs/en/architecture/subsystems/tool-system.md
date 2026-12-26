---
title: "Tool System"
aiGenerated: true
---

The tool system owns tool registration, availability filtering, dynamic schema assembly, and execution dispatch across built-in tools and guild Model Context Protocol (MCP) integrations. The bot starts no local or stdio MCP server. Model orchestration, multi-turn tool loops, and result serialization belong to the [tool loop](/architecture/pipelines/tool-loop/).

## Registration and availability filtering

Tool registration and discovery coordinate through two core modules:

- **Registration (`src/tools/toolRegistry.ts`):** Built-in tools implement `BaseTool` and register with `ToolRegistry.registerTool()`. Provider tool adapters convert declarations only; dispatch never routes through them.
- **Availability filtering (`src/tools/availability.ts`):** `getAvailableToolsWithMCP()` provides centralized availability checks before tools are exposed to the model.

Filtering evaluates multiple layers:

1. **Provider support:** The tool must declare compatibility with the active LLM provider via `isAvailableFor(provider)`.
2. **Model capabilities:** The tool's `requiredModelCapabilities` must match active model flags in `ToolAvailabilityLlmState`.
3. **Feature flags:** Tools requiring feature flags (`requiresFeatureFlag`) are evaluated against guild configuration via `configToFeatureFlags`.
4. **Channel permissions:** Tools with `requiresPermissions` verify that the bot holds necessary Discord channel permissions (such as `SendMessages` or `UseExternalStickers`).
5. **Backend slot availability:** Assembly admits `generate_image` when at least one image model is usable. `generate_video` requires a video model slot. `generate_voice_message` requires a saved persona source with a usable matching Design or Clone target for the triggering user.
6. **Streaming context filtering:** `applyStreamContextAvailability()` evaluates live-turn constraints (`isAvailableForContext`) before schema declaration. This removes tools whose turn eligibility has lapsed (such as per-turn deduplication flags) so unavailable tools are not advertised to the model.

## Dice rolling

`roll_dice` requires `dice_rolling_enabled`, which defaults to true and is
managed through `/config` > Plugins > Available Tools. The switch controls tool
advertisement and execution independently of the `/roll` command. Both callers
use `src/utils/dice/diceRoll.ts` for validated dice notation and OS-backed random
integers, and `diceRollEmbed.ts` for their result embeds.

Migration `122_enable_dice_rolling_by_default` enables the tool once for existing
servers. The migration ledger prevents later startups from overwriting saved choices.
New setups default to enabled and can turn it off in the `/setup` feature checklist.

Dice result embeds have no title. The embed protocol reads their localized
visibility footers and admits only shared results into model history, including
prompt inspection. These footer strings must remain recognizable in stored
Discord messages after copy changes. Unshared dice embeds are excluded from Self Debug and link
preview extraction too, so a red natural 1 does not disclose an unshared roll.
Shared results become available in subsequent chat context without triggering
a reply. Tool rolls also return their structured result to the current model turn.

## Dynamic tool assembly

Before provider serialization, tools pass through `assembleToolsForContext()` in `src/tools/assembly.ts`. Most tools return their static definition unchanged. Capability-sensitive tools implement `assembleForContext(context)` and return tailored variants via `createToolVariant()`:

- `web_search`: Narrows category enums to the active search backend. SearXNG exposes all categories; Brave exposes text, image, video, and news. With neither available, the schema advertises text search only, including on OpenRouter turns.
- `manage_message` offers `pin`, `edit`, and `delete` with message management enabled. The emoji setting controls `react`, and queued reply turns suppress `reply`. Dispatch checks the selected action with refreshed settings. The handler checks Discord permissions and message ownership.
- `manage_task` and `manage_long_term_memory` share `create`, `update`, and `delete` actions. Delete takes an ID and, for long-term memory, an explicit scope. Ordinary reminder delivery suppresses all task actions. Deliberate Tool Mode also suppresses task creation on self-task delivery.
- `generate_image` lists the checked models available to the turn's credential owner. An explicit command selection pins one model. Each option is the model name, suffixed with `@<provider>` only when listed models share a name, or with the full selection key when that still collides. The schema includes a field when at least one listed model can use it. Masked edits also need an image in context. Dispatch reloads the choices, rebuilds the same names and checks the requested options against the selected model before calling a provider. The saved prompt selector `generate_image_nai` still tests for NovelAI availability and its macro expands to `generate_image`.
- When the server has style snippets, `generate_image` offers their names and purposes through
  `style_snippet`. Dispatch resolves the name against the current server list before reserving quota.
  Both image pipelines expand the snippet in the provider request. History and prompt attachments
  keep the scene and style name so later chat turns cannot recover the snippet from the saved prompt.
- `interact_with_target` can illustrate a new gesture when the turn allows `generate_image`.
  The queue carries `conditioningInteraction` to the receiving persona. If the first gesture
  had no image and the user did not opt out, that persona gets one chance to illustrate its
  reply. Returning a gesture sets `textOnly` for all later replies, even if the attempt fails.
  System turns that borrow a message keep gestures text-only and omit the message author
  from the receiving persona's next turn so the gesture cannot spend a bystander's quota.
  Its schema has no image options. Dispatch resolves the invoker's eligible personal or server
  default and the server's optional gesture style. The actor comes first and the target second.
  Standard and NovelAI images use the same server quota rules as ordinary images. Personal keys
  bypass server quota. The tool shares model checks, generation and delivery records
  with `generate_image` and uses the [gesture embed](/architecture/subsystems/command-system/)
  for delivery. The tool and slash commands use `illustrateInteraction` to pick a scene and a pair
  of expressions once per illustration. On compatible models, saved sheets take priority over
  avatars. For a user without tags or a usable sheet, the image tool tries the member's server
  avatar or, if unset, their global avatar. Full privacy excludes both. A main persona without
  tags or a usable sheet uses the bot's server or global avatar. An Alter uses its own stored
  avatar under the same conditions. If a reference fails,
  the builder renumbers the remaining images. For `feed`, if neither participant has usable
  tags or a loaded reference, the builder switches both the prompt and the aspect ratio to
  a square picture of the food. Other gestures keep the chosen scene. NovelAI uses separate
  appearance text without reference images to avoid blending identities. Faceless stand-ins
  get no expression cues.
  Only the gesture builder requests smaller images. Provider adapters choose the size after
  model selection, so the tool schema and ordinary generation keep their existing options.
  OpenRouter uses its cached image catalog to match the ratio and reference count, preferring
  the 512 tier, then 768. These tiers use the Images API because Chat Completions can reject
  the same size. GPT Image 2 takes explicit dimensions and low quality. Native Gemini 3.1 Flash
  Image and NovelAI V4.5 and V5 use model-specific sizes. Other requests keep the provider
  defaults. A smaller image still counts as one generation.
- Image references share a size budget. The tool combines character and style requests for the same image before counting references. A host can set `IMAGE_REFERENCE_MAX_COUNT` to impose a count limit. Otherwise the selected endpoint sets the count limit. The tool rejects an oversized set so image numbers in the prompt still match the submitted images.
- `generate_voice_message`: Resolves persona priority against independently inherited personal/server Design and Clone targets, then prunes markup and delivery controls for the selected target. Execution revalidates that source, target, and credential revision. Speech synthesis and delivery are shared with `/generate voice-message`; see [Voice System](/architecture/integrations/voice/).
- `use_skill` lists names and purposes for skills the server manager has enabled by filling in
  **When to Use**. Dispatch looks up the skill on the current server and rechecks that field
  before returning the prompt with any input to the current persona. The turn's tool permissions
  stay in effect. Both `/skill` and a successful `use_skill` call block further skills for that reply.

Assembly guards prevent the model from seeing unsupported parameters, while execution-time checks guard against stale configurations and crafted tool calls.

Deliberate Tool Mode and Natural Nudges retain saved selectors for the original operation groups.
For example, `create_task` admits only `manage_task` with `create`. A saved
`interact_with_recent_message` selector admits only eligible `reply` and `react` actions.
Native tools, verbatim definitions, and prompt conditionals use these groups when presenting the
available actions. Thought Logs use the selected action to identify the trigger. Capability
reports describe the current settings without the diagnostic turn's intent filter. The retired
names stay reserved for MCP collision checks.

`generate_voice_message` and `interact_with_target` also offer an optional `sprite` parameter when
the turn includes the active persona's sprite list. The parameter refers to that list without
repeating it in either schema. Execution checks the selection against both the advertised list and
the current persona sprites before synthesis or interaction writes. Omission preserves appearance
inheritance; an empty string selects the base appearance. Both tools use the shared persona delivery
resolver, which remembers the selected appearance only after successful delivery. Sprite selection
does not add speech delivery instructions.

`create_thread` reads a leading `Persona (sprite):` label in its `first_message`. It validates the
sprite before creating the thread and removes the label from the posted text. A successful post sets
the persona's remembered appearance in the new thread.

## Execution dispatch and failure boundaries

Tool execution coordinates through a single entry point: `ToolRegistry.executeTool()`.

```mermaid
flowchart TD
  call["Model tool call"] --> exec["ToolRegistry.executeTool()"]
  exec --> resolve["Resolve opaque IDs (media_id, message_id) & aliases"]
  resolve -->|"Guild MCP Manager"| mcp["guildMcpManager.executeGuildMCPFunction()"]
  resolve -->|"Built-in Tool"| builtin["tool.execute()<br/>(availability & context checked)"]
  mcp -->|"Failed Web Search MCP"| builtin
  mcp --> redact["Redact parameters & record ToolExecutionEvent"]
  builtin --> redact
  redact --> ret["Return ToolResult (success / error)"]
```

Capability credential resolution captures the active model ID with its provider from one server
settings read. Media, vision, and embedding callers use `getResolvedCapabilityModelId()` to keep that
model paired with its credentials when their turn's cached settings predate a model change.

Successful image and video generation tools return `data.provider` and `data.model` from the
resolved generation route. Detailed media captions show the source; Minimal captions keep only
their existing timing and reference details. Both modes store the provider, model and full prompt in
`minimal_notice_refs`, including plain attachment fallback deliveries, so history assembly can
restore them after a model switch or restart. These snapshots share the notice table's 30-day
retention. The `/generate image`, `/generate video`, and `/novelai generate image` commands record
their replies the same way. Custom endpoints report their configured model name when present;
NovelAI inpainting reports the inpainting variant.

History adds the caption, source and prompt to the `[System: ...]` note that introduces the image or
video in a user turn. It uses the stored source only when the caption lacks a source line in any
authored locale. These details stay out of the persona's own turn and completion text, because a
model that repeats the wording of its past turns would post the prompt in chat. Danbooru gallery
captions follow the same rule. The one exception is a plain attachment fallback whose stored record
has expired or could not be read: its visible source line stays in the persona's turn and completion
text.

Execution dispatch enforces the following rules:

1. **Alias and opaque ID resolution:** Built-in aliases (`BUILTIN_TOOL_ALIASES`) resolve to canonical names. Top-level media and message IDs resolve via `MessageIdMap` before dispatch. The image tool resolves nested IDs and selects the requested image within each message before downloading it.
2. **Guild MCP dispatch:** Advertisement and dispatch use `getGuildMCPRouting()` for the actual workspace and exact enabled registration. Only explicit `url_fetcher` and `web_search` selections can replace their corresponding built-in family. `prose_linter` registrations are never routed; only Response Drafting's rule checker calls them. Dispatch checks the family's existing `web_search_enabled` switch again. When a call to a `web_search` MCP fails and has a text `query`, dispatch runs that query through the built-in `web_search` as a text search. The MCP's error is returned when no built-in engine is set up.
3. **Built-in tool execution:** `executeBuiltInTool()` reuses the availability predicate for provider support, model capabilities, declared feature flags, live context, and declared bot permissions. Dispatch refreshes workspace feature switches before executing, including after asynchronous discovery. Unavailable or stale MCP configuration reads preserve unrelated built-ins and their aliases with those checks; remote calls and native fetch/search refuse because the current replacement selection cannot be verified. Tool code still owns target access, invoking-user authorization, quotas, and backend-specific validation. These checks preserve internal engine calls and do not create a new administrator restriction.
4. **Execution history and redaction:** Parameters are sanitized via `redactToolParametersForStorage()` before recording in `ToolExecutionEvent` history.
5. **Error handling:** Thrown exceptions are caught and wrapped in a structured `ToolResult` with `success: false` and a localized or descriptive error message. The error returns to the model turn so the persona can adapt or explain the failure; see [Execute Tool Call](/architecture/pipelines/tool-loop/02-execute-tool-call/).

## Guild MCP integrations

Guilds manage remote MCP servers through `/config` > Plugins > MCP Servers (`src/utils/mcp/mcpConfigOperations.ts`):

- **Connection pooling and lifecycle:** `GuildMcpManager` (`src/utils/mcp/guildMcpManager.ts`) connects servers lazily during tool gathering. Streamable HTTP and SSE use fresh clients bounded by `GUILD_MCP_CONNECT_TIMEOUT_MS`. Both use `guildMcpFetch.ts` for the shared URL gate, pinned DNS, same-origin requests without URL credentials, and redirect refusal. A response stops at 8 MiB before SDK JSON or SSE parsing, including discovery and internal rule checks. The cap applies cumulatively to each SSE response stream. Result envelopes must pass the SDK's schema before storage. If the SDK rejects a tool
  response, the manager logs the error and returns a localized failure to the model. It does
  not repeat the call because the remote action may have succeeded.
- **Expired sessions:** A Streamable HTTP 404 on a connection with a session ID removes the client from the pool and closes it. The next operation reconnects; stateful endpoints receive a fresh handshake without the expired session ID. Failed tool calls are never replayed automatically because they may have side effects, such as sending a message.
- **Circuit breaker quarantine:** A server that fails to connect is skipped until its quarantine ends, so an unreachable endpoint cannot spend the connect timeout on every generation turn. The quarantine starts at `GUILD_MCP_FAILURE_COOLDOWN_MS` (default 5 minutes) and grows with consecutive failures, capping at 36 times the base (3 hours by default). A transport answering 401 or 403 records the failure as `unauthorized`; anything else is `unreachable`.
- **Auto-disable:** Each failure extends a streak persisted in `failing_since` and `failure_reason`, so restarts do not reset it. Once a streak is 24 hours old, the next failure sets `is_enabled = false` and the MCP panel explains why. A successful connect, or an administrator enabling or disabling the server, clears the streak.
- **OAuth sign-in:** A registration added with a blank token whose server answers 401 can sign in through the MCP authorization flow (`src/utils/mcp/oauth/`). Two fetchers split that work. Authorization-server discovery and client registration use `createMcpOAuthDiscoveryFetch` (strict SSRF gate, HTTPS only, no redirects, byte and time caps), while MCP traffic stays on `createGuildMcpFetch`. The SDK transport gets no `authProvider`, because the SDK would send authorization-server calls through the origin-confined transport fetch, and widening that fetch would let the access token leave the MCP origin.
- **Token audience:** The authorization and token requests name the server's protected-resource identifier as `resource`, so the issued token is bound to that server. `createGuildMcpFetch` attaches it per request after the origin check, because a pooled connection outlives short access tokens. The code exchange and every refresh go only to the token endpoint recorded at discovery (`src/utils/mcp/oauth/accessToken.ts`).
- **Reauthorization:** A 401 gets one refresh and retry inside the fetch. A second 401, a grant without a refresh token, a blocked refresh, or a 403 `insufficient_scope` marks the grant `needs_reauthorization`; a scope challenge also records the union of requested and challenged scopes for the next sign-in. Tool gathering skips such rows without extending the failure streak, so auto-disable never fires for an expired grant, and the panel offers `Reconnect`.
- **In-flight sign-ins:** The PKCE verifier, recorded issuer, and pending code live in an in-memory map for 10 minutes (`src/utils/mcp/oauth/signIn.ts`). A restart or a second bot instance loses them and the admin starts again; a multi-instance deployment needs shared storage first.
- **Tool name snapshots:** Discovered tool names persist in `last_discovered_tool_names` as a bounded display cache, capped at 100 names and 128 Unicode characters per name (`mcpToolSnapshot.ts`). Live `listTools()` output remains authoritative for invocation.
- **Collision and replacement policy:** All built-in names and aliases remain reserved even when disabled. A selected `url_fetcher` may supply `fetch_url`; a selected `web_search` may supply `web_search`. Other collisions are hidden and cannot intercept dispatch. Unfamiliar discovered names retain their schemas. Prompt macros, deliberate tool filtering, follow-up handling, and execution use the same family selection. Each family permits one enabled registration. Disable the old selection before enabling its replacement. Existing duplicate family selections or duplicate tool names across servers are refused until the administrator resolves the ambiguity. With no selection, native search and fetch remain the defaults.
- **Backup for search MCPs:** An unavailable `url_fetcher` never switches to the native tool.
  When a `web_search` MCP has no usable route and a built-in search engine is set up,
  `getGuildMCPRouting()` leaves `web_search` out of `replaced`. This also applies to callers that take
  no MCP routes, such as Gemini Live. Text turns share a pending connection. If the MCP reconnects
  after a turn was offered built-in search, `builtInSearchOffered` keeps that call on the built-in
  route even when the MCP also calls its tool `web_search`.
- **Voice calls:** After a Default room activates, `openVoiceRoom()` starts MCP discovery in the
  background. The manager pools a connection only after reading its tool schemas. Provider adapters
  reuse those schemas so a spoken reply never has to repeat discovery. On turns with
  `SpokenTurn.mcpTools`, the `connected` mode offers ready tools, refreshes their idle timers and
  starts missing connections for later turns. Each spoken MCP call has a timeout of at most
  10 seconds. Minimal turns, turns without tools and Gemini Live use `none`. Live fixes its tools
  when its socket opens and runs calls through its own path.

Selected remote fetch/search servers are administrator-trusted network runtimes. Where a discovered schema identifies a URL field, the bot checks that input through the existing fetch destination gate before calling the server. This preflight cannot control the server's DNS, redirects, subresources, or download bytes. The transport controls above govern the bot's connection to that server. The MCP registration panel explains this distinction before registration.

## Web tools and network security

Minimal notices show a preview of the search query or the URL's origin and path. Fetch titles omit
credentials, query strings, and fragments. Repeat reads include the page number. Guild MCP replacements
use the same previews when they supply a string `query` or `url` for the selected tool family.

On later turns, chat history includes visible search and webpage notices from Tomori as
`[System: ...]` messages. They show what Tomori tried to look up. Only the tool result tells
the model whether the lookup succeeded. Hidden notices stay out of the original channel's history.

Web access tools enforce security boundaries before network dispatch:

- `web_search`: Tries Brave, SearXNG, and OpenRouter Search in that order and returns the first success. It stays available when none of them is set up, because the failed search is what tells the user what to add. Engine-specific tool names stay hidden from the model. On OpenRouter turns with an active credential, `openrouterEngine.ts` makes a separate search request using the active model and the Exa web plugin. It returns citation excerpts and URLs for `fetch_url`, without fetching the result pages. OpenRouter also handles `news`, `papers`, and `code` calls after an earlier engine fails, with category-specific query hints and progress notices. It skips `image`, `video`, `files`, and `music`; if their configured engines fail, the model receives the localized category-unavailable result. The request shares `WEB_SEARCH_TIMEOUT_MS` and turn cancellation; credentials go only to OpenRouter's fixed endpoint, with redirects refused. Search uses OpenRouter credits even for free chat models. Search results are untrusted model input.
  A managed provider denial ends the search. `notifyProviderToolFailure()` owns its notice and
  `dispatcher.ts` returns the typed denial to the caller. For other failures, engines return the
  failure and any HTTP status in `data`. When the last engine fails, `dispatcher.ts` uses them to separate an outage from an expected refusal and to post at most one notice. The notice asks for setup when nothing is set up or every engine refused its key or credits, and otherwise reports a failed text search. Brave posts its own notice for a rejected key, so the dispatcher adds none. The model gets the same text as the notice, including where notices are suppressed. Searches that only came back empty, and failed searches in other categories, post nothing.
  Search dispatch shares one progress-notice state across engine attempts, so the conversation and thought log each receive at most one progress notice per call. Error embeds remain separate. Turn cancellation ends the chain before another engine starts; an engine's own timeout can still fall through.
- `fetch_url`: The primary URL-reading tool. Requests to private, localhost, or reserved IP ranges are blocked in every `RUN_ENV` unless `FETCH_URL_ALLOW_PRIVATE_NETWORK=true` is set. A hostname that does not resolve is refused in every environment.
- **Crawl4AI engine:** Optional. Setting `CRAWL4AI_BASE_URL` puts it ahead of `safe_http`, but only where private-network fetching is permitted. Its external browser resolves DNS, follows redirects, and loads subresources itself, so the bot's preflight and metadata denylist do not cover those requests. Responses are read under a byte limit and checked for the expected shape before use. See [Setup: Crawl4AI](/self-hosting/local-endpoints/setup-crawl4ai/).
- **Cloud metadata protection:** Cloud instance metadata and link-local ranges (`169.254.0.0/16`, IPv6 link-local, AWS IMDS) are blocked unconditionally by `src/utils/security/cloudMetadata.ts`. This check cannot be bypassed by configuration.
- **Safe HTTP engine:** The `safe_http` engine validates and pins DNS, follows a bounded number of redirects (revalidating each hop), limits downloaded byte counts, and converts HTML to Markdown.
- **Result storage:** Successful content is stored in `ToolResult.data.summary` so streaming tool loops serialize the text into provider turn history.

## Participant targeting

Participant-aware tools resolve user and persona targets through `ParticipantTargetIndex` attached to the prepared participant context; see [Participants](/architecture/pipelines/context-build/02-native-assembly/06-participants/). The index is constructed from typed identities and purpose-filtered aliases, avoiding ambiguous display-name searches.

For image analysis, `analyze_image` resolves attachments from the target Discord message. When that message is a text-only reply, it checks the directly referenced message. The tool enforces the `VISION_ANALYSIS_TIMEOUT_MS` deadline (default 60 seconds) across media downloads and vision provider inference.

`analyze_image`, `generate_image` references, and NovelAI edits download through `downloadDiscoveredImage` in `src/utils/image/imageExtractor.ts`. A link counts as loaded only when its bytes carry a supported image signature; otherwise the next link is tried. The detected type replaces the type claimed by Discord.

`cross_channel_message` excludes full-privacy authors from peek results and boomerang history before formatting their messages. Verified proxy messages use the sender account's privacy setting, matching ordinary conversation history. Both paths stop at the most recent refresh marker. Report-back turns keep their instructions and outcome separate from the transcript, which the active provider fitter trims to the remaining input budget.

`getChannelPrivacyReason` in `src/utils/discord/channelPrivacy.ts` supplies the same conservative
audience check used by STM and thought logs. Cross-channel message dispatch and peeking, thread
creation in another channel, and scheduled tasks targeting another channel reject private or
unresolved targets regardless of `stm_privacy_bypass`. Same-channel thread creation and tasks remain
available. Private channels can dispatch work outward, including context in the task instruction.
Cross-channel message history requires both the bot and the requesting member to have
`Read Message History`; the requesting member is resolved from the invocation user rather than a
borrowed message's author. Tools that post into another channel also check that member, so the bot's
permissions cannot stand in for theirs: dispatch, report-back, and scheduled tasks need their
`Send Messages` (or `Send Messages in Threads`) there, and thread creation needs their
`Create Public Threads` and `Send Messages in Threads`. Scheduled tasks check once at creation and
honor the cross-channel blocklist.
Borrowed system turns have no verified requester, so cross-channel dispatch, peeking, scheduled tasks,
and thread creation in another channel reject them instead of authorizing against the anchor message's member.
They can create a thread in their current channel using the bot's permissions.

## Persona user blocking

The `block_user` and `unblock_user` tools allow personas to manage interpersonal boundaries, gated by the `user_blocking_enabled` permission in `/config`:

- **Scoping:** Blocks persist in `persona_user_blocks`, keyed by server, local persona ID, and target user ID.
- **Channel permission check:** Before saving a block, `block_user` checks whether the bot can view the channel and send embeds. Missing permissions abort the save and return an error to the model.
- **Confirmation notices:** Mutes, blocks, and unblocks use the shared notice router, so notice visibility, verbosity, and thought-log privacy checks apply. A Minimal server shows the title alone and mirrors the full card to the thought log.
- **Dialogue filtering:** Active blocks suppress the target user's messages in dialogue history, replacing them with a system notice: `[System: ... sent a message but is currently blocked by you ...]`. The notice is an English system injection, mirroring reminder and join injections. The pointer to `unblock_user` lives in the active-blocks knowledge item instead, inside `{{if tool:unblock_user}}`, so it appears only on turns that expose the tool. Blocking suppresses dialogue turns and reply annotations without deleting stored long-term memories or documents.

## Structured user info updates
<!-- anchor: structured-user-info-updates -->

The `update_user_info` tool (`src/tools/functionCalls/updateUserInfoTool.ts`) updates personal profile and addressing preferences:

- **Target resolution:** Resolves target users across mentions, names, aliases, and Discord IDs using `resolveUserTarget`. Omitted targets default to the invoking user; wildcards (`all`, `everyone`) are rejected.
- **Field scoping:**
  - Persona-specific fields (`nickname`, `prefix`, `suffix`) persist in `user_persona_naming_preferences`, scoped to the active persona lineage.
  - Global fields (`gender_identity`, `pronouns`, `addressing_style`, `timezone_offset`) persist in `user_personalization_configs`, shared across all personas.
- **Clearing values:** Fields listed in the `clear` array are removed. Submitting empty string values folds into clearing. Cleared prefixes or suffixes persist as explicit suppressions (`none`), preventing lower-precedence defaults from resurfacing.
- **Affix deduplication:** When a submitted nickname contains an already-resolved prefix or suffix, redundant affixes are stripped by comparing against resolved values.
- **Privacy and permissions:** Mutations require `user_info_updates_enabled`. Restrictive privacy levels block updates but permit clearing existing values.
- **Confirmation notices:** Successful updates use the shared notice router even on turns that suppress progress notices, matching memory and task updates. Notice visibility, verbosity, and thought-log privacy checks still apply.

## Capability self-diagnosis

The `review_capabilities` tool inspects system configuration dynamically:

- **Inventory sources:** Gathers active tools from `ToolRegistry` runtime availability and registered commands from cached `loadCommandData()`.
- **Privilege boundaries:** General members receive safe reports detailing commands and feature states. Detailed reports containing credential presence, rotation pool counts, internal identifiers, and system-prompt metadata require the requesting member to hold `ManageGuild` permissions. Invocations without verified member context fail closed with the redacted report, including scheduled tasks and other turns that borrow an anchor message, whose author is not the requester.

## NovelAI constraints

NovelAI text models do not support tool calling. The provider returns an empty tool list, and
prompt inspection omits tool schemas. NovelAI image generation remains available through its
dedicated commands and through tools called by other text providers.

## Source pointers

- `src/tools/toolRegistry.ts`: Central tool registry and execution dispatcher.
- `src/tools/availability.ts`: Availability filtering, model capability checks, and backend slot validation.
- `src/tools/assembly.ts`: Per-turn dynamic schema assembly.
- `src/utils/mcp/guildMcpManager.ts`: Guild MCP connection pooling, circuit breaking, and dispatch.
- `src/utils/mcp/oauth/signIn.ts`: MCP sign-in start, callback confirmation, and code exchange.
- `src/tools/functionCalls/updateUserInfoTool.ts`: Structured user profile and naming preferences.
- `src/tools/fetchUrl/dispatcher.ts`: URL fetch security and safe HTTP engine dispatch.
- `src/tools/webSearch/dispatcher.ts`: Search engine order, failure notices, and outage reporting.
- `src/utils/security/cloudMetadata.ts`: Cloud instance metadata denylist.
