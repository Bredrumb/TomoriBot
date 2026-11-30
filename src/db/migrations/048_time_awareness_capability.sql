-- Defaults to TRUE so every server starts opted in.
SELECT add_column_if_not_exists(
  'server_capabilities_configs',
  'time_awareness_enabled',
  'BOOLEAN',
  'TRUE',
  'NOT NULL'
);
