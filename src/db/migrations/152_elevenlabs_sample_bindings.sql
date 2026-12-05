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

CREATE OR REPLACE FUNCTION validate_speech_voice_binding() RETURNS TRIGGER AS $$
BEGIN
  IF NEW.transport = 'elevenlabs' THEN
    IF NEW.sample_id IS NULL THEN NEW.pending_delete = true; END IF;
    IF NOT NEW.pending_delete AND NOT (
      EXISTS (
        SELECT 1 FROM saved_provider_configs c
        JOIN custom_endpoint_connections conn ON c.provider = 'custom:' || conn.connection_id
          AND conn.server_id = c.server_id AND conn.user_id IS NULL
        JOIN voice_samples sample ON sample.sample_id = NEW.sample_id AND sample.server_id = c.server_id
        WHERE c.saved_config_id = NEW.saved_config_id AND c.credential_revision = NEW.credential_revision
          AND c.api_key IS NOT NULL AND conn.api_style = 'elevenlabs' AND conn.capability = 'speech'
      ) OR EXISTS (
        SELECT 1 FROM user_saved_provider_configs c
        JOIN custom_endpoint_connections conn ON c.provider = 'custom:' || conn.connection_id
          AND conn.user_id = c.user_id AND conn.server_id IS NULL
        WHERE c.user_saved_config_id = NEW.user_saved_config_id AND c.credential_revision = NEW.credential_revision
          AND c.api_key IS NOT NULL AND conn.api_style = 'elevenlabs' AND conn.capability = 'speech'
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
