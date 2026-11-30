-- Dropping ownership is intentionally lossy: the owner of a capability switched off is not restored.

ALTER TABLE user_saved_provider_configs DROP COLUMN IF EXISTS assigned_capabilities;
