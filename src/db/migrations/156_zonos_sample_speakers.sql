CREATE TABLE IF NOT EXISTS zonos_sample_speakers (
  sample_id INT NOT NULL REFERENCES voice_samples(sample_id) ON DELETE CASCADE,
  connection_id INT NOT NULL REFERENCES custom_endpoint_connections(connection_id) ON DELETE CASCADE,
  endpoint_key TEXT NOT NULL,
  session_id UUID NOT NULL,
  speaker_id TEXT NOT NULL,
  speaker_mode TEXT CHECK (speaker_mode IN ('reference','embedding')),
  PRIMARY KEY (sample_id, connection_id)
);
