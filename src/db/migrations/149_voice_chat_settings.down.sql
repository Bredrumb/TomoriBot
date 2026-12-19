ALTER TABLE server_speech_configs
DROP COLUMN IF EXISTS voice_reply_speaker_turns,
DROP COLUMN IF EXISTS voice_tts_connection_id,
DROP COLUMN IF EXISTS voice_stt_connection_id,
DROP COLUMN IF EXISTS voice_llm_id;
