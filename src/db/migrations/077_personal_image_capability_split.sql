UPDATE user_saved_provider_configs
SET assigned_capabilities = array_append(assigned_capabilities, 'image_nai')
WHERE nai_diffusion_model_id IS NOT NULL
  AND 'image' = ANY(assigned_capabilities)
  AND NOT ('image_nai' = ANY(assigned_capabilities));

-- Only providers that actively enabled image gain image_nai, so inactive routing does not change.
UPDATE user_saved_provider_configs
SET enabled_capabilities = array_append(enabled_capabilities, 'image_nai')
WHERE nai_diffusion_model_id IS NOT NULL
  AND 'image' = ANY(enabled_capabilities)
  AND NOT ('image_nai' = ANY(enabled_capabilities));
