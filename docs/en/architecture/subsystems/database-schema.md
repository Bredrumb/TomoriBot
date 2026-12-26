---
title: "Database Schema and Data Model"
aiGenerated: true
---

The database schema defines persisted relational state, encryption boundaries, and entity lifecycles
in PostgreSQL. Domain repositories own most application queries; startup schema helpers and some
specialized caches also execute SQL. Write paths must pair durable changes with cache invalidation.

## Schema sources and migration lifecycle

TomoriBot organizes database schema across three SQL definitions, a numbered migration runner, and typed seed catalogs:

- **Baseline schema (`src/db/schema.sql`)**: core tables, explicit constraints, performance indexes, and stored functions.
- **RAG schema (`src/db/schema_rag.sql`)**: document and memory vector tables (`documents`, `document_chunks`, `memory_embeddings`), loaded when the `pgvector` extension is available.
- **Preset schema (`src/db/schema_stpreset.sql`)**: SillyTavern character card and preset integration tables.
- **Migration runner (`src/db/migrationRunner.ts`)**: executes structural version upgrades from
  `src/db/migrations/`. Upgrades and rollbacks reserve a connection for files that open an explicit
  transaction.
- **Seed catalogs (`src/db/seed/catalog/`)**: code-defined catalogs for LLMs, diffusion models, video models, speech models, embeddings, persona presets, and system prompts.

### Startup initialization sequence

Startup schema execution is coordinated by `src/utils/db/initializeDatabase.ts`:

1. **Legacy rename bridges**: detects legacy table names and runs targeted renames before static schema execution. This prevents baseline DDL from creating empty target tables ahead of the rename.
2. **Baseline DDL application**: executes `schema.sql`, `schema_rag.sql`, and `schema_stpreset.sql` using idempotent statements (`CREATE TABLE IF NOT EXISTS`, guarded helper blocks).
   The release initializer restores the three Subscription speech functions from migration 903 after baseline DDL, before catalog updates can fire their validation triggers; it never replays migration 902's ownership backfill during this restoration.
3. **Privileged catalog seeding**: synchronizes typed catalog data (`seedModelsFromCatalog`, `seedPersonasFromCatalog`, `seedSystemPromptsFromCatalog`, `seedNaiPresetsFromCatalog`) using idempotent upserts.
4. **Migration execution**: compares applied records in `schema_migrations` against available numbered migrations in `src/db/migrations/NNN_*.sql`. Migrations are applied in total order sorted by version integer and file stem. On clean installations, migrations below version 900 are recorded in `schema_migrations` without replaying obsolete backfill scripts. Migrations at version 900 and above run after the base schema because `schema.sql` does not contain them.
5. **Storage-backed seeders**: runs post-readiness asset seeders (`seedPersonaSpritesFromCatalog`, `seedPersonaAvatarsFromCatalog`) after the Discord gateway connects, uploading shared preset art to object storage and recording reference URLs in PostgreSQL.

### Migration discipline

- Numbered migrations must follow `NNN_description.sql` (three-digit zero-padded integer) paired with a matching `NNN_description.down.sql` rollback file.
- `bun run check-migrations` verifies migration naming and rollback pairing during continuous integration.
- Deterministic apply ordering uses integer versions first, with file stem code-point comparison breaking ties. Sibling migrations sharing a number must be mutually order-independent.
- Bot startup runs `schema.sql` before pending migrations. When you change a function or trigger there, update the newest migration that defines it too. Otherwise the migration restores the older version until the next boot.
- `bun run migrate` runs pending migrations directly. Each migration must create any new columns its triggers reference, even when `schema.sql` also creates them.
- Versions 900 and above are reserved for deployment-specific migrations. A clean installation executes that band after the base schema instead of recording it as applied, so `schema.sql` stays free of deployment-specific DDL.
- A deployment-band migration can replace a stored function created by a baseline migration. Because an applied band migration is never replayed, a later baseline migration that redefines that function needs a new band migration that restores the deployment body.

## Document heading paths

`document_chunks.heading_path` is nullable JSONB shaped as
`{ "sections": [{ "depth": 1, "title": "Harbor" }, { "depth": 4, "title": "Lamp" }] }`.
The ordered entries retain actual heading depths. The object binds directly through Bun SQL and
decodes as an object, avoiding PostgreSQL array decoding. Readers validate the stored JSON before
formatting it. Null means the chunk has no heading metadata.

Migration 127 guards the optional RAG table and adds the column without rewriting existing rows.
Its rollback drops only heading metadata; it does not change content or boundaries. The idempotent
`schema_rag.sql` column addition also covers installations that enable pgvector later.

New document writers derive lexical text from the complete path and use bounded heading context
for embeddings. Edits preserve the stored path, and in-place re-embedding compares it with the
locked snapshot before updating vectors. Lexical backfill also validates the path against its
snapshot before writing. Existing documents and imported history facts keep null paths.

## Document lexical index

`document_chunks.lex_text` is nullable derived text containing the document name and chunk
content and any heading path, tokenized by `src/utils/documents/lexicalText.ts`. Authored `content` stays unchanged.
The `document_chunks_tsv_update` trigger builds `tsv` with the shared `russian` text-search
configuration from `COALESCE(lex_text, content)`. A content change that retains the previous
`lex_text` clears it, so the index cannot keep stale terms.

Migration 126 and `schema_rag.sql` install the same column and trigger; the migration skips
databases without the optional RAG tables. Pending rows have null `lex_text` and remain
searchable through raw content. After login, `src/events/clientReady/05_postReadyMaintenance.ts` schedules
50-row batches without blocking startup. It tokenizes before opening write transactions,
locks each document name for validation, and writes only still-pending chunks whose content
and document name match the snapshot. Skipped edits retry on the next batch; failures retry
on a timer. Chunk reads bypass caches, so these writes require no cache invalidation.

## Memory decay storage

Both memory tables store `decay_days` (integer, default 0), nullable `decay_counted_on` and
`reinforced_on` UTC dates, and `manually_written` (boolean, default false). Stage is derived, never
stored. Adds and edits through `/memories` and `/personal memories` set the flag to true, protecting
the row from automatic eviction without changing dormancy. Model edits preserve it. Model saves,
imports, transfers, and message-proxy bio seeding insert unprotected rows. Portable exports omit
these fields and imports use defaults.

The optional RAG schema owns `memory_embeddings`: each vector belongs to exactly one server or
personal memory, with cascading deletion and one row per memory and embedding family. Its model
reference cascades deletion to its rebuildable vectors. Content edits remove all families
transactionally; fill checks live content before inserting. There is no vector cache. See the
[decay lifecycle](/architecture/pipelines/memory/ltm/#decay-lifecycle) for accounting ownership.

Migration 135 leaves pre-release rows unprotected and initializes each server lineage's newest 100
rows as active and older rows as dormant.
Personal ranking includes global memories in each lineage; a global row becomes dormant only if
it exceeds 100 in every containing scope. The rollback removes counters and vectors while retaining
memory content. `schema_rag.sql` creates vector storage when pgvector becomes available later.

## Data access boundary

Domain query owners live under `src/utils/db/repositories/`. Some modules, including working-memory
persistence and schema initialization, use the shared SQL client directly.

- **Shared contract**: domain repositories implement the shared `IRepository<TExport>` interface for data querying, exports, and imports.
- **Repository barrel**: shared singleton instances are exported from `src/utils/db/repositories/index.ts`.
- **SQL encapsulation**: all raw SQL queries remain within their owning repository class methods or module functions. Separate query sibling files are prohibited.
- **Transient retry handling**: hot-path reads retry transient connection drops and cached-plan errors through shared helpers in `src/utils/db/client.ts`. A cached-plan error resets the connection before retrying the query.
- **Cache invalidation**: write owners invalidate derived cache entries after successful writes. Some workflows own this in the caller; live working-memory updates use a separate persistence path.

## Hosted subscription accounting

The supporter-billing module owns its schema in `src/modules/supporter-billing/db/schema.ts`.
Privileged initialization applies its additive upgrades; runtime startup checks the required columns
without changing the schema.

`supporter_usage_statistics.surface` distinguishes ordinary chat and voice messages (`text`) from
Voice Chat (`voice_call`). Call usage includes spoken replies, warm-up requests, prepared clips and
post-call memory extraction. Historical rows and requests without a known surface keep `NULL`.
The surface does not affect funding, spending limits or cost totals.

Managed-key accounting belongs to the stable Patreon user and campaign. It keeps the highest funded
allowance and paid-period dates across unlinking, Discord-account transfers, and key replacement.
A paid upgrade adds only the difference above that period's highest funded tier. Only a confirmed
paid charge in a new period refills the allowance; a renewal date passing does not grant funds.

Linking through Patreon OAuth binds the membership to the Discord user that started the link. The
authorize URL is a transferable capability, so the callback links at once only when Patreon reports a
connected Discord account equal to that user, and refuses one that differs. When Patreon reports no
connection, the callback holds the verified membership in process memory for the state lifetime and
shows a page naming the Discord account; nothing is linked until that browser posts the page's
one-time token to `POST /oauth/patreon/confirm`. A restart drops pending confirmations. The success
page names the Discord account it linked. If the OAuth response contains no memberships, the bot
looks up the authorized Patreon user ID in the configured campaign and verifies the member record
before continuing. A pending charge on an active membership requires a paid subscription event for
the current charge and tier. Accounting uses the charge attempt timestamp so a later change from
pending to paid cannot fund the allowance twice.

Before unlinking removes an identity and its usage rows, lifecycle work disables its provider key
and persists the remaining balance from the highest observed usage and reserved spend.
Outstanding spend holds prevent identity deletion until they settle. Deletion retries preserve the
captured balance, and replacement keys receive that balance without mixing it with lifetime key
costs. Relinks that change a known member ID for the same Patreon user and campaign fail closed.

Detached accounting stays for 90 days after the latest of unlinking, the recorded paid-period end,
and successful key deletion. This retention clock does not expire spend or refill an allowance.
Periodic billing maintenance deletes eligible rows under the same advisory lock used for key
lifecycle work. Relinking clears the retention clock; pending provider cleanup prevents deletion.

Webhook receipts use the signed body hash for duplicate detection. Every linked member signal,
including retries, fetches current member state with creator authorization through Patreon's
[single-member endpoint](https://docs.patreon.com/#get-api-oauth2-v2-members-member_id).
Unsigned event headers do not select benefit changes. Invalid responses and API outages leave
benefits unchanged for retry; confirmed missing members lose access unless a previously verified
cancellation still has paid time remaining. Equal or older verification timestamps cannot overwrite
an applied snapshot. Full campaign reconciliation applies no snapshots from an incomplete scan.

An operator can set `supporter_member_keys.retention_hold` for a specific unresolved dispute or legal
obligation. Record the reason and review date privately, and clear the hold when that need ends so
scheduled cleanup can resume.

## Managed Discord webhooks

`discord_managed_webhooks` stores encrypted tokens for the primary `shared_channel` webhook and
three fixed slot kinds (`avatar_pool_1`, `avatar_pool_2`, `avatar_pool_3`) per parent channel.
The `(kind, channel_disc_id)` constraint reserves each slot, and webhook IDs remain globally unique.
Nullable `avatar_fingerprint` and `discord_avatar_hash` fields record a local image's SHA-256 digest
and Discord's observed avatar hash together with the token after creation or an avatar edit.
Existing rows begin with an unknown assignment. Data URIs are never stored in this table.

`ServerRepository` lists managed slots in row order and resolves an allowed slot by parent channel
and exact webhook ID. Restoration checks the guild and parent channel, then clears the fingerprint
if Discord's current avatar hash differs. Primary discovery excludes persisted pool IDs even when
their webhook names match the primary name. A discovered primary releases any row that binds its ID
to another channel, because an admin can move a webhook without changing its ID. Local-avatar dispatch selects among these slots and
publishes a newly created slot to the cache only after its token and avatar assignment persist.
Exact-match sends update only in-memory use order, so they do not write a row on every message.

Rows remain after avatar reassignment or persona deletion because historic messages still need
their authoring webhook's credentials. Message trust reads the managed row by parent channel and
webhook ID and verifies the guild without creating a webhook or decrypting a token. Editing and
deleting those messages restore that exact webhook independently of the primary channel cache.

## Core entities and relationships

### Multi-persona and server configuration

```mermaid
flowchart TD
  servers["servers"] -->|"1:N"| personas["personas"]
  personas -->|"1:N"| attrs["persona_attributes"]
  personas -->|"1:N"| sprites["persona_sprites"]
  personas -->|"1:N"| configs["persona_configs"]
```

- **`servers`**: represents a registered Discord guild or DM pseudo-server. Stores the guild snowflake (`server_disc_id`) and creation timestamps.
- **`personas`**: supports multiple distinct personas per server. Partial unique index `personas_one_main_per_server` permits at most one non-alter (`is_alter = false`) persona per server; setup establishes the main persona. Persona names are constrained unique per server (case-insensitive, trimmed).
  Startup advances the custom lineage sequence past any higher IDs on existing personas. The sequence
  keeps its highest allocated ID across restarts because memories and exports can outlive a persona.
- **Pointer personas and copy-on-write**: applying an official preset creates a pointer persona (`is_pointer = true`), referencing `persona_presets` by `preset_lineage_id` and `preset_language`. The first user modification materializes the persona into an independent server copy while preserving `persona_id` and `persona_lineage_id`.
- **Resynced pointer identity**: `persona_configs.preserve_preset_identity` keeps stored trigger words and `persona_naming_configs` active after `Resync with Preset`. Prompt, attributes, dialogues, and media still resolve from the preset. Materialization retains these identity settings; applying a preset through the ordinary default flow clears the flag.
- **`persona_attributes`**: source of truth for ordered persona attributes and their `is_public` visibility flags. Denormalized text arrays in `personas.attribute_list` mirror these values for export compatibility.
- **`persona_sprites`**: stores named sprite avatars per `(persona_id, sprite_key)`. Pointer personas resolve shared artwork from `preset_sprites` (`(preset_lineage_id, preset_language, sprite_key)`). Webhook messages record displayed sprite labels in `persona_sprite_messages` (`message_disc_id` PK) so prompt context rebuilding can restore decorated labels.
- **Server configuration split**: server settings are partitioned into command-aligned tables:
  - `server_chat_configs`: message context fetch limits, model parameters, cascade limits, stop strings, logit biases, and context notes.
  - `server_model_configs`: active model foreign keys and `subscription_capabilities`, which identifies selections funded by the server's subscription entry independently of shared OpenRouter model IDs.
  - `server_member_permissions_configs`: member feature toggles, self-teaching, server memory permissions, prompt snapshot access, and persona export access (disabled for ordinary members by default).
  - `server_channel_scope_configs`: channel roleplay rules, blocklists, and thought-log routing.
  - `server_trigger_behavior_configs`: cooldown modes, durations, and trigger styles.
  - `server_auto_trigger_configs` and `server_auto_trigger_persona_overrides`: auto-trigger thresholds and per-channel persona routing.
  - `server_capabilities_configs`: tool exposure switches (video generation, which defaults to off, user blocking, time awareness, short-term memory, and dice rolling).
  - `server_notice_embeds_configs`: notice verbosity modes (`minimal` or `verbose`) and hidden notice filters.
  - `server_welcome_configs`: welcome greeting channels, prompts, and persona assignments.
  - `server_speech_configs`: independent Design and Clone hosted-model or endpoint selections, transcript behavior, and synthesizer parameters.
  - `server_novelai_imagegen_configs` stores NovelAI diffusion parameters, default prompt tags and
    server-wide style snippets. The image command, tool and editor load snippets separately to keep
    their prompt text out of persona snapshots.
  - `server_nsfw_configs`: jailbreak toggles and content filters.
  - `server_byok_configs`: bring-your-own-key permissions.
  - `server_memory_configs`: memory retrieval limits and decay parameters.
  - `server_stm_configs`: STM render mode, refresh cadence, injection depth, and summarizer instructions override.

`server_skills` holds editable prompts shared by a guild's personas. Names are unique per guild
after normalization and lowercasing. The repository locks the server row before checking the
50-skill limit or applying edits and removals against the versions shown in a modal. Model discovery
reads only names and purposes for skills with a purpose. Invocation reads the current prompt.

First-time guild setup copies starter skills in the setup transaction. Migration 160 gives existing
guilds with a main persona and no skills a one-time copy. Neither path enables model invocation
for the starters. `/reset config` and `/nuke` clear all skills even when personas are preserved.
An empty list stays empty until a manager adds or imports skills, or runs a fresh setup after a
full wipe. Rolling back the migration keeps the table if it contains skills.

Speech selections reference either `custom_endpoints` or `speech_models` for each mode, with
`ON DELETE SET NULL`. Database validation checks server ownership, model mode, scoped registration,
and matching saved provider credentials. Endpoint mode edits and registration deletion clear affected
selections in the same transaction. `persona_voice_configs.voice_source_priority` defaults to `clone`
independently of the target. Migration 164 switches every existing `design` row to `clone` and
records the affected persona IDs for rollback. Deleting a persona also removes its rollback record.
Configuration exports include both mode selections. Imports must satisfy
the receiving workspace's ownership and credential checks. Downgrades refuse selections or bindings
that the older schema cannot preserve.

Speech selections and their ownership marker update in one transaction. Other model-panel writes
claim ownership after the model write and invalidate caches even if the ownership update fails.
Migration 902 backfills subscription ownership
only with matching OpenRouter model evidence; ambiguous historical selections keep BYOK ownership.
Configuration imports resolve the payer of each imported reviewer or speech selection from the
receiving server's saved credentials, and keep the current marker when the imported selection
matches the one already stored.

Personal speech uses separate `speech_design_model_id` and `speech_clone_model_id` pointers on
`user_saved_provider_configs`. Its `assigned_capabilities` and `enabled_capabilities` arrays track
ownership and activation independently for `speech_design` and `speech_clone`; each mode has at most
one personal owner. Activation locks the owner row and transfers supported modes in one transaction.
Registration and activation failures roll back selections, assignments, and enabling together;
repository callers invalidate cached state only after commit. Seed initialization adds catalogue
models without assigning provider ownership or replacing existing speech targets.

OpenRouter speech registrations share a `speech_models` row only when the codename, voice mode
and script markup match. Changing the request shape replaces the owner's registration without
changing another owner's selection. Removing the last registration deletes its scoped model.
Seeded models remain unique by provider and codename.

Hosted transcription follows the same pattern with one slot: `server_speech_configs` and
`user_saved_provider_configs` each carry a `transcription_model_id`, and the personal capability is
`transcription`. Triggers validate the matching saved key and scoped registration, and clear the
selection when that key is removed or nulled, the registration is deleted, or the model is
deprecated. On `user_saved_provider_configs` the clearing trigger must sort before the validation
trigger, because PostgreSQL fires `BEFORE` triggers in name order.

`speech_voice_bindings` stores remote voice IDs by persona, credential snapshot, revision, transport,
prompt hash, and Cloud project/location for Gemini. ElevenLabs stores the sample ID in place of the
persona and prompt identity. Credential revisions advance when stored ciphertext changes,
independently of encryption `key_version`. Prompt or credential changes retire bindings to pending
deletion. Bindings are operational state and are excluded from configuration and persona-card exports.
Persona descriptions and source priority remain portable; an imported persona establishes its own
remote identity on its next Design synthesis. Pending deletion rows retain IDs for cleanup with the
matching credential revision, including after the persona is removed. Imported ElevenLabs bindings
set `delete_on_retire` to false so cleanup keeps the original voice in the provider account.

### User identity, privacy, and personalization

- **`users`**: stores account snowflakes (`user_disc_id`), language preferences, registration locales, and `privacy_level` (0 = minimal, 1 = partial, 2 = full).
- **`user_personalization_configs`**: stores personal nicknames, numeric timezone offsets, deliberate tool modes, cross-server short-term memory opt-ins, physical appearance tags, character reference URLs, impersonation prompts, personal fallback routing toggles, the Pings from Personas opt-out (`natural_nudge_opt_out`), and the personal text fallback chain (`fallback_model_refs`) with its `model_randomizer_enabled` flag. The chain is one per user and may mix providers; sampler parameters stay per provider on `user_saved_provider_configs`.
- **`user_persona_naming_preferences`**: stores nullable nickname, prefix, and suffix overrides per `(user_id, persona_lineage_id)`. Survives persona deletion and re-import because it has no foreign key to local persona IDs.
- **`personalization_blacklist`**: server-scoped table keyed by `(server_id, user_disc_id)`. Excludes the user from personalization enrichments in that guild without deleting their account.
- **`persona_user_blocks`**: stores persona-scoped moderation records keyed by `(server_id, persona_id, user_disc_id)`. Supports `mute` (stops triggering persona) and `block` (also hides user messages from dialogue history).
- **`persona_jails`** stores a persona's release time, original channel, manager and reason.
- **`personal_spotlights` and `personal_spotlight_personas`**: maps `(server_id, user_id, channel_disc_id)` to allowed personas. Intersects with server whitelist rules during admission so personal spotlights cannot bypass guild boundaries.

`/personal nuke` (`UserRepository.nukeUser`) deletes the `users` row and the person's DM setup in one
transaction. The DM setup is the `servers` row whose `server_disc_id` equals their Discord user ID.
`is_dm_channel` defaults to false and nothing enforces it, so the erasure ignores it. Every foreign key
to `servers` cascades except `error_logs`, which keeps its rows and clears the reference. Stored files
have no foreign key, so `ServerRepository.deleteDmSetup` collects their references first and the
command deletes the files after the commit. It deletes a file only when its storage path belongs to
this DM setup. An exported persona carries its character reference URL, so an image that a persona in
another server uses is kept. Shared preset art also stays. The command logs every other file it leaves.

### Memory, dialogue, and expression data

- **`server_lorebooks`**: named Serverwide collections with an enabled flag and channel scope; renaming or deleting a book cascades to its entries.
- **`persona_lorebook_entries`**: authored lore scoped by server and nullable persona lineage; NULL
  means Serverwide. The `(server_id, persona_lineage_id, enabled)` index serves scope reads. Server
  deletion cascades entries; persona deletion preserves them. A timestamp trigger updates
  `updated_at` on edits. The module repository owns validation and transactional replacement.
  See [Lorebooks](/architecture/subsystems/lorebooks/) for retrieval and activation contracts.
- **`server_memories`**: shared server-wide long-term memories.
- **`personal_memories`**: personal memories scoped by user ID and cross-server `persona_lineage_id`.
- **`conditioning_history`**: behavioral reinforcement records from `/reward`, `/punish`, and `interact_with_target`, grouped by server, target persona lineage, conditioning type, action, and normalized reason. Each row has exactly one actor: `user_id` or `actor_persona_id`, with separate repeat counts per actor and cascading deletion when that actor is deleted. The tool's workspace capability, `conditioning_interactions_enabled`, defaults to true.
- **`minimal_notice_refs`** maps Discord message IDs to details for chat history and gesture buttons.
  Minimal memory and task notices refer to live records. Minimal Danbooru
  tag lookups store the rendered card body in `notice_body` because the tags have no live record.
  Generated media keeps the original provider, model and prompt. For a styled image, the prompt
  contains the scene and the snippet name. The `Reason` button reads `generation_source.interactionReason`
  for illustrated gestures. Text-only gestures store the reason in `notice_body` under `interaction_reason`.
  Voice messages without a transcript caption store their spoken text in `generation_prompt`.
  Reads exclude all records once they reach 30 days. Writes trigger cleanup at most once every
  six hours per process, so expired rows can remain in an idle database.
- **`server_emojis` and `server_stickers`**: native Discord expression metadata synchronized on demand.
- **`custom_expressions` and `custom_expression_personas`**: server-managed custom media registry. Supports unique UUID identities, delivery kinds, validated media limits (10 MiB ceiling), and persona membership scoping.

Custom expression writes in `ServerRepository.saveCustomExpression` lock the owning server row
before counting and inserting, so the limits hold across concurrent managers and imports. Stored
files (uploads and Discord attachment links) and posted links have separate pools:
`MAX_CUSTOM_EXPRESSIONS_PER_SERVER` (default 20) caps stored files because they cost storage, and
`MAX_LINK_CUSTOM_EXPRESSIONS_PER_SERVER` (40, in `src/constants/expressionLimits.ts`) caps links
because each usable one is listed in every reply's prompt. A write counts against the pool of its
`delivery_kind` when it creates a row or moves a row between pools. Other edits are never blocked,
so rows stay editable when a limit is reached or lowered.

### Model catalog and custom endpoints

- **`llms`, `image_diffusion_models`, `video_generation_models`, `embedding_models`, `decision_models`, `speech_models`, `transcription_models`**: global model catalogs seeded from typed code definitions.
- **Pricing storage**: first-party models record token prices directly in `llms.input_price_per_million` and `output_price_per_million`. OpenRouter pricing uses the live API cache first, falling back to database column values.
- **Decision primitives**: `decision_models.supported_primitives` lists the question types a model answers. Every Decision API style the bot calls accepts `predicate` and `choice`, so new rows default to both; the Active Nudge matcher needs `choice`.
- **Token limits**: `context_window` and `max_output_tokens` record model ceilings. Runtime code queries them through `resolveModelLimits()`, where live provider responses take precedence.
- **`custom_endpoint_connections`**: logical connection metadata scoped to either `server_id` or `user_id`, grouped by `(owner, label, capability)`.
- **`custom_endpoints`**: model registrations under a connection, linking to synthetic catalog rows through `model_ref_id`. OpenAI-compatible models store the request format per registration. `extra_config.text_request_format` accepts `chat-completions` (default) or `responses`. Image models use `extra_config.image_request_format` and default to the Images API. Missing keys use the defaults.
- **`scoped_model_registrations`**: exclusive arc table mapping extra catalog rows under shared provider names to a specific `server_id` or `user_id`.
- **`image_model_preferences`** stores each model's purpose and whether the bot may choose it. Each row belongs to one server or personal provider configuration, so two providers that share a catalog can have separate settings. Removing a provider, scoped registration, or custom endpoint deletes its preferences.

Server fallback order lives in `server_chat_configs.fallback_model_refs`. Each entry identifies
an LLM or a custom endpoint. The server also stores the LLM IDs in
`server_model_configs.fallback_llm_ids` for use when no mixed chain resolves. Scoped model
cleanup checks both lists, saved provider chains and personal chains with JSONB containment.
Bind fallback arrays directly in Bun SQL. A JSON string can pass application decoding while
hiding the reference from PostgreSQL.

Migration 158 enables the previously selected standard and NovelAI image models for each server.
For personal providers it carries over only enabled selections. Models registered later start
unchecked. The bot reads these choices directly from the database and filters them against the
available providers for each request. Rolling back drops the choices and purposes, leaving the
original model slots intact.

Migration 173 adds a default for illustrated interactions to `image_model_preferences`.
Each server and each user can choose one enabled text-to-image model across providers.
The repository locks the owner's provider rows when changing the default or enabled models.
Disabling the chosen model clears its default. With no usable choice, the bot uses the most
recently enabled text-to-image model. Rows without an enable order sort last by provider and
model ID. The default leaves the model list and its order unchanged for `generate_image`.

Migration 140 moves active server selections and saved server/personal selections from NVIDIA's
`nv-embed-v1` to `nvidia/nemotron-3.5-embed-1b`, which is already the seeded default. Apply it with
the bot stopped and restart every worker afterward so configuration caches reload. The migration
preserves stored vectors and their original family labels. Memory recall can fill vectors in the
new family; existing documents remain unavailable to the new family's search until explicitly
re-embedded through `RagRepository.reembedServerDocuments` (by re-picking the active embedding model
in `/config` or choosing `Re-embed Documents` in `/memories`). SQL migration does not call providers.
Rollback preserves the supported selections because it cannot distinguish migrated rows from
later choices.

### Decision registration lifecycle

Decision catalogs remain independent of text assignments. Migration 098 extends the scoped
registration arc to five catalogs. Native scoped references require the exact owner and registration;
custom entries reuse encrypted provider credentials and endpoint ownership. Only System One and
OpenAI Decisions styles admit custom Decision registrations. Deleting parents removes owned
references and orphaned custom catalog rows. Registration alone sends no Decision requests.
The server's selection is `server_model_configs.decision_model_id`. Registration and provider
deletion clear it in the same transaction, seeding clears deprecated selections, and configuration
reset preserves it with the other model selections.

Downgrade requires removing scoped registrations and Decision connections. Guards and DDL execute
atomically and restore the four-catalog registration check. Unexpected dependency failures preserve
the schema.

### Operational state, counters, and admission limits

- **`cooldowns`**: unlogged PostgreSQL table storing command category and message trigger cooldowns.
- **`reminders`**: a series repeats in minutes, hours, or calendar months. Minute and hour schedules can use a daily window with its own stored UTC offset. A series can end after a set number of deliveries or at a cutoff. `repetition_anchor_day` preserves the target day for monthly schedules after a short month. Delivery retries use `next_attempt_at` and `delivery_retry_count` to preserve the scheduled cadence. `failed_occurrence_count` lets the processor retire a recurring reminder that repeatedly reaches nobody.
- **`stat_counters`**: pre-aggregated counter table storing usage telemetry across `(server_id, user_id, persona_lineage_id, metric, metric_key, bucket)`. `StatRepository` accumulates counts in memory and flushes them as multi-row additive upserts on interval or shutdown. A caller that knows which credential provider paid passes `credentialProvider`, and `StatRepository` then also writes a `stat_credential` row to `metric_samples` with the same metric, key, and delta, so Grafana can separate usage by who paid. Excluded from export.
- **`metric_samples`**: append-only telemetry rows (`metric_name` plus JSONB `fields`) that Grafana reads. The primary process prunes them from the write path one metric name at a time, so each delete uses `idx_metric_samples_name_time`. Rows keep `METRIC_SAMPLE_RETENTION_DAYS` (30 by default), except the per-turn `memory_recall` and `rag_retrieval` series, which keep 14 days. `turn_usage` stays on the default because the spend and cache-rate panels read 30 days of it. Source: `src/utils/db/repositories/MetricSampleRepository.ts`.
- **`command_catalog`**: dimension table recording all registered slash commands. Synced at boot by `StatRepository.syncCommandCatalog()`, enabling telemetry joins to identify unused commands.
- **`api_key_rotation` and `api_key_rotation_runtime_state`**: provider key rotation pool and error cooldown tracking per server. Excluded from export.
- **`persona_autoch_runtime_state`**: high-frequency autochat counter per persona. Excluded from export.

## Natural Nudges
<!-- anchor: natural-nudges -->

Natural Nudges stores events and derives its meters on read
(see [Natural Nudges](/architecture/subsystems/natural-nudges/)):

- **`server_natural_nudge_configs`**: per-server settings, read fresh by the runtime rather than
  through `tomoriState`. A missing row means the column defaults, and `idle_nudges_enabled` defaults
  to true, so the timer enumerates servers from recent `stat_counters` activity instead of from
  these rows. `active_nudges_enabled` defaults to true as well, and each mode's `idle_nudge_frequency` or
  `active_nudge_frequency` (0-3) selects that mode's daily cap from constants in `runtime/tuning.ts`.
  The same file defines the idle nudge category weights. An empty `channel_disc_ids`
  means automatic channels, and a null `llm_id` means the server's chat model. Reset restores it;
  the workspace export carries it without `channel_disc_ids`, and import checks `llm_id` against
  the target workspace's structured-output models.
- **`server_natural_nudge_custom_idle_nudges`**: custom idle nudges, at most 25 per server. Writes and imports
  validate prerequisite IDs against the code registry. Reset deletes the custom nudges.
- **`server_natural_nudge_persona_scopes`**: the personas one idle nudge is limited to, keyed by
  `(server_id, idle_nudge_key)`. `persona_ids` is a JSONB array without a foreign key, so deleted
  personas leave stale IDs that readers filter. Excluded from export; reset deletes them.
- **`persona_natural_nudge_configs`**: talkativeness and interests per persona. Pointer personas
  without a row read `persona_presets.natural_nudge_interests` and `natural_nudge_talkativeness`.
- **`server_natural_nudge_runtime_state`**: idle nudge jitter, the failure cooldown, and the indexed
  `last_direct_chat_at` timestamp that suspends both modes after 14 days without direct chat.
  Excluded from export; a missing timestamp keeps the server dormant. The dormancy migration seeds
  it once from recent channel activity only for existing servers that already pass the heat and
  channel gates, preserving the original event time and any live direct-chat timestamp.
- **`natural_nudge_fires`**: the fire log every meter reads, with `target_user_id` for a Ping User and nullable
  `topic` for the idle planner's 1-200 character subject. Active Nudge
  rows (`mode = 'active'`) have no topic, category, or verdict and set `detour` when another persona took the
  turn. Pruned after 30 days, except each channel's latest idle row, which the reply gate still reads; it
  keeps its fields but loses `topic` and `target_user_id`.
- **`natural_nudge_agendas`**: hidden agendas keyed by `(message_disc_id, persona_id)`. Pruned after
  90 days; `target_user_id` cascades so erasing a user removes agendas built from their data.

Deleting the owning model clears `server_natural_nudge_configs.llm_id` through the same paths
that clear `response_reviewer_llm_id`: deprecated catalog models, provider removal, and
registration removal.

## Response Drafting workspace settings

The capability toggle defaults Off. Nullable fields in `server_chat_configs` store the reviewer,
prompt override and checker binding. A null reviewer inherits the actual response model. A null prompt
uses the locale instructions. A null checker selects Built-in, including on reset and in older exports.
An explicit `{"scope":"none"}` disables rule evidence. Retired global references remain readable as unavailable.
`response_review_items` stores the enabled context groups and tool-call review as a text array.
It defaults to persona instructions, example dialogues and recent conversation; memories and other
context, and tools, are opt-in. An empty array reviews the draft against only its trigger and reply
target. Both assembled persona reads carry these fields from the idempotent schema into runtime snapshots.

The reviewer foreign key uses `ON DELETE SET NULL`. Owned registration/provider deletion clears
the workspace's reviewer selection in its transaction, then invalidates snapshots. Checker removal
leaves a saved binding unavailable. Exports contain settings without credentials; imports validate
model/checker ownership before writing and drop the retired `response_decision_model_id` that older
v2 exports carry. Configuration reset restores these defaults while
preserving registrations and credentials.

Provider credential generations and request-attempt ages are maintained separately from model/settings
updates and encryption versions. Assembled server state reads credentials from `saved_provider_configs`;
legacy mirrors remain available to encryption audits and retention cleanup. See
[Security & Privacy](/architecture/subsystems/security/#inactive-database-api-keys) for the retention contract.

## Encryption at rest

Sensitive provider credentials are encrypted using PostgreSQL `pgcrypto` (`pgp_sym_encrypt` with AES-256 and compression). Encrypted values are stored as `BYTEA` alongside an integer `key_version`:

- `server_model_configs.api_key`
- `opt_api_keys.api_key`
- `api_key_rotation.api_key`
- `saved_provider_configs.api_key`
- `user_saved_provider_configs.api_key`
- `guild_mcp_servers.auth_token`
- `guild_mcp_oauth.access_token` and `refresh_token` (each has its own version tag)
- `discord_managed_webhooks.webhook_token`
- `pluralbuddy_oauth_connections.client_secret`, `refresh_token`, and `access_token` (each has its own version tag)

`CryptoKeyManager` manages active encryption keys (`CRYPTO_SECRET_V1`, `CRYPTO_SECRET_V2`, etc.). New writes use the active version, while reads decrypt using the row's stored `key_version`. Re-encryption is executed via `bun run rotate-keys --bot-stopped`; see the [operator procedure](/self-hosting/maintenance/#rotating-encryption-keys).

## Reset domain classifications
<!-- anchor: reset-domain-classifications -->

The reset subsystem in `src/utils/db/repositories/ResetRepository.ts` categorizes tables into distinct reset scopes:

- **Server singletons restored to DDL defaults (19 tables)**: `server_chat_configs`, `server_model_configs`, `server_member_permissions_configs`, `server_capabilities_configs`, `server_notice_embeds_configs`, `server_nsfw_configs`, `server_speech_configs`, `server_auto_trigger_configs`, `server_channel_scope_configs`, `server_trigger_behavior_configs`, `server_novelai_imagegen_configs`, `server_byok_configs`, `server_memory_configs`, `server_stm_configs`, `server_welcome_configs`, `image_quota_configs`, `text_quota_configs`, `video_quota_configs`, `server_natural_nudge_configs`.
- **Preserved server configuration**: active model foreign keys, credentials, custom endpoint parameters, and the cached Other-model identity/capabilities in `server_model_configs`. The reset also preserves the active NovelAI diffusion model and voice conversation model and endpoint selections. `SERVER_SINGLETON_RESET_TABLES` owns the exact preserved columns.
- **Cleared server collections (14 tables)** include `server_skills`, `server_auto_trigger_persona_overrides`, `stm_categories`, `random_triggers`, `channel_llm_overrides`, `channel_prompt_overrides`, `channel_context_notes`, `personalization_blacklist`, `persona_user_blocks`, `channel_whitelist`, `role_whitelist`, `channel_persona_whitelist`, `server_natural_nudge_custom_idle_nudges`, `server_natural_nudge_persona_scopes`.
- **Preserved server domains**: personas and persona settings, server memories, short-term memories, expressions (emojis, stickers, and custom expressions), recorded quota consumption, saved provider configurations, and external integrations (Matrix, MCP, and message-proxy instances).
- **Personal reset**: restores `users.language_pref` ('en-US') and `users.privacy_level` (0), restores every configuration column in `user_personalization_configs` to its schema default except `natural_nudge_opt_out`, which a reset must never silently turn back on, deletes `user_persona_naming_preferences`, and removes all `personal_spotlights` (cascading to `personal_spotlight_personas`). Preserves user account identity, message-proxy selection and host links, personal memories, saved provider credentials, custom endpoints, and scheduled reminders.

Memory decay metadata and vectors belong to the preserved memory domains, so configuration resets
leave them intact. The installation-wide switch is not a resettable configuration field.

Message-proxy tables link service instances, external identities, namespaces, authorized host accounts, and immutable message attribution. PluralBuddy OAuth credentials are encrypted with separate version tags for each field. See [message-proxy persistence](/architecture/integrations/message-proxy/#persistence) for table ownership.

## Source pointers

- `src/db/schema.sql`: baseline tables, constraints, indexes, and stored procedures.
- `src/db/schema_rag.sql`: optional `pgvector` document and memory storage.
- `src/db/migrationRunner.ts`: migration discovery, ordering, and execution.
- `src/utils/db/initializeDatabase.ts`: startup initialization, rename bridges, and catalog seeding.
- `src/utils/db/repositories/`: domain repositories managing data access and cache invalidation.
- `src/utils/db/repositories/ResetRepository.ts`: domain reset classifications and implementations.
- `src/utils/security/crypto.ts`: `pgcrypto` symmetric encryption and decryption.
- `src/utils/security/keyManager.ts`: encryption key version management and rotation.
