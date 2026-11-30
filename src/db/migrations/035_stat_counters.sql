CREATE TABLE IF NOT EXISTS stat_counters (
  server_id          INT         NOT NULL REFERENCES servers(server_id) ON DELETE CASCADE,
  user_id            INT         NOT NULL REFERENCES users(user_id)     ON DELETE CASCADE,
  persona_lineage_id BIGINT      NOT NULL DEFAULT 0,  -- 0 marks metrics that are not persona-scoped.
  metric             TEXT        NOT NULL,
  metric_key         TEXT        NOT NULL DEFAULT '', -- '' marks scalar metrics.
  bucket             DATE        NOT NULL,
  count              BIGINT      NOT NULL DEFAULT 0,
  first_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (server_id, user_id, persona_lineage_id, metric, metric_key, bucket)
);

-- Indexing count or last_at would defeat Postgres HOT updates on hot counter rows.
CREATE INDEX IF NOT EXISTS idx_stat_counters_server_metric_bucket
  ON stat_counters(server_id, metric, bucket);
CREATE INDEX IF NOT EXISTS idx_stat_counters_user_metric_bucket
  ON stat_counters(user_id, metric, bucket);
CREATE INDEX IF NOT EXISTS idx_stat_counters_user_lineage_metric
  ON stat_counters(user_id, persona_lineage_id, metric);
