import { z } from "zod";
import type { CustomEndpointRow } from "@/types/db/schema";
import type { StreamEvent, TranscriptionProtocol } from "@/utils/audio/transcriptionStream";
import { getOpenAITranscriptionModel } from "@/utils/provider/customProviderUtils";
import { getEndpointRemotePolicy, validateRemoteUrl } from "@/utils/security/remoteUrlSecurity";
import { createPinnedFetchRequest } from "@/utils/security/userRemoteFetch";

const TRANSCRIPTION_ITEM_EVENT_PREFIX = "conversation.item.";
const eventType = z.object({ type: z.string() });
const sessionUpdated = z.object({ session: z.object({ type: z.literal("transcription") }) });
const item = z.object({ item_id: z.string().min(1) });
const completed = item.extend({ transcript: z.string() });
const providerError = z.object({
  error: z.object({ type: z.string(), code: z.string().nullish(), message: z.string() }),
});

function read(message: Record<string, unknown>): StreamEvent | undefined {
  const { type } = eventType.parse(message);
  switch (type) {
    case "session.updated":
      sessionUpdated.parse(message);
      return { type: "ready" };
    case "input_audio_buffer.committed":
      return { type: "committed", itemId: item.parse(message).item_id };
    case `${TRANSCRIPTION_ITEM_EVENT_PREFIX}input_audio_transcription.completed`: {
      const { item_id, transcript } = completed.parse(message);
      return { type: "final", itemId: item_id, result: { transcriptText: transcript.trim() } };
    }
    case "error":
    case `${TRANSCRIPTION_ITEM_EVENT_PREFIX}input_audio_transcription.failed`: {
      const { error } = providerError.parse(message);
      return {
        type: "failure",
        failure: {
          detail: JSON.stringify(error),
          expected:
            ["invalid_request_error", "rate_limit_error", "authentication_error", "permission_error"].includes(
              error.type,
            ) || ["rate_limit_exceeded", "insufficient_quota"].includes(error.code ?? ""),
        },
      };
    }
  }
}

export function createOpenAIRealtimeProtocol(endpoint: CustomEndpointRow, apiKey: string): TranscriptionProtocol {
  const model = getOpenAITranscriptionModel(endpoint);
  const language = endpoint.extra_config.language as string | undefined;
  return {
    sampleRate: 24_000,
    usesItemIds: true,
    request: async () => {
      const url = new URL(endpoint.endpoint_url);
      const base = url.pathname.replace(/\/+$/, "");
      url.pathname = `${base}${/\/v1$/i.test(base) ? "" : "/v1"}/realtime`;
      url.search = "?intent=transcription";
      if (url.username || url.password) throw new Error("Realtime endpoint URL contains credentials");
      const validation = await validateRemoteUrl(url.toString(), getEndpointRemotePolicy());
      if (!validation.valid) throw new Error(validation.details ?? "Realtime endpoint URL rejected");
      const address = validation.resolvedAddresses?.[0];
      if (!address) throw new Error("Realtime endpoint has no validated address");
      const headers: Record<string, string> = {};
      if (endpoint.requires_auth && apiKey) headers.Authorization = `Bearer ${apiKey}`;
      const pinned = createPinnedFetchRequest(url, { headers }, address);
      pinned.url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      return {
        url: pinned.url,
        options: {
          headers: Object.fromEntries(new Headers(pinned.init.headers)),
          tls: url.protocol === "https:" ? { serverName: url.hostname } : undefined,
        },
      };
    },
    setup: {
      type: "session.update",
      session: {
        type: "transcription",
        audio: {
          input: {
            format: { type: "audio/pcm", rate: 24_000 },
            transcription: { model, ...(language ? { language } : {}) },
            turn_detection: null,
          },
        },
      },
    },
    audio: (pcm, commit) => {
      const messages: object[] = [];
      if (pcm.length) messages.push({ type: "input_audio_buffer.append", audio: pcm.toString("base64") });
      if (commit) messages.push({ type: "input_audio_buffer.commit" });
      return messages;
    },
    read,
  };
}
