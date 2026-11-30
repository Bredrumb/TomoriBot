-- Defaults to true so existing servers keep their current short-term memory behavior.

ALTER TABLE server_capabilities_configs
  ADD COLUMN IF NOT EXISTS short_term_memory_enabled BOOLEAN NOT NULL DEFAULT true;
