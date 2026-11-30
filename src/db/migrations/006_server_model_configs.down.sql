-- Lossy: model selections and stored keys for every server are dropped, so restore from backup instead of reverting in place.
DROP TABLE IF EXISTS server_model_configs;
