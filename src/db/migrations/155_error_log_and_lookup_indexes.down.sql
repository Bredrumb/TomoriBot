CREATE INDEX IF NOT EXISTS idx_servers_disc_id ON servers(server_disc_id);
CREATE INDEX IF NOT EXISTS idx_users_disc_id ON users(user_disc_id);
DROP INDEX IF EXISTS idx_error_logs_created_at;
