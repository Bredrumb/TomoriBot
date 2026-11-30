-- Copies columns that main added after 002 and 007 ran, so they are preserved before the drop.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'tomori_configs' AND column_name = 'deliberate_tool_mode'
  ) THEN
    EXECUTE $rescue$
      UPDATE server_trigger_behavior_configs stbc
      SET deliberate_tool_mode = COALESCE(tc.deliberate_tool_mode, stbc.deliberate_tool_mode)
      FROM tomori_configs tc
      WHERE stbc.server_id = tc.server_id
    $rescue$;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'tomori_configs' AND column_name = 'deliberate_tool_context_turns'
  ) THEN
    EXECUTE $rescue$
      UPDATE server_trigger_behavior_configs stbc
      SET deliberate_tool_context_turns = tc.deliberate_tool_context_turns
      FROM tomori_configs tc
      WHERE stbc.server_id = tc.server_id
        AND tc.deliberate_tool_context_turns IS NOT NULL
    $rescue$;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'tomori_configs' AND column_name = 'deliberate_tool_triggers'
  ) THEN
    EXECUTE $rescue$
      UPDATE server_trigger_behavior_configs stbc
      SET deliberate_tool_triggers = COALESCE(tc.deliberate_tool_triggers, stbc.deliberate_tool_triggers)
      FROM tomori_configs tc
      WHERE stbc.server_id = tc.server_id
    $rescue$;
  END IF;
END
$$;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'tomori_configs' AND column_name = 'channel_memory_enabled'
  ) THEN
    EXECUTE $rescue$
      UPDATE server_memory_configs smc
      SET channel_memory_enabled = COALESCE(tc.channel_memory_enabled, smc.channel_memory_enabled)
      FROM tomori_configs tc
      WHERE smc.server_id = tc.server_id
    $rescue$;
  END IF;
END
$$;

DROP TABLE IF EXISTS tomori_configs;
