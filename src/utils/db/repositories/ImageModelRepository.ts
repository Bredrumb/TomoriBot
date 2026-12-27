import type { SQL, TransactionSQL } from "bun";
import { customEndpointSchema } from "@/types/db/schema";
import { sql, withTransientDbRetry } from "@/utils/db/client";
import type { OpenRouterModelScope } from "@/utils/db/repositories/LlmModelRepository";
import { readImageEndpointSupports, type ImageEndpointSupports } from "@/utils/provider/customImageEndpointSupport";
import { findProviderOption } from "@/utils/provider/providerOptionRegistry";

interface ImageModelRef {
  provider: string;
  modelId: number;
}

interface ImageModelSnapshot extends ImageModelRef {
  enabled: boolean;
  isExplicitDefault: boolean | null;
}

interface ImageModelPreference extends ImageModelRef {
  enabled: boolean;
  purpose: string | null;
  isExplicitDefault: boolean;
  customSupports?: ImageEndpointSupports;
}

const endpointModes = customEndpointSchema.pick({ api_style: true, extra_config: true });

function ownerColumns(scope: OpenRouterModelScope) {
  return scope.kind === "server"
    ? { table: "saved_provider_configs", configId: "saved_config_id", ownerId: "server_id" }
    : { table: "user_saved_provider_configs", configId: "user_saved_config_id", ownerId: "user_id" };
}

function modelKey({ provider, modelId }: ImageModelRef): string {
  return `${provider}:${modelId}`;
}

async function lockAndCheckPreferences(
  tx: TransactionSQL,
  scope: OpenRouterModelScope,
  expected?: readonly ImageModelSnapshot[],
): Promise<boolean> {
  const { table, configId, ownerId } = ownerColumns(scope);
  await tx`
    SELECT ${tx(configId)} FROM ${tx(table)}
    WHERE ${tx(ownerId)} = ${scope.ownerId} ORDER BY ${tx(configId)} FOR UPDATE
  `;
  if (!expected) return true;
  const current = await tx<Array<ImageModelRef & { isExplicitDefault: boolean }>>`
    SELECT c.provider, p.diffusion_model_id AS "modelId", p.is_default AS "isExplicitDefault"
    FROM ${tx(table)} c JOIN image_model_preferences p USING (${tx(configId)})
    WHERE c.${tx(ownerId)} = ${scope.ownerId} AND p.enabled
  `;
  const enabled = new Map(current.map((model) => [modelKey(model), model.isExplicitDefault]));
  return expected.every((model) => {
    const pinned = enabled.get(modelKey(model));
    return (
      (pinned !== undefined) === model.enabled &&
      (model.isExplicitDefault === null || model.isExplicitDefault === (pinned ?? false))
    );
  });
}

async function savePreferences(
  tx: SQL | TransactionSQL,
  scope: OpenRouterModelScope,
  models: readonly ImageModelRef[],
  purpose: string | null,
  preserveExistingEnabled = false,
): Promise<void> {
  const { table, configId, ownerId } = ownerColumns(scope);
  const selected = models.map(({ provider, modelId }, index) => ({
    provider,
    catalog: findProviderOption(provider)?.catalogProvider ?? provider,
    model_id: modelId,
    ordinal: index + 1,
  }));
  const result = await tx`
    WITH latest AS (
      SELECT COALESCE(MAX(p.enabled_order), 0) AS last_order
      FROM ${tx(table)} c JOIN image_model_preferences p USING (${tx(configId)})
      WHERE c.${tx(ownerId)} = ${scope.ownerId}
    )
    INSERT INTO image_model_preferences (
      ${tx(configId)}, diffusion_model_id, scoped_model_registration_id, custom_endpoint_id, enabled, purpose, enabled_order
    )
    SELECT c.${tx(configId)}, m.diffusion_model_id, r.scoped_model_registration_id, e.custom_endpoint_id,
      ${purpose === null}, ${purpose}, CASE WHEN ${purpose === null} THEN latest.last_order + choice.ordinal END
    FROM jsonb_to_recordset(${JSON.stringify(selected)}::text::jsonb) choice(provider text, catalog text, model_id int, ordinal int)
    CROSS JOIN latest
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
      enabled = image_model_preferences.enabled OR (EXCLUDED.enabled AND ${!preserveExistingEnabled}),
      enabled_order = CASE WHEN EXCLUDED.enabled AND ${!preserveExistingEnabled} AND NOT image_model_preferences.enabled
        THEN EXCLUDED.enabled_order ELSE image_model_preferences.enabled_order END
  `;
  if (result.count !== models.length) throw new Error("An image model is no longer registered in this scope");
}

export const imageModelRepo = {
  async list(scope: OpenRouterModelScope): Promise<ImageModelPreference[]> {
    const { table, configId, ownerId } = ownerColumns(scope);
    const rows = await withTransientDbRetry(
      () => sql<Array<ImageModelPreference & { api_style: string | null; extra_config: unknown }>>`
        SELECT c.provider, p.diffusion_model_id AS "modelId", p.enabled, p.purpose, p.is_default AS "isExplicitDefault",
          conn.api_style, jsonb_build_object('workflow_supports', e.extra_config->'workflow_supports',
            'image_modes', e.extra_config->'image_modes') AS extra_config
        FROM ${sql(table)} c JOIN image_model_preferences p USING (${sql(configId)})
        LEFT JOIN custom_endpoints e ON e.custom_endpoint_id = p.custom_endpoint_id
        LEFT JOIN custom_endpoint_connections conn ON conn.connection_id = e.connection_id
        WHERE c.${sql(ownerId)} = ${scope.ownerId}
        ORDER BY p.is_default DESC, p.enabled_order DESC NULLS LAST, c.provider, p.diffusion_model_id
      `,
      "list image model preferences",
    );
    return rows.map(({ api_style, extra_config, ...preference }) => {
      if (api_style)
        preference.customSupports = readImageEndpointSupports(endpointModes.parse({ api_style, extra_config }));
      return preference;
    });
  },

  async setPurpose(scope: OpenRouterModelScope, model: ImageModelRef, purpose: string, db: SQL = sql): Promise<void> {
    await savePreferences(db, scope, [model], purpose);
  },

  async enableDefault(scope: OpenRouterModelScope, model: ImageModelRef): Promise<void> {
    await sql.begin(async (tx) => {
      await lockAndCheckPreferences(tx, scope);
      await savePreferences(tx, scope, [model], null, true);
    });
  },

  async setDefault(
    scope: OpenRouterModelScope,
    model: ImageModelRef | null,
    expected: readonly ImageModelSnapshot[],
  ): Promise<boolean> {
    const { table, configId, ownerId } = ownerColumns(scope);
    return sql.begin(async (tx) => {
      if (!(await lockAndCheckPreferences(tx, scope, expected))) return false;
      await tx`
        UPDATE image_model_preferences p SET is_default = false
        FROM ${tx(table)} c
        WHERE p.${tx(configId)} = c.${tx(configId)} AND c.${tx(ownerId)} = ${scope.ownerId} AND p.is_default
      `;
      if (!model) return true;
      const [saved] = await tx<Array<{ custom_endpoint_id: number | null }>>`
        UPDATE image_model_preferences p SET is_default = true
        FROM ${tx(table)} c, image_diffusion_models m
        WHERE p.${tx(configId)} = c.${tx(configId)} AND c.${tx(ownerId)} = ${scope.ownerId}
          AND c.provider = ${model.provider} AND p.diffusion_model_id = ${model.modelId} AND p.enabled
          AND m.diffusion_model_id = p.diffusion_model_id AND NOT m.is_deprecated
          AND m.supports_txt2img IS DISTINCT FROM false
        RETURNING p.custom_endpoint_id
      `;
      if (!saved) throw new Error("The default image model must be enabled in this scope");
      if (saved.custom_endpoint_id) {
        const [endpoint] = await tx`
          SELECT conn.api_style, e.extra_config FROM custom_endpoints e
          JOIN custom_endpoint_connections conn USING (connection_id)
          WHERE e.custom_endpoint_id = ${saved.custom_endpoint_id} AND e.model_ref_id = ${model.modelId}
        `;
        if (!readImageEndpointSupports(endpointModes.parse(endpoint)).txt2img)
          throw new Error("The default image model must support text-to-image generation");
      }
      return true;
    });
  },

  async setEnabled(
    scope: OpenRouterModelScope,
    selections: readonly ImageModelRef[],
    page?: readonly ImageModelSnapshot[],
  ): Promise<boolean> {
    const selected = new Map(selections.map((model) => [modelKey(model), model]));
    const visible = page?.map(modelKey);
    if (visible && selections.some((model) => !visible.includes(modelKey(model)))) {
      throw new Error("Image selection is outside the displayed page");
    }
    const { table, configId, ownerId } = ownerColumns(scope);
    return sql.begin(async (tx) => {
      if (!(await lockAndCheckPreferences(tx, scope, page))) return false;
      await tx`
        UPDATE image_model_preferences p SET enabled = false, is_default = false, enabled_order = NULL
        FROM ${tx(table)} c
        WHERE p.${tx(configId)} = c.${tx(configId)} AND c.${tx(ownerId)} = ${scope.ownerId} AND p.enabled
        ${visible ? tx`AND (c.provider || ':' || p.diffusion_model_id) = ANY(${tx.array(visible, "text")})` : tx``}
        ${selected.size ? tx`AND (c.provider || ':' || p.diffusion_model_id) <> ALL(${tx.array([...selected.keys()], "text")})` : tx``}
      `;
      if (selected.size) await savePreferences(tx, scope, [...selected.values()], null);
      return true;
    });
  },
};
