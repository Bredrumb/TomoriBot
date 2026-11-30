-- Dropping discards every account's choice, and re-adding the column defaults all accounts to fallback on.

ALTER TABLE user_personalization_configs DROP COLUMN IF EXISTS personal_server_fallback_enabled;
