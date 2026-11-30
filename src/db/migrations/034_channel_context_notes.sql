-- Per-channel context notes are server-local runtime data and are excluded from exports.

CREATE TABLE IF NOT EXISTS channel_context_notes (
    server_id           INT  NOT NULL REFERENCES servers(server_id) ON DELETE CASCADE,
    channel_disc_id     TEXT NOT NULL,
    context_note        TEXT NOT NULL,
    context_note_depth  INT  NOT NULL DEFAULT 0,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (server_id, channel_disc_id)
);

CREATE INDEX IF NOT EXISTS idx_channel_context_notes_server ON channel_context_notes(server_id);

DROP TRIGGER IF EXISTS update_channel_context_notes_timestamp ON channel_context_notes;
CREATE TRIGGER update_channel_context_notes_timestamp
    BEFORE UPDATE ON channel_context_notes
    FOR EACH ROW EXECUTE FUNCTION update_timestamp();
