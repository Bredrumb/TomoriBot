import type { SQL } from "bun";
import { createElevenLabsVoice, deleteElevenLabsVoice, ElevenLabsCloneError } from "@/utils/audio/elevenLabsVoiceClone";
import { reportElevenLabsFailure } from "@/utils/audio/elevenLabsShared";
import { sql } from "@/utils/db/client";
import type { OpenRouterModelScope } from "@/utils/db/repositories/LlmModelRepository";
import * as speechRepo from "@/utils/db/repositories/SpeechRepository";
import { log } from "@/utils/misc/logger";
import type { ElevenLabsSpeechTarget } from "@/utils/provider/speechEndpointResolver";
import { withStoredCredentialRequestsInTransaction } from "@/utils/security/apiKeyRetention";
import { decryptApiKey } from "@/utils/security/crypto";
import { HOSTED_SPEECH_LIMITS } from "@/utils/speech/hostedSpeech";
import { loadStoredVoiceSampleBuffer } from "@/utils/storage/voiceSampleStorage";

export async function cleanupElevenLabsVoiceBindings(
  filter: Parameters<typeof speechRepo.loadRetiredElevenLabsBindings>[0],
  db: SQL = sql,
): Promise<void> {
  const pending = await speechRepo.loadRetiredElevenLabsBindings(filter, db);
  const signal = AbortSignal.timeout(HOSTED_SPEECH_LIMITS.cleanupTimeoutMs);
  for (const binding of pending) {
    try {
      if (binding.deleteOnRetire) {
        if (!binding.apiKey) continue;
        signal.throwIfAborted();
        const key = await decryptApiKey(binding.apiKey, binding.keyVersion);
        await deleteElevenLabsVoice(key, binding.voiceId, signal);
      }
      await speechRepo.deleteSpeechVoiceBinding(binding.id, db);
    } catch (error) {
      await reportElevenLabsFailure(
        "voice-delete",
        error instanceof ElevenLabsCloneError ? error : { errorKind: "request_failed" },
        { serverId: binding.serverId, userId: binding.userId },
      );
    }
  }
}

export async function cleanupElevenLabsCredentialBeforeChange(
  owner: OpenRouterModelScope,
  provider: string,
  nextCiphertext?: Buffer | null,
  db: SQL = sql,
): Promise<void> {
  try {
    if (db !== sql && owner.kind === "personal") {
      await db`SELECT 1 FROM users WHERE user_id = ${owner.ownerId} FOR UPDATE`;
    }
    const credential = await speechRepo.loadSpeechCredentialForCleanup(owner, provider, db, db !== sql);
    if (!credential || (nextCiphertext && credential.apiKey.equals(nextCiphertext))) return;
    await speechRepo.retireSpeechCredentialBindings(credential.credentialId, owner.kind, db);
    await cleanupElevenLabsVoiceBindings({ owner, credentialId: credential.credentialId }, db);
  } catch (error) {
    log.error("ElevenLabs credential cleanup failed", error, { metadata: { owner } });
  }
}

export async function resolveElevenLabsSampleVoice(
  target: ElevenLabsSpeechTarget,
  serverId: number,
  sampleId: number,
  signal?: AbortSignal,
) {
  const context = { serverId, userId: target.owner.kind === "personal" ? target.owner.ownerId : undefined };
  let createdVoiceId: string | undefined;
  try {
    signal?.throwIfAborted();
    const { binding, requiresVerification } = await speechRepo.getOrCreateElevenLabsSampleBinding(
      {
        owner: target.owner,
        credentialId: target.credentialId,
        credentialRevision: target.credentialRevision,
        serverId,
        sampleId,
      },
      // The fetch hook would record this key on another connection and wait forever on this transaction's credential lock.
      (sample, tx) =>
        withStoredCredentialRequestsInTransaction(target.apiKey, tx, async () => {
          await cleanupElevenLabsVoiceBindings({ owner: target.owner, credentialId: target.credentialId }, tx);
          const audio = await loadStoredVoiceSampleBuffer(sample.file_path, signal);
          if (!audio?.length) throw new speechRepo.VoiceSampleUnavailableError("Voice sample audio is missing");
          const created = await createElevenLabsVoice(target.apiKey, sample.name, audio, signal);
          createdVoiceId = created.voiceId;
          return created;
        }),
    );
    if (requiresVerification) {
      throw new ElevenLabsCloneError("elevenlabs_verification_required");
    }
    return binding;
  } catch (error) {
    if (createdVoiceId && !(error instanceof ElevenLabsCloneError)) {
      await deleteElevenLabsVoice(
        target.apiKey,
        createdVoiceId,
        AbortSignal.timeout(HOSTED_SPEECH_LIMITS.cleanupTimeoutMs),
      ).catch((failure: unknown) =>
        reportElevenLabsFailure(
          "voice-delete",
          failure instanceof ElevenLabsCloneError ? failure : { errorKind: "request_failed" },
          context,
        ),
      );
    }
    if (error instanceof speechRepo.SpeechBindingChangedError) throw error;
    const failure = error instanceof ElevenLabsCloneError ? error : new ElevenLabsCloneError("request_failed");
    await reportElevenLabsFailure("voice-create", failure, { ...context, cancelled: signal?.aborted });
    throw failure;
  }
}
