ALTER TABLE custom_endpoints
  ADD COLUMN IF NOT EXISTS verbatim_tool_calling BOOLEAN NOT NULL DEFAULT false;

SELECT add_column_if_not_exists('llms', 'verbatim_tool_calling', 'BOOLEAN', 'false');

-- The text capability filter is required: model_ref_id points at a different table per capability, so other rows would be misread as llm_id.
UPDATE custom_endpoints ce
SET verbatim_tool_calling = true
FROM custom_endpoint_connections cec
JOIN server_capabilities_configs scc ON scc.server_id = cec.server_id
WHERE ce.connection_id = cec.connection_id
  AND cec.capability = 'text'
  AND scc.verbatim_tool_calling_enabled = true;

UPDATE llms l
SET verbatim_tool_calling = true
FROM custom_endpoints ce
JOIN custom_endpoint_connections cec ON cec.connection_id = ce.connection_id
WHERE l.llm_id = ce.model_ref_id
  AND cec.capability = 'text'
  AND ce.verbatim_tool_calling = true;

ALTER TABLE server_capabilities_configs
  DROP COLUMN IF EXISTS verbatim_tool_calling_enabled;
