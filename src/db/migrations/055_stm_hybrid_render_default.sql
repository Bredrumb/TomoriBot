-- Rows still holding the old default are rewritten, since no admin could have chosen supersede deliberately.

ALTER TABLE server_stm_configs
  ALTER COLUMN render_mode SET DEFAULT 'crude_summary';

UPDATE server_stm_configs
  SET render_mode = 'crude_summary'
  WHERE render_mode = 'supersede';
