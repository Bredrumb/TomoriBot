CREATE TABLE IF NOT EXISTS persona_jails (
  persona_id INT PRIMARY KEY REFERENCES personas(persona_id) ON DELETE CASCADE,
  channel_disc_id TEXT NOT NULL,
  jailed_by INT REFERENCES users(user_id) ON DELETE SET NULL,
  reason TEXT NOT NULL,
  jailed_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  release_at TIMESTAMPTZ(3) NOT NULL CHECK (release_at > jailed_at)
);

CREATE INDEX IF NOT EXISTS idx_persona_jails_release ON persona_jails(release_at);
CREATE INDEX IF NOT EXISTS idx_persona_jails_actor ON persona_jails(jailed_by);
