-- Migrations run after catalog seeding, so persona_presets already holds current values here.

UPDATE persona_naming_configs pnc
SET
  prefixes = COALESCE(pp.preset_naming_config -> 'prefixes', '{}'::JSONB),
  suffixes = COALESCE(pp.preset_naming_config -> 'suffixes', '{}'::JSONB),
  address_terms = COALESCE(pp.preset_naming_config -> 'addressTerms', '{}'::JSONB),
  updated_at = NOW()
FROM personas p
JOIN persona_presets pp
  ON pp.preset_lineage_id = p.preset_lineage_id
  AND pp.preset_language = p.preset_language
WHERE pnc.persona_id = p.persona_id
  -- Live pointers resolve the preset naming config at load time, so only forks need the copy.
  AND p.is_pointer = false
  AND p.preset_lineage_id IS NOT NULL
  AND p.preset_language IS NOT NULL
  -- Only an all-empty config is replaced, so naming habits set after 062 are preserved.
  AND pnc.prefixes = '{}'::JSONB
  AND pnc.suffixes = '{}'::JSONB
  AND pnc.address_terms = '{}'::JSONB
  AND (
    COALESCE(pp.preset_naming_config -> 'prefixes', '{}'::JSONB) <> '{}'::JSONB
    OR COALESCE(pp.preset_naming_config -> 'suffixes', '{}'::JSONB) <> '{}'::JSONB
    OR COALESCE(pp.preset_naming_config -> 'addressTerms', '{}'::JSONB) <> '{}'::JSONB
  );
