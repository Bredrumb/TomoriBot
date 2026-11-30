-- The columns return without their data, so this only lets the previous code version start.
ALTER TABLE saved_provider_configs ADD COLUMN IF NOT EXISTS custom_endpoint_url TEXT;
ALTER TABLE saved_provider_configs ADD COLUMN IF NOT EXISTS custom_model_name TEXT;
ALTER TABLE saved_provider_configs ADD COLUMN IF NOT EXISTS custom_num_ctx INT;
ALTER TABLE saved_provider_configs ADD COLUMN IF NOT EXISTS fallback_llm_ids JSONB DEFAULT '[]'::JSONB;
ALTER TABLE saved_provider_configs ADD COLUMN IF NOT EXISTS channel_llm_overrides JSONB DEFAULT '[]'::JSONB;
ALTER TABLE saved_provider_configs ADD COLUMN IF NOT EXISTS persona_llm_overrides JSONB DEFAULT '[]'::JSONB;

ALTER TABLE user_saved_provider_configs ADD COLUMN IF NOT EXISTS custom_endpoint_url TEXT;
ALTER TABLE user_saved_provider_configs ADD COLUMN IF NOT EXISTS custom_model_name TEXT;
ALTER TABLE user_saved_provider_configs ADD COLUMN IF NOT EXISTS custom_num_ctx INT;
ALTER TABLE user_saved_provider_configs ADD COLUMN IF NOT EXISTS fallback_llm_ids JSONB DEFAULT '[]'::JSONB;
