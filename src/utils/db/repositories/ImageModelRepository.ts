import type { SQL, TransactionSQL } from "bun";
import { sql, withTransientDbRetry } from "@/utils/db/client";
import type { OpenRouterModelScope } from "@/utils/db/repositories/LlmModelRepository";
import { findProviderOption } from "@/utils/provider/providerOptionRegistry";

interface ImageModelRef {
  provider: string;
  modelId: number;
}

interface ImageModelPreference extends ImageModelRef {
  enabled: boolean;
  purpose: string | null;
}

function ownerColumns(scope: OpenRouterModelScope) {
  return scope.kind === "server"
    ? { table: "saved_provider_configs", configId: "saved_config_id", ownerId: "server_id" }
    : { table: "user_saved_provider_configs", configId: "user_saved_config_id", ownerId: "user_id" };
}

async function savePreferences(
  tx: SQL | TransactionSQL,
  scope: OpenRouterModelScope,
  models: readonly ImageModelRef[],
  purpose: string | null,
  preserveExistingEnabled = false,
): Promise<void> {
  const { table, configId, ownerId } = ownerColumns(scope);
  const selected = models.map(({ provider, modelId }) => ({
    provider,
    catalog: findProviderOption(provider)?.catalogProvider ?? provider,
    model_id: modelId,
  }));
  const result = await tx`
    INSERT INTO image_model_preferences (
      ${tx(configId)}, diffusion_model_id, scoped_model_registration_id, custom_endpoint_id, enabled, purpose
    )
    SELECT c.${tx(configId)}, m.diffusion_model_id, r.scoped_model_registration_id, e.custom_endpoint_id,
      ${purpose === null}, ${purpose}
    FROM jsonb_to_recordset(${JSON.stringify(selected)}::text::jsonb) choice(provider text, catalog text, model_id int)
    JOIN ${tx(table)} c ON c.provider = choice.provider AND c.${tx(ownerId)} = ${scope.ownerId}
    JOIN image_diffusion_models m ON m.provider = choice.catalog AND m.diffusion_model_id = choice.model_id
    LEFT JOIN scoped_model_registrations r
      ON r.diffusion_model_id = m.diffusion_model_id AND r.${tx(ownerId)} = c.${tx(ownerId)}
    LEFT JOIN custom_endpoint_connections conn ON m.provider = 'custom:' || conn.connection_id
      AND conn.capability = 'image' AND conn.${tx(ownerId)} = c.${tx(ownerId)}
    LEFT JOIN custom_endpoints e ON e.connection_id = conn.connection_id AND e.model_ref_id = m.diffusion_model_id
    WHERE NOT m.is_deprecated
      AND (NOT m.is_scoped_registration OR r.scoped_model_registration_id IS NOT NULL)
      AND (m.provider NOT LIKE 'custom:%' OR e.custom_endpoint_id IS NOT NULL)
    ON CONFLICT (${tx(configId)}, diffusion_model_id) DO UPDATE SET
      purpose = COALESCE(EXCLUDED.purpose, image_model_preferences.purpose),
      enabled = image_model_preferences.enabled OR (EXCLUDED.enabled AND ${!preserveExistingEnabled})
  `;
  if (result.count !== models.length) throw new Error("An image model is no longer registered in this scope");
}

export const imageModelRepo = {
  async list(scope: OpenRouterModelScope): Promise<ImageModelPreference[]> {
    const { table, configId, ownerId } = ownerColumns(scope);
    return withTransientDbRetry(
      () => sql<ImageModelPreference[]>`
        SELECT c.provider, p.diffusion_model_id AS "modelId", p.enabled, p.purpose
        FROM ${sql(table)} c JOIN image_model_preferences p USING (${sql(configId)})
        WHERE c.${sql(ownerId)} = ${scope.ownerId}
        ORDER BY c.provider, p.diffusion_model_id
      `,
      "list image model preferences",
    );
  },

  async setPurpose(scope: OpenRouterModelScope, model: ImageModelRef, purpose: string): Promise<void> {
    await savePreferences(sql, scope, [model], purpose);
  },

  async enableDefault(scope: OpenRouterModelScope, model: ImageModelRef): Promise<void> {
    await savePreferences(sql, scope, [model], null, true);
  },

  async setEnabled(
    scope: OpenRouterModelScope,
    selections: readonly ImageModelRef[],
    page?: readonly ImageModelRef[],
  ): Promise<void> {
    const key = ({ provider, modelId }: ImageModelRef) => `${provider}:${modelId}`;
    const selected = new Map(selections.map((model) => [key(model), model]));
    const visible = page?.map(key);
    if (visible && selections.some((model) => !visible.includes(key(model)))) {
      throw new Error("Image selection is outside the displayed page");
    }
    const { table, configId, ownerId } = ownerColumns(scope);
    await sql.begin(async (tx) => {
      await tx`
        SELECT ${tx(configId)} FROM ${tx(table)}
        WHERE ${tx(ownerId)} = ${scope.ownerId} ORDER BY ${tx(configId)} FOR UPDATE
      `;
      await tx`
        UPDATE image_model_preferences p SET enabled = false
        FROM ${tx(table)} c
        WHERE p.${tx(configId)} = c.${tx(configId)} AND c.${tx(ownerId)} = ${scope.ownerId} AND p.enabled
        ${visible ? tx`AND (c.provider || ':' || p.diffusion_model_id) = ANY(${tx.array(visible, "text")})` : tx``}
      `;
      if (selected.size) await savePreferences(tx, scope, [...selected.values()], null);
    });
  },
};
