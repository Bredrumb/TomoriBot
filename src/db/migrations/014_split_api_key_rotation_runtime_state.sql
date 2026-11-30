CREATE TABLE IF NOT EXISTS api_key_rotation_runtime_state (
  rotation_key_id  INT PRIMARY KEY,
  usage_count      BIGINT NOT NULL DEFAULT 0,
  error_count      INTEGER NOT NULL DEFAULT 0,
  last_used_at     TIMESTAMP,
  last_error_at    TIMESTAMP,
  -- Cooldown by type: 'rate_limit' waits 60s, 'api_error' waits 5min.
  last_error_type  TEXT,
  last_error_message TEXT,
  updated_at       TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (rotation_key_id) REFERENCES api_key_rotation(rotation_key_id) ON DELETE CASCADE
);

DROP TRIGGER IF EXISTS update_api_key_rotation_runtime_state_timestamp ON api_key_rotation_runtime_state;
CREATE TRIGGER update_api_key_rotation_runtime_state_timestamp
BEFORE UPDATE ON api_key_rotation_runtime_state
FOR EACH ROW
EXECUTE FUNCTION update_timestamp();

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'api_key_rotation'
      AND column_name = 'usage_count'
  ) THEN
    INSERT INTO api_key_rotation_runtime_state (
      rotation_key_id, usage_count, error_count,
      last_used_at, last_error_at, last_error_type, last_error_message, updated_at
    )
    SELECT
      rotation_key_id,
      COALESCE(usage_count, 0),
      COALESCE(error_count, 0),
      last_used_at,
      last_error_at,
      last_error_type,
      last_error_message,
      COALESCE(updated_at, CURRENT_TIMESTAMP)
    FROM api_key_rotation
    ON CONFLICT (rotation_key_id) DO NOTHING;
  ELSE
    INSERT INTO api_key_rotation_runtime_state (rotation_key_id)
    SELECT rotation_key_id
    FROM api_key_rotation
    ON CONFLICT (rotation_key_id) DO NOTHING;
  END IF;
END $$;

ALTER TABLE api_key_rotation DROP COLUMN IF EXISTS usage_count;
ALTER TABLE api_key_rotation DROP COLUMN IF EXISTS error_count;
ALTER TABLE api_key_rotation DROP COLUMN IF EXISTS last_used_at;
ALTER TABLE api_key_rotation DROP COLUMN IF EXISTS last_error_at;
ALTER TABLE api_key_rotation DROP COLUMN IF EXISTS last_error_type;
ALTER TABLE api_key_rotation DROP COLUMN IF EXISTS last_error_message;
