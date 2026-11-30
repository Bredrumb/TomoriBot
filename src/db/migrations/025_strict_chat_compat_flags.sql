SELECT add_column_if_not_exists('llms', 'strict_role_alternation', 'BOOLEAN', 'false');
SELECT add_column_if_not_exists('llms', 'supports_prefix_completion', 'BOOLEAN', 'false');
SELECT add_column_if_not_exists('custom_endpoints', 'strict_role_alternation', 'BOOLEAN', 'false');
SELECT add_column_if_not_exists('custom_endpoints', 'supports_prefix_completion', 'BOOLEAN', 'false');

-- Custom endpoint llms rows (llm_provider LIKE 'custom:%') stay off, since users control them.
UPDATE llms
SET strict_role_alternation = true, updated_at = CURRENT_TIMESTAMP
WHERE llm_provider = 'anthropic' AND strict_role_alternation = false;

UPDATE llms
SET supports_prefix_completion = true, updated_at = CURRENT_TIMESTAMP
WHERE llm_provider IN ('deepseek', 'zai', 'zaicoding') AND supports_prefix_completion = false;
