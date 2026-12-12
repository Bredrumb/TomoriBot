DO $$
BEGIN
  LOCK TABLE server_skills IN ACCESS EXCLUSIVE MODE;
  IF NOT EXISTS (SELECT 1 FROM server_skills) THEN
    DROP TABLE server_skills;
  END IF;
END $$;
