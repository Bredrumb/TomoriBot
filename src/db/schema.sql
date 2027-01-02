CREATE OR REPLACE FUNCTION update_timestamp()
RETURNS TRIGGER AS $$
BEGIN
  IF current_setting('tomori.credential_activity_update', true) = 'true'
      OR current_setting('tomori.encryption_rotation', true) = 'true' THEN RETURN NEW; END IF;
  NEW.updated_at = CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION add_column_if_not_exists(
    _table TEXT, 
    _column TEXT, 
    _datatype TEXT,
    _default_value TEXT DEFAULT NULL,
    _constraint TEXT DEFAULT NULL
) RETURNS VOID AS $$
DECLARE
    _column_exists BOOLEAN;
BEGIN
    SELECT EXISTS (
        SELECT 1 
        FROM information_schema.columns 
        WHERE table_name = _table 
        AND column_name = _column
    ) INTO _column_exists;
    
    IF NOT _column_exists THEN
        IF _default_value IS NULL AND _constraint IS NULL THEN
            EXECUTE format('ALTER TABLE %I ADD COLUMN %I %s', 
                         _table, _column, _datatype);
        ELSIF _constraint IS NULL THEN
            EXECUTE format('ALTER TABLE %I ADD COLUMN %I %s DEFAULT %s', 
                         _table, _column, _datatype, _default_value);
        ELSIF _default_value IS NULL THEN
            EXECUTE format('ALTER TABLE %I ADD COLUMN %I %s %s', 
                         _table, _column, _datatype, _constraint);
        ELSE
            EXECUTE format('ALTER TABLE %I ADD COLUMN %I %s DEFAULT %s %s', 
                         _table, _column, _datatype, _default_value, _constraint);
        END IF;
        
        RAISE NOTICE 'Added column %.% of type %', _table, _column, _datatype;
    END IF;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION drop_column_if_exists(
    _table TEXT,
    _column TEXT
) RETURNS VOID AS $$
DECLARE
    _column_exists BOOLEAN;
BEGIN
    SELECT EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_name = _table
        AND column_name = _column
    ) INTO _column_exists;

    IF _column_exists THEN
        EXECUTE format('ALTER TABLE %I DROP COLUMN %I',
                     _table, _column);
        RAISE NOTICE 'Dropped column %.%', _table, _column;
    END IF;
END;
$$ LANGUAGE plpgsql;

CREATE TABLE IF NOT EXISTS servers (
  server_id SERIAL PRIMARY KEY,
  server_disc_id TEXT UNIQUE NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

SELECT add_column_if_not_exists('servers', 'is_dm_channel', 'BOOLEAN', 'false');

SELECT add_column_if_not_exists('servers', 'registration_locale', 'TEXT');

CREATE INDEX IF NOT EXISTS idx_servers_is_dm_channel ON servers(is_dm_channel);

DROP TRIGGER IF EXISTS update_servers_timestamp ON servers;
CREATE TRIGGER update_servers_timestamp
BEFORE UPDATE ON servers
FOR EACH ROW
EXECUTE FUNCTION update_timestamp();

CREATE TABLE IF NOT EXISTS server_skills (
  skill_id SERIAL PRIMARY KEY,
  server_id INT NOT NULL REFERENCES servers(server_id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 64),
  name_key TEXT NOT NULL,
  purpose TEXT NOT NULL DEFAULT '' CHECK (char_length(purpose) <= 160),
  prompt TEXT NOT NULL CHECK (char_length(prompt) BETWEEN 1 AND 2000),
  UNIQUE (server_id, name_key)
);

CREATE TABLE IF NOT EXISTS personas (
  persona_id SERIAL PRIMARY KEY,
  server_id INT NOT NULL,
  persona_nickname TEXT NOT NULL,
  attribute_list TEXT[] DEFAULT '{}',
  sample_dialogues_in TEXT[] DEFAULT '{}', -- Array index is the soft id of each sample dialogue pair.
  sample_dialogues_out TEXT[] DEFAULT '{}',
  is_nsfw BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (server_id) REFERENCES servers(server_id) ON DELETE CASCADE
);

DROP TRIGGER IF EXISTS update_personas_timestamp ON personas;
CREATE TRIGGER update_personas_timestamp
BEFORE UPDATE ON personas
FOR EACH ROW
EXECUTE FUNCTION update_timestamp();

CREATE TABLE IF NOT EXISTS discord_managed_webhooks (
  managed_webhook_id SERIAL PRIMARY KEY,
  guild_disc_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  channel_disc_id TEXT NOT NULL,
  webhook_disc_id TEXT NOT NULL,
  webhook_token BYTEA NOT NULL,
  avatar_fingerprint TEXT,
  discord_avatar_hash TEXT,
  key_version INTEGER DEFAULT 1,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (kind, channel_disc_id),
  UNIQUE (webhook_disc_id)
);

SELECT add_column_if_not_exists('discord_managed_webhooks', 'avatar_fingerprint', 'TEXT');
SELECT add_column_if_not_exists('discord_managed_webhooks', 'discord_avatar_hash', 'TEXT');

CREATE INDEX IF NOT EXISTS idx_discord_managed_webhooks_guild ON discord_managed_webhooks(guild_disc_id);
CREATE INDEX IF NOT EXISTS idx_discord_managed_webhooks_channel ON discord_managed_webhooks(channel_disc_id);

DROP TRIGGER IF EXISTS update_discord_managed_webhooks_timestamp ON discord_managed_webhooks;
CREATE TRIGGER update_discord_managed_webhooks_timestamp
BEFORE UPDATE ON discord_managed_webhooks
FOR EACH ROW
EXECUTE FUNCTION update_timestamp();

SELECT add_column_if_not_exists('personas', 'is_alter', 'BOOLEAN', 'false');
SELECT add_column_if_not_exists('personas', 'webhook_avatar_url', 'TEXT');
SELECT add_column_if_not_exists('personas', 'persona_lineage_id', 'BIGINT');
SELECT add_column_if_not_exists('personas', 'is_pointer', 'BOOLEAN', 'false', 'NOT NULL');
SELECT add_column_if_not_exists('personas', 'preset_lineage_id', 'BIGINT');
SELECT add_column_if_not_exists('personas', 'preset_language', 'TEXT');
UPDATE personas SET is_pointer = false WHERE is_pointer IS NULL;
ALTER TABLE personas ALTER COLUMN is_pointer SET DEFAULT false;
ALTER TABLE personas ALTER COLUMN is_pointer SET NOT NULL;
-- NULL means the main-avatar fan-out reconciler has never synced this persona.
SELECT add_column_if_not_exists('personas', 'applied_avatar_hash', 'TEXT');
-- Copied from the preset at creation, so the preset's flag gates `/persona import`.
SELECT add_column_if_not_exists('personas', 'is_nsfw', 'BOOLEAN', 'false', 'NOT NULL');

CREATE TABLE IF NOT EXISTS persona_attributes (
  attribute_id SERIAL PRIMARY KEY,
  persona_id INT NOT NULL,
  attribute_order INT NOT NULL,
  attribute_text TEXT NOT NULL,
  is_public BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (persona_id) REFERENCES personas(persona_id) ON DELETE CASCADE,
  UNIQUE (persona_id, attribute_order),
  CHECK (attribute_order >= 1)
);

CREATE INDEX IF NOT EXISTS idx_persona_attributes_persona_public
  ON persona_attributes(persona_id, is_public, attribute_order);

INSERT INTO persona_attributes (persona_id, attribute_order, attribute_text, is_public)
SELECT
  p.persona_id,
  attr.ord::INT,
  attr.attribute_text,
  false
FROM personas p
CROSS JOIN LATERAL unnest(COALESCE(p.attribute_list, ARRAY[]::TEXT[]))
  WITH ORDINALITY AS attr(attribute_text, ord)
WHERE NOT EXISTS (
  SELECT 1
  FROM persona_attributes pa
  WHERE pa.persona_id = p.persona_id
)
ON CONFLICT (persona_id, attribute_order) DO NOTHING;

DROP TRIGGER IF EXISTS update_persona_attributes_timestamp ON persona_attributes;
CREATE TRIGGER update_persona_attributes_timestamp
BEFORE UPDATE ON persona_attributes
FOR EACH ROW
EXECUTE FUNCTION update_timestamp();

CREATE TABLE IF NOT EXISTS persona_sprites (
  sprite_id SERIAL PRIMARY KEY,
  persona_id INT NOT NULL,
  sprite_name TEXT NOT NULL,
  sprite_key TEXT NOT NULL,
  avatar_url TEXT NOT NULL,
  usage_instructions TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (persona_id) REFERENCES personas(persona_id) ON DELETE CASCADE,
  UNIQUE (persona_id, sprite_key),
  CHECK (char_length(btrim(sprite_name)) BETWEEN 1 AND 64),
  CHECK (char_length(btrim(sprite_key)) BETWEEN 1 AND 64),
  CHECK (char_length(usage_instructions) <= 1000)
);

CREATE INDEX IF NOT EXISTS idx_persona_sprites_persona
  ON persona_sprites(persona_id, sprite_key);

SELECT add_column_if_not_exists('persona_sprites', 'is_identity', 'BOOLEAN', 'false', 'NOT NULL');

DROP TRIGGER IF EXISTS update_persona_sprites_timestamp ON persona_sprites;
CREATE TRIGGER update_persona_sprites_timestamp
BEFORE UPDATE ON persona_sprites
FOR EACH ROW
EXECUTE FUNCTION update_timestamp();

-- Keyed by preset identity, not persona_id, so one row and one image serve every server's pointer persona.
CREATE TABLE IF NOT EXISTS preset_sprites (
  preset_sprite_id SERIAL PRIMARY KEY,
  preset_lineage_id BIGINT NOT NULL,
  preset_language TEXT NOT NULL,
  sprite_name TEXT NOT NULL,
  sprite_key TEXT NOT NULL,
  avatar_url TEXT NOT NULL,
  usage_instructions TEXT NOT NULL DEFAULT '',
  is_identity BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (preset_lineage_id, preset_language, sprite_key),
  CHECK (char_length(btrim(sprite_name)) BETWEEN 1 AND 64),
  CHECK (char_length(btrim(sprite_key)) BETWEEN 1 AND 64),
  CHECK (char_length(usage_instructions) <= 1000)
);

CREATE INDEX IF NOT EXISTS idx_preset_sprites_lineage_language
  ON preset_sprites(preset_lineage_id, preset_language);

DROP TRIGGER IF EXISTS update_preset_sprites_timestamp ON preset_sprites;
CREATE TRIGGER update_preset_sprites_timestamp
BEFORE UPDATE ON preset_sprites
FOR EACH ROW
EXECUTE FUNCTION update_timestamp();

-- Discord shows sprite messages under a clean name, so this table preserves the decorated sprite label for context rebuilding.
CREATE TABLE IF NOT EXISTS persona_sprite_messages (
  message_disc_id TEXT PRIMARY KEY,
  persona_id INT NOT NULL,
  sprite_name TEXT NOT NULL,
  channel_disc_id TEXT NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (persona_id) REFERENCES personas(persona_id) ON DELETE CASCADE,
  CHECK (char_length(btrim(sprite_name)) BETWEEN 1 AND 64)
);

CREATE INDEX IF NOT EXISTS idx_persona_sprite_messages_created
  ON persona_sprite_messages(created_at);

CREATE TABLE IF NOT EXISTS minimal_notice_refs (
  message_disc_id TEXT PRIMARY KEY,
  ref_kind TEXT NOT NULL CHECK (ref_kind IN ('server_memory', 'personal_memory', 'task', 'generation', 'voice', 'danbooru_tags', 'interaction_reason')),
  ref_id INT,
  generation_source JSONB,
  generation_prompt TEXT,
  notice_body TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT minimal_notice_refs_payload_check CHECK (
    (ref_kind = 'generation' AND ref_id IS NULL AND generation_source IS NOT NULL AND notice_body IS NULL)
    OR (
      ref_kind = 'voice' AND ref_id IS NULL AND generation_source IS NULL
      AND generation_prompt IS NOT NULL AND notice_body IS NULL
    )
    OR (
      ref_kind IN ('danbooru_tags', 'interaction_reason') AND ref_id IS NULL AND generation_source IS NULL
      AND generation_prompt IS NULL AND notice_body IS NOT NULL
    )
    OR (
      ref_kind IN ('server_memory', 'personal_memory', 'task')
      AND ref_id IS NOT NULL AND generation_source IS NULL AND generation_prompt IS NULL AND notice_body IS NULL
    )
  )
);

SELECT add_column_if_not_exists('minimal_notice_refs', 'generation_source', 'JSONB');
SELECT add_column_if_not_exists('minimal_notice_refs', 'generation_prompt', 'TEXT');
SELECT add_column_if_not_exists('minimal_notice_refs', 'notice_body', 'TEXT');

CREATE INDEX IF NOT EXISTS idx_minimal_notice_refs_created
  ON minimal_notice_refs(created_at);

-- START WITH 10000 keeps the low ID range reserved.
CREATE SEQUENCE IF NOT EXISTS persona_lineage_id_seq
	INCREMENT BY 1
	MINVALUE 10000
	START WITH 10000;

DO $$
BEGIN
	UPDATE personas
	SET persona_lineage_id = nextval('persona_lineage_id_seq')
	WHERE persona_lineage_id IS NULL;

	-- Lineage ID 0 is reserved for global memories, so no persona may hold it.
	UPDATE personas
	SET persona_lineage_id = nextval('persona_lineage_id_seq')
	WHERE persona_lineage_id = 0;
END $$;

ALTER TABLE personas
	ALTER COLUMN persona_lineage_id SET DEFAULT nextval('persona_lineage_id_seq');
ALTER TABLE personas
	ALTER COLUMN persona_lineage_id SET NOT NULL;

DO $$
DECLARE
  sequence_floor BIGINT;
BEGIN
  SELECT GREATEST(MAX(persona_lineage_id), 10000) INTO sequence_floor FROM personas;

  IF EXISTS (
    SELECT 1 FROM persona_lineage_id_seq
    WHERE last_value < sequence_floor OR (last_value = sequence_floor AND NOT is_called)
  ) THEN
    -- Alter the sequence so concurrent allocations wait until setval finishes.
    ALTER SEQUENCE persona_lineage_id_seq NO CYCLE;
    PERFORM setval('persona_lineage_id_seq', GREATEST(last_value, sequence_floor), true)
    FROM persona_lineage_id_seq;
  END IF;
END $$;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'personas_server_id_key'
    ) THEN
        ALTER TABLE personas DROP CONSTRAINT personas_server_id_key;
        RAISE NOTICE 'Dropped unique constraint personas_server_id_key to allow multiple personas per server';
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_personas_server_is_alter ON personas(server_id, is_alter);
CREATE INDEX IF NOT EXISTS idx_personas_persona_lineage_id ON personas(persona_lineage_id);
CREATE INDEX IF NOT EXISTS idx_personas_pointer_preset
  ON personas(preset_lineage_id, preset_language)
  WHERE is_pointer = true;

CREATE UNIQUE INDEX IF NOT EXISTS personas_one_main_per_server
  ON personas(server_id)
  WHERE is_alter = false;

-- Legacy databases can hold case-insensitive duplicate names, which must be renamed before the unique index below.
WITH ranked_persona_names AS (
	SELECT
		persona_id,
		server_id,
		ROW_NUMBER() OVER (
			PARTITION BY server_id, lower(btrim(persona_nickname))
			ORDER BY is_alter ASC, updated_at DESC NULLS LAST, persona_id DESC
		) AS name_rank
	FROM personas
)
UPDATE personas t
SET persona_nickname = t.persona_nickname || ' [dup-' || t.persona_id::TEXT || ']'
FROM ranked_persona_names r
WHERE t.persona_id = r.persona_id
  AND r.name_rank > 1;

CREATE UNIQUE INDEX IF NOT EXISTS idx_personas_server_nickname_ci_unique
ON personas(server_id, lower(btrim(persona_nickname)));

CREATE TABLE IF NOT EXISTS llms (
  llm_id SERIAL PRIMARY KEY,
  llm_provider TEXT NOT NULL,
  llm_codename TEXT NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'llms_llm_codename_key' AND contype = 'u'
  ) THEN
    ALTER TABLE llms DROP CONSTRAINT llms_llm_codename_key;
    RAISE NOTICE 'Dropped old unique constraint llms_llm_codename_key';
  END IF;
EXCEPTION
  WHEN OTHERS THEN
    RAISE NOTICE 'Could not drop llms_llm_codename_key (may not exist): %', SQLERRM;
END $$;

-- Codenames repeat across providers (gemini-2.5-flash on google and vertex), so uniqueness is per provider.
CREATE UNIQUE INDEX IF NOT EXISTS idx_llms_provider_codename
  ON llms(llm_provider, llm_codename);

SELECT add_column_if_not_exists('llms', 'is_smartest', 'BOOLEAN', 'false');
SELECT add_column_if_not_exists('llms', 'is_default', 'BOOLEAN', 'false');
SELECT add_column_if_not_exists('llms', 'is_reasoning', 'BOOLEAN', 'false');
SELECT add_column_if_not_exists('llms', 'is_scoped_registration', 'BOOLEAN', 'false');
SELECT add_column_if_not_exists('llms', 'is_deprecated', 'BOOLEAN', 'false');
SELECT add_column_if_not_exists('llms', 'is_free', 'BOOLEAN', 'false');
SELECT add_column_if_not_exists('llms', 'has_tools', 'BOOLEAN', 'false');
SELECT add_column_if_not_exists('llms', 'sees_images', 'BOOLEAN', 'false');
SELECT add_column_if_not_exists('llms', 'sees_videos', 'BOOLEAN', 'false');
SELECT add_column_if_not_exists('llms', 'sees_youtube', 'BOOLEAN', 'false');
SELECT add_column_if_not_exists('llms', 'is_uncensored', 'BOOLEAN', 'false');
SELECT add_column_if_not_exists('llms', 'supports_structoutput', 'BOOLEAN', 'false');
-- Per-provider required defaults: anthropic needs role alternation, and deepseek, zai, and zaicoding need prefix completion.
SELECT add_column_if_not_exists('llms', 'strict_role_alternation', 'BOOLEAN', 'false');
SELECT add_column_if_not_exists('llms', 'supports_prefix_completion', 'BOOLEAN', 'false');
SELECT add_column_if_not_exists('llms', 'supports_assistant_prefill', 'BOOLEAN', 'false', 'NOT NULL');
SELECT add_column_if_not_exists('llms', 'verbatim_tool_calling', 'BOOLEAN', 'false');
SELECT add_column_if_not_exists('llms', 'llm_description', 'TEXT');
SELECT add_column_if_not_exists('llms', 'descriptions', 'JSONB');
-- NULL is deliberate: OpenRouter prices come from its live API cache, and free or non-metered providers have no list price.
SELECT add_column_if_not_exists('llms', 'input_price_per_million', 'NUMERIC');
SELECT add_column_if_not_exists('llms', 'output_price_per_million', 'NUMERIC');
-- NULL means unknown, which skips history truncation and output clamping, so OpenRouter rows stay NULL and defer to its live capability cache.
SELECT add_column_if_not_exists('llms', 'context_window', 'INTEGER');
SELECT add_column_if_not_exists('llms', 'max_output_tokens', 'INTEGER');

DROP TRIGGER IF EXISTS update_llms_timestamp ON llms;

CREATE TABLE IF NOT EXISTS image_diffusion_models (
  diffusion_model_id SERIAL PRIMARY KEY,
  provider TEXT NOT NULL,
  codename TEXT NOT NULL,
  is_scoped_registration BOOLEAN DEFAULT false,
  model_description TEXT,
  descriptions JSONB,
  is_default BOOLEAN DEFAULT false,
  is_deprecated BOOLEAN DEFAULT false,
  is_free BOOLEAN DEFAULT false,
  is_uncensored BOOLEAN DEFAULT false,
  supports_txt2img BOOLEAN,
  supports_img2img BOOLEAN,
  supports_inpaint BOOLEAN,
  supports_negative_prompt BOOLEAN,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

SELECT add_column_if_not_exists('image_diffusion_models', 'is_scoped_registration', 'BOOLEAN', 'false');
SELECT add_column_if_not_exists('image_diffusion_models', 'descriptions', 'JSONB');

-- Nullable with no default: NULL means the model follows its provider's built-in image defaults.
SELECT add_column_if_not_exists('image_diffusion_models', 'supports_txt2img', 'BOOLEAN');
SELECT add_column_if_not_exists('image_diffusion_models', 'supports_img2img', 'BOOLEAN');
SELECT add_column_if_not_exists('image_diffusion_models', 'supports_inpaint', 'BOOLEAN');
SELECT add_column_if_not_exists('image_diffusion_models', 'supports_negative_prompt', 'BOOLEAN');

DROP TRIGGER IF EXISTS update_image_diffusion_models_timestamp ON image_diffusion_models;

CREATE INDEX IF NOT EXISTS idx_image_diffusion_models_provider ON image_diffusion_models(provider);
CREATE INDEX IF NOT EXISTS idx_image_diffusion_models_default ON image_diffusion_models(is_default, is_deprecated);
CREATE UNIQUE INDEX IF NOT EXISTS idx_image_diffusion_models_provider_codename
  ON image_diffusion_models(provider, codename);

CREATE TABLE IF NOT EXISTS video_generation_models (
  video_model_id SERIAL PRIMARY KEY,
  provider TEXT NOT NULL,
  codename TEXT NOT NULL,
  is_scoped_registration BOOLEAN DEFAULT false,
  model_description TEXT,
  descriptions JSONB,
  is_default BOOLEAN DEFAULT false,
  is_deprecated BOOLEAN DEFAULT false,
  is_free BOOLEAN DEFAULT false,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

SELECT add_column_if_not_exists('video_generation_models', 'is_scoped_registration', 'BOOLEAN', 'false');
SELECT add_column_if_not_exists('video_generation_models', 'descriptions', 'JSONB');

DROP TRIGGER IF EXISTS update_video_generation_models_timestamp ON video_generation_models;

CREATE INDEX IF NOT EXISTS idx_video_generation_models_provider ON video_generation_models(provider);
CREATE INDEX IF NOT EXISTS idx_video_generation_models_default ON video_generation_models(is_default, is_deprecated);
CREATE UNIQUE INDEX IF NOT EXISTS idx_video_generation_models_provider_codename
  ON video_generation_models(provider, codename);

CREATE TABLE IF NOT EXISTS decision_models (
  decision_model_id SERIAL PRIMARY KEY,
  provider TEXT NOT NULL,
  codename TEXT NOT NULL,
  descriptions JSONB,
  is_scoped_registration BOOLEAN NOT NULL DEFAULT false,
  is_default BOOLEAN NOT NULL DEFAULT false,
  is_deprecated BOOLEAN NOT NULL DEFAULT false,
  input_token_limit INT NOT NULL CHECK (input_token_limit BETWEEN 512 AND 10000000),
  sees_images BOOLEAN NOT NULL DEFAULT false,
  supported_primitives JSONB NOT NULL DEFAULT '["predicate", "choice"]'::jsonb
    CHECK (supported_primitives IN ('["predicate"]'::jsonb, '["predicate", "choice"]'::jsonb)),
  input_price_per_million NUMERIC CHECK (input_price_per_million >= 0),
  output_price_per_million NUMERIC CHECK (output_price_per_million >= 0),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (provider, codename)
);
CREATE INDEX IF NOT EXISTS idx_decision_models_provider ON decision_models(provider);

CREATE TABLE IF NOT EXISTS embedding_models (
  embedding_model_id SERIAL PRIMARY KEY,
  provider TEXT NOT NULL,
  codename TEXT NOT NULL,
  model_family TEXT NOT NULL,
  is_scoped_registration BOOLEAN DEFAULT false,
  model_description TEXT,
  descriptions JSONB,
  is_default BOOLEAN DEFAULT false,
  is_deprecated BOOLEAN DEFAULT false,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

SELECT add_column_if_not_exists('embedding_models', 'is_scoped_registration', 'BOOLEAN', 'false');
SELECT add_column_if_not_exists('embedding_models', 'descriptions', 'JSONB');

DROP TRIGGER IF EXISTS update_embedding_models_timestamp ON embedding_models;

CREATE INDEX IF NOT EXISTS idx_embedding_models_provider ON embedding_models(provider);
CREATE INDEX IF NOT EXISTS idx_embedding_models_default ON embedding_models(is_default, is_deprecated);
CREATE INDEX IF NOT EXISTS idx_embedding_models_family ON embedding_models(model_family);
CREATE UNIQUE INDEX IF NOT EXISTS idx_embedding_models_provider_codename
  ON embedding_models(provider, codename);

SELECT add_column_if_not_exists('image_diffusion_models', 'is_scoped_registration', 'BOOLEAN', 'false');
SELECT add_column_if_not_exists('video_generation_models', 'is_scoped_registration', 'BOOLEAN', 'false');
SELECT add_column_if_not_exists('embedding_models', 'is_scoped_registration', 'BOOLEAN', 'false');

DO $$
BEGIN
  ALTER TABLE image_diffusion_models DROP CONSTRAINT IF EXISTS image_diffusion_models_codename_key;
  DROP INDEX IF EXISTS image_diffusion_models_codename_key;

  ALTER TABLE video_generation_models DROP CONSTRAINT IF EXISTS video_generation_models_codename_key;
  DROP INDEX IF EXISTS video_generation_models_codename_key;

  ALTER TABLE embedding_models DROP CONSTRAINT IF EXISTS embedding_models_codename_key;
  DROP INDEX IF EXISTS embedding_models_codename_key;
EXCEPTION
  WHEN undefined_table THEN
    RAISE NOTICE 'Model metadata table missing while relaxing codename uniqueness; skipping';
END $$;

CREATE TABLE IF NOT EXISTS persona_configs (
  persona_id INT PRIMARY KEY,
  trigger_words TEXT[] DEFAULT '{}',
  persona_prompt TEXT NULL,
  preserve_preset_identity BOOLEAN NOT NULL DEFAULT false,
  preserve_preset_triggers BOOLEAN NOT NULL DEFAULT false,
  reward_conditioning_enabled BOOLEAN DEFAULT true,
  punish_conditioning_enabled BOOLEAN DEFAULT true,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (persona_id) REFERENCES personas(persona_id) ON DELETE CASCADE
);

DROP TRIGGER IF EXISTS update_persona_configs_timestamp ON persona_configs;
CREATE TRIGGER update_persona_configs_timestamp
BEFORE UPDATE ON persona_configs
FOR EACH ROW
EXECUTE FUNCTION update_timestamp();

INSERT INTO persona_configs (persona_id)
SELECT persona_id FROM personas
ON CONFLICT (persona_id) DO NOTHING;

SELECT add_column_if_not_exists('persona_configs', 'reward_conditioning_enabled', 'BOOLEAN', 'true');
SELECT add_column_if_not_exists('persona_configs', 'punish_conditioning_enabled', 'BOOLEAN', 'true');
SELECT add_column_if_not_exists('persona_configs', 'preserve_preset_identity', 'BOOLEAN', 'false', 'NOT NULL');
SELECT add_column_if_not_exists('persona_configs', 'preserve_preset_triggers', 'BOOLEAN', 'false', 'NOT NULL');

-- NULL inherits server_chat_configs, and the check below requires all five to be NULL or all set.
SELECT add_column_if_not_exists('persona_configs', 'humanizer_streaming_enabled', 'BOOLEAN');
SELECT add_column_if_not_exists('persona_configs', 'humanizer_pacing_enabled', 'BOOLEAN');
SELECT add_column_if_not_exists('persona_configs', 'humanizer_sentence_split_enabled', 'BOOLEAN');
SELECT add_column_if_not_exists('persona_configs', 'humanizer_lowercase_enabled', 'BOOLEAN');
SELECT add_column_if_not_exists('persona_configs', 'humanizer_punctuation_split_enabled', 'BOOLEAN');
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'persona_configs_humanizer_override_complete') THEN
    ALTER TABLE persona_configs ADD CONSTRAINT persona_configs_humanizer_override_complete CHECK (
      num_nulls(
        humanizer_streaming_enabled,
        humanizer_pacing_enabled,
        humanizer_sentence_split_enabled,
        humanizer_lowercase_enabled,
        humanizer_punctuation_split_enabled
      ) IN (0, 5)
    );
  END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS persona_presets (
  persona_preset_id SERIAL PRIMARY KEY,
  persona_preset_name TEXT NOT NULL UNIQUE,
  persona_preset_desc TEXT NOT NULL,
  preset_lineage_id BIGINT,
  preset_attribute_list TEXT[] DEFAULT '{}',
  preset_attribute_public_flags BOOLEAN[] DEFAULT '{}',
  preset_sample_dialogues_in TEXT[] DEFAULT '{}', -- Array index is the soft id of each sample dialogue pair.
  preset_sample_dialogues_out TEXT[] DEFAULT '{}',
  preset_language TEXT NOT NULL,
  preset_gemini_live_voice_name TEXT,
  preset_trigger_words TEXT[] DEFAULT '{}',
  preset_naming_config JSONB NOT NULL DEFAULT '{"prefixes":{},"suffixes":{},"addressTerms":{}}'::JSONB,
  is_nsfw BOOLEAN NOT NULL DEFAULT false,
  natural_nudge_idle_nudges JSONB NOT NULL DEFAULT '[]'::JSONB
    CHECK (jsonb_typeof(natural_nudge_idle_nudges) = 'array' AND jsonb_array_length(natural_nudge_idle_nudges) <= 20),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

DROP TRIGGER IF EXISTS update_persona_presets_timestamp ON persona_presets;

SELECT add_column_if_not_exists('persona_presets', 'preset_avatar_path', 'TEXT');
SELECT add_column_if_not_exists('persona_presets', 'preset_trigger_words', 'TEXT[]', 'ARRAY[]::TEXT[]');
SELECT add_column_if_not_exists('persona_presets', 'preset_lineage_id', 'BIGINT');
SELECT add_column_if_not_exists('persona_presets', 'preset_attribute_public_flags', 'BOOLEAN[]', 'ARRAY[]::BOOLEAN[]');
SELECT add_column_if_not_exists('persona_presets', 'preset_avatar_shared_url', 'TEXT');
SELECT add_column_if_not_exists('persona_presets', 'preset_avatar_hash', 'TEXT');
SELECT add_column_if_not_exists('persona_presets', 'preset_char_ref_shared_url', 'TEXT');
SELECT add_column_if_not_exists('persona_presets', 'preset_gemini_live_voice_name', 'TEXT');
SELECT add_column_if_not_exists('persona_presets', 'preset_naming_config', 'JSONB', '''{"prefixes":{},"suffixes":{},"addressTerms":{}}''::JSONB', 'NOT NULL');
-- Hidden from `/persona default`, which only `/nsfw persona default` lists.
SELECT add_column_if_not_exists('persona_presets', 'is_nsfw', 'BOOLEAN', 'false', 'NOT NULL');
SELECT add_column_if_not_exists('persona_presets', 'natural_nudge_interests', 'JSONB', '''[]''::JSONB', 'NOT NULL');
SELECT add_column_if_not_exists('persona_presets', 'natural_nudge_talkativeness', 'SMALLINT', '2', 'NOT NULL');
-- Pointer personas read this list until they snapshot their own copy.
SELECT add_column_if_not_exists(
  'persona_presets',
  'natural_nudge_idle_nudges',
  'JSONB',
  '''[]''::JSONB',
  'NOT NULL CHECK (jsonb_typeof(natural_nudge_idle_nudges) = ''array'' AND jsonb_array_length(natural_nudge_idle_nudges) <= 20)'
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_persona_presets_lineage_language_unique
  ON persona_presets(preset_lineage_id, preset_language)
  WHERE preset_lineage_id IS NOT NULL;


CREATE TABLE IF NOT EXISTS system_prompt_presets (
  system_prompt_preset_id SERIAL PRIMARY KEY,
  system_prompt_preset_name TEXT NOT NULL UNIQUE,
  system_prompt_preset_desc TEXT NOT NULL,
  descriptions JSONB,
  display_names JSONB,
  preset_prompt_text TEXT NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

DROP TRIGGER IF EXISTS update_system_prompt_presets_timestamp ON system_prompt_presets;
SELECT add_column_if_not_exists('system_prompt_presets', 'descriptions', 'JSONB');
SELECT add_column_if_not_exists('system_prompt_presets', 'display_names', 'JSONB');

CREATE TABLE IF NOT EXISTS server_emojis (
  server_emoji_id SERIAL PRIMARY KEY,
  server_id INT NOT NULL,
  emoji_disc_id TEXT NOT NULL,
  emoji_name TEXT NOT NULL,
  emoji_desc TEXT DEFAULT '',
  emotion_key TEXT,
  is_global BOOLEAN DEFAULT false,
  is_animated BOOLEAN DEFAULT false,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (server_id, emoji_disc_id),
  FOREIGN KEY (server_id) REFERENCES servers(server_id) ON DELETE CASCADE
);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'server_emojis'
        AND column_name = 'emoji_desc'
    ) THEN
        ALTER TABLE server_emojis ADD COLUMN emoji_desc TEXT DEFAULT '';
        RAISE NOTICE 'Added server_emojis.emoji_desc column';
    END IF;
END $$;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'server_emojis'
        AND column_name = 'emotion_key'
        AND is_nullable = 'NO'
    ) THEN
        ALTER TABLE server_emojis ALTER COLUMN emotion_key DROP NOT NULL;
        RAISE NOTICE 'Made server_emojis.emotion_key nullable';
    END IF;
END $$;

DROP TRIGGER IF EXISTS update_server_emojis_timestamp ON server_emojis;

CREATE TABLE IF NOT EXISTS server_stickers (
  server_sticker_id SERIAL PRIMARY KEY,
  server_id INT NOT NULL,
  sticker_disc_id TEXT NOT NULL,
  sticker_name TEXT NOT NULL,
  sticker_desc TEXT DEFAULT '',
  emotion_key TEXT,
  is_global BOOLEAN DEFAULT false,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (server_id, sticker_disc_id),
  FOREIGN KEY (server_id) REFERENCES servers(server_id) ON DELETE CASCADE
);

SELECT add_column_if_not_exists('server_stickers', 'sticker_format', 'INT', '1'); -- Discord sticker format 1 is PNG.
SELECT drop_column_if_exists('server_stickers', 'is_animated');

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'server_stickers'
        AND column_name = 'emotion_key'
        AND is_nullable = 'NO'
    ) THEN
        ALTER TABLE server_stickers ALTER COLUMN emotion_key DROP NOT NULL;
        RAISE NOTICE 'Made server_stickers.emotion_key nullable';
    END IF;
END $$;

DROP TRIGGER IF EXISTS update_server_stickers_timestamp ON server_stickers;

CREATE UNIQUE INDEX IF NOT EXISTS idx_personas_id_server ON personas(persona_id, server_id);

CREATE TABLE IF NOT EXISTS custom_expressions (
  custom_expression_id UUID PRIMARY KEY,
  server_id INT NOT NULL REFERENCES servers(server_id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 100),
  name_key TEXT NOT NULL CHECK (char_length(name_key) > 0),
  description TEXT NOT NULL CHECK (char_length(btrim(description)) BETWEEN 1 AND 500),
  emotion_key TEXT NOT NULL,
  source_kind TEXT NOT NULL CHECK (source_kind IN ('link', 'upload')),
  delivery_kind TEXT NOT NULL CHECK (delivery_kind IN ('link', 'stored')),
  original_link TEXT,
  storage_reference TEXT,
  mime_type TEXT,
  extension TEXT,
  byte_size INT CHECK (byte_size BETWEEN 1 AND 10485760),
  restricted BOOLEAN NOT NULL DEFAULT false,
  revision INT NOT NULL DEFAULT 1 CHECK (revision > 0),
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (server_id, name_key),
  UNIQUE (custom_expression_id, server_id),
  CHECK ((source_kind = 'link' AND original_link IS NOT NULL) OR
         (source_kind = 'upload' AND original_link IS NULL)),
  CHECK ((delivery_kind = 'link' AND source_kind = 'link' AND storage_reference IS NULL) OR
         (delivery_kind = 'stored' AND storage_reference IS NOT NULL AND mime_type IS NOT NULL
          AND extension IS NOT NULL AND byte_size IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS custom_expression_personas (
  custom_expression_id UUID NOT NULL,
  server_id INT NOT NULL,
  persona_id INT NOT NULL,
  PRIMARY KEY (custom_expression_id, persona_id),
  FOREIGN KEY (custom_expression_id, server_id)
    REFERENCES custom_expressions(custom_expression_id, server_id) ON DELETE CASCADE,
  FOREIGN KEY (persona_id, server_id) REFERENCES personas(persona_id, server_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_custom_expression_personas_persona ON custom_expression_personas(persona_id);

DROP TRIGGER IF EXISTS update_custom_expressions_timestamp ON custom_expressions;
CREATE TRIGGER update_custom_expressions_timestamp
BEFORE UPDATE ON custom_expressions
FOR EACH ROW EXECUTE FUNCTION update_timestamp();

CREATE TABLE IF NOT EXISTS users (
  user_id SERIAL PRIMARY KEY,
  user_disc_id TEXT UNIQUE NOT NULL,
  language_pref TEXT DEFAULT 'en-US',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

SELECT add_column_if_not_exists('users', 'registration_locale', 'TEXT');

-- NULL means never configured while "none" is an explicit opt-out, and the registry rejects unknown services.
SELECT add_column_if_not_exists('users', 'message_proxy_service', 'TEXT');
SELECT add_column_if_not_exists('users', 'message_proxy_instance_id', 'TEXT');

DROP TRIGGER IF EXISTS update_users_timestamp ON users;
CREATE TRIGGER update_users_timestamp
BEFORE UPDATE ON users
FOR EACH ROW
EXECUTE FUNCTION update_timestamp();

-- Level 0 is minimal privacy, 1 partial, and 2 full opt-out.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'users' AND column_name = 'privacy_level'
    ) THEN
        ALTER TABLE users ADD COLUMN privacy_level INTEGER DEFAULT 0;
        RAISE NOTICE 'Added users.privacy_level column';
    END IF;

    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'users' AND column_name = 'privacy_opt_out'
    ) THEN
        UPDATE users
        SET privacy_level = CASE
            WHEN privacy_opt_out = true THEN 2
            WHEN privacy_opt_out = false THEN 0
            ELSE 0
        END
        WHERE privacy_opt_out IS NOT NULL;

        RAISE NOTICE 'Migrated privacy_opt_out to privacy_level';

        ALTER TABLE users DROP COLUMN IF EXISTS privacy_opt_out;
        RAISE NOTICE 'Dropped deprecated privacy_opt_out column';
    END IF;

    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'users'
        AND column_name = 'privacy_level'
        AND is_nullable = 'YES'
    ) THEN
        UPDATE users SET privacy_level = 0 WHERE privacy_level IS NULL;

        ALTER TABLE users ALTER COLUMN privacy_level SET NOT NULL;

        ALTER TABLE users DROP CONSTRAINT IF EXISTS users_privacy_level_check;
        ALTER TABLE users ADD CONSTRAINT users_privacy_level_check
            CHECK (privacy_level IN (0, 1, 2));

        RAISE NOTICE 'Applied constraints to privacy_level column';
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS server_lorebooks (
  lorebook_id SERIAL PRIMARY KEY,
  server_id INT NOT NULL REFERENCES servers(server_id) ON DELETE CASCADE,
  name VARCHAR(128) NOT NULL CHECK (length(trim(name)) > 0),
  enabled BOOLEAN NOT NULL DEFAULT true,
  channel_disc_ids TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  UNIQUE (server_id, name)
);

SELECT add_column_if_not_exists('server_lorebooks', 'enabled', 'BOOLEAN', 'true');
SELECT add_column_if_not_exists('server_lorebooks', 'channel_disc_ids', 'TEXT[]', 'ARRAY[]::TEXT[]');

CREATE TABLE IF NOT EXISTS persona_lorebook_entries (
  entry_id SERIAL PRIMARY KEY,
  server_id INT NOT NULL REFERENCES servers(server_id) ON DELETE CASCADE,
  persona_lineage_id BIGINT,
  lorebook_name VARCHAR(128),
  title VARCHAR(128) NOT NULL,
  content TEXT NOT NULL,
  keys TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  secondary_keys TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  selective_logic INT NOT NULL DEFAULT 0 CHECK (selective_logic BETWEEN 0 AND 3),
  scan_depth INT NOT NULL DEFAULT 5 CHECK (scan_depth BETWEEN 1 AND 100),
  trigger_chance INT NOT NULL DEFAULT 100 CHECK (trigger_chance BETWEEN 0 AND 100),
  insertion_order INT NOT NULL DEFAULT 100,
  placement SMALLINT NOT NULL DEFAULT 0 CHECK (placement IN (0, 1)),
  constant BOOLEAN NOT NULL DEFAULT false,
  enabled BOOLEAN NOT NULL DEFAULT true,
  channel_disc_ids TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT persona_lorebook_entries_activatable CHECK (constant OR cardinality(keys) > 0)
);

DO $$
BEGIN
  PERFORM add_column_if_not_exists('persona_lorebook_entries', 'lorebook_name', 'VARCHAR(128)', NULL);
  INSERT INTO server_lorebooks (server_id, name)
  SELECT DISTINCT server_id, 'General' FROM persona_lorebook_entries
    WHERE persona_lineage_id IS NULL AND lorebook_name IS NULL
  ON CONFLICT (server_id, name) DO NOTHING;
  UPDATE persona_lorebook_entries SET lorebook_name = 'General'
  WHERE persona_lineage_id IS NULL AND lorebook_name IS NULL;
  ALTER TABLE persona_lorebook_entries DROP CONSTRAINT IF EXISTS persona_lorebook_entries_book;
  ALTER TABLE persona_lorebook_entries ADD CONSTRAINT persona_lorebook_entries_book
    FOREIGN KEY (server_id, lorebook_name) REFERENCES server_lorebooks(server_id, name)
    ON UPDATE CASCADE ON DELETE CASCADE;
  ALTER TABLE persona_lorebook_entries DROP CONSTRAINT IF EXISTS persona_lorebook_entries_book_scope;
  ALTER TABLE persona_lorebook_entries ADD CONSTRAINT persona_lorebook_entries_book_scope
    CHECK ((persona_lineage_id IS NULL) = (lorebook_name IS NOT NULL));
  ALTER TABLE persona_lorebook_entries DROP CONSTRAINT IF EXISTS persona_lorebook_entries_trigger_chance_check;
  ALTER TABLE persona_lorebook_entries ADD CONSTRAINT persona_lorebook_entries_trigger_chance_check
    CHECK (trigger_chance BETWEEN 0 AND 100);
END $$;

CREATE INDEX IF NOT EXISTS idx_persona_lorebook_entries_scope
  ON persona_lorebook_entries (server_id, persona_lineage_id, enabled);

DROP TRIGGER IF EXISTS update_persona_lorebook_entries_timestamp ON persona_lorebook_entries;
CREATE TRIGGER update_persona_lorebook_entries_timestamp
BEFORE UPDATE ON persona_lorebook_entries
FOR EACH ROW
EXECUTE FUNCTION update_timestamp();

CREATE TABLE IF NOT EXISTS server_memories (
  server_memory_id SERIAL PRIMARY KEY,
  server_id INT NOT NULL,
  persona_id INT,
  persona_lineage_id BIGINT NOT NULL,
  user_id INT,
  content TEXT NOT NULL,
  tags TEXT[] DEFAULT '{}',
  channel_disc_ids TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[], -- Empty means the memory is active in every channel.
  decay_days INT NOT NULL DEFAULT 0,
  decay_counted_on DATE,
  reinforced_on DATE,
  manually_written BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE SET NULL,
  FOREIGN KEY (server_id) REFERENCES servers(server_id) ON DELETE CASCADE
);
SELECT add_column_if_not_exists('server_memories', 'decay_days', 'INT', '0', 'NOT NULL');
SELECT add_column_if_not_exists('server_memories', 'decay_counted_on', 'DATE');
SELECT add_column_if_not_exists('server_memories', 'reinforced_on', 'DATE');
SELECT add_column_if_not_exists('server_memories', 'manually_written', 'BOOLEAN', 'false', 'NOT NULL');

SELECT add_column_if_not_exists('server_memories', 'persona_id', 'INTEGER');
SELECT add_column_if_not_exists('server_memories', 'persona_lineage_id', 'BIGINT');
SELECT add_column_if_not_exists('server_memories', 'tags', 'TEXT[]', 'ARRAY[]::TEXT[]');
SELECT add_column_if_not_exists('server_memories', 'channel_disc_ids', 'TEXT[]', 'ARRAY[]::TEXT[]', 'NOT NULL');

-- Unresolved rows stay active in every channel until the startup backfill or an admin resolves them.
CREATE TABLE IF NOT EXISTS legacy_channel_scope_tags (
  source_table TEXT NOT NULL CHECK (source_table IN ('documents', 'server_memories', 'persona_lorebook_entries')),
  row_id INT NOT NULL,
  server_id INT NOT NULL,
  channel_tags TEXT[] NOT NULL,
  resolved_at TIMESTAMPTZ,
  PRIMARY KEY (source_table, row_id)
);
ALTER TABLE legacy_channel_scope_tags DROP CONSTRAINT IF EXISTS legacy_channel_scope_tags_source_table_check;
ALTER TABLE legacy_channel_scope_tags ADD CONSTRAINT legacy_channel_scope_tags_source_table_check
  CHECK (source_table IN ('documents', 'server_memories', 'persona_lorebook_entries'));

DO $$
BEGIN
	UPDATE server_memories sm
	SET persona_id = main.persona_id
	FROM (
		SELECT DISTINCT ON (server_id)
			server_id,
			persona_id
		FROM personas
		WHERE is_alter = false
		ORDER BY server_id, updated_at DESC NULLS LAST, persona_id DESC
	) main
	WHERE sm.persona_id IS NULL
	  AND sm.server_id = main.server_id;
END $$;

DO $$
BEGIN
	UPDATE server_memories sm
	SET persona_lineage_id = t.persona_lineage_id
	FROM personas t
	WHERE sm.persona_lineage_id IS NULL
	  AND sm.persona_id = t.persona_id;
END $$;

DO $$
BEGIN
	UPDATE server_memories sm
	SET persona_lineage_id = main.persona_lineage_id
	FROM (
		SELECT DISTINCT ON (server_id)
			server_id,
			persona_lineage_id
		FROM personas
		WHERE is_alter = false
		ORDER BY server_id, updated_at DESC NULLS LAST, persona_id DESC
	) main
	WHERE sm.persona_lineage_id IS NULL
	  AND sm.server_id = main.server_id;
END $$;

-- Some servers have no main persona, so their rows fall back to any persona's lineage.
DO $$
BEGIN
	UPDATE server_memories sm
	SET persona_lineage_id = fallback.persona_lineage_id
	FROM (
		SELECT DISTINCT ON (server_id)
			server_id,
			persona_lineage_id
		FROM personas
		ORDER BY server_id, is_alter ASC, updated_at DESC NULLS LAST, persona_id DESC
	) fallback
	WHERE sm.persona_lineage_id IS NULL
	  AND sm.server_id = fallback.server_id;
END $$;

-- Orphaned persona_id values would block the foreign key added below.
UPDATE server_memories sm
SET persona_id = NULL
WHERE sm.persona_id IS NOT NULL
  AND NOT EXISTS (
  	SELECT 1
    FROM personas t
    WHERE t.persona_id = sm.persona_id
  );

DO $$
DECLARE
	unresolved_count INTEGER;
BEGIN
	SELECT COUNT(*) INTO unresolved_count
	FROM server_memories
	WHERE persona_lineage_id IS NULL;

	IF unresolved_count = 0 THEN
		ALTER TABLE server_memories
		ALTER COLUMN persona_lineage_id SET NOT NULL;
	ELSE
		RAISE NOTICE 'Skipping NOT NULL on server_memories.persona_lineage_id: % unresolved rows remain', unresolved_count;
	END IF;
END $$;

DO $$
DECLARE
	fk_delete_action CHAR;
BEGIN
	SELECT c.confdeltype
	INTO fk_delete_action
	FROM pg_constraint c
	WHERE c.conname = 'server_memories_persona_id_fkey'
	LIMIT 1;

	IF fk_delete_action IS NULL THEN
		ALTER TABLE server_memories
		ADD CONSTRAINT server_memories_persona_id_fkey
		FOREIGN KEY (persona_id)
		REFERENCES personas(persona_id)
		ON DELETE SET NULL;
	ELSIF fk_delete_action <> 'n' THEN
		ALTER TABLE server_memories
		DROP CONSTRAINT server_memories_persona_id_fkey;
		ALTER TABLE server_memories
		ADD CONSTRAINT server_memories_persona_id_fkey
		FOREIGN KEY (persona_id)
		REFERENCES personas(persona_id)
		ON DELETE SET NULL;
	END IF;
END $$;

DROP TRIGGER IF EXISTS update_server_memories_timestamp ON server_memories;
CREATE INDEX IF NOT EXISTS idx_server_memories_persona_id ON server_memories(persona_id);
CREATE INDEX IF NOT EXISTS idx_server_memories_persona_created_at ON server_memories(persona_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_server_memories_lineage_id ON server_memories(persona_lineage_id);
CREATE INDEX IF NOT EXISTS idx_server_memories_server_lineage_created_at ON server_memories(server_id, persona_lineage_id, created_at DESC);

CREATE TABLE IF NOT EXISTS conditioning_history (
  conditioning_id SERIAL PRIMARY KEY,
  server_id INT NOT NULL,
  persona_lineage_id BIGINT NOT NULL,
  conditioning_type TEXT NOT NULL CHECK (conditioning_type IN ('reward', 'punish')),
  action_key TEXT NOT NULL,
  action_text TEXT,
  reason_text TEXT NOT NULL,
  reason_normalized TEXT NOT NULL,
  user_id INT,
  actor_persona_id INT REFERENCES personas(persona_id) ON DELETE CASCADE,
  count INT NOT NULL DEFAULT 1 CHECK (count >= 1),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT conditioning_history_actor_check CHECK ((user_id IS NOT NULL) <> (actor_persona_id IS NOT NULL)),
  FOREIGN KEY (server_id) REFERENCES servers(server_id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
);

SELECT add_column_if_not_exists('conditioning_history', 'actor_persona_id', 'INT REFERENCES personas(persona_id) ON DELETE CASCADE');
ALTER TABLE conditioning_history ALTER COLUMN user_id DROP NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'conditioning_history_actor_check'
    AND conrelid = 'conditioning_history'::regclass) THEN
    ALTER TABLE conditioning_history ADD CONSTRAINT conditioning_history_actor_check
      CHECK ((user_id IS NOT NULL) <> (actor_persona_id IS NOT NULL));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_conditioning_history_persona_actor_unique
  ON conditioning_history(server_id, persona_lineage_id, conditioning_type, action_key, reason_normalized, actor_persona_id);

DROP TRIGGER IF EXISTS update_conditioning_history_timestamp ON conditioning_history;
CREATE TRIGGER update_conditioning_history_timestamp
BEFORE UPDATE ON conditioning_history
FOR EACH ROW
EXECUTE FUNCTION update_timestamp();

CREATE UNIQUE INDEX IF NOT EXISTS idx_conditioning_history_unique
ON conditioning_history(server_id, persona_lineage_id, conditioning_type, action_key, reason_normalized, user_id);

CREATE INDEX IF NOT EXISTS idx_conditioning_history_server_lineage_type_updated
ON conditioning_history(server_id, persona_lineage_id, conditioning_type, updated_at DESC);

-- Migration 023 is marked applied but never runs on a clean schema, so fresh installs need this column here.
SELECT add_column_if_not_exists('conditioning_history', 'action_text', 'TEXT');

CREATE INDEX IF NOT EXISTS idx_conditioning_history_server_lineage_updated
ON conditioning_history(server_id, persona_lineage_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS personal_memories (
  personal_memory_id SERIAL PRIMARY KEY,
  user_id INT NOT NULL,
  persona_lineage_id BIGINT NOT NULL,
  content TEXT NOT NULL,
  tags TEXT[] DEFAULT '{}',
  decay_days INT NOT NULL DEFAULT 0,
  decay_counted_on DATE,
  reinforced_on DATE,
  manually_written BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
);
SELECT add_column_if_not_exists('personal_memories', 'decay_days', 'INT', '0', 'NOT NULL');
SELECT add_column_if_not_exists('personal_memories', 'decay_counted_on', 'DATE');
SELECT add_column_if_not_exists('personal_memories', 'reinforced_on', 'DATE');
SELECT add_column_if_not_exists('personal_memories', 'manually_written', 'BOOLEAN', 'false', 'NOT NULL');

SELECT add_column_if_not_exists('personal_memories', 'tags', 'TEXT[]', 'ARRAY[]::TEXT[]');

DROP TRIGGER IF EXISTS update_personal_memories_timestamp ON personal_memories;
CREATE TRIGGER update_personal_memories_timestamp
BEFORE UPDATE ON personal_memories
FOR EACH ROW
EXECUTE FUNCTION update_timestamp();

-- The column check makes this backfill run once, since the legacy column is dropped at the end.
DO $$
BEGIN
	IF EXISTS (
		SELECT 1 FROM information_schema.columns
		WHERE table_name = 'users' AND column_name = 'personal_memories'
	) THEN
		-- EXECUTE defers parsing so the legacy column reference is validated only when this branch runs.
		EXECUTE $migration$
			INSERT INTO personal_memories (user_id, persona_lineage_id, content, created_at, updated_at)
			SELECT
				u.user_id,
				0::BIGINT,
				legacy_memory,
				COALESCE(u.updated_at, CURRENT_TIMESTAMP),
				COALESCE(u.updated_at, CURRENT_TIMESTAMP)
			FROM users u
			CROSS JOIN LATERAL unnest(COALESCE(u.personal_memories, ARRAY[]::TEXT[])) AS legacy_memory
			WHERE NOT EXISTS (
				SELECT 1
				FROM personal_memories pm
				WHERE pm.user_id = u.user_id
				  AND pm.persona_lineage_id = 0
				  AND pm.content = legacy_memory
			)
		$migration$;

		ALTER TABLE users DROP COLUMN personal_memories;
	END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_personal_memories_user_lineage_created_at
ON personal_memories(user_id, persona_lineage_id, created_at DESC);

CREATE TABLE IF NOT EXISTS personalization_blacklist (
  server_id INT NOT NULL,
  user_disc_id TEXT NOT NULL, -- No FK to users, so the opt-out survives account deletion.
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (server_id, user_disc_id),
  FOREIGN KEY (server_id) REFERENCES servers(server_id) ON DELETE CASCADE
);

DROP TRIGGER IF EXISTS update_personalization_blacklist_timestamp ON personalization_blacklist;
CREATE TRIGGER update_personalization_blacklist_timestamp
BEFORE UPDATE ON personalization_blacklist
FOR EACH ROW
EXECUTE FUNCTION update_timestamp();

CREATE TABLE IF NOT EXISTS persona_jails (
  persona_id INT PRIMARY KEY REFERENCES personas(persona_id) ON DELETE CASCADE,
  channel_disc_id TEXT NOT NULL,
  jailed_by INT REFERENCES users(user_id) ON DELETE SET NULL,
  reason TEXT NOT NULL,
  jailed_at TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  release_at TIMESTAMPTZ(3) NOT NULL CHECK (release_at > jailed_at)
);

CREATE INDEX IF NOT EXISTS idx_persona_jails_release ON persona_jails(release_at);
CREATE INDEX IF NOT EXISTS idx_persona_jails_actor ON persona_jails(jailed_by);

CREATE TABLE IF NOT EXISTS persona_user_blocks (
  server_id INT NOT NULL,
  persona_id INT NOT NULL,
  user_disc_id TEXT NOT NULL,
  block_type TEXT NOT NULL CHECK (block_type IN ('mute', 'block')),
  reason TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (server_id, persona_id, user_disc_id),
  FOREIGN KEY (server_id) REFERENCES servers(server_id) ON DELETE CASCADE,
  FOREIGN KEY (persona_id) REFERENCES personas(persona_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_persona_user_blocks_persona_active
ON persona_user_blocks(server_id, persona_id, expires_at);

CREATE INDEX IF NOT EXISTS idx_persona_user_blocks_user_active
ON persona_user_blocks(server_id, user_disc_id, expires_at);

DROP TRIGGER IF EXISTS update_persona_user_blocks_timestamp ON persona_user_blocks;
CREATE TRIGGER update_persona_user_blocks_timestamp
BEFORE UPDATE ON persona_user_blocks
FOR EACH ROW
EXECUTE FUNCTION update_timestamp();

CREATE TABLE IF NOT EXISTS channel_whitelist (
	server_id INT NOT NULL,
	channel_disc_id TEXT NOT NULL,
	cooldown_type INT,
	cooldown_length INT,
	created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
	updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
	PRIMARY KEY (server_id, channel_disc_id),
	FOREIGN KEY (server_id) REFERENCES servers(server_id) ON DELETE CASCADE
);

-- NULL cooldown columns mean the channel inherits the global cooldown.
DO $$
BEGIN
	IF EXISTS (
		SELECT 1
		FROM information_schema.columns
		WHERE table_name = 'channel_whitelist'
		AND column_name = 'cooldown_type'
		AND is_nullable = 'NO'
	) THEN
		ALTER TABLE channel_whitelist ALTER COLUMN cooldown_type DROP NOT NULL;
		RAISE NOTICE 'Made channel_whitelist.cooldown_type nullable';
	END IF;
END $$;

DO $$
BEGIN
	IF EXISTS (
		SELECT 1
		FROM information_schema.columns
		WHERE table_name = 'channel_whitelist'
		AND column_name = 'cooldown_length'
		AND is_nullable = 'NO'
	) THEN
		ALTER TABLE channel_whitelist ALTER COLUMN cooldown_length DROP NOT NULL;
		RAISE NOTICE 'Made channel_whitelist.cooldown_length nullable';
	END IF;
END $$;

ALTER TABLE channel_whitelist ALTER COLUMN cooldown_type DROP DEFAULT;
ALTER TABLE channel_whitelist ALTER COLUMN cooldown_length DROP DEFAULT;

ALTER TABLE channel_whitelist
	DROP CONSTRAINT IF EXISTS channel_whitelist_cooldown_override_pair;
ALTER TABLE channel_whitelist
	ADD CONSTRAINT channel_whitelist_cooldown_override_pair
	CHECK (
		(cooldown_type IS NULL AND cooldown_length IS NULL)
		OR (cooldown_type IS NOT NULL AND cooldown_length IS NOT NULL)
	);

CREATE INDEX IF NOT EXISTS idx_channel_whitelist_server ON channel_whitelist(server_id);
CREATE INDEX IF NOT EXISTS idx_channel_whitelist_active ON channel_whitelist(server_id, cooldown_length) WHERE cooldown_length > 0;

DROP TRIGGER IF EXISTS update_channel_whitelist_timestamp ON channel_whitelist;
CREATE TRIGGER update_channel_whitelist_timestamp
BEFORE UPDATE ON channel_whitelist
FOR EACH ROW
EXECUTE FUNCTION update_timestamp();

CREATE TABLE IF NOT EXISTS role_whitelist (
	server_id INT NOT NULL,
	role_disc_id TEXT NOT NULL,
	created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
	updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
	PRIMARY KEY (server_id, role_disc_id),
	FOREIGN KEY (server_id) REFERENCES servers(server_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_role_whitelist_server ON role_whitelist(server_id);

DROP TRIGGER IF EXISTS update_role_whitelist_timestamp ON role_whitelist;
CREATE TRIGGER update_role_whitelist_timestamp
BEFORE UPDATE ON role_whitelist
FOR EACH ROW
EXECUTE FUNCTION update_timestamp();

CREATE TABLE IF NOT EXISTS channel_persona_whitelist (
	server_id INT NOT NULL,
	channel_disc_id TEXT NOT NULL,
	persona_id INT NOT NULL,
	created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
	updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
	PRIMARY KEY (server_id, channel_disc_id, persona_id),
	FOREIGN KEY (server_id) REFERENCES servers(server_id) ON DELETE CASCADE,
	FOREIGN KEY (persona_id) REFERENCES personas(persona_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_channel_persona_whitelist_server
ON channel_persona_whitelist(server_id);
CREATE INDEX IF NOT EXISTS idx_channel_persona_whitelist_channel
ON channel_persona_whitelist(server_id, channel_disc_id);

DROP TRIGGER IF EXISTS update_channel_persona_whitelist_timestamp ON channel_persona_whitelist;
CREATE TRIGGER update_channel_persona_whitelist_timestamp
BEFORE UPDATE ON channel_persona_whitelist
FOR EACH ROW
EXECUTE FUNCTION update_timestamp();

CREATE TABLE IF NOT EXISTS personal_spotlights (
	server_id INT NOT NULL,
	user_id INT NOT NULL,
	channel_disc_id TEXT NOT NULL,
	auto_trigger_persona_id INT NULL,
	expires_at TIMESTAMP NULL,
	created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
	updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
	PRIMARY KEY (server_id, user_id, channel_disc_id),
	FOREIGN KEY (server_id) REFERENCES servers(server_id) ON DELETE CASCADE,
	FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
	FOREIGN KEY (auto_trigger_persona_id) REFERENCES personas(persona_id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS personal_spotlight_personas (
	server_id INT NOT NULL,
	user_id INT NOT NULL,
	channel_disc_id TEXT NOT NULL,
	persona_id INT NOT NULL,
	created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
	updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
	PRIMARY KEY (server_id, user_id, channel_disc_id, persona_id),
	FOREIGN KEY (server_id, user_id, channel_disc_id)
		REFERENCES personal_spotlights(server_id, user_id, channel_disc_id)
		ON DELETE CASCADE,
	FOREIGN KEY (persona_id) REFERENCES personas(persona_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_personal_spotlights_server_user
ON personal_spotlights(server_id, user_id);
CREATE INDEX IF NOT EXISTS idx_personal_spotlights_expires_at
ON personal_spotlights(expires_at);
CREATE INDEX IF NOT EXISTS idx_personal_spotlight_personas_lookup
ON personal_spotlight_personas(server_id, user_id, channel_disc_id);

DROP TRIGGER IF EXISTS update_personal_spotlights_timestamp ON personal_spotlights;
CREATE TRIGGER update_personal_spotlights_timestamp
BEFORE UPDATE ON personal_spotlights
FOR EACH ROW
EXECUTE FUNCTION update_timestamp();

DROP TRIGGER IF EXISTS update_personal_spotlight_personas_timestamp ON personal_spotlight_personas;
CREATE TRIGGER update_personal_spotlight_personas_timestamp
BEFORE UPDATE ON personal_spotlight_personas
FOR EACH ROW
EXECUTE FUNCTION update_timestamp();

CREATE TABLE IF NOT EXISTS error_logs (
  error_log_id SERIAL PRIMARY KEY,
  -- Nullable because errors can occur outside any persona, user, or server.
  persona_id INT NULL,
  user_id INT NULL,
  server_id INT NULL,
  error_type TEXT NOT NULL DEFAULT 'GenericError',
  error_message TEXT NOT NULL,
  stack_trace TEXT NULL,
  error_metadata JSONB DEFAULT '{}',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  -- SET NULL keeps error logs when the related persona, user, or server is deleted.
  FOREIGN KEY (persona_id) REFERENCES personas(persona_id) ON DELETE SET NULL,
  FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE SET NULL,
  FOREIGN KEY (server_id) REFERENCES servers(server_id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_error_logs_created_at ON error_logs(created_at);

-- error_logs rows are immutable, so the table has no updated_at trigger.
DROP TRIGGER IF EXISTS update_error_logs_timestamp ON error_logs;

DO $$
BEGIN
	IF EXISTS (
		SELECT 1
		FROM information_schema.columns
		WHERE table_name = 'cooldowns'
		AND column_name = 'command_category'
	) THEN
		DROP TABLE IF EXISTS cooldowns CASCADE;
		RAISE NOTICE 'Dropped old cooldowns table (migration to explicit schema)';
	END IF;
END $$;

CREATE UNLOGGED TABLE IF NOT EXISTS cooldowns (
	cooldown_id SERIAL,
	cooldown_type INT NOT NULL,
	server_disc_id TEXT,
	user_disc_id TEXT,
	channel_disc_id TEXT,
	command_category TEXT,
	expiry_time BIGINT NOT NULL,
	created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

DO $$
BEGIN
	IF NOT EXISTS (
		SELECT 1
		FROM information_schema.columns
		WHERE table_name = 'cooldowns'
		AND column_name = 'command_category'
	) THEN
		ALTER TABLE cooldowns ADD COLUMN command_category TEXT;
		RAISE NOTICE 'Added command_category column to cooldowns table';
	END IF;
END $$;

DO $$
BEGIN
	IF EXISTS (
		SELECT 1
		FROM information_schema.columns
		WHERE table_name = 'cooldowns'
		AND column_name = 'server_disc_id'
		AND is_nullable = 'NO'
	) THEN
		ALTER TABLE cooldowns ALTER COLUMN server_disc_id DROP NOT NULL;
		RAISE NOTICE 'Made server_disc_id nullable in cooldowns table';
	END IF;
END $$;

DROP INDEX IF EXISTS uq_cooldown_scope;

-- COALESCE is needed because NULL scope columns never compare equal in a unique index.
CREATE UNIQUE INDEX uq_cooldown_scope
	ON cooldowns (
		cooldown_type,
		COALESCE(server_disc_id, ''),
		COALESCE(user_disc_id, ''),
		COALESCE(channel_disc_id, ''),
		COALESCE(command_category, '')
	);

CREATE INDEX IF NOT EXISTS idx_cooldowns_expiry
	ON cooldowns(expiry_time);

CREATE INDEX IF NOT EXISTS idx_cooldowns_user
	ON cooldowns(user_disc_id, server_disc_id)
	WHERE user_disc_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_cooldowns_channel
	ON cooldowns(channel_disc_id)
	WHERE channel_disc_id IS NOT NULL;

CREATE OR REPLACE FUNCTION cleanup_expired_cooldowns()
RETURNS INTEGER AS $$
DECLARE
	deleted_count INTEGER;
BEGIN
	DELETE FROM cooldowns
	WHERE expiry_time < EXTRACT(EPOCH FROM CURRENT_TIMESTAMP) * 1000;

	GET DIAGNOSTICS deleted_count = ROW_COUNT;

	RETURN deleted_count;
END;
$$ LANGUAGE plpgsql;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS opt_api_keys (
  credential_owner_user_id INT REFERENCES users(user_id) ON DELETE SET NULL,
  credential_activity_epoch UUID NOT NULL DEFAULT gen_random_uuid(),
  credential_created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  credential_last_attempt_at TIMESTAMPTZ,
  opt_api_key_id SERIAL PRIMARY KEY,
  server_id INT NOT NULL,
  service_name TEXT NOT NULL,
  api_key BYTEA,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (server_id, service_name),
  FOREIGN KEY (server_id) REFERENCES servers(server_id) ON DELETE CASCADE
);

DROP TRIGGER IF EXISTS update_opt_api_keys_timestamp ON opt_api_keys;
CREATE TRIGGER update_opt_api_keys_timestamp
BEFORE UPDATE ON opt_api_keys
FOR EACH ROW
EXECUTE FUNCTION update_timestamp();

CREATE TABLE IF NOT EXISTS reminders (
  reminder_id SERIAL PRIMARY KEY,
  server_id INT NOT NULL,
  channel_disc_id TEXT NOT NULL,
  user_discord_id TEXT NOT NULL,
  user_nickname TEXT NOT NULL,
  reminder_purpose TEXT NOT NULL,
  reminder_time TIMESTAMP WITH TIME ZONE NOT NULL,
  repetition_interval_hours INTEGER,
  repetition_interval_months INTEGER,
  repetition_anchor_day SMALLINT,
  repetition_interval_minutes INTEGER,
  repeat_remaining_count INTEGER,
  repeat_until_time TIMESTAMP WITH TIME ZONE,
  daily_window_start_minutes SMALLINT,
  daily_window_end_minutes SMALLINT,
  daily_window_timezone_offset DOUBLE PRECISION,
  self_reminder BOOLEAN DEFAULT false,
  created_by_user_id INT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (server_id) REFERENCES servers(server_id) ON DELETE CASCADE,
  FOREIGN KEY (created_by_user_id) REFERENCES users(user_id) ON DELETE SET NULL
);

SELECT add_column_if_not_exists('reminders', 'persona_id', 'INTEGER');
SELECT add_column_if_not_exists('reminders', 'repetition_interval_hours', 'INTEGER');
SELECT add_column_if_not_exists('reminders', 'repetition_interval_months', 'INTEGER');
SELECT add_column_if_not_exists('reminders', 'repetition_anchor_day', 'SMALLINT');
SELECT add_column_if_not_exists('reminders', 'repetition_interval_minutes', 'INTEGER');
SELECT add_column_if_not_exists('reminders', 'repeat_remaining_count', 'INTEGER');
SELECT add_column_if_not_exists('reminders', 'repeat_until_time', 'TIMESTAMP WITH TIME ZONE');
SELECT add_column_if_not_exists('reminders', 'daily_window_start_minutes', 'SMALLINT');
SELECT add_column_if_not_exists('reminders', 'daily_window_end_minutes', 'SMALLINT');
SELECT add_column_if_not_exists('reminders', 'daily_window_timezone_offset', 'DOUBLE PRECISION');
SELECT add_column_if_not_exists('reminders', 'self_reminder', 'BOOLEAN', 'false');
-- Delivery retries must not replace reminder_time because recurring schedules use it as their cadence anchor.
SELECT add_column_if_not_exists('reminders', 'next_attempt_at', 'TIMESTAMP WITH TIME ZONE');
SELECT add_column_if_not_exists('reminders', 'delivery_retry_count', 'INTEGER', '0', 'NOT NULL');
SELECT add_column_if_not_exists('reminders', 'failed_occurrence_count', 'INTEGER', '0', 'NOT NULL');
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'reminders_persona_id_fkey'
    ) THEN
        ALTER TABLE reminders
        ADD CONSTRAINT reminders_persona_id_fkey
        FOREIGN KEY (persona_id)
        REFERENCES personas(persona_id)
        ON DELETE SET NULL;
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_reminders_time ON reminders(reminder_time);
CREATE INDEX IF NOT EXISTS idx_reminders_server_id ON reminders(server_id);
CREATE INDEX IF NOT EXISTS idx_reminders_effective_due_time
  ON reminders((COALESCE(next_attempt_at, reminder_time)));

-- Reminder writes set updated_at explicitly, so this table does not need a general update trigger.
DROP TRIGGER IF EXISTS update_reminders_timestamp ON reminders;

CREATE TABLE IF NOT EXISTS voice_reminder_check_ups (
  check_up_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  reminder_id INT NOT NULL,
  reminder_time TIMESTAMP WITH TIME ZONE NOT NULL,
  server_id INT NOT NULL REFERENCES servers(server_id) ON DELETE CASCADE,
  owner_id UUID NOT NULL,
  channel_disc_id TEXT NOT NULL,
  user_discord_id TEXT NOT NULL,
  user_nickname TEXT NOT NULL,
  reminder_purpose TEXT NOT NULL,
  created_by_user_id INT REFERENCES users(user_id) ON DELETE SET NULL,
  next_attempt_at TIMESTAMP WITH TIME ZONE,
  delivery_retry_count INT NOT NULL DEFAULT 0,
  UNIQUE (reminder_id, reminder_time)
);

CREATE INDEX IF NOT EXISTS idx_voice_reminder_check_ups_server_id
  ON voice_reminder_check_ups (server_id);
CREATE INDEX IF NOT EXISTS idx_voice_reminder_check_ups_creator
  ON voice_reminder_check_ups (created_by_user_id);
CREATE INDEX IF NOT EXISTS idx_voice_reminder_check_ups_recipient
  ON voice_reminder_check_ups (user_discord_id);

SELECT drop_column_if_exists('users', 'tomocoins_held');
SELECT drop_column_if_exists('users', 'tomocoins_deposited');

SELECT add_column_if_not_exists('opt_api_keys', 'key_version', 'INTEGER', '1');
CREATE INDEX IF NOT EXISTS idx_opt_api_keys_version ON opt_api_keys(key_version);

-- Runtime telemetry lives in api_key_rotation_runtime_state, so this table holds only config and secrets.
CREATE TABLE IF NOT EXISTS api_key_rotation (
  credential_owner_user_id INT REFERENCES users(user_id) ON DELETE SET NULL,
  credential_activity_epoch UUID NOT NULL DEFAULT gen_random_uuid(),
  credential_created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  credential_last_attempt_at TIMESTAMPTZ,
  rotation_key_id SERIAL PRIMARY KEY,
  server_id INT NOT NULL,
  provider TEXT NOT NULL,
  api_key BYTEA,
  key_version INTEGER DEFAULT 1,
  is_main_key_pointer BOOLEAN DEFAULT false,
  is_enabled BOOLEAN DEFAULT true,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (server_id) REFERENCES servers(server_id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_api_key_rotation_main_pointer
  ON api_key_rotation(server_id, provider) WHERE is_main_key_pointer = true;

CREATE INDEX IF NOT EXISTS idx_api_key_rotation_server_provider
  ON api_key_rotation(server_id, provider, is_enabled);

DROP TRIGGER IF EXISTS update_api_key_rotation_timestamp ON api_key_rotation;
CREATE TRIGGER update_api_key_rotation_timestamp
BEFORE UPDATE ON api_key_rotation
FOR EACH ROW
EXECUTE FUNCTION update_timestamp();

-- Excluded from config exports and reset independently of config.
CREATE TABLE IF NOT EXISTS api_key_rotation_runtime_state (
  rotation_key_id  INT PRIMARY KEY,
  usage_count      BIGINT NOT NULL DEFAULT 0,
  error_count      INTEGER NOT NULL DEFAULT 0,
  last_used_at     TIMESTAMP,
  last_error_at    TIMESTAMP,
  last_error_type  TEXT,
  last_error_message TEXT,
  updated_at       TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (rotation_key_id) REFERENCES api_key_rotation(rotation_key_id) ON DELETE CASCADE
);

DROP TRIGGER IF EXISTS update_api_key_rotation_runtime_state_timestamp ON api_key_rotation_runtime_state;
CREATE TRIGGER update_api_key_rotation_runtime_state_timestamp
BEFORE UPDATE ON api_key_rotation_runtime_state
FOR EACH ROW
EXECUTE FUNCTION update_timestamp();

-- Hot-path counters live apart from personas so frequent autochat writes do not touch persona identity rows.
CREATE TABLE IF NOT EXISTS persona_autoch_runtime_state (
  persona_id         INT PRIMARY KEY,
  autoch_counter     INT NOT NULL DEFAULT 0,
  autoch_next_target INT NOT NULL DEFAULT 0,   -- Target count for the next autochat trigger; 0 means always-reply.
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (persona_id) REFERENCES personas(persona_id) ON DELETE CASCADE
);

DROP TRIGGER IF EXISTS update_persona_autoch_runtime_state_timestamp ON persona_autoch_runtime_state;
CREATE TRIGGER update_persona_autoch_runtime_state_timestamp
BEFORE UPDATE ON persona_autoch_runtime_state
FOR EACH ROW
EXECUTE FUNCTION update_timestamp();

-- Legacy counters must be copied before the migration runner drops the personas.autoch_* columns.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'personas' AND column_name = 'autoch_counter'
  ) AND EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'personas' AND column_name = 'autoch_next_target'
  ) THEN
    INSERT INTO persona_autoch_runtime_state (persona_id, autoch_counter, autoch_next_target)
    SELECT persona_id, COALESCE(autoch_counter, 0), COALESCE(autoch_next_target, 0)
    FROM personas
    ON CONFLICT (persona_id) DO UPDATE SET
      autoch_counter = EXCLUDED.autoch_counter,
      autoch_next_target = EXCLUDED.autoch_next_target;
  ELSE
    INSERT INTO persona_autoch_runtime_state (persona_id, autoch_counter, autoch_next_target)
    SELECT persona_id, 0, 0
    FROM personas
    ON CONFLICT (persona_id) DO NOTHING;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS image_quota_configs (
	server_id INT PRIMARY KEY,
	daily_user_quota INT NOT NULL DEFAULT 0,
	serverwide_quota INT NOT NULL DEFAULT 0,
	serverwide_quota_resets_in INT NOT NULL DEFAULT 365,
	enabled BOOLEAN NOT NULL DEFAULT false,
	created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
	updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
	FOREIGN KEY (server_id) REFERENCES servers(server_id) ON DELETE CASCADE
);

SELECT add_column_if_not_exists(
	'image_quota_configs',
	'updated_at',
	'TIMESTAMP',
	'CURRENT_TIMESTAMP'
);

DROP TRIGGER IF EXISTS update_image_quota_configs_timestamp ON image_quota_configs;
CREATE TRIGGER update_image_quota_configs_timestamp
BEFORE UPDATE ON image_quota_configs
FOR EACH ROW
EXECUTE FUNCTION update_timestamp();

CREATE TABLE IF NOT EXISTS image_quotas (
	quota_id SERIAL PRIMARY KEY,
	server_id INT NOT NULL,
	user_disc_id TEXT NOT NULL,
	usage_count INT NOT NULL DEFAULT 0,
	quota_date DATE NOT NULL,
	last_reset TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
	UNIQUE(server_id, user_disc_id, quota_date),
	FOREIGN KEY (server_id) REFERENCES servers(server_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_image_quotas_lookup
	ON image_quotas(server_id, user_disc_id, quota_date);

CREATE INDEX IF NOT EXISTS idx_image_quotas_date
	ON image_quotas(quota_date);

CREATE TABLE IF NOT EXISTS image_serverwide_quotas (
	server_id INT PRIMARY KEY,
	usage_count INT NOT NULL DEFAULT 0,
	quota_period_start TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
	quota_period_end TIMESTAMP NOT NULL,
	updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
	FOREIGN KEY (server_id) REFERENCES servers(server_id) ON DELETE CASCADE
);

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'image_serverwide_quotas' AND column_name = 'last_updated'
    ) AND NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'image_serverwide_quotas' AND column_name = 'updated_at'
    ) THEN
        ALTER TABLE image_serverwide_quotas RENAME COLUMN last_updated TO updated_at;
    END IF;
END $$;

DROP TRIGGER IF EXISTS update_image_serverwide_quotas_timestamp ON image_serverwide_quotas;
CREATE TRIGGER update_image_serverwide_quotas_timestamp
BEFORE UPDATE ON image_serverwide_quotas
FOR EACH ROW
EXECUTE FUNCTION update_timestamp();

CREATE INDEX IF NOT EXISTS idx_image_serverwide_quotas_period_end
	ON image_serverwide_quotas(quota_period_end);

CREATE OR REPLACE FUNCTION cleanup_old_image_quotas()
RETURNS INTEGER AS $$
DECLARE
	deleted_count INTEGER;
BEGIN
	DELETE FROM image_quotas
	WHERE quota_date < CURRENT_DATE - INTERVAL '7 days';

	GET DIAGNOSTICS deleted_count = ROW_COUNT;

	RETURN deleted_count;
END;
$$ LANGUAGE plpgsql;

CREATE TABLE IF NOT EXISTS text_quota_configs (
	server_id INT PRIMARY KEY,
	daily_user_quota INT NOT NULL DEFAULT 0,
	serverwide_quota INT NOT NULL DEFAULT 0,
	serverwide_quota_resets_in INT NOT NULL DEFAULT 365,
	enabled BOOLEAN NOT NULL DEFAULT false,
	created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
	updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
	FOREIGN KEY (server_id) REFERENCES servers(server_id) ON DELETE CASCADE
);

SELECT add_column_if_not_exists(
	'text_quota_configs',
	'updated_at',
	'TIMESTAMP',
	'CURRENT_TIMESTAMP'
);

DROP TRIGGER IF EXISTS update_text_quota_configs_timestamp ON text_quota_configs;
CREATE TRIGGER update_text_quota_configs_timestamp
BEFORE UPDATE ON text_quota_configs
FOR EACH ROW
EXECUTE FUNCTION update_timestamp();

CREATE TABLE IF NOT EXISTS text_quotas (
	quota_id SERIAL PRIMARY KEY,
	server_id INT NOT NULL,
	user_disc_id TEXT NOT NULL,
	usage_count INT NOT NULL DEFAULT 0,
	quota_date DATE NOT NULL,
	last_reset TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
	UNIQUE(server_id, user_disc_id, quota_date),
	FOREIGN KEY (server_id) REFERENCES servers(server_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_text_quotas_lookup
	ON text_quotas(server_id, user_disc_id, quota_date);

CREATE INDEX IF NOT EXISTS idx_text_quotas_date
	ON text_quotas(quota_date);

CREATE TABLE IF NOT EXISTS text_serverwide_quotas (
	server_id INT PRIMARY KEY,
	usage_count INT NOT NULL DEFAULT 0,
	quota_period_start TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
	quota_period_end TIMESTAMP NOT NULL,
	updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
	FOREIGN KEY (server_id) REFERENCES servers(server_id) ON DELETE CASCADE
);

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'text_serverwide_quotas' AND column_name = 'last_updated'
    ) AND NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'text_serverwide_quotas' AND column_name = 'updated_at'
    ) THEN
        ALTER TABLE text_serverwide_quotas RENAME COLUMN last_updated TO updated_at;
    END IF;
END $$;

DROP TRIGGER IF EXISTS update_text_serverwide_quotas_timestamp ON text_serverwide_quotas;
CREATE TRIGGER update_text_serverwide_quotas_timestamp
BEFORE UPDATE ON text_serverwide_quotas
FOR EACH ROW
EXECUTE FUNCTION update_timestamp();

CREATE INDEX IF NOT EXISTS idx_text_serverwide_quotas_period_end
	ON text_serverwide_quotas(quota_period_end);

CREATE OR REPLACE FUNCTION cleanup_old_text_quotas()
RETURNS INTEGER AS $$
DECLARE
	deleted_count INTEGER;
BEGIN
	DELETE FROM text_quotas
	WHERE quota_date < CURRENT_DATE - INTERVAL '7 days';

	GET DIAGNOSTICS deleted_count = ROW_COUNT;

	RETURN deleted_count;
END;
$$ LANGUAGE plpgsql;

CREATE TABLE IF NOT EXISTS video_quota_configs (
	server_id INT PRIMARY KEY,
	daily_user_quota INT NOT NULL DEFAULT 0,
	serverwide_quota INT NOT NULL DEFAULT 0,
	serverwide_quota_resets_in INT NOT NULL DEFAULT 365,
	enabled BOOLEAN NOT NULL DEFAULT false,
	created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
	updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
	FOREIGN KEY (server_id) REFERENCES servers(server_id) ON DELETE CASCADE
);

DROP TRIGGER IF EXISTS update_video_quota_configs_timestamp ON video_quota_configs;
CREATE TRIGGER update_video_quota_configs_timestamp
BEFORE UPDATE ON video_quota_configs
FOR EACH ROW
EXECUTE FUNCTION update_timestamp();

CREATE TABLE IF NOT EXISTS video_quotas (
	quota_id SERIAL PRIMARY KEY,
	server_id INT NOT NULL,
	user_disc_id TEXT NOT NULL,
	usage_count INT NOT NULL DEFAULT 0,
	quota_date DATE NOT NULL,
	last_reset TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
	UNIQUE(server_id, user_disc_id, quota_date),
	FOREIGN KEY (server_id) REFERENCES servers(server_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_video_quotas_lookup
	ON video_quotas(server_id, user_disc_id, quota_date);

CREATE INDEX IF NOT EXISTS idx_video_quotas_date
	ON video_quotas(quota_date);

CREATE TABLE IF NOT EXISTS video_serverwide_quotas (
	server_id INT PRIMARY KEY,
	usage_count INT NOT NULL DEFAULT 0,
	quota_period_start TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
	quota_period_end TIMESTAMP NOT NULL,
	updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
	FOREIGN KEY (server_id) REFERENCES servers(server_id) ON DELETE CASCADE
);

DROP TRIGGER IF EXISTS update_video_serverwide_quotas_timestamp ON video_serverwide_quotas;
CREATE TRIGGER update_video_serverwide_quotas_timestamp
BEFORE UPDATE ON video_serverwide_quotas
FOR EACH ROW
EXECUTE FUNCTION update_timestamp();

CREATE INDEX IF NOT EXISTS idx_video_serverwide_quotas_period_end
	ON video_serverwide_quotas(quota_period_end);

CREATE OR REPLACE FUNCTION cleanup_old_video_quotas()
RETURNS INTEGER AS $$
DECLARE
	deleted_count INTEGER;
BEGIN
	DELETE FROM video_quotas
	WHERE quota_date < CURRENT_DATE - INTERVAL '7 days';

	GET DIAGNOSTICS deleted_count = ROW_COUNT;

	RETURN deleted_count;
END;
$$ LANGUAGE plpgsql;

-- One-to-one mapping is enforced by UNIQUE constraints on both sides.
CREATE TABLE IF NOT EXISTS matrix_channel_links (
  link_id          SERIAL PRIMARY KEY,
  server_id        INT  NOT NULL,
  channel_disc_id  TEXT NOT NULL,
  matrix_room_id   TEXT NOT NULL,
  created_at       TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (server_id) REFERENCES servers(server_id) ON DELETE CASCADE,
  UNIQUE (channel_disc_id),
  UNIQUE (matrix_room_id)
);

CREATE INDEX IF NOT EXISTS idx_matrix_links_channel ON matrix_channel_links(channel_disc_id);
CREATE INDEX IF NOT EXISTS idx_matrix_links_room    ON matrix_channel_links(matrix_room_id);

CREATE TABLE IF NOT EXISTS random_triggers (
  trigger_id              SERIAL PRIMARY KEY,
  server_id               INT NOT NULL,
  channel_disc_id         TEXT NOT NULL,
  persona_id               INT,                                -- NULL means the Random persona selection.
  timer_hours             INTEGER NOT NULL,
  random_offset_range     INTEGER,
  chance_percent          INTEGER NOT NULL,
  silence_threshold_hours INTEGER,                           -- NULL disables the silence check.
  respond_to_self         BOOLEAN NOT NULL DEFAULT false,
  custom_prompt           TEXT,
  next_trigger_at         TIMESTAMP WITH TIME ZONE NOT NULL,
  created_at              TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at              TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (server_id) REFERENCES servers(server_id) ON DELETE CASCADE,
  FOREIGN KEY (persona_id) REFERENCES personas(persona_id) ON DELETE CASCADE
);
SELECT add_column_if_not_exists('random_triggers', 'random_offset_range', 'INTEGER');
SELECT add_column_if_not_exists('random_triggers', 'failure_threshold', 'INTEGER');
-- Reset on fire or force-fire, so the count only reflects the current streak.
SELECT add_column_if_not_exists('random_triggers', 'consecutive_failures', 'INTEGER', '0', 'NOT NULL');

CREATE INDEX IF NOT EXISTS idx_random_triggers_next ON random_triggers(next_trigger_at);
CREATE INDEX IF NOT EXISTS idx_random_triggers_server ON random_triggers(server_id);
-- NULL persona_id (Random) is excluded from uniqueness, so it can repeat per channel.
CREATE UNIQUE INDEX IF NOT EXISTS idx_random_triggers_unique_persona
  ON random_triggers(server_id, channel_disc_id, persona_id)
  WHERE persona_id IS NOT NULL;

DROP TRIGGER IF EXISTS update_random_triggers_timestamp ON random_triggers;
CREATE TRIGGER update_random_triggers_timestamp
  BEFORE UPDATE ON random_triggers
  FOR EACH ROW EXECUTE FUNCTION update_timestamp();

ALTER TABLE persona_configs ADD COLUMN IF NOT EXISTS llm_id INT NULL REFERENCES llms(llm_id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS channel_llm_overrides (
    server_id INT NOT NULL REFERENCES servers(server_id) ON DELETE CASCADE,
    channel_disc_id TEXT NOT NULL,
    llm_id INT NOT NULL REFERENCES llms(llm_id) ON DELETE RESTRICT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (server_id, channel_disc_id)
);

CREATE INDEX IF NOT EXISTS idx_channel_llm_overrides_server ON channel_llm_overrides(server_id);

DROP TRIGGER IF EXISTS update_channel_llm_overrides_timestamp ON channel_llm_overrides;
CREATE TRIGGER update_channel_llm_overrides_timestamp
    BEFORE UPDATE ON channel_llm_overrides
    FOR EACH ROW EXECUTE FUNCTION update_timestamp();

CREATE TABLE IF NOT EXISTS nai_presets (
    nai_preset_id   SERIAL PRIMARY KEY,
    preset_name     TEXT NOT NULL,
    model_target    TEXT NOT NULL,
    is_default      BOOLEAN DEFAULT FALSE,
    preset_desc     TEXT NOT NULL,
    descriptions   JSONB,
    parameters      JSONB NOT NULL,
    created_at      TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (preset_name, model_target)
);

CREATE INDEX IF NOT EXISTS idx_nai_presets_model_target ON nai_presets(model_target, is_default);
SELECT add_column_if_not_exists('nai_presets', 'descriptions', 'JSONB');

-- Seed inserts run before migrations, so databases that predate migration 081 need this relaxed here.
DO $$ BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'nai_presets'
      AND column_name = 'ja_preset_desc'
  ) THEN
    ALTER TABLE nai_presets ALTER COLUMN ja_preset_desc DROP NOT NULL;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS guild_mcp_servers (
  guild_mcp_id SERIAL PRIMARY KEY,
  server_id INT NOT NULL,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  auth_token BYTEA,
  key_version INT DEFAULT 1,
  is_enabled BOOLEAN DEFAULT true,
  failing_since TIMESTAMPTZ,
  failure_reason TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (server_id, name),
  FOREIGN KEY (server_id) REFERENCES servers(server_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_guild_mcp_servers_server ON guild_mcp_servers(server_id);

-- NULL is general, while 'web_search' and 'url_fetcher' dedupe the default MCP tools.
SELECT add_column_if_not_exists('guild_mcp_servers', 'server_type', 'TEXT');
-- NULL means unknown or legacy, and an empty array means the last discovery returned no tools.
SELECT add_column_if_not_exists('guild_mcp_servers', 'last_discovered_tool_names', 'TEXT[]');
-- Persisted so the auto-disable window survives restarts and deploys, and NULL means the last connect succeeded.
SELECT add_column_if_not_exists('guild_mcp_servers', 'failing_since', 'TIMESTAMPTZ');
-- 'unauthorized' or 'unreachable', kept after auto-disable so the panel can explain it.
SELECT add_column_if_not_exists('guild_mcp_servers', 'failure_reason', 'TEXT');

DROP TRIGGER IF EXISTS update_guild_mcp_servers_timestamp ON guild_mcp_servers;
CREATE TRIGGER update_guild_mcp_servers_timestamp
  BEFORE UPDATE ON guild_mcp_servers
  FOR EACH ROW EXECUTE FUNCTION update_timestamp();

-- NULL scopes mean none were requested or reported.
CREATE TABLE IF NOT EXISTS guild_mcp_oauth (
  guild_mcp_id INT PRIMARY KEY REFERENCES guild_mcp_servers(guild_mcp_id) ON DELETE CASCADE,
  issuer TEXT NOT NULL,
  token_endpoint TEXT NOT NULL,
  resource TEXT NOT NULL,
  client_id TEXT NOT NULL,
  granted_scopes TEXT,
  requested_scopes TEXT,
  access_token BYTEA NOT NULL,
  access_token_key_version INT NOT NULL,
  refresh_token BYTEA,
  refresh_token_key_version INT,
  expires_at TIMESTAMPTZ,
  needs_reauthorization BOOLEAN NOT NULL DEFAULT false,
  retry_at TIMESTAMPTZ,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT guild_mcp_oauth_refresh_token_complete CHECK ((refresh_token IS NULL) = (refresh_token_key_version IS NULL))
);

DROP TRIGGER IF EXISTS update_guild_mcp_oauth_timestamp ON guild_mcp_oauth;
CREATE TRIGGER update_guild_mcp_oauth_timestamp
  BEFORE UPDATE ON guild_mcp_oauth
  FOR EACH ROW EXECUTE FUNCTION update_timestamp();

-- Keyed by redirect URI too, so a changed public base URL registers a new client.
CREATE TABLE IF NOT EXISTS mcp_oauth_clients (
  issuer TEXT NOT NULL,
  redirect_uri TEXT NOT NULL,
  client_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (issuer, redirect_uri)
);

CREATE TABLE IF NOT EXISTS saved_provider_configs (
  credential_owner_user_id INT REFERENCES users(user_id) ON DELETE SET NULL,
  credential_created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  credential_last_attempt_at TIMESTAMPTZ,
  saved_config_id SERIAL PRIMARY KEY,
  server_id INT NOT NULL,
  provider TEXT NOT NULL,
  api_key BYTEA,
  key_version INTEGER DEFAULT 1,
  llm_id INT,
  diffusion_model_id INT,
  embedding_model_id INT,
  nai_diffusion_model_id INT,
  nai_preset_name TEXT,
  thinking_level TEXT DEFAULT 'auto',
  llm_logit_biases JSONB DEFAULT '[]'::JSONB,
  llm_disabled_params TEXT[] DEFAULT '{}',
  saved_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(server_id, provider),
  FOREIGN KEY (server_id) REFERENCES servers(server_id) ON DELETE CASCADE,
  FOREIGN KEY (llm_id) REFERENCES llms(llm_id) ON DELETE SET NULL,
  FOREIGN KEY (diffusion_model_id) REFERENCES image_diffusion_models(diffusion_model_id) ON DELETE SET NULL,
  FOREIGN KEY (embedding_model_id) REFERENCES embedding_models(embedding_model_id) ON DELETE SET NULL,
  FOREIGN KEY (nai_diffusion_model_id) REFERENCES image_diffusion_models(diffusion_model_id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_saved_provider_configs_server
  ON saved_provider_configs(server_id);

CREATE OR REPLACE FUNCTION is_usable_endpoint_token(ciphertext BYTEA, encryption_key TEXT, placeholder TEXT)
RETURNS BOOLEAN LANGUAGE plpgsql STABLE STRICT AS $$
BEGIN
  RETURN pgp_sym_decrypt(ciphertext, encryption_key) NOT IN ('', placeholder);
EXCEPTION
  WHEN external_routine_invocation_exception OR data_exception THEN
    RETURN FALSE;
END;
$$;

SELECT add_column_if_not_exists('saved_provider_configs', 'vision_llm_id', 'INTEGER', 'NULL');

SELECT add_column_if_not_exists('saved_provider_configs', 'llm_temperature', 'REAL', 'NULL');
SELECT add_column_if_not_exists('saved_provider_configs', 'llm_top_p', 'REAL', 'NULL');
SELECT add_column_if_not_exists('saved_provider_configs', 'llm_top_k', 'INTEGER', 'NULL');
SELECT add_column_if_not_exists('saved_provider_configs', 'llm_frequency_penalty', 'REAL', 'NULL');
SELECT add_column_if_not_exists('saved_provider_configs', 'llm_presence_penalty', 'REAL', 'NULL');
SELECT add_column_if_not_exists('saved_provider_configs', 'llm_min_p', 'REAL', 'NULL');
SELECT add_column_if_not_exists('saved_provider_configs', 'llm_logit_biases', 'JSONB', '''[]''::JSONB');
SELECT add_column_if_not_exists('saved_provider_configs', 'llm_disabled_params', 'TEXT[]', 'ARRAY[]::TEXT[]');
SELECT add_column_if_not_exists('saved_provider_configs', 'video_model_id', 'INTEGER', 'NULL');

SELECT add_column_if_not_exists('saved_provider_configs', 'thinking_level', 'TEXT', '''auto''');

SELECT add_column_if_not_exists('saved_provider_configs', 'fallback_model_refs', 'JSONB', '''[]''::JSONB');

DROP TRIGGER IF EXISTS update_saved_provider_configs_timestamp ON saved_provider_configs;
CREATE TRIGGER update_saved_provider_configs_timestamp
  BEFORE UPDATE ON saved_provider_configs
  FOR EACH ROW EXECUTE FUNCTION update_timestamp();

CREATE TABLE IF NOT EXISTS custom_endpoint_connections (
  connection_id SERIAL PRIMARY KEY,
  server_id INT NULL,
  user_id INT NULL,
  label TEXT NOT NULL,
  capability TEXT NOT NULL,
  api_style TEXT NOT NULL,
  endpoint_url TEXT NOT NULL,
  requires_auth BOOLEAN NOT NULL DEFAULT false,
  behavior JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (server_id) REFERENCES servers(server_id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
  CHECK ((server_id IS NULL) <> (user_id IS NULL))
);

SELECT add_column_if_not_exists('custom_endpoint_connections', 'behavior', 'JSONB', '''{}''::jsonb', 'NOT NULL');
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'custom_endpoint_connections_behavior_object'
  ) THEN
    ALTER TABLE custom_endpoint_connections
      ADD CONSTRAINT custom_endpoint_connections_behavior_object CHECK (jsonb_typeof(behavior) = 'object');
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_custom_endpoint_connections_server ON custom_endpoint_connections(server_id);
CREATE INDEX IF NOT EXISTS idx_custom_endpoint_connections_user ON custom_endpoint_connections(user_id);
CREATE INDEX IF NOT EXISTS idx_custom_endpoint_connections_label ON custom_endpoint_connections(label);

-- Runs before numbered migrations, so the final uniqueness waits until migration 070 normalizes legacy label collisions.
DO $$
DECLARE
  final_connection_indexes_ready BOOLEAN;
BEGIN
  IF to_regclass('public.schema_migrations') IS NULL THEN
    final_connection_indexes_ready := true;
  ELSE
    EXECUTE $query$
      SELECT EXISTS (
        SELECT 1
        FROM public.schema_migrations
        WHERE name = '070_custom_endpoint_codename_and_keys'
      )
    $query$ INTO final_connection_indexes_ready;

    IF NOT final_connection_indexes_ready THEN
      EXECUTE $query$
        SELECT EXISTS (
          SELECT 1
          FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = 'custom_endpoints'
            AND column_name = 'connection_id'
        )
        AND NOT EXISTS (SELECT 1 FROM public.custom_endpoint_connections)
        AND NOT EXISTS (SELECT 1 FROM public.custom_endpoints)
      $query$ INTO final_connection_indexes_ready;
    END IF;
  END IF;

  IF final_connection_indexes_ready THEN
    CREATE UNIQUE INDEX IF NOT EXISTS idx_custom_endpoint_connections_server_unique
      ON custom_endpoint_connections(server_id, label, capability)
      WHERE user_id IS NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS idx_custom_endpoint_connections_user_unique
      ON custom_endpoint_connections(user_id, label, capability)
      WHERE server_id IS NULL;
  END IF;
END $$;

DROP TRIGGER IF EXISTS update_custom_endpoint_connections_timestamp ON custom_endpoint_connections;
CREATE TRIGGER update_custom_endpoint_connections_timestamp
  BEFORE UPDATE ON custom_endpoint_connections
  FOR EACH ROW EXECUTE FUNCTION update_timestamp();

CREATE OR REPLACE FUNCTION enforce_custom_endpoint_group_url()
RETURNS TRIGGER AS $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM custom_endpoint_connections sibling
    WHERE sibling.connection_id <> NEW.connection_id
      AND sibling.server_id IS NOT DISTINCT FROM NEW.server_id
      AND sibling.user_id IS NOT DISTINCT FROM NEW.user_id
      AND sibling.label = NEW.label
      AND sibling.endpoint_url <> NEW.endpoint_url
  ) THEN
    RAISE EXCEPTION 'Custom endpoint capabilities grouped by one label must share one URL'
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS enforce_custom_endpoint_group_url ON custom_endpoint_connections;
DO $$
DECLARE
  endpoint_group_urls_ready BOOLEAN;
BEGIN
  IF to_regclass('public.schema_migrations') IS NULL THEN
    endpoint_group_urls_ready := true;
  ELSE
    EXECUTE $query$
      SELECT EXISTS (
        SELECT 1
        FROM public.schema_migrations
        WHERE name = '073_unify_custom_endpoint_group_urls'
      )
    $query$ INTO endpoint_group_urls_ready;

    IF NOT endpoint_group_urls_ready THEN
      EXECUTE $query$
        SELECT
          NOT EXISTS (SELECT 1 FROM public.custom_endpoint_connections)
          AND (
            to_regclass('public.custom_endpoints') IS NULL
            OR EXISTS (
              SELECT 1
              FROM information_schema.columns
              WHERE table_schema = 'public'
                AND table_name = 'custom_endpoints'
                AND column_name = 'connection_id'
            )
          )
      $query$ INTO endpoint_group_urls_ready;
    END IF;
  END IF;

  IF endpoint_group_urls_ready THEN
    CREATE CONSTRAINT TRIGGER enforce_custom_endpoint_group_url
      AFTER INSERT OR UPDATE ON custom_endpoint_connections
      DEFERRABLE INITIALLY DEFERRED
      FOR EACH ROW EXECUTE FUNCTION enforce_custom_endpoint_group_url();
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS custom_endpoints (
  custom_endpoint_id SERIAL PRIMARY KEY,
  connection_id INT NOT NULL,
  model_name TEXT NULL,
  model_ref_id INT NULL,
  num_ctx INT NULL,
  extra_config JSONB DEFAULT '{}'::JSONB,
  has_tools BOOLEAN DEFAULT false,
  sees_images BOOLEAN DEFAULT false,
  sees_videos BOOLEAN DEFAULT false,
  supports_structoutput BOOLEAN DEFAULT false,
  strict_role_alternation BOOLEAN DEFAULT false,
  supports_prefix_completion BOOLEAN DEFAULT false,
  supports_assistant_prefill BOOLEAN NOT NULL DEFAULT false,
  verbatim_tool_calling BOOLEAN NOT NULL DEFAULT false,
  is_default BOOLEAN DEFAULT true,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (connection_id) REFERENCES custom_endpoint_connections(connection_id) ON DELETE CASCADE
);

-- Pre-068 databases lack connection_id until migration 068 adds it.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'custom_endpoints'
      AND column_name = 'connection_id'
  ) THEN
    CREATE INDEX IF NOT EXISTS idx_custom_endpoints_connection ON custom_endpoints(connection_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_custom_endpoints_connection_model_unique
      ON custom_endpoints(connection_id, COALESCE(model_name, ''));
  END IF;
END $$;

SELECT add_column_if_not_exists('custom_endpoints', 'supports_assistant_prefill', 'BOOLEAN', 'false', 'NOT NULL');

DROP TRIGGER IF EXISTS update_custom_endpoints_timestamp ON custom_endpoints;
CREATE TRIGGER update_custom_endpoints_timestamp
  BEFORE UPDATE ON custom_endpoints
  FOR EACH ROW EXECUTE FUNCTION update_timestamp();

CREATE TABLE IF NOT EXISTS speech_models (
  speech_model_id SERIAL PRIMARY KEY,
  provider TEXT NOT NULL CHECK (provider IN ('google', 'openrouter', 'vertex', 'elevenlabs')),
  codename TEXT NOT NULL,
  voice_mode TEXT NOT NULL CHECK (voice_mode IN ('design', 'clone', 'auto')),
  script_markup TEXT CHECK (script_markup IN ('plain', 'bracket-tags', 'paired-tags', 'emoji')),
  descriptions JSONB,
  is_default BOOLEAN NOT NULL DEFAULT false,
  is_deprecated BOOLEAN NOT NULL DEFAULT false,
  is_scoped_registration BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT speech_models_provider_mode CHECK (
    (provider = 'openrouter' AND voice_mode IN ('design', 'clone')) OR (provider = 'elevenlabs' AND voice_mode = 'clone')
      OR (provider IN ('google', 'vertex') AND voice_mode = 'design')
  )
);

SELECT add_column_if_not_exists('speech_models', 'script_markup', 'TEXT', NULL, 'CHECK (script_markup IN (''plain'', ''bracket-tags'', ''paired-tags'', ''emoji''))');
ALTER TABLE speech_models DROP CONSTRAINT IF EXISTS speech_models_provider_codename_key;
CREATE UNIQUE INDEX IF NOT EXISTS speech_models_seeded_codename
  ON speech_models (provider, codename) WHERE NOT is_scoped_registration;
CREATE UNIQUE INDEX IF NOT EXISTS speech_models_scoped_shape
  ON speech_models (provider, codename, voice_mode, COALESCE(script_markup, 'plain')) WHERE is_scoped_registration;

-- The model seed runs before numbered migrations, so provider checks without ElevenLabs must be replaced here or its catalogue rows fail to seed.
DO $$
DECLARE legacy_check RECORD;
BEGIN
  FOR legacy_check IN SELECT conname FROM pg_constraint
    WHERE conrelid = 'speech_models'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%provider%' AND pg_get_constraintdef(oid) NOT LIKE '%elevenlabs%'
  LOOP
    EXECUTE format('ALTER TABLE speech_models DROP CONSTRAINT %I', legacy_check.conname);
  END LOOP;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conrelid = 'speech_models'::regclass AND conname = 'speech_models_provider_check'
  ) THEN
    ALTER TABLE speech_models ADD CONSTRAINT speech_models_provider_check
      CHECK (provider IN ('google', 'openrouter', 'vertex', 'elevenlabs'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conrelid = 'speech_models'::regclass AND conname = 'speech_models_provider_mode'
  ) THEN
    ALTER TABLE speech_models ADD CONSTRAINT speech_models_provider_mode CHECK (
      (provider = 'openrouter' AND voice_mode IN ('design', 'clone')) OR (provider = 'elevenlabs' AND voice_mode = 'clone')
        OR (provider IN ('google', 'vertex') AND voice_mode = 'design')
    );
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS transcription_models (
  transcription_model_id SERIAL PRIMARY KEY,
  provider TEXT NOT NULL CHECK (provider IN ('google', 'openrouter', 'vertex', 'elevenlabs')),
  codename TEXT NOT NULL,
  descriptions JSONB,
  is_default BOOLEAN NOT NULL DEFAULT false,
  is_deprecated BOOLEAN NOT NULL DEFAULT false,
  is_scoped_registration BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (provider, codename)
);

DO $$
DECLARE legacy_check RECORD;
BEGIN
  FOR legacy_check IN SELECT conname FROM pg_constraint
    WHERE conrelid = 'transcription_models'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%provider%' AND pg_get_constraintdef(oid) NOT LIKE '%elevenlabs%'
  LOOP
    EXECUTE format('ALTER TABLE transcription_models DROP CONSTRAINT %I', legacy_check.conname);
  END LOOP;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'transcription_models'::regclass AND conname = 'transcription_models_provider_check'
  ) THEN
    ALTER TABLE transcription_models ADD CONSTRAINT transcription_models_provider_check
      CHECK (provider IN ('google', 'openrouter', 'vertex', 'elevenlabs'));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS scoped_model_registrations (
  scoped_model_registration_id SERIAL PRIMARY KEY,
  server_id INT NULL,
  user_id INT NULL,
  llm_id INT NULL,
  embedding_model_id INT NULL,
  diffusion_model_id INT NULL,
  video_model_id INT NULL,
  decision_model_id INT NULL REFERENCES decision_models(decision_model_id) ON DELETE CASCADE,
  speech_model_id INT NULL REFERENCES speech_models(speech_model_id) ON DELETE CASCADE,
  transcription_model_id INT NULL REFERENCES transcription_models(transcription_model_id) ON DELETE CASCADE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (server_id) REFERENCES servers(server_id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
  FOREIGN KEY (llm_id) REFERENCES llms(llm_id) ON DELETE CASCADE,
  FOREIGN KEY (embedding_model_id) REFERENCES embedding_models(embedding_model_id) ON DELETE CASCADE,
  FOREIGN KEY (diffusion_model_id) REFERENCES image_diffusion_models(diffusion_model_id) ON DELETE CASCADE,
  FOREIGN KEY (video_model_id) REFERENCES video_generation_models(video_model_id) ON DELETE CASCADE,
  CHECK ((server_id IS NULL) <> (user_id IS NULL)),
  CONSTRAINT scoped_model_registrations_one_model CHECK (num_nonnulls(llm_id, embedding_model_id, diffusion_model_id, video_model_id, decision_model_id, speech_model_id, transcription_model_id) = 1)
);

SELECT add_column_if_not_exists('scoped_model_registrations', 'speech_model_id', 'INT REFERENCES speech_models(speech_model_id) ON DELETE CASCADE');
SELECT add_column_if_not_exists('scoped_model_registrations', 'transcription_model_id', 'INT REFERENCES transcription_models(transcription_model_id) ON DELETE CASCADE');
SELECT add_column_if_not_exists('scoped_model_registrations', 'decision_model_id', 'INT');
DO $$
DECLARE old_check RECORD;
BEGIN
  FOR old_check IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'scoped_model_registrations'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%num_nonnulls%'
  LOOP
    EXECUTE format('ALTER TABLE scoped_model_registrations DROP CONSTRAINT %I', old_check.conname);
  END LOOP;
  ALTER TABLE scoped_model_registrations ADD CONSTRAINT scoped_model_registrations_one_model
    CHECK (num_nonnulls(llm_id, embedding_model_id, diffusion_model_id, video_model_id, decision_model_id, speech_model_id, transcription_model_id) = 1);
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'scoped_model_registrations'::regclass
                 AND conname = 'scoped_model_registrations_decision_model_id_fkey') THEN
    ALTER TABLE scoped_model_registrations ADD CONSTRAINT scoped_model_registrations_decision_model_id_fkey
      FOREIGN KEY (decision_model_id) REFERENCES decision_models(decision_model_id) ON DELETE CASCADE;
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS idx_scoped_model_registrations_server_decision
  ON scoped_model_registrations(server_id, decision_model_id) WHERE user_id IS NULL AND decision_model_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_scoped_model_registrations_user_decision
  ON scoped_model_registrations(user_id, decision_model_id) WHERE server_id IS NULL AND decision_model_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_scoped_model_registrations_decision ON scoped_model_registrations(decision_model_id);

CREATE UNIQUE INDEX IF NOT EXISTS idx_scoped_model_registrations_server_llm
  ON scoped_model_registrations(server_id, llm_id) WHERE user_id IS NULL AND llm_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_scoped_model_registrations_user_llm
  ON scoped_model_registrations(user_id, llm_id) WHERE server_id IS NULL AND llm_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_scoped_model_registrations_server_embedding
  ON scoped_model_registrations(server_id, embedding_model_id)
  WHERE user_id IS NULL AND embedding_model_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_scoped_model_registrations_user_embedding
  ON scoped_model_registrations(user_id, embedding_model_id)
  WHERE server_id IS NULL AND embedding_model_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_scoped_model_registrations_server_diffusion
  ON scoped_model_registrations(server_id, diffusion_model_id)
  WHERE user_id IS NULL AND diffusion_model_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_scoped_model_registrations_user_diffusion
  ON scoped_model_registrations(user_id, diffusion_model_id)
  WHERE server_id IS NULL AND diffusion_model_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_scoped_model_registrations_server_video
  ON scoped_model_registrations(server_id, video_model_id)
  WHERE user_id IS NULL AND video_model_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_scoped_model_registrations_user_video
  ON scoped_model_registrations(user_id, video_model_id)
  WHERE server_id IS NULL AND video_model_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_scoped_model_registrations_server
  ON scoped_model_registrations(server_id);
CREATE INDEX IF NOT EXISTS idx_scoped_model_registrations_user
  ON scoped_model_registrations(user_id);
CREATE INDEX IF NOT EXISTS idx_scoped_model_registrations_llm
  ON scoped_model_registrations(llm_id);
CREATE INDEX IF NOT EXISTS idx_scoped_model_registrations_embedding
  ON scoped_model_registrations(embedding_model_id);
CREATE INDEX IF NOT EXISTS idx_scoped_model_registrations_diffusion
  ON scoped_model_registrations(diffusion_model_id);
CREATE INDEX IF NOT EXISTS idx_scoped_model_registrations_video
  ON scoped_model_registrations(video_model_id);

DROP TRIGGER IF EXISTS update_scoped_model_registrations_timestamp ON scoped_model_registrations;
CREATE TRIGGER update_scoped_model_registrations_timestamp
  BEFORE UPDATE ON scoped_model_registrations
  FOR EACH ROW EXECUTE FUNCTION update_timestamp();

CREATE TABLE IF NOT EXISTS user_saved_provider_configs (
  credential_created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  credential_last_attempt_at TIMESTAMPTZ,
  user_saved_config_id SERIAL PRIMARY KEY,
  user_id INT NOT NULL,
  provider TEXT NOT NULL,
  api_key BYTEA,
  key_version INTEGER DEFAULT 1,
  llm_id INT,
  diffusion_model_id INT,
  embedding_model_id INT,
  nai_diffusion_model_id INT,
  video_model_id INT,
  vision_llm_id INT,
  nai_preset_name TEXT,
  llm_temperature REAL,
  llm_top_p REAL,
  llm_top_k INTEGER,
  llm_frequency_penalty REAL,
  llm_presence_penalty REAL,
  llm_min_p REAL,
  llm_logit_biases JSONB DEFAULT '[]'::JSONB,
  llm_disabled_params TEXT[] DEFAULT '{}',
  thinking_level TEXT DEFAULT 'auto',
  enabled_capabilities TEXT[] DEFAULT '{}',
  assigned_capabilities TEXT[] DEFAULT '{}', -- Ownership survives switching off, so it is tracked apart from enablement.
  saved_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(user_id, provider),
  FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
  FOREIGN KEY (llm_id) REFERENCES llms(llm_id) ON DELETE SET NULL,
  FOREIGN KEY (diffusion_model_id) REFERENCES image_diffusion_models(diffusion_model_id) ON DELETE SET NULL,
  FOREIGN KEY (embedding_model_id) REFERENCES embedding_models(embedding_model_id) ON DELETE SET NULL,
  FOREIGN KEY (nai_diffusion_model_id) REFERENCES image_diffusion_models(diffusion_model_id) ON DELETE SET NULL,
  FOREIGN KEY (video_model_id) REFERENCES video_generation_models(video_model_id) ON DELETE SET NULL,
  FOREIGN KEY (vision_llm_id) REFERENCES llms(llm_id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_user_saved_provider_configs_user
  ON user_saved_provider_configs(user_id);

SELECT add_column_if_not_exists('user_saved_provider_configs', 'video_model_id', 'INTEGER', 'NULL');
SELECT add_column_if_not_exists('user_saved_provider_configs', 'vision_llm_id', 'INTEGER', 'NULL');
SELECT add_column_if_not_exists('user_saved_provider_configs', 'llm_temperature', 'REAL', 'NULL');
SELECT add_column_if_not_exists('user_saved_provider_configs', 'llm_top_p', 'REAL', 'NULL');
SELECT add_column_if_not_exists('user_saved_provider_configs', 'llm_top_k', 'INTEGER', 'NULL');
SELECT add_column_if_not_exists('user_saved_provider_configs', 'llm_frequency_penalty', 'REAL', 'NULL');
SELECT add_column_if_not_exists('user_saved_provider_configs', 'llm_presence_penalty', 'REAL', 'NULL');
SELECT add_column_if_not_exists('user_saved_provider_configs', 'llm_min_p', 'REAL', 'NULL');
SELECT add_column_if_not_exists('user_saved_provider_configs', 'llm_logit_biases', 'JSONB', '''[]''::JSONB');
SELECT add_column_if_not_exists('user_saved_provider_configs', 'llm_disabled_params', 'TEXT[]', 'ARRAY[]::TEXT[]');
SELECT add_column_if_not_exists('user_saved_provider_configs', 'thinking_level', 'TEXT', '''auto''');
SELECT add_column_if_not_exists('user_saved_provider_configs', 'enabled_capabilities', 'TEXT[]', 'ARRAY[]::TEXT[]');
SELECT add_column_if_not_exists('user_saved_provider_configs', 'assigned_capabilities', 'TEXT[]', 'ARRAY[]::TEXT[]');

DROP TRIGGER IF EXISTS update_user_saved_provider_configs_timestamp ON user_saved_provider_configs;
CREATE TRIGGER update_user_saved_provider_configs_timestamp
  BEFORE UPDATE ON user_saved_provider_configs
  FOR EACH ROW EXECUTE FUNCTION update_timestamp();

CREATE TABLE IF NOT EXISTS image_model_preferences (
  saved_config_id INT REFERENCES saved_provider_configs(saved_config_id) ON DELETE CASCADE,
  user_saved_config_id INT REFERENCES user_saved_provider_configs(user_saved_config_id) ON DELETE CASCADE,
  diffusion_model_id INT NOT NULL REFERENCES image_diffusion_models(diffusion_model_id) ON DELETE CASCADE,
  scoped_model_registration_id INT REFERENCES scoped_model_registrations(scoped_model_registration_id) ON DELETE CASCADE,
  custom_endpoint_id INT REFERENCES custom_endpoints(custom_endpoint_id) ON DELETE CASCADE,
  purpose TEXT CHECK (char_length(btrim(purpose)) BETWEEN 1 AND 160),
  enabled BOOLEAN NOT NULL DEFAULT false,
  enabled_order BIGINT,
  is_default BOOLEAN NOT NULL DEFAULT false CHECK (NOT is_default OR enabled),
  CHECK (num_nonnulls(saved_config_id, user_saved_config_id) = 1),
  UNIQUE (saved_config_id, diffusion_model_id),
  UNIQUE (user_saved_config_id, diffusion_model_id)
);

SELECT add_column_if_not_exists('image_model_preferences', 'enabled_order', 'BIGINT');
SELECT add_column_if_not_exists('image_model_preferences', 'is_default', 'BOOLEAN', 'false', 'NOT NULL CHECK (NOT is_default OR enabled)');
CREATE INDEX IF NOT EXISTS idx_image_model_preferences_model ON image_model_preferences(diffusion_model_id);

CREATE TABLE IF NOT EXISTS voice_samples (
  sample_id SERIAL PRIMARY KEY,
  server_id INT NOT NULL,
  name TEXT NOT NULL,
  file_path TEXT NOT NULL,
  ref_text TEXT,
  duration_ms INT DEFAULT 0,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  has_zonos_references BOOLEAN NOT NULL DEFAULT false,
  FOREIGN KEY (server_id) REFERENCES servers(server_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_voice_samples_server ON voice_samples(server_id);
SELECT add_column_if_not_exists('voice_samples', 'has_zonos_references', 'BOOLEAN', 'false', 'NOT NULL');

-- NULL uses the provider default.
SELECT add_column_if_not_exists('saved_provider_configs', 'llm_max_output_tokens', 'INTEGER', 'NULL');
SELECT add_column_if_not_exists('user_saved_provider_configs', 'llm_max_output_tokens', 'INTEGER', 'NULL');

CREATE TABLE IF NOT EXISTS server_chat_configs (
  response_reviewer_llm_id INT REFERENCES llms(llm_id) ON DELETE SET NULL,
  response_reviewer_prompt TEXT CHECK (char_length(response_reviewer_prompt) BETWEEN 1 AND 4000),
  response_rule_checker_ref JSONB,
  response_review_items TEXT[] NOT NULL DEFAULT '{persona,examples,history}' CHECK (response_review_items <@ ARRAY['persona', 'examples', 'history', 'context', 'tools']::TEXT[]),
  server_id                        INT         PRIMARY KEY REFERENCES servers(server_id) ON DELETE CASCADE,
  humanizer_streaming_enabled          BOOLEAN NOT NULL DEFAULT true,
  humanizer_pacing_enabled             BOOLEAN NOT NULL DEFAULT false,
  humanizer_sentence_split_enabled     BOOLEAN NOT NULL DEFAULT false,
  humanizer_lowercase_enabled          BOOLEAN NOT NULL DEFAULT false,
  humanizer_punctuation_split_enabled  BOOLEAN NOT NULL DEFAULT false,
  message_fetch_limit              INT         NOT NULL DEFAULT 40,
  send_message_limit               INT         NOT NULL DEFAULT 0, -- Caps sent messages (0 means unlimited) rather than tokens, so cutoffs land on complete chunks.
  match_limit                      INT         NOT NULL DEFAULT 3,
  cascade_limit                    INT         NOT NULL DEFAULT 3, -- Cascade limit 0 allows only the first trigger.
  timezone_offset                  REAL        NOT NULL DEFAULT 0,
  self_debug_enabled               BOOLEAN     NOT NULL DEFAULT false,
  model_randomizer_enabled         BOOLEAN     NOT NULL DEFAULT false,
  system_prompt                    TEXT,
  context_note                     TEXT,
  context_note_depth               INT         NOT NULL DEFAULT 0, -- Depth 0 means the very bottom; N clamps to the top when it exceeds the message count.
  response_prefill                 TEXT,
  llm_stop_strings                 TEXT[]      NOT NULL DEFAULT '{}',
  llm_stop_speaker_pattern_enabled BOOLEAN     NOT NULL DEFAULT false,
  llm_max_output_tokens            INT,
  llm_top_p                        REAL        NOT NULL DEFAULT 0.95,
  llm_top_k                        INT         NOT NULL DEFAULT 0,
  llm_frequency_penalty            REAL        NOT NULL DEFAULT 0.0,
  llm_presence_penalty             REAL        NOT NULL DEFAULT 0.0,
  llm_min_p                        REAL        NOT NULL DEFAULT 0.05,
  llm_logit_biases                 JSONB       NOT NULL DEFAULT '[]'::JSONB,
  fallback_model_refs              JSONB       NOT NULL DEFAULT '[]'::JSONB,
  created_at                       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

SELECT add_column_if_not_exists('server_chat_configs', 'response_prefill', 'TEXT');
SELECT add_column_if_not_exists('server_chat_configs', 'humanizer_streaming_enabled', 'BOOLEAN', 'true', 'NOT NULL');
SELECT add_column_if_not_exists('server_chat_configs', 'humanizer_pacing_enabled', 'BOOLEAN', 'false', 'NOT NULL');
SELECT add_column_if_not_exists('server_chat_configs', 'humanizer_sentence_split_enabled', 'BOOLEAN', 'false', 'NOT NULL');
SELECT add_column_if_not_exists('server_chat_configs', 'humanizer_lowercase_enabled', 'BOOLEAN', 'false', 'NOT NULL');
SELECT add_column_if_not_exists('server_chat_configs', 'humanizer_punctuation_split_enabled', 'BOOLEAN', 'false', 'NOT NULL');
SELECT add_column_if_not_exists('server_chat_configs', 'response_reviewer_llm_id', 'INT REFERENCES llms(llm_id) ON DELETE SET NULL');
SELECT add_column_if_not_exists('server_chat_configs', 'response_reviewer_prompt', 'TEXT CHECK (char_length(response_reviewer_prompt) BETWEEN 1 AND 4000)');
SELECT add_column_if_not_exists('server_chat_configs', 'response_rule_checker_ref', 'JSONB');
SELECT add_column_if_not_exists('server_chat_configs', 'response_review_items', 'TEXT[] CHECK (response_review_items <@ ARRAY[''persona'', ''examples'', ''history'', ''context'', ''tools'']::TEXT[])', '''{persona,examples,history}''', 'NOT NULL');

DROP TRIGGER IF EXISTS update_server_chat_configs_timestamp ON server_chat_configs;
CREATE TRIGGER update_server_chat_configs_timestamp
  BEFORE UPDATE ON server_chat_configs
  FOR EACH ROW EXECUTE FUNCTION update_timestamp();

CREATE TABLE IF NOT EXISTS server_notice_embeds_configs (
  server_id              INT      PRIMARY KEY REFERENCES servers(server_id) ON DELETE CASCADE,
  tool_notice_hidden_keys TEXT[]  NOT NULL DEFAULT '{image_analysis}', -- A missing key means the notice stays visible.
  tool_notice_verbosity  TEXT     NOT NULL DEFAULT 'minimal'
    CHECK (tool_notice_verbosity IN ('minimal', 'verbose')),
  created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

SELECT add_column_if_not_exists(
  'server_notice_embeds_configs',
  'tool_notice_verbosity',
  'TEXT',
  '''minimal''',
  'NOT NULL CHECK (tool_notice_verbosity IN (''minimal'', ''verbose''))'
);

DROP TRIGGER IF EXISTS update_server_notice_embeds_configs_timestamp ON server_notice_embeds_configs;
CREATE TRIGGER update_server_notice_embeds_configs_timestamp
  BEFORE UPDATE ON server_notice_embeds_configs
  FOR EACH ROW EXECUTE FUNCTION update_timestamp();

CREATE TABLE IF NOT EXISTS server_member_permissions_configs (
  server_id                          INT     PRIMARY KEY REFERENCES servers(server_id) ON DELETE CASCADE,
  server_memteaching_enabled         BOOLEAN NOT NULL DEFAULT false,
  self_teaching_enabled              BOOLEAN NOT NULL DEFAULT true,
  personal_memories_enabled          BOOLEAN NOT NULL DEFAULT true,
  hide_impersonation_embeds          BOOLEAN NOT NULL DEFAULT false,
  prompt_snapshot_enabled            BOOLEAN NOT NULL DEFAULT false,
  persona_export_enabled             BOOLEAN NOT NULL DEFAULT false,
  created_at                         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS update_server_member_permissions_configs_timestamp ON server_member_permissions_configs;
SELECT add_column_if_not_exists('server_member_permissions_configs', 'persona_export_enabled', 'BOOLEAN NOT NULL', 'false');
CREATE TRIGGER update_server_member_permissions_configs_timestamp
  BEFORE UPDATE ON server_member_permissions_configs
  FOR EACH ROW EXECUTE FUNCTION update_timestamp();

CREATE TABLE IF NOT EXISTS server_channel_scope_configs (
  server_id                   INT      PRIMARY KEY REFERENCES servers(server_id) ON DELETE CASCADE,
  rp_channel_ids              TEXT[]   NOT NULL DEFAULT '{}',
  private_channel_ids         TEXT[]   NOT NULL DEFAULT '{}', -- STMs from these channels never leak into other channels, and thought logs are never emitted from them.
  crosschannel_blocklist_ids  TEXT[]   NOT NULL DEFAULT '{}',
  stm_privacy_bypass          BOOLEAN  NOT NULL DEFAULT false, -- TRUE lets private-channel STMs leak into non-private channels, bypassing the default isolation.
  thought_log_channel_disc_id TEXT,
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS update_server_channel_scope_configs_timestamp ON server_channel_scope_configs;
CREATE TRIGGER update_server_channel_scope_configs_timestamp
  BEFORE UPDATE ON server_channel_scope_configs
  FOR EACH ROW EXECUTE FUNCTION update_timestamp();

CREATE TABLE IF NOT EXISTS server_welcome_configs (
  server_id               INT  PRIMARY KEY REFERENCES servers(server_id) ON DELETE CASCADE,
  welcome_channel_disc_id TEXT,
  welcome_prompt          TEXT,
  welcome_persona_id      INT  REFERENCES personas(persona_id) ON DELETE SET NULL,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS update_server_welcome_configs_timestamp ON server_welcome_configs;
CREATE TRIGGER update_server_welcome_configs_timestamp
  BEFORE UPDATE ON server_welcome_configs
  FOR EACH ROW EXECUTE FUNCTION update_timestamp();

CREATE TABLE IF NOT EXISTS server_trigger_behavior_configs (
  server_id                     INT     PRIMARY KEY REFERENCES servers(server_id) ON DELETE CASCADE,
  always_reply_enabled          BOOLEAN NOT NULL DEFAULT false,
  deliberate_trigger_mode       BOOLEAN NOT NULL DEFAULT false,
  deliberate_tool_mode          BOOLEAN NOT NULL DEFAULT false,
  deliberate_tool_context_turns INTEGER,
  deliberate_tool_triggers      JSONB   NOT NULL DEFAULT '{}'::JSONB,
  fast_regeneration_retry_enabled BOOLEAN NOT NULL DEFAULT false,
  fast_regeneration_continue_enabled BOOLEAN NOT NULL DEFAULT false,
  cooldown_type                 INT     NOT NULL DEFAULT 0, -- 0 off, 1 per-user, 2 per-channel, 3 server-wide (managers exempt), 4 strict server-wide.
  cooldown_length               INT     NOT NULL DEFAULT 5,
  created_at                    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
SELECT add_column_if_not_exists('server_trigger_behavior_configs', 'deliberate_tool_mode', 'BOOLEAN', 'false');
SELECT add_column_if_not_exists('server_trigger_behavior_configs', 'deliberate_tool_context_turns', 'INTEGER', 'NULL');
SELECT add_column_if_not_exists('server_trigger_behavior_configs', 'deliberate_tool_triggers', 'JSONB', '''{}''::JSONB');
SELECT add_column_if_not_exists('server_trigger_behavior_configs', 'fast_regeneration_retry_enabled', 'BOOLEAN', 'false');
SELECT add_column_if_not_exists('server_trigger_behavior_configs', 'fast_regeneration_continue_enabled', 'BOOLEAN', 'false');

DROP TRIGGER IF EXISTS update_server_trigger_behavior_configs_timestamp ON server_trigger_behavior_configs;
CREATE TRIGGER update_server_trigger_behavior_configs_timestamp
  BEFORE UPDATE ON server_trigger_behavior_configs
  FOR EACH ROW EXECUTE FUNCTION update_timestamp();

CREATE TABLE IF NOT EXISTS server_auto_trigger_configs (
  server_id            INT    PRIMARY KEY REFERENCES servers(server_id) ON DELETE CASCADE,
  autoch_disc_ids      TEXT[] NOT NULL DEFAULT '{}',
  autoch_threshold     INT    NOT NULL DEFAULT 0,
  autoch_threshold_max INT    NOT NULL DEFAULT 0,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS update_server_auto_trigger_configs_timestamp ON server_auto_trigger_configs;
CREATE TRIGGER update_server_auto_trigger_configs_timestamp
  BEFORE UPDATE ON server_auto_trigger_configs
  FOR EACH ROW EXECUTE FUNCTION update_timestamp();

CREATE TABLE IF NOT EXISTS server_capabilities_configs (
  response_drafting_enabled BOOLEAN NOT NULL DEFAULT false,
  server_id              INT     PRIMARY KEY REFERENCES servers(server_id) ON DELETE CASCADE,
  emoji_usage_enabled    BOOLEAN NOT NULL DEFAULT true,
  sticker_usage_enabled  BOOLEAN NOT NULL DEFAULT true,
  web_search_enabled     BOOLEAN NOT NULL DEFAULT true,
  manage_message_enabled BOOLEAN NOT NULL DEFAULT true,
  thread_creation_enabled BOOLEAN NOT NULL DEFAULT true,
  conditioning_interactions_enabled BOOLEAN NOT NULL DEFAULT true,
  dice_rolling_enabled BOOLEAN NOT NULL DEFAULT true,
  task_management_enabled BOOLEAN NOT NULL DEFAULT true,
  cross_channel_messaging_enabled BOOLEAN NOT NULL DEFAULT true,
  imagegen_enabled       BOOLEAN NOT NULL DEFAULT true,
  danbooru_enabled       BOOLEAN NOT NULL DEFAULT true,
  videogen_enabled       BOOLEAN NOT NULL DEFAULT false,
  motion_viewer_enabled BOOLEAN NOT NULL DEFAULT true,
  motion_viewer_max_input_mb INT CHECK (motion_viewer_max_input_mb BETWEEN 1 AND 100),
  motion_viewer_gif_mode TEXT NOT NULL DEFAULT 'individual' CHECK (motion_viewer_gif_mode IN ('individual', 'grid')),
  motion_viewer_grid_resolution INT NOT NULL DEFAULT 1280 CHECK (motion_viewer_grid_resolution BETWEEN 256 AND 2048),
  motion_viewer_frames_per_grid INT NOT NULL DEFAULT 9 CHECK (motion_viewer_frames_per_grid BETWEEN 1 AND 16),
  motion_viewer_max_grids INT NOT NULL DEFAULT 2 CHECK (motion_viewer_max_grids BETWEEN 1 AND 4),
  voice_message_enabled  BOOLEAN NOT NULL DEFAULT true,
  user_blocking_enabled  BOOLEAN NOT NULL DEFAULT true,
  time_awareness_enabled BOOLEAN NOT NULL DEFAULT true,
  tool_use_enabled       BOOLEAN NOT NULL DEFAULT true,
  short_term_memory_enabled BOOLEAN NOT NULL DEFAULT false,
  user_info_updates_enabled BOOLEAN NOT NULL DEFAULT true,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

SELECT add_column_if_not_exists('server_capabilities_configs', 'response_drafting_enabled', 'BOOLEAN NOT NULL', 'false');
SELECT add_column_if_not_exists('server_capabilities_configs', 'danbooru_enabled', 'BOOLEAN NOT NULL', 'true');
SELECT add_column_if_not_exists('server_capabilities_configs', 'motion_viewer_enabled', 'BOOLEAN NOT NULL', 'true');
SELECT add_column_if_not_exists('server_capabilities_configs', 'motion_viewer_max_input_mb', 'INT', NULL, 'CHECK (motion_viewer_max_input_mb BETWEEN 1 AND 100)');
ALTER TABLE server_capabilities_configs
  ALTER COLUMN motion_viewer_max_input_mb DROP NOT NULL,
  ALTER COLUMN motion_viewer_max_input_mb DROP DEFAULT;
SELECT add_column_if_not_exists('server_capabilities_configs', 'motion_viewer_gif_mode', 'TEXT NOT NULL', '''individual''', 'CHECK (motion_viewer_gif_mode IN (''individual'', ''grid''))');
SELECT add_column_if_not_exists('server_capabilities_configs', 'motion_viewer_grid_resolution', 'INT NOT NULL', '1280', 'CHECK (motion_viewer_grid_resolution BETWEEN 256 AND 2048)');
SELECT add_column_if_not_exists('server_capabilities_configs', 'motion_viewer_frames_per_grid', 'INT NOT NULL', '9', 'CHECK (motion_viewer_frames_per_grid BETWEEN 1 AND 16)');
SELECT add_column_if_not_exists('server_capabilities_configs', 'motion_viewer_max_grids', 'INT NOT NULL', '2', 'CHECK (motion_viewer_max_grids BETWEEN 1 AND 4)');
SELECT add_column_if_not_exists('server_capabilities_configs', 'conditioning_interactions_enabled', 'BOOLEAN NOT NULL', 'true');
ALTER TABLE server_capabilities_configs ALTER COLUMN conditioning_interactions_enabled SET DEFAULT true;
SELECT add_column_if_not_exists('server_capabilities_configs', 'dice_rolling_enabled', 'BOOLEAN NOT NULL', 'true');
SELECT add_column_if_not_exists('server_capabilities_configs', 'task_management_enabled', 'BOOLEAN NOT NULL', 'true');
SELECT add_column_if_not_exists('server_capabilities_configs', 'cross_channel_messaging_enabled', 'BOOLEAN NOT NULL', 'true');
ALTER TABLE server_capabilities_configs ALTER COLUMN dice_rolling_enabled SET DEFAULT true;
ALTER TABLE server_capabilities_configs ALTER COLUMN short_term_memory_enabled SET DEFAULT false;

DROP TRIGGER IF EXISTS update_server_capabilities_configs_timestamp ON server_capabilities_configs;
CREATE TRIGGER update_server_capabilities_configs_timestamp
  BEFORE UPDATE ON server_capabilities_configs
  FOR EACH ROW EXECUTE FUNCTION update_timestamp();

CREATE TABLE IF NOT EXISTS server_novelai_imagegen_configs (
  server_id              INT       PRIMARY KEY REFERENCES servers(server_id) ON DELETE CASCADE,
  nai_preset_name        TEXT,
  image_style_snippets   JSONB     NOT NULL DEFAULT '[]'::JSONB,
  image_default_positive_tags         TEXT[]    NOT NULL DEFAULT '{"absurdres","aesthetic","very aesthetic","masterpiece","best quality","good quality","newest"}',
  image_default_negative_tags      TEXT[]    NOT NULL DEFAULT '{"lowres","worst quality","low quality","bad quality","old","oldest","unfinished","scan artifacts","jpeg artifacts","jaggy lines","unclear","sketch","blurry","bad anatomy","very displeasing","displeasing","bad hands","bad fingers","missing fingers","bad proportions","bad perspective","bad eyes","bad pupils","multiple heads","extra faces","many arms","poorly drawn face","poorly drawn hands","fused hands","bad feet","too many legs","malformed limbs","extra arms","multiple ears","extra digits","fewer digits","twitter username","username","watermark","signature","2koma","4koma","comic"}',
  nai_sampler            TEXT,
  nai_steps              SMALLINT,
  nai_scale              REAL,
  nai_noise_schedule     TEXT,
  nai_cfg_rescale        REAL,
  nai_diffusion_model_id INT       REFERENCES image_diffusion_models(diffusion_model_id) ON DELETE SET NULL,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

SELECT add_column_if_not_exists('server_novelai_imagegen_configs', 'image_style_snippets', 'JSONB', '''[]''::JSONB', 'NOT NULL');

DROP TRIGGER IF EXISTS update_server_novelai_imagegen_configs_timestamp ON server_novelai_imagegen_configs;
CREATE TRIGGER update_server_novelai_imagegen_configs_timestamp
  BEFORE UPDATE ON server_novelai_imagegen_configs
  FOR EACH ROW EXECUTE FUNCTION update_timestamp();

CREATE TABLE IF NOT EXISTS server_nsfw_configs (
  server_id                      INT     PRIMARY KEY REFERENCES servers(server_id) ON DELETE CASCADE,
  uncensor_injection_enabled     BOOLEAN NOT NULL DEFAULT false,
  uncensor_unicode_space_enabled BOOLEAN NOT NULL DEFAULT false,
  uncensor_sanitize_enabled      BOOLEAN NOT NULL DEFAULT false,
  created_at                     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS update_server_nsfw_configs_timestamp ON server_nsfw_configs;
CREATE TRIGGER update_server_nsfw_configs_timestamp
  BEFORE UPDATE ON server_nsfw_configs
  FOR EACH ROW EXECUTE FUNCTION update_timestamp();

CREATE TABLE IF NOT EXISTS server_speech_configs (
  server_id                  INT     PRIMARY KEY REFERENCES servers(server_id) ON DELETE CASCADE,
  speech_design_endpoint_id INT REFERENCES custom_endpoints(custom_endpoint_id) ON DELETE SET NULL,
  speech_clone_endpoint_id INT REFERENCES custom_endpoints(custom_endpoint_id) ON DELETE SET NULL,
  voice_llm_id INT REFERENCES llms(llm_id) ON DELETE SET NULL,
  voice_stt_connection_id INT REFERENCES custom_endpoint_connections(connection_id) ON DELETE SET NULL,
  voice_tts_connection_id INT REFERENCES custom_endpoint_connections(connection_id) ON DELETE SET NULL,
  voice_transcript_chat_mode BOOLEAN NOT NULL DEFAULT false,
  voice_reply_speaker_turns  INT     NOT NULL DEFAULT 6,
  chatterbox_turbo_enabled   BOOLEAN NOT NULL DEFAULT true,
  chatterbox_cfg_weight      REAL    NOT NULL DEFAULT 0.5,
  chatterbox_exaggeration    REAL    NOT NULL DEFAULT 0.5,
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

SELECT add_column_if_not_exists('server_speech_configs', 'speech_design_endpoint_id', 'INT REFERENCES custom_endpoints(custom_endpoint_id) ON DELETE SET NULL');
SELECT add_column_if_not_exists('server_speech_configs', 'speech_clone_endpoint_id', 'INT REFERENCES custom_endpoints(custom_endpoint_id) ON DELETE SET NULL');
ALTER TABLE server_speech_configs ALTER COLUMN voice_transcript_chat_mode SET DEFAULT false;

SELECT add_column_if_not_exists('server_speech_configs', 'voice_llm_id', 'INT REFERENCES llms(llm_id) ON DELETE SET NULL');
SELECT add_column_if_not_exists('server_speech_configs', 'voice_stt_connection_id', 'INT REFERENCES custom_endpoint_connections(connection_id) ON DELETE SET NULL');
SELECT add_column_if_not_exists('server_speech_configs', 'voice_tts_connection_id', 'INT REFERENCES custom_endpoint_connections(connection_id) ON DELETE SET NULL');
SELECT add_column_if_not_exists('server_speech_configs', 'voice_reply_speaker_turns', 'INT', '6');

DROP TRIGGER IF EXISTS update_server_speech_configs_timestamp ON server_speech_configs;
CREATE TRIGGER update_server_speech_configs_timestamp
  BEFORE UPDATE ON server_speech_configs
  FOR EACH ROW EXECUTE FUNCTION update_timestamp();

CREATE TABLE IF NOT EXISTS server_byok_configs (
  server_id      INT     PRIMARY KEY REFERENCES servers(server_id) ON DELETE CASCADE,
  user_byok_mode BOOLEAN NOT NULL DEFAULT false,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS update_server_byok_configs_timestamp ON server_byok_configs;
CREATE TRIGGER update_server_byok_configs_timestamp
  BEFORE UPDATE ON server_byok_configs
  FOR EACH ROW EXECUTE FUNCTION update_timestamp();

CREATE TABLE IF NOT EXISTS server_memory_configs (
  server_id              INT     PRIMARY KEY REFERENCES servers(server_id) ON DELETE CASCADE,
  memory_tagging_enabled BOOLEAN NOT NULL DEFAULT false,
  channel_memory_enabled BOOLEAN NOT NULL DEFAULT false,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
SELECT add_column_if_not_exists('server_memory_configs', 'channel_memory_enabled', 'BOOLEAN', 'false');

DROP TRIGGER IF EXISTS update_server_memory_configs_timestamp ON server_memory_configs;
CREATE TRIGGER update_server_memory_configs_timestamp
  BEFORE UPDATE ON server_memory_configs
  FOR EACH ROW EXECUTE FUNCTION update_timestamp();

CREATE TABLE IF NOT EXISTS server_model_configs (
  credential_activity_epoch UUID NOT NULL DEFAULT gen_random_uuid(),
  credential_created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  credential_last_attempt_at TIMESTAMPTZ,
  server_id                           INT         PRIMARY KEY REFERENCES servers(server_id) ON DELETE CASCADE,
  llm_id                              INT         REFERENCES llms(llm_id) ON DELETE SET NULL,
  embedding_model_id                  INT         REFERENCES embedding_models(embedding_model_id) ON DELETE SET NULL,
  diffusion_model_id                  INT         REFERENCES image_diffusion_models(diffusion_model_id) ON DELETE SET NULL,
  video_model_id                      INT         REFERENCES video_generation_models(video_model_id) ON DELETE SET NULL,
  vision_llm_id                       INT         REFERENCES llms(llm_id) ON DELETE SET NULL,
  decision_model_id                   INT         REFERENCES decision_models(decision_model_id) ON DELETE SET NULL,
  api_key                             BYTEA,
  key_version                         INT         NOT NULL DEFAULT 1,
  llm_temperature                     REAL        NOT NULL DEFAULT 1.0,
  thinking_level                      TEXT        NOT NULL DEFAULT 'auto',
  llm_disabled_params                 TEXT[]      NOT NULL DEFAULT '{}',
  custom_endpoint_url                 TEXT,
  custom_model_name                   TEXT,
  custom_num_ctx                      INT,
  fallback_llm_ids                    JSONB       NOT NULL DEFAULT '[]'::JSONB,
  other_model_codename                TEXT,
  other_model_capabilities            JSONB,
  other_model_capabilities_fetched_at TIMESTAMPTZ,
  hide_respond_embed                  BOOLEAN     NOT NULL DEFAULT false,
  created_at                          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

SELECT add_column_if_not_exists('server_model_configs', 'decision_model_id', 'INT REFERENCES decision_models(decision_model_id) ON DELETE SET NULL');

DROP TRIGGER IF EXISTS update_server_model_configs_timestamp ON server_model_configs;
CREATE TRIGGER update_server_model_configs_timestamp
  BEFORE UPDATE ON server_model_configs
  FOR EACH ROW EXECUTE FUNCTION update_timestamp();

CREATE TABLE IF NOT EXISTS server_auto_trigger_persona_overrides (
  server_id       INT  NOT NULL,
  channel_disc_id TEXT NOT NULL,
  persona_id      INT  NOT NULL,
  created_at      TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (server_id, channel_disc_id),
  FOREIGN KEY (server_id)  REFERENCES servers(server_id)   ON DELETE CASCADE,
  FOREIGN KEY (persona_id) REFERENCES personas(persona_id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS persona_context_note_configs (
  persona_id         INT PRIMARY KEY REFERENCES personas(persona_id) ON DELETE CASCADE,
  context_note       TEXT,
  context_note_depth INT  NOT NULL DEFAULT 0,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS update_persona_context_note_configs_timestamp ON persona_context_note_configs;
CREATE TRIGGER update_persona_context_note_configs_timestamp
  BEFORE UPDATE ON persona_context_note_configs
  FOR EACH ROW EXECUTE FUNCTION update_timestamp();

CREATE TABLE IF NOT EXISTS persona_voice_configs (
  persona_id                INT PRIMARY KEY REFERENCES personas(persona_id) ON DELETE CASCADE,
  speech_voice_sample_id    INT REFERENCES voice_samples(sample_id) ON DELETE SET NULL,
  speech_voice_id           TEXT,
  speech_voice_name         TEXT,
  gemini_live_voice_name    TEXT,
  speech_voice_design_prompt TEXT,
  inherited_voice_design_prompt TEXT,
  keep_preset_voice_reference BOOLEAN NOT NULL DEFAULT false,
  voice_source_priority TEXT NOT NULL DEFAULT 'clone' CHECK (voice_source_priority IN ('design', 'clone')),
  created_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

SELECT add_column_if_not_exists('persona_voice_configs', 'gemini_live_voice_name', 'TEXT', NULL);
SELECT add_column_if_not_exists('persona_voice_configs', 'inherited_voice_design_prompt', 'TEXT', NULL);
SELECT add_column_if_not_exists('persona_voice_configs', 'keep_preset_voice_reference', 'BOOLEAN NOT NULL', 'false');
SELECT add_column_if_not_exists('persona_voice_configs', 'voice_source_priority', 'TEXT NOT NULL CHECK (voice_source_priority IN (''design'', ''clone''))', '''clone''');
ALTER TABLE persona_voice_configs ALTER COLUMN voice_source_priority SET DEFAULT 'clone';

DROP TRIGGER IF EXISTS update_persona_voice_configs_timestamp ON persona_voice_configs;
CREATE TRIGGER update_persona_voice_configs_timestamp
  BEFORE UPDATE ON persona_voice_configs
  FOR EACH ROW EXECUTE FUNCTION update_timestamp();

CREATE TABLE IF NOT EXISTS persona_imagegen_configs (
  persona_id      INT    PRIMARY KEY REFERENCES personas(persona_id) ON DELETE CASCADE,
  physical_appearance_tags        TEXT[] NOT NULL DEFAULT '{}',
  char_ref_url TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS update_persona_imagegen_configs_timestamp ON persona_imagegen_configs;
CREATE TRIGGER update_persona_imagegen_configs_timestamp
  BEFORE UPDATE ON persona_imagegen_configs
  FOR EACH ROW EXECUTE FUNCTION update_timestamp();

CREATE TABLE IF NOT EXISTS persona_textgen_configs (
  persona_id      INT      PRIMARY KEY REFERENCES personas(persona_id) ON DELETE CASCADE,
  nai_attg_author TEXT,
  nai_attg_title  TEXT,
  nai_attg_tags   TEXT,
  nai_attg_genre  TEXT,
  nai_attg_stars  SMALLINT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS update_persona_textgen_configs_timestamp ON persona_textgen_configs;
CREATE TRIGGER update_persona_textgen_configs_timestamp
  BEFORE UPDATE ON persona_textgen_configs
  FOR EACH ROW EXECUTE FUNCTION update_timestamp();

CREATE TABLE IF NOT EXISTS user_personalization_configs (
  user_id                            INT     PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
  user_nickname                      TEXT,
  shortterm_cache_crossserver_opt_in BOOLEAN NOT NULL DEFAULT false,
  physical_appearance_tags                      TEXT[]  NOT NULL DEFAULT '{}',
  char_ref_url                       TEXT,
  impersonation_prompt               TEXT,
  personal_dtm                       TEXT    NOT NULL DEFAULT 'follow',
  personal_deliberate_tool_mode      TEXT    NOT NULL DEFAULT 'follow',
  personal_server_fallback_enabled   BOOLEAN NOT NULL DEFAULT true,
  natural_nudge_opt_out              BOOLEAN NOT NULL DEFAULT false,
  timezone_offset                    REAL    CHECK (timezone_offset IS NULL OR (timezone_offset BETWEEN -12 AND 14 AND timezone_offset * 4 = round(timezone_offset * 4))),
  prefix_override                    TEXT,
  suffix_override                    TEXT,
  gender_identity                    TEXT,
  pronouns                           TEXT,
  addressing_style                   TEXT CHECK (addressing_style IS NULL OR addressing_style IN ('masculine', 'feminine', 'neutral')),
  fallback_model_refs                JSONB   NOT NULL DEFAULT '[]'::JSONB,
  model_randomizer_enabled           BOOLEAN NOT NULL DEFAULT false,
  created_at                         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS update_user_personalization_configs_timestamp ON user_personalization_configs;
CREATE TRIGGER update_user_personalization_configs_timestamp
  BEFORE UPDATE ON user_personalization_configs
  FOR EACH ROW EXECUTE FUNCTION update_timestamp();

CREATE TABLE IF NOT EXISTS user_persona_naming_preferences (
  user_id INT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  persona_lineage_id BIGINT NOT NULL,
  nickname_override TEXT,
  prefix_override TEXT,
  suffix_override TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, persona_lineage_id)
);

DROP TRIGGER IF EXISTS update_user_persona_naming_preferences_timestamp
  ON user_persona_naming_preferences;
CREATE TRIGGER update_user_persona_naming_preferences_timestamp
  BEFORE UPDATE ON user_persona_naming_preferences
  FOR EACH ROW EXECUTE FUNCTION update_timestamp();

CREATE TABLE IF NOT EXISTS persona_naming_configs (
  persona_id INT PRIMARY KEY REFERENCES personas(persona_id) ON DELETE CASCADE,
  prefixes JSONB NOT NULL DEFAULT '{}'::JSONB,
  suffixes JSONB NOT NULL DEFAULT '{}'::JSONB,
  address_terms JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS update_persona_naming_configs_timestamp ON persona_naming_configs;
CREATE TRIGGER update_persona_naming_configs_timestamp
  BEFORE UPDATE ON persona_naming_configs
  FOR EACH ROW EXECUTE FUNCTION update_timestamp();

INSERT INTO persona_naming_configs (persona_id)
SELECT persona_id FROM personas
ON CONFLICT (persona_id) DO NOTHING;

-- Server-local, so exports exclude it.
CREATE TABLE IF NOT EXISTS channel_prompt_overrides (
    server_id INT NOT NULL REFERENCES servers(server_id) ON DELETE CASCADE,
    channel_disc_id TEXT NOT NULL,
    channel_prompt TEXT NOT NULL,
    channel_prompt_mode TEXT NOT NULL DEFAULT 'append' CHECK (channel_prompt_mode IN ('append', 'replace')),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (server_id, channel_disc_id)
);

CREATE INDEX IF NOT EXISTS idx_channel_prompt_overrides_server ON channel_prompt_overrides(server_id);

DROP TRIGGER IF EXISTS update_channel_prompt_overrides_timestamp ON channel_prompt_overrides;
CREATE TRIGGER update_channel_prompt_overrides_timestamp
    BEFORE UPDATE ON channel_prompt_overrides
    FOR EACH ROW EXECUTE FUNCTION update_timestamp();

-- The in-process STM cache writes through to short_term_memories.
CREATE TABLE IF NOT EXISTS server_stm_configs (
  server_id                 INT         PRIMARY KEY REFERENCES servers(server_id) ON DELETE CASCADE,
  refresh_cadence           INT         NOT NULL DEFAULT 10,
  render_mode               TEXT        NOT NULL DEFAULT 'crude_summary'
                                          CHECK (render_mode IN ('supersede', 'crude_summary')),
  crude_message_count       INT         NOT NULL DEFAULT 6,
  summarizer_instructions_override TEXT,
  content_injection_depth   INT         NOT NULL DEFAULT -1,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS stm_cadence_migration_145 (
  server_id INT PRIMARY KEY REFERENCES server_stm_configs(server_id) ON DELETE CASCADE
);

SELECT add_column_if_not_exists('server_stm_configs', 'summarizer_instructions_override', 'TEXT');

DROP TRIGGER IF EXISTS update_server_stm_configs_timestamp ON server_stm_configs;
CREATE TRIGGER update_server_stm_configs_timestamp
  BEFORE UPDATE ON server_stm_configs
  FOR EACH ROW EXECUTE FUNCTION update_timestamp();

CREATE TABLE IF NOT EXISTS stm_categories (
  stm_category_id  SERIAL      PRIMARY KEY,
  server_id        INT         NOT NULL REFERENCES servers(server_id) ON DELETE CASCADE,
  position         INT         NOT NULL CHECK (position BETWEEN 0 AND 4),
  label            TEXT        NOT NULL,
  description      TEXT        NOT NULL,
  UNIQUE (server_id, position)
);

CREATE INDEX IF NOT EXISTS idx_stm_categories_server ON stm_categories(server_id);

CREATE TABLE IF NOT EXISTS short_term_memories (
  stm_id               SERIAL      PRIMARY KEY,
  server_disc_id       TEXT,
  user_disc_id         TEXT,
  channel_disc_id      TEXT        NOT NULL,
  persona_id           INT,
  persona_lineage_id   INT,
  scope_kind           TEXT        NOT NULL CHECK (scope_kind IN ('server', 'user')),
  categories           JSONB       NOT NULL DEFAULT '{}',
  summary              TEXT,
  summarized_through   TIMESTAMPTZ,
  turns_since_refresh  INT         NOT NULL DEFAULT 0,
  last_refreshed_turn  INT         NOT NULL DEFAULT 0,
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

SELECT add_column_if_not_exists('short_term_memories', 'summarized_through', 'TIMESTAMPTZ');

CREATE UNIQUE INDEX IF NOT EXISTS idx_stm_scope_unique
  ON short_term_memories(
    scope_kind,
    COALESCE(server_disc_id, ''),
    COALESCE(user_disc_id,   ''),
    channel_disc_id,
    COALESCE(persona_id, 0)
  );

CREATE INDEX IF NOT EXISTS idx_stm_updated_at ON short_term_memories(updated_at);

DROP TRIGGER IF EXISTS update_short_term_memories_timestamp ON short_term_memories;
CREATE TRIGGER update_short_term_memories_timestamp
  BEFORE UPDATE ON short_term_memories
  FOR EACH ROW EXECUTE FUNCTION update_timestamp();

-- Server-local, so exports exclude it.
CREATE TABLE IF NOT EXISTS channel_context_notes (
    server_id           INT  NOT NULL REFERENCES servers(server_id) ON DELETE CASCADE,
    channel_disc_id     TEXT NOT NULL,
    context_note        TEXT NOT NULL,
    context_note_depth  INT  NOT NULL DEFAULT 0,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (server_id, channel_disc_id)
);

CREATE INDEX IF NOT EXISTS idx_channel_context_notes_server ON channel_context_notes(server_id);

DROP TRIGGER IF EXISTS update_channel_context_notes_timestamp ON channel_context_notes;
CREATE TRIGGER update_channel_context_notes_timestamp
    BEFORE UPDATE ON channel_context_notes
    FOR EACH ROW EXECUTE FUNCTION update_timestamp();

-- High-frequency telemetry is never exported, and count and last_at stay out of indexes so counter updates stay HOT.
CREATE TABLE IF NOT EXISTS stat_counters (
  server_id          INT         NOT NULL REFERENCES servers(server_id) ON DELETE CASCADE,
  user_id            INT         NOT NULL REFERENCES users(user_id)     ON DELETE CASCADE,
  persona_lineage_id BIGINT      NOT NULL DEFAULT 0,  -- 0 sentinel = persona-agnostic metric
  metric             TEXT        NOT NULL,
  metric_key         TEXT        NOT NULL DEFAULT '',
  bucket             DATE        NOT NULL,
  count              BIGINT      NOT NULL DEFAULT 0,
  first_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (server_id, user_id, persona_lineage_id, metric, metric_key, bucket)
);

CREATE INDEX IF NOT EXISTS idx_stat_counters_server_metric_bucket
  ON stat_counters(server_id, metric, bucket);
CREATE INDEX IF NOT EXISTS idx_stat_counters_user_metric_bucket
  ON stat_counters(user_id, metric, bucket);
CREATE INDEX IF NOT EXISTS idx_stat_counters_user_lineage_metric
  ON stat_counters(user_id, persona_lineage_id, metric);

CREATE TABLE IF NOT EXISTS server_natural_nudge_configs (
  server_id                 INT      PRIMARY KEY REFERENCES servers(server_id) ON DELETE CASCADE,
  idle_nudges_enabled          BOOLEAN  NOT NULL DEFAULT true,
  active_nudges_enabled          BOOLEAN  NOT NULL DEFAULT true,
  channel_disc_ids          TEXT[]   NOT NULL DEFAULT '{}',
  llm_id                    INT      REFERENCES llms(llm_id) ON DELETE SET NULL,
  checker_llm_id            INT      REFERENCES llms(llm_id) ON DELETE SET NULL,
  checker_decision_model_id INT      REFERENCES decision_models(decision_model_id) ON DELETE SET NULL,
  idle_nudge_frequency         SMALLINT NOT NULL DEFAULT 1 CHECK (idle_nudge_frequency BETWEEN 0 AND 3),
  active_nudge_frequency        SMALLINT NOT NULL DEFAULT 1 CHECK (active_nudge_frequency BETWEEN 0 AND 3),
  disabled_builtin_idle_nudges TEXT[]   NOT NULL DEFAULT '{}',
  category_weights          JSONB NOT NULL DEFAULT '{"ping_user":30,"revive_topic":25,"start_topic":30,"play_scene":15}',
  heat_offset               INT NOT NULL DEFAULT 0 CHECK (heat_offset BETWEEN -1000 AND 1000),
  created_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT server_natural_nudge_configs_one_checker
    CHECK (num_nonnulls(checker_llm_id, checker_decision_model_id) <= 1)
);

SELECT add_column_if_not_exists('server_natural_nudge_configs', 'category_weights', 'JSONB NOT NULL', '''{"ping_user":30,"revive_topic":25,"start_topic":30,"play_scene":15}''');
SELECT add_column_if_not_exists('server_natural_nudge_configs', 'heat_offset', 'INT NOT NULL CHECK (heat_offset BETWEEN -1000 AND 1000)', '0');
SELECT add_column_if_not_exists('server_natural_nudge_configs', 'checker_llm_id', 'INT REFERENCES llms(llm_id) ON DELETE SET NULL');
SELECT add_column_if_not_exists('server_natural_nudge_configs', 'checker_decision_model_id', 'INT REFERENCES decision_models(decision_model_id) ON DELETE SET NULL');
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'server_natural_nudge_configs_one_checker') THEN
    ALTER TABLE server_natural_nudge_configs ADD CONSTRAINT server_natural_nudge_configs_one_checker
      CHECK (num_nonnulls(checker_llm_id, checker_decision_model_id) <= 1);
  END IF;
END $$;

DROP TRIGGER IF EXISTS update_server_natural_nudge_configs_timestamp ON server_natural_nudge_configs;
CREATE TRIGGER update_server_natural_nudge_configs_timestamp
  BEFORE UPDATE ON server_natural_nudge_configs
  FOR EACH ROW EXECUTE FUNCTION update_timestamp();

CREATE TABLE IF NOT EXISTS server_natural_nudge_custom_idle_nudges (
  custom_idle_nudge_id        SERIAL   PRIMARY KEY,
  server_id         INT      NOT NULL REFERENCES servers(server_id) ON DELETE CASCADE,
  category          TEXT     NOT NULL CHECK (category IN ('ping_user', 'revive_topic', 'start_topic', 'play_scene')),
  title             TEXT     NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 80),
  brief             TEXT     NOT NULL CHECK (char_length(btrim(brief)) BETWEEN 1 AND 1000),
  agenda_hint       TEXT     CHECK (agenda_hint IS NULL OR char_length(agenda_hint) <= 500),
  prerequisites     TEXT[]   NOT NULL DEFAULT '{}',
  recommended_tools TEXT[]   NOT NULL DEFAULT '{}',
  enabled           BOOLEAN  NOT NULL DEFAULT true,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_natural_nudge_custom_idle_nudges_server ON server_natural_nudge_custom_idle_nudges(server_id);

DROP TRIGGER IF EXISTS update_server_natural_nudge_custom_idle_nudges_timestamp ON server_natural_nudge_custom_idle_nudges;
CREATE TRIGGER update_server_natural_nudge_custom_idle_nudges_timestamp
  BEFORE UPDATE ON server_natural_nudge_custom_idle_nudges
  FOR EACH ROW EXECUTE FUNCTION update_timestamp();

-- Persona IDs live in a JSONB array, so deleting every scoped persona cannot cascade the scope to empty, which would read as open to everyone.
CREATE TABLE IF NOT EXISTS server_natural_nudge_persona_scopes (
  server_id      INT   NOT NULL REFERENCES servers(server_id) ON DELETE CASCADE,
  idle_nudge_key TEXT  NOT NULL,
  persona_ids    JSONB NOT NULL
                 CHECK (jsonb_typeof(persona_ids) = 'array' AND jsonb_array_length(persona_ids) > 0),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (server_id, idle_nudge_key)
);

DROP TRIGGER IF EXISTS update_server_natural_nudge_persona_scopes_timestamp ON server_natural_nudge_persona_scopes;
CREATE TRIGGER update_server_natural_nudge_persona_scopes_timestamp
  BEFORE UPDATE ON server_natural_nudge_persona_scopes
  FOR EACH ROW EXECUTE FUNCTION update_timestamp();

CREATE TABLE IF NOT EXISTS persona_natural_nudge_configs (
  persona_id    INT      PRIMARY KEY REFERENCES personas(persona_id) ON DELETE CASCADE,
  talkativeness SMALLINT NOT NULL DEFAULT 2 CHECK (talkativeness BETWEEN 0 AND 4),
  interests     JSONB    NOT NULL DEFAULT '[]'::JSONB
                CHECK (jsonb_typeof(interests) = 'array' AND jsonb_array_length(interests) <= 8),
  authored_idle_nudges JSONB
                CHECK (authored_idle_nudges IS NULL
                  OR (jsonb_typeof(authored_idle_nudges) = 'array' AND jsonb_array_length(authored_idle_nudges) <= 20)),
  disabled_idle_nudge_ids JSONB NOT NULL DEFAULT '[]'::JSONB
                CHECK (jsonb_typeof(disabled_idle_nudge_ids) = 'array'),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

SELECT add_column_if_not_exists(
  'persona_natural_nudge_configs',
  'authored_idle_nudges',
  'JSONB',
  NULL,
  'CHECK (authored_idle_nudges IS NULL OR (jsonb_typeof(authored_idle_nudges) = ''array'' AND jsonb_array_length(authored_idle_nudges) <= 20))'
);
SELECT add_column_if_not_exists(
  'persona_natural_nudge_configs',
  'disabled_idle_nudge_ids',
  'JSONB',
  '''[]''::JSONB',
  'NOT NULL CHECK (jsonb_typeof(disabled_idle_nudge_ids) = ''array'')'
);

DROP TRIGGER IF EXISTS update_persona_natural_nudge_configs_timestamp ON persona_natural_nudge_configs;
CREATE TRIGGER update_persona_natural_nudge_configs_timestamp
  BEFORE UPDATE ON persona_natural_nudge_configs
  FOR EACH ROW EXECUTE FUNCTION update_timestamp();

CREATE TABLE IF NOT EXISTS server_natural_nudge_runtime_state (
  server_id            INT      PRIMARY KEY REFERENCES servers(server_id) ON DELETE CASCADE,
  idle_nudge_jitter       REAL     NOT NULL DEFAULT 1,
  consecutive_failures SMALLINT NOT NULL DEFAULT 0,
  stopped_at           TIMESTAMPTZ,
  last_direct_chat_at  TIMESTAMPTZ,
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

SELECT add_column_if_not_exists('server_natural_nudge_runtime_state', 'last_direct_chat_at', 'TIMESTAMPTZ');
CREATE INDEX IF NOT EXISTS idx_natural_nudge_runtime_direct_chat
  ON server_natural_nudge_runtime_state(last_direct_chat_at) WHERE last_direct_chat_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS natural_nudge_fires (
  fire_id                BIGSERIAL PRIMARY KEY,
  server_id              INT  NOT NULL REFERENCES servers(server_id) ON DELETE CASCADE,
  channel_disc_id        TEXT NOT NULL,
  persona_id             INT  NOT NULL REFERENCES personas(persona_id) ON DELETE CASCADE,
  mode                   TEXT NOT NULL CHECK (mode IN ('active', 'idle')),
  category               TEXT CHECK (category IN ('ping_user', 'revive_topic', 'start_topic', 'play_scene')),
  idle_nudge_key            TEXT,
  topic                  TEXT CHECK (topic IS NULL OR char_length(btrim(topic)) BETWEEN 1 AND 200),
  target_user_id         INT  REFERENCES users(user_id) ON DELETE CASCADE,
  opener_message_disc_id TEXT NOT NULL,
  answered               BOOLEAN,
  detour                 BOOLEAN NOT NULL DEFAULT false,
  fired_at               TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

SELECT add_column_if_not_exists(
  'natural_nudge_fires', 'topic', 'TEXT', NULL,
  'CHECK (topic IS NULL OR char_length(btrim(topic)) BETWEEN 1 AND 200)'
);

CREATE INDEX IF NOT EXISTS idx_natural_nudge_fires_server_time ON natural_nudge_fires(server_id, fired_at);
CREATE INDEX IF NOT EXISTS idx_natural_nudge_fires_target_time ON natural_nudge_fires(target_user_id, fired_at)
  WHERE target_user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS natural_nudge_agendas (
  message_disc_id TEXT NOT NULL,
  persona_id      INT  NOT NULL REFERENCES personas(persona_id) ON DELETE CASCADE,
  agenda          TEXT NOT NULL CHECK (char_length(btrim(agenda)) BETWEEN 1 AND 500),
  target_user_id  INT  REFERENCES users(user_id) ON DELETE CASCADE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (message_disc_id, persona_id)
);

CREATE INDEX IF NOT EXISTS idx_natural_nudge_agendas_created ON natural_nudge_agendas(created_at);

CREATE TABLE IF NOT EXISTS message_proxy_instances (
  instance_id TEXT PRIMARY KEY,
  service_id TEXT NOT NULL CHECK (service_id IN ('pluralkit', 'pluralbuddy')),
  origin TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  bot_user_id TEXT,
  enabled BOOLEAN NOT NULL DEFAULT false,
  removed_at TIMESTAMP,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT message_proxy_instances_id_format CHECK (
    instance_id = service_id || ':official'
    OR instance_id ~ ('^' || service_id || ':[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
  ),
  CONSTRAINT message_proxy_instances_bot_user_id_format CHECK (
    bot_user_id IS NULL OR bot_user_id ~ '^[0-9]{17,20}$'
  )
);

SELECT add_column_if_not_exists('message_proxy_instances', 'bot_user_id', 'TEXT');
SELECT add_column_if_not_exists('message_proxy_instances', 'removed_at', 'TIMESTAMP');

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'message_proxy_instances_bot_user_id_format'
  ) THEN
    ALTER TABLE message_proxy_instances
      ADD CONSTRAINT message_proxy_instances_bot_user_id_format
      CHECK (bot_user_id IS NULL OR bot_user_id ~ '^[0-9]{17,20}$');
  END IF;
END $$;

INSERT INTO message_proxy_instances (instance_id, service_id, origin, display_name, bot_user_id, enabled)
VALUES
  ('pluralkit:official', 'pluralkit', 'https://api.pluralkit.me', 'PluralKit', '466378653216014359', true),
  ('pluralbuddy:official', 'pluralbuddy', 'https://pluralbuddy.app', 'PluralBuddy', '1436973163211657278', true)
ON CONFLICT (instance_id) DO UPDATE SET bot_user_id = EXCLUDED.bot_user_id;

CREATE OR REPLACE FUNCTION keep_message_proxy_instance_identity()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.instance_id <> OLD.instance_id OR NEW.service_id <> OLD.service_id OR NEW.origin <> OLD.origin THEN
    RAISE EXCEPTION 'Message-proxy instance identity and origin are immutable';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS keep_message_proxy_instance_identity_before_update ON message_proxy_instances;
CREATE TRIGGER keep_message_proxy_instance_identity_before_update
BEFORE UPDATE ON message_proxy_instances
FOR EACH ROW EXECUTE FUNCTION keep_message_proxy_instance_identity();

DROP TRIGGER IF EXISTS update_message_proxy_instances_timestamp ON message_proxy_instances;
CREATE TRIGGER update_message_proxy_instances_timestamp
BEFORE UPDATE ON message_proxy_instances
FOR EACH ROW EXECUTE FUNCTION update_timestamp();

CREATE TABLE IF NOT EXISTS pluralbuddy_oauth_connections (
  instance_id TEXT PRIMARY KEY REFERENCES message_proxy_instances(instance_id),
  origin TEXT NOT NULL,
  client_id TEXT NOT NULL,
  client_secret BYTEA NOT NULL,
  client_secret_key_version INTEGER NOT NULL,
  refresh_token BYTEA NOT NULL,
  refresh_token_key_version INTEGER NOT NULL,
  access_token BYTEA,
  access_token_key_version INTEGER,
  access_expires_at TIMESTAMPTZ,
  refresh_blocked_at TIMESTAMPTZ,
  refresh_retry_after TIMESTAMPTZ,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT pluralbuddy_access_token_complete CHECK (
    (access_token IS NULL AND access_token_key_version IS NULL AND access_expires_at IS NULL)
    OR (access_token IS NOT NULL AND access_token_key_version IS NOT NULL AND access_expires_at IS NOT NULL)
  )
);

CREATE OR REPLACE FUNCTION validate_pluralbuddy_oauth_connection()
RETURNS TRIGGER AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM message_proxy_instances
    WHERE instance_id = NEW.instance_id
      AND service_id = 'pluralbuddy'
      AND origin = NEW.origin
  ) THEN
    RAISE EXCEPTION 'PluralBuddy OAuth connection must match its instance and origin';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS validate_pluralbuddy_oauth_connection_before_write ON pluralbuddy_oauth_connections;
CREATE TRIGGER validate_pluralbuddy_oauth_connection_before_write
BEFORE INSERT OR UPDATE ON pluralbuddy_oauth_connections
FOR EACH ROW EXECUTE FUNCTION validate_pluralbuddy_oauth_connection();

DROP TRIGGER IF EXISTS update_pluralbuddy_oauth_connections_timestamp ON pluralbuddy_oauth_connections;
CREATE TRIGGER update_pluralbuddy_oauth_connections_timestamp
BEFORE UPDATE ON pluralbuddy_oauth_connections
FOR EACH ROW EXECUTE FUNCTION update_timestamp();

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_message_proxy_instance_id_fkey') THEN
    ALTER TABLE users ADD CONSTRAINT users_message_proxy_instance_id_fkey
      FOREIGN KEY (message_proxy_instance_id) REFERENCES message_proxy_instances(instance_id);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS external_identities (
  external_identity_id SERIAL PRIMARY KEY,
  kind         TEXT NOT NULL,
  instance_id TEXT NOT NULL REFERENCES message_proxy_instances(instance_id),
  external_key TEXT NOT NULL,
  user_id      INT NOT NULL UNIQUE REFERENCES users(user_id) ON DELETE CASCADE,
  created_at   TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at   TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT external_identities_kind_instance_id_external_key_key UNIQUE (kind, instance_id, external_key)
);

DROP TRIGGER IF EXISTS update_external_identities_timestamp ON external_identities;
CREATE TRIGGER update_external_identities_timestamp
BEFORE UPDATE ON external_identities
FOR EACH ROW EXECUTE FUNCTION update_timestamp();

CREATE TABLE IF NOT EXISTS message_proxy_namespaces (
  message_proxy_namespace_id SERIAL PRIMARY KEY,
  service_id TEXT NOT NULL,
  instance_id TEXT NOT NULL REFERENCES message_proxy_instances(instance_id),
  namespace_key TEXT NOT NULL,
  short_id TEXT,
  display_name TEXT,
  tag TEXT,
  description TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT message_proxy_namespaces_instance_id_namespace_key_key UNIQUE (instance_id, namespace_key)
);

DROP TRIGGER IF EXISTS update_message_proxy_namespaces_timestamp ON message_proxy_namespaces;
CREATE TRIGGER update_message_proxy_namespaces_timestamp
BEFORE UPDATE ON message_proxy_namespaces
FOR EACH ROW EXECUTE FUNCTION update_timestamp();

CREATE TABLE IF NOT EXISTS message_proxy_identities (
  message_proxy_identity_id SERIAL PRIMARY KEY,
  message_proxy_namespace_id INT NOT NULL REFERENCES message_proxy_namespaces(message_proxy_namespace_id) ON DELETE CASCADE,
  external_identity_id INT NOT NULL UNIQUE REFERENCES external_identities(external_identity_id) ON DELETE CASCADE,
  short_id TEXT,
  display_name TEXT,
  avatar_url TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_message_proxy_identities_namespace
  ON message_proxy_identities(message_proxy_namespace_id);

DROP TRIGGER IF EXISTS update_message_proxy_identities_timestamp ON message_proxy_identities;
CREATE TRIGGER update_message_proxy_identities_timestamp
BEFORE UPDATE ON message_proxy_identities
FOR EACH ROW EXECUTE FUNCTION update_timestamp();

CREATE TABLE IF NOT EXISTS message_proxy_namespace_accounts (
  message_proxy_namespace_id INT NOT NULL REFERENCES message_proxy_namespaces(message_proxy_namespace_id) ON DELETE CASCADE,
  host_user_disc_id TEXT NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (message_proxy_namespace_id, host_user_disc_id)
);

CREATE INDEX IF NOT EXISTS idx_message_proxy_namespace_accounts_host
  ON message_proxy_namespace_accounts(host_user_disc_id);

CREATE TABLE IF NOT EXISTS message_proxy_message_index (
  message_disc_id TEXT PRIMARY KEY,
  external_identity_id INT NOT NULL REFERENCES external_identities(external_identity_id) ON DELETE CASCADE,
  sender_disc_id TEXT NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_message_proxy_message_index_created
  ON message_proxy_message_index(created_at);

-- Same space-joined path as stat_counters.metric_key, so the two join directly.
CREATE TABLE IF NOT EXISTS command_catalog (
  command_name   TEXT        PRIMARY KEY,
  category       TEXT        NOT NULL,
  first_seen_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_synced_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS oauth_states (
  oauth_state_id SERIAL PRIMARY KEY,
  nonce_hash TEXT NOT NULL UNIQUE,
  flow TEXT NOT NULL CHECK (flow ~ '^[a-z][a-z0-9_-]{0,63}$'),
  subject TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (expires_at > created_at)
);
CREATE INDEX IF NOT EXISTS idx_oauth_states_expires ON oauth_states(expires_at);

CREATE OR REPLACE FUNCTION validate_speech_endpoint_selections() RETURNS TRIGGER AS $$
BEGIN
  IF NEW.speech_design_endpoint_id IS NOT NULL
    AND (TG_OP = 'INSERT' OR NEW.speech_design_endpoint_id IS DISTINCT FROM OLD.speech_design_endpoint_id) AND NOT EXISTS (
    SELECT 1 FROM custom_endpoints ce JOIN custom_endpoint_connections cec USING (connection_id)
    WHERE ce.custom_endpoint_id = NEW.speech_design_endpoint_id AND cec.server_id = NEW.server_id
      AND cec.user_id IS NULL AND cec.capability = 'speech' AND cec.api_style IN ('tts-clone', 'breeze-tts-2')
      AND COALESCE(ce.extra_config->>'voice_mode', CASE WHEN cec.api_style = 'breeze-tts-2' THEN 'auto' ELSE 'clone' END) IN ('voice-design', 'auto')
  ) THEN RAISE EXCEPTION 'Invalid server Voice Design selection'; END IF;
  IF NEW.speech_clone_endpoint_id IS NOT NULL
    AND (TG_OP = 'INSERT' OR NEW.speech_clone_endpoint_id IS DISTINCT FROM OLD.speech_clone_endpoint_id) AND NOT EXISTS (
    SELECT 1 FROM custom_endpoints ce JOIN custom_endpoint_connections cec USING (connection_id)
    WHERE ce.custom_endpoint_id = NEW.speech_clone_endpoint_id AND cec.server_id = NEW.server_id
      AND cec.user_id IS NULL AND cec.capability = 'speech'
      AND (cec.api_style = 'openai-compatible-tts' OR (cec.api_style IN ('tts-clone', 'breeze-tts-2')
        AND COALESCE(ce.extra_config->>'voice_mode', 'clone') NOT IN ('voice-design')))
  ) THEN RAISE EXCEPTION 'Invalid server Voice Clone selection'; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DO $speech_selections$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'custom_endpoints' AND column_name = 'connection_id'
  ) THEN
DROP TRIGGER IF EXISTS validate_speech_endpoint_selections ON server_speech_configs;
CREATE TRIGGER validate_speech_endpoint_selections
  BEFORE INSERT OR UPDATE OF speech_design_endpoint_id, speech_clone_endpoint_id ON server_speech_configs
  FOR EACH ROW EXECUTE FUNCTION validate_speech_endpoint_selections();
  END IF;
END $speech_selections$;

CREATE OR REPLACE FUNCTION clear_unsupported_speech_selections() RETURNS TRIGGER AS $$
BEGIN
  UPDATE server_speech_configs ssc SET
    speech_design_endpoint_id = CASE WHEN EXISTS (
      SELECT 1 FROM custom_endpoints ce JOIN custom_endpoint_connections cec USING (connection_id)
      WHERE ce.custom_endpoint_id = ssc.speech_design_endpoint_id AND cec.server_id = ssc.server_id
        AND cec.user_id IS NULL AND cec.capability = 'speech' AND cec.api_style IN ('tts-clone', 'breeze-tts-2')
        AND COALESCE(ce.extra_config->>'voice_mode', CASE WHEN cec.api_style = 'breeze-tts-2' THEN 'auto' ELSE 'clone' END) IN ('voice-design', 'auto')
    ) THEN speech_design_endpoint_id END,
    speech_clone_endpoint_id = CASE WHEN EXISTS (
      SELECT 1 FROM custom_endpoints ce JOIN custom_endpoint_connections cec USING (connection_id)
      WHERE ce.custom_endpoint_id = ssc.speech_clone_endpoint_id AND cec.server_id = ssc.server_id
        AND cec.user_id IS NULL AND cec.capability = 'speech'
        AND (cec.api_style = 'openai-compatible-tts' OR (cec.api_style IN ('tts-clone', 'breeze-tts-2')
          AND COALESCE(ce.extra_config->>'voice_mode', 'clone') <> 'voice-design'))
    ) THEN speech_clone_endpoint_id END
  WHERE speech_design_endpoint_id IN (
    SELECT custom_endpoint_id FROM custom_endpoints WHERE connection_id = NEW.connection_id
  ) OR speech_clone_endpoint_id IN (
    SELECT custom_endpoint_id FROM custom_endpoints WHERE connection_id = NEW.connection_id
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DO $speech_selections$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'custom_endpoints' AND column_name = 'connection_id'
  ) THEN
DROP TRIGGER IF EXISTS clear_unsupported_speech_selections ON custom_endpoints;
CREATE TRIGGER clear_unsupported_speech_selections AFTER UPDATE OF extra_config, connection_id ON custom_endpoints
  FOR EACH ROW EXECUTE FUNCTION clear_unsupported_speech_selections();
DROP TRIGGER IF EXISTS clear_unsupported_speech_selections ON custom_endpoint_connections;
CREATE TRIGGER clear_unsupported_speech_selections AFTER UPDATE OF api_style, capability, server_id, user_id ON custom_endpoint_connections
  FOR EACH ROW EXECUTE FUNCTION clear_unsupported_speech_selections();

  END IF;
END $speech_selections$;

SELECT add_column_if_not_exists('scoped_model_registrations', 'speech_model_id', 'INT REFERENCES speech_models(speech_model_id) ON DELETE CASCADE');
DO $$
DECLARE old_check RECORD;
BEGIN
  FOR old_check IN SELECT conname FROM pg_constraint
    WHERE conrelid = 'scoped_model_registrations'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%num_nonnulls%'
  LOOP
    EXECUTE format('ALTER TABLE scoped_model_registrations DROP CONSTRAINT %I', old_check.conname);
  END LOOP;
  ALTER TABLE scoped_model_registrations ADD CONSTRAINT scoped_model_registrations_one_model
    CHECK (num_nonnulls(llm_id, embedding_model_id, diffusion_model_id, video_model_id, decision_model_id, speech_model_id, transcription_model_id) = 1);
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS idx_scoped_model_registrations_server_speech
  ON scoped_model_registrations(server_id, speech_model_id) WHERE user_id IS NULL AND speech_model_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_scoped_model_registrations_user_speech
  ON scoped_model_registrations(user_id, speech_model_id) WHERE server_id IS NULL AND speech_model_id IS NOT NULL;

SELECT add_column_if_not_exists('server_speech_configs', 'speech_design_model_id', 'INT REFERENCES speech_models(speech_model_id) ON DELETE SET NULL');
SELECT add_column_if_not_exists('server_speech_configs', 'speech_clone_model_id', 'INT REFERENCES speech_models(speech_model_id) ON DELETE SET NULL');
SELECT add_column_if_not_exists('user_saved_provider_configs', 'speech_design_model_id', 'INT REFERENCES speech_models(speech_model_id) ON DELETE SET NULL');
SELECT add_column_if_not_exists('user_saved_provider_configs', 'speech_clone_model_id', 'INT REFERENCES speech_models(speech_model_id) ON DELETE SET NULL');
SELECT add_column_if_not_exists('saved_provider_configs', 'credential_revision', 'INT NOT NULL', '1');
SELECT add_column_if_not_exists('user_saved_provider_configs', 'credential_revision', 'INT NOT NULL', '1');

CREATE OR REPLACE FUNCTION validate_hosted_speech_selections() RETURNS TRIGGER AS $$
DECLARE selected RECORD;
BEGIN
  IF TG_TABLE_NAME = 'server_speech_configs' THEN
    IF num_nonnulls(NEW.speech_design_model_id, NEW.speech_design_endpoint_id) > 1
      OR num_nonnulls(NEW.speech_clone_model_id, NEW.speech_clone_endpoint_id) > 1
    THEN RAISE EXCEPTION 'Speech mode must select one target'; END IF;
    FOR selected IN SELECT * FROM (VALUES (NEW.speech_design_model_id, 'design'), (NEW.speech_clone_model_id, 'clone')) AS slots(id, mode)
    LOOP
      IF selected.id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM speech_models m JOIN saved_provider_configs c ON c.provider = m.provider
        WHERE m.speech_model_id = selected.id AND c.server_id = NEW.server_id AND c.api_key IS NOT NULL
          AND m.voice_mode IN (selected.mode, 'auto') AND NOT m.is_deprecated
          AND (NOT m.is_scoped_registration OR EXISTS (
            SELECT 1 FROM scoped_model_registrations r WHERE r.speech_model_id = m.speech_model_id
              AND r.server_id = NEW.server_id AND r.user_id IS NULL))
      ) THEN RAISE EXCEPTION 'Invalid server hosted speech selection'; END IF;
    END LOOP;
  ELSE
    FOR selected IN SELECT * FROM (VALUES (NEW.speech_design_model_id, 'design'), (NEW.speech_clone_model_id, 'clone')) AS slots(id, mode)
    LOOP
      IF selected.id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM speech_models m WHERE m.speech_model_id = selected.id AND m.provider = NEW.provider
          AND NEW.api_key IS NOT NULL AND m.voice_mode IN (selected.mode, 'auto') AND NOT m.is_deprecated
          AND (NOT m.is_scoped_registration OR EXISTS (
            SELECT 1 FROM scoped_model_registrations r WHERE r.speech_model_id = m.speech_model_id
              AND r.user_id = NEW.user_id AND r.server_id IS NULL))
      ) THEN RAISE EXCEPTION 'Invalid personal hosted speech selection'; END IF;
    END LOOP;
    IF (NEW.enabled_capabilities @> ARRAY['speech_design'] AND NOT NEW.assigned_capabilities @> ARRAY['speech_design'])
      OR (NEW.enabled_capabilities @> ARRAY['speech_clone'] AND NOT NEW.assigned_capabilities @> ARRAY['speech_clone'])
    THEN RAISE EXCEPTION 'Enabled personal speech capabilities require ownership'; END IF;
    PERFORM 1 FROM users WHERE user_id = NEW.user_id FOR UPDATE;
    IF EXISTS (
      SELECT 1 FROM user_saved_provider_configs c WHERE c.user_id = NEW.user_id AND c.provider <> NEW.provider
        AND ((NEW.assigned_capabilities @> ARRAY['speech_design'] AND c.assigned_capabilities @> ARRAY['speech_design'])
          OR (NEW.assigned_capabilities @> ARRAY['speech_clone'] AND c.assigned_capabilities @> ARRAY['speech_clone']))
    ) THEN RAISE EXCEPTION 'Personal speech capability already assigned'; END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS validate_hosted_speech_selections ON server_speech_configs;
CREATE TRIGGER validate_hosted_speech_selections BEFORE INSERT OR UPDATE OF speech_design_model_id, speech_clone_model_id, speech_design_endpoint_id, speech_clone_endpoint_id
  ON server_speech_configs FOR EACH ROW EXECUTE FUNCTION validate_hosted_speech_selections();
DROP TRIGGER IF EXISTS validate_hosted_speech_selections ON user_saved_provider_configs;
CREATE TRIGGER validate_hosted_speech_selections BEFORE INSERT OR UPDATE OF speech_design_model_id, speech_clone_model_id, provider, api_key, assigned_capabilities, enabled_capabilities
  ON user_saved_provider_configs FOR EACH ROW EXECUTE FUNCTION validate_hosted_speech_selections();

CREATE TABLE IF NOT EXISTS zonos_sample_speakers (
  sample_id INT NOT NULL REFERENCES voice_samples(sample_id) ON DELETE CASCADE,
  connection_id INT NOT NULL REFERENCES custom_endpoint_connections(connection_id) ON DELETE CASCADE,
  endpoint_key TEXT NOT NULL,
  session_id UUID NOT NULL,
  speaker_id TEXT NOT NULL,
  speaker_mode TEXT CHECK (speaker_mode IN ('reference','embedding')),
  PRIMARY KEY (sample_id, connection_id)
);

CREATE TABLE IF NOT EXISTS speech_voice_bindings (
  speech_voice_binding_id SERIAL PRIMARY KEY,
  persona_id INT REFERENCES personas(persona_id) ON DELETE SET NULL,
  saved_config_id INT REFERENCES saved_provider_configs(saved_config_id) ON DELETE CASCADE,
  user_saved_config_id INT REFERENCES user_saved_provider_configs(user_saved_config_id) ON DELETE CASCADE,
  credential_revision INT NOT NULL,
  transport TEXT NOT NULL,
  sample_id INT REFERENCES voice_samples(sample_id) ON DELETE SET NULL,
  delete_on_retire BOOLEAN NOT NULL DEFAULT true,
  project TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '',
  prompt_hash TEXT NOT NULL,
  voice_id TEXT NOT NULL,
  expires_at TIMESTAMPTZ,
  pending_delete BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (num_nonnulls(saved_config_id, user_saved_config_id) = 1),
  CHECK (transport <> 'vertex' OR (project <> '' AND location <> ''))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_speech_voice_bindings_identity
  ON speech_voice_bindings(persona_id, COALESCE(saved_config_id, 0), COALESCE(user_saved_config_id, 0), credential_revision, transport, project, location, prompt_hash)
  WHERE NOT pending_delete AND persona_id IS NOT NULL;

SELECT add_column_if_not_exists('speech_voice_bindings', 'sample_id', 'INT REFERENCES voice_samples(sample_id) ON DELETE SET NULL');
SELECT add_column_if_not_exists('speech_voice_bindings', 'delete_on_retire', 'BOOLEAN NOT NULL', 'true');

ALTER TABLE speech_voice_bindings DROP CONSTRAINT IF EXISTS speech_voice_bindings_transport_check;
ALTER TABLE speech_voice_bindings ADD CONSTRAINT speech_voice_bindings_transport_check
  CHECK (transport IN ('google', 'vertex', 'elevenlabs'));
ALTER TABLE speech_voice_bindings DROP CONSTRAINT IF EXISTS speech_voice_bindings_source_check;
ALTER TABLE speech_voice_bindings ADD CONSTRAINT speech_voice_bindings_source_check CHECK (
  (transport = 'elevenlabs' AND persona_id IS NULL AND (sample_id IS NOT NULL OR pending_delete))
  OR (transport <> 'elevenlabs' AND sample_id IS NULL AND delete_on_retire)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_speech_voice_binding_sample
  ON speech_voice_bindings(sample_id, COALESCE(saved_config_id, 0), COALESCE(user_saved_config_id, 0), credential_revision)
  WHERE transport = 'elevenlabs' AND NOT pending_delete;

CREATE OR REPLACE FUNCTION revise_speech_credentials() RETURNS TRIGGER AS $$
BEGIN
  IF current_setting('tomori.encryption_rotation', true) = 'true' THEN RETURN NEW; END IF;
  IF NEW.api_key IS DISTINCT FROM OLD.api_key THEN
    NEW.credential_revision = OLD.credential_revision + 1;
    IF TG_TABLE_NAME = 'saved_provider_configs' THEN
      UPDATE speech_voice_bindings SET pending_delete = true WHERE saved_config_id = OLD.saved_config_id;
      IF NEW.api_key IS NULL THEN
        UPDATE server_speech_configs SET
          speech_design_model_id = CASE WHEN speech_design_model_id IN (SELECT speech_model_id FROM speech_models WHERE provider = OLD.provider) THEN NULL ELSE speech_design_model_id END,
          speech_clone_model_id = CASE WHEN speech_clone_model_id IN (SELECT speech_model_id FROM speech_models WHERE provider = OLD.provider) THEN NULL ELSE speech_clone_model_id END
        WHERE server_id = OLD.server_id;
      END IF;
    ELSE
      UPDATE speech_voice_bindings SET pending_delete = true WHERE user_saved_config_id = OLD.user_saved_config_id;
      IF NEW.api_key IS NULL THEN
        NEW.speech_design_model_id = NULL;
        NEW.speech_clone_model_id = NULL;
        NEW.enabled_capabilities = array_remove(array_remove(NEW.enabled_capabilities, 'speech_design'), 'speech_clone');
        NEW.assigned_capabilities = array_remove(array_remove(NEW.assigned_capabilities, 'speech_design'), 'speech_clone');
      END IF;
    END IF;
  ELSE
    NEW.credential_revision = OLD.credential_revision;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS revise_speech_credentials ON saved_provider_configs;
CREATE TRIGGER revise_speech_credentials BEFORE UPDATE ON saved_provider_configs
  FOR EACH ROW EXECUTE FUNCTION revise_speech_credentials();
DROP TRIGGER IF EXISTS revise_speech_credentials ON user_saved_provider_configs;
CREATE TRIGGER revise_speech_credentials BEFORE UPDATE ON user_saved_provider_configs
  FOR EACH ROW EXECUTE FUNCTION revise_speech_credentials();

CREATE OR REPLACE FUNCTION retire_persona_speech_bindings() RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' OR
    COALESCE(NEW.speech_voice_design_prompt, NEW.inherited_voice_design_prompt) IS DISTINCT FROM
    COALESCE(OLD.speech_voice_design_prompt, OLD.inherited_voice_design_prompt) THEN
    UPDATE speech_voice_bindings SET pending_delete = true WHERE persona_id = OLD.persona_id
      AND EXISTS (SELECT 1 FROM personas WHERE persona_id = OLD.persona_id);
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS retire_persona_speech_bindings ON persona_voice_configs;
CREATE TRIGGER retire_persona_speech_bindings AFTER UPDATE OF speech_voice_design_prompt, inherited_voice_design_prompt OR DELETE ON persona_voice_configs
  FOR EACH ROW EXECUTE FUNCTION retire_persona_speech_bindings();

CREATE OR REPLACE FUNCTION clear_hosted_speech_registration() RETURNS TRIGGER AS $$
BEGIN
  IF OLD.speech_model_id IS NOT NULL THEN
    UPDATE server_speech_configs SET
      speech_design_model_id = CASE WHEN speech_design_model_id = OLD.speech_model_id THEN NULL ELSE speech_design_model_id END,
      speech_clone_model_id = CASE WHEN speech_clone_model_id = OLD.speech_model_id THEN NULL ELSE speech_clone_model_id END
    WHERE server_id = OLD.server_id AND EXISTS (SELECT 1 FROM servers WHERE server_id = OLD.server_id);
    UPDATE user_saved_provider_configs SET
      assigned_capabilities = array_remove(array_remove(assigned_capabilities,
        CASE WHEN speech_design_model_id = OLD.speech_model_id THEN 'speech_design' END),
        CASE WHEN speech_clone_model_id = OLD.speech_model_id THEN 'speech_clone' END),
      enabled_capabilities = array_remove(array_remove(enabled_capabilities,
        CASE WHEN speech_design_model_id = OLD.speech_model_id THEN 'speech_design' END),
        CASE WHEN speech_clone_model_id = OLD.speech_model_id THEN 'speech_clone' END),
      speech_design_model_id = CASE WHEN speech_design_model_id = OLD.speech_model_id THEN NULL ELSE speech_design_model_id END,
      speech_clone_model_id = CASE WHEN speech_clone_model_id = OLD.speech_model_id THEN NULL ELSE speech_clone_model_id END
    WHERE user_id = OLD.user_id AND EXISTS (SELECT 1 FROM users WHERE user_id = OLD.user_id);
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS clear_hosted_speech_registration ON scoped_model_registrations;
CREATE TRIGGER clear_hosted_speech_registration AFTER DELETE ON scoped_model_registrations
  FOR EACH ROW EXECUTE FUNCTION clear_hosted_speech_registration();

CREATE OR REPLACE FUNCTION delete_orphaned_speech_model(model_id INT) RETURNS VOID AS $$
BEGIN
  PERFORM 1 FROM speech_models
    WHERE speech_model_id = model_id AND provider = 'openrouter' AND is_scoped_registration FOR UPDATE;
  IF FOUND THEN
    DELETE FROM speech_models WHERE speech_model_id = model_id
      AND NOT EXISTS (SELECT 1 FROM scoped_model_registrations WHERE speech_model_id = model_id);
  END IF;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION retire_scoped_speech_model() RETURNS TRIGGER AS $$
BEGIN
  PERFORM delete_orphaned_speech_model(OLD.speech_model_id);
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS retire_scoped_speech_model ON scoped_model_registrations;
CREATE TRIGGER retire_scoped_speech_model AFTER DELETE ON scoped_model_registrations
  FOR EACH ROW WHEN (OLD.speech_model_id IS NOT NULL) EXECUTE FUNCTION retire_scoped_speech_model();

CREATE OR REPLACE FUNCTION validate_speech_voice_binding() RETURNS TRIGGER AS $$
BEGIN
  IF NEW.transport = 'elevenlabs' THEN
    IF NEW.sample_id IS NULL THEN NEW.pending_delete = true; END IF;
    IF NOT NEW.pending_delete AND NOT (
      EXISTS (
        SELECT 1 FROM saved_provider_configs c
        JOIN voice_samples sample ON sample.sample_id = NEW.sample_id AND sample.server_id = c.server_id
        WHERE c.saved_config_id = NEW.saved_config_id AND c.provider = NEW.transport
          AND c.credential_revision = NEW.credential_revision AND c.api_key IS NOT NULL
      ) OR EXISTS (
        SELECT 1 FROM user_saved_provider_configs c
        WHERE c.user_saved_config_id = NEW.user_saved_config_id AND c.provider = NEW.transport
          AND c.credential_revision = NEW.credential_revision AND c.api_key IS NOT NULL
      )
    ) THEN RAISE EXCEPTION 'Invalid ElevenLabs voice credential owner or revision'; END IF;
    RETURN NEW;
  END IF;
  IF NEW.persona_id IS NULL THEN NEW.pending_delete = true; END IF;
  IF NOT NEW.pending_delete AND NOT (
    EXISTS (
      SELECT 1 FROM saved_provider_configs c
      WHERE c.saved_config_id = NEW.saved_config_id AND c.provider = NEW.transport
        AND c.credential_revision = NEW.credential_revision AND c.api_key IS NOT NULL
        AND (NEW.persona_id IS NULL OR EXISTS (
          SELECT 1 FROM personas p WHERE p.persona_id = NEW.persona_id AND p.server_id = c.server_id))
    ) OR EXISTS (
      SELECT 1 FROM user_saved_provider_configs c
      WHERE c.user_saved_config_id = NEW.user_saved_config_id AND c.provider = NEW.transport
        AND c.credential_revision = NEW.credential_revision AND c.api_key IS NOT NULL
    )
  ) THEN RAISE EXCEPTION 'Invalid speech voice credential owner or revision'; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS validate_speech_voice_binding ON speech_voice_bindings;
CREATE TRIGGER validate_speech_voice_binding BEFORE INSERT OR UPDATE ON speech_voice_bindings
  FOR EACH ROW EXECUTE FUNCTION validate_speech_voice_binding();

CREATE OR REPLACE FUNCTION clear_removed_speech_credentials() RETURNS TRIGGER AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM servers WHERE server_id = OLD.server_id) THEN RETURN OLD; END IF;
  UPDATE server_speech_configs SET
    speech_design_model_id = CASE WHEN speech_design_model_id IN (SELECT speech_model_id FROM speech_models WHERE provider = OLD.provider) THEN NULL ELSE speech_design_model_id END,
    speech_clone_model_id = CASE WHEN speech_clone_model_id IN (SELECT speech_model_id FROM speech_models WHERE provider = OLD.provider) THEN NULL ELSE speech_clone_model_id END
  WHERE server_id = OLD.server_id;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS clear_removed_speech_credentials ON saved_provider_configs;
CREATE TRIGGER clear_removed_speech_credentials BEFORE DELETE ON saved_provider_configs
  FOR EACH ROW EXECUTE FUNCTION clear_removed_speech_credentials();

CREATE OR REPLACE FUNCTION clear_changed_speech_model() RETURNS TRIGGER AS $$
BEGIN
  UPDATE server_speech_configs SET
    speech_design_model_id = CASE WHEN speech_design_model_id = NEW.speech_model_id AND (NEW.is_deprecated OR NEW.voice_mode NOT IN ('design', 'auto') OR NEW.provider <> OLD.provider) THEN NULL ELSE speech_design_model_id END,
    speech_clone_model_id = CASE WHEN speech_clone_model_id = NEW.speech_model_id AND (NEW.is_deprecated OR NEW.voice_mode NOT IN ('clone', 'auto') OR NEW.provider <> OLD.provider) THEN NULL ELSE speech_clone_model_id END
  WHERE speech_design_model_id = NEW.speech_model_id OR speech_clone_model_id = NEW.speech_model_id;
  UPDATE user_saved_provider_configs SET
    assigned_capabilities = array_remove(array_remove(assigned_capabilities,
      CASE WHEN speech_design_model_id = NEW.speech_model_id AND (NEW.is_deprecated OR NEW.voice_mode NOT IN ('design', 'auto') OR NEW.provider <> OLD.provider) THEN 'speech_design' END),
      CASE WHEN speech_clone_model_id = NEW.speech_model_id AND (NEW.is_deprecated OR NEW.voice_mode NOT IN ('clone', 'auto') OR NEW.provider <> OLD.provider) THEN 'speech_clone' END),
    enabled_capabilities = array_remove(array_remove(enabled_capabilities,
      CASE WHEN speech_design_model_id = NEW.speech_model_id AND (NEW.is_deprecated OR NEW.voice_mode NOT IN ('design', 'auto') OR NEW.provider <> OLD.provider) THEN 'speech_design' END),
      CASE WHEN speech_clone_model_id = NEW.speech_model_id AND (NEW.is_deprecated OR NEW.voice_mode NOT IN ('clone', 'auto') OR NEW.provider <> OLD.provider) THEN 'speech_clone' END),
    speech_design_model_id = CASE WHEN speech_design_model_id = NEW.speech_model_id AND (NEW.is_deprecated OR NEW.voice_mode NOT IN ('design', 'auto') OR NEW.provider <> OLD.provider) THEN NULL ELSE speech_design_model_id END,
    speech_clone_model_id = CASE WHEN speech_clone_model_id = NEW.speech_model_id AND (NEW.is_deprecated OR NEW.voice_mode NOT IN ('clone', 'auto') OR NEW.provider <> OLD.provider) THEN NULL ELSE speech_clone_model_id END
  WHERE speech_design_model_id = NEW.speech_model_id OR speech_clone_model_id = NEW.speech_model_id;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS clear_changed_speech_model ON speech_models;
CREATE TRIGGER clear_changed_speech_model AFTER UPDATE OF voice_mode, provider, is_deprecated ON speech_models
  FOR EACH ROW EXECUTE FUNCTION clear_changed_speech_model();

SELECT add_column_if_not_exists('server_speech_configs', 'transcription_model_id', 'INT REFERENCES transcription_models(transcription_model_id) ON DELETE SET NULL');
SELECT add_column_if_not_exists('user_saved_provider_configs', 'transcription_model_id', 'INT REFERENCES transcription_models(transcription_model_id) ON DELETE SET NULL');
CREATE UNIQUE INDEX IF NOT EXISTS idx_scoped_model_registrations_server_transcription
  ON scoped_model_registrations(server_id, transcription_model_id) WHERE user_id IS NULL AND transcription_model_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_scoped_model_registrations_user_transcription
  ON scoped_model_registrations(user_id, transcription_model_id) WHERE server_id IS NULL AND transcription_model_id IS NOT NULL;

CREATE OR REPLACE FUNCTION validate_hosted_transcription_selection() RETURNS TRIGGER AS $$
BEGIN
  IF TG_TABLE_NAME = 'server_speech_configs' THEN
    IF NEW.transcription_model_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM transcription_models m JOIN saved_provider_configs c ON c.provider = m.provider
      WHERE m.transcription_model_id = NEW.transcription_model_id AND c.server_id = NEW.server_id
        AND c.api_key IS NOT NULL AND NOT m.is_deprecated
        AND (NOT m.is_scoped_registration OR EXISTS (
          SELECT 1 FROM scoped_model_registrations r WHERE r.transcription_model_id = m.transcription_model_id
            AND r.server_id = NEW.server_id AND r.user_id IS NULL))
    ) THEN RAISE EXCEPTION 'Invalid server hosted transcription selection'; END IF;
  ELSE
    IF NEW.transcription_model_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM transcription_models m WHERE m.transcription_model_id = NEW.transcription_model_id
        AND m.provider = NEW.provider AND NEW.api_key IS NOT NULL AND NOT m.is_deprecated
        AND (NOT m.is_scoped_registration OR EXISTS (
          SELECT 1 FROM scoped_model_registrations r WHERE r.transcription_model_id = m.transcription_model_id
            AND r.user_id = NEW.user_id AND r.server_id IS NULL))
    ) THEN RAISE EXCEPTION 'Invalid personal hosted transcription selection'; END IF;
    IF NEW.enabled_capabilities @> ARRAY['transcription'] AND NOT NEW.assigned_capabilities @> ARRAY['transcription']
    THEN RAISE EXCEPTION 'Enabled personal transcription requires ownership'; END IF;
    IF NEW.assigned_capabilities @> ARRAY['transcription'] THEN
      PERFORM 1 FROM users WHERE user_id = NEW.user_id FOR UPDATE;
      IF EXISTS (
        SELECT 1 FROM user_saved_provider_configs c WHERE c.user_id = NEW.user_id AND c.provider <> NEW.provider
          AND c.assigned_capabilities @> ARRAY['transcription']
      ) THEN RAISE EXCEPTION 'Personal transcription already assigned'; END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS validate_hosted_transcription_selection ON server_speech_configs;
CREATE TRIGGER validate_hosted_transcription_selection BEFORE INSERT OR UPDATE OF transcription_model_id
  ON server_speech_configs FOR EACH ROW EXECUTE FUNCTION validate_hosted_transcription_selection();
DROP TRIGGER IF EXISTS validate_hosted_transcription_selection ON user_saved_provider_configs;
CREATE TRIGGER validate_hosted_transcription_selection BEFORE INSERT OR UPDATE OF transcription_model_id, provider, api_key, assigned_capabilities, enabled_capabilities
  ON user_saved_provider_configs FOR EACH ROW EXECUTE FUNCTION validate_hosted_transcription_selection();

CREATE OR REPLACE FUNCTION clear_transcription_credentials() RETURNS TRIGGER AS $$
BEGIN
  IF TG_TABLE_NAME = 'user_saved_provider_configs' THEN
    IF NEW.api_key IS NULL THEN
      NEW.transcription_model_id = NULL;
      NEW.enabled_capabilities = array_remove(NEW.enabled_capabilities, 'transcription');
      NEW.assigned_capabilities = array_remove(NEW.assigned_capabilities, 'transcription');
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.api_key IS NOT NULL THEN RETURN NEW; END IF;
  IF EXISTS (SELECT 1 FROM servers WHERE server_id = OLD.server_id) THEN
    UPDATE server_speech_configs SET transcription_model_id = NULL
    WHERE server_id = OLD.server_id
      AND transcription_model_id IN (SELECT transcription_model_id FROM transcription_models WHERE provider = OLD.provider);
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;
-- BEFORE triggers fire in name order, so this trigger must sort before validate_hosted_transcription_selection.
DROP TRIGGER IF EXISTS clear_transcription_credentials ON user_saved_provider_configs;
CREATE TRIGGER clear_transcription_credentials BEFORE UPDATE OF api_key ON user_saved_provider_configs
  FOR EACH ROW EXECUTE FUNCTION clear_transcription_credentials();
DROP TRIGGER IF EXISTS clear_transcription_credentials ON saved_provider_configs;
CREATE TRIGGER clear_transcription_credentials BEFORE UPDATE OF api_key OR DELETE ON saved_provider_configs
  FOR EACH ROW EXECUTE FUNCTION clear_transcription_credentials();

CREATE OR REPLACE FUNCTION clear_hosted_transcription_registration() RETURNS TRIGGER AS $$
BEGIN
  IF OLD.transcription_model_id IS NOT NULL THEN
    UPDATE server_speech_configs SET transcription_model_id = NULL
    WHERE server_id = OLD.server_id AND transcription_model_id = OLD.transcription_model_id
      AND EXISTS (SELECT 1 FROM servers WHERE server_id = OLD.server_id);
    UPDATE user_saved_provider_configs SET
      transcription_model_id = NULL,
      assigned_capabilities = array_remove(assigned_capabilities, 'transcription'),
      enabled_capabilities = array_remove(enabled_capabilities, 'transcription')
    WHERE user_id = OLD.user_id AND transcription_model_id = OLD.transcription_model_id
      AND EXISTS (SELECT 1 FROM users WHERE user_id = OLD.user_id);
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS clear_hosted_transcription_registration ON scoped_model_registrations;
CREATE TRIGGER clear_hosted_transcription_registration AFTER DELETE ON scoped_model_registrations
  FOR EACH ROW EXECUTE FUNCTION clear_hosted_transcription_registration();

CREATE OR REPLACE FUNCTION clear_changed_transcription_model() RETURNS TRIGGER AS $$
BEGIN
  IF NEW.is_deprecated OR NEW.provider <> OLD.provider THEN
    UPDATE server_speech_configs SET transcription_model_id = NULL WHERE transcription_model_id = NEW.transcription_model_id;
    UPDATE user_saved_provider_configs SET
      transcription_model_id = NULL,
      assigned_capabilities = array_remove(assigned_capabilities, 'transcription'),
      enabled_capabilities = array_remove(enabled_capabilities, 'transcription')
    WHERE transcription_model_id = NEW.transcription_model_id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS clear_changed_transcription_model ON transcription_models;
CREATE TRIGGER clear_changed_transcription_model AFTER UPDATE OF provider, is_deprecated ON transcription_models
  FOR EACH ROW EXECUTE FUNCTION clear_changed_transcription_model();

CREATE TABLE IF NOT EXISTS cluster_leases (
  name TEXT PRIMARY KEY CHECK (name <> ''),
  holder TEXT NOT NULL CHECK (holder <> ''),
  token BIGINT NOT NULL CHECK (token > 0),
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS metric_samples (
  metric_sample_id BIGSERIAL PRIMARY KEY,
  metric_name TEXT NOT NULL,
  fields JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_metric_samples_name_time
  ON metric_samples (metric_name, created_at DESC);

SELECT add_column_if_not_exists('saved_provider_configs', 'credential_created_at', 'TIMESTAMPTZ NOT NULL', 'NOW()');
SELECT add_column_if_not_exists('saved_provider_configs', 'credential_last_attempt_at', 'TIMESTAMPTZ', 'NULL');
SELECT add_column_if_not_exists('user_saved_provider_configs', 'credential_created_at', 'TIMESTAMPTZ NOT NULL', 'NOW()');
SELECT add_column_if_not_exists('user_saved_provider_configs', 'credential_last_attempt_at', 'TIMESTAMPTZ', 'NULL');
SELECT add_column_if_not_exists('api_key_rotation', 'credential_activity_epoch', 'UUID NOT NULL', 'gen_random_uuid()');
SELECT add_column_if_not_exists('api_key_rotation', 'credential_created_at', 'TIMESTAMPTZ NOT NULL', 'NOW()');
SELECT add_column_if_not_exists('api_key_rotation', 'credential_last_attempt_at', 'TIMESTAMPTZ', 'NULL');
SELECT add_column_if_not_exists('opt_api_keys', 'credential_activity_epoch', 'UUID NOT NULL', 'gen_random_uuid()');
SELECT add_column_if_not_exists('opt_api_keys', 'credential_created_at', 'TIMESTAMPTZ NOT NULL', 'NOW()');
SELECT add_column_if_not_exists('opt_api_keys', 'credential_last_attempt_at', 'TIMESTAMPTZ', 'NULL');
SELECT add_column_if_not_exists('server_model_configs', 'credential_activity_epoch', 'UUID NOT NULL', 'gen_random_uuid()');
SELECT add_column_if_not_exists('server_model_configs', 'credential_created_at', 'TIMESTAMPTZ NOT NULL', 'NOW()');
SELECT add_column_if_not_exists('server_model_configs', 'credential_last_attempt_at', 'TIMESTAMPTZ', 'NULL');
SELECT add_column_if_not_exists('saved_provider_configs', 'credential_owner_user_id', 'INT REFERENCES users(user_id) ON DELETE SET NULL');
SELECT add_column_if_not_exists('api_key_rotation', 'credential_owner_user_id', 'INT REFERENCES users(user_id) ON DELETE SET NULL');
SELECT add_column_if_not_exists('opt_api_keys', 'credential_owner_user_id', 'INT REFERENCES users(user_id) ON DELETE SET NULL');
CREATE OR REPLACE FUNCTION track_api_key_replacement() RETURNS TRIGGER AS $$
BEGIN
  IF NEW.api_key IS DISTINCT FROM OLD.api_key
      AND current_setting('tomori.encryption_rotation', true) IS DISTINCT FROM 'true' THEN
    IF TG_TABLE_NAME NOT IN ('saved_provider_configs', 'user_saved_provider_configs') THEN
      NEW.credential_activity_epoch = gen_random_uuid();
    END IF;
    NEW.credential_created_at = clock_timestamp();
    NEW.credential_last_attempt_at = NULL;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS track_api_key_replacement ON saved_provider_configs;
CREATE TRIGGER track_api_key_replacement BEFORE UPDATE OF api_key ON saved_provider_configs
  FOR EACH ROW EXECUTE FUNCTION track_api_key_replacement();
DROP TRIGGER IF EXISTS track_api_key_replacement ON user_saved_provider_configs;
CREATE TRIGGER track_api_key_replacement BEFORE UPDATE OF api_key ON user_saved_provider_configs
  FOR EACH ROW EXECUTE FUNCTION track_api_key_replacement();
DROP TRIGGER IF EXISTS track_api_key_replacement ON api_key_rotation;
CREATE TRIGGER track_api_key_replacement BEFORE UPDATE OF api_key ON api_key_rotation
  FOR EACH ROW EXECUTE FUNCTION track_api_key_replacement();
DROP TRIGGER IF EXISTS track_api_key_replacement ON opt_api_keys;
CREATE TRIGGER track_api_key_replacement BEFORE UPDATE OF api_key ON opt_api_keys
  FOR EACH ROW EXECUTE FUNCTION track_api_key_replacement();
DROP TRIGGER IF EXISTS track_api_key_replacement ON server_model_configs;
CREATE TRIGGER track_api_key_replacement BEFORE UPDATE OF api_key ON server_model_configs
  FOR EACH ROW EXECUTE FUNCTION track_api_key_replacement();

CREATE INDEX IF NOT EXISTS idx_retention_saved_provider_configs_api_key ON saved_provider_configs USING hash (api_key) WHERE api_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_retention_user_saved_provider_configs_api_key ON user_saved_provider_configs USING hash (api_key) WHERE api_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_retention_api_key_rotation_api_key ON api_key_rotation USING hash (api_key) WHERE api_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_retention_opt_api_keys_api_key ON opt_api_keys USING hash (api_key) WHERE api_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_retention_server_model_configs_api_key ON server_model_configs USING hash (api_key) WHERE api_key IS NOT NULL;
