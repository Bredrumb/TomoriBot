-- REAL rather than NUMERIC because Bun SQL returns NUMERIC as a string, and quarter-hour values are exact in binary
-- floating point.

ALTER TABLE server_chat_configs
  ALTER COLUMN timezone_offset TYPE REAL;

ALTER TABLE user_personalization_configs
  DROP CONSTRAINT IF EXISTS user_personalization_configs_timezone_offset_check;

ALTER TABLE user_personalization_configs
  ALTER COLUMN timezone_offset TYPE REAL;

-- The CHECK keeps its existing name because schema.sql and migration 062 reference it.
ALTER TABLE user_personalization_configs
  ADD CONSTRAINT user_personalization_configs_timezone_offset_check
  CHECK (
    timezone_offset IS NULL
    OR (timezone_offset BETWEEN -12 AND 14 AND timezone_offset * 4 = round(timezone_offset * 4))
  );
