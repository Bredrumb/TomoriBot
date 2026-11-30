-- Dropping discards each user's randomizer toggle, which returns to off when the column is re-added.

ALTER TABLE user_saved_provider_configs DROP COLUMN IF EXISTS model_randomizer_enabled;
