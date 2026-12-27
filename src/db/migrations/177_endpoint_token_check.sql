CREATE OR REPLACE FUNCTION is_usable_endpoint_token(ciphertext BYTEA, encryption_key TEXT, placeholder TEXT)
RETURNS BOOLEAN LANGUAGE plpgsql STABLE STRICT AS $$
BEGIN
  RETURN pgp_sym_decrypt(ciphertext, encryption_key) NOT IN ('', placeholder);
EXCEPTION
  WHEN external_routine_invocation_exception OR data_exception THEN
    RETURN FALSE;
END;
$$;
