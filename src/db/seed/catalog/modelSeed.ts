import { invalidateTomoriStateCaches } from "@/utils/cache/tomoriStateCacheStore";
import { llmModelRepo } from "@/utils/db/repositories/LlmModelRepository";

import type { SQL } from "bun";
import { z } from "zod";
import {
  decisionSections,
  embeddingSections,
  getLlmCatalogSections,
  imageSections,
  llmSections,
  scheduledLlmChangeDays,
  scheduledLlmRows,
  videoSections,
  speechSections,
  transcriptionSections,
} from "./models";
import { bool, desc, jsonb, num, str } from "./sql";
import type {
  DecisionInput,
  EmbeddingInput,
  ImageInput,
  LlmInput,
  ModelSection,
  SpeechInput,
  TranscriptionInput,
  VideoInput,
} from "./types";

// Custom stays exempt from default and smartest model invariants because it is only a bootstrap placeholder.
const INVARIANT_EXEMPT = new Set<string>(["custom"]);

interface RowLike {
  provider: string;
  codename: string;
  isDefault?: boolean;
  isDeprecated?: boolean;
  isSmartest?: boolean;
  desc: string | null;
  i18n?: Record<string, string>;
}

function localizedDescriptions(row: RowLike): Record<string, string> {
  return { ...(row.desc ? { "en-US": row.desc } : {}), ...row.i18n };
}

interface TableSpec<T extends RowLike> {
  table: string;
  columns: string;
  tuple: (m: T) => string;
  onConflict: string;
  hasSmartest: boolean;
  defaultGroup?: (m: T) => string;
  sections: ModelSection<T>[];
}

// tuple() value order must match columns.
const llmSpec: TableSpec<LlmInput> = {
  table: "llms",
  columns:
    "llm_provider, llm_codename, is_smartest, is_default, is_reasoning, is_deprecated, is_free, has_tools, sees_images, sees_videos, sees_youtube, is_uncensored, supports_structoutput, strict_role_alternation, supports_prefix_completion, supports_assistant_prefill, llm_description, descriptions, input_price_per_million, output_price_per_million, context_window, max_output_tokens",
  tuple: (m) =>
    [
      str(m.provider),
      str(m.codename),
      bool(m.isSmartest),
      bool(m.isDefault),
      bool(m.isReasoning),
      bool(m.isDeprecated),
      bool(m.isFree),
      bool(m.hasTools),
      bool(m.seesImages),
      bool(m.seesVideos),
      bool(m.seesYoutube),
      bool(m.isUncensored),
      bool(m.supportsStructoutput),
      bool(m.strictRoleAlternation),
      bool(m.supportsPrefixCompletion),
      bool(m.supportsAssistantPrefill),
      desc(m.desc),
      jsonb(localizedDescriptions(m)),
      num(m.inputPricePerMillion),
      num(m.outputPricePerMillion),
      num(m.contextWindow),
      num(m.maxOutputTokens),
    ].join(", "),
  // Trailing WHERE skips user-owned scoped OpenRouter rows unless the catalog re-activates them, so reseeding does not
  // revert deprecated user registrations on restart.
  onConflict: `ON CONFLICT (llm_provider, llm_codename) DO UPDATE SET
  llm_description = EXCLUDED.llm_description,
  descriptions = EXCLUDED.descriptions,
  is_smartest = EXCLUDED.is_smartest,
  is_default = EXCLUDED.is_default,
  is_reasoning = EXCLUDED.is_reasoning,
  is_scoped_registration = false,
  is_deprecated = EXCLUDED.is_deprecated,
  is_free = EXCLUDED.is_free,
  has_tools = EXCLUDED.has_tools,
  sees_images = EXCLUDED.sees_images,
  sees_videos = EXCLUDED.sees_videos,
  sees_youtube = EXCLUDED.sees_youtube,
  is_uncensored = EXCLUDED.is_uncensored,
  supports_structoutput = EXCLUDED.supports_structoutput,
  strict_role_alternation = EXCLUDED.strict_role_alternation,
  supports_prefix_completion = EXCLUDED.supports_prefix_completion,
  supports_assistant_prefill = EXCLUDED.supports_assistant_prefill,
  input_price_per_million = EXCLUDED.input_price_per_million,
  output_price_per_million = EXCLUDED.output_price_per_million,
  context_window = EXCLUDED.context_window,
  max_output_tokens = EXCLUDED.max_output_tokens,
  updated_at = CURRENT_TIMESTAMP
  WHERE COALESCE(llms.is_scoped_registration, false) = false
     OR EXCLUDED.is_deprecated = false`,
  hasSmartest: true,
  sections: llmSections,
};

const imageSpec: TableSpec<ImageInput> = {
  table: "image_diffusion_models",
  columns: "provider, codename, is_default, is_deprecated, is_free, is_uncensored, model_description, descriptions",
  tuple: (m) =>
    [
      str(m.provider),
      str(m.codename),
      bool(m.isDefault),
      bool(m.isDeprecated),
      bool(m.isFree),
      bool(m.isUncensored),
      desc(m.desc),
      jsonb(localizedDescriptions(m)),
    ].join(", "),
  // Preserves user-owned scoped OpenRouter image registrations across reseeds (see llmSpec).
  onConflict: `ON CONFLICT (provider, codename) DO UPDATE SET
  model_description = EXCLUDED.model_description,
  descriptions = EXCLUDED.descriptions,
  is_default = EXCLUDED.is_default,
  is_deprecated = EXCLUDED.is_deprecated,
  is_free = EXCLUDED.is_free,
  is_uncensored = EXCLUDED.is_uncensored,
  is_scoped_registration = false,
  provider = EXCLUDED.provider,
  updated_at = CURRENT_TIMESTAMP
  WHERE COALESCE(image_diffusion_models.is_scoped_registration, false) = false
     OR EXCLUDED.is_deprecated = false`,
  hasSmartest: false,
  sections: imageSections,
};

const videoSpec: TableSpec<VideoInput> = {
  table: "video_generation_models",
  columns: "provider, codename, is_default, is_deprecated, is_free, model_description, descriptions",
  tuple: (m) =>
    [
      str(m.provider),
      str(m.codename),
      bool(m.isDefault),
      bool(m.isDeprecated),
      bool(m.isFree),
      desc(m.desc),
      jsonb(localizedDescriptions(m)),
    ].join(", "),
  // Preserves user-owned scoped OpenRouter video registrations across reseeds (see llmSpec).
  onConflict: `ON CONFLICT (provider, codename) DO UPDATE SET
  model_description = EXCLUDED.model_description,
  descriptions = EXCLUDED.descriptions,
  is_default = EXCLUDED.is_default,
  is_deprecated = EXCLUDED.is_deprecated,
  is_free = EXCLUDED.is_free,
  is_scoped_registration = false,
  provider = EXCLUDED.provider,
  updated_at = CURRENT_TIMESTAMP
  WHERE COALESCE(video_generation_models.is_scoped_registration, false) = false
     OR EXCLUDED.is_deprecated = false`,
  hasSmartest: false,
  sections: videoSections,
};

const embeddingSpec: TableSpec<EmbeddingInput> = {
  table: "embedding_models",
  columns: "provider, codename, model_family, is_default, is_deprecated, model_description, descriptions",
  tuple: (m) =>
    [
      str(m.provider),
      str(m.codename),
      str(m.family),
      bool(m.isDefault),
      bool(m.isDeprecated),
      desc(m.desc),
      jsonb(localizedDescriptions(m)),
    ].join(", "),
  // Preserves user-owned scoped OpenRouter embedding registrations across reseeds (see llmSpec).
  onConflict: `ON CONFLICT (provider, codename) DO UPDATE SET
  model_family = EXCLUDED.model_family,
  model_description = EXCLUDED.model_description,
  descriptions = EXCLUDED.descriptions,
  is_default = EXCLUDED.is_default,
  is_deprecated = EXCLUDED.is_deprecated,
  is_scoped_registration = false,
  provider = EXCLUDED.provider,
  updated_at = CURRENT_TIMESTAMP
  WHERE COALESCE(embedding_models.is_scoped_registration, false) = false
     OR EXCLUDED.is_deprecated = false`,
  hasSmartest: false,
  sections: embeddingSections,
};

const decisionSpec: TableSpec<DecisionInput> = {
  table: "decision_models",
  columns:
    "provider, codename, descriptions, is_default, is_deprecated, input_token_limit, sees_images, input_price_per_million, output_price_per_million",
  tuple: (m) =>
    [
      str(m.provider),
      str(m.codename),
      jsonb(localizedDescriptions(m)),
      bool(m.isDefault),
      bool(m.isDeprecated),
      num(m.inputTokenLimit),
      bool(m.seesImages),
      num(m.inputPricePerMillion),
      num(m.outputPricePerMillion),
    ].join(", "),
  onConflict: `ON CONFLICT (provider, codename) DO UPDATE SET
    descriptions = EXCLUDED.descriptions, is_default = EXCLUDED.is_default,
    is_deprecated = EXCLUDED.is_deprecated, input_token_limit = EXCLUDED.input_token_limit,
    sees_images = EXCLUDED.sees_images, input_price_per_million = EXCLUDED.input_price_per_million,
    output_price_per_million = EXCLUDED.output_price_per_million, updated_at = CURRENT_TIMESTAMP
    WHERE COALESCE(decision_models.is_scoped_registration, false) = false`,
  hasSmartest: false,
  sections: decisionSections,
};

const speechSpec: TableSpec<SpeechInput> = {
  table: "speech_models",
  columns: "provider, codename, voice_mode, descriptions, is_default, is_deprecated",
  tuple: (m) =>
    [
      str(m.provider),
      str(m.codename),
      str(m.voiceMode),
      jsonb(localizedDescriptions(m)),
      bool(m.isDefault),
      bool(m.isDeprecated),
    ].join(", "),
  onConflict: `ON CONFLICT (provider, codename) DO UPDATE SET
    descriptions = EXCLUDED.descriptions, is_default = EXCLUDED.is_default,
    is_deprecated = EXCLUDED.is_deprecated, voice_mode = EXCLUDED.voice_mode,
    updated_at = CURRENT_TIMESTAMP
    WHERE COALESCE(speech_models.is_scoped_registration, false) = false`,
  hasSmartest: false,
  defaultGroup: (m) => `${m.provider}/${m.voiceMode}`,
  sections: speechSections,
};

const transcriptionSpec: TableSpec<TranscriptionInput> = {
  table: "transcription_models",
  columns: "provider, codename, descriptions, is_default, is_deprecated",
  tuple: (m) =>
    [str(m.provider), str(m.codename), jsonb(localizedDescriptions(m)), bool(m.isDefault), bool(m.isDeprecated)].join(
      ", ",
    ),
  onConflict: `ON CONFLICT (provider, codename) DO UPDATE SET
    descriptions = EXCLUDED.descriptions, is_default = EXCLUDED.is_default,
    is_deprecated = EXCLUDED.is_deprecated, updated_at = CURRENT_TIMESTAMP
    WHERE COALESCE(transcription_models.is_scoped_registration, false) = false`,
  hasSmartest: false,
  sections: transcriptionSections,
};

function rowsOf<T extends RowLike>(spec: Pick<TableSpec<T>, "sections">): T[] {
  return spec.sections.flatMap((s) => s.rows);
}

export function collectDefaultInvariantViolations(
  table: string,
  group: string,
  rows: ReadonlyArray<{ codename: string; isDefault?: boolean; isDeprecated?: boolean }>,
): string[] {
  const defaults = rows.filter((row) => row.isDefault);
  if (rows.every((row) => row.isDeprecated)) {
    return defaults.length > 0 ? [`${table}/${group}: default model ${defaults[0].codename} is deprecated`] : [];
  }
  if (defaults.length !== 1) {
    return [`${table}/${group}: expected exactly one is_default, found ${defaults.length}`];
  }
  if (defaults[0].isDeprecated) {
    return [`${table}/${group}: default model ${defaults[0].codename} is deprecated`];
  }
  return [];
}

export function collectSmartestInvariantViolations(
  table: string,
  provider: string,
  rows: ReadonlyArray<{ isSmartest?: boolean; isDeprecated?: boolean }>,
): string[] {
  const activeSmartest = rows.filter((row) => row.isSmartest && !row.isDeprecated);
  if (activeSmartest.length === 1) return [];

  return [`${table}/${provider}: expected exactly one non-deprecated is_smartest, found ${activeSmartest.length}`];
}

function validateSpec<T extends RowLike>(spec: TableSpec<T>, errors: string[]): void {
  const all = rowsOf(spec);

  const seen = new Set<string>();
  for (const r of all) {
    const key = `${r.provider}/${r.codename}`;
    if (seen.has(key)) errors.push(`${spec.table}: duplicate row ${key}`);
    seen.add(key);
  }

  const byProvider = new Map<string, T[]>();
  for (const r of all) {
    const list = byProvider.get(r.provider) ?? [];
    list.push(r);
    byProvider.set(r.provider, list);
  }
  for (const [provider, rows] of byProvider) {
    if (INVARIANT_EXEMPT.has(provider)) continue;

    const groups = Map.groupBy(rows, (r) => spec.defaultGroup?.(r) ?? provider);
    for (const [group, groupRows] of groups) {
      errors.push(...collectDefaultInvariantViolations(spec.table, group, groupRows));
    }

    if (spec.hasSmartest) {
      errors.push(...collectSmartestInvariantViolations(spec.table, provider, rows));
    }
  }
}

// Defined locally so the seed catalog stays independent of the provider runtime layer (keep in lockstep with
// src/providers/utils/strictChatCompat.ts).
export const REQUIRED_ALTERNATION_PROVIDERS = new Set<string>(["anthropic"]);
export const REQUIRED_PREFIX_PROVIDERS = new Set<string>(["deepseek", "zai", "zaicoding"]);
export const MODEL_DRIFT_TODO = "MODEL_DRIFT_TODO";

// Runtime reads strictRoleAlternation from the model row rather than the provider, so missing the flag silently sends
// an invalid request body.
export function collectStrictChatFlagViolations(rows: LlmInput[]): string[] {
  const errors: string[] = [];
  for (const row of rows) {
    if (REQUIRED_ALTERNATION_PROVIDERS.has(row.provider) && !row.strictRoleAlternation) {
      errors.push(
        `llms/${row.provider}: model ${row.codename} must set strictRoleAlternation (required for this provider)`,
      );
    }
    if (REQUIRED_PREFIX_PROVIDERS.has(row.provider) && !row.supportsPrefixCompletion) {
      errors.push(
        `llms/${row.provider}: model ${row.codename} must set supportsPrefixCompletion (required for this provider)`,
      );
    }
  }
  return errors;
}

// First-party metered providers without live pricing caches, so unpriced active rows break `/tool estimate cost`;
// OpenRouter is excluded because live API sync fills its prices.
const METERED_FIRST_PARTY_PROVIDERS = new Set<string>([
  "google",
  "vertex",
  "vertexexpress",
  "anthropic",
  "deepseek",
  "zai",
  "zaicoding",
]);

// Temporary exemptions for active metered rows without published rates until priced in models.ts or deprecated.
const PRICING_PENDING_CODENAMES = new Set<string>();

// Unpriced rows surface "pricing unavailable" in /tool estimate cost, and is_free does not exempt metered-provider
// rows because cost reads use their paid rates.
export function collectMeteredPriceViolations(rows: LlmInput[]): string[] {
  const errors: string[] = [];
  for (const row of rows) {
    if (!METERED_FIRST_PARTY_PROVIDERS.has(row.provider)) continue;
    if (row.isDeprecated) continue;
    if (row.codename.includes("gemma")) continue;
    if (PRICING_PENDING_CODENAMES.has(row.codename)) continue;
    const hasInput = typeof row.inputPricePerMillion === "number";
    const hasOutput = typeof row.outputPricePerMillion === "number";
    if (!hasInput || !hasOutput) {
      errors.push(
        `llms/${row.provider}: model ${row.codename} must set inputPricePerMillion and outputPricePerMillion (billed first-party model)`,
      );
    }
  }
  return errors;
}

// Catalog-backed providers where missing token limits disable history truncation or output clamping (NVIDIA cards omit
// output ceilings, so it only requires contextWindow).
const LIMIT_REQUIRED_PROVIDERS = new Set<string>([
  "google",
  "vertex",
  "vertexexpress",
  "anthropic",
  "deepseek",
  "zai",
  "zaicoding",
]);
const WINDOW_ONLY_LIMIT_PROVIDERS = new Set<string>(["nvidia"]);

// Active rows whose vendor publishes a context window without an output ceiling, until one is published.
const OUTPUT_CEILING_UNPUBLISHED = new Set<string>([
  "gemma-4-31b-it",
  "gemma-4-26b-a4b-it",
  "glm-4.6v",
  "glm-4.6v-flash",
  "zai/glm-4.6v",
  "zai/glm-4.6v-flash",
]);

export function collectTokenLimitViolations(rows: LlmInput[]): string[] {
  const errors: string[] = [];
  for (const row of rows) {
    if (row.isDeprecated) continue;
    const requiresBoth = LIMIT_REQUIRED_PROVIDERS.has(row.provider);
    if (!requiresBoth && !WINDOW_ONLY_LIMIT_PROVIDERS.has(row.provider)) continue;
    if (typeof row.contextWindow !== "number") {
      errors.push(`llms/${row.provider}: model ${row.codename} must set contextWindow`);
    }
    if (requiresBoth && !OUTPUT_CEILING_UNPUBLISHED.has(row.codename) && typeof row.maxOutputTokens !== "number") {
      errors.push(`llms/${row.provider}: model ${row.codename} must set maxOutputTokens`);
    }
  }
  return errors;
}

export function validateModels(): string[] {
  const errors: string[] = [];
  validateSpec(llmSpec, errors);
  validateSpec(imageSpec, errors);
  validateSpec(videoSpec, errors);
  validateSpec(embeddingSpec, errors);
  validateSpec(decisionSpec, errors);
  validateSpec(speechSpec, errors);
  validateSpec(transcriptionSpec, errors);
  for (const model of rowsOf(decisionSpec)) {
    if (
      !["google", "openrouter"].includes(model.provider) ||
      !Number.isSafeInteger(model.inputTokenLimit) ||
      model.inputTokenLimit < 512 ||
      model.inputTokenLimit > 10_000_000
    ) {
      errors.push(`decision_models/${model.codename}: invalid provider or input limit`);
    }
    for (const price of [model.inputPricePerMillion, model.outputPricePerMillion]) {
      if (price !== undefined && (!Number.isFinite(price) || price < 0)) {
        errors.push(`decision_models/${model.codename}: invalid price`);
      }
    }
  }
  errors.push(...collectStrictChatFlagViolations(rowsOf(llmSpec)));
  errors.push(...collectMeteredPriceViolations(rowsOf(llmSpec)));
  errors.push(...collectTokenLimitViolations(rowsOf(llmSpec)));
  const validDay = z.iso.date();
  for (const row of scheduledLlmRows) {
    const label = `llms/${row.provider}/${row.codename}`;
    for (const change of [row.priceChange, row.retirement]) {
      if (change && !validDay.safeParse(change.effectiveOn).success) {
        errors.push(`${label}: effectiveOn must be a valid YYYY-MM-DD UTC date`);
      }
    }
    if (row.priceChange) {
      const { inputPricePerMillion, outputPricePerMillion } = row.priceChange;
      if ([inputPricePerMillion, outputPricePerMillion].some((price) => !Number.isFinite(price) || price < 0)) {
        errors.push(`${label}: scheduled prices must be finite and non-negative`);
      }
    }
  }
  for (const day of scheduledLlmChangeDays) {
    if (!validDay.safeParse(day).success) continue;
    const scheduledSpec = { ...llmSpec, sections: getLlmCatalogSections(day) };
    const dayErrors: string[] = [];
    const rows = rowsOf(scheduledSpec);
    validateSpec(scheduledSpec, dayErrors);
    for (const row of rows) {
      const retirement = row.retirement;
      if (!retirement || retirement.effectiveOn > day) continue;
      if (
        !rows.some(
          (target) =>
            target.provider === row.provider && target.codename === retirement.replacement && !target.isDeprecated,
        )
      ) {
        dayErrors.push(`llms/${row.provider}/${row.codename}: replacement ${retirement.replacement} must be active`);
      }
    }
    errors.push(...dayErrors.map((error) => `${day}: ${error}`));
  }
  return errors;
}

// Capped at 20 because Discord limits String Selects to 25 options, leaving room for user registrations and a None
// entry without paging.
export const MAX_ACTIVE_ROWS_PER_PROVIDER = 20;

// Kept separate from validateModels because drift-review todos and over-limit counts must not block seeding while a
// drift PR is still in progress.
export function validateModelDriftReview(): string[] {
  return [{ ...llmSpec, sections: getLlmCatalogSections() }, imageSpec, videoSpec, decisionSpec].flatMap((spec) => [
    ...collectModelDriftTodoViolations(spec.table, rowsOf(spec)),
    ...collectProviderRowLimitViolations(spec.table, rowsOf(spec)),
  ]);
}

export function collectProviderRowLimitViolations(table: string, rows: RowLike[]): string[] {
  const active = new Map<string, number>();
  for (const row of rows) {
    if (row.isDeprecated) continue;
    active.set(row.provider, (active.get(row.provider) ?? 0) + 1);
  }
  return [...active]
    .filter(([, count]) => count > MAX_ACTIVE_ROWS_PER_PROVIDER)
    .map(
      ([provider, count]) =>
        `${table}/${provider}: ${count} active rows exceed ${MAX_ACTIVE_ROWS_PER_PROVIDER}; decline or deprecate ${count - MAX_ACTIVE_ROWS_PER_PROVIDER}`,
    );
}

export function collectModelDriftTodoViolations(table: string, rows: RowLike[]): string[] {
  return rows
    .filter(
      (row) =>
        row.desc?.includes(MODEL_DRIFT_TODO) ||
        Object.values(row.i18n ?? {}).some((value) => value.includes(MODEL_DRIFT_TODO)),
    )
    .map((row) => `${table}/${row.provider}/${row.codename}: replace ${MODEL_DRIFT_TODO} descriptions`);
}

function renderStatement<T extends RowLike>(spec: TableSpec<T>): string {
  const values = rowsOf(spec)
    .map((m) => `  (${spec.tuple(m)})`)
    .join(",\n");
  return `INSERT INTO ${spec.table} (${spec.columns})\nVALUES\n${values}\n${spec.onConflict}`;
}

export function buildModelSeedStatements(utcDay?: string): string[] {
  return [
    renderStatement({ ...llmSpec, sections: getLlmCatalogSections(utcDay) }),
    renderStatement(imageSpec),
    renderStatement(videoSpec),
    renderStatement(embeddingSpec),
    renderStatement(decisionSpec),
    renderStatement(speechSpec),
    renderStatement(transcriptionSpec),
  ];
}

export async function seedModelsFromCatalog(client: SQL, utcDay?: string): Promise<void> {
  const violations = validateModels();
  if (violations.length > 0) {
    throw new Error(`Model catalog invariant violations:\n  - ${violations.join("\n  - ")}`);
  }
  const speechOwners = await client<Array<{ server_disc_id: string }>>`
    SELECT s.server_disc_id FROM servers s JOIN server_speech_configs c USING (server_id)
    WHERE c.speech_design_model_id IS NOT NULL OR c.speech_clone_model_id IS NOT NULL
      OR c.transcription_model_id IS NOT NULL
  `;
  for (const statement of buildModelSeedStatements(utcDay)) {
    await client.unsafe(statement);
  }
  invalidateTomoriStateCaches(speechOwners.map((row) => row.server_disc_id));
  const changed = await llmModelRepo.clearDeprecatedLlmReferences(client);
  await client`
    UPDATE server_natural_nudge_configs SET checker_decision_model_id = NULL
    WHERE checker_decision_model_id IN (SELECT decision_model_id FROM decision_models WHERE is_deprecated)
  `;
  const clearedDecisions = await client<Array<{ server_disc_id: string }>>`
    WITH cleared AS (
      UPDATE server_model_configs SET decision_model_id = NULL
      WHERE decision_model_id IN (SELECT decision_model_id FROM decision_models WHERE is_deprecated)
      RETURNING server_id
    ) SELECT servers.server_disc_id FROM cleared JOIN servers USING (server_id)
  `;
  invalidateTomoriStateCaches([...changed, ...clearedDecisions.map((row) => row.server_disc_id)]);
}
