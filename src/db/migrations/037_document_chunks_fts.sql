-- document_chunks is absent when pgvector is unavailable, so this block must no-op rather than block startup.
DO $$
BEGIN
  IF to_regclass('public.document_chunks') IS NULL THEN
    RAISE NOTICE 'Skipping document_chunks FTS migration: RAG schema is not installed.';
    RETURN;
  END IF;

  PERFORM add_column_if_not_exists('document_chunks', 'tsv', 'TSVECTOR');

  UPDATE document_chunks
  SET tsv = to_tsvector('english', content)
  WHERE tsv IS NULL;

  CREATE INDEX IF NOT EXISTS idx_document_chunks_tsv ON document_chunks USING GIN(tsv);

  CREATE OR REPLACE FUNCTION document_chunks_tsv_update()
  RETURNS TRIGGER AS $document_chunks_tsv$
  BEGIN
    NEW.tsv := to_tsvector('english', NEW.content);
    RETURN NEW;
  END;
  $document_chunks_tsv$ LANGUAGE plpgsql;

  DROP TRIGGER IF EXISTS trg_document_chunks_tsv ON document_chunks;
  CREATE TRIGGER trg_document_chunks_tsv
  BEFORE INSERT OR UPDATE OF content
  ON document_chunks
  FOR EACH ROW EXECUTE FUNCTION document_chunks_tsv_update();
END;
$$;
