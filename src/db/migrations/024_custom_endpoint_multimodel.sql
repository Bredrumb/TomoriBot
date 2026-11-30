-- The index swap is safe because the new unique key only adds model_name, so existing rows already satisfy it.

ALTER TABLE custom_endpoints ADD COLUMN IF NOT EXISTS model_ref_id INT;

-- LIMIT 1 is safe because each custom provider and capability has exactly one synthetic model before this migration.
UPDATE custom_endpoints e
SET model_ref_id = (
  SELECT l.llm_id FROM llms l
  WHERE l.llm_provider = (
    CASE WHEN e.server_id IS NOT NULL
      THEN 'custom:s' || e.server_id || ':' || e.label
      ELSE 'custom:u' || e.user_id || ':' || e.label
    END
  )
  LIMIT 1
)
WHERE e.capability = 'text' AND e.model_ref_id IS NULL;

UPDATE custom_endpoints e
SET model_ref_id = (
  SELECT m.embedding_model_id FROM embedding_models m
  WHERE m.provider = (
    CASE WHEN e.server_id IS NOT NULL
      THEN 'custom:s' || e.server_id || ':' || e.label
      ELSE 'custom:u' || e.user_id || ':' || e.label
    END
  )
  LIMIT 1
)
WHERE e.capability = 'embedding' AND e.model_ref_id IS NULL;

UPDATE custom_endpoints e
SET model_ref_id = (
  SELECT m.diffusion_model_id FROM image_diffusion_models m
  WHERE m.provider = (
    CASE WHEN e.server_id IS NOT NULL
      THEN 'custom:s' || e.server_id || ':' || e.label
      ELSE 'custom:u' || e.user_id || ':' || e.label
    END
  )
  LIMIT 1
)
WHERE e.capability = 'image' AND e.model_ref_id IS NULL;

UPDATE custom_endpoints e
SET model_ref_id = (
  SELECT m.video_model_id FROM video_generation_models m
  WHERE m.provider = (
    CASE WHEN e.server_id IS NOT NULL
      THEN 'custom:s' || e.server_id || ':' || e.label
      ELSE 'custom:u' || e.user_id || ':' || e.label
    END
  )
  LIMIT 1
)
WHERE e.capability = 'video' AND e.model_ref_id IS NULL;

-- COALESCE maps NULL model_name to '' so unnamed rows still collide with each other.
DROP INDEX IF EXISTS idx_custom_endpoints_server_label_capability_unique;
DROP INDEX IF EXISTS idx_custom_endpoints_user_label_capability_unique;

CREATE UNIQUE INDEX IF NOT EXISTS idx_custom_endpoints_server_label_capability_model_unique
  ON custom_endpoints(server_id, label, capability, COALESCE(model_name, ''))
  WHERE user_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_custom_endpoints_user_label_capability_model_unique
  ON custom_endpoints(user_id, label, capability, COALESCE(model_name, ''))
  WHERE server_id IS NULL;
