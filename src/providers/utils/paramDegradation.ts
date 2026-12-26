import { isDeepStrictEqual } from "node:util";
import { type ParameterChange, type ParameterScope, parameterMemory } from "@/utils/cache/rejectedParameterCache";

// Adapters must not retry degradation attempts once the first meaningful chunk is yielded because restarting
// mid-stream duplicates observed output.

const PARAM_DROP_PRIORITY = [
  "top_p",
  "top_k",
  "min_p",
  "frequency_penalty",
  "presence_penalty",
  "repetition_penalty",
  "logit_bias",
  "temperature",
  "max_tokens",
  "stop",
] as const;

const EXPLICIT_ONLY_PARAMS = new Set(["reasoning_effort", "think", "tool_stream", "chat_template_kwargs", "reasoning"]);

const REJECTABLE_PARAM_TOKENS = [
  ...PARAM_DROP_PRIORITY,
  "max_completion_tokens",
  "stop_sequences",
  "stopSequences",
  "topK",
  "topP",
  "frequencyPenalty",
  "presencePenalty",
  "stream_options",
  "max_context_length",
  "options",
  "cache_control",
] as const;

// Word-like keys require quotes when matching errors because bare 'options' in prose would otherwise drop Ollama's
// options.num_ctx and shrink context.
const QUOTED_ONLY_PARAM_TOKENS: ReadonlySet<string> = new Set(["options"]);

function errorNamesParam(errorMessage: string, param: string): boolean {
  if (param === "stop") return /\b(?:stop|stopSequences)\b/i.test(errorMessage);
  const pattern = QUOTED_ONLY_PARAM_TOKENS.has(param) ? `['"\`]${param}['"\`]` : `\\b${param}\\b`;
  return new RegExp(pattern, "i").test(errorMessage);
}

export interface DegradationAttempt {
  label: string;
  body: Record<string, unknown>;
}

export function areDegradationBodiesEqual(left: Record<string, unknown>, right: Record<string, unknown>): boolean {
  // Compare bodies without serialization because retry deduplication must not allocate copies of inline media.
  const leftKeys = Object.keys(left).filter((key) => left[key] !== undefined);
  const rightKeys = Object.keys(right).filter((key) => right[key] !== undefined);
  return (
    leftKeys.length === rightKeys.length &&
    leftKeys.every((key) => Object.hasOwn(right, key) && isDeepStrictEqual(left[key], right[key]))
  );
}

export type DegradableErrorKind =
  | "generic_400"
  | "parameter_rejection_400"
  | "no_endpoints_404"
  | "backend_incompatible_502"
  | "opaque_5xx"
  | "provider_specific";

export interface DegradableErrorInput {
  statusCode: number | null;
  message: string;
  param?: string;
  code?: string;
}

type ExtraDegradationClassifier = (error: DegradableErrorInput) => boolean;

export interface ClassifyDegradableErrorOptions extends DegradableErrorInput {
  extraClassifiers?: readonly ExtraDegradationClassifier[];
  // Intended only for router providers such as OpenRouter because their 502s often reflect backend rejection while
  // direct 502s mean outages.
  degradeOn502?: boolean;
  // Enabled for backends such as NVIDIA NIM vLLM V2 because they emit opaque 5xx mid-SSE on unsupported keys, while
  // generic gating keeps outages failing fast.
  degradeOnOpaque5xx?: boolean;
}

export interface BuildDegradationAttemptsOptions {
  mandatoryKeys: ReadonlySet<string>;
  // Only safe-to-drop adapter-injected keys belong here so they probe before samplers, while reply-shaping keys stay
  // in mandatoryKeys to prevent silent loss.
  priorityKeys?: readonly string[];
}

function cloneWithoutKeys(input: Record<string, unknown>, keysToRemove: readonly string[]): Record<string, unknown> {
  const cloned = { ...input };
  for (const key of keysToRemove) {
    delete cloned[key];
  }
  if (keysToRemove.includes("cache_control")) {
    if (Array.isArray(input.system)) cloned.system = stripCacheBlocks(input.system);
    if (Array.isArray(input.messages)) {
      cloned.messages = input.messages.map((message: Record<string, unknown>) =>
        Array.isArray(message.content) ? { ...message, content: stripCacheBlocks(message.content) } : message,
      );
    }
  }
  return cloned;
}

function stripCacheBlocks(blocks: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
  return blocks.map((block) => {
    const { cache_control: _cacheControl, ...rest } = block;
    return rest;
  });
}

function hasCacheControl(body: Record<string, unknown>): boolean {
  const hasBlocks = (blocks: unknown): boolean =>
    Array.isArray(blocks) && blocks.some((block: Record<string, unknown>) => "cache_control" in block);
  return (
    "cache_control" in body ||
    hasBlocks(body.system) ||
    (Array.isArray(body.messages) &&
      body.messages.some((message: Record<string, unknown>) => hasBlocks(message.content)))
  );
}

function isLikelyGenericErrorMessage(message: string): boolean {
  const normalized = message
    .trim()
    .toLowerCase()
    .replace(/[.!\s]+$/, "");
  return (
    normalized.length === 0 ||
    normalized === "error" ||
    normalized === "bad request" ||
    normalized === "request failed" ||
    normalized === "invalid request" ||
    // Xiaomi's backend, relayed through OpenRouter, rejects without naming a field.
    normalized === "invalid request. please check your input and try again" ||
    normalized === "internal server error" ||
    normalized === "internal error"
  );
}

function isParameterRejectionError(message: string): boolean {
  const normalized = message.toLowerCase();
  return (
    normalized.includes("invalid api parameter") ||
    normalized.includes("unsupported parameter") ||
    normalized.includes("unknown parameter") ||
    normalized.includes("parameter not supported") ||
    normalized.includes("parameters are not yet supported") ||
    /property ['"][^'"]+['"] is unsupported/.test(normalized)
  );
}

function hasParameter(body: Record<string, unknown>, key: string): boolean {
  return key === "cache_control" ? hasCacheControl(body) : Object.hasOwn(body, key) && body[key] !== undefined;
}

export function extractRejectedParams(errorMessage: string, requestBody: Record<string, unknown>): string[] {
  return REJECTABLE_PARAM_TOKENS.filter((key) => hasParameter(requestBody, key) && errorNamesParam(errorMessage, key));
}

export function errorMessageNamesRejectableParam(errorMessage: string): boolean {
  return REJECTABLE_PARAM_TOKENS.some((param) => errorNamesParam(errorMessage, param));
}

export function classifyDegradableError({
  statusCode,
  message,
  extraClassifiers = [],
  degradeOn502 = false,
  degradeOnOpaque5xx = false,
}: ClassifyDegradableErrorOptions): DegradableErrorKind | null {
  if (statusCode === 400 && isLikelyGenericErrorMessage(message)) {
    return "generic_400";
  }
  if (statusCode === 400 && (isParameterRejectionError(message) || errorNamesParam(message, "cache_control"))) {
    return "parameter_rejection_400";
  }
  if (statusCode === 404 && message.toLowerCase().includes("no endpoints found")) {
    return "no_endpoints_404";
  }
  if (statusCode === 502 && degradeOn502) {
    return "backend_incompatible_502";
  }
  if (degradeOnOpaque5xx && statusCode !== null && statusCode >= 500 && isLikelyGenericErrorMessage(message)) {
    return "opaque_5xx";
  }
  if (extraClassifiers.some((classifier) => classifier({ statusCode, message }))) {
    return "provider_specific";
  }
  return null;
}

function describeDegradableErrorKind(kind: DegradableErrorKind): string {
  switch (kind) {
    case "generic_400":
      return "generic HTTP 400";
    case "parameter_rejection_400":
      return "parameter rejection (400)";
    case "no_endpoints_404":
      return "no endpoints found (404)";
    case "backend_incompatible_502":
      return "backend incompatible with parameters (502)";
    case "opaque_5xx":
      return "an opaque server error with no diagnostic message (5xx)";
    case "provider_specific":
      return "provider-specific parameter rejection";
  }
}

function describeDegradationTrigger(kind: DegradableErrorKind | null, queuedImageStrip: boolean): string {
  if (kind) return describeDegradableErrorKind(kind);
  if (queuedImageStrip) return "a multimodal/image-input rejection";
  return "an error naming request parameters";
}

type RequestBody = Record<string, unknown>;

function readRejection(error: DegradableErrorInput): DegradableErrorInput {
  const first = error.message.trimStart()[0];
  if (first !== "{" && first !== "[") return error;
  try {
    const payload: unknown = JSON.parse(error.message);
    const parsed: unknown = Array.isArray(payload) && payload.length === 1 ? payload[0] : payload;
    if (!parsed || typeof parsed !== "object") return error;
    const detail = "error" in parsed ? parsed.error : parsed;
    if (!detail || typeof detail !== "object") return error;
    return {
      statusCode: error.statusCode,
      message: "message" in detail && typeof detail.message === "string" ? detail.message : error.message,
      param: "param" in detail && typeof detail.param === "string" ? detail.param : error.param,
      code: "code" in detail && typeof detail.code === "string" ? detail.code : error.code,
    };
  } catch {
    return error;
  }
}

function rejectedFields({ message, param, code }: DegradableErrorInput, body: RequestBody) {
  const named = message.match(
    /\b(?:unknown|unsupported|unrecognized) (?:parameter|field|name)\b\s*:?\s*['"`]?([\w.[\]]+)/i,
  );
  const unsupported = message.match(
    /\b(?:property\s+)?['"`]?([\w.]+)['"`]? (?:is (?:unsupported|not supported)|cannot be used with this model)\b/i,
  );
  const namedField = (named?.[1] || unsupported?.[1])?.replace(/\.$/, "");
  const field = param || namedField;
  const explicit =
    code === "unknown_parameter" ||
    code === "unsupported_parameter" ||
    (Boolean(namedField) && namedField === field) ||
    /\bsampling parameters are not yet supported\b/i.test(message) ||
    /\b(?:doesn't|does not) support (?:the )?stopSequences\b/i.test(message) ||
    /\bcache_control: Extra inputs are not permitted/i.test(message);
  const camelCaseField = field?.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());
  const names: string[] = field
    ? REJECTABLE_PARAM_TOKENS.filter(
        (key) =>
          (field === key || (key === "stop" && field === "stopSequences") || camelCaseField === key) &&
          hasParameter(body, key),
      )
    : extractRejectedParams(message, body);
  if (explicit && field && EXPLICIT_ONLY_PARAMS.has(field) && hasParameter(body, field)) names.push(field);
  return { names, explicit, field };
}

function hasTools(body: RequestBody): boolean {
  return Array.isArray(body.tools) && body.tools.length > 0;
}

function applyChanges(body: RequestBody, changes: ReadonlyMap<string, ParameterChange>): RequestBody {
  const removed = [...changes.keys()].filter((key) => changes.get(key) !== "disable_reasoning_with_tools");
  const result = cloneWithoutKeys(body, removed);
  if (changes.get("reasoning_effort") === "disable_reasoning_with_tools" && hasTools(body)) {
    result.reasoning_effort = "none";
  }
  if (changes.get("max_tokens") === "max_completion_tokens" && body.max_tokens !== undefined) {
    result.max_completion_tokens = body.max_tokens;
  }
  return result;
}

export function createParameterRecovery(body: RequestBody, scope: ParameterScope, mandatoryKeys: ReadonlySet<string>) {
  const memory = parameterMemory(scope);
  const pending = new Map<string, ParameterChange>();
  const initialBody = memory.changes ? applyChanges(body, memory.changes) : body;

  function retry(
    current: RequestBody,
    error: DegradableErrorInput,
    allowHeuristics = false,
  ): DegradationAttempt | null {
    const detail = readRejection(error);
    const { statusCode, message } = detail;
    if (statusCode !== null && statusCode !== 400 && statusCode !== 422 && statusCode !== 502) return null;
    const { names, explicit, field } = rejectedFields(detail, current);
    if (
      allowHeuristics &&
      scope.provider === "custom" &&
      (statusCode === 400 || statusCode === 422) &&
      hasParameter(current, "reasoning_effort") &&
      !mandatoryKeys.has("reasoning_effort") &&
      /\breasoning_effort['"`]?\s+must be one of\b/i.test(message)
    ) {
      return buildTargetedAttempt(current, ["reasoning_effort"]);
    }
    if (allowHeuristics && hasTools(current) && !mandatoryKeys.has("tools")) {
      if (
        scope.provider === "custom" &&
        (statusCode === 400 || statusCode === 422) &&
        current.reasoning_effort !== "none" &&
        /\bfunction tools with reasoning_effort are not supported\b/i.test(message)
      ) {
        pending.set("reasoning_effort", "disable_reasoning_with_tools");
        return { label: "targeted_disable_reasoning", body: { ...current, reasoning_effort: "none" } };
      }
      if ((explicit && field === "tools") || /\b(?:does not support tools|tools are not supported)\b/i.test(message)) {
        return buildTargetedAttempt(current, ["tools", ...("tool_stream" in current ? ["tool_stream"] : [])]);
      }
    }
    const rejected = names.filter(
      (key) => !mandatoryKeys.has(key) && (explicit || allowHeuristics || key === "cache_control"),
    );
    if (!rejected.length) return null;

    const attempt = buildTargetedAttempt(current, rejected);
    for (const key of rejected) {
      if (key === "max_completion_tokens") {
        pending.delete("max_tokens");
        if (explicit && memory.changes?.delete("max_tokens")) {
          attempt.body.max_tokens = current.max_completion_tokens;
          attempt.label = "retry_max_tokens";
        }
      } else if (key === "max_tokens" && /\buse\s+['"`]?max_completion_tokens\b/i.test(message)) {
        attempt.body.max_completion_tokens = current.max_tokens;
        attempt.label = "targeted_use_max_completion_tokens";
        if (explicit) pending.set(key, "max_completion_tokens");
      } else if (explicit) {
        pending.set(key, "omit");
      }
    }
    return attempt;
  }

  const commit = (accepted: RequestBody) => {
    if (
      pending.get("reasoning_effort") === "disable_reasoning_with_tools" &&
      (!hasTools(accepted) || accepted.reasoning_effort !== "none")
    ) {
      pending.delete("reasoning_effort");
    }
    memory.remember(pending);
  };
  return { initialBody, retry, commit };
}

export function formatSamplingParams(body: RequestBody): string {
  const fields = [
    "temperature",
    "top_p",
    "top_k",
    "frequency_penalty",
    "presence_penalty",
    "repetition_penalty",
    "min_p",
  ];
  return [
    ...fields.map((key) => `${key}: ${body[key] ?? "omitted"}`),
    `logit_bias: ${Object.keys(body.logit_bias ?? {}).length}`,
  ].join(", ");
}

export function buildDegradationAttempts(
  baseBody: Record<string, unknown>,
  { mandatoryKeys, priorityKeys = [] }: BuildDegradationAttemptsOptions,
): DegradationAttempt[] {
  const attempts: DegradationAttempt[] = [];
  const addAttempt = (label: string, body: Record<string, unknown>) => {
    if (attempts.some((attempt) => areDegradationBodiesEqual(attempt.body, body))) return;
    attempts.push({ label, body });
  };

  addAttempt("default", { ...baseBody });

  const probeBaseline = "stream_options" in baseBody ? cloneWithoutKeys(baseBody, ["stream_options"]) : { ...baseBody };
  addAttempt("no_stream_options", probeBaseline);
  if (hasCacheControl(probeBaseline)) {
    addAttempt("probe_drop_cache_control", cloneWithoutKeys(probeBaseline, ["cache_control"]));
  }

  // Probe adapter-injected priority keys before user samplers because the user never asked for them and reaching that
  // rung sooner cuts retries.
  const probeRank = (key: string): number => {
    const priorityIdx = priorityKeys.indexOf(key);
    if (priorityIdx !== -1) return priorityIdx;
    const standardIdx = PARAM_DROP_PRIORITY.indexOf(key as (typeof PARAM_DROP_PRIORITY)[number]);
    if (standardIdx !== -1) return priorityKeys.length + standardIdx;
    return priorityKeys.length + PARAM_DROP_PRIORITY.length;
  };

  const probeCandidateKeys = Object.keys(probeBaseline)
    .filter((key) => !mandatoryKeys.has(key) && key !== "tools" && key !== "max_completion_tokens")
    .sort((a, b) => probeRank(a) - probeRank(b));

  for (const key of probeCandidateKeys) {
    addAttempt(`probe_drop_${key}`, cloneWithoutKeys(probeBaseline, [key]));
  }

  const minimalBody: Record<string, unknown> = {};
  for (const key of [...mandatoryKeys, "tools", "max_completion_tokens"]) {
    if (key in probeBaseline) minimalBody[key] = probeBaseline[key];
  }
  addAttempt(
    "minimal_payload",
    hasCacheControl(minimalBody) ? cloneWithoutKeys(minimalBody, ["cache_control"]) : minimalBody,
  );

  return attempts;
}

export function createDegradationQueue(
  baseBody: RequestBody,
  options: BuildDegradationAttemptsOptions & ParameterScope,
) {
  const recovery = createParameterRecovery(baseBody, options, options.mandatoryKeys);
  const attempts: DegradationAttempt[] = [{ label: "default", body: recovery.initialBody }];
  const planRetry = (index: number, error: ClassifyDegradableErrorOptions) => {
    const current = attempts[index].body;
    const kind = classifyDegradableError(error);
    const targeted = recovery.retry(current, error, true);
    const imageStrip = !targeted && isMultimodalRejectionError(error.message) ? buildImageStripAttempt(current) : null;
    const next = targeted ?? imageStrip;
    if (next) {
      attempts.length = index + 1;
      if (attempts.some((attempt) => areDegradationBodiesEqual(attempt.body, next.body))) return null;
      attempts.push(next);
    } else {
      if (!kind) return null;
      if (index === attempts.length - 1) {
        for (const attempt of buildDegradationAttempts(current, options).slice(1)) {
          if (!attempts.some((queued) => areDegradationBodiesEqual(queued.body, attempt.body))) attempts.push(attempt);
        }
      }
    }
    if (index >= attempts.length - 1) return null;
    return { trigger: describeDegradationTrigger(kind, Boolean(imageStrip)) };
  };
  return { attempts, planRetry, commit: recovery.commit };
}

// Multimodal rejections are matched by message because vLLM without --enable-multimodal returns HTTP 500 and
// OpenAI-compatible backends vary their wording.
export function isMultimodalRejectionError(message: string): boolean {
  const normalized = message.toLowerCase();
  if (
    normalized.includes("multimodal") &&
    (normalized.includes("not enabled") ||
      normalized.includes("not supported") ||
      normalized.includes("--enable-multimodal"))
  ) {
    return true;
  }
  return (
    /\bmodel accepts text only\b/i.test(message) ||
    /does not support image/i.test(message) ||
    /image (?:input|content)s? (?:is|are) not supported/i.test(message) ||
    /vision is not (?:enabled|supported)/i.test(message)
  );
}

export function messagesContainImageBlocks(messages: readonly unknown[]): boolean {
  return messages.some((message) => {
    if (typeof message !== "object" || message === null) return false;
    const content = (message as Record<string, unknown>).content;
    return Array.isArray(content) && content.some(isImageContentBlock);
  });
}

// Image blocks are replaced with a text notice instead of silently filtered, so the model knows an image existed
// without hallucinating or ignoring it.
export function stripImageBlocksWithNotice(messages: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
  return messages.map((message) => {
    const content = message.content;
    if (!Array.isArray(content)) return message;

    let removedCount = 0;
    let noticeIndex = -1;
    const filteredContent: unknown[] = [];
    for (const block of content) {
      if (isImageContentBlock(block)) {
        if (noticeIndex === -1) noticeIndex = filteredContent.length;
        removedCount += 1;
        continue;
      }
      filteredContent.push(block);
    }
    if (removedCount === 0) return message;

    const countLabel = removedCount === 1 ? "An attached image was" : `${removedCount} attached images were`;
    filteredContent.splice(noticeIndex, 0, {
      type: "text",
      text: `[System: ${countLabel} removed because this endpoint rejected image input. Do not guess or claim to see the image contents.]`,
    });
    return { ...message, content: filteredContent };
  });
}

export function buildImageStripAttempt(currentBody: Record<string, unknown>): DegradationAttempt | null {
  const messages = currentBody.messages;
  if (!Array.isArray(messages) || !messagesContainImageBlocks(messages)) return null;
  return {
    label: "targeted_strip_images",
    body: { ...currentBody, messages: stripImageBlocksWithNotice(messages as Array<Record<string, unknown>>) },
  };
}

function isImageContentBlock(block: unknown): boolean {
  if (typeof block !== "object" || block === null) return false;
  const type = (block as Record<string, unknown>).type;
  return type === "image_url" || type === "image";
}

export function buildTargetedAttempt(
  currentBody: Record<string, unknown>,
  rejectedParams: readonly string[],
): DegradationAttempt {
  return {
    label: `targeted_drop_${rejectedParams.join("+")}`,
    body: cloneWithoutKeys(currentBody, rejectedParams),
  };
}
