-- The object CHECK rejects stringified values, which the runtime would silently read as no behavior.

ALTER TABLE custom_endpoint_connections
  ADD COLUMN IF NOT EXISTS behavior JSONB NOT NULL DEFAULT '{}'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'custom_endpoint_connections_behavior_object'
  ) THEN
    ALTER TABLE custom_endpoint_connections
      ADD CONSTRAINT custom_endpoint_connections_behavior_object CHECK (jsonb_typeof(behavior) = 'object');
  END IF;
END $$;
