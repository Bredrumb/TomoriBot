ALTER TABLE image_model_preferences
  DROP COLUMN IF EXISTS is_default,
  DROP COLUMN IF EXISTS enabled_order;
