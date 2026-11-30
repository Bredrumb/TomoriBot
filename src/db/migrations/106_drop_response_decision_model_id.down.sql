ALTER TABLE server_chat_configs
  ADD COLUMN IF NOT EXISTS response_decision_model_id INT REFERENCES decision_models(decision_model_id) ON DELETE SET NULL;
