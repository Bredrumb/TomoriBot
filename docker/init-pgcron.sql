CREATE EXTENSION IF NOT EXISTS pg_cron;

GRANT USAGE ON SCHEMA cron TO tomori;

-- The application schedules the cleanup job at startup because it needs the live connection parameters.