CREATE TABLE IF NOT EXISTS persona_autoch_runtime_state (
  persona_id         INT PRIMARY KEY,
  autoch_counter     INT NOT NULL DEFAULT 0,
  -- Sentinel 0 means always-reply.
  autoch_next_target INT NOT NULL DEFAULT 0,
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (persona_id) REFERENCES personas(persona_id) ON DELETE CASCADE
);

DROP TRIGGER IF EXISTS update_persona_autoch_runtime_state_timestamp ON persona_autoch_runtime_state;
CREATE TRIGGER update_persona_autoch_runtime_state_timestamp
BEFORE UPDATE ON persona_autoch_runtime_state
FOR EACH ROW
EXECUTE FUNCTION update_timestamp();

-- Fresh schemas lack the legacy counter columns, so they get zero-default runtime rows instead.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'personas' AND column_name = 'autoch_counter'
  ) AND EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'personas' AND column_name = 'autoch_next_target'
  ) THEN
    INSERT INTO persona_autoch_runtime_state (persona_id, autoch_counter, autoch_next_target)
    SELECT
      persona_id,
      COALESCE(autoch_counter, 0),
      COALESCE(autoch_next_target, 0)
    FROM personas
    ON CONFLICT (persona_id) DO UPDATE SET
      autoch_counter = EXCLUDED.autoch_counter,
      autoch_next_target = EXCLUDED.autoch_next_target;
  ELSE
    INSERT INTO persona_autoch_runtime_state (persona_id, autoch_counter, autoch_next_target)
    SELECT persona_id, 0, 0
    FROM personas
    ON CONFLICT (persona_id) DO NOTHING;
  END IF;
END $$;

ALTER TABLE personas DROP COLUMN IF EXISTS autoch_counter;
ALTER TABLE personas DROP COLUMN IF EXISTS autoch_next_target;
