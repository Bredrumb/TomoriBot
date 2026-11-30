-- Bare origins never worked, so adding /v1 cannot break a working setup.
UPDATE custom_endpoint_connections
SET
  endpoint_url = rtrim(endpoint_url, '/') || '/v1',
  updated_at = CURRENT_TIMESTAMP
WHERE api_style IN ('openai-compatible', 'openai-compatible-transcription', 'ollama-native')
  -- Explicit paths and URLs with a query or fragment are skipped because they may be intentional.
  AND endpoint_url ~* '^https?://[^/?#]+/?$';
