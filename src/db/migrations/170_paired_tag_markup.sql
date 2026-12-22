BEGIN;

UPDATE custom_endpoints SET extra_config = extra_config || '{"script_markup":"paired-tags","irodori_v5":true}'::jsonb
WHERE extra_config->>'script_markup' = 'irodori-v5';

ALTER TABLE speech_models DROP CONSTRAINT IF EXISTS speech_models_script_markup_check;
ALTER TABLE speech_models ADD CONSTRAINT speech_models_script_markup_check
  CHECK (script_markup IN ('plain', 'bracket-tags', 'paired-tags', 'emoji'));

COMMIT;
