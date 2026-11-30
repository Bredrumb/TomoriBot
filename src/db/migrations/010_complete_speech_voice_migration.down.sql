-- Data in the dropped columns is not recoverable from this rollback alone, so restore a snapshot taken before 010 first.

ALTER TABLE persona_voice_configs
  ADD COLUMN IF NOT EXISTS elevenlabs_voice_id   TEXT,
  ADD COLUMN IF NOT EXISTS elevenlabs_voice_name TEXT;

ALTER TABLE tomoris
  ADD COLUMN IF NOT EXISTS elevenlabs_voice_id   TEXT,
  ADD COLUMN IF NOT EXISTS elevenlabs_voice_name TEXT;
