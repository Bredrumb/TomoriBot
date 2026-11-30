-- Columns are nullable with no default so a NULL follows the provider's built-in defaults instead of a value frozen at migration time.

BEGIN;

SELECT add_column_if_not_exists('image_diffusion_models', 'supports_txt2img', 'BOOLEAN');
SELECT add_column_if_not_exists('image_diffusion_models', 'supports_img2img', 'BOOLEAN');
SELECT add_column_if_not_exists('image_diffusion_models', 'supports_inpaint', 'BOOLEAN');
SELECT add_column_if_not_exists('image_diffusion_models', 'supports_negative_prompt', 'BOOLEAN');

COMMIT;
