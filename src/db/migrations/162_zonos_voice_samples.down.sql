DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM server_speech_configs ssc
    JOIN custom_endpoints ce ON ce.custom_endpoint_id = ssc.speech_clone_endpoint_id
    JOIN custom_endpoint_connections cec USING (connection_id)
    WHERE cec.api_style = 'openai-compatible-tts'
  ) THEN
    RAISE EXCEPTION 'Clear named voice endpoint selections before downgrading';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION validate_speech_endpoint_selections() RETURNS TRIGGER AS $$
BEGIN
  IF NEW.speech_design_endpoint_id IS NOT NULL
    AND (TG_OP = 'INSERT' OR NEW.speech_design_endpoint_id IS DISTINCT FROM OLD.speech_design_endpoint_id) AND NOT EXISTS (
    SELECT 1 FROM custom_endpoints ce JOIN custom_endpoint_connections cec USING (connection_id)
    WHERE ce.custom_endpoint_id = NEW.speech_design_endpoint_id AND cec.server_id = NEW.server_id
      AND cec.user_id IS NULL AND cec.capability = 'speech' AND cec.api_style IN ('tts-clone', 'breeze-tts-2')
      AND COALESCE(ce.extra_config->>'voice_mode', CASE WHEN cec.api_style = 'breeze-tts-2' THEN 'auto' ELSE 'clone' END) IN ('voice-design', 'auto')
  ) THEN RAISE EXCEPTION 'Invalid server Voice Design selection'; END IF;
  IF NEW.speech_clone_endpoint_id IS NOT NULL
    AND (TG_OP = 'INSERT' OR NEW.speech_clone_endpoint_id IS DISTINCT FROM OLD.speech_clone_endpoint_id) AND NOT EXISTS (
    SELECT 1 FROM custom_endpoints ce JOIN custom_endpoint_connections cec USING (connection_id)
    WHERE ce.custom_endpoint_id = NEW.speech_clone_endpoint_id AND cec.server_id = NEW.server_id
      AND cec.user_id IS NULL AND cec.capability = 'speech' AND cec.api_style IN ('tts-clone', 'breeze-tts-2')
      AND COALESCE(ce.extra_config->>'voice_mode', 'clone') NOT IN ('voice-design')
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
        AND cec.user_id IS NULL AND cec.capability = 'speech' AND cec.api_style IN ('tts-clone', 'breeze-tts-2')
        AND COALESCE(ce.extra_config->>'voice_mode', CASE WHEN cec.api_style = 'breeze-tts-2' THEN 'auto' ELSE 'clone' END) IN ('voice-design', 'auto')
    ) THEN speech_design_endpoint_id END,
    speech_clone_endpoint_id = CASE WHEN EXISTS (
      SELECT 1 FROM custom_endpoints ce JOIN custom_endpoint_connections cec USING (connection_id)
      WHERE ce.custom_endpoint_id = ssc.speech_clone_endpoint_id AND cec.server_id = ssc.server_id
        AND cec.user_id IS NULL AND cec.capability = 'speech' AND cec.api_style IN ('tts-clone', 'breeze-tts-2')
        AND COALESCE(ce.extra_config->>'voice_mode', 'clone') <> 'voice-design'
    ) THEN speech_clone_endpoint_id END
  WHERE speech_design_endpoint_id IN (
    SELECT custom_endpoint_id FROM custom_endpoints WHERE connection_id = NEW.connection_id
  ) OR speech_clone_endpoint_id IN (
    SELECT custom_endpoint_id FROM custom_endpoints WHERE connection_id = NEW.connection_id
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TABLE IF EXISTS zonos_sample_speakers;
ALTER TABLE voice_samples DROP COLUMN IF EXISTS has_zonos_references;
