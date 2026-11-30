-- Defaults to off because it turns plain assistant text into tool calls, so bridges must opt in.

ALTER TABLE server_capabilities_configs
  ADD COLUMN IF NOT EXISTS verbatim_tool_calling_enabled BOOLEAN NOT NULL DEFAULT false;
