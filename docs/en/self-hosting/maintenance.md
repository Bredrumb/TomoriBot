---
title: "Maintenance & Backups"
sidebar:
  order: 5
aiGenerated: true
---

Manage your self-hosted TomoriBot instance with CLI scripts that update code, back up or restore data,
rotate encryption keys, and check your settings. Run them from your host terminal or Docker
environment. For in-Discord data exports and deletions, see [Data Handling](/features/knowledge/data-handling/).

TomoriBot applies pending database migrations on startup. Some can remove data and do not roll back
automatically, so back up before updating or switching branches.

## Maintenance scripts

| Command | Description |
|---|---|
| `bun run setup` | Open the setup wizard for base install and optional modules. |
| `bun run update` | Back up first, then pull latest code and install dependencies, preset artwork, voice clips and fonts. |
| `bun run backup` | Create a bundle in `backups/` with your database dump and required encryption-version metadata. Secrets stay separate. |
| `bun run restore-backup` | Restore the database using separately provisioned encryption keys (`--latest` or `--from backups/<dir>`). |
| `bun run backup:personas` | Export only personas, with server memories, across all servers. Re-import them with `/persona import`. It cannot restore a database. |
| `bun run nuke-db` | Drop all tables (start the bot afterward to reinitialize). |
| `bun run purge-commands` | Clear all registered Discord slash commands. |
| `bun run rotate-keys --bot-stopped` | Re-encrypt all encrypted fields to the current key version. |
| `bun run env-doctor` | Read-only check of your configuration: lists `.env` entries that nothing reads (names only, never values) and where each variable is used. |

| Command | Needs on the host |
|---|---|
| `bun run backup`, `bun run update` | `pg_dump` in your PATH |
| `bun run restore-backup` | `psql` in your PATH |
| `bun run update --docker` | Bun, Git, and Docker. The backup runs in the container, so no PostgreSQL tools |

For local avatars, keep TomoriBot's managed webhooks. Deleting them stops the bot from editing older
webhook messages.

## Updating

Stop the running bot, record the current commit with `git rev-parse HEAD`, then run the backup-first
updater:

```sh
bun run update
```

- It backs up the database, pulls the code, and installs dependencies and assets. Back up media and
  encryption keys separately.
- Add `--build` if you run from `dist/`. For Compose, see
  [Docker Compose](/self-hosting/docker-compose/#maintenance-updating-and-backups).
- Test branches on a separate database, because switching back does not undo migrations.
- If a migration fails, keep the bot stopped, check the logs, and follow the
  [restore steps](#database-backups-and-recovery-keys) before returning to the previous version.

### Environment changes

- Run `bun run env-doctor` to find unused settings in `.env`.
- Command cooldowns use `COMMAND_COOLDOWN_SCALE` (default `1`; `0` disables cooldowns).
- Local TTS servers no longer accept the former bearer-token settings, and each engine uses its own
  port setting. Review [Network access](/self-hosting/local-endpoints/text-to-speech/#network-access)
  before exposing them beyond your machine.

## Backups

```sh
bun run backup
```

Bundles go to `backups/` or `TOMORI_BACKUP_DIR`. With Docker Compose:

```sh
docker compose stop tomoribot
docker compose run --rm tomoribot bun run backup
docker compose start tomoribot
```

Compose mounts the host `backups/` directory into the container, so bundles land on the host.

| Data | In a database bundle | How to back it up |
|---|---|---|
| Database and required encryption versions | Yes | `bun run backup` |
| `.env` and encryption keys | No | Keep every key version in protected storage. Credentials encrypted with a lost key cannot be recovered |
| Local media in `data/` (avatars, voice samples, `data/custom-expressions/`) | No | Copy the directory and restore it to the same paths |
| GCS or S3 expressions | No | Back up the `custom-expressions/` objects and restore them to the same bucket |
| Linked expressions | No | They depend on their external hosts |

Bundles contain private data, so protect them. Older bundles can contain secrets in `config.env`.
Restore does not load it: review it privately and supply the keys through your normal secret source.

### Automatic backups

Outside production, startup creates a backup when the bot version changes or the latest backup is
older than the interval. Docker Compose does this inside the app container.

| Variable | Default | Effect |
|---|---|---|
| `TOMORI_AUTO_BACKUP_ENABLED` | `true` | `false` turns automatic backups off |
| `TOMORI_AUTO_BACKUP_INTERVAL_HOURS` | `24` | Minimum age of the latest backup before a new one |
| `TOMORI_AUTO_BACKUP_MAX` | `5` | Backups kept |

Automatic backups do not include media or encryption keys.

## Database backups and recovery keys
<!-- anchor: database-backups-and-recovery-keys -->

To restore a trusted backup:

1. Stop every bot instance. Configure the target database, Discord token, and original encryption keys.
2. Install `psql` and the required database extensions, including `pgvector`. The database account
   must be able to enable `pgcrypto`, or an administrator must enable it first.
3. Run `bun run restore-backup --latest` or `bun run restore-backup --from "backups/<bundle-directory>"`.
   Check the target and confirm the prompts. Restore checks the keys before destructive SQL.
4. Run `bun run audit-keys` and `bun run rotate-keys --dry-run` before restarting. If credentials need
   migration, run `bun run rotate-keys --bot-stopped` and audit again.

If restore fails, keep the bot stopped: earlier SQL statements may already have changed the database.

With Docker Compose:

```sh
docker compose stop tomoribot
docker compose run --rm tomoribot bun run restore-backup --latest
docker compose up -d
```

## Rotating encryption keys
<!-- anchor: rotating-encryption-keys -->

1. Back up the database and keep all existing keys in protected storage. Test recovery on a
   disposable database before retiring any key.
2. Generate a new key with `openssl rand -base64 32`. Add it to the bot's secret source as
   `CRYPTO_SECRET_V<version>` and select it with `CRYPTO_SECRET_CURRENT`. Keep older versions;
   `CRYPTO_SECRET` is V1.
3. Stop every bot instance and credential writer. Use the same secret source and database settings
   as the bot; production scripts also need `RUN_ENV=production`.
4. Run `bun run audit-keys` and `bun run rotate-keys --dry-run`. Both must succeed before proceeding.
5. Run `bun run rotate-keys --bot-stopped`, then `bun run audit-keys`. If either fails, keep the bot
   stopped and all key versions available while you fix the failure.
6. Test a restored disposable database with the retained current key. Test older backups with their
   archived keys before removing old versions from the live secret source. Keep archived keys as
   long as their backups exist, then restart the bot.

`--bot-stopped` records your confirmation; it cannot detect another running instance or clear its
credential cache.

## Assign provider ownership
<!-- anchor: assign-provider-ownership -->

If you host the bot and have access to its database, you can assign existing server credentials
in bulk. Run this command with the same secret source as the bot. The bot must already know
the server and user. Replace the placeholders with their Discord IDs and review the counts first.

```bash
bun run assign-provider-owner --server <server-id> --user <user-id>
```

Add `--apply` to assign unowned provider keys, backup keys, optional keys and custom endpoints.
To include credentials with an existing owner, preview with `--all` and then run with
`--all --apply`. This changes who can copy those credentials with `/copy providers`. Personal
credentials and host authentication are excluded.

## Inactive API key cleanup
<!-- anchor: inactive-api-key-cleanup -->

Set `API_KEY_INACTIVITY_DAYS` to a positive integer and restart the bot to delete stored API keys
that go unused. Leave it unset to keep them.

```dotenv
API_KEY_INACTIVITY_DAYS=90
```

- **What counts as use:** any authenticated request, including failed provider responses. Never-used
  keys age from when they were added or replaced. Existing keys got a full grace period when tracking
  was first installed.
- **Turning it on later:** tracking runs even while deletion is off, so enabling the setting can
  immediately remove keys that are already dormant.
- **When it runs:** at startup and hourly, in bounded batches on the primary process.
- **What it covers:** server, personal, extra rotation, and optional-service API keys. Saved model
  settings remain, and an eligible extra rotation key can replace an expired primary. Host
  credentials such as Vertex ADC are not touched.
- **Restoring service:** re-enter the key in `/providers` or `/personal providers`. Speech models may
  need to be selected again.

Deletion does not revoke a key at its provider or erase it from retained backups. Revoke compromised
keys in the provider console, and remove provider-side resources such as created voices by hand.

## Clean reinstall

`bun run nuke-db` drops all tables. Starting the bot afterward rebuilds the schema, seeds, and
migrations from scratch. Never run it without a fresh `bun run backup`, so you can still roll back.
