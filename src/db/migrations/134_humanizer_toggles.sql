ALTER TABLE server_chat_configs
  ADD COLUMN IF NOT EXISTS humanizer_streaming_enabled BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS humanizer_pacing_enabled BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS humanizer_sentence_split_enabled BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS humanizer_lowercase_enabled BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS humanizer_punctuation_split_enabled BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE persona_configs
  ADD COLUMN IF NOT EXISTS humanizer_streaming_enabled BOOLEAN,
  ADD COLUMN IF NOT EXISTS humanizer_pacing_enabled BOOLEAN,
  ADD COLUMN IF NOT EXISTS humanizer_sentence_split_enabled BOOLEAN,
  ADD COLUMN IF NOT EXISTS humanizer_lowercase_enabled BOOLEAN,
  ADD COLUMN IF NOT EXISTS humanizer_punctuation_split_enabled BOOLEAN;

-- The runner applies statements outside a transaction, so one DO block keeps a retry after a failed boot safe.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'server_chat_configs' AND column_name = 'humanizer_degree'
  ) THEN
    UPDATE server_chat_configs SET
      humanizer_streaming_enabled = humanizer_degree >= 1,
      humanizer_pacing_enabled = humanizer_degree >= 2,
      humanizer_sentence_split_enabled = humanizer_degree >= 3,
      humanizer_lowercase_enabled = humanizer_degree >= 3,
      humanizer_punctuation_split_enabled = humanizer_degree >= 3
    WHERE humanizer_degree <> 1;
    ALTER TABLE server_chat_configs DROP COLUMN humanizer_degree;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'persona_configs' AND column_name = 'humanizer_degree'
  ) THEN
    UPDATE persona_configs SET
      humanizer_streaming_enabled = humanizer_degree >= 1,
      humanizer_pacing_enabled = humanizer_degree >= 2,
      humanizer_sentence_split_enabled = humanizer_degree >= 3,
      humanizer_lowercase_enabled = humanizer_degree >= 3,
      humanizer_punctuation_split_enabled = humanizer_degree >= 3
    WHERE humanizer_degree IS NOT NULL;
    ALTER TABLE persona_configs DROP COLUMN humanizer_degree;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'persona_configs_humanizer_override_complete') THEN
    ALTER TABLE persona_configs ADD CONSTRAINT persona_configs_humanizer_override_complete CHECK (
      num_nulls(
        humanizer_streaming_enabled,
        humanizer_pacing_enabled,
        humanizer_sentence_split_enabled,
        humanizer_lowercase_enabled,
        humanizer_punctuation_split_enabled
      ) IN (0, 5)
    );
  END IF;
END;
$$;
