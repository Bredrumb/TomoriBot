-- Depth counts dialogue turns from the bottom, with user and bot turns counted separately.

ALTER TABLE server_stm_configs
  ALTER COLUMN refresh_cadence SET DEFAULT 5;

UPDATE server_stm_configs
  SET refresh_cadence = 5
  WHERE refresh_cadence = 1;

ALTER TABLE server_stm_configs
  DROP COLUMN IF EXISTS create_nudge_override;

ALTER TABLE server_stm_configs
  ADD COLUMN IF NOT EXISTS nudge_injection_depth INT NOT NULL DEFAULT 2;
