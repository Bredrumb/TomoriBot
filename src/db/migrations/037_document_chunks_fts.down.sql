DROP TRIGGER IF EXISTS trg_document_chunks_tsv ON document_chunks;
DROP FUNCTION IF EXISTS document_chunks_tsv_update();
DROP INDEX IF EXISTS idx_document_chunks_tsv;
ALTER TABLE document_chunks DROP COLUMN IF EXISTS tsv;
