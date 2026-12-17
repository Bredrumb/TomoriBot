BEGIN;

ALTER TABLE persona_voice_configs ALTER COLUMN voice_source_priority SET DEFAULT 'design';

DO $$
BEGIN
  IF to_regclass('voice_source_priority_clone_flip') IS NOT NULL THEN
    UPDATE persona_voice_configs SET voice_source_priority = 'design'
    WHERE persona_id IN (SELECT persona_id FROM voice_source_priority_clone_flip);
    DROP TABLE voice_source_priority_clone_flip;
  END IF;
END $$;

COMMIT;
