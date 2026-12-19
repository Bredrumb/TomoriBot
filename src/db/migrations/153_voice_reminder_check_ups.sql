CREATE TABLE IF NOT EXISTS voice_reminder_check_ups (
  check_up_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  reminder_id INT NOT NULL,
  reminder_time TIMESTAMP WITH TIME ZONE NOT NULL,
  server_id INT NOT NULL REFERENCES servers(server_id) ON DELETE CASCADE,
  owner_id UUID NOT NULL,
  channel_disc_id TEXT NOT NULL,
  user_discord_id TEXT NOT NULL,
  user_nickname TEXT NOT NULL,
  reminder_purpose TEXT NOT NULL,
  created_by_user_id INT REFERENCES users(user_id) ON DELETE SET NULL,
  next_attempt_at TIMESTAMP WITH TIME ZONE,
  delivery_retry_count INT NOT NULL DEFAULT 0,
  UNIQUE (reminder_id, reminder_time)
);

CREATE INDEX IF NOT EXISTS idx_voice_reminder_check_ups_server_id
  ON voice_reminder_check_ups (server_id);
CREATE INDEX IF NOT EXISTS idx_voice_reminder_check_ups_creator
  ON voice_reminder_check_ups (created_by_user_id);
CREATE INDEX IF NOT EXISTS idx_voice_reminder_check_ups_recipient
  ON voice_reminder_check_ups (user_discord_id);
