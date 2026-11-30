-- Dropping loses every saved prefill (including per-endpoint toggles), although seeded rows regain their values on the
-- next boot.

ALTER TABLE server_chat_configs DROP COLUMN IF EXISTS response_prefill;
ALTER TABLE custom_endpoints DROP COLUMN IF EXISTS supports_assistant_prefill;
ALTER TABLE llms DROP COLUMN IF EXISTS supports_assistant_prefill;
