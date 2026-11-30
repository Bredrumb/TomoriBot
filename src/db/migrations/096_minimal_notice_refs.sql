-- Only the reference is stored, so deleting a memory or running /personal nuke stops it resolving without extra cleanup.

CREATE TABLE IF NOT EXISTS minimal_notice_refs (
  message_disc_id TEXT PRIMARY KEY,
  ref_kind TEXT NOT NULL CHECK (ref_kind IN ('server_memory', 'personal_memory', 'task')),
  ref_id INT NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_minimal_notice_refs_created
  ON minimal_notice_refs(created_at);
