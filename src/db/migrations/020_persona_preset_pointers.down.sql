DROP INDEX IF EXISTS idx_personas_pointer_preset;

ALTER TABLE IF EXISTS personas
  DROP COLUMN IF EXISTS preset_language,
  DROP COLUMN IF EXISTS preset_lineage_id,
  DROP COLUMN IF EXISTS is_pointer;
