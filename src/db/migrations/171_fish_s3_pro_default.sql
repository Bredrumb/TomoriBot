BEGIN;

INSERT INTO speech_models (provider, codename, voice_mode, is_default) VALUES
  ('openrouter', 'fish-audio/s3-pro', 'clone', true),
  ('openrouter', 'fish-audio/s3-pro:free', 'clone', false)
ON CONFLICT (provider, codename) WHERE NOT is_scoped_registration DO NOTHING;

UPDATE speech_models SET is_default = false
WHERE provider = 'openrouter' AND codename = 'fish-audio/s2.1-pro' AND NOT is_scoped_registration;

DO $$
DECLARE move RECORD;
BEGIN
  FOR move IN
    SELECT outgoing.speech_model_id AS old_id, seeded.speech_model_id AS new_id, outgoing.is_scoped_registration
    FROM (VALUES
      ('fish-audio/s2.1-pro', 'fish-audio/s3-pro'),
      ('fish-audio/s2.1-pro-free:free', 'fish-audio/s3-pro:free'),
      ('fish-audio/s3-pro', 'fish-audio/s3-pro'),
      ('fish-audio/s3-pro:free', 'fish-audio/s3-pro:free')
    ) AS codenames(old_codename, new_codename)
    JOIN speech_models outgoing ON outgoing.provider = 'openrouter' AND outgoing.codename = codenames.old_codename
    JOIN speech_models seeded ON seeded.provider = 'openrouter' AND seeded.codename = codenames.new_codename
      AND NOT seeded.is_scoped_registration
    WHERE outgoing.speech_model_id <> seeded.speech_model_id
  LOOP
    UPDATE server_speech_configs SET speech_clone_model_id = move.new_id WHERE speech_clone_model_id = move.old_id;
    UPDATE user_saved_provider_configs SET speech_clone_model_id = move.new_id WHERE speech_clone_model_id = move.old_id;
    -- Each deletion validates the owner's other slot, so its registration must still exist until that slot moves.
    IF move.is_scoped_registration THEN
      DELETE FROM scoped_model_registrations WHERE speech_model_id = move.old_id;
    END IF;
  END LOOP;
END $$;

COMMIT;
