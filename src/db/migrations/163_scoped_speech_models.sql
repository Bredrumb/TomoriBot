BEGIN;

ALTER TABLE speech_models ADD COLUMN IF NOT EXISTS script_markup TEXT CHECK (script_markup IN ('plain', 'bracket-tags'));
ALTER TABLE speech_models DROP CONSTRAINT IF EXISTS speech_models_provider_codename_key;
CREATE UNIQUE INDEX IF NOT EXISTS speech_models_seeded_codename
  ON speech_models (provider, codename) WHERE NOT is_scoped_registration;
CREATE UNIQUE INDEX IF NOT EXISTS speech_models_scoped_shape
  ON speech_models (provider, codename, voice_mode, COALESCE(script_markup, 'plain')) WHERE is_scoped_registration;

CREATE OR REPLACE FUNCTION delete_orphaned_speech_model(model_id INT) RETURNS VOID AS $$
BEGIN
  PERFORM 1 FROM speech_models
    WHERE speech_model_id = model_id AND provider = 'openrouter' AND is_scoped_registration FOR UPDATE;
  IF FOUND THEN
    DELETE FROM speech_models WHERE speech_model_id = model_id
      AND NOT EXISTS (SELECT 1 FROM scoped_model_registrations WHERE speech_model_id = model_id);
  END IF;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION retire_scoped_speech_model() RETURNS TRIGGER AS $$
BEGIN
  PERFORM delete_orphaned_speech_model(OLD.speech_model_id);
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS retire_scoped_speech_model ON scoped_model_registrations;
CREATE TRIGGER retire_scoped_speech_model AFTER DELETE ON scoped_model_registrations
  FOR EACH ROW WHEN (OLD.speech_model_id IS NOT NULL) EXECUTE FUNCTION retire_scoped_speech_model();

COMMIT;
