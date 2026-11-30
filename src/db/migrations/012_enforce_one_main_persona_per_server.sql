-- Fails with a unique violation if duplicate main personas exist, so resolve duplicates before running.
CREATE UNIQUE INDEX IF NOT EXISTS personas_one_main_per_server
  ON personas(server_id)
  WHERE is_alter = false;
