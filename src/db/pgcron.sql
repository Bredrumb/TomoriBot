-- Kept out of schema.sql because pg_cron requires superuser and is not available everywhere.
CREATE EXTENSION IF NOT EXISTS pg_cron;

-- Only reminders more than an hour past due are deleted, since the application processes reminders on time.
CREATE OR REPLACE FUNCTION cleanup_expired_reminders()
RETURNS INTEGER AS $$
DECLARE
    deleted_count INTEGER;
BEGIN
    DELETE FROM reminders
    WHERE reminder_time < (CURRENT_TIMESTAMP - INTERVAL '1 hour');

    GET DIAGNOSTICS deleted_count = ROW_COUNT;

    IF deleted_count > 0 THEN
        INSERT INTO error_logs (error_type, error_message, error_metadata)
        VALUES (
            'ReminderCleanup',
            'Cleaned up expired reminders that were more than 1 hour past due',
            jsonb_build_object('deleted_count', deleted_count, 'cleanup_time', CURRENT_TIMESTAMP)
        );
    END IF;

    RETURN deleted_count;
END;
$$ LANGUAGE plpgsql;

-- cron.job has no unique key on jobname, so the job is deleted before it is reinserted.
DELETE FROM cron.job WHERE jobname = 'tomoribot_cooldown_cleanup';

INSERT INTO cron.job (jobname, schedule, command, nodename, nodeport, database, username)
VALUES (
    'tomoribot_cooldown_cleanup',
    '0 * * * *',
    'SELECT cleanup_expired_cooldowns();',
    'localhost',
    5432,
    current_database(),
    current_user
);

DELETE FROM cron.job WHERE jobname = 'tomoribot_reminder_cleanup';

INSERT INTO cron.job (jobname, schedule, command, nodename, nodeport, database, username)
VALUES (
    'tomoribot_reminder_cleanup',
    '0 * * * *',
    'SELECT cleanup_expired_reminders();',
    'localhost',
    5432,
    current_database(),
    current_user
);