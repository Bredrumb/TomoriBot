-- Ownership lives in assigned_capabilities so disabling a capability keeps its owner, and enabled_capabilities must
-- stay a subset of it.

SELECT add_column_if_not_exists(
  'user_saved_provider_configs', 'assigned_capabilities', 'TEXT[]', 'ARRAY[]::TEXT[]'
);

-- Capabilities already switched off get no owner, because the old disable path erased that record.
UPDATE user_saved_provider_configs
SET assigned_capabilities = enabled_capabilities
WHERE COALESCE(array_length(enabled_capabilities, 1), 0) > 0
  AND COALESCE(array_length(assigned_capabilities, 1), 0) = 0;
