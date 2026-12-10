DO $$
BEGIN
  IF to_regclass('voice_reminder_check_ups') IS NULL THEN
    RETURN;
  END IF;

  LOCK TABLE voice_reminder_check_ups IN ACCESS EXCLUSIVE MODE;
  INSERT INTO reminders (
    server_id, channel_disc_id, user_discord_id, user_nickname, reminder_purpose, reminder_time,
    next_attempt_at, created_by_user_id
  )
  SELECT server_id, channel_disc_id, user_discord_id, user_nickname, reminder_purpose, reminder_time,
         next_attempt_at, created_by_user_id
  FROM voice_reminder_check_ups;

  DROP TABLE voice_reminder_check_ups;
END $$;
