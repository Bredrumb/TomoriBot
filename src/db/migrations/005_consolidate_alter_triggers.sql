-- Fresh schemas lack alter_triggers, so this backfill is guarded for replay from scratch.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'personas'
      AND column_name = 'alter_triggers'
  ) THEN
    UPDATE persona_configs pc
    SET trigger_words = t.alter_triggers
    FROM personas t
    WHERE t.persona_id = pc.persona_id
      AND t.is_alter = true
      AND t.alter_triggers IS NOT NULL
      AND array_length(t.alter_triggers, 1) > 0
      AND (pc.trigger_words IS NULL OR array_length(pc.trigger_words, 1) = 0);

    ALTER TABLE personas DROP COLUMN IF EXISTS alter_triggers;
  END IF;
END $$;
