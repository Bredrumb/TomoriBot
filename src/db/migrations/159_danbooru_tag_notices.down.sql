DELETE FROM minimal_notice_refs WHERE ref_kind = 'danbooru_tags';

ALTER TABLE minimal_notice_refs
  DROP CONSTRAINT IF EXISTS minimal_notice_refs_payload_check,
  DROP CONSTRAINT IF EXISTS minimal_notice_refs_ref_kind_check,
  DROP COLUMN IF EXISTS notice_body;

ALTER TABLE minimal_notice_refs
  ADD CONSTRAINT minimal_notice_refs_ref_kind_check
    CHECK (ref_kind IN ('server_memory', 'personal_memory', 'task', 'generation', 'voice')),
  ADD CONSTRAINT minimal_notice_refs_payload_check CHECK (
    (ref_kind = 'generation' AND ref_id IS NULL AND generation_source IS NOT NULL)
    OR (ref_kind = 'voice' AND ref_id IS NULL AND generation_source IS NULL AND generation_prompt IS NOT NULL)
    OR (
      ref_kind NOT IN ('generation', 'voice')
      AND ref_id IS NOT NULL AND generation_source IS NULL AND generation_prompt IS NULL
    )
  );
