---
title: "Hetzner operations"
sidebar:
  label: "Operations"
  hidden: true
---

`deploy/hetzner/` prepares an 8 GB ARM64 or AMD64 host with four vCPUs. A single bot process owns four
gateway shards. PostgreSQL 16 accepts Unix-socket connections only. SearXNG and the bot share
an outbound network. A Cloudflare Tunnel connector carries the OAuth and Patreon routes, so the
host accepts no inbound HTTP or HTTPS.

This page covers preparing a host, running production on it, and moving production to a
replacement host.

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

The daily recycle restarts the bot once its footprint (anonymous memory plus swap) reaches 1950 MiB,
so the largest measured day of growth on this host (about 230 MiB) still ends below the 75% warning
line. Raising the threshold needs a new worst-day measurement. The installer copies the watchdog and recycle scripts from `deploy/hetzner/`, and
`bun run test-watchdog` exercises the watchdog. A new host gets the watchdog in observe-only mode
(an existing `/etc/tomoribot/watchdog.conf` is kept), and both timers stay disabled.

## Account and host preparation

Create the account and complete verification before ordering resources. [Cloud servers accrue
charges while stopped; deleting a server stops its server charges. Retained IPs,
snapshots, and storage have separate charges](https://docs.hetzner.com/cloud/billing/faq/).
Confirm the live price and availability in the console before ordering. CAX21 provides the target
resources on ARM64; CX33 and CPX32 provide them on AMD64. Images must match the chosen architecture.

1. Choose Ubuntu 24.04 and fill in the operator SSH key and `OPERATOR_CIDRS` in a private copy of
   `deploy/hetzner/cloud-init.yaml`. Create a Cloud Firewall that permits only TCP 22 from those
   CIDRs and ICMP. Attach the firewall during server creation. These CIDRs admit SSH only until
   step 5 moves operator access to Tailscale.
2. Provision with that cloud-init file. Enable delete and rebuild protection. Enable server-image
   backups for the production host. Preserve the smaller disk when upgrading CPU and RAM if you
   want to retain the option of downgrading later.
3. Run `sudo cloud-init status --wait`, inspect its output, and confirm SSH works in a second
   session before closing the first. Check `sudo ufw status verbose`, `swapon --show`, and
   `sudo sshd -T`. Password and root login must be disabled; only operator CIDRs may reach SSH.
4. Transfer `deploy/hetzner/` from a reviewed `release` checkout, preserving its directory layout.
   Run `sudo bash deploy/hetzner/install-host.sh`.
5. Move operator SSH to Tailscale and close the public SSH port, as described in
   [Operator access over Tailscale](#operator-access-over-tailscale).

The installer writes files under `/etc/tomoribot` and installs backup and alert units. It leaves
the bot, reverse proxy, and timers stopped. Keep database credentials outside Git. The PAM session
hook for `sshd` and `login` emails every login except `grafana-tunnel` reconnects. Expect a
`login as tomori-ci` alert for each deployment connection. Missing [alert settings](#off-site-backups)
or an unreachable email API never block a login.

## Operator access over Tailscale

Production accepts SSH only over a private Tailscale network (a tailnet). Neither the Cloud
Firewall nor UFW opens port 22 to public addresses, so a changing operator address never needs a
firewall edit. SSH keys stay required, because Tailscale only decides which devices can reach the
port.

Prepare the tailnet:

1. Create the Tailscale account through an identity provider protected by two-factor
   authentication. Whoever controls that login controls the tailnet.
2. Install Tailscale on each operator workstation and sign it in.
3. Replace the default allow-all policy. Limit TCP 22 on production to the operator workstations
   and the deploy job. Give the job no other network access in the tailnet.

```jsonc
{
  "tagOwners": {
    "tag:prod": ["autogroup:admin"],
    "tag:ci": ["autogroup:admin"]
  },
  "hosts": {
    "workstation-a": "<tailnet address>",
    "workstation-b": "<tailnet address>"
  },
  "acls": [
    { "action": "accept", "src": ["workstation-a", "workstation-b"], "proto": "tcp", "dst": ["tag:prod:22"] },
    { "action": "accept", "src": ["tag:ci"], "proto": "tcp", "dst": ["tag:prod:22"] }
  ]
}
```

Leave out an `ssh` section. Tailscale SSH would replace key authentication with the tailnet
identity and remove one of the two layers.

Join the host as root. `noble` is the Ubuntu 24.04 repository:

```bash
curl -fsSL https://pkgs.tailscale.com/stable/ubuntu/noble.noarmor.gpg -o /usr/share/keyrings/tailscale-archive-keyring.gpg
curl -fsSL https://pkgs.tailscale.com/stable/ubuntu/noble.tailscale-keyring.list -o /etc/apt/sources.list.d/tailscale.list
apt-get update && apt-get install -y tailscale
tailscale up --hostname=<host name> --advertise-tags=tag:prod --accept-dns=false
tailscale set --auto-update
ufw allow in on tailscale0 to any port 22 proto tcp comment "ssh over tailscale"
```

Approve the login URL that `tailscale up` prints. `--accept-dns=false` keeps the resolver the
containers use. Unattended upgrades cover only Ubuntu origins, so Tailscale updates itself through
`--auto-update`. A tagged device has key expiry disabled; confirm it in the admin console, because
an expired host key drops the host off the tailnet.

Tailscale's `ts-input` chain accepts `tailscale0` traffic before the UFW chains, so the access
policy is what admits a device. The UFW rule keeps SSH reachable if Tailscale's netfilter rules are
ever absent. The Cloud Firewall needs no inbound rule for Tailscale. Without an inbound UDP 41641
rule, connections may run through a Tailscale relay, which is slower for bulk transfers; WireGuard
ignores packets without a valid key, so opening that port for a direct path is optional.

Set a break-glass path before closing the public port. Give `ops` a console-only password with
`sudo passwd ops` and keep it in a password manager; `AuthenticationMethods publickey` stops SSH
from accepting it. Log in once through the Hetzner web console to confirm it works, then type
`exit`, because closing the console tab leaves the session logged in. If the tailnet fails, log in
through the console, allow the current address in UFW and the Cloud Firewall, and repair Tailscale.

Then close public SSH:

1. Add the host's tailnet address to the operator's known-hosts file with the existing host key.
   Known-hosts entries are per address, so strict host-key checking refuses the new address
   without it.
2. In a second session, confirm SSH and the Grafana tunnel work over the tailnet.
3. Delete the TCP 22 rule from the Cloud Firewall and the operator rule from UFW. Keep the ICMP
   rule and keep the firewall attached.

Enable Tailnet Lock with the operator workstations as the only signing keys, so a compromised
Tailscale login cannot add a device. Store the disablement secret in a password manager. Every new
device, including a rebuilt host, needs a signature from one of those workstations before it can
connect.

## Build images for the host

`deploy-hetzner.yml` builds the bot and SearXNG on GitHub-hosted ARM64 runners after the reusable
`ci.yml` checks pass. It uses `release-security.yml` for Semgrep, Bun audit, TruffleHog, and
Trivy, and `release-publish.yml` for GitHub Releases and Discord notifications. It scans both
images before publishing.

For initial host preparation, the equivalent manual builds use the existing Dockerfiles and
the same release commit. Prepare tokenizer assets as the workflow does, authenticate to your
registry, and replace the example repository names below:

```bash
docker buildx build --platform linux/arm64 --push \
  --tag registry.example.com/project/tomoribot:manual .
docker buildx build --platform linux/arm64 --push \
  --tag registry.example.com/project/tomoribot-searxng:manual servers/searxng
```

Record the pushed digest for each image and inspect its platform with
`docker buildx imagetools inspect`. Put the immutable references in the host's `.env`. The pinned Bun, PostgreSQL, cloudflared,
and SearXNG base images support ARM64. PostgreSQL builds on the host's native architecture.

Verify native image conversion, font rendering, audio conversion, tokenizers, schema initialization,
and search on the chosen architecture before production use. Local emulation can check compatibility;
measure memory and latency on the real host.

An ARM host can rescale within the ARM family. Moving to AMD64 requires a new host and a logical
database restore, since Hetzner does not rescale across CPU architectures. Keep the same PostgreSQL
major version and verify extensions and encrypted data during that restore.

## Initialize the empty host

Copy `.env.example` to `/etc/tomoribot/.env` with mode 0600. Set the two image references to
immutable digests for the chosen host architecture, generate `SEARXNG_SECRET` with
`openssl rand -hex 32`, and set `TOMORI_PUBLIC_HOST` to the callback hostname. A production host
uses the registered public hostname so OAuth redirects stay valid.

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
and design workload federation before continuing.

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

From an operator workstation on the tailnet, read the password and open the tunnel. `<host>` is
the host's tailnet address.

```bash
ssh ops@<host> sudo cat /etc/tomoribot/grafana-password
ssh -N -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 \
  -L 127.0.0.1:15432:127.0.0.1:5433 grafana-tunnel@<host>
```

Configure the Grafana PostgreSQL datasource with host `host.docker.internal:15432` when Grafana
runs in Docker Desktop (otherwise `localhost:15432`), database `tomoribot`, user `grafana`, and
TLS disabled, because SSH encrypts the transport. Confirm a `stat_counters` query succeeds and an
`INSERT` fails.

## Staging host

Use a separate Discord application in a test guild, with the empty database or a copy of that
application's development database. Build a staging
runtime bundle containing the staging Discord token, local runtime database fields, and the
required encryption/provider keys. Exclude production billing, Top.gg, Matrix, and other
outbound integrations. Never start a staging bot against restored production data:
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

Public routes reach the bot through a Cloudflare Tunnel. The connector dials out,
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

Before moving production to a new host, test Patreon linking and webhook signature validation
with test credentials, and test MCP sign-in. Preserve the production callback hostname and verify
that the effective `TOMORI_PUBLIC_BASE_URL` in the transferred bundle agrees with it. Moving the
hostname between tunnels or connectors takes effect at Cloudflare's edge, so it needs no DNS TTL
planning. Never run connectors for the production hostname on two hosts at once, because
Cloudflare splits requests across every active connector. Do not run production billing on two
hosts at once either.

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
already created `pgpass`. Failure and login alerts are emailed through the
[Resend API](https://resend.com/docs/api-reference/emails/send-email). Create a sending-only API
key and store it with the sender and operator addresses in root-only
`/etc/tomoribot/alert-email.env`:

```bash
RESEND_API_KEY=re_REPLACE_WITH_A_SENDING_ONLY_KEY
ALERT_FROM='TomoriBot host <alerts@example.com>'
ALERT_TO=operator@example.com
```

Until a sending domain is verified, Resend accepts only `onboarding@resend.dev` as the sender and
delivers only to the account owner's address. Confirm delivery with
`sudo /usr/local/sbin/tomoribot-alert "Test alert" "Delivery check."`. Do not put credentials in
shell arguments or command history.

At minute 30 of each UTC hour, the backup unit audits encrypted credentials, dumps PostgreSQL,
and encrypts the database, local files, and runtime secret bundle together. It uploads an archive
and checksum, downloads the encrypted archive to compare bytes, then retains 24 hourly copies,
7 daily copies, and 4 weekly copies. Daily and weekly archives are taken at 03 UTC. Only two
encrypted archives remain locally. An audit or restore-drill failure preserves older remote
archives and fails the unit so its alert fires. Sunday at 03 UTC also restores a scratch database
and audits its credentials. The GPG private key never enters the VM.

Database dumps and live files are captured separately. A changed-file archive result also keeps
older backups and fails the unit. A quiesced file copy is required when exact agreement between
database references and files is needed, including the final copy when moving to a new host.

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

The deploy workflow requires the `release` branch, including manual runs, and its deploy job uses
the `production-deploy` concurrency group. A production run requires `ACTIVE_PROVIDER=hetzner`.
Manual runs may instead select `hetzner-staging`. A release push deploys only when Docker Hub has no
`tomoribot:v<version>` tag for the `package.json` version, so merges without a version bump do
not restart production. A manual run always deploys. A successful production deploy pushes that
tag, so a failed deploy does not block the next push of the same version. An existing GitHub
Release is reused rather than published again.

When the version gate selects a deployment, `preflight` joins the target tailnet and checks
the SSH server's Ed25519 key against the pinned key without logging in. If either check fails,
the workflow stops before quality checks, image builds or publishing. The `deploy` job joins
again on a fresh runner, so its credentials must remain valid through the build.

Restrict updates to `release` to the operator. Only that branch may use the `production` and
`hetzner-staging` GitHub environments. Any workflow on it can request the environment's secrets.
Production has no required reviewers, so a version-bumping push deploys without further approval.

Give staging its own Discord application, safe database, callback hostname, tunnel, deployment
keys and environment secrets. Use separate tailnet tags and rules so staging cannot reach
production. Keep the gateway stopped on a restored production database and never register it
as an automated staging target.

### Publish release artwork

Put the notes in `.github/release/v<version>/release-notes.md` on `release`. For a card, merge the
WebP or GIF into `release-cards/v<version>/` on TomoriAssets `main` before deployment. Include a line
such as `![Release Picture](card.webp)` in the notes. Use the exact file name.

The workflow attaches the card to the GitHub Release and sends the same file to Discord. Omit the
line for a text-only release. A missing file publishes without the image. Other download errors
stop publication.

### Prepare deployment access

If the host still runs a GitHub Actions runner, retire it before running the installer.
Wait for the current job to finish, stop and uninstall the service with `svc.sh`, then run
`config.sh remove` as `tomori-ci` with a removal token. Confirm the runner is gone from the
repository settings. Remove the service's `job-started-hook.conf` drop-in and
`/usr/local/lib/tomoribot/runner-job-started.sh`. Leave the account in place.

Run `install-host.sh` from the reviewed release checkout. It reserves UID 999 for
`tomori-postgres`, because that UID owns the PostgreSQL container's files and processes.
Confirm `getent passwd tomori-ci` shows `/var/lib/tomoribot-ci` before deleting the old
`/var/lib/tomoribot-runner` directory. Keep `tomori-ci` outside the Docker and sudo groups.
Check that it cannot read application data, backups or `/etc/tomoribot`. Its only sudo
permission runs `/usr/local/lib/tomoribot/deploy-request.py` as root without arguments.

The GitHub-hosted deploy job joins the tailnet temporarily and uses OpenSSH. It checks out no
code. The host verifies the current `release` tip, workflow path, event, run attempt, successful
`publish` job and active `deploy` job against GitHub. It also checks the artifact digest, target,
commit and allowed image repositories before using the request.

1. Copy `deployment.example.json` to `/etc/tomoribot/deploy/config.json`, mode 0600. Set the
   repository, exact Docker Hub repository names, and `target` (`hetzner-staging` or `production`).
   Initialize and verify the host's safe runtime bundle first. Deployments require the incoming
   Discord token to match that bundle; rotate the token directly on the host before updating
   GitHub's environment secret.
2. Install a repository-scoped fine-grained GitHub token in root-only
   `/etc/tomoribot/deploy/github-token`. Grant read access to Actions, Contents, and Variables
   for this repository. The host uses it to verify runs, the release tip, artifacts, and
   `ACTIVE_PROVIDER`. Renew it before expiry.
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
6. Check `/etc/ssh/sshd_config.d/00-tomoribot-hardening.conf` against `cloud-init.yaml`. On
   existing hosts, add `tomori-ci` to `AllowUsers` and copy its entire `Match User` block.
   Keep an operator session open, run `sudo sshd -t && sudo systemctl reload ssh`, and verify a
   second operator login. OpenSSH needs `/bin/sh` to run the forced command. The account gets
   no interactive shell, TTY or forwarding.
7. On the operator workstation, generate a dedicated key in a private directory and send only
   the public key to the host over a verified connection.

   ```bash
   ssh-keygen -t ed25519 -N '' -f deploy_ed25519
   ssh "ops@<host>" sudo /usr/local/sbin/tomoribot-install-deploy-ssh-key < deploy_ed25519.pub
   ```

   The installer replaces the single key in root-owned `/var/lib/tomoribot-ci/.ssh/authorized_keys`.
   The key also forces the deployment command and disables forwarding and TTY access.
8. Create a reusable, ephemeral Tailscale auth key tagged only `tag:ci`. On a Tailnet Lock
   signing workstation, [sign the key](https://tailscale.com/kb/1226/tailnet-lock#add-a-node-using-a-pre-signed-auth-key)
   with `tailscale lock sign "$AUTH_KEY"`. Keep the input and output out of shell history and logs.
   Set a reminder before [expiry](https://tailscale.com/kb/1085/auth-keys#key-expiry) (at most
   90 days). Generate and sign a replacement, update the secret, then revoke the old key.
   If the key expires, replace it and re-run all jobs on the current `release` tip. The host
   requires the publish job and deployment artifact from the same attempt.
9. Set the following values in the target GitHub environment only. Read the host key over
   the verified operator connection.

   | Environment setting | Value |
   |---|---|
   | Secret `HETZNER_TAILSCALE_AUTHKEY` | The full signed key printed by `tailscale lock sign` |
   | Secret `HETZNER_DEPLOY_SSH_KEY` | The complete private key from `deploy_ed25519`, preserving line breaks |
   | Secret `HETZNER_DEPLOY_SSH_HOST` | The host's tailnet IP address |
   | Variable `HETZNER_DEPLOY_SSH_HOST_KEY` | The first two fields of `/etc/ssh/ssh_host_ed25519_key.pub` (`ssh-ed25519` and the key) |

Application updates give `secrets.db.json` precedence over the incoming database settings.
They retain all host-local `CRYPTO_SECRET` fields, including the current-version selector,
and `VERTEX_ALLOWED_OWNERS`. Incoming encryption fields are ignored to prevent a versioned key
from replacing the effective legacy V1 key. Rotate encryption keys and change the owner allowlist
directly on the host through the existing key-rotation procedure. A production request requires
a nonempty host owner allowlist. Vertex credentials and the tunnel token remain host-local.

### Deployment transaction

The deploy job sends only the run ID and attempt over SSH. A root systemd unit verifies the
request, decrypts it in a root-only directory, merges the protected settings,
and invokes the installed `deploy.sh`. The unit continues independently if the Actions job
disconnects. Inspect `systemctl status tomoribot-deploy.service` before retrying or cancelling.
Changes to the installed Compose file, grants, or deployment scripts require an operator to
rerun `install-host.sh` from the reviewed checkout; CI cannot replace host scripts.

The transaction pulls and checks the ARM64 image digests before downtime. It saves the previous
environment, runtime bundle, and active/enabled timer lists under
`/var/lib/tomoribot-deploy/recovery/`. It disables the watchdog, recycle, and backup timers,
waits for watchdog/recycle services to stop, and waits up to five minutes for a running backup to
finish before refusing to overlap it. It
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
GitHub artifact access, systemd behavior, or off-site storage connectivity. Run the published
workflow against a staging host before relying on changed host scripts in production.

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

## Moving to a new host

A move across CPU architectures, or any host replacement, needs a logical database restore.
Prepare the new host through the staging steps first, then stop and remove its staging bot. Keep
PostgreSQL ports closed on both hosts and keep the new host's gateway stopped throughout.

1. Stop the source gateway for the final copy so the data stops changing. Dump the source with
   `pg_dump --format=custom --compress=6 --no-password` using the same PostgreSQL major version.
2. On the new host, recreate the target database as `tomoriadmin`, create `vector` and `pgcrypto`
   as superuser, and remove extension/comment entries from the dump's TOC. Restore as
   `tomoriadmin` with `--no-owner --no-acl --exit-on-error --single-transaction`.
3. Reapply `postgres/grants.sql`, run `vacuumdb --analyze-only --jobs 2`, compare migration names,
   and run `postgres/rowcounts.sql` on both sides.
4. Audit encrypted credentials with the production encryption keys and the local runtime DB
   credentials, in a one-shot container with no network.
5. Time the dump, restore, statistics, and checks on a practice run before the real move.

Copy the local files with a quiesced copy over authenticated SSH with host-key verification.
Transfer secrets directly between hosts over the same verified channel without logging them.
Combine the source application bundle with `secrets.db.json`, giving local DB fields precedence.
Preserve every `CRYPTO_SECRET` version. Do not run `bootstrap.sh` against the restored database.
Then move the callback hostname as described under HTTPS callbacks.

## Production enablement

A production deploy requires two settings. The repository variable must be
`ACTIVE_PROVIDER=hetzner`, and the root-only file `/etc/tomoribot/deploy/production-enabled` must
contain `azure-fenced`, the value `deploy-request.py` checks (a historical name; renaming it
means changing the host file and the installed `deploy-request.py` together). Changing the repository variable
alone cannot start a freshly prepared production target. Never change either setting while a
deployment is running.
