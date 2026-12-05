import { z } from "zod";
import { createHash } from "node:crypto";
import {
  ELEVENLABS_API_BASE_URL,
  getElevenLabsTtsConfig,
  readElevenLabsErrorDetail,
  reportElevenLabsFailure,
} from "@/utils/audio/elevenLabsShared";
import { ElevenLabsCloneError } from "@/utils/audio/elevenLabsVoiceClone";
import { publishImportedElevenLabsSample } from "@/utils/db/repositories/SpeechRepository";
import { speechTargetFingerprint, type SpeechTargetResult } from "@/utils/provider/speechEndpointResolver";
import { readBoundedResponse, ResponseSizeError } from "@/utils/security/boundedResponse";
import {
  addVoiceSampleAudio,
  SPEECH_SAMPLE_MAX_MB,
  validateVoiceSampleUpload,
  type VoiceSampleAddResult,
} from "@/utils/speech/voiceSampleAddOperation";

type ElevenLabsTarget = Extract<SpeechTargetResult, { kind: "custom-endpoint" }>;

const opaqueId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const voiceIdentity = z.object({
  voice_id: opaqueId,
  category: z.string().nullish(),
  is_owner: z.boolean().nullish(),
  name: z.string().nullish(),
});
const voiceDetails = voiceIdentity.extend({
  samples: z
    .array(
      z.object({
        sample_id: opaqueId,
        file_name: z.string().nullish(),
        mime_type: z.string().nullish(),
        size_bytes: z.number().int().nonnegative().nullish(),
      }),
    )
    .nullish(),
});
const voiceList = z.object({
  voices: z.array(z.unknown()),
  has_more: z.boolean(),
  next_page_token: z.string().min(1).max(2048).nullish(),
});

const VOICE_METADATA_MAX_BYTES = 2 * 1024 * 1024;
const IMPORT_AUDIO_MAX_BYTES = SPEECH_SAMPLE_MAX_MB * 1024 * 1024;
// Ten pages cover the 660 published voice slots with room for workspace voices.
const MAX_CATALOG_PAGES = 10;

interface ElevenLabsImportChoice {
  voiceId: string;
  name: string;
  fingerprint: string;
}

async function request(apiKey: string, path: string, signal: AbortSignal): Promise<Response> {
  const response = await fetch(`${ELEVENLABS_API_BASE_URL}${path}`, {
    headers: { "xi-api-key": apiKey },
    redirect: "error",
    signal,
  });
  if (!response.ok) {
    throw new ElevenLabsCloneError(
      "request_failed",
      response.status,
      await readElevenLabsErrorDetail(response, apiKey),
    );
  }
  return response;
}

async function readMetadata(response: Response, signal: AbortSignal): Promise<unknown> {
  try {
    return JSON.parse(
      (await readBoundedResponse(response, VOICE_METADATA_MAX_BYTES, signal)).toString("utf8"),
    ) as unknown;
  } catch {
    throw new ElevenLabsCloneError("invalid_response", response.status);
  }
}

function ownedClone(voice: z.infer<typeof voiceIdentity>): boolean {
  return voice.category === "cloned" && voice.is_owner === true;
}

function reportImportFailure(target: ElevenLabsTarget, error: unknown): Promise<void> {
  return reportElevenLabsFailure(
    "voice-import",
    error instanceof ElevenLabsCloneError ? error : { errorKind: "request_failed" },
    { serverId: target.owner.ownerId },
  );
}

export async function loadElevenLabsImportChoices(target: ElevenLabsTarget): Promise<ElevenLabsImportChoice[] | null> {
  if (target.owner.kind !== "server" || !target.credential || !target.apiKey) return null;
  const signal = AbortSignal.timeout(getElevenLabsTtsConfig().timeoutMs);
  const choices = new Map<string, ElevenLabsImportChoice>();
  const query = new URLSearchParams({
    category: "cloned",
    page_size: "100",
    include_total_count: "false",
  });
  const credentialFingerprint = speechTargetFingerprint(target);
  try {
    for (let page = 0; page < MAX_CATALOG_PAGES; page++) {
      const response = await request(target.apiKey, `/v2/voices?${query}`, signal);
      const result = voiceList.safeParse(await readMetadata(response, signal));
      if (!result.success) throw new ElevenLabsCloneError("invalid_response", response.status);
      for (const raw of result.data.voices) {
        const voice = voiceIdentity.safeParse(raw);
        if (!voice.success || !ownedClone(voice.data)) continue;
        const { voice_id: voiceId, name } = voice.data;
        choices.set(voiceId, {
          voiceId,
          name: name && !name.includes(voiceId) ? name.trim().slice(0, 80) : "",
          fingerprint: createHash("sha256")
            .update(`${credentialFingerprint}:${voiceId}`)
            .digest("base64url")
            .slice(0, 8),
        });
      }
      if (!result.data.has_more || page === MAX_CATALOG_PAGES - 1) break;
      const next = result.data.next_page_token;
      if (!next || next === query.get("next_page_token"))
        throw new ElevenLabsCloneError("invalid_response", response.status);
      query.set("next_page_token", next);
    }
    return [...choices.values()].sort(
      (left, right) => left.name.localeCompare(right.name) || left.voiceId.localeCompare(right.voiceId),
    );
  } catch (error) {
    await reportImportFailure(target, error);
    return null;
  }
}

export async function importElevenLabsVoice(
  target: ElevenLabsTarget,
  choice: ElevenLabsImportChoice,
  sampleName: string,
): Promise<VoiceSampleAddResult> {
  if (target.owner.kind !== "server" || !target.credential || !target.apiKey) return { status: "write-failed" };
  const { owner, credential } = target;
  const signal = AbortSignal.timeout(getElevenLabsTtsConfig().timeoutMs);
  const voicePath = `/v1/voices/${encodeURIComponent(choice.voiceId)}`;
  const clips: { buffer: Buffer; contentType: string | null | undefined }[] = [];
  try {
    const response = await request(target.apiKey, voicePath, signal);
    const voice = voiceDetails.safeParse(await readMetadata(response, signal));
    if (!voice.success) throw new ElevenLabsCloneError("invalid_response", response.status);
    if (voice.data.voice_id !== choice.voiceId || !ownedClone(voice.data) || !voice.data.samples?.length) {
      return { status: "invalid-format" };
    }
    let remaining = IMPORT_AUDIO_MAX_BYTES;
    for (const sample of voice.data.samples) {
      if (remaining === 0 || (sample.size_bytes ?? 0) > remaining) return { status: "too-large" };
      const path = `${voicePath}/samples/${encodeURIComponent(sample.sample_id)}/audio`;
      const audio = await request(target.apiKey, path, signal);
      const contentType = sample.mime_type ?? audio.headers.get("content-type");
      const validation = validateVoiceSampleUpload({
        url: path,
        filename: sample.file_name,
        contentType,
        size: sample.size_bytes ?? 0,
      });
      if (validation !== "ok") {
        await audio.body?.cancel();
        return { status: validation };
      }
      const buffer = await readBoundedResponse(audio, remaining, signal);
      remaining -= buffer.length;
      clips.push({ buffer, contentType });
    }
  } catch (error) {
    if (error instanceof ResponseSizeError) return { status: "too-large" };
    await reportImportFailure(target, error);
    return { status: "download-failed" };
  }

  return addVoiceSampleAudio({ serverId: owner.ownerId, sampleName, refText: null, clips }, (sampleId, filePath) =>
    publishImportedElevenLabsSample(
      {
        owner,
        serverId: owner.ownerId,
        credentialId: credential.id,
        credentialRevision: credential.revision,
        sampleId,
      },
      filePath,
      choice.voiceId,
    ),
  );
}
