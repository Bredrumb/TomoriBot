-- The true default backfills existing rows on purpose, so servers that never touch the toggle keep the feature.

ALTER TABLE server_capabilities_configs
  ADD COLUMN IF NOT EXISTS danbooru_enabled BOOLEAN NOT NULL DEFAULT true;
