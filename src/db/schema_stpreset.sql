CREATE TABLE IF NOT EXISTS st_presets (
  preset_id    SERIAL PRIMARY KEY,
  server_id    INT NOT NULL,
  preset_name  TEXT NOT NULL,
  raw_json     JSONB NOT NULL,
  is_active    BOOLEAN DEFAULT false,
  description  TEXT,
  created_at   TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at   TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (server_id) REFERENCES servers(server_id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_st_presets_server_name
  ON st_presets(server_id, preset_name);

CREATE TABLE IF NOT EXISTS st_preset_nodes (
  node_id            SERIAL PRIMARY KEY,
  preset_id          INT NOT NULL,
  identifier         TEXT NOT NULL,
  name               TEXT NOT NULL,
  role               TEXT NOT NULL DEFAULT 'system',
  content            TEXT NOT NULL DEFAULT '',
  is_marker          BOOLEAN DEFAULT false,
  is_enabled         BOOLEAN DEFAULT true,
  is_comment         BOOLEAN DEFAULT false,
  node_order         INT NOT NULL,
  injection_position INT DEFAULT 0,
  injection_depth    INT DEFAULT 4,
  injection_order    INT DEFAULT 100,
  FOREIGN KEY (preset_id) REFERENCES st_presets(preset_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_st_preset_nodes_preset_order
  ON st_preset_nodes(preset_id, node_order);

CREATE UNIQUE INDEX IF NOT EXISTS idx_st_preset_nodes_preset_identifier
  ON st_preset_nodes(preset_id, identifier);

SELECT add_column_if_not_exists('st_preset_nodes', 'is_comment', 'BOOLEAN', 'false');

SELECT add_column_if_not_exists('st_presets', 'description', 'TEXT');
