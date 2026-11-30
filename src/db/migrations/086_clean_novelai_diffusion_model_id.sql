-- A NovelAI ID moves into an empty nai_diffusion_model_id only, so an existing NAI model is never overwritten.
UPDATE server_novelai_imagegen_configs snc
SET nai_diffusion_model_id = smc.diffusion_model_id
FROM server_model_configs smc
JOIN image_diffusion_models idm ON idm.diffusion_model_id = smc.diffusion_model_id
WHERE snc.server_id = smc.server_id
  AND idm.provider = 'novelai'
  AND snc.nai_diffusion_model_id IS NULL;

UPDATE server_model_configs smc
SET diffusion_model_id = NULL
FROM image_diffusion_models idm
WHERE smc.diffusion_model_id = idm.diffusion_model_id
  AND idm.provider = 'novelai';

UPDATE saved_provider_configs
SET nai_diffusion_model_id = COALESCE(nai_diffusion_model_id, diffusion_model_id),
    diffusion_model_id = NULL
WHERE provider = 'novelai'
  AND diffusion_model_id IS NOT NULL;

UPDATE user_saved_provider_configs
SET nai_diffusion_model_id = COALESCE(nai_diffusion_model_id, diffusion_model_id),
    diffusion_model_id = NULL
WHERE provider = 'novelai'
  AND diffusion_model_id IS NOT NULL;
