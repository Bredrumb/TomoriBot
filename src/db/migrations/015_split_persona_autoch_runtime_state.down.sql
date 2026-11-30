ALTER TABLE tomoris ADD COLUMN IF NOT EXISTS autoch_counter     INT NOT NULL DEFAULT 0;
ALTER TABLE tomoris ADD COLUMN IF NOT EXISTS autoch_next_target INT NOT NULL DEFAULT 0;

UPDATE tomoris t
SET
  autoch_counter     = r.autoch_counter,
  autoch_next_target = r.autoch_next_target
FROM persona_autoch_runtime_state r
WHERE t.tomori_id = r.persona_id;

DROP TABLE IF EXISTS persona_autoch_runtime_state;
