-- Rows are cleared only while they still match their preset, so later edits survive the rollback (a fork whose owner
-- chose identical values is cleared too, which is intentionally lossy).

UPDATE persona_naming_configs pnc
SET
  prefixes = '{}'::JSONB,
  suffixes = '{}'::JSONB,
  address_terms = '{}'::JSONB,
  updated_at = NOW()
FROM personas p
JOIN persona_presets pp
  ON pp.preset_lineage_id = p.preset_lineage_id
  AND pp.preset_language = p.preset_language
WHERE pnc.persona_id = p.persona_id
  AND p.is_pointer = false
  AND p.preset_lineage_id IS NOT NULL
  AND p.preset_language IS NOT NULL
  AND pnc.prefixes = COALESCE(pp.preset_naming_config -> 'prefixes', '{}'::JSONB)
  AND pnc.suffixes = COALESCE(pp.preset_naming_config -> 'suffixes', '{}'::JSONB)
  AND pnc.address_terms = COALESCE(pp.preset_naming_config -> 'addressTerms', '{}'::JSONB);
