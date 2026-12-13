CREATE INDEX IF NOT EXISTS idx_error_logs_created_at ON error_logs(created_at);

-- The UNIQUE constraints on users(user_disc_id) and servers(server_disc_id) already index the same column.
DROP INDEX IF EXISTS idx_users_disc_id;
DROP INDEX IF EXISTS idx_servers_disc_id;
