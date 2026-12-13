CREATE TABLE IF NOT EXISTS image_model_preferences (
  saved_config_id INT REFERENCES saved_provider_configs(saved_config_id) ON DELETE CASCADE,
  user_saved_config_id INT REFERENCES user_saved_provider_configs(user_saved_config_id) ON DELETE CASCADE,
  diffusion_model_id INT NOT NULL REFERENCES image_diffusion_models(diffusion_model_id) ON DELETE CASCADE,
  scoped_model_registration_id INT REFERENCES scoped_model_registrations(scoped_model_registration_id) ON DELETE CASCADE,
  custom_endpoint_id INT REFERENCES custom_endpoints(custom_endpoint_id) ON DELETE CASCADE,
  purpose TEXT CHECK (char_length(btrim(purpose)) BETWEEN 1 AND 160),
  enabled BOOLEAN NOT NULL DEFAULT false,
  CHECK (num_nonnulls(saved_config_id, user_saved_config_id) = 1),
  UNIQUE (saved_config_id, diffusion_model_id),
  UNIQUE (user_saved_config_id, diffusion_model_id)
);

CREATE INDEX IF NOT EXISTS idx_image_model_preferences_model ON image_model_preferences(diffusion_model_id);

WITH active AS (
  SELECT s.server_id, NULL::int AS user_id, s.saved_config_id, NULL::int AS user_saved_config_id, m.diffusion_model_id
  FROM server_model_configs config
  JOIN image_diffusion_models m ON m.diffusion_model_id = config.diffusion_model_id
  JOIN saved_provider_configs s ON s.server_id = config.server_id AND s.provider = CASE
    WHEN m.provider = 'openrouter' AND (to_jsonb(config)->'subscription_capabilities') ? 'image' THEN 'supporter'
    ELSE m.provider END
  UNION ALL
  SELECT s.server_id, NULL, s.saved_config_id, NULL, config.nai_diffusion_model_id
  FROM server_novelai_imagegen_configs config
  JOIN saved_provider_configs s ON s.server_id = config.server_id AND s.provider = 'novelai'
  JOIN image_diffusion_models m ON m.diffusion_model_id = config.nai_diffusion_model_id AND m.provider = 'novelai'
  UNION ALL
  SELECT NULL, u.user_id, NULL, u.user_saved_config_id, choices.model_id
  FROM user_saved_provider_configs u
  CROSS JOIN LATERAL (VALUES ('image', u.diffusion_model_id), ('image_nai', u.nai_diffusion_model_id))
    choices(capability, model_id)
  WHERE choices.capability = ANY(u.enabled_capabilities)
)
INSERT INTO image_model_preferences (
  saved_config_id, user_saved_config_id, diffusion_model_id, scoped_model_registration_id, custom_endpoint_id, enabled
)
SELECT a.saved_config_id, a.user_saved_config_id, m.diffusion_model_id, r.scoped_model_registration_id,
  e.custom_endpoint_id, true
FROM active a
JOIN image_diffusion_models m USING (diffusion_model_id)
LEFT JOIN scoped_model_registrations r ON r.diffusion_model_id = m.diffusion_model_id
  AND (r.server_id = a.server_id OR r.user_id = a.user_id)
LEFT JOIN custom_endpoint_connections conn ON m.provider = 'custom:' || conn.connection_id
  AND conn.capability = 'image' AND (conn.server_id = a.server_id OR conn.user_id = a.user_id)
LEFT JOIN custom_endpoints e ON e.connection_id = conn.connection_id AND e.model_ref_id = m.diffusion_model_id
WHERE NOT m.is_deprecated
  AND (NOT m.is_scoped_registration OR r.scoped_model_registration_id IS NOT NULL)
  AND (m.provider NOT LIKE 'custom:%' OR e.custom_endpoint_id IS NOT NULL)
ON CONFLICT DO NOTHING;
