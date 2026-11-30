-- After dropping, NSFW presets reappear in persona default, and personas made from them stay SFW after the column is re-added.

ALTER TABLE personas DROP COLUMN IF EXISTS is_nsfw;
ALTER TABLE persona_presets DROP COLUMN IF EXISTS is_nsfw;
