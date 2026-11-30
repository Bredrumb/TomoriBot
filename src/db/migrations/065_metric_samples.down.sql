-- The index is dropped first so a partially applied up migration still rolls back cleanly.
DROP INDEX IF EXISTS idx_metric_samples_name_time;
DROP TABLE IF EXISTS metric_samples;
