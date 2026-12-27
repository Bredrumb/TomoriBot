---
title: "Security & Privacy"
aiGenerated: true
---

The security and privacy subsystem enforces trust boundaries across environment secrets, database encryption, remote network fetches, and Discord user privacy. It isolates infrastructure credentials, encrypts API keys at rest with versioned keys, guards against SSRF attacks on user-supplied URLs, and protects user data through tiered privacy levels and server blacklists.

## Secrets management and environment isolation

Application secrets are managed by `src/utils/security/secretsManager.ts` during startup in `src/index.ts`.

- **Resolution hierarchy**:
  1. Development environments (`RUN_ENV != "production"` or `TEST_PRODUCTION=true`): loads values from `.env`.
  2. Production with `SECRET_FILE`: reads mounted JSON secret file (such as `/run/secrets/tomoribot.json` in Azure or Docker Compose).
  3. Production with `GCP_SECRET_FILE`: reads mounted GCP Secret Manager volume file (legacy Cloud Run).
  4. Production fallback: queries AWS Secrets Manager (`tomoribot/production`, region from `AWS_REGION`, default `us-east-1`).
- **Startup validation**: the loader verifies core database credentials (`POSTGRES_HOST`, `POSTGRES_PORT`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`), Discord authentication (`DISCORD_TOKEN`), and at least one encryption key (`CRYPTO_SECRET` or a versioned key). Outside production, `src/index.ts` checks `ALLOW_PRIVATE_NETWORK` before loading secrets; see the private IP blocking item below.
- **Database transport**: `RUN_ENV=production` connects with verified TLS. `TEST_PRODUCTION=true` rehearses production locally and skips TLS only when `POSTGRES_HOST` is a loopback address (`localhost`, `127.0.0.1`, `::1`); any other host keeps verified TLS, including the restore preflight.
- **Environment mapping**: verified secrets populate `process.env`. `CryptoKeyManager.initialize()` executes immediately after secret loading so encryption keys are ready before database connection initialization. The selected secret source replaces the entire encryption-version set, including `CRYPTO_SECRET_CURRENT`; undeclared ambient versions are cleared. Runtime and maintenance scripts use this same loader.
- **Registered secret names**: `registerSecretEnvKeys()` adds deployment-specific names to the optional set before loading, and every source (environment, mounted JSON, AWS Secrets Manager) then loads them like a built-in optional field. Registering after `getAppSecrets()` has run throws, because a late name would be missing from the returned secrets and silently disable the feature that needs it. On `release`, `src/init/secrets.ts` registers Supporter Billing's `TOMORI_SUPPORTER_*` names, `TOMORI_PUBLIC_BASE_URL`, and `TOPGG_TOKEN` at import, before the loader runs.
- **Feature-owned startup validation**: a feature that is enabled by a loaded secret validates its own required set after propagation. Supporter Billing refuses to start when it is enabled without the config JSON, a Patreon credential referenced by that config, or the OpenRouter management key; optional tuning settings stay optional.
- **Subprocess arguments**: other local users can read a process's command line, so secrets never go there. `withPostgresPassfile()` in `src/utils/backup/dataBackup.ts` gives `pg_dump` and `psql` the database password through a private temporary `PGPASSFILE` and removes the bot's own database credential variables from their environment. The OpenRouter video `curl` fallback reads its headers and body from stdin (`-K -`).
- **Log redaction**: every `log` method, including `log.metric`, passes its fields through `sanitizeLogPayload()` before either sink. `MetricSampleRepository` applies the same redaction to fields before inserting new `metric_samples` rows. Numeric fields keep their type; existing database rows are not rewritten.

## Encryption at rest and key rotation

External provider API keys stored in PostgreSQL are encrypted using symmetric cryptography via PostgreSQL `pgcrypto` (`pgp_sym_encrypt` with AES-256 and compression).

- **Storage format**: encrypted keys are stored as `BYTEA` alongside an integer `key_version`.
- **Inventory**: `src/utils/security/encryptedColumns.ts` owns the columns shared by audit, rotation, and backup recovery checks: saved server and personal provider credentials, rotation pool members, optional API keys, MCP auth tokens and sign-in grants, managed webhook tokens, and the legacy `server_model_configs.api_key` mirror while it exists. Null ciphertext and main-key pointer rows are skipped. Null version tags mean V1.
- **Key strength**: generated keys are 32 or more random characters (`bun run setup`, or `openssl rand -base64 32`). pgcrypto adds no application KDF, so a guessable key exposes every credential in a dump. Startup warns, by version name only, about any key shorter than 32 characters and still loads it, because refusing it would strand the credentials it protects. `rotate-keys --bot-stopped` refuses a short current version, so weak material cannot spread to every row. Length cannot prove entropy; a long key typed by hand is still weak.
- **Key selection**: all `CRYPTO_SECRET_V<positive integer>` fields are loaded. Legacy `CRYPTO_SECRET` supplies V1 unless `CRYPTO_SECRET_V1` is present. New writes use `CRYPTO_SECRET_CURRENT` or the highest available version. JSON sources accept the current version as a string or numeric positive safe integer; master keys must be strings. Invalid or unavailable current versions stop initialization before writes.
- **Decryption**: each row requires the key matching its stored version. Conversion can go directly from any retained version to the current one; versions need not be consecutive.
- **Audit and rotation**: `bun run audit-keys` and `bun run rotate-keys --dry-run` check actual decryptability across the inventory. Audit reports secret-free table, column, row ID, and version failure context and continues checking later credentials. Incomplete queries, missing or wrong keys, and failed rows produce a non-zero exit. Rotation uses atomic conditional updates of ciphertext and version, refusing rows changed since the scan. It normalizes null V1 tags even when V1 is current. Successful earlier updates remain committed after partial failure. A running instance that decrypts a row under an older key re-encrypts it through the same conditional update (`lazyRotateEncryptedRow`), so a credential replaced since the read is skipped rather than overwritten.
- **Process caches**: stop every bot instance before `bun run rotate-keys --bot-stopped`, audit afterward, then restart all instances. A separate script cannot invalidate another process's caches. See [Maintenance & Backups](/self-hosting/maintenance/#rotating-encryption-keys) for the operator procedure.
- **Backup recovery**: new bundles contain the database dump and a version inventory, with no secret configuration. Restore enables `pgcrypto` on the target and then decrypts every credential in the dump using separately provisioned keys before loading SQL. Extension setup failure is reported separately and stops recovery. Legacy bundles still contain raw `config.env` secrets; restore warns and leaves that file untouched. Keep a protected key archive separate from retained backups. A live-row audit cannot establish that old backups are recoverable.

## Provider API key pool and failover

Server-wide provider keys support pooled failover and load balancing via `src/utils/security/keyRotation.ts`:

- **Key rotation table**: `api_key_rotation` stores encrypted keys and provider bindings. Telemetry is tracked in `api_key_rotation_runtime_state`.
- **Selection**: keys are selected by lowest `usage_count` across healthy pool members.
- **Error cooldowns**: keys that encounter rate limits enter a 60-second cooldown. Keys with general API errors enter a 5-minute cooldown.
- **Main key pointer**: each provider maintains a primary pointer (`is_main_key_pointer = true`) so the server's primary credential participates in rotation without coupling to other providers.
- **Personal scope isolation**: personal provider credentials (`/personal providers`) bypass rotation pools entirely. They edit the user's primary saved credential directly and never read or write server rotation rows.

## Copying server credentials
<!-- anchor: copying-server-credentials -->

`credential_owner_user_id` identifies the user who supplied each server credential in
`saved_provider_configs`, `api_key_rotation` and `opt_api_keys`. Each custom endpoint capability
has its own saved configuration. Promoting a backup moves its owner to the primary. Encryption
rotation and model edits preserve ownership. Existing keys and keys whose owner was deleted
remain usable with a null owner.

`ProviderOwnershipRepository` verifies unassigned keys against the stored value and supports
[host assignment](/self-hosting/maintenance/#assign-provider-ownership). Ownership controls copying
only. A manager replacing a credential gets copy access to the replacement. Changing an
authenticated endpoint URL requires submitting a token again. An authenticated endpoint with
a missing token or a legacy placeholder needs a replacement token before verification.
Verification and copying skip unreadable credentials. An unreadable primary key or required
token blocks that connection. An unreadable backup leaves the primary and other backups
available. Managers can still edit or remove the connection in `/providers`.

`ProviderCopyRepository` checks source ownership and destination conflicts in one transaction.
The review includes image model purposes, so editing a purpose invalidates the selection.
Each distinct endpoint token gets fresh ciphertext in the destination. Capabilities that shared
a token still share it there, so activity on one keeps the others active without renewing the
source token. For tokenless endpoints, the destination encrypts a fresh placeholder with the
current key if the source stored one. A null key stays null, so neither case needs the source
encryption key. The copy includes scoped registrations and creates new connections and model
rows for custom endpoints.
The destination's active configuration, personal credentials, host authentication and usage
counters stay out of the transfer.

## Inactive database API keys

`API_KEY_INACTIVITY_DAYS` optionally removes dormant server, personal, rotation-pool and optional-service
API keys. Unset disables deletion. Tracking stays active in either mode. Existing credentials receive
a full grace period when the activity migration runs; never-used keys age from insertion or replacement.
Later enabling deletion can immediately remove keys whose tracked inactivity exceeds the policy.

`credentialResolver` and other stored-key owners attach generation references to `ProviderUsageContext`.
The final fetch gate in `providerRequestHook.ts` commits activity before sending a matching authenticated
request, including requests that receive authentication or quota failures. The Google SDK shares this
gate because it has no asynchronous transport interceptor. OpenRouter's non-fetch video transport calls
the same activity writer explicitly. Anonymous downloads, decryption and local validation do not renew
activity. Prompt inspection uses cached subscription facts and model limits without refreshing them.

`ApiKeyRetentionRepository` uses PostgreSQL row locks and generation checks to serialize activity,
replacement and cleanup across processes. A stale generation or failed activity write prevents dispatch.
Encryption maintenance and saving the same key preserve its age and generation. Assembled server state
reads the active saved provider credential; the migration preserves legacy-only active keys. Deprecated
mirrors remain in the encryption inventory and are cleared with an expired primary key.

The primary process runs bounded cleanup through `src/timers/apiKeyJanitor.ts`. Successful batches
invalidate server snapshots and subscription metadata locally and through the invalidation bus. Saved
model/settings rows remain; existing triggers retire speech bindings and clear dependent selections.
An eligible extra rotation key replaces an expired primary without resetting its activity age. Cleanup neither decrypts keys nor contacts providers. Host ADC, unauthenticated endpoint placeholders,
OAuth tokens and webhook credentials are outside this policy. See the
[operator procedure](/self-hosting/maintenance/#inactive-api-key-cleanup) for backup and revocation limits.

## Privacy model and participant protection

The privacy subsystem balances contextual AI personalization against user consent and data minimization.

### Global privacy levels

Configured via `/personal config` and persisted in `users.privacy_level`:

- **Level 0 (`MINIMAL`)**: full personalization context. Includes roles, status, and personal memories when permitted.
- **Level 1 (`PARTIAL`)**: reduced personalization. Excludes status, roles, and personal memories from prompt assembly.
- **Level 2 (`FULL`)**: maximum privacy posture.
  - Messages from level-2 users are filtered out of conversation history context.
  - Non-manual chat triggers silently ignore the user in `messageCreate`.
  - Participant reference discovery suppresses saved nicknames from output mentions, tool targets, and prompt projections.

### Server-scoped blacklists

Managed via `/moderation` and persisted in `personalization_blacklist`:

- Keyed by `(server_id, user_disc_id)`.
- Excludes the user from personalization enrichments within that guild.
- Does not affect account existence or global interactions outside that server.
- Extension enrichers receive cloned, privacy-filtered core fields; they cannot restore suppressed names, memories, presence, roles, or physical appearance.

### Persona user moderation

`persona_user_blocks` stores persona-scoped moderation records:

- Keyed by `(server_id, persona_id, user_disc_id)`.
- `mute`: prevents the user from triggering the persona.
- `block`: prevents triggers and hides the target's recent messages from the persona's conversation history context.
- Does not alter stored memory rows.

## SQL injection protections

TomoriBot prevents SQL injection through query parameterization and identifier allowlists:

- **Parameterized templates**: queries use Bun SQL templates or explicitly parameterized `sql.unsafe()` calls, passing untrusted values out of band. Raw SQL text is reserved for owned schema statements and validated identifiers.
- **Dynamic identifier allowlists**: dynamic column updates pass through explicit allowlists in `src/utils/db/sqlSecurity.ts` (`validateUserFields`, `validateTomoriFields`, `validateTomoriConfigFields`). Unrecognized field names throw validation errors before query construction.

## SSRF and remote URL security gate
<!-- anchor: ssrf-and-remote-url-security-gate -->

Guild MCP servers, custom LLM endpoints, and `safeDownload()` media requests use `remoteUrlSecurity.ts` and the DNS-pinned `userRemoteFetch.ts`. The `fetch_url` tool also validates inputs through `src/tools/fetchUrl/urlSafety.ts`, because its optional Crawl4AI engine runs outside this process. The guards share production policy and the cloud metadata denylist.

### Security constraints

- **Production HTTPS requirement**: in production (`RUN_ENV=production`), all endpoints must use HTTPS (`PRODUCTION_HTTPS_REQUIRED`). Plain HTTP is rejected unless the `fetch_url` opt-in below admits a private address.
- **Localhost and private IP blocking**: the gate rejects private, loopback, and reserved targets, and plain HTTP, unless the caller passes `allowPrivateNetwork`. Registered services (custom endpoints, guild MCP servers, and the Matrix homeserver's media redirect) pass `getEndpointRemotePolicy()`, which admits private targets over HTTP or HTTPS outside production when the operator sets `ALLOW_PRIVATE_NETWORK=true`, or only the `host:port` origins it lists. A list is matched against each URL's literal host and effective port before DNS, on every redirect hop. Outside production `src/index.ts` refuses to start until that variable is `true`, `false`, or a valid list, because no default suits both a host running local models and a community with untrusted members. Production always rejects them, so the hosted instance's communities cannot reach its network. Member-supplied media (attachments, posted links and their `og:image`, avatars, search and provider result images) keeps the default in every environment, so a posted link cannot reach the bot host's loopback or LAN. `strict` ignores `allowPrivateNetwork` and takes precedence. `fetch_url` calls with `strict` unless the operator sets its separate opt-in `FETCH_URL_ALLOW_PRIVATE_NETWORK`, which passes `allowPrivateNetwork` and applies in production too. Neither exception permits cloud metadata access.
- **Cloud metadata denylist**: requests to cloud instance metadata services are blocked across all environments via `src/utils/security/cloudMetadata.ts`: link-local `169.254.0.0/16` (which `metadata.google.internal` resolves into) and `fe80::/10`, AWS `fd00:ec2::254`, GCP `fd20:ce::254`, and Alibaba Cloud `100.100.100.200`. The Alibaba entry is that single address, because the surrounding carrier-grade NAT range carries legitimate overlay networks. Both guards judge an IPv6 address that embeds IPv4 (mapped, IPv4-compatible, NAT64 `64:ff9b::/96`, 6to4 `2002::/16`) by its embedded IPv4, through `src/utils/security/embeddedIpv4.ts`, for this denylist and the private-range blocklist. The guarantee covers requests this process sends. Crawl4AI's browser is outside it; see the redirect item below.
- **Unresolvable hosts**: `fetch_url` refuses a hostname that fails to resolve or resolves to no address, in every environment, because the metadata denylist cannot judge an address it never saw.
- **Fetch response limit**: `MAX_FETCH_SIZE_MB` accepts positive safe integers. An absent or invalid value uses 5 MiB in production or 50 MiB in development. Native fetch and Crawl4AI share this validated limit, so malformed deployment settings cannot disable their byte caps.
- **Pinned DNS resolution**: `fetchUserRemoteUrl()` resolves the hostname once, validates the resulting IP addresses against policy, and pins the socket connection directly to the validated IP. This eliminates DNS rebinding time-of-check to time-of-use (TOCTOU) attacks.
- **Redirect revalidation**: the pinned fetcher resolves and validates each redirect before following it, with a default maximum of three hops (`USER_REMOTE_FETCH_MAX_REDIRECTS`). Guild MCP transports reject redirects. Crawl4AI handles redirects, DNS, and subresources externally and is enabled only where private-network fetching is permitted; it does not provide the pinned fetcher's per-hop guarantee. The bot preflight cannot pin the browser's DNS. The pinned Crawl4AI image applies its own non-global destination block unless `CRAWL4AI_ALLOW_INTERNAL_URLS=true`, which TomoriBot cannot verify at runtime. Crawl4AI response and error bodies are read with byte limits and shape checks before use.

The Matrix bridge sends its appservice token only to the configured homeserver. Media identifiers are validated before the token is attached, and a media redirect is followed anonymously through `safeDownload`. See [Matrix bridge](/architecture/integrations/matrix/bridge/#media-downloads) for identifier validation, listener exposure, and the room encryption gate.

Guild MCP Streamable HTTP and SSE responses are capped at 8 MiB before SDK parsing, including discovery and internal rule-checker calls. Requests stay on the registered origin. Arbitrary administrator-selected remote services own their downstream network work. Schema-identified URL inputs receive a bot preflight, which cannot enforce the remote service's DNS, redirects, or download limits. See [Tool system](/architecture/subsystems/tool-system/) for replacement routing and recovery.

MCP sign-in keeps that origin confinement by using two fetchers: authorization-server discovery and client registration go through a separate strict, HTTPS-only fetch, and the MCP transport fetch is never widened. Each access token is requested for one MCP resource and sent only to that origin; the authorization code and refresh token go only to the token endpoint recorded at discovery. The callback never exchanges the code directly: a confirmation page names the Discord server and MCP host first, so a sign-in link sent by another person cannot silently attach the victim's account to the sender's server. Sign-ins in progress live only in process memory for 10 minutes. See [Tool system](/architecture/subsystems/tool-system/#guild-mcp-integrations) for the flow and reauthorization.

Tool dispatch rechecks provider/model support, declared flags, live context, and bot permissions. Invoking-user authorization and quotas remain in the owning tool. Status prompt and context previews use `canViewPromptText` on each interaction. Persona and Matrix relay identity require a managed webhook ID bound to the guild/channel before any name matching or admission exemption; repository failures grant no trust.
- **Redirect credentials**: a configured credential belongs to one origin (scheme, hostname, and effective port), and a redirect response cannot extend that trust. Same-origin redirects keep every header and their method semantics. At an origin change the fetcher keeps only a short list of non-credential headers (`Accept`, `Accept-Language`, `Content-Language`, `Content-Type`, `User-Agent`) and follows anonymously, so signed asset URLs still download. Dropped headers are never reattached on a later hop. A credentialed HTTPS to HTTP downgrade, or a cross-origin target that embeds a username or password, is refused before anything is sent. When the new origin answers an anonymous follow with 401, 403, or 407, the fetcher throws `RemoteUrlPolicyError` with `REDIRECT_CREDENTIALS_WITHHELD`; custom chat and endpoint setup turn it into a localized message telling the owner to enter the endpoint's final URL directly.
- **Discord attachments**: attachment and CDN URLs are signed and download anonymously through `safeDownload()`. No download path attaches the bot token.
- **Policy refusals**: deliberate policy rejections throw `RemoteUrlPolicyError`, logged at `warn` level with `error: "blocked_by_policy"`. These rejections represent expected policy enforcement rather than system failures, keeping them out of incident alerts and `error_logs`.

## Runtime guardrails and anti-abuse

- **Cooldown system**: rate-limits slash commands by category and message triggers by user, channel, or guild.
- **Generation quotas**: text, image, and video generation quotas tracked by `QuotaRepository` reserve one unit atomically before paid work, refuse the request when the counters are unavailable, and prevent token and resource exhaustion. A unit is refunded only when no provider call succeeded (text) or the request was never accepted (image and video), because killed, silent, or unpostable work is still billed. Each occurrence of a member's scheduled task charges that member.
- **Stream flood guard**: limits streaming update chunks via `STREAMING_LIMITS.MAX_FLUSH_COUNT`.
- **Memory pressure guard**: `memoryGuard` monitors container RSS. Approaching critical thresholds initiates `clearEmergencyCaches()` and forced garbage collection.
- **Bounded media downloads**: `safeDownload()` enforces byte ceilings, timeouts, and content-type validation for external attachments, avatar imports, and provider media.
- **Audio conversion**: ffmpeg detects a file's format from its content, and playlist and manifest formats make it open whatever URLs and local files the upload names, outside the SSRF gate. `ffmpegConvert.ts` admits only self-contained audio formats and kills a conversion at its deadline. Any ffmpeg call on audio from outside the process must reuse `AUDIO_INPUT_ARGS` or name one input format with `-f`.
- **OpenRouter media responses**: image JSON is capped at 64 MiB on both native and Gemini chat transports, with a 1 MiB error cap. Video discovery and job responses are bounded before parsing. Job responses must pass the provider schema and polls must identify the submitted job. Media failures remove the supplied API key before returning to command or tool callers; raw video response bodies stay out of diagnostics.
- **Hosted speech**: adapters send credentials only to fixed provider origins and reject redirects. Responses are bounded before JSON/base64 decoding and audio validation; reference downloads use the existing SSRF gate. Failure results and log metadata omit scripts, descriptions, direction, reference bytes, and credentials. Operator error records and the gated **Show Full Error** modal carry the upstream error body with the request's key removed and log redaction applied; since a provider can echo request text, the body is kept out of public replies and tool results. Speech tool traces hide script and direction values. Google receives and stores prompted voice identities; OpenRouter receives inline reference audio and its optional transcript. Remote identity cleanup uses its original credential owner and revision, and cancellation cannot guarantee deletion of an identity whose creation response never arrived. See [Voice system](/architecture/integrations/voice/) for lifecycle and size limits.
- **Provider archives and helper output**: NovelAI image responses are read up to 32 MiB under a 180-second deadline that covers the body. The ZIP may hold at most 8 entries, and each entry's declared size is checked before it is inflated, because a small archive can expand without limit. OpenRouter video helpers (`curl` or PowerShell) run with a capped output read, a deadline, and kill on overflow or abort; they never follow redirects. A video on another host, or any redirect, is fetched anonymously through `safeDownload()` without the API key. Every provider video download shares `PROVIDER_VIDEO_DOWNLOAD_MAX_MB`.
- **PDF parsing**: `pdf-parse` has no abort and the size cap bounds bytes rather than parse time, so `parsePdfWithDeadline()` in `src/utils/documents/textExtractor.ts` parses each PDF in a worker thread and terminates it after 20 seconds. Both `read_file` and document uploads go through it.
- **Reminder growth**: a server holds at most `MAX_REMINDERS_PER_SERVER` (100) pending reminders. The count is checked under a lock on the server row, so concurrent tool calls cannot overshoot it.
- **Local reference images**: a stored character-reference path loads only from its owner's directory (`data/charreferences/<personas|users>/<id>/`). Settings imports can store any path string, so the shared base-directory check alone would let one owner read another's file.

## Supply chain security

- **Deterministic lockfiles**: builds use `--frozen-lockfile` with strict dependency pinning.
- **Pinned runtime images**: production Docker containers pin Bun base images by digest; GitHub Actions workflows pin external actions by full commit SHA.
- **No bundled MCP processes**: the bot starts no local or stdio MCP server. Default search and page reading run in process; MCP tools come only from administrator-registered remote guild servers.
- **Dependency audits**: pull-request CI runs `bun audit --audit-level=high` as an advisory step, because a merge commit can carry advisories its author cannot fix. The `release` deployment workflows block on `bun run audit:clean` and Trivy container scanning.
- **OIDC authentication**: production deployment workflows use short-lived OIDC tokens for cloud provider authentication rather than static credentials.

## Source pointers

- `src/utils/security/secretsManager.ts`: secret loading, environment resolution, and startup validation.
- `src/utils/security/crypto.ts`: `pgcrypto` symmetric encryption and decryption.
- `src/utils/security/keyManager.ts`: encryption key version discovery and rotation.
- `src/utils/security/keyRotation.ts`: provider API key pool failover and error cooldowns.
- `src/utils/security/remoteUrlSecurity.ts`: centralized SSRF validation gate and IP classification.
- `src/utils/security/userRemoteFetch.ts`: pinned-DNS fetch implementation and redirect revalidation.
- `src/utils/security/safeDownload.ts`: bounded media download wrapper.
- `src/utils/db/sqlSecurity.ts`: SQL identifier validation and allowlists.
- `src/db/schema.sql`: encrypted credential storage definitions.
