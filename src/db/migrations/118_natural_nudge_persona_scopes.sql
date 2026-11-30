-- Persona IDs have no foreign key because a cascade would empty a scope (an empty scope reads as open to everyone), and
-- they are JSONB because Bun SQL fails to decode INT[] in some code paths.

CREATE TABLE IF NOT EXISTS server_natural_nudge_persona_scopes (
  server_id      INT   NOT NULL REFERENCES servers(server_id) ON DELETE CASCADE,
  idle_nudge_key TEXT  NOT NULL,
  persona_ids    JSONB NOT NULL
                 CHECK (jsonb_typeof(persona_ids) = 'array' AND jsonb_array_length(persona_ids) > 0),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (server_id, idle_nudge_key)
);

DROP TRIGGER IF EXISTS update_server_natural_nudge_persona_scopes_timestamp ON server_natural_nudge_persona_scopes;
CREATE TRIGGER update_server_natural_nudge_persona_scopes_timestamp
  BEFORE UPDATE ON server_natural_nudge_persona_scopes
  FOR EACH ROW EXECUTE FUNCTION update_timestamp();
