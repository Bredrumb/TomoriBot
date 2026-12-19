import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import type { CustomEndpointRow } from "@/types/db/schema";
import { loadVoiceSampleById, saveZonosReference } from "@/utils/db/repositories/SpeechRepository";
import { readProviderErrorBody } from "@/utils/provider/providerErrorMetrics";
import { readBoundedResponse } from "@/utils/security/boundedResponse";
import { getEndpointRemotePolicy } from "@/utils/security/remoteUrlSecurity";
import { fetchUserRemoteUrl } from "@/utils/security/userRemoteFetch";
import { HostedSpeechError } from "@/utils/speech/hostedSpeech";
import { loadStoredVoiceSampleBuffer, readZonosReference } from "@/utils/storage/voiceSampleStorage";

export const ZONOS_PREPARATION_MS = 6 * 60_000;
const codesSchema = z
  .array(z.array(z.number().int().min(0).max(4095)).length(10))
  .min(1)
  .max(900);
const jobSchema = z.object({ job: z.string().regex(/^[a-f0-9]{64}$/) });

export async function resolveZonosReference(
  endpoint: CustomEndpointRow,
  apiKey: string,
  serverId: number,
  sampleId: number,
  signal: AbortSignal,
  onPreparation?: (active: boolean) => Promise<void>,
): Promise<number[][] | null> {
  signal.throwIfAborted();
  const sample = await loadVoiceSampleById(sampleId);
  if (!sample?.file_path || sample.server_id !== serverId) return null;
  const scope = createHash("sha256")
    .update(
      JSON.stringify([
        endpoint.connection_id,
        endpoint.endpoint_url,
        apiKey,
        endpoint.behavior?.zonos_model,
        "zonos-reference-v1",
      ]),
    )
    .digest("hex");
  const saved = await readZonosReference(sample.file_path, scope);
  if (saved) {
    try {
      const cached = codesSchema.safeParse(JSON.parse(saved.toString()));
      if (cached.success) return cached.data;
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
  }
  const root = `${endpoint.endpoint_url.replace(/\/+$/, "").replace(/\/v1$/i, "")}/tomori/zonos/v1/references`;
  async function request(url: string, init: RequestInit) {
    const callSignal = AbortSignal.any([signal, AbortSignal.timeout(25_000)]);
    const headers = new Headers(init.headers);
    if (apiKey) headers.set("Authorization", `Bearer ${apiKey}`);
    const response = await fetchUserRemoteUrl(
      url,
      { ...init, headers, signal: callSignal, redirect: "error", cache: "no-store" },
      getEndpointRemotePolicy(),
    );
    if (!response.ok) {
      const body = await readProviderErrorBody(response, apiKey, callSignal);
      throw new HostedSpeechError(
        "provider_error",
        response.status,
        body.replace(/[A-Za-z0-9+/=]{64,}/g, "[redacted]"),
      );
    }
    return { status: response.status, body: await readBoundedResponse(response, 64 * 1024, callSignal) };
  }
  try {
    await onPreparation?.(true);
    const audio = await loadStoredVoiceSampleBuffer(sample.file_path, signal);
    if (!audio?.length) return null;
    const submitted = await request(root, {
      method: "POST",
      headers: { "Content-Type": "audio/wav" },
      body: new Uint8Array(audio),
    });
    if (submitted.status !== 202) throw new Error("Unexpected Zonos preparation status");
    const { job } = jobSchema.parse(JSON.parse(submitted.body.toString()));
    for (;;) {
      const result = await request(`${root}/${job}`, { method: "GET" });
      if (result.status === 200) {
        const { codes } = z.object({ codes: codesSchema }).parse(JSON.parse(result.body.toString()));
        signal.throwIfAborted();
        return (await saveZonosReference(
          serverId,
          sampleId,
          sample.file_path,
          scope,
          Buffer.from(JSON.stringify(codes)),
        ))
          ? codes
          : null;
      }
      if (result.status !== 202) throw new Error("Unexpected Zonos preparation status");
      await delay(2000, undefined, { signal });
    }
  } finally {
    await onPreparation?.(false);
  }
}
