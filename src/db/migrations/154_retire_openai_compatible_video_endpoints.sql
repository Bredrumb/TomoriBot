-- Saved configs and synthetic models are found through their connection, so they must be deleted before it.
DELETE FROM saved_provider_configs c
USING custom_endpoint_connections conn
WHERE c.provider = 'custom:' || conn.connection_id AND c.server_id = conn.server_id AND conn.user_id IS NULL
  AND conn.capability = 'video' AND conn.api_style <> 'comfyui';

DELETE FROM user_saved_provider_configs c
USING custom_endpoint_connections conn
WHERE c.provider = 'custom:' || conn.connection_id AND c.user_id = conn.user_id AND conn.server_id IS NULL
  AND conn.capability = 'video' AND conn.api_style <> 'comfyui';

DELETE FROM video_generation_models m
USING custom_endpoint_connections conn
WHERE m.provider = 'custom:' || conn.connection_id
  AND conn.capability = 'video' AND conn.api_style <> 'comfyui';

DELETE FROM custom_endpoint_connections WHERE capability = 'video' AND api_style <> 'comfyui';
