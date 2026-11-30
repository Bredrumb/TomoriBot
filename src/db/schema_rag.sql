CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS documents (
  document_id SERIAL PRIMARY KEY,
  server_id INT NOT NULL,
  persona_id INT NULL, -- NULL means serverwide, a value means persona-scoped
  uploader_user_id INT NULL,
  document_name TEXT NOT NULL,
  file_name TEXT,
  mime_type TEXT,
  file_size_bytes INT,
  text_content TEXT NOT NULL,
  channel_disc_ids TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[], -- An empty array means every channel
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (server_id) REFERENCES servers(server_id) ON DELETE CASCADE,
  FOREIGN KEY (uploader_user_id) REFERENCES users(user_id) ON DELETE SET NULL,
  FOREIGN KEY (persona_id) REFERENCES personas(persona_id) ON DELETE CASCADE
);

SELECT add_column_if_not_exists('documents', 'persona_id', 'INTEGER');

SELECT add_column_if_not_exists('documents', 'channel_disc_ids', 'TEXT[]', 'ARRAY[]::TEXT[]', 'NOT NULL');

UPDATE documents
SET persona_id = NULL
WHERE persona_id IS NOT NULL
  AND persona_id NOT IN (SELECT persona_id FROM personas);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'documents_persona_id_fkey'
    ) THEN
        ALTER TABLE documents
        ADD CONSTRAINT documents_persona_id_fkey
        FOREIGN KEY (persona_id)
        REFERENCES personas(persona_id)
        ON DELETE CASCADE;
    END IF;
END $$;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'documents_server_id_document_name_key'
    ) THEN
        ALTER TABLE documents DROP CONSTRAINT documents_server_id_document_name_key;
    END IF;
END $$;

-- COALESCE maps serverwide documents to -1 so NULL persona_id still enforces uniqueness.
CREATE UNIQUE INDEX IF NOT EXISTS idx_documents_scope_name_unique
ON documents(server_id, COALESCE(persona_id, -1), document_name);
CREATE INDEX IF NOT EXISTS idx_documents_server_persona ON documents(server_id, persona_id);

DROP TRIGGER IF EXISTS update_documents_timestamp ON documents;
CREATE TRIGGER update_documents_timestamp
BEFORE UPDATE ON documents
FOR EACH ROW
EXECUTE FUNCTION update_timestamp();

SELECT add_column_if_not_exists('documents', 'source_type', 'TEXT NOT NULL DEFAULT ''upload''');

CREATE TABLE IF NOT EXISTS document_chunks (
  document_chunk_id SERIAL PRIMARY KEY,
  document_id INT NOT NULL,
  server_id INT NOT NULL,
  embedding_model_id INT NOT NULL,
  embedding_family TEXT NOT NULL,
  chunk_index INT NOT NULL,
  content TEXT NOT NULL,
  heading_path JSONB,
  embedding VECTOR,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (document_id) REFERENCES documents(document_id) ON DELETE CASCADE,
  FOREIGN KEY (server_id) REFERENCES servers(server_id) ON DELETE CASCADE,
  FOREIGN KEY (embedding_model_id) REFERENCES embedding_models(embedding_model_id) ON DELETE RESTRICT
);

SELECT add_column_if_not_exists('document_chunks', 'heading_path', 'JSONB');

CREATE INDEX IF NOT EXISTS idx_document_chunks_document_id ON document_chunks(document_id);
CREATE INDEX IF NOT EXISTS idx_document_chunks_server_family ON document_chunks(server_id, embedding_family);
CREATE UNIQUE INDEX IF NOT EXISTS idx_document_chunks_unique_idx ON document_chunks(document_id, chunk_index);

-- This block also lives in the migrations, so a database that enabled pgvector after migration 037 still receives it.
SELECT add_column_if_not_exists('document_chunks', 'lex_text', 'TEXT');
SELECT add_column_if_not_exists('document_chunks', 'tsv', 'TSVECTOR');
UPDATE document_chunks
SET tsv = to_tsvector('russian', COALESCE(lex_text, content))
WHERE tsv IS NULL;
CREATE INDEX IF NOT EXISTS idx_document_chunks_tsv ON document_chunks USING GIN(tsv);

CREATE OR REPLACE FUNCTION document_chunks_tsv_update()
RETURNS TRIGGER AS $document_chunks_tsv$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.content IS DISTINCT FROM OLD.content AND NEW.lex_text IS NOT DISTINCT FROM OLD.lex_text THEN
      NEW.lex_text := NULL;
    END IF;
  END IF;
  NEW.tsv := to_tsvector('russian', COALESCE(NEW.lex_text, NEW.content));
  RETURN NEW;
END;
$document_chunks_tsv$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_document_chunks_tsv ON document_chunks;
CREATE TRIGGER trg_document_chunks_tsv
BEFORE INSERT OR UPDATE OF content, lex_text
ON document_chunks
FOR EACH ROW EXECUTE FUNCTION document_chunks_tsv_update();

CREATE TABLE IF NOT EXISTS memory_embeddings (
  memory_embedding_id SERIAL PRIMARY KEY,
  server_memory_id INT REFERENCES server_memories(server_memory_id) ON DELETE CASCADE,
  personal_memory_id INT REFERENCES personal_memories(personal_memory_id) ON DELETE CASCADE,
  embedding_family TEXT NOT NULL,
  embedding_model_id INT NOT NULL REFERENCES embedding_models(embedding_model_id) ON DELETE CASCADE,
  embedding VECTOR NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (num_nonnulls(server_memory_id, personal_memory_id) = 1)
);
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'memory_embeddings'::regclass
      AND conname = 'memory_embeddings_embedding_model_id_fkey'
      AND confdeltype <> 'c'
  ) THEN
    ALTER TABLE memory_embeddings DROP CONSTRAINT memory_embeddings_embedding_model_id_fkey;
    ALTER TABLE memory_embeddings ADD CONSTRAINT memory_embeddings_embedding_model_id_fkey
      FOREIGN KEY (embedding_model_id) REFERENCES embedding_models(embedding_model_id) ON DELETE CASCADE;
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS idx_memory_embeddings_server_family
  ON memory_embeddings(server_memory_id, embedding_family) WHERE server_memory_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_memory_embeddings_personal_family
  ON memory_embeddings(personal_memory_id, embedding_family) WHERE personal_memory_id IS NOT NULL;
