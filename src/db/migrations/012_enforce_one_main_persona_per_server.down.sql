-- Duplicate main personas become possible again, so re-run the duplicate check before reapplying.

DROP INDEX IF EXISTS personas_one_main_per_server;
