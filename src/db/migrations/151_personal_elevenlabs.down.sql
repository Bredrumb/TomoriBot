CREATE OR REPLACE FUNCTION validate_hosted_speech_selections() RETURNS TRIGGER AS $$
DECLARE selected RECORD;
BEGIN
  IF TG_TABLE_NAME = 'server_speech_configs' THEN
    IF num_nonnulls(NEW.speech_design_model_id, NEW.speech_design_endpoint_id) > 1
      OR num_nonnulls(NEW.speech_clone_model_id, NEW.speech_clone_endpoint_id) > 1
    THEN RAISE EXCEPTION 'Speech mode must select one target'; END IF;
    FOR selected IN SELECT * FROM (VALUES (NEW.speech_design_model_id, 'design'), (NEW.speech_clone_model_id, 'clone')) AS slots(id, mode)
    LOOP
      IF selected.id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM speech_models m JOIN saved_provider_configs c ON c.provider = m.provider
        WHERE m.speech_model_id = selected.id AND c.server_id = NEW.server_id AND c.api_key IS NOT NULL
          AND m.voice_mode IN (selected.mode, 'auto') AND NOT m.is_deprecated
          AND (NOT m.is_scoped_registration OR EXISTS (
            SELECT 1 FROM scoped_model_registrations r WHERE r.speech_model_id = m.speech_model_id
              AND r.server_id = NEW.server_id AND r.user_id IS NULL))
      ) THEN RAISE EXCEPTION 'Invalid server hosted speech selection'; END IF;
    END LOOP;
  ELSE
    FOR selected IN SELECT * FROM (VALUES (NEW.speech_design_model_id, 'design'), (NEW.speech_clone_model_id, 'clone')) AS slots(id, mode)
    LOOP
      IF selected.id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM speech_models m WHERE m.speech_model_id = selected.id AND m.provider = NEW.provider
          AND NEW.api_key IS NOT NULL AND m.voice_mode IN (selected.mode, 'auto') AND NOT m.is_deprecated
          AND (NOT m.is_scoped_registration OR EXISTS (
            SELECT 1 FROM scoped_model_registrations r WHERE r.speech_model_id = m.speech_model_id
              AND r.user_id = NEW.user_id AND r.server_id IS NULL))
      ) THEN RAISE EXCEPTION 'Invalid personal hosted speech selection'; END IF;
    END LOOP;
    IF (NEW.enabled_capabilities @> ARRAY['speech_design'] AND NOT NEW.assigned_capabilities @> ARRAY['speech_design'])
      OR (NEW.enabled_capabilities @> ARRAY['speech_clone'] AND NOT NEW.assigned_capabilities @> ARRAY['speech_clone'])
    THEN RAISE EXCEPTION 'Enabled personal speech capabilities require ownership'; END IF;
    PERFORM 1 FROM users WHERE user_id = NEW.user_id FOR UPDATE;
    IF EXISTS (
      SELECT 1 FROM user_saved_provider_configs c WHERE c.user_id = NEW.user_id AND c.provider <> NEW.provider
        AND ((NEW.assigned_capabilities @> ARRAY['speech_design'] AND c.assigned_capabilities @> ARRAY['speech_design'])
          OR (NEW.assigned_capabilities @> ARRAY['speech_clone'] AND c.assigned_capabilities @> ARRAY['speech_clone']))
    ) THEN RAISE EXCEPTION 'Personal speech capability already assigned'; END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION validate_hosted_transcription_selection() RETURNS TRIGGER AS $$
BEGIN
  IF TG_TABLE_NAME = 'server_speech_configs' THEN
    IF NEW.transcription_model_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM transcription_models m JOIN saved_provider_configs c ON c.provider = m.provider
      WHERE m.transcription_model_id = NEW.transcription_model_id AND c.server_id = NEW.server_id
        AND c.api_key IS NOT NULL AND NOT m.is_deprecated
        AND (NOT m.is_scoped_registration OR EXISTS (
          SELECT 1 FROM scoped_model_registrations r WHERE r.transcription_model_id = m.transcription_model_id
            AND r.server_id = NEW.server_id AND r.user_id IS NULL))
    ) THEN RAISE EXCEPTION 'Invalid server hosted transcription selection'; END IF;
  ELSE
    IF NEW.transcription_model_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM transcription_models m WHERE m.transcription_model_id = NEW.transcription_model_id
        AND m.provider = NEW.provider AND NEW.api_key IS NOT NULL AND NOT m.is_deprecated
        AND (NOT m.is_scoped_registration OR EXISTS (
          SELECT 1 FROM scoped_model_registrations r WHERE r.transcription_model_id = m.transcription_model_id
            AND r.user_id = NEW.user_id AND r.server_id IS NULL))
    ) THEN RAISE EXCEPTION 'Invalid personal hosted transcription selection'; END IF;
    IF NEW.enabled_capabilities @> ARRAY['transcription'] AND NOT NEW.assigned_capabilities @> ARRAY['transcription']
    THEN RAISE EXCEPTION 'Enabled personal transcription requires ownership'; END IF;
    IF NEW.assigned_capabilities @> ARRAY['transcription'] THEN
      PERFORM 1 FROM users WHERE user_id = NEW.user_id FOR UPDATE;
      IF EXISTS (
        SELECT 1 FROM user_saved_provider_configs c WHERE c.user_id = NEW.user_id AND c.provider <> NEW.provider
          AND c.assigned_capabilities @> ARRAY['transcription']
      ) THEN RAISE EXCEPTION 'Personal transcription already assigned'; END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

UPDATE user_saved_provider_configs
SET assigned_capabilities = array_remove(assigned_capabilities, 'speech_clone'),
    enabled_capabilities = array_remove(enabled_capabilities, 'speech_clone')
WHERE provider LIKE 'custom:%' AND speech_clone_model_id IS NULL AND 'speech_clone' = ANY(assigned_capabilities);

UPDATE user_saved_provider_configs
SET assigned_capabilities = array_remove(assigned_capabilities, 'transcription'),
    enabled_capabilities = array_remove(enabled_capabilities, 'transcription')
WHERE provider LIKE 'custom:%' AND transcription_model_id IS NULL AND 'transcription' = ANY(assigned_capabilities);
