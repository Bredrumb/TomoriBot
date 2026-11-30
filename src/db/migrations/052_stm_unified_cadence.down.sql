-- Per-row refresh_cadence values are not reverted, so restoring the old default only affects new rows.

ALTER TABLE server_stm_configs
  ADD COLUMN IF NOT EXISTS create_nudge_override TEXT;

ALTER TABLE server_stm_configs
  DROP COLUMN IF EXISTS nudge_injection_depth;

ALTER TABLE server_stm_configs
  ALTER COLUMN refresh_cadence SET DEFAULT 1;
