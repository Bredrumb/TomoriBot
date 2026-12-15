BEGIN;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM speech_models m JOIN scoped_model_registrations r USING (speech_model_id)
    WHERE m.provider = 'openrouter' AND m.is_scoped_registration
  ) THEN RAISE EXCEPTION 'Remove scoped OpenRouter speech registrations before downgrading'; END IF;
END $$;

DROP TRIGGER IF EXISTS retire_scoped_speech_model ON scoped_model_registrations;
DROP FUNCTION IF EXISTS retire_scoped_speech_model();
DROP FUNCTION IF EXISTS delete_orphaned_speech_model(INT);
DELETE FROM speech_models WHERE provider = 'openrouter' AND is_scoped_registration;
DROP INDEX IF EXISTS speech_models_scoped_shape;
DROP INDEX IF EXISTS speech_models_seeded_codename;
ALTER TABLE speech_models DROP COLUMN IF EXISTS script_markup;
ALTER TABLE speech_models ADD CONSTRAINT speech_models_provider_codename_key UNIQUE (provider, codename);

COMMIT;
