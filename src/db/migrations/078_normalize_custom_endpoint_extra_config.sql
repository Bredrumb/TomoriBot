-- Bun SQL double-encoded JSON.stringify(extraConfig), storing a JSON string scalar instead of an object.
UPDATE custom_endpoints
SET extra_config = (extra_config #>> '{}')::jsonb
WHERE jsonb_typeof(extra_config) = 'string'
  AND left(ltrim(extra_config #>> '{}'), 1) = '{';
