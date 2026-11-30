-- Active nudges default to on because heat already keeps quiet servers out.

SELECT add_column_if_not_exists('server_natural_nudge_configs', 'active_nudges_enabled', 'BOOLEAN', 'true', 'NOT NULL');
SELECT add_column_if_not_exists(
  'server_natural_nudge_configs', 'active_nudge_frequency', 'SMALLINT', '1',
  'NOT NULL CHECK (active_nudge_frequency BETWEEN 0 AND 3)'
);

ALTER TABLE decision_models DROP CONSTRAINT IF EXISTS decision_models_supported_primitives_check;
ALTER TABLE decision_models ALTER COLUMN supported_primitives SET DEFAULT '["predicate", "choice"]'::jsonb;
UPDATE decision_models SET supported_primitives = '["predicate", "choice"]'::jsonb
WHERE supported_primitives = '["predicate"]'::jsonb;
ALTER TABLE decision_models ADD CONSTRAINT decision_models_supported_primitives_check
  CHECK (supported_primitives IN ('["predicate"]'::jsonb, '["predicate", "choice"]'::jsonb));
