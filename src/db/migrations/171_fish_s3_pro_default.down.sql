-- Revert the catalogue rows with this file, otherwise the next boot reseeds the models it deletes.
BEGIN;

INSERT INTO speech_models (provider, codename, voice_mode, is_default) VALUES
  ('openrouter', 'fish-audio/s2.1-pro', 'clone', true),
  ('openrouter', 'fish-audio/s2.1-pro-free:free', 'clone', false)
ON CONFLICT (provider, codename) WHERE NOT is_scoped_registration DO UPDATE SET is_default = EXCLUDED.is_default;

DO $$
DECLARE move RECORD;
BEGIN
  FOR move IN
    SELECT outgoing.speech_model_id AS old_id, previous.speech_model_id AS new_id
    FROM (VALUES
      ('fish-audio/s3-pro', 'fish-audio/s2.1-pro'),
      ('fish-audio/s3-pro:free', 'fish-audio/s2.1-pro-free:free')
    ) AS codenames(old_codename, new_codename)
    JOIN speech_models outgoing ON outgoing.provider = 'openrouter' AND outgoing.codename = codenames.old_codename
      AND NOT outgoing.is_scoped_registration
    JOIN speech_models previous ON previous.provider = 'openrouter' AND previous.codename = codenames.new_codename
      AND NOT previous.is_scoped_registration
  LOOP
    UPDATE server_speech_configs SET speech_clone_model_id = move.new_id WHERE speech_clone_model_id = move.old_id;
    UPDATE user_saved_provider_configs SET speech_clone_model_id = move.new_id WHERE speech_clone_model_id = move.old_id;
  END LOOP;
END $$;

DELETE FROM speech_models WHERE provider = 'openrouter' AND NOT is_scoped_registration
  AND codename IN ('fish-audio/s3-pro', 'fish-audio/s3-pro:free');

COMMIT;
