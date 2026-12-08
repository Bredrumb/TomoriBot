import { z } from "zod";
import {
  ELEVENLABS_API_BASE_URL,
  elevenLabsErrorCode,
  getElevenLabsTtsConfig,
  readElevenLabsErrorDetail,
} from "@/utils/audio/elevenLabsShared";
import { readBoundedResponse } from "@/utils/security/boundedResponse";

export type ElevenLabsCloneErrorKind =
  | "elevenlabs_clone_plan_required"
  | "elevenlabs_voice_slots_full"
  | "elevenlabs_verification_required"
  | "request_failed"
  | "invalid_response";

export class ElevenLabsCloneError extends Error {
  constructor(
    readonly errorKind: ElevenLabsCloneErrorKind,
    readonly statusCode?: number,
    readonly providerDetail?: string,
  ) {
    super(errorKind);
  }
}

const cloneResponse = z.object({
  voice_id: z.string().min(1).max(128),
  requires_verification: z.boolean(),
});

export async function createElevenLabsVoice(
  apiKey: string,
  name: string,
  audio: Buffer,
  abortSignal?: AbortSignal,
): Promise<{ voiceId: string; requiresVerification: boolean }> {
  const body = new FormData();
  body.set("name", name);
  body.append("files", new Blob([new Uint8Array(audio)], { type: "audio/wav" }), "sample.wav");
  const timeout = AbortSignal.timeout(getElevenLabsTtsConfig().timeoutMs);
  const signal = abortSignal ? AbortSignal.any([abortSignal, timeout]) : timeout;
  const response = await fetch(`${ELEVENLABS_API_BASE_URL}/v1/voices/add`, {
    method: "POST",
    redirect: "error",
    headers: { "xi-api-key": apiKey },
    body,
    signal,
  });
  if (!response.ok) {
    const detail = await readElevenLabsErrorDetail(response, apiKey);
    const code = elevenLabsErrorCode(detail);
    const kind =
      code === "voice_limit_reached" || code === "voice_slots_limit_reached" || code === "max_voices_reached"
        ? "elevenlabs_voice_slots_full"
        : response.status === 402 ||
            code === "subscription_required" ||
            code === "paid_plan_required" ||
            code === "can_not_use_instant_voice_cloning"
          ? "elevenlabs_clone_plan_required"
          : "request_failed";
    throw new ElevenLabsCloneError(kind, response.status, detail);
  }
  const result = await readBoundedResponse(response, 64 * 1024, signal)
    .then((buffer) => cloneResponse.safeParse(JSON.parse(buffer.toString("utf8"))))
    .catch(() => null);
  if (!result?.success) throw new ElevenLabsCloneError("invalid_response", response.status);
  return { voiceId: result.data.voice_id, requiresVerification: result.data.requires_verification };
}

export async function deleteElevenLabsVoice(apiKey: string, voiceId: string, signal: AbortSignal): Promise<void> {
  const response = await fetch(`${ELEVENLABS_API_BASE_URL}/v1/voices/${encodeURIComponent(voiceId)}`, {
    method: "DELETE",
    redirect: "error",
    headers: { "xi-api-key": apiKey },
    signal,
  });
  if (response.ok || response.status === 404) {
    await response.body?.cancel();
    return;
  }
  throw new ElevenLabsCloneError("request_failed", response.status, await readElevenLabsErrorDetail(response, apiKey));
}

const ELEVENLABS_VOICE_ERROR_KEYS = {
  voice_not_found: "commands.generate.voice-message.elevenlabs_voice_not_found",
  elevenlabs_clone_plan_required: "commands.generate.voice-message.elevenlabs_clone_plan_required",
  elevenlabs_voice_plan_required: "commands.generate.voice-message.elevenlabs_voice_plan_required",
  elevenlabs_voice_slots_full: "commands.generate.voice-message.elevenlabs_voice_slots_full",
  elevenlabs_verification_required: "commands.generate.voice-message.elevenlabs_verification_required",
} as const;

export type ElevenLabsVoiceFailure = keyof typeof ELEVENLABS_VOICE_ERROR_KEYS;

export function isElevenLabsVoiceFailure(kind: string | undefined): kind is ElevenLabsVoiceFailure {
  return kind !== undefined && Object.hasOwn(ELEVENLABS_VOICE_ERROR_KEYS, kind);
}

export function elevenLabsVoiceErrorKey(kind: ElevenLabsVoiceFailure): string {
  return ELEVENLABS_VOICE_ERROR_KEYS[kind];
}
