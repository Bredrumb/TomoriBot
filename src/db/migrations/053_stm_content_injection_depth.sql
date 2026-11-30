-- -1 keeps the block near the top as ambient knowledge, 0 is the tail, and N counts dialogue turns from the bottom
-- (at equal depths the content block lands above the nudge).

ALTER TABLE server_stm_configs
  ADD COLUMN IF NOT EXISTS content_injection_depth INT NOT NULL DEFAULT -1;
