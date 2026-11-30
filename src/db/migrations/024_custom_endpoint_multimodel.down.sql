-- Recreating the stricter indexes fails while duplicates exist, and dropping the column discards endpoint-to-model links.

DROP INDEX IF EXISTS idx_custom_endpoints_server_label_capability_model_unique;
DROP INDEX IF EXISTS idx_custom_endpoints_user_label_capability_model_unique;

CREATE UNIQUE INDEX IF NOT EXISTS idx_custom_endpoints_server_label_capability_unique
  ON custom_endpoints(server_id, label, capability)
  WHERE user_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_custom_endpoints_user_label_capability_unique
  ON custom_endpoints(user_id, label, capability)
  WHERE server_id IS NULL;

ALTER TABLE custom_endpoints DROP COLUMN IF EXISTS model_ref_id;
