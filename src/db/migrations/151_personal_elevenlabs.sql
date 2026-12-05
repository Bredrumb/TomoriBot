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
    IF NEW.assigned_capabilities @> ARRAY['speech_clone'] AND NEW.speech_clone_model_id IS NULL AND NOT EXISTS (
      SELECT 1 FROM custom_endpoint_connections conn JOIN custom_endpoints ce USING (connection_id)
      WHERE NEW.provider = 'custom:' || conn.connection_id AND conn.user_id = NEW.user_id
        AND conn.server_id IS NULL AND conn.capability = 'speech' AND conn.api_style = 'elevenlabs'
        AND NEW.api_key IS NOT NULL
    ) THEN RAISE EXCEPTION 'Invalid personal speech_clone endpoint selection'; END IF;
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
    IF NEW.assigned_capabilities @> ARRAY['transcription'] AND NEW.transcription_model_id IS NULL AND NOT EXISTS (
      SELECT 1 FROM custom_endpoint_connections conn JOIN custom_endpoints ce USING (connection_id)
      WHERE NEW.provider = 'custom:' || conn.connection_id AND conn.user_id = NEW.user_id
        AND conn.server_id IS NULL AND conn.capability = 'transcription' AND conn.api_style = 'elevenlabs-transcription'
        AND NEW.api_key IS NOT NULL
    ) THEN RAISE EXCEPTION 'Invalid personal transcription endpoint selection'; END IF;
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

WITH candidates AS (
  SELECT DISTINCT ON (c.user_id) c.user_saved_config_id
  FROM user_saved_provider_configs c
  JOIN custom_endpoint_connections conn ON conn.user_id = c.user_id
    AND c.provider = 'custom:' || conn.connection_id
  WHERE conn.server_id IS NULL AND conn.capability = 'speech' AND conn.api_style = 'elevenlabs'
    AND c.api_key IS NOT NULL AND c.speech_clone_model_id IS NULL
    AND EXISTS (SELECT 1 FROM custom_endpoints WHERE connection_id = conn.connection_id)
    AND NOT EXISTS (
      SELECT 1 FROM user_saved_provider_configs owner
      WHERE owner.user_id = c.user_id AND 'speech_clone' = ANY(owner.assigned_capabilities)
    )
  ORDER BY c.user_id, conn.connection_id
)
UPDATE user_saved_provider_configs c
SET assigned_capabilities = array_append(c.assigned_capabilities, 'speech_clone'),
    enabled_capabilities = array_append(array_remove(c.enabled_capabilities, 'speech_clone'), 'speech_clone')
FROM candidates WHERE c.user_saved_config_id = candidates.user_saved_config_id;

WITH candidates AS (
  SELECT DISTINCT ON (c.user_id) c.user_saved_config_id
  FROM user_saved_provider_configs c
  JOIN custom_endpoint_connections conn ON conn.user_id = c.user_id
    AND c.provider = 'custom:' || conn.connection_id
  WHERE conn.server_id IS NULL AND conn.capability = 'transcription' AND conn.api_style = 'elevenlabs-transcription'
    AND c.api_key IS NOT NULL AND c.transcription_model_id IS NULL
    AND EXISTS (SELECT 1 FROM custom_endpoints WHERE connection_id = conn.connection_id)
    AND NOT EXISTS (
      SELECT 1 FROM user_saved_provider_configs owner
      WHERE owner.user_id = c.user_id AND 'transcription' = ANY(owner.assigned_capabilities)
    )
  ORDER BY c.user_id, conn.connection_id
)
UPDATE user_saved_provider_configs c
SET assigned_capabilities = array_append(c.assigned_capabilities, 'transcription'),
    enabled_capabilities = array_append(array_remove(c.enabled_capabilities, 'transcription'), 'transcription')
FROM candidates WHERE c.user_saved_config_id = candidates.user_saved_config_id;
