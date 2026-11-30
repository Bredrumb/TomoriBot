CREATE TABLE IF NOT EXISTS user_personalization_configs (
  user_id                          INT  PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
  shortterm_cache_crossserver_opt_in BOOLEAN NOT NULL DEFAULT false,
  nai_char_tags                    TEXT[]  NOT NULL DEFAULT '{}',
  nai_char_ref_url                 TEXT,
  impersonation_prompt             TEXT,
  personal_dtm                     TEXT    NOT NULL DEFAULT 'follow',
  created_at                       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS update_user_personalization_configs_timestamp ON user_personalization_configs;
CREATE TRIGGER update_user_personalization_configs_timestamp
  BEFORE UPDATE ON user_personalization_configs
  FOR EACH ROW EXECUTE FUNCTION update_timestamp();

-- schema.sql can create this table first in its post-021 shape, so the backfill detects the renamed column.
DO $img$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'user_personalization_configs'
      AND column_name = 'physical_appearance_tags'
  ) THEN
    INSERT INTO user_personalization_configs (
      user_id, shortterm_cache_crossserver_opt_in, physical_appearance_tags, nai_char_ref_url,
      impersonation_prompt, personal_dtm
    )
    SELECT
      user_id,
      COALESCE(shortterm_cache_crossserver_opt_in, false),
      COALESCE(nai_char_tags, '{}'),
      nai_char_ref_url,
      impersonation_prompt,
      COALESCE(personal_dtm, 'follow')
    FROM users
    ON CONFLICT (user_id) DO NOTHING;
  ELSE
    INSERT INTO user_personalization_configs (
      user_id, shortterm_cache_crossserver_opt_in, nai_char_tags, nai_char_ref_url,
      impersonation_prompt, personal_dtm
    )
    SELECT
      user_id,
      COALESCE(shortterm_cache_crossserver_opt_in, false),
      COALESCE(nai_char_tags, '{}'),
      nai_char_ref_url,
      impersonation_prompt,
      COALESCE(personal_dtm, 'follow')
    FROM users
    ON CONFLICT (user_id) DO NOTHING;
  END IF;
END $img$;
