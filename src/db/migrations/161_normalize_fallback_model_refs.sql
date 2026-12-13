BEGIN;

CREATE OR REPLACE FUNCTION pg_temp.has_encoded_fallback_refs(value JSONB)
RETURNS BOOLEAN LANGUAGE plpgsql STRICT AS $fn$
DECLARE
  decoded JSONB;
BEGIN
  IF jsonb_typeof(value) <> 'string' OR value = '"[]"'::JSONB THEN
    RETURN false;
  END IF;
  BEGIN
    decoded := (value #>> '{}')::JSONB;
  EXCEPTION WHEN data_exception THEN
    RETURN false;
  END;
  RETURN jsonb_typeof(decoded) = 'array' AND decoded <> '[]'::JSONB;
END;
$fn$;

UPDATE saved_provider_configs
SET fallback_model_refs = (fallback_model_refs #>> '{}')::JSONB
WHERE pg_temp.has_encoded_fallback_refs(fallback_model_refs);

UPDATE server_chat_configs
SET fallback_model_refs = (fallback_model_refs #>> '{}')::JSONB
WHERE pg_temp.has_encoded_fallback_refs(fallback_model_refs);

UPDATE server_model_configs
SET fallback_llm_ids = (fallback_llm_ids #>> '{}')::JSONB
WHERE pg_temp.has_encoded_fallback_refs(fallback_llm_ids);

COMMIT;
