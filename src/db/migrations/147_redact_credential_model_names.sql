-- API keys pasted into model-name fields were stored as plain-text codenames and copied into stats, samples, and
-- error logs, so this mirrors the shapes in containsCredential (src/utils/misc/logger.ts) to scrub every copy.
BEGIN;

-- Transaction-scoped settings hold the patterns because the release gate treats a temp table's ON COMMIT clause as
-- destructive.
SET LOCAL tomoribot.credential_folded = '\m(sk-(proj-|ant-|or-)?(live-)?[a-z0-9_-]{20,}|nvapi-[a-z0-9_-]{20,})';
SET LOCAL tomoribot.credential_exact = '\m(AIza[0-9A-Za-z_-]{30,40}|AQ\.[A-Za-z0-9_-]{30,}(\.[A-Za-z0-9_-]+)*|Bearer\s+[A-Za-z0-9._~+/-]{20,}=*)';

CREATE OR REPLACE FUNCTION pg_temp.has_credential(value text) RETURNS boolean LANGUAGE sql STABLE AS $fn$
  SELECT COALESCE(value ~* current_setting('tomoribot.credential_folded')
                  OR value ~ current_setting('tomoribot.credential_exact'), false)
$fn$;

CREATE OR REPLACE FUNCTION pg_temp.scrub_credentials(value text) RETURNS text LANGUAGE sql STABLE AS $fn$
  SELECT regexp_replace(regexp_replace(value, current_setting('tomoribot.credential_folded'), '[REDACTED]', 'gi'),
                        current_setting('tomoribot.credential_exact'), '[REDACTED]', 'g')
$fn$;

-- Rows are renamed rather than deleted so registrations keep their foreign keys, and the description columns hold a
-- copy of the typed name, so they take the same new name.
UPDATE llms SET
  llm_codename = CASE WHEN pg_temp.has_credential(llm_codename) THEN 'redacted-model-' || llm_id ELSE llm_codename END,
  llm_description = CASE WHEN pg_temp.has_credential(llm_description) THEN 'redacted-model-' || llm_id ELSE llm_description END,
  descriptions = CASE WHEN pg_temp.has_credential(descriptions::text)
                      THEN jsonb_build_object('en-US', 'redacted-model-' || llm_id) ELSE descriptions END
WHERE pg_temp.has_credential(llm_codename) OR pg_temp.has_credential(llm_description)
   OR pg_temp.has_credential(descriptions::text);

UPDATE image_diffusion_models SET
  codename = CASE WHEN pg_temp.has_credential(codename) THEN 'redacted-model-' || diffusion_model_id ELSE codename END,
  model_description = CASE WHEN pg_temp.has_credential(model_description)
                           THEN 'redacted-model-' || diffusion_model_id ELSE model_description END,
  descriptions = CASE WHEN pg_temp.has_credential(descriptions::text)
                      THEN jsonb_build_object('en-US', 'redacted-model-' || diffusion_model_id) ELSE descriptions END
WHERE pg_temp.has_credential(codename) OR pg_temp.has_credential(model_description)
   OR pg_temp.has_credential(descriptions::text);

UPDATE video_generation_models SET
  codename = CASE WHEN pg_temp.has_credential(codename) THEN 'redacted-model-' || video_model_id ELSE codename END,
  model_description = CASE WHEN pg_temp.has_credential(model_description)
                           THEN 'redacted-model-' || video_model_id ELSE model_description END,
  descriptions = CASE WHEN pg_temp.has_credential(descriptions::text)
                      THEN jsonb_build_object('en-US', 'redacted-model-' || video_model_id) ELSE descriptions END
WHERE pg_temp.has_credential(codename) OR pg_temp.has_credential(model_description)
   OR pg_temp.has_credential(descriptions::text);

UPDATE embedding_models SET
  codename = CASE WHEN pg_temp.has_credential(codename) THEN 'redacted-model-' || embedding_model_id ELSE codename END,
  model_family = CASE WHEN pg_temp.has_credential(model_family)
                      THEN 'redacted-model-' || embedding_model_id ELSE model_family END,
  model_description = CASE WHEN pg_temp.has_credential(model_description)
                           THEN 'redacted-model-' || embedding_model_id ELSE model_description END,
  descriptions = CASE WHEN pg_temp.has_credential(descriptions::text)
                      THEN jsonb_build_object('en-US', 'redacted-model-' || embedding_model_id) ELSE descriptions END
WHERE pg_temp.has_credential(codename) OR pg_temp.has_credential(model_family)
   OR pg_temp.has_credential(model_description) OR pg_temp.has_credential(descriptions::text);

UPDATE decision_models SET
  codename = CASE WHEN pg_temp.has_credential(codename) THEN 'redacted-model-' || decision_model_id ELSE codename END,
  descriptions = CASE WHEN pg_temp.has_credential(descriptions::text)
                      THEN jsonb_build_object('en-US', 'redacted-model-' || decision_model_id) ELSE descriptions END
WHERE pg_temp.has_credential(codename) OR pg_temp.has_credential(descriptions::text);

UPDATE speech_models SET
  codename = CASE WHEN pg_temp.has_credential(codename) THEN 'redacted-model-' || speech_model_id ELSE codename END,
  descriptions = CASE WHEN pg_temp.has_credential(descriptions::text)
                      THEN jsonb_build_object('en-US', 'redacted-model-' || speech_model_id) ELSE descriptions END
WHERE pg_temp.has_credential(codename) OR pg_temp.has_credential(descriptions::text);

UPDATE transcription_models SET
  codename = CASE WHEN pg_temp.has_credential(codename) THEN 'redacted-model-' || transcription_model_id ELSE codename END,
  descriptions = CASE WHEN pg_temp.has_credential(descriptions::text)
                      THEN jsonb_build_object('en-US', 'redacted-model-' || transcription_model_id) ELSE descriptions END
WHERE pg_temp.has_credential(codename) OR pg_temp.has_credential(descriptions::text);

UPDATE custom_endpoints SET model_name = 'redacted-model-' || custom_endpoint_id
WHERE pg_temp.has_credential(model_name);

UPDATE server_model_configs SET
  other_model_codename = CASE WHEN pg_temp.has_credential(other_model_codename) THEN '[REDACTED]' ELSE other_model_codename END,
  custom_model_name = CASE WHEN pg_temp.has_credential(custom_model_name) THEN '[REDACTED]' ELSE custom_model_name END
WHERE pg_temp.has_credential(other_model_codename) OR pg_temp.has_credential(custom_model_name);

-- Counters keyed by a credential merge into one [REDACTED] key per day, so lifetime totals in /stats stay unchanged.
INSERT INTO stat_counters (server_id, user_id, persona_lineage_id, metric, metric_key, bucket, count, first_at, last_at)
SELECT server_id, user_id, persona_lineage_id, metric, '[REDACTED]', bucket, SUM(count), MIN(first_at), MAX(last_at)
FROM stat_counters
WHERE pg_temp.has_credential(metric_key)
GROUP BY server_id, user_id, persona_lineage_id, metric, bucket
ON CONFLICT (server_id, user_id, persona_lineage_id, metric, metric_key, bucket) DO UPDATE SET
  count = stat_counters.count + EXCLUDED.count,
  first_at = LEAST(stat_counters.first_at, EXCLUDED.first_at),
  last_at = GREATEST(stat_counters.last_at, EXCLUDED.last_at);

DELETE FROM stat_counters WHERE pg_temp.has_credential(metric_key);

-- Text-level replacement keeps JSON valid because neither the matched characters nor [REDACTED] include quotes or
-- backslashes.
UPDATE metric_samples SET fields = pg_temp.scrub_credentials(fields::text)::jsonb
WHERE pg_temp.has_credential(fields::text);

UPDATE error_logs SET
  error_message = pg_temp.scrub_credentials(error_message),
  stack_trace = pg_temp.scrub_credentials(stack_trace),
  error_metadata = pg_temp.scrub_credentials(error_metadata::text)::jsonb
WHERE pg_temp.has_credential(error_message) OR pg_temp.has_credential(stack_trace)
   OR pg_temp.has_credential(error_metadata::text);

COMMIT;
