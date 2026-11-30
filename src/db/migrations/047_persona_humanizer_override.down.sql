-- Dropping this column discards every persona's humanizer override.
ALTER TABLE persona_configs DROP COLUMN IF EXISTS humanizer_degree;
