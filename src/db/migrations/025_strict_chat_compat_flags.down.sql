-- Dropping these columns discards per-endpoint toggles users set on custom endpoints.

ALTER TABLE llms DROP COLUMN IF EXISTS strict_role_alternation;
ALTER TABLE llms DROP COLUMN IF EXISTS supports_prefix_completion;
ALTER TABLE custom_endpoints DROP COLUMN IF EXISTS strict_role_alternation;
ALTER TABLE custom_endpoints DROP COLUMN IF EXISTS supports_prefix_completion;
