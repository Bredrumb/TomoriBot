-- MetricSampleRepository.pruneIfDue() owns retention because production skips pg_cron setup
-- (DATABASE_SCHEMA_MANAGEMENT_ENABLED is false).
CREATE TABLE IF NOT EXISTS metric_samples (
  metric_sample_id BIGSERIAL   PRIMARY KEY,
  metric_name      TEXT        NOT NULL,
  -- JSONB rather than wide columns because the snapshot key set changes whenever a cache is added.
  fields           JSONB       NOT NULL DEFAULT '{}',
  created_at       TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_metric_samples_name_time
  ON metric_samples (metric_name, created_at DESC);
