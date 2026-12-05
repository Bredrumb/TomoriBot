DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM speech_voice_bindings WHERE transport = 'elevenlabs') THEN
    RAISE EXCEPTION 'Retire ElevenLabs voice bindings before downgrading';
  END IF;
END;
$$;

DROP INDEX IF EXISTS idx_speech_voice_binding_sample;
ALTER TABLE speech_voice_bindings DROP CONSTRAINT IF EXISTS speech_voice_bindings_source_check;
ALTER TABLE speech_voice_bindings DROP CONSTRAINT IF EXISTS speech_voice_bindings_transport_check;
ALTER TABLE speech_voice_bindings ADD CONSTRAINT speech_voice_bindings_transport_check
  CHECK (transport IN ('google', 'vertex'));
ALTER TABLE speech_voice_bindings DROP COLUMN IF EXISTS sample_id, DROP COLUMN IF EXISTS delete_on_retire;

CREATE OR REPLACE FUNCTION validate_speech_voice_binding() RETURNS TRIGGER AS $$
BEGIN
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
