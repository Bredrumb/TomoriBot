-- Dropping this column discards each server's randomizer toggle.

ALTER TABLE server_chat_configs DROP COLUMN IF EXISTS model_randomizer_enabled;
