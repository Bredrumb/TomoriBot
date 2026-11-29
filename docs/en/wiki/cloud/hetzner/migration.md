---
title: "Hetzner migration"
sidebar:
  label: "Migration"
  hidden: true
---

`deploy/hetzner/` prepares an 8 GB ARM64 or AMD64 host with four vCPUs. A single bot process owns four
gateway shards. PostgreSQL 16 accepts Unix-socket connections only. SearXNG and the bot share
an outbound network. A Cloudflare Tunnel connector carries the OAuth and Patreon routes, so the
host accepts no inbound HTTP or HTTPS.

These files need staging and data rehearsals before production use. Start preparation while
Azure serves users. Choose the cutover window after every check below passes.

## Resource budget

| Service | Memory limit | Additional swap allowance |
|---|---|---|
| Bot | 3072 MiB | 1024 MiB |
| PostgreSQL | 2048 MiB | None |
| SearXNG | 512 MiB | None |
| cloudflared | 128 MiB | None |

The remaining host memory covers the kernel, Docker, backup work, and transient allocations.
The host has 1 GiB of zram and no disk swap. PostgreSQL uses 512 MiB shared buffers, 4 MiB
`work_mem`, 128 MiB maintenance memory, and 64 MiB per autovacuum worker. Query memory can
multiply across plan nodes and connections, so verify peaks during a restore and backup.

Retain the existing daily recycle threshold of 1200 MiB while collecting the new host's memory
history. The installer reads the watchdog and recycle scripts from `terraform/azure/cloud-init.yaml`,
which the existing watchdog checks exercise. It installs the watchdog in observe-only mode and
leaves both timers disabled. Do not replace the extraction with a second copy of those scripts.

## Account and host preparation

Create the account and complete verification before ordering resources. [Cloud servers accrue
charges while stopped; deleting a rehearsal server stops its server charges. Retained IPs,
snapshots, and storage have separate charges](https://docs.hetzner.com/cloud/billing/faq/).
Confirm the live price and availability in the console before ordering. CAX21 provides the target
resources on ARM64; CX33 and CPX32 provide them on AMD64. Images must match the chosen architecture.

1. Choose Ubuntu 24.04 and fill in the operator SSH key and `OPERATOR_CIDRS` in a private copy of
   `deploy/hetzner/cloud-init.yaml`. Create a Cloud Firewall that permits only TCP 22 from those
   CIDRs and ICMP. Attach the firewall during server creation.
2. Provision with that cloud-init file. Enable delete and rebuild protection. Enable server-image
   backups for the production host. Preserve the smaller disk when upgrading CPU and RAM if you
   want to retain the option of downgrading later.
3. Run `sudo cloud-init status --wait`, inspect its output, and confirm SSH works in a second
   session before closing the first. Check `sudo ufw status verbose`, `swapon --show`, and
   `sudo sshd -T`. Password and root login must be disabled; only operator CIDRs may reach SSH.
4. Transfer `deploy/hetzner/` and `terraform/azure/cloud-init.yaml` from the same reviewed `release`
   checkout, preserving their directory layout. Run `sudo bash deploy/hetzner/install-host.sh`.

The installer writes files under `/etc/tomoribot` and installs backup and alert units. It does
not start the bot, reverse proxy, or timers. Database credentials remain outside Git.

## Build images for the host

`deploy-hetzner.yml` builds the bot and SearXNG on GitHub-hosted ARM64 runners after the reusable
`ci.yml` checks pass. Azure continues to build AMD64 images. Both providers use
`release-security.yml` for Semgrep, Bun audit, TruffleHog, and Trivy, and `release-publish.yml`
for GitHub Releases and Discord notifications. Hetzner scans both images before publishing.

For initial host preparation, the equivalent manual builds use the existing Dockerfiles and
the same release commit. Prepare tokenizer assets as the workflow does, authenticate to your
registry, and replace the example repository names below:

```bash
docker buildx build --platform linux/arm64 --push \
  --tag registry.example.com/project/tomoribot:rehearsal .
docker buildx build --platform linux/arm64 --push \
  --tag registry.example.com/project/tomoribot-searxng:rehearsal servers/searxng
```

Record the pushed digest for each image and inspect its platform with
`docker buildx imagetools inspect`. Put the immutable references in the host's `.env`; the
existing Azure image digests identify AMD64 builds. The pinned Bun, PostgreSQL, cloudflared,
and SearXNG base images support ARM64. PostgreSQL builds on the host's native architecture.

Verify native image conversion, font rendering, audio conversion, tokenizers, schema initialization,
and search on the chosen architecture before production use. Local emulation can check compatibility;
measure memory and latency on the real host during rehearsal.

An ARM host can rescale within the ARM family. Moving to AMD64 requires a new host and a logical
database restore, since Hetzner does not rescale across CPU architectures. Keep the same PostgreSQL
major version and verify extensions and encrypted data during that restore.

## Initialize the empty host

Copy `.env.example` to `/etc/tomoribot/.env` with mode 0600. Set the two image references to
immutable digests for the chosen host architecture, generate `SEARXNG_SECRET` with
`openssl rand -hex 32`, and set `TOMORI_PUBLIC_HOST` to the callback hostname. Use the existing
public hostname at production cutover so registered OAuth redirects remain valid.

Authenticate to the image registry for the pull, then log out. As root:

```bash
cd /etc/tomoribot
bash bootstrap.sh
docker compose pull tomoribot cloudflared
bash verify-host.sh
```

`bootstrap.sh` refuses existing credentials or database data. It generates a superuser password,
the schema owner's `admin-secrets.json`, runtime `secrets.db.json`, the backup role's pgpass
file, and the read-only Grafana login's `grafana-password`. It starts only PostgreSQL and SearXNG. Migration containers use the owner identity;
the bot receives only the DML identity. PostgreSQL's superuser uses peer authentication.

PostgreSQL preloads `pg_stat_statements` with utility statements untracked. Bootstrap creates the
extension in the `postgres` database, so a restore that recreates `tomoribot` keeps it, and only
the superuser can read it. To list the statements using the most database time, run as root:

```bash
docker exec -u postgres tomoribot-postgres psql -X -d postgres -c "SELECT calls, round(total_exec_time) AS total_ms, round(mean_exec_time::numeric, 1) AS mean_ms, left(query, 100) AS query FROM pg_stat_statements ORDER BY total_exec_time DESC LIMIT 15"
```

Install the dedicated Vertex service-account key through
`sudo /usr/local/sbin/tomoribot-install-vertex-key`, supplying JSON on stdin over SSH. The host
must have only Vertex AI User and Service Usage Consumer access for that identity, plus any
existing avatar-bucket access. Verify key-creation policy first. If keys are prohibited, stop
and design workload federation before continuing. Keep the Azure identity available for rollback.

Verify the key using `@google/genai` in a one-shot copy of the deployed image with the read-only
key mount. Its `models.list` request must succeed. Rotate keys from the operator workstation;
recreate the bot after replacing a single-file bind mount, then disable the previous key only
after a successful Vertex chat.

## Grafana access

PostgreSQL has no TCP listener, so the operator's Grafana reaches it through SSH. The
`tomoribot-pg-bridge` unit relays `127.0.0.1:5433` on the host to the PostgreSQL socket. A
bridged connection is a local socket connection, so it still needs a password. Grafana uses the
`grafana` login, never `tomoribot_runtime` or the schema owner. That login has `CONNECT`, schema
`USAGE`, current and future table `SELECT`, and `default_transaction_read_only=on`.
`postgres/grants.sql` keeps those grants, and every migration reapplies it.

Enable the bridge once as root:

```bash
systemctl enable --now tomoribot-pg-bridge
```

The tunnel uses the `grafana-tunnel` account, not `ops`. The cloud-init sshd settings let that
account forward only to `127.0.0.1:5433`, with no shell or TTY, so its passphrase-free key can run
an unattended tunnel without granting host access. Create the account and install the
workstation's dedicated public key as root. Keep `authorized_keys` root-owned so the account
cannot change its own restrictions:

```bash
useradd --system --create-home --home-dir /var/lib/grafana-tunnel --shell /usr/sbin/nologin grafana-tunnel
install -d -o root -g root -m 0755 /var/lib/grafana-tunnel/.ssh
printf 'restrict,port-forwarding,permitopen="127.0.0.1:5433" %s\n' "<public key>" \
  > /var/lib/grafana-tunnel/.ssh/authorized_keys
```

From the operator workstation, read the password and open the tunnel. UFW admits SSH only from
the operator address, so update the cloud firewall and UFW rule when that address changes.

```bash
ssh ops@<host> sudo cat /etc/tomoribot/grafana-password
ssh -N -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 \
  -L 127.0.0.1:15432:127.0.0.1:5433 grafana-tunnel@<host>
```

Configure the Grafana PostgreSQL datasource with host `host.docker.internal:15432` when Grafana
runs in Docker Desktop (otherwise `localhost:15432`), database `tomoribot`, user `grafana`, and
TLS disabled, because SSH encrypts the transport. Confirm a `stat_counters` query succeeds and an
`INSERT` fails.

## Staging rehearsal

Use a separate Discord application in a test guild, with the empty database or a copy of that
application's development database. Build a staging
runtime bundle containing the staging Discord token, local runtime database fields, and the
required encryption/provider keys. Exclude production billing, Top.gg, Matrix, and other
outbound integrations. Never start a bot against restored production data during rehearsal:
stored reminders and persona webhooks can reach real channels even with a staging bot token.

Install that bundle as `/etc/tomoribot/secrets.json`, root:1001, mode 0640. Keep its public
base URL consistent with the staging hostname. Then:

```bash
cd /etc/tomoribot
bash migrate.sh
docker compose --profile gateway up -d tomoribot
curl -fsS http://127.0.0.1:8081/healthz
```

Verify all four shards, a slash command, a Vertex chat, SearXNG search, a persona webhook,
and local file storage. Stop and remove the staging bot before restoring production data.

`migrate.sh` refuses a running gateway or active watchdog/recycle timer. Its `--check` mode runs
the existing destructive-migration gate against the target database's pending migrations using
the owner identity. Add `--recovery-point-opt-in` only after authorizing a recovery point.
Without `--check`, it runs `src/db/initializeCli.ts`, includes `--supporter-billing` when the runtime
bundle enables billing, and reapplies the runtime grants. Automated releases perform both calls.

## HTTPS callbacks

Public routes reach the bot through a Cloudflare Tunnel, as on Azure. The connector dials out,
so the host firewall admits no HTTP or HTTPS. Create a staging tunnel with its own hostname and
give its published route the production route's path regex and the service
`http://127.0.0.1:8081`. The connector uses host networking, so staging and production routes
differ only in hostname. Install the token on the host from the operator workstation, then start
the connector:

```bash
ssh ops@<host> sudo /usr/local/sbin/tomoribot-install-tunnel-token < staging-tunnel-token
docker compose --profile gateway up -d cloudflared
curl -fsS http://127.0.0.1:20241/config |
  jq '{version, rules: [.config.ingress[] | {hostname, path, service}]}'
```

Confirm the connector received the staging hostname, path regex, and loopback origin. A connected
tunnel with no ingress rules returns 503; a DNS record alone does not configure its routes.

The installer rejects input that does not decode to a tunnel token. Never pass the token as
`--token`, because process listings and `docker inspect` would show it. The route forwards only
the OAuth and Patreon paths; the bot accepts only each path's registered method, and every other
request, including public health probes, returns 404. The watchdog still reaches health on host
loopback.

Before cutover, test Patreon linking and webhook signature validation with test credentials,
and test MCP sign-in. Preserve the production callback hostname and verify that the effective
`TOMORI_PUBLIC_BASE_URL` in the transferred bundle agrees with it. Moving the hostname between
tunnels or connectors takes effect at Cloudflare's edge, so it needs no DNS TTL planning. Never
run connectors for the production hostname on both hosts at once, because Cloudflare splits
requests across every active connector. Do not run production
billing on both hosts during this check.

## Off-site backups

Use a Storage Box in a different region from the VM. Enable SSH support, a restricted backup
sub-account, and automatic Storage Box snapshots. Confirm the current product supports those
features before purchase. Keep its account credentials off the VM; install only the sub-account
SSH key and a verified server host key under `/etc/tomoribot/backup/`.

Verify the Storage Box's ED25519, ECDSA, and RSA host-key fingerprints against
[Hetzner's published fingerprints](https://docs.hetzner.com/storage/storage-box/general/) and pin
them in `storagebox_known_hosts`. OpenSSH and rclone can negotiate different host-key types, so a
successful OpenSSH login alone does not verify the backup service's connection.

Create a passphrase-protected GPG encryption key on the trusted workstation. Keep two protected
copies of the private key and encryption-key history outside the VM. Import only its public key
into `/var/lib/tomoribot-backup/gnupg`, whose directory mode must be 0700. Create root-only
`/etc/tomoribot/backup/backup.env`:

```bash
STORAGEBOX_HOST=u123456-sub1.your-storagebox.de
STORAGEBOX_USER=u123456-sub1
GPG_RECIPIENT=REPLACE_WITH_THE_FULL_PUBLIC_KEY_FINGERPRINT
```

The backup directory also needs `storagebox_ed25519` and `storagebox_known_hosts`; the bootstrap
already created `pgpass`. Store an operator-channel webhook URL in the root-only curl config
`/etc/tomoribot/alert-webhook.curl`. Do not put credentials in shell arguments or command history.

At minute 30 of each UTC hour, the backup unit audits encrypted credentials, dumps PostgreSQL,
and encrypts the database, local files, and runtime secret bundle together. It uploads an archive
and checksum, downloads the encrypted archive to compare bytes, then retains 24 hourly copies,
7 daily copies, and 4 weekly copies. Daily and weekly archives are taken at 03 UTC. Only two
encrypted archives remain locally. An audit or restore-drill failure preserves older remote
archives and fails the unit so its alert fires. Sunday at 03 UTC also restores a scratch database
and audits its credentials. The GPG private key never enters the VM.

Database dumps and live files are captured separately. A changed-file archive result also keeps
older backups and fails the unit. A quiesced file copy is required when exact agreement between
database references and files is needed, including the final migration copy.

The normal recovery window is approximately one hour plus dump/upload time; a failed or missed
backup extends it. Check timer success and off-site archive freshness during operations.
Server-image backups complement the logical archives; they do not prove a PostgreSQL restore.

Before enabling the timer, manually run `systemctl start tomoribot-backup.service`. On the trusted
workstation, download that encrypted archive and checksum, verify the checksum, decrypt it,
verify the manifest's file hashes, and restore to an isolated database. Check row counts,
migrations, local files, and `bun run audit-keys`. On a newly initialized host, combine the restored
`runtime-secrets.json` with the new host's `secrets.db.json`, giving the new database fields
precedence and preserving every encryption-key version. Then:

```bash
systemctl enable --now tomoribot-backup.timer
systemctl list-timers tomoribot-backup.timer
```

## Automated releases

Keep `ACTIVE_PROVIDER=azure` until cutover. Both deploy workflows require the `release` branch,
including manual runs. Their deploy jobs share the `production-deploy` concurrency group.
A production run requires its provider to match `ACTIVE_PROVIDER`. Manual Hetzner runs may instead select
`hetzner-staging` while Azure remains active. A release push deploys only when Docker Hub has no
`tomoribot:v<version>` tag for the `package.json` version, so merges without a version bump do
not restart production. A manual run always deploys. A successful production deploy pushes that
tag, so a failed deploy does not block the next push of the same version. An existing GitHub
Release is reused rather than published again.

Protect `release` and restrict the `production` and `hetzner-staging` GitHub environments to that
branch. Give staging its own Discord application, safe database, callback hostname, tunnel,
deployment encryption key, and environment secrets. A restored production database must keep
its gateway stopped and must never be registered as an automated staging target.

### Prepare deployment access

Run the host installer from the reviewed release checkout before registering a runner. It
reserves host UID 999 as `tomori-postgres`, because the PostgreSQL container runs as that UID and
any account holding it owns the database files and processes. It then creates `tomori-ci`,
installs the root deployment entry point, and grants that account only
passwordless execution of `/usr/local/lib/tomoribot/deploy-request.py` without arguments. Leave
the account outside the Docker and sudo groups; it has no SSH login. SSH remains restricted
to operator CIDRs, and the runner connects outbound to GitHub.

[GitHub warns that public repository workflows can compromise a self-hosted runner](https://docs.github.com/en/actions/reference/security/secure-use).
Require approval for outside contributors' workflow runs. The deployment job performs no
checkout and receives no application secrets. Labels select a host; they do not authorize
deployment. The root entry point independently requires a current `release` run of
`deploy-hetzner.yml`, its successful `publish` job, the active deploy job, the current attempt,
and an artifact whose downloaded SHA256 matches GitHub's artifact digest. It also checks the
target, commit, and allowed image repositories. A different workflow or fork cannot supply
commands, migration scripts, or an image repository to the root process.

1. Copy `deployment.example.json` to `/etc/tomoribot/deploy/config.json`, mode 0600. Set the
   repository, exact Docker Hub repository names, and `target` (`hetzner-staging` or `production`).
   Initialize and verify the host's safe runtime bundle first. Deployments require the incoming
   Discord token to match that bundle; rotate the token directly on the host before updating
   GitHub's environment secret.
2. Install a repository-scoped fine-grained GitHub token in root-only
   `/etc/tomoribot/deploy/github-token`. Grant read access to Actions, Contents, and Variables
   for this repository. The host uses it to verify runs, the release tip, artifacts, and
   `ACTIVE_PROVIDER`; the runner never reads it. Renew it before expiry.
3. Generate a separate unattended deployment decryption key on the host. As root:

   ```bash
   install -d -m 0700 /etc/tomoribot/deploy/gnupg
   gpg --homedir /etc/tomoribot/deploy/gnupg --batch --pinentry-mode loopback \
     --passphrase '' --quick-generate-key 'TomoriBot deployment' rsa3072 encr 0
   gpg --homedir /etc/tomoribot/deploy/gnupg --list-keys --with-colons
   ```

   Export only its public key to the target GitHub environment's
   `HETZNER_DEPLOY_PUBLIC_KEY` secret. Set that environment's `HETZNER_DEPLOY_KEY_FINGERPRINT`
   variable to the full uppercase fingerprint. This key decrypts CI payloads on this host;
   the off-site backup recovery private key stays off the host.
4. Set `TOMORI_SECRETS_JSON`, `DOCKERHUB_USERNAME`, and `DOCKERHUB_TOKEN` in each target
   environment. Use only staging integration credentials in `hetzner-staging`. Keep `HF_TOKEN`
   available to the hosted build job. The workflow encrypts the application bundle on the
   hosted runner and uploads ciphertext beside the image manifest. It uses distinct
   `hetzner-<commit>-<run>-<attempt>` image tags and deploys the resulting digests.
5. For private image pulls, create root-only `/etc/tomoribot/deploy/docker-config` and log in
   with a Docker Hub token that permits reads only, using `DOCKER_CONFIG` pointed there and
   `docker login --password-stdin`. Keep the registry publishing token off the host.
6. Install the official GitHub runner for Linux ARM64, verify its published checksum, configure
   it as `tomori-ci`, and install its service under that account. Use the label
   `tomoribot-hetzner-staging` for staging or `tomoribot-hetzner-production` for production.
   Limit the runner service to 512 MiB with a systemd `MemoryMax` setting; build work stays on
   hosted runners. Confirm the account cannot read `/etc/tomoribot`, application data, backups,
   or the Docker socket, and cannot run other sudo commands. Keep the runner updated.

Application updates give `secrets.db.json` precedence over the incoming database settings.
They retain all host-local `CRYPTO_SECRET` fields, including the current-version selector,
and `VERTEX_ALLOWED_OWNERS`. Incoming encryption fields are ignored to prevent a versioned key
from replacing the effective legacy V1 key. Rotate encryption keys and change the owner allowlist
directly on the host through the existing key-rotation procedure. A production request requires
a nonempty host owner allowlist. Vertex credentials and the tunnel token remain host-local.

### Deployment transaction

The runner submits only the run ID and attempt to the installed entry point. A root systemd
unit verifies the request, decrypts it in a root-only directory, merges the protected settings,
and invokes the installed `deploy.sh`. The unit continues independently if the Actions job
disconnects. Inspect `systemctl status tomoribot-deploy.service` before retrying or cancelling.
Changes to the installed Compose file, grants, or deployment scripts require an operator to
rerun `install-host.sh` from the reviewed checkout; CI cannot replace host scripts.

The transaction pulls and checks the ARM64 image digests before downtime. It saves the previous
environment, runtime bundle, and active/enabled timer lists under
`/var/lib/tomoribot-deploy/recovery/`. It disables the watchdog, recycle, and backup timers,
waits for watchdog/recycle services to stop, and refuses to overlap an existing backup. It
disables gateway restart policies and stops the connector and bot with 40 seconds of grace.

A fresh off-site backup must finish successfully, including its download comparison and local
checksum check, before the migration gate runs. Data-losing migrations require the existing
`(Checkpoint)` commit marker or the manual `create_db_backup` input. Every deployment takes a
backup; the opt-in authorizes the destructive change. Owner migrations run with the database-only
bundle, followed by runtime grants and an encrypted-credential audit using the runtime bundle.

The candidate starts with automatic restarts disabled. Verification requires the expected
image, UID/GID configuration, exactly shards 0-3 ready with valid pings, and one minute without
lost health, container restarts, or an OOM kill. Only then does the connector start and prove
readiness. The transaction restores restart policies and the timers' previous enabled/active
states, then prunes unused images. Previous digests remain in the recovery record and can be
pulled again. A verified production deployment proceeds to the shared release and notification jobs.

Run the isolated authorization and recovery checks locally before changing the host scripts:

```bash
docker build -f tests/deployment/Dockerfile -t hetzner-deployment-tests .
docker run --rm --network none hetzner-deployment-tests
bun run check
bun run lint
```

The isolated checks simulate host commands and failures. They do not establish live Discord,
GitHub artifact access, systemd behavior, or off-site storage connectivity. Rehearse the published
workflow with safe staging data before production activation.

### Failed release recovery

A failure before migration restores the saved settings, restarts only the previously running
gateway and connector, verifies gateway health, and restores timer state. A failed recovery
leaves `/var/lib/tomoribot-deploy/recovery-required` and blocks further automated deployments.

From the first migration attempt onward, any failure leaves the gateway stopped, its restart
policy disabled, and the timers disabled across reboots. The same marker blocks retries.
Read `/var/lib/tomoribot-deploy/last-deploy.log`, `last-request-error.log` in the same directory,
the protected systemd journal, and the saved
request, previous settings, and `backup-checksum` file in `recovery/`. Keep these files private.
An interrupted transaction also needs operator inspection before removing the marker.

Choose a reviewed forward fix or restore the complete pre-deploy database, local files, previous
runtime bundle, and previous image references. Changing only the image does not undo schema or
data migrations. Before restoring a backup, archive the failed state and reconcile any writes
accepted by the candidate, especially billing writes. Use the off-site restore procedure above,
reapply runtime grants, verify credential decryption and local files, then verify four-shard
health and callbacks before restoring timers. Clear `recovery-required` only after resolving
the failure and confirming the host is ready for the next release.

## Production data rehearsal

Use verified TLS and PostgreSQL 16 clients for the Azure dump. Temporarily admit only the
Hetzner IPv4 address through Azure PostgreSQL's firewall, and remove that rule when finished.
Keep PostgreSQL ports closed on the Hetzner host.

1. Stop the staging bot. Dump Azure with `pg_dump --format=custom --compress=6 --no-password
   --exclude-schema=cron` over `sslmode=verify-full` and a trusted CA bundle.
2. On Hetzner, recreate the target database as `tomoriadmin`, create `vector` and `pgcrypto` as
   superuser, and remove extension/comment entries from the dump's TOC. Restore as `tomoriadmin`
   with `--no-owner --no-acl --exit-on-error --single-transaction`.
3. Reapply `postgres/grants.sql`, run `vacuumdb --analyze-only --jobs 2`, compare migration names,
   and run `postgres/rowcounts.sql` on both sides. Live Azure can change during rehearsal, so
   investigate differences rather than requiring changing tables to match exactly.
4. Audit encrypted credentials with the production encryption keys and the local runtime DB
   credentials, in a one-shot container with no network. Keep the restored gateway stopped.
5. Time the dump, restore, statistics, and checks. Repeat with the final image near cutover.

Back up and verify the local files too. Transfer them over authenticated SSH with host-key
verification; Azure's supported command path is VM Run Command, since inbound SSH is disabled.
Transfer secrets directly between hosts over the same verified channel without logging them.
Combine the Azure application bundle with `secrets.db.json`, giving local DB fields precedence.
Preserve every `CRYPTO_SECRET` version. Do not run `bootstrap.sh` against the restored database.

## Cutover and rollback

Cutover requires observed single-process sharding on Azure, a passing staging rehearsal, two
data rehearsals, verified off-site recovery, working HTTPS callbacks, and an operator who can
disable the Azure deploy workflow. Recheck the memory budget with the final sharded image.

1. Freeze releases, disable `deploy-azure.yml`, wait for all production deployment runs and host
   deployment units to finish, and announce maintenance. Save the exact running
   image digest and effective settings. Confirm sufficient disk space for dumps and restore work.
2. Disable and stop Azure's watchdog and recycle timers and services, then stop the bot with at
   least 40 seconds of grace and disable its Docker restart policy. Disable and stop Azure's
   `cloudflared.service`. Create root-only `/etc/tomoribot/provider-fenced`; Azure's bootstrap,
   migration, and deploy scripts refuse this marker. Fence `tomoribot_runtime` with `NOLOGIN`
   and terminate its existing database sessions.
3. Transfer the final secret bundle and local files, and take the final Azure dump. Keep the
   encryption-key history intact. Restore and verify as rehearsed; row counts and migration names
   must now match exactly because Azure writers are stopped and fenced.
4. Install local files with UID/GID 1001, run `migrate.sh` using the same image digest, and verify
   the restored credentials. Install the production tunnel token, then start only the Hetzner
   bot and connector with `docker compose --profile gateway up -d tomoribot cloudflared`.
5. Verify health for four shards, slash commands, Vertex, saved provider keys, SearXNG, persona
   webhooks, local assets, Patreon linking/webhooks, MCP sign-in, and backup completion. Check
   application errors, memory pressure, and restarts during the observation window.
6. Enable backup and recycle timers after checks pass. Enable the progress watchdog in observe-only
   mode; arm it after reviewing healthy operation across representative traffic. Keep Azure fenced
   and its deploy workflow disabled throughout the agreed rollback window.

After the cutover checks pass, write `azure-fenced` to the root-only file
`/etc/tomoribot/deploy/production-enabled`, set `ACTIVE_PROVIDER=hetzner`, and enable routine
Hetzner releases. The root entry point requires both settings. Changing the repository variable
alone cannot start a freshly prepared production target. Never change provider selection while
a deployment is running. Leave Azure's workflow disabled while its host and database role are fenced.

Roll back before starting the new bot if restore, exact data checks, or credential audits fail.
Roll back if gateway readiness does not recover within 15 minutes or a provider, database, or
billing failure cannot be resolved within the maintenance window. Repeated OOMs or restarts
also fail the cutover.

To roll back, freeze releases, disable `deploy-hetzner.yml`, remove the target's
`production-enabled` file, and wait for any deployment unit to finish. Stop Hetzner's timers,
services, bot, and connector before starting Azure's
`cloudflared.service`.
Archive Hetzner data first if it accepted writes. Remove Azure's `provider-fenced` marker,
unfence its runtime role, restore its Docker restart policy, and start the Azure
bot and timers, verify health and callbacks, set `ACTIVE_PROVIDER=azure`, and re-enable its
deployment workflow. Writes
accepted only on Hetzner require reconciliation before resuming Azure to avoid losing user or
billing changes. Define that reconciliation or explicitly accept the loss before rollback.

After the rollback window, verify a final encrypted Azure archive before retiring Azure resources,
its federation identity, or deployment credentials. Remove temporary migration firewall rules and
transfer keys. Update the production-inspection pointer in `AGENTS.md` only when Hetzner is live.
