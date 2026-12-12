---
title: "Hetzner incident response"
sidebar:
  label: "Incident response"
  hidden: true
---

Use this page when someone else may have reached the production host, its database, a backup, or
an account that can deploy to it. Work through the sections in order. Keep a private log of times
and actions from the start, because notification deadlines count from detection.

## Signs to act on

- An unexpected operator login or a `login as tomori-ci` alert with no matching GitHub deploy job.
- A deployment or release notification that you did not start.
- Unknown sessions, keys, tokens, or collaborators on GitHub, Hetzner, Cloudflare, Discord, or
  another provider account.
- Members reporting provider charges on a key they gave only to TomoriBot.
- A backup or credential-audit failure with no clear cause.

## Contain

1. Take a snapshot of the server in the Hetzner console before changing it. It preserves the disk
   for investigation and holds every host secret, so delete it when the investigation ends.
2. Stop the bot and the tunnel connector, so stored credentials are no longer decrypted or used:

   ```bash
   cd /etc/tomoribot
   docker compose --profile gateway stop tomoribot cloudflared
   ```

3. Move `/etc/tomoribot/deploy/production-enabled` out of that directory. `deploy-request.py` then
   refuses production requests even if someone changes the GitHub settings.
4. Remove unknown keys from the `ops`, `grafana-tunnel` and `tomori-ci` accounts. Revoke
   unknown sessions, tokens, deploy keys or collaborators on GitHub and each provider account.
   For suspected deploy credential theft, revoke the CI auth key and remove untrusted nodes
   from the tailnet. Revoking the key alone leaves enrolled devices connected.

If anyone else may have run commands on the host, do not clean it in place. Prepare a replacement
from a reviewed `release` checkout as in [Moving to a new host](./operations#moving-to-a-new-host),
and restore an off-site archive taken before the earliest suspicious event, using the restore steps
in [Off-site backups](./operations#off-site-backups). The archives are encrypted to a key the host
never holds, and Storage Box snapshots keep earlier copies.

## Rotate credentials

Rotate every credential the affected boundary could read. A host, database, or bot-process
compromise exposes everything below. A GitHub compromise that never reached a deployment exposes
only the GitHub secrets: encryption keys, database passwords, the Vertex key, the tunnel token, and
stored credentials never leave the host.

The host's `secrets.json` and GitHub's `TOMORI_SECRETS_JSON` both hold application secrets. A
deployment replaces host values with GitHub's, except the encryption keys,
`VERTEX_ALLOWED_OWNERS`, and database fields, so update both copies.

| Credential | Where it lives | How to rotate |
|---|---|---|
| Discord bot token | `secrets.json` and `TOMORI_SECRETS_JSON` | Reset it in the Discord Developer Portal. Update the host bundle and restart the bot before updating GitHub, because deployments require the two to match. |
| Encryption keys | `CRYPTO_SECRET` fields in `secrets.json` only | Add a new version and re-encrypt as in [Rotating encryption keys](/self-hosting/maintenance/#rotating-encryption-keys). This protects later copies; values already decrypted stay exposed. |
| Members' stored credentials | Tables listed in `ENCRYPTED_COLUMNS` (`src/utils/security/encryptedColumns.ts`) | Only their owners can revoke them at each provider. See [Notify](#notify). |
| Persona webhook tokens | `discord_managed_webhooks` | Delete the bot's webhooks in Discord. The bot drops a missing webhook's record and creates a new one on its next persona message. |
| OpenRouter management key | Runtime bundle | Create a new key, update the bundle, then delete the old one. Member keys it created (`supporter_member_keys`) stay valid until disabled in OpenRouter, and no operator command reissues them, so plan members' access before disabling them. |
| Patreon client secret, webhook secret, and creator tokens | Runtime bundle and `supporter_patreon_creator_tokens` | Regenerate the secrets in the Patreon developer portal, replace the creator tokens, and update the bundle. |
| Database passwords | `secrets.db.json`, `admin-secrets.json`, `backup/pgpass`, and `grafana-password` | Set each role's new password with psql's `\password` as the `postgres` superuser, then update its file. |
| Vertex service-account key | Host only | Install a new key with `tomoribot-install-vertex-key`, then disable the old one, as in [Initialize the empty host](./operations#initialize-the-empty-host). |
| Tunnel token | Host only | Rotate it in Cloudflare and install it with `tomoribot-install-tunnel-token`. |
| Deployment decryption key | `/etc/tomoribot/deploy/gnupg` | Generate a new key as in [Prepare deployment access](./operations#prepare-deployment-access), then update `HETZNER_DEPLOY_PUBLIC_KEY` and the fingerprint variable. |
| Host GitHub token | `/etc/tomoribot/deploy/github-token` | Revoke it and issue a new fine-grained token. |
| Deploy SSH key | `HETZNER_DEPLOY_SSH_KEY` and the public key in `/var/lib/tomoribot-ci/.ssh/authorized_keys` | Generate a fresh pair, replace the authorized key with `tomoribot-install-deploy-ssh-key` and update the environment secret. |
| Tailscale auth key | `HETZNER_TAILSCALE_AUTHKEY` | Revoke it and sign a new key as in [Prepare deployment access](./operations#prepare-deployment-access). Replace the environment secret. |
| Docker Hub tokens | GitHub secrets and `/etc/tomoribot/deploy/docker-config` | Revoke and reissue both. |
| Storage Box key | `/etc/tomoribot/backup/storagebox_ed25519` | Replace the sub-account key. |
| Alert email key | `/etc/tomoribot/alert-email.env` | Revoke the key in Resend and create a new sending-only key. |
| Other provider and integration keys | Runtime bundle and `.env` | Rotate each at its provider. |
| GitHub-only secrets | Repository and environment secrets | Reissue each one. |

## Notify

List the servers and members with stored credentials, by service:

```bash
docker exec -i -u postgres tomoribot-postgres psql -X -d tomoribot <<'SQL'
SELECT 'server' AS owner, s.server_disc_id AS discord_id, c.provider AS service
FROM saved_provider_configs c JOIN servers s USING (server_id) WHERE c.api_key IS NOT NULL
UNION SELECT 'server', s.server_disc_id, r.provider
FROM api_key_rotation r JOIN servers s USING (server_id) WHERE r.api_key IS NOT NULL
UNION SELECT 'server', s.server_disc_id, o.service_name
FROM opt_api_keys o JOIN servers s USING (server_id) WHERE o.api_key IS NOT NULL
UNION SELECT 'server', s.server_disc_id, 'MCP ' || m.name
FROM guild_mcp_servers m JOIN servers s USING (server_id)
WHERE m.auth_token IS NOT NULL
  OR EXISTS (SELECT 1 FROM guild_mcp_oauth a WHERE a.guild_mcp_id = m.guild_mcp_id)
UNION SELECT 'user', u.user_disc_id, c.provider
FROM user_saved_provider_configs c JOIN users u USING (user_id) WHERE c.api_key IS NOT NULL
ORDER BY 1, 2, 3;
SQL
```

Check `ENCRYPTED_COLUMNS` for credential tables added after this query.

- Announce in the support server which services are affected and what members should do: revoke
  the key at the provider, create a new one, and enter it again through `/providers` or
  `/personal providers`. Never include keys or key fragments in any message.
- Contact the listed server owners and members directly when the announcement may not reach them.
- Breach laws in the operator's and members' jurisdictions can require notifying a regulator and
  the people affected within days (72 hours under GDPR). Decide with legal advice whether the
  incident is notifiable, counting from detection.
- If a code vulnerability caused the incident, publish a GitHub security advisory after the fix
  ships.

## Recover

1. Fix the cause on `main` and merge it forward to `release`.
2. Return `production-enabled` to `/etc/tomoribot/deploy/`. Start the gateway and connector with
   `docker compose --profile gateway up -d tomoribot cloudflared`, or deploy, and confirm
   four-shard health and the callbacks.
3. Delete the investigation snapshot once it is no longer needed.
4. Record any missing control in [Threat models](/wiki/threat-models/) and update its date.
