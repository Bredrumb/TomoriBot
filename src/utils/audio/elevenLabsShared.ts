import { reportProviderFailure } from "@/utils/provider/providerErrorMetrics";
import { readBoundedResponse } from "@/utils/security/boundedResponse";
import { speechErrorBody } from "@/utils/speech/hostedSpeech";
import { stripTtsUnsupportedEmojiAttempts } from "@/utils/text/emojiHelper";

const DEFAULT_STT_TIMEOUT_MS = 20_000;
const DEFAULT_STT_MAX_SIZE_MB = 20;
const DEFAULT_STT_MAX_TRANSCRIPT_CHARS = 1_500;

// Speaks an ElevenLabs-only voice while another provider holds the Clone slot and the credential has no stored model.
export const DEFAULT_TTS_MODEL_ID = "eleven_v4";
const DEFAULT_TTS_TIMEOUT_MS = 20_000;
const DEFAULT_TTS_MAX_CHARS = 2_000;
const DEFAULT_TTS_OUTPUT_FORMAT = "mp3_44100_128";

export const ELEVENLABS_SERVICE_NAME = "elevenlabs";
export const ELEVENLABS_API_BASE_URL = "https://api.elevenlabs.io";
const ELEVENLABS_ERROR_BODY_BYTES = 64 * 1024;
const DISCORD_MESSAGE_MAX_CHARS = 2_000;

// Statuses 401, 402, 403, and 429 indicate key-owner issues (invalid key, permission, quota, or rate limit), so they
// log as expected refusals.
const EXPECTED_ELEVENLABS_STATUSES = new Set([401, 402, 403, 429]);
// ElevenLabs returns HTTP 400 instead of 401 when a key ID is pasted in place of an API key, so auth errors also
// match the response body.
const ELEVENLABS_AUTH_ERROR_BODY = /"type"\s*:\s*"authentication_error"/;

interface ElevenLabsFailure {
  errorKind?: string;
  statusCode?: number;
  details?: string;
  providerDetail?: string;
}

function isExpectedElevenLabsFailure({ errorKind, statusCode, providerDetail }: ElevenLabsFailure): boolean {
  if (errorKind === "invalid_response") return false;
  if (errorKind !== "request_failed") return true;
  if (statusCode === undefined) return false;
  return EXPECTED_ELEVENLABS_STATUSES.has(statusCode) || ELEVENLABS_AUTH_ERROR_BODY.test(providerDetail ?? "");
}

export function elevenLabsErrorCode(detail: string): string | undefined {
  try {
    const payload = JSON.parse(detail.slice(detail.indexOf(": ") + 2)) as {
      detail?: { code?: unknown; status?: unknown };
    } | null;
    const code = payload?.detail?.code;
    const status = payload?.detail?.status;
    return typeof code === "string" ? code : typeof status === "string" ? status : undefined;
  } catch {
    return undefined;
  }
}

export function elevenLabsFailureDetail(failure: ElevenLabsFailure): string | undefined {
  return failure.providerDetail ?? (failure.errorKind === "request_failed" ? failure.details : undefined);
}

export async function reportElevenLabsFailure(
  operation:
    | "voice-synthesis"
    | "transcription"
    | "voice-catalog"
    | "key-validation"
    | "voice-create"
    | "voice-delete"
    | "voice-import",
  failure: ElevenLabsFailure,
  context: { serverId?: number | null; userId?: number | null; cancelled?: boolean } = {},
): Promise<void> {
  await reportProviderFailure({
    summary: "ElevenLabs request failed",
    errorType: "ElevenLabsOperationFailed",
    error: undefined,
    expected: !!context.cancelled || isExpectedElevenLabsFailure(failure),
    detail: elevenLabsFailureDetail(failure) ?? failure.details,
    serverId: context.serverId,
    userId: context.userId,
    dimensions: {
      operation,
      provider: ELEVENLABS_SERVICE_NAME,
      errorKind: failure.errorKind ?? "unknown",
      ...(failure.statusCode !== undefined ? { providerStatus: failure.statusCode } : {}),
    },
  });
}

// Error detail scrubs the request API key from ElevenLabs' status and body so operator logs never leak credentials.
export async function readElevenLabsErrorDetail(
  response: Response,
  apiKey: string,
  signal?: AbortSignal,
): Promise<string> {
  const body = await readBoundedResponse(response, ELEVENLABS_ERROR_BODY_BYTES, signal).then(
    (buffer) => speechErrorBody(buffer.toString("utf8"), apiKey),
    () => "",
  );
  return body ? `HTTP ${response.status}: ${body}` : `HTTP ${response.status}`;
}

function parseNumberEnv(
  value: string | undefined,
  fallback: number,
  options?: {
    min?: number;
  },
): number {
  const parsed = Number.parseInt(value ?? "", 10);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }

  if (options?.min !== undefined && parsed < options.min) {
    return fallback;
  }

  return parsed;
}

function isTruthyEnv(value: string | undefined): boolean {
  return ["1", "true", "yes", "on"].includes((value ?? "").trim().toLowerCase());
}

export function getElevenLabsSttConfig(): {
  timeoutMs: number;
  maxSizeMb: number;
  maxTranscriptChars: number;
} {
  return {
    timeoutMs: parseNumberEnv(process.env.ELEVENLABS_STT_TIMEOUT_MS, DEFAULT_STT_TIMEOUT_MS, { min: 1_000 }),
    maxSizeMb: parseNumberEnv(process.env.ELEVENLABS_STT_MAX_SIZE_MB, DEFAULT_STT_MAX_SIZE_MB, { min: 1 }),
    maxTranscriptChars: parseNumberEnv(
      process.env.ELEVENLABS_STT_MAX_TRANSCRIPT_CHARS,
      DEFAULT_STT_MAX_TRANSCRIPT_CHARS,
      { min: 50 },
    ),
  };
}

export function getElevenLabsTtsConfig(): {
  timeoutMs: number;
  maxChars: number;
  outputFormat: string;
  stripUnsupportedTags: boolean;
} {
  return {
    timeoutMs: parseNumberEnv(process.env.ELEVENLABS_TTS_TIMEOUT_MS, DEFAULT_TTS_TIMEOUT_MS, { min: 1_000 }),
    maxChars: parseNumberEnv(process.env.ELEVENLABS_TTS_MAX_CHARS, DEFAULT_TTS_MAX_CHARS, { min: 50 }),
    outputFormat: (process.env.ELEVENLABS_TTS_OUTPUT_FORMAT ?? DEFAULT_TTS_OUTPUT_FORMAT).trim(),
    stripUnsupportedTags: isTruthyEnv(process.env.ELEVENLABS_TTS_STRIP_UNSUPPORTED_TAGS),
  };
}

function clampTextLength(text: string, maxChars: number): string {
  if (text.length <= maxChars) {
    return text;
  }

  return text.slice(0, maxChars).trimEnd();
}

export function normalizeTranscriptText(text: string, maxChars: number): string {
  const normalized = text
    .replace(/\r\n/g, "\n")
    .replace(/[^\S\n]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return clampTextLength(normalized, maxChars);
}

// Maintained by hand from ElevenLabs' model docs: v3 and later perform [tag] cues, while older models read them aloud.
const ELEVENLABS_SCRIPT_MARKUP: ReadonlyMap<string, "plain" | "bracket-tags"> = new Map([
  ["eleven_v4", "bracket-tags"],
  ["eleven_v4_turbo", "bracket-tags"],
  ["eleven_v3", "bracket-tags"],
  ["eleven_multilingual_v2", "plain"],
]);

export function elevenLabsScriptMarkup(codename: string): "plain" | "bracket-tags" {
  return ELEVENLABS_SCRIPT_MARKUP.get(codename) ?? "plain";
}

const VALID_EXPRESSION_TAG_REGEX = /\[([A-Za-z][A-Za-z0-9 _-]{0,30})\]/g;
const ANY_BRACKET_TAG_REGEX = /\[([^\]\r\n]{1,40})\]/g;

export function stripElevenLabsExpressionTags(text: string): string {
  return text
    .replace(VALID_EXPRESSION_TAG_REGEX, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[^\S\n]+/g, " ")
    .trim();
}

function normalizeTaggedScript(script: string, stripUnsupportedTags: boolean): string {
  const normalized = script.replace(/\r\n/g, "\n").trim();
  if (!stripUnsupportedTags) {
    return normalized;
  }

  return normalized.replace(ANY_BRACKET_TAG_REGEX, (_match, rawTag: string) => {
    const tag = rawTag.trim();
    return /^[A-Za-z][A-Za-z0-9 _-]{0,30}$/.test(tag) ? `[${tag}]` : "";
  });
}

export function sanitizeElevenLabsTaggedScript(
  script: string,
  maxChars: number,
  stripUnsupportedTags: boolean,
  scriptMarkup: "plain" | "bracket-tags",
): {
  rawScript: string;
  captionText: string;
} {
  const normalizedScript = clampTextLength(
    stripTtsUnsupportedEmojiAttempts(normalizeTaggedScript(script, stripUnsupportedTags), {
      preserveUnicodeEmojis: false,
    }),
    maxChars,
  );
  const captionText = clampTextLength(stripElevenLabsExpressionTags(normalizedScript), DISCORD_MESSAGE_MAX_CHARS);

  return {
    rawScript: scriptMarkup === "plain" ? stripElevenLabsExpressionTags(normalizedScript) : normalizedScript,
    captionText,
  };
}
