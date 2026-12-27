import { createHash } from "node:crypto";
import type { SQL } from "bun";
import {
  customEndpointConnectionSchema,
  customEndpointSchema,
  type CustomEndpointRow,
  savedProviderConfigSchema,
} from "@/types/db/schema";
import { invalidateTomoriStateCache } from "@/utils/cache/tomoriStateCacheStore";
import { sql } from "@/utils/db/client";
import { imageModelRepo } from "@/utils/db/repositories/ImageModelRepository";
import {
  copyAccess,
  loadProviderGroups,
  resolveProviderActor,
  type ServerCredential,
  type ProviderGroup,
  type CopyAccess,
} from "@/utils/db/repositories/ProviderOwnershipRepository";
import { buildCustomProviderName } from "@/utils/provider/customProviderUtils";
import { CUSTOM_ENDPOINT_PLACEHOLDER_KEY } from "@/utils/provider/legacyCustomProvider";
import { keyManager } from "@/utils/security/keyManager";
import { getEndpointRemotePolicy, validateRemoteUrl } from "@/utils/security/remoteUrlSecurity";

export interface CopyCandidate {
  id: string;
  name: string;
  kind: ProviderGroup["kind"];
  reason: Exclude<CopyAccess, "mine"> | "existing" | null;
  backups: number;
  otherBackups: number;
  unverifiedBackups: number;
  unavailableBackups: number;
  models: number;
  requiresAuth: boolean;
  revision: string;
}

interface ImagePurpose {
  saved_config_id: number;
  diffusion_model_id: number;
  purpose: string;
}

interface Registration {
  id: number;
  provider: string;
  revision: string;
}

export async function providerSourceIds(user: string, destination: string) {
  return await sql<{ server_disc_id: string }[]>`
    SELECT DISTINCT server_disc_id FROM servers s
    JOIN (SELECT server_id,credential_owner_user_id FROM saved_provider_configs UNION ALL
          SELECT server_id,credential_owner_user_id FROM opt_api_keys WHERE service_name='brave-search') k USING(server_id)
    JOIN users u ON u.user_id=k.credential_owner_user_id
    WHERE u.user_disc_id=${user} AND NOT s.is_dm_channel AND s.server_disc_id<>${destination}
    ORDER BY server_disc_id
  `;
}

async function planCopy(db: SQL, source: string, target: string, user: string, lock: boolean) {
  if (source === target) return null;
  const servers = await db<{ server_id: number; server_disc_id: string }[]>`
    SELECT server_id,server_disc_id FROM servers s
    WHERE server_disc_id IN (${source},${target}) AND NOT is_dm_channel
      AND EXISTS (SELECT FROM personas p WHERE p.server_id=s.server_id)
    ORDER BY server_id ${lock ? db`FOR UPDATE` : db``}
  `;
  const actor = await resolveProviderActor(db, source, user);
  const destination = servers.find((s) => s.server_disc_id === target)?.server_id;
  if (!actor || servers.length !== 2 || !destination) return null;
  const groups = await loadProviderGroups(db, actor.server_id, { action: "copy", lock });
  const existing = await db<{ id: string }[]>`
    SELECT 'provider:' || provider AS id FROM saved_provider_configs WHERE server_id=${destination}
    UNION SELECT 'endpoint:' || lower(label) FROM custom_endpoint_connections WHERE server_id=${destination}
    UNION SELECT CASE WHEN service_name='brave-search' THEN 'brave' ELSE 'provider:' || service_name END FROM opt_api_keys WHERE server_id=${destination}
    UNION SELECT 'provider:' || provider FROM api_key_rotation WHERE server_id=${destination} AND NOT is_main_key_pointer
  `;
  const registrations = await db<Registration[]>`
    SELECT r.scoped_model_registration_id AS id, r.updated_at::text AS revision,
        coalesce(l.llm_provider,e.provider,i.provider,v.provider,d.provider,s.provider,t.provider) AS provider
    FROM scoped_model_registrations r
    LEFT JOIN llms l USING(llm_id)
    LEFT JOIN embedding_models e USING(embedding_model_id)
    LEFT JOIN image_diffusion_models i USING(diffusion_model_id)
    LEFT JOIN video_generation_models v USING(video_model_id)
    LEFT JOIN decision_models d USING(decision_model_id)
    LEFT JOIN speech_models s USING(speech_model_id)
    LEFT JOIN transcription_models t USING(transcription_model_id)
    WHERE r.server_id=${actor.server_id} AND coalesce(l.is_scoped_registration,e.is_scoped_registration,
       i.is_scoped_registration,v.is_scoped_registration,d.is_scoped_registration,s.is_scoped_registration,t.is_scoped_registration)
    ORDER BY r.scoped_model_registration_id
  `;
  const models = await db<Registration[]>`
    SELECT m.custom_endpoint_id AS id,'custom:'||c.connection_id AS provider, m.updated_at::text AS revision
    FROM custom_endpoints m JOIN custom_endpoint_connections c USING(connection_id)
    WHERE c.server_id=${actor.server_id} ORDER BY m.custom_endpoint_id
  `;
  const purposes = await db<ImagePurpose[]>`
    SELECT p.saved_config_id,p.diffusion_model_id,p.purpose FROM image_model_preferences p
    JOIN saved_provider_configs s USING(saved_config_id)
    JOIN image_diffusion_models m ON m.diffusion_model_id=p.diffusion_model_id AND m.provider=s.provider
    WHERE s.server_id=${actor.server_id} AND p.purpose IS NOT NULL AND NOT m.is_deprecated
    ORDER BY p.saved_config_id,p.diffusion_model_id
  `;
  const items = groups.map((group) => {
    const credentials = group.keys;
    const registrationsForGroup = (group.kind === "endpoint" ? models : registrations).filter((m) =>
      credentials.some((k) => k.provider === m.provider),
    );
    const imagePurposes = purposes.filter((p) =>
      credentials.some((k) => k.kind === "primary" && k.id === p.saved_config_id),
    );
    const access = copyAccess(group, actor.user_id);
    const conflict = existing.some(
      (row) => row.id === (group.kind === "endpoint" ? `endpoint:${group.name.toLowerCase()}` : group.id),
    );
    const available = group.backups.filter((b) => b.has_key);
    const backups = available.filter((b) => b.owner_id === actor.user_id);
    const unverifiedBackups = available.filter((b) => b.owner_id === null).length;
    const candidate: CopyCandidate = {
      id: group.id,
      name: group.name,
      kind: group.kind,
      reason: conflict ? "existing" : access === "mine" ? null : access,
      backups: backups.length,
      otherBackups: available.length - backups.length - unverifiedBackups,
      unverifiedBackups,
      unavailableBackups: group.backups.length - available.length,
      models: registrationsForGroup.length,
      requiresAuth: credentials.some((k) => k.requires_auth),
      revision: createHash("sha256")
        .update(JSON.stringify([group, registrationsForGroup, imagePurposes]))
        .digest("hex"),
    };
    return { candidate, credentials, backups, registrations: registrationsForGroup, imagePurposes };
  });
  return { items, destination, actor: actor.user_id };
}

export async function previewProviderCopy(source: string, target: string, user: string) {
  const plan = await planCopy(sql, source, target, user, false);
  return plan?.items.map((item) => item.candidate) ?? null;
}

function rewrap(tx: SQL, key: ServerCredential) {
  if (!key.has_key) return tx`NULL::bytea`;
  const value =
    key.requires_auth === false
      ? CUSTOM_ENDPOINT_PLACEHOLDER_KEY
      : tx`pgp_sym_decrypt(api_key,${keyManager.getKey(key.key_version)})`;
  return tx`pgp_sym_encrypt(${value},${keyManager.getCurrentKey()},'compress-algo=1, cipher-algo=aes256')`;
}

async function cloneModel(tx: SQL, model: CustomEndpointRow, oldProvider: string, provider: string) {
  const id = model.model_ref_id;
  if (!id) return null;
  let rows: { id: number }[];
  switch (model.capability) {
    case "text":
      rows = await tx`
        INSERT INTO llms(llm_provider,llm_codename,has_tools,sees_images,sees_videos,supports_structoutput,
          strict_role_alternation,supports_prefix_completion,supports_assistant_prefill,verbatim_tool_calling,is_default,llm_description,descriptions)
        SELECT ${provider},llm_codename,has_tools,sees_images,sees_videos,supports_structoutput,
          strict_role_alternation,supports_prefix_completion,supports_assistant_prefill,verbatim_tool_calling,is_default,llm_description,descriptions
        FROM llms WHERE llm_id=${id} AND llm_provider=${oldProvider} RETURNING llm_id AS id`;
      break;
    case "embedding":
      rows = await tx`
        INSERT INTO embedding_models(provider,codename,model_family,model_description,descriptions,is_default)
        SELECT ${provider},codename,${provider},model_description,descriptions,is_default
        FROM embedding_models WHERE embedding_model_id=${id} AND provider=${oldProvider} RETURNING embedding_model_id AS id`;
      break;
    case "image":
      rows = await tx`
        INSERT INTO image_diffusion_models(provider,codename,model_description,descriptions,is_default,supports_txt2img,supports_img2img,supports_inpaint,supports_negative_prompt)
        SELECT ${provider},codename,model_description,descriptions,is_default,supports_txt2img,supports_img2img,supports_inpaint,supports_negative_prompt
        FROM image_diffusion_models WHERE diffusion_model_id=${id} AND provider=${oldProvider} RETURNING diffusion_model_id AS id`;
      break;
    case "video":
      rows = await tx`
        INSERT INTO video_generation_models(provider,codename,model_description,descriptions,is_default)
        SELECT ${provider},codename,model_description,descriptions,is_default
        FROM video_generation_models WHERE video_model_id=${id} AND provider=${oldProvider} RETURNING video_model_id AS id`;
      break;
    case "decision":
      rows = await tx`
        INSERT INTO decision_models(provider,codename,input_token_limit,sees_images,supported_primitives,descriptions,is_scoped_registration)
        SELECT ${provider},codename,input_token_limit,sees_images,supported_primitives,descriptions,is_scoped_registration
        FROM decision_models WHERE decision_model_id=${id} AND provider=${oldProvider} RETURNING decision_model_id AS id`;
      break;
    default:
      throw new Error("Unexpected custom model reference");
  }
  if (!rows.length) throw new Error("Missing custom model");
  return rows[0].id;
}

async function copyCredential(
  tx: SQL,
  key: ServerCredential,
  destination: number,
  actor: number,
  purposes: ImagePurpose[],
  copiedTokens: Map<number, Buffer>,
) {
  const version = keyManager.getCurrentVersion();
  if (key.kind === "optional") {
    await tx`INSERT INTO opt_api_keys(server_id,service_name,api_key,key_version,credential_owner_user_id)
      SELECT ${destination},service_name,${rewrap(tx, key)},${version},${actor}
      FROM opt_api_keys WHERE opt_api_key_id=${key.id}`;
    return;
  }
  let provider = key.provider;
  const ids = new Map<number, number>();
  if (key.connection_id) {
    const [row] =
      await tx`SELECT * FROM custom_endpoint_connections WHERE connection_id=${key.connection_id} FOR UPDATE`;
    const connection = customEndpointConnectionSchema.parse(row);
    const url = new URL(connection.endpoint_url);
    if (
      url.username ||
      url.password ||
      !(await validateRemoteUrl(connection.endpoint_url, getEndpointRemotePolicy())).valid
    )
      throw new Error("Invalid endpoint");
    const [created] = await tx<{ connection_id: number }[]>`
      INSERT INTO custom_endpoint_connections(server_id,label,capability,api_style,endpoint_url,requires_auth,behavior)
      SELECT ${destination},label,capability,api_style,endpoint_url,requires_auth,behavior
      FROM custom_endpoint_connections WHERE connection_id=${key.connection_id} RETURNING connection_id
    `;
    provider = buildCustomProviderName(created.connection_id);
    const models = await tx`SELECT * FROM custom_endpoints WHERE connection_id=${key.connection_id} FOR UPDATE`;
    for (const record of models) {
      const model = customEndpointSchema.parse({ ...connection, ...record });
      const newId = await cloneModel(tx, model, key.provider, provider);
      if (model.model_ref_id && newId) ids.set(model.model_ref_id, newId);
      await tx`INSERT INTO custom_endpoints(connection_id,model_name,model_ref_id,num_ctx,extra_config,has_tools,
        sees_images,sees_videos,supports_structoutput,strict_role_alternation,supports_prefix_completion,
        supports_assistant_prefill,verbatim_tool_calling,is_default)
        SELECT ${created.connection_id},model_name,${newId},num_ctx,extra_config,has_tools,sees_images,sees_videos,
          supports_structoutput,strict_role_alternation,supports_prefix_completion,supports_assistant_prefill,
          verbatim_tool_calling,false FROM custom_endpoints WHERE custom_endpoint_id=${model.custom_endpoint_id}`;
    }
  }
  const [settings] =
    await tx`SELECT server_id,provider,NULL::bytea AS api_key,llm_id,vision_llm_id,diffusion_model_id,embedding_model_id,
      video_model_id,nai_diffusion_model_id,nai_preset_name,llm_logit_biases,llm_disabled_params,thinking_level,
      llm_temperature,llm_top_p,llm_top_k,llm_frequency_penalty,llm_presence_penalty,llm_min_p,llm_max_output_tokens
    FROM saved_provider_configs WHERE saved_config_id=${key.id}`;
  const config = savedProviderConfigSchema.parse(settings);
  const remap = (id?: number | null) => (id && key.connection_id ? (ids.get(id) ?? null) : (id ?? null));
  const shared = key.shared_token_id === undefined ? undefined : copiedTokens.get(key.shared_token_id);
  const encrypted =
    shared ?? tx`(SELECT ${rewrap(tx, key)} FROM saved_provider_configs WHERE saved_config_id=${key.id})`;
  const [saved] = await tx<{ api_key: Buffer | null }[]>`
    INSERT INTO saved_provider_configs(server_id,provider,api_key,key_version,credential_owner_user_id,
      llm_id,vision_llm_id,diffusion_model_id,embedding_model_id,video_model_id,nai_diffusion_model_id,nai_preset_name,
      llm_temperature,llm_top_p,llm_top_k,llm_frequency_penalty,llm_presence_penalty,llm_min_p,llm_max_output_tokens,
      llm_disabled_params,llm_logit_biases,thinking_level)
    VALUES (${destination},${provider},${encrypted},${version},${actor},
      ${remap(config.llm_id)},${remap(config.vision_llm_id)},${remap(config.diffusion_model_id)},${remap(config.embedding_model_id)},
      ${remap(config.video_model_id)},${key.connection_id ? null : config.nai_diffusion_model_id},${config.nai_preset_name},
      ${config.llm_temperature ?? null},${config.llm_top_p ?? null},${config.llm_top_k ?? null},${config.llm_frequency_penalty ?? null},${config.llm_presence_penalty ?? null},${config.llm_min_p ?? null},${config.llm_max_output_tokens ?? null},
      ${tx.array(config.llm_disabled_params, "text")},${config.llm_logit_biases},${config.thinking_level})
    RETURNING api_key
  `;
  if (key.shared_token_id !== undefined && saved.api_key) copiedTokens.set(key.shared_token_id, saved.api_key);
  for (const purpose of purposes) {
    const modelId = remap(purpose.diffusion_model_id);
    if (modelId)
      await imageModelRepo.setPurpose(
        { kind: "server", ownerId: destination },
        { modelId, provider },
        purpose.purpose,
        tx,
      );
  }
}

export async function applyProviderCopy(
  source: string,
  target: string,
  user: string,
  selection: readonly CopyCandidate[],
) {
  if (!selection.length || new Set(selection.map((s) => s.id)).size !== selection.length) return false;
  const result = await sql.begin(async (tx) => {
    await tx`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ`;
    const plan = await planCopy(tx, source, target, user, true);
    if (!plan) return false;
    const items = plan.items.filter((item) =>
      selection.some((s) => s.id === item.candidate.id && s.revision === item.candidate.revision),
    );
    if (items.length !== selection.length || items.some((item) => item.candidate.reason !== null)) return false;
    const { actor, destination } = plan;
    for (const item of items) {
      if (item.candidate.kind === "provider" && item.registrations.length) {
        await tx`INSERT INTO scoped_model_registrations(server_id,llm_id,embedding_model_id,diffusion_model_id,video_model_id,
            decision_model_id,speech_model_id,transcription_model_id)
          SELECT ${destination},llm_id,embedding_model_id,diffusion_model_id,video_model_id,decision_model_id,speech_model_id,transcription_model_id
          FROM scoped_model_registrations WHERE scoped_model_registration_id=ANY(${tx.array(
            item.registrations.map((m) => m.id),
            "int4",
          )})
          ON CONFLICT DO NOTHING`;
      }
      const copiedTokens = new Map<number, Buffer>();
      for (const key of item.credentials) {
        const purposes = item.imagePurposes.filter((p) => p.saved_config_id === key.id);
        await copyCredential(tx, key, destination, actor, purposes, copiedTokens);
      }
      if (!item.backups.length) continue;
      await tx`INSERT INTO api_key_rotation(server_id,provider,is_main_key_pointer)
         VALUES (${destination},${item.candidate.name},true) ON CONFLICT DO NOTHING`;
      for (const key of item.backups) {
        await tx`INSERT INTO api_key_rotation(server_id,provider,api_key,key_version,credential_owner_user_id,is_enabled)
          SELECT ${destination},provider,${rewrap(tx, key)},${keyManager.getCurrentVersion()},${actor},is_enabled
          FROM api_key_rotation WHERE rotation_key_id=${key.id}`;
      }
      await tx`INSERT INTO api_key_rotation_runtime_state(rotation_key_id)
        SELECT rotation_key_id FROM api_key_rotation WHERE server_id=${destination} AND provider=${item.candidate.name}
        ON CONFLICT DO NOTHING`;
    }
    return true;
  });
  if (result) invalidateTomoriStateCache(target);
  return result;
}
