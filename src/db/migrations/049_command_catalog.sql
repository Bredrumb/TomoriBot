-- Rows are synced from loadCommandData() at startup and pruned when commands disappear, so do not maintain them by hand.

CREATE TABLE IF NOT EXISTS command_catalog (
  -- Matches stat_counters.metric_key, so the two tables join without mapping.
  command_name   TEXT        PRIMARY KEY,
  category       TEXT        NOT NULL,
  first_seen_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_synced_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
