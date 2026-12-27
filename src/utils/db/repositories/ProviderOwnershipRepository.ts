import type { SQL } from "bun";
import { sql } from "@/utils/db/client";
import { keyManager } from "@/utils/security/keyManager";
import { getStaticProviderInfo } from "@/utils/provider/providerInfoRegistry";
import { CUSTOM_ENDPOINT_PLACEHOLDER_KEY } from "@/utils/provider/legacyCustomProvider";
import { isValidCustomEndpointLabel } from "@/utils/provider/customProviderUtils";
import { invalidateTomoriStateCache } from "@/utils/cache/tomoriStateCacheStore";

const keyTables = {
  primary: ["saved_provider_configs", "saved_config_id"],
  backup: ["api_key_rotation", "rotation_key_id"],
  optional: ["opt_api_keys", "opt_api_key_id"],
} as const;

export interface ServerCredential {
  kind: keyof typeof keyTables;
  id: number;
  provider: string;
  owner_id: number | null;
  has_key: boolean;
  key_version: number;
  revision: string;
  enabled: boolean;
  shared_token_id?: number;
  connection_id?: number | null;
  label?: string | null;
  requires_auth?: boolean | null;
  endpoint_url?: string | null;
  connection_count?: number;
  connection_revision?: string;
  settings_revision?: string;
}

export interface ProviderGroup {
  id: string;
  name: string;
  kind: "provider" | "brave" | "endpoint";
  keys: ServerCredential[];
  backups: ServerCredential[];
}

async function loadCredentials(db: SQL, serverId: number, lock: boolean) {
  const primary = await db<ServerCredential[]>`
    SELECT 'primary' AS kind, s.saved_config_id AS id, s.provider, s.credential_owner_user_id AS owner_id,
           s.api_key IS NOT NULL AS has_key, COALESCE(s.key_version,1) AS key_version, s.credential_revision::text AS revision,
           true AS enabled, c.connection_id, c.label, c.requires_auth, c.endpoint_url, c.updated_at::text AS connection_revision,
           jsonb_build_array(s.llm_id,s.diffusion_model_id,s.embedding_model_id,s.nai_diffusion_model_id,s.video_model_id,
             s.vision_llm_id,s.nai_preset_name,s.thinking_level,s.llm_temperature,s.llm_top_p,s.llm_top_k,
             s.llm_frequency_penalty,s.llm_presence_penalty,s.llm_min_p,s.llm_max_output_tokens,
             s.llm_disabled_params,s.llm_logit_biases)::text AS settings_revision,
           (SELECT count(*)::int FROM custom_endpoint_connections sibling
            WHERE sibling.server_id = s.server_id AND sibling.label = c.label) AS connection_count
    FROM saved_provider_configs s
    LEFT JOIN custom_endpoint_connections c ON c.server_id = s.server_id AND c.user_id IS NULL
      AND s.provider = 'custom:' || c.connection_id
    WHERE s.server_id = ${serverId} AND s.provider NOT IN ('vertex','custom')
    ORDER BY c.connection_id, s.saved_config_id ${lock ? db`FOR UPDATE OF s` : db``}
  `;
  const backups = await db<ServerCredential[]>`
    SELECT 'backup' AS kind, rotation_key_id AS id, provider, credential_owner_user_id AS owner_id,
           true AS has_key, COALESCE(key_version,1) AS key_version, credential_activity_epoch::text AS revision, is_enabled AS enabled
    FROM api_key_rotation WHERE server_id = ${serverId} AND NOT is_main_key_pointer AND api_key IS NOT NULL AND provider <> 'vertex'
    ORDER BY rotation_key_id ${lock ? db`FOR UPDATE` : db``}
  `;
  const optional = await db<ServerCredential[]>`
    SELECT 'optional' AS kind, opt_api_key_id AS id, service_name AS provider, credential_owner_user_id AS owner_id,
           api_key IS NOT NULL AS has_key, COALESCE(key_version,1) AS key_version, credential_activity_epoch::text AS revision, true AS enabled
    FROM opt_api_keys WHERE server_id = ${serverId} AND service_name <> 'vertex' ORDER BY opt_api_key_id ${lock ? db`FOR UPDATE` : db``}
  `;
  return { primary, backups, optional };
}

async function checkCredentialKeys(db: SQL, credentials: ServerCredential[]) {
  const encrypted = credentials.filter((key) => key.has_key && key.requires_auth !== false);
  for (const [kind, rows] of Map.groupBy(encrypted, (key) => (key.requires_auth ? "endpoint" : key.kind))) {
    const [table, id] = keyTables[rows[0].kind];
    const placeholder = kind === "endpoint" ? CUSTOM_ENDPOINT_PLACEHOLDER_KEY : "";
    for (const [version, keys] of Map.groupBy(rows, (k) => k.key_version)) {
      if (!keyManager.hasVersion(version)) {
        for (const key of keys) key.has_key = false;
        continue;
      }
      const ids = db.array(
        keys.map((key) => key.id),
        "int4",
      );
      const tokens = await db<{ ids: number[]; usable: boolean }[]>`
        SELECT array_agg(${db(id)} ORDER BY ${db(id)}) AS ids,
               is_usable_endpoint_token(api_key,${keyManager.getKey(version)},${placeholder}) AS usable
        FROM ${db(table)}
        WHERE ${db(id)}=ANY(${ids}) AND COALESCE(key_version,1)=${version} AND api_key IS NOT NULL
        GROUP BY api_key
      `;
      for (const key of keys) {
        const token = tokens.find(({ ids }) => ids.includes(key.id));
        key.has_key = token?.usable === true;
        if (kind === "endpoint") key.shared_token_id = token?.ids[0];
      }
    }
  }
}

export async function loadProviderGroups(
  db: SQL,
  serverId: number,
  request: { action: "copy"; lock: boolean } | { action: "verify"; entry?: string },
): Promise<ProviderGroup[]> {
  const lock = request.action === "copy" ? request.lock : request.entry !== undefined;
  const { primary, backups, optional } = await loadCredentials(db, serverId, lock);
  const search = optional.filter((k) => k.provider === "brave-search");
  const groups = new Map<string, ProviderGroup>();
  for (const key of [...primary, ...search]) {
    if (key.label && key.connection_id) {
      if (!isValidCustomEndpointLabel(key.label)) continue;
      const id = `endpoint:${key.label}`;
      const group: ProviderGroup = groups.get(id) ?? {
        id: `endpoint:${key.connection_id}`,
        kind: "endpoint",
        name: key.label,
        keys: [],
        backups: [],
      };
      group.keys.push(key);
      groups.set(id, group);
    } else {
      const brave = key.kind === "optional";
      if (!brave && !getStaticProviderInfo(key.provider) && key.provider !== "elevenlabs") continue;
      const id = brave ? "brave" : `provider:${key.provider}`;
      groups.set(id, {
        id,
        kind: brave ? "brave" : "provider",
        name: key.provider,
        keys: [key],
        backups: brave ? [] : backups.filter((b) => b.provider === key.provider),
      });
    }
  }
  const selected = [...groups.values()].filter(
    (group) => request.action === "copy" || request.entry === undefined || group.id === request.entry,
  );
  const credentials = selected.flatMap((group) => {
    const keys = [...group.keys, ...group.backups];
    if (request.action === "copy") return keys;
    const unowned = keys.filter((key) => key.owner_id === null);
    return group.kind === "endpoint" && unowned.length ? keys : unowned;
  });
  await checkCredentialKeys(db, credentials);
  return selected;
}

export type CopyAccess = "mine" | "unverified" | "other" | "host" | "missing";

export function copyAccess(group: ProviderGroup, actor: number): CopyAccess {
  if (group.kind === "endpoint" && group.keys.length !== group.keys[0].connection_count) return "missing";
  if (group.keys.some((k) => !k.has_key && k.requires_auth !== false)) return "missing";
  if (group.keys.some((k) => k.owner_id !== null && k.owner_id !== actor)) return "other";
  if (group.keys.some((k) => k.owner_id === null))
    return group.kind === "endpoint" && !group.keys.some((k) => k.requires_auth) ? "host" : "unverified";
  return "mine";
}

export async function resolveProviderActor(db: SQL, server: string, user: string) {
  const [actor] = await db<{ server_id: number; user_id: number }[]>`
    SELECT server_id, user_id FROM servers CROSS JOIN users
    WHERE server_disc_id=${server} AND NOT is_dm_channel AND user_disc_id=${user}
  `;
  return actor;
}

export async function verifiableProviderIds(server: string, user: string): Promise<Set<string>> {
  const actor = await resolveProviderActor(sql, server, user);
  const ids = new Set<string>();
  if (!actor) return ids;
  for (const group of await loadProviderGroups(sql, actor.server_id, { action: "verify" })) {
    const eligible =
      group.kind === "endpoint"
        ? copyAccess(group, actor.user_id) === "unverified"
        : [...group.keys, ...group.backups].some((key) => key.owner_id === null && key.has_key);
    if (eligible) ids.add(group.id);
  }
  return ids;
}

async function setOwner(tx: SQL, key: ServerCredential, actor: number) {
  const [table, id] = keyTables[key.kind];
  await tx`UPDATE ${tx(table)} SET credential_owner_user_id=${actor} WHERE ${tx(id)}=${key.id}`;
}

export async function verifyProviderOwnership(
  server: string,
  user: string,
  entry: string,
  input: string,
): Promise<boolean> {
  const value = input.trim();
  if (!value || value.length > 4000) return false;
  const result = await sql.begin(async (tx) => {
    const actor = await resolveProviderActor(tx, server, user);
    if (!actor) return false;
    const [group] = await loadProviderGroups(tx, actor.server_id, { action: "verify", entry });
    if (!group) return false;
    const endpoint = group.kind === "endpoint";
    if (endpoint && copyAccess(group, actor.user_id) !== "unverified") return false;
    const matching: ServerCredential[] = [];
    for (const key of [...group.keys, ...group.backups]) {
      if (!key.has_key || key.owner_id !== null || (endpoint && !key.requires_auth)) continue;
      const [table, id] = keyTables[key.kind];
      const [match] = await tx<
        { matches: boolean }[]
      >`SELECT pgp_sym_decrypt(api_key,${keyManager.getKey(key.key_version)}) = ${value} AS matches
        FROM ${tx(table)} WHERE ${tx(id)}=${key.id} AND credential_owner_user_id IS NULL`;
      if (match?.matches) matching.push(key);
    }
    if (!matching.length || (endpoint && matching.length !== group.keys.filter((k) => k.owner_id === null).length))
      return false;
    for (const key of matching) await setOwner(tx, key, actor.user_id);
    return true;
  });
  if (result) invalidateTomoriStateCache(server);
  return result;
}

export async function assignProviderOwner(server: string, user: string, options: { all: boolean; apply: boolean }) {
  const result = await sql.begin(async (tx) => {
    const actor = await resolveProviderActor(tx, server, user);
    if (!actor) throw new Error("Unknown server or user");
    const { primary, backups, optional } = await loadCredentials(tx, actor.server_id, options.apply);
    await checkCredentialKeys(
      tx,
      primary.filter((key) => key.requires_auth),
    );
    const groups = Map.groupBy([...primary, ...backups, ...optional], (key) =>
      key.label ? `endpoint:${key.label}` : `${key.kind}:${key.id}`,
    );
    const counts = { providers: 0, backups: 0, optional: 0, endpoints: 0, reassigned: 0, unchanged: 0 };
    for (const keys of groups.values()) {
      if (!keys.some((k) => k.has_key || k.requires_auth === false)) continue;
      const changes = keys.filter((k) => k.owner_id !== actor.user_id);
      const replaces = changes.some((k) => k.owner_id !== null);
      if (!changes.length || (!options.all && replaces)) {
        counts.unchanged++;
        continue;
      }
      if (replaces) counts.reassigned++;
      if (keys[0].connection_id) counts.endpoints++;
      else if (keys[0].kind === "optional") counts.optional++;
      else if (keys[0].kind === "backup") counts.backups++;
      else counts.providers++;
      if (options.apply) for (const key of changes) await setOwner(tx, key, actor.user_id);
    }
    return counts;
  });
  if (options.apply) invalidateTomoriStateCache(server);
  return result;
}
