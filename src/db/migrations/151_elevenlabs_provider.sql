-- schema.sql applies the checks, binding columns, and trigger bodies below before the model seed, so every schema
-- statement here stays idempotent.

SELECT add_column_if_not_exists('speech_voice_bindings', 'sample_id', 'INT REFERENCES voice_samples(sample_id) ON DELETE SET NULL');
SELECT add_column_if_not_exists('speech_voice_bindings', 'delete_on_retire', 'BOOLEAN NOT NULL', 'true');

ALTER TABLE speech_voice_bindings DROP CONSTRAINT IF EXISTS speech_voice_bindings_transport_check;
ALTER TABLE speech_voice_bindings ADD CONSTRAINT speech_voice_bindings_transport_check
  CHECK (transport IN ('google', 'vertex', 'elevenlabs'));
ALTER TABLE speech_voice_bindings DROP CONSTRAINT IF EXISTS speech_voice_bindings_source_check;
ALTER TABLE speech_voice_bindings ADD CONSTRAINT speech_voice_bindings_source_check CHECK (
  (transport = 'elevenlabs' AND persona_id IS NULL AND (sample_id IS NOT NULL OR pending_delete))
  OR (transport <> 'elevenlabs' AND sample_id IS NULL AND delete_on_retire)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_speech_voice_binding_sample
  ON speech_voice_bindings(sample_id, COALESCE(saved_config_id, 0), COALESCE(user_saved_config_id, 0), credential_revision)
  WHERE transport = 'elevenlabs' AND NOT pending_delete;

DO $$
DECLARE legacy_check RECORD;
BEGIN
  FOR legacy_check IN SELECT conname FROM pg_constraint
    WHERE conrelid = 'speech_models'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%provider%' AND pg_get_constraintdef(oid) NOT LIKE '%elevenlabs%'
  LOOP
    EXECUTE format('ALTER TABLE speech_models DROP CONSTRAINT %I', legacy_check.conname);
  END LOOP;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conrelid = 'speech_models'::regclass AND conname = 'speech_models_provider_check'
  ) THEN
    ALTER TABLE speech_models ADD CONSTRAINT speech_models_provider_check
      CHECK (provider IN ('google', 'openrouter', 'vertex', 'elevenlabs'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conrelid = 'speech_models'::regclass AND conname = 'speech_models_provider_mode'
  ) THEN
    ALTER TABLE speech_models ADD CONSTRAINT speech_models_provider_mode CHECK (
      (provider = 'openrouter' AND voice_mode IN ('design', 'clone')) OR (provider = 'elevenlabs' AND voice_mode = 'clone')
        OR (provider IN ('google', 'vertex') AND voice_mode = 'design')
    );
  END IF;
END $$;

DO $$
DECLARE legacy_check RECORD;
BEGIN
  FOR legacy_check IN SELECT conname FROM pg_constraint
    WHERE conrelid = 'transcription_models'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%provider%' AND pg_get_constraintdef(oid) NOT LIKE '%elevenlabs%'
  LOOP
    EXECUTE format('ALTER TABLE transcription_models DROP CONSTRAINT %I', legacy_check.conname);
  END LOOP;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'transcription_models'::regclass AND conname = 'transcription_models_provider_check'
  ) THEN
    ALTER TABLE transcription_models ADD CONSTRAINT transcription_models_provider_check
      CHECK (provider IN ('google', 'openrouter', 'vertex', 'elevenlabs'));
  END IF;
END $$;

INSERT INTO speech_models (provider, codename, voice_mode, is_default) VALUES
  ('elevenlabs', 'eleven_v4', 'clone', true),
  ('elevenlabs', 'eleven_v4_turbo', 'clone', false),
  ('elevenlabs', 'eleven_v3', 'clone', false),
  ('elevenlabs', 'eleven_multilingual_v2', 'clone', false)
ON CONFLICT (provider, codename) DO NOTHING;
INSERT INTO transcription_models (provider, codename, is_default) VALUES
  ('elevenlabs', 'scribe_v3', true),
  ('elevenlabs', 'scribe_v2', false)
ON CONFLICT (provider, codename) DO NOTHING;

CREATE OR REPLACE FUNCTION validate_speech_voice_binding() RETURNS TRIGGER AS $$
BEGIN
  IF NEW.transport = 'elevenlabs' THEN
    IF NEW.sample_id IS NULL THEN NEW.pending_delete = true; END IF;
    IF NOT NEW.pending_delete AND NOT (
      EXISTS (
        SELECT 1 FROM saved_provider_configs c
        JOIN voice_samples sample ON sample.sample_id = NEW.sample_id AND sample.server_id = c.server_id
        WHERE c.saved_config_id = NEW.saved_config_id AND c.provider = NEW.transport
          AND c.credential_revision = NEW.credential_revision AND c.api_key IS NOT NULL
      ) OR EXISTS (
        SELECT 1 FROM user_saved_provider_configs c
        WHERE c.user_saved_config_id = NEW.user_saved_config_id AND c.provider = NEW.transport
          AND c.credential_revision = NEW.credential_revision AND c.api_key IS NOT NULL
      )
    ) THEN RAISE EXCEPTION 'Invalid ElevenLabs voice credential owner or revision'; END IF;
    RETURN NEW;
  END IF;
  IF NEW.persona_id IS NULL THEN NEW.pending_delete = true; END IF;
  IF NOT NEW.pending_delete AND NOT (
    EXISTS (
      SELECT 1 FROM saved_provider_configs c
      WHERE c.saved_config_id = NEW.saved_config_id AND c.provider = NEW.transport
        AND c.credential_revision = NEW.credential_revision AND c.api_key IS NOT NULL
        AND (NEW.persona_id IS NULL OR EXISTS (
          SELECT 1 FROM personas p WHERE p.persona_id = NEW.persona_id AND p.server_id = c.server_id))
    ) OR EXISTS (
      SELECT 1 FROM user_saved_provider_configs c
      WHERE c.user_saved_config_id = NEW.user_saved_config_id AND c.provider = NEW.transport
        AND c.credential_revision = NEW.credential_revision AND c.api_key IS NOT NULL
    )
  ) THEN RAISE EXCEPTION 'Invalid speech voice credential owner or revision'; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION validate_speech_endpoint_selections() RETURNS TRIGGER AS $$
BEGIN
  IF NEW.speech_design_endpoint_id IS NOT NULL
    AND (TG_OP = 'INSERT' OR NEW.speech_design_endpoint_id IS DISTINCT FROM OLD.speech_design_endpoint_id) AND NOT EXISTS (
    SELECT 1 FROM custom_endpoints ce JOIN custom_endpoint_connections cec USING (connection_id)
    WHERE ce.custom_endpoint_id = NEW.speech_design_endpoint_id AND cec.server_id = NEW.server_id
      AND cec.user_id IS NULL AND cec.capability = 'speech' AND cec.api_style = 'tts-clone'
      AND ce.extra_config->>'voice_mode' IN ('voice-design', 'auto')
  ) THEN RAISE EXCEPTION 'Invalid server Voice Design selection'; END IF;
  IF NEW.speech_clone_endpoint_id IS NOT NULL
    AND (TG_OP = 'INSERT' OR NEW.speech_clone_endpoint_id IS DISTINCT FROM OLD.speech_clone_endpoint_id) AND NOT EXISTS (
    SELECT 1 FROM custom_endpoints ce JOIN custom_endpoint_connections cec USING (connection_id)
    WHERE ce.custom_endpoint_id = NEW.speech_clone_endpoint_id AND cec.server_id = NEW.server_id
      AND cec.user_id IS NULL AND cec.capability = 'speech'
      AND (cec.api_style = 'openai-compatible-tts' OR (cec.api_style = 'tts-clone'
        AND COALESCE(ce.extra_config->>'voice_mode', 'clone') NOT IN ('voice-design')))
  ) THEN RAISE EXCEPTION 'Invalid server Voice Clone selection'; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION clear_unsupported_speech_selections() RETURNS TRIGGER AS $$
BEGIN
  UPDATE server_speech_configs ssc SET
    speech_design_endpoint_id = CASE WHEN EXISTS (
      SELECT 1 FROM custom_endpoints ce JOIN custom_endpoint_connections cec USING (connection_id)
      WHERE ce.custom_endpoint_id = ssc.speech_design_endpoint_id AND cec.server_id = ssc.server_id
        AND cec.user_id IS NULL AND cec.capability = 'speech' AND cec.api_style = 'tts-clone'
        AND ce.extra_config->>'voice_mode' IN ('voice-design', 'auto')
    ) THEN speech_design_endpoint_id END,
    speech_clone_endpoint_id = CASE WHEN EXISTS (
      SELECT 1 FROM custom_endpoints ce JOIN custom_endpoint_connections cec USING (connection_id)
      WHERE ce.custom_endpoint_id = ssc.speech_clone_endpoint_id AND cec.server_id = ssc.server_id
        AND cec.user_id IS NULL AND cec.capability = 'speech'
        AND (cec.api_style = 'openai-compatible-tts' OR (cec.api_style = 'tts-clone'
          AND COALESCE(ce.extra_config->>'voice_mode', 'clone') <> 'voice-design'))
    ) THEN speech_clone_endpoint_id END
  WHERE speech_design_endpoint_id IN (
    SELECT custom_endpoint_id FROM custom_endpoints WHERE connection_id = NEW.connection_id
  ) OR speech_clone_endpoint_id IN (
    SELECT custom_endpoint_id FROM custom_endpoints WHERE connection_id = NEW.connection_id
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Renaming the speech connection's credential in place keeps its primary key and credential_revision, so sample
-- voice bindings survive instead of cascading away or turning pending_delete.
WITH survivors AS (
  SELECT DISTINCT ON (c.server_id) c.saved_config_id
  FROM saved_provider_configs c
  JOIN custom_endpoint_connections conn ON c.provider = 'custom:' || conn.connection_id
    AND conn.server_id = c.server_id AND conn.user_id IS NULL
  WHERE conn.api_style IN ('elevenlabs', 'elevenlabs-transcription')
    AND NOT EXISTS (SELECT 1 FROM saved_provider_configs e WHERE e.server_id = c.server_id AND e.provider = 'elevenlabs')
  ORDER BY c.server_id, (c.api_key IS NOT NULL) DESC, (conn.api_style = 'elevenlabs') DESC, conn.connection_id
)
UPDATE saved_provider_configs c SET provider = 'elevenlabs'
FROM survivors WHERE c.saved_config_id = survivors.saved_config_id;

UPDATE server_speech_configs s SET
  speech_clone_endpoint_id = NULL,
  speech_clone_model_id = (SELECT speech_model_id FROM speech_models WHERE provider = 'elevenlabs' AND codename = 'eleven_v4')
FROM custom_endpoints ce
JOIN custom_endpoint_connections conn USING (connection_id)
WHERE ce.custom_endpoint_id = s.speech_clone_endpoint_id AND conn.api_style = 'elevenlabs'
  AND EXISTS (
    SELECT 1 FROM saved_provider_configs c
    WHERE c.server_id = s.server_id AND c.provider = 'elevenlabs' AND c.api_key IS NOT NULL
  );

INSERT INTO server_speech_configs (server_id)
SELECT DISTINCT conn.server_id
FROM custom_endpoint_connections conn JOIN custom_endpoints ce USING (connection_id)
WHERE conn.server_id IS NOT NULL AND conn.user_id IS NULL AND conn.api_style = 'elevenlabs-transcription' AND ce.is_default
ON CONFLICT (server_id) DO NOTHING;

UPDATE server_speech_configs s SET
  transcription_model_id = (SELECT transcription_model_id FROM transcription_models WHERE provider = 'elevenlabs' AND codename = 'scribe_v3')
WHERE s.transcription_model_id IS NULL
  AND EXISTS (
    SELECT 1 FROM custom_endpoints ce JOIN custom_endpoint_connections conn USING (connection_id)
    WHERE conn.server_id = s.server_id AND conn.user_id IS NULL AND conn.api_style = 'elevenlabs-transcription'
      AND ce.is_default
  )
  AND EXISTS (
    SELECT 1 FROM saved_provider_configs c
    WHERE c.server_id = s.server_id AND c.provider = 'elevenlabs' AND c.api_key IS NOT NULL
  );

-- The ownership triggers compare against the survivor's own pre-update row, so it is renamed without Clone and
-- Transcription and regains them, with its siblings' state, once the siblings are deleted.
DO $$
DECLARE
  survivor RECORD;
  sibling RECORD;
  takes_clone BOOLEAN;
  takes_transcription BOOLEAN;
BEGIN
  FOR survivor IN
    SELECT DISTINCT ON (c.user_id) c.user_saved_config_id, c.user_id, c.api_key IS NOT NULL AS has_key,
      'speech_clone' = ANY(c.assigned_capabilities) AS owns_clone,
      'speech_clone' = ANY(c.enabled_capabilities) AS clone_enabled,
      'transcription' = ANY(c.assigned_capabilities) AS owns_transcription,
      'transcription' = ANY(c.enabled_capabilities) AS transcription_enabled
    FROM user_saved_provider_configs c
    JOIN custom_endpoint_connections conn ON c.provider = 'custom:' || conn.connection_id
      AND conn.user_id = c.user_id AND conn.server_id IS NULL
    WHERE conn.api_style IN ('elevenlabs', 'elevenlabs-transcription')
      AND NOT EXISTS (SELECT 1 FROM user_saved_provider_configs e WHERE e.user_id = c.user_id AND e.provider = 'elevenlabs')
    ORDER BY c.user_id, (c.api_key IS NOT NULL) DESC, (conn.api_style = 'elevenlabs') DESC, conn.connection_id
  LOOP
    UPDATE user_saved_provider_configs SET
      provider = 'elevenlabs',
      assigned_capabilities = array_remove(array_remove(assigned_capabilities, 'speech_clone'), 'transcription'),
      enabled_capabilities = array_remove(array_remove(enabled_capabilities, 'speech_clone'), 'transcription')
    WHERE user_saved_config_id = survivor.user_saved_config_id;

    WITH removed AS (
      DELETE FROM user_saved_provider_configs c
      USING custom_endpoint_connections conn
      WHERE c.user_id = survivor.user_id AND c.provider = 'custom:' || conn.connection_id
        AND conn.user_id = c.user_id AND conn.server_id IS NULL
        AND conn.api_style IN ('elevenlabs', 'elevenlabs-transcription')
      RETURNING c.assigned_capabilities, c.enabled_capabilities
    )
    SELECT
      COALESCE(bool_or('speech_clone' = ANY(assigned_capabilities)), false) AS owns_clone,
      COALESCE(bool_or('speech_clone' = ANY(enabled_capabilities)), false) AS clone_enabled,
      COALESCE(bool_or('transcription' = ANY(assigned_capabilities)), false) AS owns_transcription,
      COALESCE(bool_or('transcription' = ANY(enabled_capabilities)), false) AS transcription_enabled
    INTO sibling FROM removed;

    takes_clone := survivor.has_key AND (survivor.owns_clone OR sibling.owns_clone OR NOT EXISTS (
      SELECT 1 FROM user_saved_provider_configs o
      WHERE o.user_id = survivor.user_id AND 'speech_clone' = ANY(o.assigned_capabilities)
    ));
    takes_transcription := survivor.has_key AND (survivor.owns_transcription OR sibling.owns_transcription OR NOT EXISTS (
      SELECT 1 FROM user_saved_provider_configs o
      WHERE o.user_id = survivor.user_id AND 'transcription' = ANY(o.assigned_capabilities)
    ));
    UPDATE user_saved_provider_configs SET
      speech_clone_model_id = CASE WHEN takes_clone
        THEN (SELECT speech_model_id FROM speech_models WHERE provider = 'elevenlabs' AND codename = 'eleven_v4') END,
      transcription_model_id = CASE WHEN takes_transcription
        THEN (SELECT transcription_model_id FROM transcription_models WHERE provider = 'elevenlabs' AND codename = 'scribe_v3') END,
      assigned_capabilities = assigned_capabilities
        || CASE WHEN takes_clone THEN ARRAY['speech_clone'] ELSE ARRAY[]::TEXT[] END
        || CASE WHEN takes_transcription THEN ARRAY['transcription'] ELSE ARRAY[]::TEXT[] END,
      enabled_capabilities = enabled_capabilities
        || CASE WHEN takes_clone AND (survivor.clone_enabled OR sibling.clone_enabled
            OR NOT (survivor.owns_clone OR sibling.owns_clone))
          THEN ARRAY['speech_clone'] ELSE ARRAY[]::TEXT[] END
        || CASE WHEN takes_transcription AND (survivor.transcription_enabled OR sibling.transcription_enabled
            OR NOT (survivor.owns_transcription OR sibling.owns_transcription))
          THEN ARRAY['transcription'] ELSE ARRAY[]::TEXT[] END
    WHERE user_saved_config_id = survivor.user_saved_config_id;
  END LOOP;
END;
$$;

DELETE FROM saved_provider_configs c
USING custom_endpoint_connections conn
WHERE c.provider = 'custom:' || conn.connection_id AND conn.server_id = c.server_id AND conn.user_id IS NULL
  AND conn.api_style IN ('elevenlabs', 'elevenlabs-transcription');

DELETE FROM custom_endpoint_connections WHERE api_style IN ('elevenlabs', 'elevenlabs-transcription');

INSERT INTO saved_provider_configs (server_id, provider, api_key, key_version, credential_created_at, credential_last_attempt_at)
SELECT server_id, 'elevenlabs', api_key, COALESCE(key_version, 1), credential_created_at, credential_last_attempt_at
FROM opt_api_keys WHERE service_name = 'elevenlabs' AND api_key IS NOT NULL
ON CONFLICT (server_id, provider) DO NOTHING;
DELETE FROM opt_api_keys WHERE service_name = 'elevenlabs';
