-- Stored values are not reverted, because a rewrite cannot tell migrated rows from ones an admin set to crude_summary.

ALTER TABLE server_stm_configs
  ALTER COLUMN render_mode SET DEFAULT 'supersede';
