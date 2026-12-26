BEGIN;

DELETE FROM minimal_notice_refs WHERE ref_kind = 'interaction_reason';

ALTER TABLE minimal_notice_refs
  DROP CONSTRAINT IF EXISTS minimal_notice_refs_ref_kind_check,
  DROP CONSTRAINT IF EXISTS minimal_notice_refs_payload_check,
  ADD CONSTRAINT minimal_notice_refs_ref_kind_check
    CHECK (ref_kind IN ('server_memory', 'personal_memory', 'task', 'generation', 'voice', 'danbooru_tags')),
  ADD CONSTRAINT minimal_notice_refs_payload_check CHECK (
    (ref_kind = 'generation' AND ref_id IS NULL AND generation_source IS NOT NULL AND notice_body IS NULL)
    OR (
      ref_kind = 'voice' AND ref_id IS NULL AND generation_source IS NULL
      AND generation_prompt IS NOT NULL AND notice_body IS NULL
    )
    OR (
      ref_kind = 'danbooru_tags' AND ref_id IS NULL AND generation_source IS NULL
      AND generation_prompt IS NULL AND notice_body IS NOT NULL
    )
    OR (
      ref_kind IN ('server_memory', 'personal_memory', 'task')
      AND ref_id IS NOT NULL AND generation_source IS NULL AND generation_prompt IS NULL AND notice_body IS NULL
    )
  );

COMMIT;
