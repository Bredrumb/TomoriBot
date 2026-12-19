ALTER TABLE server_speech_configs
ADD COLUMN IF NOT EXISTS voice_llm_id INTEGER REFERENCES llms(llm_id) ON DELETE SET NULL,
ADD COLUMN IF NOT EXISTS voice_stt_connection_id INTEGER REFERENCES custom_endpoint_connections(connection_id) ON DELETE SET NULL,
ADD COLUMN IF NOT EXISTS voice_tts_connection_id INTEGER REFERENCES custom_endpoint_connections(connection_id) ON DELETE SET NULL,
ADD COLUMN IF NOT EXISTS voice_reply_speaker_turns INTEGER NOT NULL DEFAULT 6;

UPDATE server_speech_configs SET voice_reply_speaker_turns = 6 WHERE voice_reply_speaker_turns IS NULL;

ALTER TABLE server_speech_configs
ALTER COLUMN voice_reply_speaker_turns SET DEFAULT 6,
ALTER COLUMN voice_reply_speaker_turns SET NOT NULL;
