---
title: "Command System"
aiGenerated: true
---

TomoriBot loads Discord slash commands dynamically from `src/commands/` and dispatches interactions through a unified pipeline in `src/events/interactionCreate/handleCommands.ts`.

## Loader and execution pipeline

Command discovery and registration are managed by `src/utils/discord/commandLoader.ts`.

- The **directory structure** under `src/commands/` determines the command path. For example, `config.ts` registers `/config`, `export/config.ts` registers `/export config` and `personal/export/config.ts` registers `/personal export config`.
- **ES module loading:** `commandLoader.ts` uses asynchronous directory traversal and dynamic ES module imports (`await import()`). Command files may use top-level `await`.
- **Registration payload:** Command metadata is compiled into discord.js `SlashCommandBuilder` structures and registered with Discord at startup via `src/events/clientReady/01_registercommands.ts`.
- **Runtime execution map:** The loader constructs an in-memory `CommandExecutionMap` mapping each command path to its target execution function.

### Single-flight loading

`loadCommandData()` is called from two code paths: startup command registration and the first incoming interaction in `handleCommands.ts`. The loader memoizes evaluation behind a shared promise (`cachedCommandDataPromise`).

This single-flight pattern prevents startup race conditions. If an interaction arrives while startup registration is importing command modules, concurrent evaluation would interleave ES module loading. A second loader could read an export binding while the module remains in its Temporal Dead Zone, throwing initialization errors and silently dropping commands. The promise clears on catastrophic failure or an empty execution map, allowing subsequent interactions to retry.

### Import hygiene

Command modules import database repositories, which can lead to large dependency graphs. Data-layer modules (repositories, caches) must not import high-level runtime subsystems (context building, tools, webhooks, providers). Shared leaf constants must be imported directly from their owning leaf files rather than from barrel modules that re-export heavy subsystems.

## Command file contract

Subcommand modules export:

- `configureSubcommand(subcommand)`
- `execute(client, interaction, userData, locale)`

Root command modules export:

- `configureCommand(command)`
- `execute(client, interaction, userData, locale)`

Root command files may export optional boundary flags:

- `guildOnly = true`: restricts the command to Discord guild channels.
- `managerOnly = true` sets the default guild permission to `ManageGuild`.
- `nsfw = true`: marks the command as age-restricted.
- `isCommandEnabled(context)`: evaluated before registration; returning `false` omits the command from the registration payload and execution map.

Discord applies default permissions to a whole command. For directories, the loader sets
`ManageGuild` on the roots in `MANAGER_ONLY_CATEGORIES`. This hides `/copy`, `/export`, `/import`, `/reset`,
`/learn` and `/conditioning` from members without `Manage Server` by default. Account operations
live under `/personal` so members can still transfer and reset their own data. Both `/copy` and
`/conditioning` also appear in `GUILD_ONLY_CATEGORIES`. The other four work in DMs.

Server admins can override Discord's defaults. Handlers check permissions at execution time.
For example, `/config` checks `ManageGuild` before loading guild configuration. Component routes
and modal submissions repeat the check on the current interaction, including controls from older panels.
Persona attribute and sample dialogue editing have no member teaching permission.

Command metadata descriptions and choices are auto-localized by `commandLoader.ts`. Builders configure English text with `localizer("en-US", key)`. The loader matches keys across authored locale trees using `{option_name}_description` and `{choice_value}_option`.

## Runtime interaction dispatch

All Discord interactions arrive at `src/events/interactionCreate/handleCommands.ts`:

1. **Autocomplete:** If `interaction.isAutocomplete()` is true, routes to `runAutocompleteCommand()`.
2. **Chat-input slash commands:** If `interaction.isChatInputCommand()` is true, routes to `runChatInputCommand()`:
   - Matches the full command path against `READ_ONLY_PANEL_COMMANDS`. These panels, `/setup`, `/expressions manage` and `/voice join` defer privately before command loading or database checks. The handler edits that reply, including for permission denials and cooldowns.
   - Resolves category, group, and subcommand names into an execution key.
   - Evaluates server blacklist status; an unreadable status blocks execution with the temporary database error, while a confirmed blacklist entry receives the blacklist warning.
   - Checks category cooldown in `cooldownRepository`, scaling duration with `COMMAND_COOLDOWN_SCALE`.
   - Opens an ambient error context scope with `source: "command"`, enriching it with user and guild database IDs.
   - Calls the registered `execute(client, interaction, userData, locale)` function.
3. **Globally routed components and modals:** If `isGlobalRoutableInteraction()` is true, passes the interaction to `dispatchGlobalInteraction()`.

## Globally routed persistent interactions
<!-- anchor: globally-routed-persistent-interactions -->

TomoriBot separates bounded temporary interactions from persistent UI panels:

- **Collector-owned workflows:** Bounded command sessions that rely on in-memory message component collectors. When the collector times out or the process restarts, the controls deactivate.
- **Globally routed panels:** Persistent controls (such as `/help`, `/config`, `/moderation`, `/setup`, and `/expressions manage`) where every button click, select choice, or modal submit arrives as an independent `interactionCreate` event. State is reconstructed from the custom ID and database records rather than in-memory collectors.

Global dispatch mechanics:

- `src/utils/discord/interactions/routeRegistry.ts` parses custom IDs using the format `<namespace>:<version>:<action>:<state...>`.
- `src/utils/discord/interactions/router.ts` checks the registered route list.
- Unmatched IDs return `false`, allowing invocation-scoped collectors to process the interaction instead.
- Outdated route versions receive a localized stale-panel notice with instructions to re-invoke the command.
- If Discord reports an expired or already acknowledged interaction, the router logs a warning and stops. A second callback cannot acknowledge the same click.
- Deferred panel branches call `beginPanelInteraction()` in `src/utils/discord/interactions/panelController.ts`. This helper calls `deferUpdate()` before authorization or state loading, preventing asynchronous database reads from exceeding Discord's acknowledgement deadline. Branches that open modals remain outside `beginPanelInteraction()` because `showModal()` must serve as the primary acknowledgement.

Trigger Access lives under `/config` > Behavior. Its list controls and modals use the same
`moderation` routes as the original whitelist editor. They recheck Manage Server and repaint
the Behavior page after each edit. The access summary and persona trigger page read the same
channel, persona, and role lists.

### Copying server providers

`/copy providers` runs in the destination guild. Autocomplete offers managed sources. A typed ID
goes through the same permission checks. The command checks the destination interaction and
fetches the source membership again on submission and confirmation. A private review holds the
selected IDs and revisions. The [ownership checks](/architecture/subsystems/security/#copying-server-credentials)
run again inside the copy transaction. The verification button and its modal use the global
`/providers` routes so permission checks also apply to previously opened panels.

### Personal settings

Personal provider panels load credentials and model registrations by user ID. The invoking
workspace's persona state is optional for personal operations; server provider operations require
it. Without a workspace, new personal snapshots keep sampler overrides unset and use the normal
runtime defaults. Personal configuration keeps server-specific controls scoped to existing personas.

## Discord error notices
<!-- anchor: discord-error-notices -->

Commands can refuse a request and return normally. The exception handler never sees those errors.
After Discord accepts a red error reply, search the terminal for `Discord UI error` or the JSON logs
for `context.errorType` equal to `DiscordErrorNotice`. This retained warning identifies the notice
by its locale keys or panel reason. The original failure keeps its own severity and diagnostic details.

The shared reply and channel senders log delivery. Custom senders call `logDiscordErrorNotice` after
a successful send. Keep logging out of renderers because they also build previews and use red for
actions such as deleting a memory. Keep interpolated values, attachments and restricted modal text
out of the notice log.

## Panel failure observability
<!-- anchor: panel-failure-observability -->

Panels also count refusals that return a status such as `{ status: "write-failed" }`.

- `deliverGuardedPanel()` in `src/utils/discord/ui/interactionCore.ts` is the single choke point for guarded panel delivery.
- When delivery includes a receipt with `error` or `warning` tone, it emits a `panel_failure` metric containing the namespace, locale, tone, and machine `reason` key (`PanelReceipt.reason`).
- Failure metrics emit to two destinations: structured host logs via `log.metric`, and the database via `metricSampleRepository.recordSample("panel_failure", fields)`. The database write is non-blocking.
- Metric aggregation groups on the machine `reason` key rather than localized heading text, so failures across different languages aggregate into uniform defect categories.

## Saved server overrides

`/overrides` opens a private, guild-only panel for members with Manage Server. The overview
counts each saved setting once, including explicit values that match a server default. It counts
distinct channels and personas separately. The editors stay in `/config`.

`ServerOverrideRepository` reads the saved channel and persona settings directly. Inherited
values, personal preferences and per-invocation model choices do not appear. A failed read
offers a retry and disables removal. Each interaction checks permission and reloads the server.

The model checklist starts with every entry on the displayed page checked. A single-use snapshot
binds the unchecked positions to the targets and models that the user saw. Other settings require
a confirmation tied to the saved value. The repository checks the expected values during the
write, rolls back a batch if any selected value changed, then invalidates caches after commit.
Removing a cooldown preserves whitelist membership. Removing an automatic responder preserves
the channel's auto-trigger settings.

## Generation model overrides

Each `/generate` subcommand and `/novelai generate image` accepts an optional `model` autocomplete. The choices combine compatible
models from saved server providers and the invoking user's personal providers, including providers
that are not the current default. Personal choices show `(via Personal Provider)`. The value identifies
the model, provider, and credential source. Execution checks scope access again. Server BYOK rules and
media quotas still apply to the selected credential source.

The override stays in the invocation and never updates saved selections. Auto image generation keeps
its text planner and passes the image selection to its tool calls. A scene carries its text selection
through every queued speaker turn, without model randomization or model fallback. Voice generation
checks Design and Clone compatibility and keeps an explicit model from falling back to server speech.
`src/utils/provider/modelCatalog.ts` supplies the same scoped catalogs to configuration panels and
`src/utils/provider/generationModels.ts`.

The image picker in both configuration panels controls automatic selection. Registration stores
the purpose shown to the chat model. The picker checks the submitted page against the current
catalog and updates only that page. `src/utils/provider/usableImageModels.ts` resolves personal
overrides separately for NovelAI and other image models. An explicit command choice can select an
unchecked registration. Without one, manual generation prefers a checked default, then the first
checked model of the requested kind. An empty selection keeps the previous manual default.

`/generate image` searches saved style names and purposes for the optional `style_snippet` value.
Manual mode resolves the name again on form submission. Automatic mode overrides the planner's
choice with the selected name when calling `generate_image`, which resolves it before reserving
quota. Both modes send the snippet text to the image provider and save the scene and style name
in the prompt metadata and history.

The optional `nsfw` boolean on `/generate image`, `/generate video`, and `/novelai generate image`
controls Discord spoilers only.
Auto image generation passes it to image tool delivery; it does not change the planner's instructions,
the generation request, or provider content filters.

## Reward and punishment targets

`/reward` and `/punish` accept an optional `user` target alongside the existing `persona` option.
Supplying both is rejected. User targets skip persona access checks, conditioning writes and
manual chat dispatch. A user target needs workspace state only for an illustration.
Persona targets retain conditioning and manual chat behavior, including fallback persona
selection when neither target option is supplied. Both persona targeting and image requests defer
ephemerally before loading state. A successful webhook post leaves an ephemeral confirmation.

Only managers can set `hours` on `/punish jail` to silence a persona or use `/reward pardon` to release one.

Each manual gesture starts a new chain. Commands request an image unless the invoker sets
`generate_image` to false. A delivered image or an explicit opt-out makes all replies
text-only. Otherwise the first persona to return the gesture may illustrate it. An explicit
`style_snippet` overrides the server's gesture style for one illustration. The commands reject a
style with images off and check the selected name before recording conditioning or sending a gesture.

The provider and configuration panels share the server and personal image model pickers.
Each radio page offers **Automatic** and up to nine enabled text-to-image models. Automatic
follows the most recently enabled eligible model. The server's **Image Generation Defaults**
page stores a single optional default on the style snippet itself. With ten or more styles,
a single-select menu fits all styles and the option to clear the default. Neither preference
changes model or style selection for `/generate image` or the `generate_image` tool.

The commands and `interact_with_target` show `Reason` whenever the sender supplies a reason,
including on text-only replies and failed illustrations. The button looks up the clicked message
in `minimal_notice_refs`. An illustration with a stand-in also gets `Who's THAT?`. Both buttons
open read-only modals in the viewer's language. Neither reads conditioning history or grants
access to the management panel.

When an illustration fails, `Image Error` opens a private explanation. The invoker webhook is
deleted after posting, so the button uses the global gesture route and can report expired details.
The shard keeps up to 512 failures by message ID for 15 minutes. Provider replies stay out of
the gesture and tool result. Only the [gated error modal](/architecture/pipelines/provider/03-chunk-normalization/)
can display redacted provider text. Access follows the image credential used for that request.

## Interaction timing rules

Discord allows three seconds from `interaction.createdTimestamp` for the first reply, deferral or
modal. After acknowledgement, the token lasts up to 15 minutes. The dispatcher logs private commands
that take at least 1.5 seconds from creation to completion. The interaction ID, age at dispatch,
age at the first request and acknowledgement duration distinguish a late arrival from a slow
callback or slow rendering. `acknowledgePanelInteraction()` checks the same threshold after
`deferUpdate()`.

Routed failures record dispatch age and duration. Raw modal failures also record request age and
duration. For Discord errors `10062` (unknown interaction) and `40060` (already acknowledged), log
the code and timing without the callback URL or request body. An expired token cannot carry an
error reply.

### Reply and deferral ownership

The dispatcher requests confirmation when deferring a read-only panel such as `/providers` or
`/personal providers`. On `40060`, `deferPrivatePanelReply()` fetches the original reply. Continue
only when both `Ephemeral` and `Loading` are set. A completed, public or unavailable reply ends
the command before any cooldown or panel work. The handler edits the pending reply once.

Keep actions out of that recovery path. Setup can create a draft, expression management can
synchronize records and joining voice can start a session. Each stops on a deferral conflict.
Commands outside the dispatcher list own their first response.

Opening a modal acknowledges the click. Never defer that interaction first. Model settings use
`loadForPanelModal()` for the workspace lookup. Image model and style pickers share the same
two-second budget across their reads, including personal and provider panels. If a read takes too
long, the router replies privately so the user can try again. Only race the data load against the
timer. A late result must never open a modal or save a change.

Discord sends no event when someone closes a modal. After a dropdown opens a modal or gets
a private refusal, `restorePanelSelect()` uses the interaction webhook to send the original
panel components again. This restores the panel's defaults so the same action can open the
form again. A failed refresh leaves the first response in place.

A modal submission starts a new interaction. Recheck permission and the displayed selection
against current data before saving. `promptWithRawModal()` can defer the submission when passed
`MessageFlags.Ephemeral`, or its caller can defer it before asynchronous work.

### Pattern 3A and 3B: Checkbox management modals

Used for managing collections of configuration settings (such as `/config` trigger access and channel rules) using Discord modal checkbox groups:

- Up to 50 options per modal (chunked into five groups of 10 options).
- Pre-check existing active settings; unchecking indicates removal or disabling.
- Reopening preloads current database state; submission writes the complete selection or computed diff.
- Database writes must invalidate associated caches in the same execution path upon transaction success.

### Pattern 4: Pagination helpers (no pre-defer)
<!-- anchor: pattern-4-pagination-helpers -->

Call `promptWithPaginatedModal()` before acknowledging the interaction. Pass the form directly if
its select fits 25 choices. For longer lists, supply a question and labeled pages. Each page owns
the fields for its form. For example, `/compact` omits the persona field on `All Personas`.

With `submission: "reply"`, the caller must acknowledge the submission immediately. The helper
deletes the picker independently. With `submission: "replace"`, the helper calls `deferUpdate()`
on the submission before waiting for any pending page edits. The caller then edits the picker
through the submission, as `/scheduled-task remove` does.

After selection or cancellation, the helper calls `deferUpdate()` on any later form submission to
dismiss it quietly.

### Timing quick reference

| Command style | Defer before work? | Primary API |
|---|---|---|
| Simple and fast | No | `interaction.reply(...)` |
| Async DB or API operations | Yes | `interaction.deferReply(...)`, then helper reply |
| Modal prompt | No (before modal) | `promptWithRawModal(...)`, defer on submit if heavy |
| Pagination helper | No (before helper) | `promptWithPaginatedModal(...)` |

## Response Drafting panel

`/config` > Plugins > Response Drafting stores workspace settings for guild managers and DM owners.
Reviewer and checker dropdowns render directly, like `/config` > Models; picking a provider
opens its model modal without changing the primary text model. Clearing the reviewer restores inheritance from the actual response model.
Every checker page starts with Built-in and None, even without a workspace linter. A removed checker binding stays saved and unavailable.
The setup checklist leaves drafting off for new guilds and DMs. Reopening the checklist keeps the selections in the setup draft.

`Content to Check` shows enabled review items with green circles and disabled items with red circles.
`Edit Review Items` opens a checkbox group prefilled from the saved selection. Submitting replaces
the whole selection, including an empty selection, and invalidates persona snapshots after the write.

The page shows availability, added time/cost and a shortened prompt preview. `Set Prompt` opens the
complete instructions in a prefilled 4,000-character modal; `Use Default` clears the override.
Persistence is described in
[database settings](/architecture/subsystems/database-schema/#response-drafting-workspace-settings); runtime ownership is in
[generation review](/architecture/pipelines/chat/06-per-turn/03-run-generation-turn/#response-text-review).

## Current top-level categories

- `booru`
- `comment`
- `compact`
- `conditioning`
- `config`
- `context`
- `contribute`
- `copy`
- `donate`
- `export`
- `expressions`
- `generate`
- `help`
- `impersonate`
- `import`
- `kill`
- `learn`
- `legal`
- `matrix`
- `memories`
- `moderation`
- `novelai`
- `nsfw`
- `nudge-studio`
- `nuke`
- `overrides`
- `persona`
- `personal`
- `ping`
- `providers`
- `punish`
- `quota`
- `refresh`
- `reset`
- `respond`
- `reward`
- `roll`
- `scheduled-task`
- `setup`
- `skill`
- `skills`
- `stats`
- `status`
- `support`
- `tool`
- `troubleshoot`
- `update`
- `voice`

## Contributor guides

Procedures for adding commands and authoring UI panels belong to dedicated contributor guides:

- Authoring slash commands: [Adding a Slash Command](/contributing/extending/slash-command/)
- Command architecture selection: [Command Archetypes](/contributing/policies/command-archetypes/)
- Building Components V2 panels: [Adding a Panel](/contributing/extending/panel/)

## Source pointers

- `src/utils/discord/commandLoader.ts`: dynamic command discovery and metadata localization.
- `src/events/interactionCreate/handleCommands.ts`: interaction routing, cooldowns, and error context attribution.
- `src/utils/discord/interactions/router.ts`: persistent interaction routing and custom ID dispatch.
- `src/utils/discord/interactions/panelController.ts`: panel interaction acknowledgement timing and guarded delivery.
- `src/utils/discord/ui/interactionCore.ts`: guarded panel delivery and panel failure metrics.
