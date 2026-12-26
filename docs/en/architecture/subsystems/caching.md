---
title: "In-Memory Caching System"
aiGenerated: true
---

The in-memory caching subsystem reduces repetitive database and network queries for frequently accessed server configurations, user preferences, whitelists, expression data, and provider capabilities. Many caches expire on read. Creation gates and size caps bound selected stores, write owners invalidate derived state after database success, and memory guards can evict recoverable entries.

## Memory model and lazy expiration

Many database-backed caches evaluate TTLs on read. Expiration causes a miss and a reload from storage.
Other stores have different lifetimes: static catalogs have no ordinary TTL, sprite-message mappings
sweep on writes, and OpenRouter catalogs refresh in the background.

For stores that only check expiry on read, unread entries remain resident until overwritten, invalidated, or explicitly swept. A shorter TTL limits staleness but does not by itself bound those stores' memory usage.

The codebase bounds memory consumption through three coordinated mechanisms:

1. **Size caps with insert-time eviction**: high-frequency caches enforce hard caps on entry counts or retained bytes. `personalSpotlightCache` enforces a cap of 2,000 entries, evicting expired entries first and then the oldest-inserted keys. `personaSpriteMessageCache` sweeps expired entries on its write path at most once every 10 minutes.
2. **Coarse creation gates**: hierarchical keys consult a low-cardinality gate before allocating entries in a fine-grained map. `personalSpotlightCache` checks a per-server boolean gate before creating `serverId:userId:channelDiscId` keys. Servers that configure no spotlights contribute a single gate entry instead of combinatorial entries across users and channels.
3. **Emergency cache clearer**: reactive memory recovery triggered by `src/utils/cache/emergencyCacheClearer.ts` when process memory reaches critical thresholds.

### Discord gateway cache footprint

Discord gateway collections retain messages, guild members, users, and presences independently of
application caches. Their memory footprint must be measured alongside application state.

`src/init/discord.ts` caps each channel's message cache at 50 entries (the discord.js default is 200),
evicting the oldest-inserted message first. A history fetch inserts newest first, so a fetch larger
than the cap evicts its own newest messages. No chat path depends on an older message staying cached:
admission resolves a reply target once through `resolveReferencedMessage()` (cache, then REST) and
hands that instance to every later reader, history reads use `fetch`, and history reply annotations
look up their target in the fetched window before the cache.

Presence caching admits only guild-user pairs with a successful chat turn in that guild. Startup
loads owned guild pairs from persisted `message_sent` and `presence_seen` counters before gateway login;
successful text or tool-only turns admit new pairs immediately. The index is process-local and
survives cache clearing, while PostgreSQL restores its history after a restart. Presence events
still arrive for every member allowed by the intent, so this limits retained objects rather than
gateway traffic. A first-time participant has unknown status until their next presence update;
Discord has no REST endpoint for fetching that status. The existing offline presence sweeper stays
in place. Command-only activity does not admit a participant. With stat tracking disabled, new
pairs are remembered only until the process restarts.

Scheduled sweepers in the same file prune client collections periodically:

- **Messages**: hourly sweep with a 30-minute lifetime.
- **Guild members**: hourly sweep. Excludes the client's own member (required for synchronous permission checks) and any user currently in a voice channel (read synchronously by audio handlers).
- **Users**: hourly sweep of every user with no cached member or cached presence in any guild, except the client user. A cached member holds its own user reference, so only these orphans free memory; most arrive through presence updates. Users with a cached presence stay because discord.js drops an ID-only presence update for an uncached user, which would freeze that presence. `historyFormatter` resolves mentions from each message's own mention list, so a swept user still renders by name.

## Active cache layers

Application caches are partitioned by domain ownership, lifetime, and storage backing.

### Server and persona configuration

- **Tomori state cache (`tomoriStateCache.ts`)**: keyed by `serverDiscId`. Stores assembled persona configurations and the server's default persona pointer. Uses a 10-minute TTL (`TOMORI_STATE_CACHE_TTL_MS`).
- **Channel prompt override cache (`channelPromptCacheStore.ts`)**: keyed by `(server_id, channel_disc_id)`. Stores per-channel system prompt overrides. Uses a 10-minute TTL with negative caching (`null`) so unconfigured channels cost a single lookup.
- **Channel model override cache (`channelLlmCacheStore.ts`)**: keyed by `(server_id, channel_disc_id)`. Stores per-channel LLM model selections. Uses a 10-minute TTL with negative caching.
- **Persona sprite cache (`personaSpriteCacheStore.ts`)**: keyed by `persona_id`. Stores ordered sprite definitions for render modifiers. Uses a 10-minute TTL.
- **Committed persona appearance (`personaAppearanceCacheStore.ts`)**: keyed by destination channel and persona. Keeps at most 2,000 entries for 120 minutes after delivery, evicting the oldest committed entry at capacity. Stores base or sprite references and generic-avatar fallback state without avatar blobs. Ordinary and identity sprites qualify; copied identities and user impersonation do not. Only successful delivery replaces an entry, including a delivered base revert. Resolution after intervening messages reloads the referenced sprite through the sprite cache. Missing or invalidated state resolves to the current base.
- **Persona sprite message cache (`personaSpriteMessageCache.ts`)**: keyed by Discord `message_disc_id`. Maps webhook message IDs to displayed sprite labels for prompt reconstruction. Uses a 120-minute TTL with lazy write-path sweeps.

### User profile and admission rules

- **User cache (`userCache.ts`)**: keyed by `userDiscId`. Stores user settings, global privacy level, and per-server blacklist status. Uses a 30-minute TTL (`USER_CACHE_DURATION_MS`).
- **Channel whitelist cache (`channelWhitelistCache.ts`)**: keyed by `serverDiscId:channelDiscId:parentChannelDiscId:roleSignature`. Stores channel and role admission decisions, persona restrictions, and channel cooldown overrides. Uses a 5-minute TTL (`CACHE_TTL_MS`). Threads incorporate their parent channel ID to inherit parent whitelist rules correctly.
- **Personal spotlight cache (`personalSpotlightCache.ts`)**: dual-map structure combining a per-server boolean gate with a high-cardinality user-channel result map. Uses a 5-minute TTL and a 2,000-entry cap.
- **Persona user block cache (`personaUserBlockCache.ts`)**: keyed by `(server_id, persona_id, user_disc_id)`. Stores active persona-scoped mutes and blocks.
- **Participant member misses (`src/utils/text/participants/candidateSources.ts`)**: keyed by guild and user ID. Remembers users that a member lookup found absent (missing from a gateway batch reply, or Unknown Member from the REST fallback), so participant discovery stops re-fetching users who left a server on every turn. Entries last six hours, a `guildMemberAdd` event or a later sighting of the member clears the user's entry, a raw `GUILD_DELETE` clears the guild's entries, and the map holds at most 50,000 entries, evicting expired and then oldest entries on write. Rate limits and other errors are not remembered. Runtime state only, outside the invalidation bus and lost on restart.
- **Participant member identities (`src/utils/text/participants/candidateSources.ts`)**: keyed by guild and user ID. Remembers the names of members that participant discovery found in the member cache or fetched, so a turn after the hourly member sweep does not fetch them again. Partial members that presence updates add to the cache have no server nickname, so discovery neither remembers them nor treats them as known. Entries last one day from the last time the member was seen in the cache or fetched, raw `GUILD_MEMBER_REMOVE` and `GUILD_MEMBER_UPDATE` packets clear the user's entry (discord.js emits its member events only for cached members), a raw `GUILD_DELETE` clears the guild's entries because member packets stop while the bot is out of the guild, and the map holds at most 20,000 entries, evicting expired and then oldest entries on write. Runtime state only, outside the invalidation bus and lost on restart.

### Content and conversation memory

- **History anchors (`src/utils/chat/historyWindow.ts`)**: owner-process, channel-keyed ID metadata
  keeps the live history start stable between stride jumps. Entries expire five minutes after a new
  start, without read renewal; selection sweeps expired entries and caps the map at 2,000, evicting
  the oldest inserted key. Idle release discards fetched messages but retains anchors. Boundary
  deletion and gateway connection changes invalidate anchors. This is runtime state, outside the
  database invalidation bus. See [Build Context](/architecture/pipelines/chat/06-per-turn/01-build-context/).
- **Short-term memory cache (`shortTermMemoryCache.ts`)**: stores recent conversation dialogue turns and generated summaries. Keyed by user-channel or server-channel identifiers, with persona-scoped variants. Fixed lifetimes: 12 hours for raw dialogue (`CRUDE_CONVERSATION_TTL_HOURS`) and 24 hours for summaries (`SUMMARY_TTL_HOURS`). Raw dialogue is volatile. Summaries, categories, and cadence state are backed by PostgreSQL; category-only entries use the 12-hour cache lifetime.
- **Emoji and sticker cache (`emojiStickerCache.ts`)**: keyed by internal `server_id`. Stores native server expressions and registered custom expressions. Tracks category synchronization state so initial emoji fetches do not mask sticker data on later turns. Uses a 10-minute TTL.
- **Markdown table cache (`markdownTableCache.ts`)**: keyed by Discord message ID. Stores original markdown text behind rendered table images. Uses a 120-minute TTL, matching the expiration window of the interactive `Show Markdown` component button.
- **Recent context images (`src/utils/image/imageProcessor.ts`)**: shares downloaded and optimized image data across provider attempts and persona turns. Only HTTPS URLs on `cdn.discordapp.com` and `media.discordapp.net` qualify; keys omit the rotating `ex`, `is`, and `hm` signature parameters and retain other query parameters. Successful downloads populate the cache, concurrent requests share one download, and incoming URLs still pass the SSRF gate on hits. The cache retains at most 64 MB of base64 string bytes, evicting oldest-inserted entries at capacity; oversized results, failed downloads, and payloads without an image signature are never stored. It has no TTL and is recoverable through emergency clearing, which also prevents pending downloads from repopulating cleared entries. Other hosts remain uncached. Each stream adapter processes an item with at most four concurrent part conversions and preserves part order. Cache hits add no image download count or download time to chat latency metrics.
- **Voice transcript cache (`voiceTranscriptCache.ts`)**: keyed by Discord message ID. Stores speech-to-text and text-to-speech transcripts for historical context. Uses a 120-minute TTL.

### Provider and integration metadata

- **LLM model cache (`llmCacheStore.ts`)**: model catalog warmed from the `llms` table. A committed
  scheduled catalog change refreshes this cache and clears cached model selections in persona state
  and channel overrides across processes.
- **OpenRouter catalogs (`openrouterCatalog.ts`)**: separates models into text, embedding, image, and video catalogs (`openrouterCapabilityCache.ts`, `openrouterEmbeddingModelCache.ts`, `openrouterImageModelCache.ts`, `openrouterVideoModelCache.ts`). Keyed by lowercase model codename. Refreshed on misses and in the background via a 6-hour TTL. Collapses concurrent lookups into single network requests and enforces a 60-second minimum refresh interval. Excluded from emergency clearing to prevent chat traffic from blocking on provider discovery. Speech registration uses the same catalogue machinery in `openrouterSpeechModelCache.ts`, requires a successful fresh snapshot, and checks endpoint cloning flags separately. Speech targets and voice bindings are read from the database.
- **The rejected parameter cache** (`rejectedParameterCache.ts`) remembers which fields to omit or
  rename and when to disable reasoning for tool use after
  [parameter recovery](/architecture/pipelines/provider/02-raw-chunk-generation/#shared-parameter-degradation).
  Each process keeps up to 1,024 entries keyed by a hash of the provider, model, endpoint,
  connection ID and credential. Non-streaming custom text calls learn the token limit field name
  per endpoint, model and credential without a connection ID. Saving a custom text endpoint
  invalidates entries for its connection ID across processes. Entries expire after one hour,
  or ten minutes on OpenRouter because the serving backend can change.
  Reads leave the expiry unchanged.
- **Live model limits cache (`liveModelLimitsCache.ts`)**: keyed by `provider:codename` for Anthropic and Google models APIs. Successful lookups persist for 24 hours. Failed attempts cache a 10-minute retry interval while serving catalog defaults.
- **NovelAI subscription cache (`novelaiSubscriptionCache.ts`)** stores validated active subscriptions
  for 24 hours. It identifies credentials with HMAC-SHA-256 and a process-local key. Personal, DM,
  and rotation requests use their selected credential. Model profiles derive allowances. Inactive
  subscriptions and failed or malformed lookups stay uncached and fail preparation. Credential
  identities stay inside the cache and never appear in logs or prompt exports.
- **Guild MCP configuration cache (`guildMcpConfigCache.ts`)**: caches active MCP server registrations and discovered tool name snapshots.

### Ephemeral workflow sessions

- **Webhook cache (`src/utils/discord/webhook/webhookCore.ts`)**: caches the primary Discord webhook by parent channel, managed slots by webhook ID, and legacy persona webhooks by channel and persona. Encrypted tokens restore managed slots after a restart. Primary lookup restores only the primary; local-avatar dispatch restores the other persisted slots for selection. Historic operations restore slots by exact webhook ID and leave the primary entry intact. A failed slot-list query allows the next lookup to retry immediately. Verified SHA-256 assignments hydrate the data-URI cache on an exact match, avoiding a redundant PATCH after restart. An uncertain PATCH clears the cached assignment. Successful sends update in-memory use order; persisted row order supplies the restart order. Parent-channel locks cover local-avatar selection and sending. Lifecycle lookup uses separate coordination, and restoration shares a per-webhook lock with avatar PATCHes. HTTPS overrides bypass avatar locks. Invalidation can remove one failed webhook or every webhook in a channel.

- **Natural Nudges meters (`src/modules/natural-nudges/runtime/processor.ts`)**: per-server heat, waking
  hours, and last `message_sent` time, kept for 15 minutes because they move over days. The same
  processor holds the rolled lull in memory, and `runtime/inFlight.ts` holds the one-nudge-per-server
  lock that idle nudges and Active Nudges share.
- **Active Nudge gate (`src/modules/natural-nudges/runtime/configCache.ts`)**: per guild, the server ID,
  settings, effective channels, and heat the Active Nudge counter checks on every message, kept for 5
  minutes. A miss is shared by every message that arrives while it loads, and a failed read is not
  cached. `invalidateNaturalNudgeConfigCache` runs after a successful settings write on the plugin
  page, a workspace import with a `nudges` section, and a server reset. Phase A and the re-check
  before sending still read settings and persona interests fresh. The Active Nudge counters, rests, and
  per-channel watches live in `runtime/activeNudges.ts` and start over after a restart.

Managed webhook caches hold at most four slots per parent channel. Cache counts include pool slots,
and clearing the cache leaves their database rows and Discord webhooks intact for restoration.
Delivery continuity stores the actual webhook ID and delivered identity separately from avatar
assignments. Reassigning a slot changes future sends; historic edits and deletes resolve the
message's webhook ID even after the cache is cleared. Bot fallbacks clear the channel's webhook
continuity, while failed sends leave the last successful delivery intact.

Committed appearance has a separate lifetime from webhook adjacency. Intervening messages can
break a Discord group without changing a persona's remembered sprite. `recordPersonaDelivery()`
updates both stores after successful delivery. Held response drafts update neither store.

## Write invalidation contracts

Caches derive their state from PostgreSQL. To prevent serving stale data, write operations must invalidate affected cache keys directly after a database transaction commits successfully.

Repositories or their calling workflows own database writes and paired invalidation. Check both
when changing a write path. Memory creation invalidates both scopes before notification. Scoped
memory rows and vectors used by [recall](/architecture/pipelines/memory/ltm/#decay-lifecycle) load
fresh; daily accounting invalidates affected server snapshots after commit. Domain invalidators include:

- Server or persona updates call `invalidateTomoriStateCache(serverDiscId)`. Concurrent readers share
  a roster query. If a write invalidates the roster or the cache clears during that query, readers
  retry even when the query fails. This keeps a stale fallback from undoing a jail or pardon.
  `PersonaRepository.removePersona()` invalidates the roster after the delete commits. Voice and
  avatar cleanup follow.
- User setting or memory writes: `invalidateUserCache(userDiscId)`.
- `/personal nuke` also evicts the person's DM setup after commit: server state under their Discord user ID,
  persona sprites, the SillyTavern preset, MCP configuration, and channel context notes. File cleanup follows.
- Blacklist toggles: `invalidateUserBlacklistCache(serverDiscId, userDiscId)`.
- Whitelist or cooldown override changes: `invalidateWhitelistCache(serverDiscId, channelDiscId?)`.
- Emoji or sticker updates: `invalidateEmojiStickerCache(serverId)`.
- Channel prompt overrides: `invalidateChannelPromptCache(serverId, channelDiscId)`.
- Channel LLM overrides: `invalidateChannelLlmCache(serverId, channelDiscId)`.
- Persona sprite updates: `invalidatePersonaSpriteCache(personaId)`.
- Committed appearance: sprite invalidation also removes the persona's appearance entries; server state invalidation removes entries for that server. Persona update, removal, and preset replacement invalidate the affected persona after write success. Clearing the sprite or persona-state cache clears all committed appearance entries.
- Personal spotlight updates: `invalidatePersonalSpotlightCache(serverId, userId?, channelDiscId?)` (drops the server gate alongside matching result entries).
- Webhook deletion or recreation: webhook invalidation helpers in `src/utils/discord/webhook/cache.ts`.
- MCP tool discovery updates: `invalidateGuildMcpConfigCache(serverId)`.
- NovelAI credential add/replacement: saved-config repository upserts invalidate the old and new credentials after successful writes. Adding a rotation key invalidates that key after insertion. Unchanged stored credentials retain their entries.

Inactive API key cleanup invalidates affected server snapshots and clears NovelAI subscription metadata
after each committed batch. Subscription-cache clearing is broadcast to peer processes. Credential
generation checks at dispatch still reject a removed or replaced cached key if a notification is lost.
Activity-only writes preserve configuration edit timestamps; the request gate reads generation metadata
from PostgreSQL.

Invalidating before write success is forbidden: a rolled-back transaction would leave the cache empty, prompting an immediate refetch of the pre-write database state.

## Cross-process invalidation

In [subset mode](/architecture/subsystems/sharding/), `src/utils/cache/invalidationBus.ts` uses
PostgreSQL LISTEN/NOTIFY for derived-cache eviction. Startup acquires shard leases, subscribes,
and flushes registered caches before presence restoration, warming, or Discord login. Subscription
failure or a failed initial flush prevents startup. Bun's subscription callback flushes registered
caches again after reconnection because notifications missed while disconnected cannot be replayed.
All-owner mode opens no listener and publishes nothing.

Write owners keep local eviction immediately after database success. Registered invalidators also
publish bounded batches of identifiers; peer handlers validate the envelope and arguments, ignore
self echoes, and evict without rebroadcasting. Payloads contain no cached values or credentials.
Publish and handler failures emit metrics and warnings; notification delivery is best effort and
does not roll back an already successful write. Existing cache expiry remains a recovery path.

Registrations live beside their domain invalidators: server/persona state, users and blacklists,
whitelists, emoji/stickers, channel prompt/model/context overrides, sprite and appearance state,
persona blocks, spotlights, user-scoped STM, SillyTavern presets, guild MCP configuration, and Natural Nudge settings.
User STM erasure notifications evict summaries, raw messages, and bulk-hydration markers without
database writes. Reconnection flushes all user-scoped STM and its markers, preserving server-scoped STM.
New cross-owner database-derived caches must register eviction and reconnect flushing with the bus.
Active channel queues, webhook slots, and conversation runtime state stay in their owner process;
notifications do not transfer live work. Shutdown stops publishing, unsubscribes, and settles pending
publishes within the shared coordination cleanup bound.

## Emergency memory cleanup
<!-- anchor: emergency-memory-cleanup -->

When the memory monitor observes RSS approaching container limits (`MEMORY_CRITICAL_THRESHOLD` of `CONTAINER_MEMORY_LIMIT_MB`), it triggers `clearEmergencyCaches()` in `src/utils/cache/emergencyCacheClearer.ts`.

- **Evicted data**: clears recoverable database-backed and API-derived caches: Tomori state, user profiles, whitelists, channel LLM overrides, emoji and stickers, guild MCP configs, personal spotlights, NovelAI subscriptions, preset avatars, recent context images, voice transcripts, markdown tables, persona sprites, committed persona appearances, and volatile Discord.js client collections (messages, bot users, presences, and voice states).
- **Preserved data**: preserves active conversational state (non-expired short-term memories), static LLM model catalogs, provider capability maps, command registries, active channel locks, and background execution queues. Expired STM entries are swept.
- **Forced collection**: `clearEmergencyCaches()` triggers a forced garbage collection pass before recording post-clear telemetry. Dropping references alone does not ensure immediate reclamation, so post-clear measurements need collection context. RSS and native allocations can still remain high.
- **Configuration flags**:
  - `EMERGENCY_CACHE_CLEAR_ENABLED=true`: master toggle for emergency clearing.
  - `EMERGENCY_CACHE_CLEAR_INCLUDE_STM=false`: preserves active short-term memories. Enabling this drops conversational history and represents an extreme recovery posture.
  - `EMERGENCY_CACHE_CLEAR_DISCORD_VOLATILE=true`: permits sweeping discord.js message and presence caches.

## Native image memory

Image manipulation through `sharp` (backed by `libvips`) allocates decoded bitmaps outside the
JavaScript heap. Heap and JavaScript buffer metrics do not capture every native allocation, so
diagnosis must also consider process RSS. JavaScript cache eviction cannot directly clear libvips caches.

Process-global limits in `src/init/media.ts` configure `sharp` at startup:

```dotenv
SHARP_CONCURRENCY=1
SHARP_CACHE_MEMORY_MB=16
SHARP_CACHE_ITEMS=50
SHARP_CACHE_FILES=0
```

Concurrency is the dominant factor: each concurrent pipeline retains independent decoded bitmaps. Keeping concurrency at `1` bounds memory spikes on memory-constrained containers.

## Source pointers

- `src/utils/cache/emergencyCacheClearer.ts`: emergency cache eviction and telemetry.
- `src/utils/cache/tomoriStateCache.ts`: server configuration and persona caching.
- `src/utils/cache/userCache.ts`: user profile and blacklist caching.
- `src/utils/cache/channelWhitelistCache.ts`: channel and role whitelist admission cache.
- `src/utils/cache/shortTermMemoryCache.ts`: conversational short-term memory cache.
- `src/utils/cache/personalSpotlightCache.ts`: personal spotlight dual-map cache and capacity enforcement.
- `src/utils/cache/openrouterCatalog.ts`: multi-modal OpenRouter capability catalog and refresh loop.
- `src/init/discord.ts`: client collection sweepers and voice participant protection.
- `src/utils/image/imageProcessor.ts`: bounded recent-image downloads and shared in-flight processing.
- `src/init/media.ts`: `sharp` native image buffer concurrency and memory caps.
