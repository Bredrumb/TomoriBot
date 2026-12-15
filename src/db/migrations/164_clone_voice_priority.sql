BEGIN;

ALTER TABLE persona_voice_configs ALTER COLUMN voice_source_priority SET DEFAULT 'clone';

CREATE TABLE IF NOT EXISTS voice_source_priority_clone_flip (
  persona_id INT PRIMARY KEY REFERENCES personas(persona_id) ON DELETE CASCADE
);

WITH flipped AS (
  UPDATE persona_voice_configs SET voice_source_priority = 'clone'
  WHERE voice_source_priority = 'design'
  RETURNING persona_id
)
INSERT INTO voice_source_priority_clone_flip (persona_id)
SELECT persona_id FROM flipped
ON CONFLICT DO NOTHING;

COMMIT;
