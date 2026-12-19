import type { SQL } from "bun";
import { resolvePresetTtsVoice } from "@/db/seed/catalog/personas";
import { cleanupElevenLabsVoiceBindings } from "@/utils/speech/elevenLabsVoiceLifecycle";
import { DEFAULT_TTS_MODEL_ID, ELEVENLABS_SERVICE_NAME } from "@/utils/audio/elevenLabsShared";
import type { CustomEndpointRow, VoiceSampleRow, SpeechModelRow, TranscriptionModelRow } from "@/types/db/schema";
import {
  speechModelSchema,
  speechVoiceBindingSchema,
  transcriptionModelSchema,
  type SpeechVoiceBindingRow,
} from "@/types/db/schema";
import type { OpenRouterModelScope } from "@/utils/db/repositories/LlmModelRepository";
import { customEndpointSchema, voiceSampleSchema } from "@/types/db/schema";
import { invalidateTomoriStateCache } from "@/utils/cache/tomoriStateCacheStore";
import { sql } from "@/utils/db/client";
import { log } from "@/utils/misc/logger";
import { deleteStoredVoiceSample, writeZonosReference } from "@/utils/storage/voiceSampleStorage";
import { supportsSpeechMode, type VoiceSourceMode } from "@/utils/speech/voiceSourceCapabilities";
import type {} from "./IRepository";
import { createHash, randomUUID } from "node:crypto";

export type EndpointCredentialRow = {
  api_key: Buffer;
  key_version: number;
};

export interface HostedSpeechSelection {
  model: SpeechModelRow;
  owner: OpenRouterModelScope;
  credentialId: number;
  credentialRevision: number;
  credentialProvider: string;
  apiKey: Buffer | null;
  keyVersion: number;
}

export async function loadHostedSpeechSelection(
  serverId: number,
  mode: VoiceSourceMode,
  userId?: number,
  includeSubscription = false,
): Promise<HostedSpeechSelection | null> {
  const capability = mode === "design" ? "speech_design" : "speech_clone";
  if (userId !== undefined) {
    const [row] = await sql`
      SELECT m.*, c.provider AS credential_provider, c.user_saved_config_id AS credential_id, c.credential_revision, c.api_key, c.key_version,
        c.provider = 'supporter' AS subscription
      FROM user_saved_provider_configs c JOIN speech_models m
        ON m.speech_model_id = CASE WHEN ${mode} = 'design' THEN c.speech_design_model_id ELSE c.speech_clone_model_id END
        AND (m.provider = c.provider OR (m.provider = 'openrouter' AND c.provider = 'supporter'))
      WHERE c.user_id = ${userId} AND ${capability} = ANY(c.enabled_capabilities)
        AND ${capability} = ANY(c.assigned_capabilities)
        AND (c.provider <> 'supporter' OR ${includeSubscription})
    `;
    if (row) {
      return {
        model: speechModelSchema.parse(row),
        owner: { kind: "personal", ownerId: userId },
        credentialId: row.credential_id,
        credentialRevision: row.credential_revision,
        credentialProvider: row.credential_provider,
        apiKey: row.api_key,
        keyVersion: row.key_version,
      };
    }
  }
  const [row] = await sql`
    SELECT m.*, c.provider AS credential_provider, c.saved_config_id AS credential_id,
      c.credential_revision, c.api_key, c.key_version,
      ${capability} = ANY(selection.subscription_capabilities) AS subscription
    FROM server_speech_configs s JOIN speech_models m
      ON m.speech_model_id = CASE WHEN ${mode} = 'design' THEN s.speech_design_model_id ELSE s.speech_clone_model_id END
    JOIN server_model_configs selection ON selection.server_id = s.server_id
    JOIN saved_provider_configs c ON c.server_id = s.server_id
      AND c.provider = CASE WHEN ${capability} = ANY(selection.subscription_capabilities)
        THEN 'supporter' ELSE m.provider END
      AND (c.provider <> 'supporter' OR ${includeSubscription})
    WHERE s.server_id = ${serverId} AND NOT m.is_deprecated
  `;
  if (!row || (!row.api_key && !row.subscription)) return null;
  return {
    model: speechModelSchema.parse(row),
    owner: { kind: "server", ownerId: serverId },
    credentialId: row.credential_id,
    credentialRevision: row.credential_revision,
    credentialProvider: row.credential_provider,
    apiKey: row.api_key,
    keyVersion: row.key_version,
  };
}

export async function loadElevenLabsSpeechSelection(
  owner: OpenRouterModelScope,
): Promise<HostedSpeechSelection | null> {
  const [row] =
    owner.kind === "personal"
      ? await sql`
          SELECT m.*, c.provider AS credential_provider, c.user_saved_config_id AS credential_id, c.credential_revision,
            c.api_key, c.key_version
          FROM user_saved_provider_configs c JOIN speech_models m ON m.provider = c.provider
            AND (m.speech_model_id = c.speech_clone_model_id OR m.codename = ${DEFAULT_TTS_MODEL_ID})
          WHERE c.user_id = ${owner.ownerId} AND c.provider = ${ELEVENLABS_SERVICE_NAME} AND NOT m.is_deprecated
            AND EXISTS (
              SELECT 1 FROM user_saved_provider_configs e
              WHERE e.user_id = c.user_id AND 'speech_clone' = ANY(e.enabled_capabilities)
            )
          ORDER BY m.speech_model_id = c.speech_clone_model_id DESC NULLS LAST LIMIT 1
        `
      : await sql`
          SELECT m.*, c.provider AS credential_provider, c.saved_config_id AS credential_id, c.credential_revision,
            c.api_key, c.key_version
          FROM saved_provider_configs c
          LEFT JOIN server_speech_configs s ON s.server_id = c.server_id
          JOIN speech_models m ON m.provider = c.provider
            AND (m.speech_model_id = s.speech_clone_model_id OR m.codename = ${DEFAULT_TTS_MODEL_ID})
          WHERE c.server_id = ${owner.ownerId} AND c.provider = ${ELEVENLABS_SERVICE_NAME} AND NOT m.is_deprecated
          ORDER BY m.speech_model_id = s.speech_clone_model_id DESC NULLS LAST LIMIT 1
        `;
  if (!row?.api_key) return null;
  return {
    model: speechModelSchema.parse(row),
    owner,
    credentialId: row.credential_id,
    credentialRevision: row.credential_revision,
    credentialProvider: row.credential_provider,
    apiKey: row.api_key,
    keyVersion: row.key_version,
  };
}

export async function setHostedSpeechSelection(
  scope: OpenRouterModelScope,
  modelId: number | null,
  mode?: VoiceSourceMode,
  register = false,
  replacedModelId?: number,
  credentialProvider?: string,
): Promise<boolean> {
  try {
    const discordId = await sql.begin(async (tx) => {
      const [owner] =
        scope.kind === "server"
          ? await tx`SELECT server_disc_id AS discord_id FROM servers WHERE server_id = ${scope.ownerId} FOR UPDATE`
          : await tx`SELECT user_disc_id AS discord_id FROM users WHERE user_id = ${scope.ownerId} FOR UPDATE`;
      if (!owner) throw new Error("Speech owner missing");
      const [row] =
        modelId === null ? [] : await tx`SELECT * FROM speech_models WHERE speech_model_id = ${modelId} FOR UPDATE`;
      const model = row ? speechModelSchema.parse(row) : null;
      const provider = credentialProvider ?? model?.provider;
      if (
        credentialProvider &&
        credentialProvider !== model?.provider &&
        !(credentialProvider === "supporter" && model?.provider === "openrouter")
      ) {
        throw new Error("Mismatched speech credential provider");
      }
      if (
        modelId !== null &&
        (!model || model.is_deprecated || (mode && model.voice_mode !== mode && model.voice_mode !== "auto"))
      ) {
        throw new Error("Ineligible speech model");
      }
      if (!model && !mode) throw new Error("Clearing speech requires a mode");
      const design = model ? model.voice_mode !== "clone" : mode === "design";
      const clone = model ? model.voice_mode !== "design" : mode === "clone";
      if (register && model) {
        await tx`
          INSERT INTO scoped_model_registrations (server_id, user_id, speech_model_id)
          VALUES (${scope.kind === "server" ? scope.ownerId : null}, ${scope.kind === "personal" ? scope.ownerId : null}, ${modelId})
          ON CONFLICT DO NOTHING
        `;
      }
      if (replacedModelId !== undefined && replacedModelId !== modelId) {
        const [replacedRow] = await tx`
          SELECT * FROM speech_models WHERE speech_model_id = ${replacedModelId} FOR UPDATE
        `;
        const replacedModel = replacedRow ? speechModelSchema.parse(replacedRow) : null;
        if (
          !model ||
          !replacedModel ||
          replacedModel.provider !== model.provider ||
          (!replacedModel.is_scoped_registration && replacedModel.is_deprecated)
        ) {
          throw new Error("Ineligible speech replacement");
        }
        const removed = await tx`
          DELETE FROM scoped_model_registrations WHERE speech_model_id = ${replacedModelId}
            AND ((${scope.kind} = 'server' AND server_id = ${scope.ownerId} AND user_id IS NULL)
              OR (${scope.kind} = 'personal' AND user_id = ${scope.ownerId} AND server_id IS NULL))
          RETURNING scoped_model_registration_id
        `;
        if (replacedModel.is_scoped_registration && removed.length === 0) {
          throw new Error("Speech registration no longer owned");
        }
      }
      if (register && model?.is_scoped_registration) {
        await tx`
          DELETE FROM scoped_model_registrations r USING speech_models m
          WHERE r.speech_model_id = m.speech_model_id AND m.speech_model_id <> ${modelId}
            AND m.provider = ${model.provider} AND m.codename = ${model.codename} AND m.is_scoped_registration
            AND ((${scope.kind} = 'server' AND r.server_id = ${scope.ownerId})
              OR (${scope.kind} = 'personal' AND r.user_id = ${scope.ownerId}))
        `;
      }
      if (scope.kind === "server") {
        await tx`INSERT INTO server_speech_configs (server_id) VALUES (${scope.ownerId}) ON CONFLICT DO NOTHING`;
        const capabilities = [...(design ? ["speech_design"] : []), ...(clone ? ["speech_clone"] : [])];
        const ownership = await tx`
          UPDATE server_model_configs SET subscription_capabilities =
            ARRAY(SELECT unnest(subscription_capabilities) EXCEPT SELECT unnest(${sql.array(capabilities, "text")}))
            || ${sql.array(provider === "supporter" && model ? capabilities : [], "text")}
          WHERE server_id = ${scope.ownerId} RETURNING server_id
        `;
        if (ownership.length === 0) throw new Error("Speech credential ownership row missing");
        await tx`
          UPDATE server_speech_configs SET
            speech_design_model_id = CASE WHEN ${design} THEN ${modelId} ELSE speech_design_model_id END,
            speech_clone_model_id = CASE WHEN ${clone} THEN ${modelId} ELSE speech_clone_model_id END,
            speech_design_endpoint_id = CASE WHEN ${design} THEN NULL ELSE speech_design_endpoint_id END,
            speech_clone_endpoint_id = CASE WHEN ${clone} THEN NULL ELSE speech_clone_endpoint_id END
          WHERE server_id = ${scope.ownerId}
        `;
      } else {
        const modes = [...(design ? ["speech_design"] : []), ...(clone ? ["speech_clone"] : [])];
        for (const capability of modes) {
          await tx`
            UPDATE user_saved_provider_configs SET
              assigned_capabilities = array_remove(assigned_capabilities, ${capability}),
              enabled_capabilities = array_remove(enabled_capabilities, ${capability})
            WHERE user_id = ${scope.ownerId}
          `;
        }
        if (model) {
          const [credential] = await tx`
            SELECT user_saved_config_id FROM user_saved_provider_configs
            WHERE user_id = ${scope.ownerId} AND provider = ${provider}
              AND (api_key IS NOT NULL OR provider = 'supporter') FOR UPDATE
          `;
          if (!credential) throw new Error("Matching speech credentials missing");
          await tx`
            UPDATE user_saved_provider_configs SET
              speech_design_model_id = CASE WHEN ${design} THEN ${modelId} ELSE speech_design_model_id END,
              speech_clone_model_id = CASE WHEN ${clone} THEN ${modelId} ELSE speech_clone_model_id END,
              assigned_capabilities = assigned_capabilities || ${sql.array(modes, "text")},
              enabled_capabilities = enabled_capabilities || ${sql.array(modes, "text")}
            WHERE user_saved_config_id = ${credential.user_saved_config_id}
          `;
        } else {
          await tx`
            UPDATE user_saved_provider_configs SET
              speech_design_model_id = CASE WHEN ${design} THEN NULL ELSE speech_design_model_id END,
              speech_clone_model_id = CASE WHEN ${clone} THEN NULL ELSE speech_clone_model_id END
            WHERE user_id = ${scope.ownerId}
          `;
        }
      }
      return owner.discord_id as string;
    });
    invalidateTomoriStateCache(discordId);
    return true;
  } catch (error) {
    log.error("SpeechRepository.setHostedSpeechSelection failed", error, { metadata: { scope, modelId } });
    return false;
  }
}

export interface HostedTranscriptionSelection {
  model: TranscriptionModelRow;
  owner: OpenRouterModelScope;
  credentialId: number;
  credentialRevision: number;
  credentialProvider: string;
  apiKey: Buffer | null;
  keyVersion: number;
}

function parseTranscriptionSelection(
  row: Record<string, unknown> | undefined,
  owner: OpenRouterModelScope,
): HostedTranscriptionSelection | null {
  if (!row) return null;
  return {
    model: transcriptionModelSchema.parse(row),
    owner,
    credentialId: row.credential_id as number,
    credentialRevision: row.credential_revision as number,
    credentialProvider: row.credential_provider as string,
    apiKey: row.api_key as Buffer | null,
    keyVersion: row.key_version as number,
  };
}

export async function loadHostedTranscriptionSelections(
  serverId: number,
  userId?: number,
): Promise<{ personal: HostedTranscriptionSelection | null; server: HostedTranscriptionSelection | null }> {
  const [personalRow] =
    userId === undefined
      ? []
      : await sql`
          SELECT m.*, c.provider AS credential_provider, c.user_saved_config_id AS credential_id, c.credential_revision, c.api_key, c.key_version
          FROM user_saved_provider_configs c JOIN transcription_models m
            ON m.transcription_model_id = c.transcription_model_id AND m.provider = c.provider
          WHERE c.user_id = ${userId} AND 'transcription' = ANY(c.enabled_capabilities)
            AND 'transcription' = ANY(c.assigned_capabilities)
        `;
  const [serverRow] = await sql`
    SELECT m.*, c.provider AS credential_provider, c.saved_config_id AS credential_id, c.credential_revision, c.api_key, c.key_version
    FROM server_speech_configs s JOIN transcription_models m ON m.transcription_model_id = s.transcription_model_id
    JOIN saved_provider_configs c ON c.server_id = s.server_id AND c.provider = m.provider
    WHERE s.server_id = ${serverId} AND NOT m.is_deprecated
  `;
  return {
    personal:
      userId === undefined ? null : parseTranscriptionSelection(personalRow, { kind: "personal", ownerId: userId }),
    server: parseTranscriptionSelection(serverRow, { kind: "server", ownerId: serverId }),
  };
}

// A server holds either a hosted model or a default custom endpoint, so every server write (including null) clears
// the endpoint default in the same transaction.
export async function setHostedTranscriptionSelection(
  scope: OpenRouterModelScope,
  modelId: number | null,
  options: { register?: boolean; replacedModelId?: number } = {},
): Promise<boolean> {
  try {
    const discordId = await sql.begin(async (tx) => {
      const [owner] =
        scope.kind === "server"
          ? await tx`SELECT server_disc_id AS discord_id FROM servers WHERE server_id = ${scope.ownerId} FOR UPDATE`
          : await tx`SELECT user_disc_id AS discord_id FROM users WHERE user_id = ${scope.ownerId} FOR UPDATE`;
      if (!owner) throw new Error("Transcription owner missing");
      const [row] =
        modelId === null
          ? []
          : await tx`SELECT * FROM transcription_models WHERE transcription_model_id = ${modelId} FOR UPDATE`;
      const model = row ? transcriptionModelSchema.parse(row) : null;
      if (modelId !== null && (!model || model.is_deprecated)) throw new Error("Ineligible transcription model");
      if (options.register && model?.is_scoped_registration) {
        await tx`
          INSERT INTO scoped_model_registrations (server_id, user_id, transcription_model_id)
          VALUES (${scope.kind === "server" ? scope.ownerId : null}, ${scope.kind === "personal" ? scope.ownerId : null}, ${modelId})
          ON CONFLICT DO NOTHING
        `;
      }
      if (options.replacedModelId !== undefined && options.replacedModelId !== modelId) {
        const [replacedRow] = await tx`
          SELECT * FROM transcription_models WHERE transcription_model_id = ${options.replacedModelId} FOR UPDATE
        `;
        const replaced = replacedRow ? transcriptionModelSchema.parse(replacedRow) : null;
        if (!model || !replaced || replaced.provider !== model.provider || !replaced.is_scoped_registration) {
          throw new Error("Ineligible transcription replacement");
        }
        const removed = await tx`
          DELETE FROM scoped_model_registrations WHERE transcription_model_id = ${options.replacedModelId}
            AND ((${scope.kind} = 'server' AND server_id = ${scope.ownerId} AND user_id IS NULL)
              OR (${scope.kind} = 'personal' AND user_id = ${scope.ownerId} AND server_id IS NULL))
          RETURNING scoped_model_registration_id
        `;
        if (removed.length === 0) throw new Error("Transcription registration no longer owned");
      }
      if (scope.kind === "server") {
        await tx`INSERT INTO server_speech_configs (server_id) VALUES (${scope.ownerId}) ON CONFLICT DO NOTHING`;
        await tx`UPDATE server_speech_configs SET transcription_model_id = ${modelId} WHERE server_id = ${scope.ownerId}`;
        await tx`
          UPDATE custom_endpoints ce SET is_default = false, updated_at = CURRENT_TIMESTAMP
          FROM custom_endpoint_connections cec
          WHERE ce.connection_id = cec.connection_id AND cec.server_id = ${scope.ownerId} AND cec.user_id IS NULL
            AND cec.capability = 'transcription' AND ce.is_default = true
        `;
      } else {
        await tx`
          UPDATE user_saved_provider_configs SET
            transcription_model_id = NULL,
            assigned_capabilities = array_remove(assigned_capabilities, 'transcription'),
            enabled_capabilities = array_remove(enabled_capabilities, 'transcription')
          WHERE user_id = ${scope.ownerId}
        `;
        if (model) {
          const updated = await tx`
            UPDATE user_saved_provider_configs SET
              transcription_model_id = ${modelId},
              assigned_capabilities = array_append(assigned_capabilities, 'transcription'),
              enabled_capabilities = array_append(enabled_capabilities, 'transcription')
            WHERE user_id = ${scope.ownerId} AND provider = ${model.provider} AND api_key IS NOT NULL
            RETURNING user_saved_config_id
          `;
          if (updated.length === 0) throw new Error("Matching transcription credentials missing");
        }
      }
      return owner.discord_id as string;
    });
    invalidateTomoriStateCache(discordId);
    return true;
  } catch (error) {
    log.error("SpeechRepository.setHostedTranscriptionSelection failed", error, { metadata: { scope, modelId } });
    return false;
  }
}

export async function hasTranscriptionSelection(scope: OpenRouterModelScope): Promise<boolean> {
  const rows =
    scope.kind === "server"
      ? await sql`
          SELECT 1 FROM server_speech_configs WHERE server_id = ${scope.ownerId} AND transcription_model_id IS NOT NULL
          UNION ALL
          SELECT 1 FROM custom_endpoints ce JOIN custom_endpoint_connections cec USING (connection_id)
          WHERE cec.server_id = ${scope.ownerId} AND cec.user_id IS NULL AND cec.capability = 'transcription'
            AND ce.is_default
        `
      : await sql`
          SELECT 1 FROM user_saved_provider_configs WHERE user_id = ${scope.ownerId}
            AND transcription_model_id IS NOT NULL AND 'transcription' = ANY(assigned_capabilities)
        `;
  return rows.length > 0;
}

export async function hasSpeechDesignSelection(scope: OpenRouterModelScope): Promise<boolean> {
  const rows =
    scope.kind === "server"
      ? await sql`
          SELECT 1 FROM server_speech_configs WHERE server_id = ${scope.ownerId}
            AND num_nonnulls(speech_design_model_id, speech_design_endpoint_id) > 0
        `
      : // Moving Design to another provider leaves the old row's model id behind, so ownership decides.
        await sql`
          SELECT 1 FROM user_saved_provider_configs WHERE user_id = ${scope.ownerId}
            AND speech_design_model_id IS NOT NULL AND 'speech_design' = ANY(assigned_capabilities)
        `;
  return rows.length > 0;
}

export async function deleteSpeechModelRegistration(scope: OpenRouterModelScope, modelId: number): Promise<void> {
  await sql`
    DELETE FROM scoped_model_registrations WHERE speech_model_id = ${modelId}
      AND ((${scope.kind} = 'server' AND server_id = ${scope.ownerId} AND user_id IS NULL)
        OR (${scope.kind} = 'personal' AND user_id = ${scope.ownerId} AND server_id IS NULL))
  `;
  const [owner] =
    scope.kind === "server"
      ? await sql`SELECT server_disc_id AS discord_id FROM servers WHERE server_id = ${scope.ownerId}`
      : await sql`SELECT user_disc_id AS discord_id FROM users WHERE user_id = ${scope.ownerId}`;
  if (owner) invalidateTomoriStateCache(owner.discord_id);
}

export type SpeechBindingIdentity = Pick<
  SpeechVoiceBindingRow,
  | "persona_id"
  | "saved_config_id"
  | "user_saved_config_id"
  | "credential_revision"
  | "transport"
  | "project"
  | "location"
  | "prompt_hash"
>;

export class SpeechBindingChangedError extends Error {}
export class VoiceSampleUnavailableError extends SpeechBindingChangedError {}

export async function loadSpeechVoiceBinding(identity: SpeechBindingIdentity): Promise<SpeechVoiceBindingRow | null> {
  const [row] = await sql`
    SELECT * FROM speech_voice_bindings
    WHERE persona_id = ${identity.persona_id}
      AND saved_config_id IS NOT DISTINCT FROM ${identity.saved_config_id}
      AND user_saved_config_id IS NOT DISTINCT FROM ${identity.user_saved_config_id}
      AND credential_revision = ${identity.credential_revision} AND transport = ${identity.transport}
      AND project = ${identity.project} AND location = ${identity.location} AND prompt_hash = ${identity.prompt_hash}
      AND NOT pending_delete
  `;
  return row ? speechVoiceBindingSchema.parse(row) : null;
}

export async function saveSpeechVoiceBinding(
  identity: SpeechBindingIdentity,
  voiceId: string,
  expiresAt: Date | null,
): Promise<SpeechVoiceBindingRow> {
  return sql.begin(async (tx) => {
    if (identity.persona_id !== null) {
      const [persona] = await tx`
        SELECT is_pointer, preset_lineage_id, preset_language
        FROM personas WHERE persona_id = ${identity.persona_id} FOR UPDATE
      `;
      const [voice] = await tx`
        SELECT speech_voice_design_prompt, inherited_voice_design_prompt
        FROM persona_voice_configs WHERE persona_id = ${identity.persona_id} FOR UPDATE
      `;
      const inheritedPrompt = persona?.is_pointer
        ? resolvePresetTtsVoice(Number(persona.preset_lineage_id), persona.preset_language)?.designPrompt
        : voice?.inherited_voice_design_prompt;
      const prompt = voice?.speech_voice_design_prompt ?? inheritedPrompt;
      if (
        !persona ||
        createHash("sha256")
          .update(prompt?.trim() ?? "")
          .digest("hex") !== identity.prompt_hash
      )
        throw new SpeechBindingChangedError("Speech prompt changed during creation");
      await tx`
        UPDATE speech_voice_bindings SET pending_delete = TRUE
        WHERE persona_id = ${identity.persona_id}
          AND saved_config_id IS NOT DISTINCT FROM ${identity.saved_config_id}
          AND user_saved_config_id IS NOT DISTINCT FROM ${identity.user_saved_config_id}
          AND transport = ${identity.transport} AND project = ${identity.project} AND location = ${identity.location}
          AND prompt_hash <> ${identity.prompt_hash} AND NOT pending_delete
      `;
    }
    const [row] = await tx`
    INSERT INTO speech_voice_bindings (
      persona_id, saved_config_id, user_saved_config_id, credential_revision, transport, project, location,
      prompt_hash, voice_id, expires_at
    ) VALUES (
      ${identity.persona_id}, ${identity.saved_config_id}, ${identity.user_saved_config_id}, ${identity.credential_revision},
      ${identity.transport}, ${identity.project}, ${identity.location}, ${identity.prompt_hash}, ${voiceId}, ${expiresAt}
    ) ON CONFLICT DO NOTHING RETURNING *
  `;
    if (row) return speechVoiceBindingSchema.parse(row);
    const retained = await loadSpeechVoiceBinding(identity);
    if (!retained) throw new Error("Speech binding disappeared during creation");
    return retained;
  });
}

export async function refreshSpeechVoiceBinding(bindingId: number, expiresAt: Date | null): Promise<void> {
  await sql`UPDATE speech_voice_bindings SET expires_at = ${expiresAt} WHERE speech_voice_binding_id = ${bindingId}`;
}

export async function savePendingSpeechVoiceDeletion(
  identity: SpeechBindingIdentity,
  voiceId: string,
): Promise<SpeechVoiceBindingRow> {
  const [row] = await sql`
    INSERT INTO speech_voice_bindings (persona_id, saved_config_id, user_saved_config_id, credential_revision, transport, project, location, prompt_hash, voice_id, pending_delete)
    VALUES (NULL, ${identity.saved_config_id}, ${identity.user_saved_config_id}, ${identity.credential_revision}, ${identity.transport}, ${identity.project}, ${identity.location}, ${identity.prompt_hash}, ${voiceId}, true)
    RETURNING *
  `;
  return speechVoiceBindingSchema.parse(row);
}

interface ElevenLabsSampleIdentity {
  owner: OpenRouterModelScope;
  credentialId: number;
  credentialRevision: number;
  serverId: number;
  sampleId: number;
}

export async function getOrCreateElevenLabsSampleBinding(
  identity: ElevenLabsSampleIdentity,
  create: (sample: VoiceSampleRow, tx: SQL) => Promise<{ voiceId: string; requiresVerification: boolean }>,
): Promise<{ binding: SpeechVoiceBindingRow; requiresVerification: boolean }> {
  const { owner, credentialId, credentialRevision, serverId, sampleId } = identity;
  const serverKey = owner.kind === "server" ? credentialId : null;
  const personalKey = owner.kind === "personal" ? credentialId : null;
  return sql.begin(async (tx) => {
    // The credential lock serializes clone creation across shards and excludes credential removal until the binding is saved.
    const [credential] =
      owner.kind === "server"
        ? await tx`SELECT 1 FROM saved_provider_configs WHERE saved_config_id = ${credentialId}
            AND server_id = ${owner.ownerId} AND credential_revision = ${credentialRevision} AND api_key IS NOT NULL FOR UPDATE`
        : await tx`SELECT 1 FROM user_saved_provider_configs WHERE user_saved_config_id = ${credentialId}
            AND user_id = ${owner.ownerId} AND credential_revision = ${credentialRevision} AND api_key IS NOT NULL FOR UPDATE`;
    if (!credential) throw new SpeechBindingChangedError("Speech credential changed");
    const [sample] = await tx`
      SELECT * FROM voice_samples WHERE sample_id = ${sampleId} AND server_id = ${serverId} AND file_path <> '' FOR SHARE
    `;
    if (!sample) throw new VoiceSampleUnavailableError("Voice sample changed");
    const [existing] = await tx`
      SELECT * FROM speech_voice_bindings WHERE sample_id = ${sampleId}
        AND saved_config_id IS NOT DISTINCT FROM ${serverKey}
        AND user_saved_config_id IS NOT DISTINCT FROM ${personalKey}
        AND credential_revision = ${credentialRevision}
        AND transport = 'elevenlabs' AND NOT pending_delete
    `;
    if (existing) return { binding: speechVoiceBindingSchema.parse(existing), requiresVerification: false };
    const { voiceId, requiresVerification } = await create(voiceSampleSchema.parse(sample), tx);
    const binding = await insertElevenLabsBinding(tx, identity, voiceId, true);
    return { binding, requiresVerification };
  });
}

async function insertElevenLabsBinding(
  db: SQL,
  { owner, credentialId, credentialRevision, sampleId }: ElevenLabsSampleIdentity,
  voiceId: string,
  deleteOnRetire: boolean,
): Promise<SpeechVoiceBindingRow> {
  const [row] = await db`
    INSERT INTO speech_voice_bindings (
      sample_id, saved_config_id, user_saved_config_id, credential_revision, transport, prompt_hash, voice_id, delete_on_retire
    ) VALUES (
      ${sampleId}, ${owner.kind === "server" ? credentialId : null}, ${owner.kind === "personal" ? credentialId : null},
      ${credentialRevision}, 'elevenlabs', 'sample', ${voiceId}, ${deleteOnRetire}
    ) RETURNING *
  `;
  return speechVoiceBindingSchema.parse(row);
}

export async function publishImportedElevenLabsSample(
  identity: ElevenLabsSampleIdentity,
  filePath: string,
  voiceId: string,
): Promise<number> {
  const { owner, credentialId, credentialRevision, sampleId, serverId } = identity;
  if (owner.kind !== "server" || owner.ownerId !== serverId)
    throw new SpeechBindingChangedError("Invalid import owner");
  return sql.begin(async (tx) => {
    const [credential] = await tx`
      SELECT 1 FROM saved_provider_configs WHERE saved_config_id = ${credentialId}
        AND server_id = ${serverId} AND credential_revision = ${credentialRevision} AND api_key IS NOT NULL FOR UPDATE
    `;
    if (!credential) throw new SpeechBindingChangedError("Speech credential changed");
    const [existing] = await tx<{ sample_id: number; speech_voice_binding_id: number }[]>`
      SELECT sample_id, speech_voice_binding_id FROM speech_voice_bindings
      WHERE saved_config_id = ${credentialId} AND credential_revision = ${credentialRevision}
        AND transport = 'elevenlabs' AND NOT pending_delete AND voice_id = ${voiceId}
      ORDER BY speech_voice_binding_id LIMIT 1
    `;
    if (existing) {
      await tx`UPDATE speech_voice_bindings SET delete_on_retire = false
        WHERE speech_voice_binding_id = ${existing.speech_voice_binding_id} AND delete_on_retire`;
      return existing.sample_id;
    }
    const updated = await tx`
      UPDATE voice_samples SET file_path = ${filePath}
      WHERE sample_id = ${sampleId} AND server_id = ${serverId} AND file_path = ''
    `;
    if (updated.count !== 1) throw new SpeechBindingChangedError("Voice sample changed");
    await insertElevenLabsBinding(tx, identity, voiceId, false);
    return sampleId;
  });
}

type ElevenLabsCleanupFilter = { bindingIds: number[] } | { owner: OpenRouterModelScope; credentialId: number };

export async function loadRetiredElevenLabsBindings(filter: ElevenLabsCleanupFilter, db: SQL) {
  const byIds = "bindingIds" in filter;
  const rows = await db<
    Array<{
      id: number;
      voiceId: string;
      deleteOnRetire: boolean;
      apiKey: Buffer | null;
      keyVersion: number;
      serverId: number | null;
      userId: number | null;
    }>
  >`
    SELECT b.speech_voice_binding_id AS id, b.voice_id AS "voiceId", b.delete_on_retire AS "deleteOnRetire",
      COALESCE(c.api_key, u.api_key) AS "apiKey", COALESCE(c.key_version, u.key_version) AS "keyVersion",
      c.server_id AS "serverId", u.user_id AS "userId"
    FROM speech_voice_bindings b
    LEFT JOIN saved_provider_configs c ON c.saved_config_id = b.saved_config_id AND c.credential_revision = b.credential_revision
    LEFT JOIN user_saved_provider_configs u ON u.user_saved_config_id = b.user_saved_config_id AND u.credential_revision = b.credential_revision
    WHERE b.transport = 'elevenlabs' AND b.pending_delete
      AND (${byIds} AND b.speech_voice_binding_id = ANY(${db.array(byIds ? filter.bindingIds : [], "int4")})
        OR ${!byIds && filter.owner.kind === "server"} AND b.saved_config_id = ${byIds ? null : filter.credentialId}
        OR ${!byIds && filter.owner.kind === "personal"} AND b.user_saved_config_id = ${byIds ? null : filter.credentialId})
  `;
  return rows;
}

export async function loadSpeechCredentialForCleanup(
  scope: OpenRouterModelScope,
  provider: string,
  db: SQL = sql,
  lock = false,
): Promise<{ credentialId: number; credentialRevision: number; apiKey: Buffer; keyVersion: number } | null> {
  const [row] =
    scope.kind === "server"
      ? await db`SELECT saved_config_id AS id, credential_revision, api_key, key_version FROM saved_provider_configs WHERE server_id = ${scope.ownerId} AND provider = ${provider} ${lock ? db`FOR UPDATE` : db``}`
      : await db`SELECT user_saved_config_id AS id, credential_revision, api_key, key_version FROM user_saved_provider_configs WHERE user_id = ${scope.ownerId} AND provider = ${provider} ${lock ? db`FOR UPDATE` : db``}`;
  return row?.api_key
    ? {
        credentialId: row.id,
        credentialRevision: row.credential_revision,
        apiKey: row.api_key,
        keyVersion: row.key_version,
      }
    : null;
}

export async function retireSpeechCredentialBindings(
  credentialId: number,
  scope: OpenRouterModelScope["kind"],
  db: SQL = sql,
): Promise<void> {
  await db`UPDATE speech_voice_bindings SET pending_delete = true WHERE (${scope} = 'server' AND saved_config_id = ${credentialId}) OR (${scope} = 'personal' AND user_saved_config_id = ${credentialId})`;
}

export async function loadPersonaSpeechCredentialOwners(
  personaId: number,
): Promise<Array<OpenRouterModelScope & { provider: string }>> {
  return await sql`
    SELECT DISTINCT 'server' AS kind, c.server_id AS "ownerId", c.provider FROM speech_voice_bindings b JOIN saved_provider_configs c USING (saved_config_id) WHERE b.persona_id = ${personaId}
    UNION SELECT DISTINCT 'personal' AS kind, c.user_id AS "ownerId", c.provider FROM speech_voice_bindings b JOIN user_saved_provider_configs c USING (user_saved_config_id) WHERE b.persona_id = ${personaId}
  `;
}

export async function loadSpeechRoutingPolicy(
  serverId: number,
  userId: number | null,
): Promise<{ serverAllowed: boolean; fallbackEnabled: boolean }> {
  const [row] = await sql`
    SELECT NOT COALESCE(c.user_byok_mode, false) AS server_allowed, COALESCE(u.personal_server_fallback_enabled, true) AS fallback_enabled
    FROM servers s LEFT JOIN server_byok_configs c USING (server_id) LEFT JOIN user_personalization_configs u ON u.user_id = ${userId} WHERE s.server_id = ${serverId}
  `;
  return { serverAllowed: row?.server_allowed === true, fallbackEnabled: row?.fallback_enabled === true };
}

export async function markSpeechVoiceBindingForDeletion(bindingId: number): Promise<void> {
  await sql`UPDATE speech_voice_bindings SET pending_delete = true WHERE speech_voice_binding_id = ${bindingId}`;
}

export async function loadPendingSpeechVoiceDeletions(
  credentialId: number,
  scope: OpenRouterModelScope["kind"],
): Promise<SpeechVoiceBindingRow[]> {
  const rows = await sql`
    SELECT * FROM speech_voice_bindings WHERE pending_delete
      AND ((${scope} = 'server' AND saved_config_id = ${credentialId})
        OR (${scope} = 'personal' AND user_saved_config_id = ${credentialId}))
  `;
  return speechVoiceBindingSchema.array().parse(rows);
}

export async function deleteSpeechVoiceBinding(bindingId: number, db: SQL = sql): Promise<void> {
  await db`DELETE FROM speech_voice_bindings WHERE speech_voice_binding_id = ${bindingId}`;
}

export async function loadActiveEndpoint(
  serverId: number,
  capability: "speech" | "transcription" | VoiceSourceMode,
  connectionId?: number,
): Promise<CustomEndpointRow | null> {
  try {
    const rows = await sql`
      SELECT
        ce.custom_endpoint_id,
        ce.connection_id,
        cec.server_id,
        cec.user_id,
        cec.label,
        cec.capability,
        cec.api_style,
        cec.endpoint_url,
        ce.model_name,
        ce.model_ref_id,
        ce.num_ctx,
        cec.requires_auth,
        cec.behavior,
        ce.extra_config,
        ce.has_tools,
        ce.sees_images,
        ce.sees_videos,
        ce.supports_structoutput,
        ce.strict_role_alternation,
        ce.supports_prefix_completion,
        ce.supports_assistant_prefill,
        ce.is_default,
        ce.created_at,
        ce.updated_at
      FROM custom_endpoints ce
      JOIN custom_endpoint_connections cec ON ce.connection_id = cec.connection_id
      LEFT JOIN server_speech_configs ssc ON ssc.server_id = cec.server_id
      WHERE cec.server_id = ${serverId}
        AND cec.capability = ${capability === "transcription" ? "transcription" : "speech"}
        AND cec.user_id IS NULL
        AND (
          (${connectionId ?? null}::int IS NOT NULL AND ce.connection_id = ${connectionId ?? null}::int)
          OR (
            ${connectionId ?? null}::int IS NULL
            AND (
              (${capability} IN ('transcription', 'speech') AND ce.is_default = true)
              OR (${capability} = 'design' AND ce.custom_endpoint_id = ssc.speech_design_endpoint_id)
              OR (${capability} = 'clone' AND ce.custom_endpoint_id = ssc.speech_clone_endpoint_id)
            )
          )
        )
      ORDER BY ce.updated_at DESC, ce.custom_endpoint_id DESC
      LIMIT 1
    `;
    if (!rows || rows.length === 0) return null;

    const parsed = customEndpointSchema.safeParse(rows[0]);
    if (!parsed.success) {
      log.warn(
        `SpeechRepository.loadActiveEndpoint: parse failed for ${capability} on server ${serverId}: ${parsed.error.message}`,
      );
      return null;
    }
    return parsed.data;
  } catch (error) {
    log.error(`SpeechRepository.loadActiveEndpoint: failed for server ${serverId}`, error);
    return null;
  }
}

export async function setSpeechEndpointSelection(
  serverId: number,
  endpointId: number | null,
  mode?: VoiceSourceMode,
): Promise<boolean> {
  try {
    const changed = await sql.begin(async (tx) => {
      const [server] = await tx`SELECT server_disc_id FROM servers WHERE server_id = ${serverId} FOR UPDATE`;
      if (!server) return null;
      let design = mode === "design";
      let clone = mode === "clone";
      if (endpointId !== null) {
        const [row] = await tx`
          SELECT cec.api_style, ce.extra_config
          FROM custom_endpoints ce
          JOIN custom_endpoint_connections cec USING (connection_id)
          WHERE ce.custom_endpoint_id = ${endpointId}
            AND cec.server_id = ${serverId} AND cec.user_id IS NULL AND cec.capability = 'speech'
          FOR UPDATE OF ce, cec
        `;
        const parsed = customEndpointSchema.pick({ api_style: true, extra_config: true }).safeParse(row);
        if (!parsed.success || (mode && !supportsSpeechMode(parsed.data, mode))) return null;
        design = supportsSpeechMode(parsed.data, "design");
        clone = supportsSpeechMode(parsed.data, "clone");
        if (!design && !clone) return null;
      } else if (!mode) {
        return null;
      }
      await tx`
        INSERT INTO server_speech_configs (server_id) VALUES (${serverId}) ON CONFLICT DO NOTHING
      `;
      const capabilities = [...(design ? ["speech_design"] : []), ...(clone ? ["speech_clone"] : [])];
      await tx`UPDATE server_model_configs SET subscription_capabilities =
        ARRAY(SELECT unnest(subscription_capabilities) EXCEPT SELECT unnest(${sql.array(capabilities, "text")}))
        WHERE server_id = ${serverId}`;
      await tx`
        UPDATE server_speech_configs
        SET speech_design_endpoint_id = CASE WHEN ${design} THEN ${endpointId} ELSE speech_design_endpoint_id END,
            speech_clone_endpoint_id = CASE WHEN ${clone} THEN ${endpointId} ELSE speech_clone_endpoint_id END,
            speech_design_model_id = CASE WHEN ${design} THEN NULL ELSE speech_design_model_id END,
            speech_clone_model_id = CASE WHEN ${clone} THEN NULL ELSE speech_clone_model_id END
        WHERE server_id = ${serverId}
      `;
      return server.server_disc_id as string;
    });
    if (changed) invalidateTomoriStateCache(changed);
    return changed !== null;
  } catch (error) {
    log.error("SpeechRepository.setSpeechEndpointSelection failed", error, { serverId });
    return false;
  }
}

export async function loadEndpointCredentials(
  serverId: number,
  providerName: string,
): Promise<EndpointCredentialRow | null> {
  try {
    const [row] = await sql`
      SELECT api_key, key_version FROM saved_provider_configs
      WHERE server_id = ${serverId}
        AND provider = ${providerName}
      LIMIT 1
    `;
    if (!row?.api_key) return null;
    return { api_key: row.api_key as Buffer, key_version: (row.key_version as number) ?? 1 };
  } catch (error) {
    log.error(`SpeechRepository.loadEndpointCredentials: failed for server ${serverId}`, error);
    return null;
  }
}

export async function loadVoiceSamples(serverId: number): Promise<VoiceSampleRow[]> {
  try {
    const rows = await sql`
      SELECT sample_id, name, file_path, ref_text, duration_ms, created_at
      FROM voice_samples
      WHERE server_id = ${serverId} AND file_path <> ''
      ORDER BY name, sample_id
    `;
    return rows as VoiceSampleRow[];
  } catch (error) {
    log.error(`SpeechRepository.loadVoiceSamples: failed for server ${serverId}`, error);
    return [];
  }
}

export async function saveZonosReference(
  serverId: number,
  sampleId: number,
  path: string,
  scope: string,
  data: Buffer,
): Promise<boolean> {
  if (/^https?:\/\//i.test(path)) {
    // Commit the cleanup marker before writing the object so a failed transaction cannot hide a cloud reference.
    await sql`UPDATE voice_samples SET has_zonos_references = TRUE
      WHERE server_id = ${serverId} AND sample_id = ${sampleId} AND file_path = ${path} AND NOT has_zonos_references`;
  }
  return sql.begin(async (tx) => {
    const [sample] =
      await tx`SELECT 1 FROM voice_samples WHERE server_id = ${serverId} AND sample_id = ${sampleId} AND file_path = ${path} FOR SHARE`;
    if (!sample) return false;
    await writeZonosReference(path, scope, data);
    return true;
  });
}

export interface ZonosSampleSpeaker {
  speaker_id: string;
  session_id: string;
  speaker_mode: "reference" | "embedding" | null;
}

export async function resolveZonosSampleSpeaker(
  serverId: number,
  sampleId: number,
  connectionId: number,
  endpointKey: string,
  expiredSpeaker: string | undefined,
  register: (path: string, sessionId: string, tx: SQL) => Promise<Omit<ZonosSampleSpeaker, "session_id">>,
): Promise<ZonosSampleSpeaker | null> {
  return sql.begin(async (tx) => {
    const [sample] = await tx`SELECT file_path FROM voice_samples
      WHERE server_id = ${serverId} AND sample_id = ${sampleId} AND file_path <> '' FOR SHARE`;
    if (!sample) return null;
    await tx`SELECT pg_advisory_xact_lock(${connectionId}::int, ${sampleId}::int)`;
    const [saved] = await tx<
      ZonosSampleSpeaker[]
    >`SELECT session_id, speaker_id, speaker_mode FROM zonos_sample_speakers
      WHERE sample_id = ${sampleId} AND connection_id = ${connectionId} AND endpoint_key = ${endpointKey}`;
    if (saved && saved.speaker_id !== expiredSpeaker) {
      return saved;
    }
    const sessionId = saved?.session_id ?? randomUUID();
    const speaker = await register(sample.file_path, sessionId, tx);
    await tx`INSERT INTO zonos_sample_speakers (sample_id, connection_id, endpoint_key, session_id, speaker_id, speaker_mode)
      VALUES (${sampleId}, ${connectionId}, ${endpointKey}, ${sessionId}, ${speaker.speaker_id}, ${speaker.speaker_mode})
      ON CONFLICT (sample_id, connection_id) DO UPDATE SET endpoint_key = EXCLUDED.endpoint_key,
        session_id = EXCLUDED.session_id, speaker_id = EXCLUDED.speaker_id, speaker_mode = EXCLUDED.speaker_mode`;
    return { ...speaker, session_id: sessionId };
  });
}

export async function loadVoiceSampleById(sampleId: number): Promise<VoiceSampleRow | null> {
  try {
    const rows = await sql`
      SELECT * FROM voice_samples WHERE sample_id = ${sampleId} LIMIT 1
    `;
    if (!rows || rows.length === 0) return null;
    const parsed = voiceSampleSchema.safeParse(rows[0]);
    return parsed.success ? parsed.data : null;
  } catch (error) {
    log.error(`SpeechRepository.loadVoiceSampleById: failed for sample ${sampleId}`, error);
    return null;
  }
}

// Placeholder rows reserve a sample_id before storage with an empty file_path, so callers must follow up with
// updateVoiceSamplePath.
export async function insertVoiceSample(
  serverId: number,
  name: string,
  refText: string | null,
  durationMs: number,
): Promise<number | null> {
  try {
    const [row] = await sql<[{ sample_id: number }]>`
      INSERT INTO voice_samples (server_id, name, file_path, ref_text, duration_ms)
      VALUES (${serverId}, ${name}, '', ${refText}, ${durationMs})
      RETURNING sample_id
    `;
    return row?.sample_id ?? null;
  } catch (error) {
    log.error(`SpeechRepository.insertVoiceSample: failed for server ${serverId}`, error);
    return null;
  }
}

export async function updateVoiceSamplePath(sampleId: number, filePath: string): Promise<void> {
  await sql`UPDATE voice_samples SET file_path = ${filePath} WHERE sample_id = ${sampleId}`;
}

export async function deleteVoiceSample(sampleId: number): Promise<boolean> {
  const { bindingIds, hasZonosReferences } = await sql.begin(async (tx) => {
    const [sample] = await tx<{ has_zonos_references: boolean }[]>`
      SELECT has_zonos_references FROM voice_samples WHERE sample_id = ${sampleId} FOR UPDATE
    `;
    const bindings = await tx<{ speech_voice_binding_id: number }[]>`
      SELECT speech_voice_binding_id FROM speech_voice_bindings WHERE sample_id = ${sampleId}
    `;
    await tx`DELETE FROM voice_samples WHERE sample_id = ${sampleId}`;
    return {
      bindingIds: bindings.map((binding) => binding.speech_voice_binding_id),
      hasZonosReferences: sample?.has_zonos_references ?? false,
    };
  });
  if (bindingIds.length)
    await cleanupElevenLabsVoiceBindings({ bindingIds }).catch((error: unknown) =>
      log.error("ElevenLabs sample cleanup failed", error, { metadata: { sampleId } }),
    );
  return hasZonosReferences;
}

export async function countPersonaVoiceSampleRefs(serverId: number, sampleId: number): Promise<number> {
  try {
    const [row] = await sql<[{ count: string }]>`
      SELECT COUNT(*) AS count
      FROM persona_voice_configs pvc
      JOIN personas p ON p.persona_id = pvc.persona_id
      WHERE p.server_id = ${serverId}
        AND pvc.speech_voice_sample_id = ${sampleId}
    `;
    return Number(row?.count ?? 0);
  } catch (error) {
    log.error(`SpeechRepository.countPersonaVoiceSampleRefs: failed for sample ${sampleId}`, error);
    return 0;
  }
}

async function clearPersonaVoiceSampleRefs(serverId: number, sampleId: number): Promise<void> {
  // Clear speech_voice_name alongside the deleted sample unless a non-whitespace design prompt remains (the POSIX class
  // matches JS .trim() and leaves NULL prompts NULL).
  await sql`
    UPDATE persona_voice_configs pvc
    SET speech_voice_sample_id = NULL,
        speech_voice_name = CASE
          WHEN pvc.speech_voice_design_prompt ~ '[^[:space:]]' THEN 'VoiceDesign'
          ELSE NULL
        END
    FROM personas p
    WHERE p.persona_id = pvc.persona_id
      AND p.server_id = ${serverId}
      AND pvc.speech_voice_sample_id = ${sampleId}
  `;
}

export interface VoiceSampleRemovalInput {
  serverId: number;
  // Guild id or the invoking user's id for a DM workspace, because tomoriStateCache is keyed by that id.
  serverDiscId: string;
  sampleId: number;
  filePath: string;
}

export interface VoiceSampleRemovalResult {
  storedFileRemoved: boolean;
}

// Test-injectable collaborators exist because Bun cannot unregister mock.module, so mocking SQL or cache would leak
// across tests.
export interface VoiceSampleRemovalDeps {
  clearRefs: typeof clearPersonaVoiceSampleRefs;
  deleteRow: typeof deleteVoiceSample;
  invalidateCache: typeof invalidateTomoriStateCache;
  deleteStoredFile: typeof deleteStoredVoiceSample;
}

const DEFAULT_REMOVAL_DEPS: VoiceSampleRemovalDeps = {
  clearRefs: clearPersonaVoiceSampleRefs,
  deleteRow: deleteVoiceSample,
  invalidateCache: invalidateTomoriStateCache,
  deleteStoredFile: deleteStoredVoiceSample,
};

// Cache invalidates after row deletion and before file cleanup so stale refs cannot be served, and cleanup errors
// only log because the row is already gone.
export async function removeVoiceSample(
  { serverId, serverDiscId, sampleId, filePath }: VoiceSampleRemovalInput,
  deps: VoiceSampleRemovalDeps = DEFAULT_REMOVAL_DEPS,
): Promise<VoiceSampleRemovalResult> {
  await deps.clearRefs(serverId, sampleId);
  const hasZonosReferences = await deps.deleteRow(sampleId);

  deps.invalidateCache(serverDiscId);

  try {
    return { storedFileRemoved: await deps.deleteStoredFile(filePath, hasZonosReferences) };
  } catch (error) {
    log.error(`SpeechRepository.removeVoiceSample: stored file cleanup failed for sample ${sampleId}`, error);
    return { storedFileRemoved: false };
  }
}
