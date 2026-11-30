ALTER TABLE server_capabilities_configs
  ADD COLUMN IF NOT EXISTS verbatim_tool_calling_enabled BOOLEAN NOT NULL DEFAULT false;

-- Mixed servers lose per-model precision, since the flag is restored server-wide when any endpoint had it.
UPDATE server_capabilities_configs scc
SET verbatim_tool_calling_enabled = true
WHERE EXISTS (
  SELECT 1
  FROM custom_endpoint_connections cec
  JOIN custom_endpoints ce ON ce.connection_id = cec.connection_id
  WHERE cec.server_id = scc.server_id
    AND ce.verbatim_tool_calling = true
);

ALTER TABLE custom_endpoints DROP COLUMN IF EXISTS verbatim_tool_calling;
ALTER TABLE llms DROP COLUMN IF EXISTS verbatim_tool_calling;
