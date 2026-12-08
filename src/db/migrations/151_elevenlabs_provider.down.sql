-- Revert the schema.sql blocks and the ElevenLabs catalogue rows with this file, otherwise the next boot reinstalls
-- the widened checks and reseeds the rows.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM saved_provider_configs WHERE provider = 'elevenlabs')
    OR EXISTS (SELECT 1 FROM user_saved_provider_configs WHERE provider = 'elevenlabs')
    OR EXISTS (SELECT 1 FROM speech_voice_bindings WHERE transport = 'elevenlabs')
  THEN
    RAISE EXCEPTION 'Remove ElevenLabs registrations and voice bindings before downgrading';
  END IF;
END;
$$;

DELETE FROM speech_models WHERE provider = 'elevenlabs';
DELETE FROM transcription_models WHERE provider = 'elevenlabs';

ALTER TABLE speech_models DROP CONSTRAINT IF EXISTS speech_models_provider_check;
ALTER TABLE speech_models ADD CONSTRAINT speech_models_provider_check CHECK (provider IN ('google', 'openrouter', 'vertex'));
ALTER TABLE speech_models DROP CONSTRAINT IF EXISTS speech_models_provider_mode;
ALTER TABLE speech_models ADD CONSTRAINT speech_models_provider_mode CHECK (
  (provider = 'openrouter' AND voice_mode IN ('design', 'clone')) OR (provider IN ('google', 'vertex') AND voice_mode = 'design')
);
ALTER TABLE transcription_models DROP CONSTRAINT IF EXISTS transcription_models_provider_check;
ALTER TABLE transcription_models ADD CONSTRAINT transcription_models_provider_check
  CHECK (provider IN ('google', 'openrouter', 'vertex'));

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
      AND (cec.api_style IN ('elevenlabs', 'openai-compatible-tts') OR (cec.api_style = 'tts-clone'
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
        AND (cec.api_style IN ('elevenlabs', 'openai-compatible-tts') OR (cec.api_style = 'tts-clone'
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
