CREATE TABLE IF NOT EXISTS server_model_configs (
  server_id                            INT         PRIMARY KEY REFERENCES servers(server_id) ON DELETE CASCADE,

  llm_id                               INT         REFERENCES llms(llm_id) ON DELETE SET NULL,
  embedding_model_id                   INT         REFERENCES embedding_models(embedding_model_id) ON DELETE SET NULL,
  diffusion_model_id                   INT         REFERENCES image_diffusion_models(diffusion_model_id) ON DELETE SET NULL,
  video_model_id                       INT         REFERENCES video_generation_models(video_model_id) ON DELETE SET NULL,
  vision_llm_id                        INT         REFERENCES llms(llm_id) ON DELETE SET NULL,

  api_key                              BYTEA,
  key_version                          INT         NOT NULL DEFAULT 1,
  llm_temperature                      REAL        NOT NULL DEFAULT 1.0,
  thinking_level                       TEXT        NOT NULL DEFAULT 'auto',
  llm_disabled_params                  TEXT[]      NOT NULL DEFAULT '{}',

  custom_endpoint_url                  TEXT,
  custom_model_name                    TEXT,
  custom_num_ctx                       INT,
  fallback_llm_ids                     JSONB       NOT NULL DEFAULT '[]'::JSONB,

  other_model_codename                 TEXT,
  other_model_capabilities             JSONB,
  other_model_capabilities_fetched_at  TIMESTAMPTZ,

  hide_respond_embed                   BOOLEAN     NOT NULL DEFAULT false,

  created_at                           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS update_server_model_configs_timestamp ON server_model_configs;
CREATE TRIGGER update_server_model_configs_timestamp
  BEFORE UPDATE ON server_model_configs
  FOR EACH ROW EXECUTE FUNCTION update_timestamp();

-- Per-persona rows have no server_id, so only server-scoped rows are copied.
INSERT INTO server_model_configs (
  server_id,
  llm_id,
  embedding_model_id,
  diffusion_model_id,
  video_model_id,
  vision_llm_id,
  api_key,
  key_version,
  llm_temperature,
  thinking_level,
  llm_disabled_params,
  custom_endpoint_url,
  custom_model_name,
  custom_num_ctx,
  fallback_llm_ids,
  other_model_codename,
  other_model_capabilities,
  other_model_capabilities_fetched_at,
  hide_respond_embed
)
SELECT
  server_id,
  llm_id,
  embedding_model_id,
  diffusion_model_id,
  video_model_id,
  vision_llm_id,
  api_key,
  COALESCE(key_version, 1),
  COALESCE(llm_temperature, 1.0),
  COALESCE(thinking_level, 'auto'),
  COALESCE(llm_disabled_params, '{}'),
  custom_endpoint_url,
  custom_model_name,
  custom_num_ctx,
  COALESCE(fallback_llm_ids, '[]'::JSONB),
  other_model_codename,
  other_model_capabilities,
  other_model_capabilities_fetched_at,
  COALESCE(hide_respond_embed, false)
FROM tomori_configs
WHERE server_id IS NOT NULL
ON CONFLICT (server_id) DO NOTHING;
