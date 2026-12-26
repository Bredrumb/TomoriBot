ALTER TABLE image_model_preferences
  ADD COLUMN IF NOT EXISTS enabled_order BIGINT,
  ADD COLUMN IF NOT EXISTS is_default BOOLEAN NOT NULL DEFAULT false CHECK (NOT is_default OR enabled);
