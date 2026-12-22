BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM speech_models WHERE script_markup IN ('paired-tags', 'emoji')) THEN
    RAISE EXCEPTION 'Remove OpenRouter speech registrations with paired-tag or emoji markup before downgrading';
  END IF;
  IF EXISTS (
    SELECT 1 FROM custom_endpoints e JOIN custom_endpoint_connections c USING (connection_id)
    WHERE e.extra_config->>'script_markup' = 'paired-tags' AND NOT e.extra_config @> '{"irodori_v5":true}'
      AND concat_ws(' ', e.model_name, c.label, c.endpoint_url) NOT ILIKE '%irodori%'
  ) THEN
    RAISE EXCEPTION 'Change non-Irodori paired-tag endpoints to a supported markup before downgrading';
  END IF;
END $$;

ALTER TABLE speech_models DROP CONSTRAINT IF EXISTS speech_models_script_markup_check;
ALTER TABLE speech_models ADD CONSTRAINT speech_models_script_markup_check
  CHECK (script_markup IN ('plain', 'bracket-tags'));

UPDATE custom_endpoints SET extra_config = jsonb_set(extra_config - 'irodori_v5', '{script_markup}', '"irodori-v5"')
WHERE extra_config->>'script_markup' = 'paired-tags';

COMMIT;
