-- Dropping these columns forces every persona's guild avatar to be re-applied on the next reconcile.

ALTER TABLE personas DROP COLUMN IF EXISTS applied_avatar_hash;
ALTER TABLE persona_presets DROP COLUMN IF EXISTS preset_avatar_hash;
ALTER TABLE persona_presets DROP COLUMN IF EXISTS preset_avatar_shared_url;
