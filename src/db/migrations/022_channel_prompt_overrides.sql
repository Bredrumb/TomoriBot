CREATE TABLE IF NOT EXISTS channel_prompt_overrides (
    server_id INT NOT NULL REFERENCES servers(server_id) ON DELETE CASCADE,
    channel_disc_id TEXT NOT NULL,
    channel_prompt TEXT NOT NULL,
    channel_prompt_mode TEXT NOT NULL DEFAULT 'append' CHECK (channel_prompt_mode IN ('append', 'replace')),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (server_id, channel_disc_id)
);

CREATE INDEX IF NOT EXISTS idx_channel_prompt_overrides_server ON channel_prompt_overrides(server_id);

DROP TRIGGER IF EXISTS update_channel_prompt_overrides_timestamp ON channel_prompt_overrides;
CREATE TRIGGER update_channel_prompt_overrides_timestamp
    BEFORE UPDATE ON channel_prompt_overrides
    FOR EACH ROW EXECUTE FUNCTION update_timestamp();
