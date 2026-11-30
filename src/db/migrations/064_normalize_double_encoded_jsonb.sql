-- Bun's driver stores a JSON string bound through a ::jsonb cast as a string scalar, so only scalars starting with `{`
-- are unwrapped and unrecognized values cannot fail the cast.

UPDATE persona_naming_configs
SET
  prefixes = CASE
    WHEN jsonb_typeof(prefixes) = 'string' AND (prefixes #>> '{}') LIKE '{%'
      THEN (prefixes #>> '{}')::JSONB
    ELSE prefixes
  END,
  suffixes = CASE
    WHEN jsonb_typeof(suffixes) = 'string' AND (suffixes #>> '{}') LIKE '{%'
      THEN (suffixes #>> '{}')::JSONB
    ELSE suffixes
  END,
  address_terms = CASE
    WHEN jsonb_typeof(address_terms) = 'string' AND (address_terms #>> '{}') LIKE '{%'
      THEN (address_terms #>> '{}')::JSONB
    ELSE address_terms
  END,
  updated_at = NOW()
WHERE jsonb_typeof(prefixes) = 'string'
   OR jsonb_typeof(suffixes) = 'string'
   OR jsonb_typeof(address_terms) = 'string';

UPDATE custom_endpoints
SET
  extra_config = (extra_config #>> '{}')::JSONB,
  updated_at = CURRENT_TIMESTAMP
WHERE jsonb_typeof(extra_config) = 'string'
  AND (extra_config #>> '{}') LIKE '{%';
