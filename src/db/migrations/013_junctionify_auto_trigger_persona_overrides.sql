-- Skips entries whose persona no longer exists, so stale JSONB from deleted personas cannot block the migration.
CREATE TABLE IF NOT EXISTS server_auto_trigger_persona_overrides (
  server_id       INT NOT NULL,
  channel_disc_id TEXT NOT NULL,
  persona_id      INT NOT NULL,
  created_at      TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (server_id, channel_disc_id),
  FOREIGN KEY (server_id)  REFERENCES servers(server_id)      ON DELETE CASCADE,
  FOREIGN KEY (persona_id) REFERENCES personas(persona_id)    ON DELETE CASCADE
);

-- Fresh schemas lack autoch_persona_overrides, so the backfill is guarded for replay.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'server_auto_trigger_configs'
      AND column_name = 'autoch_persona_overrides'
  ) THEN
    INSERT INTO server_auto_trigger_persona_overrides (server_id, channel_disc_id, persona_id)
    SELECT
      satc.server_id,
      (entry->>'channel_disc_id')::TEXT,
      COALESCE(entry->>'persona_id', entry->>'tomori_id')::INT
    FROM server_auto_trigger_configs satc
    CROSS JOIN LATERAL JSONB_ARRAY_ELEMENTS(
      CASE
        WHEN JSONB_TYPEOF(satc.autoch_persona_overrides) = 'array'
          THEN satc.autoch_persona_overrides
        ELSE '[]'::JSONB
      END
    ) AS entry
    WHERE
      (entry->>'channel_disc_id') IS NOT NULL
      AND (entry->>'channel_disc_id') <> ''
      AND COALESCE(entry->>'persona_id', entry->>'tomori_id') ~ '^\d+$'
      AND EXISTS (
        SELECT 1 FROM personas t WHERE t.persona_id = COALESCE(entry->>'persona_id', entry->>'tomori_id')::INT
      )
    ON CONFLICT (server_id, channel_disc_id) DO NOTHING;

    ALTER TABLE server_auto_trigger_configs DROP COLUMN IF EXISTS autoch_persona_overrides;
  END IF;
END $$;
