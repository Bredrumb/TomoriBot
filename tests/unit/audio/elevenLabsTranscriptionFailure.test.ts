import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { Collection, type Attachment, type Message } from "discord.js";
import { transcriptionModelSchema } from "@/types/db/schema";
import { transcribeMessageAudioAttachment } from "@/utils/audio/audioAttachmentTranscription";
import { log } from "@/utils/misc/logger";
import * as speechEndpointResolver from "@/utils/provider/speechEndpointResolver";
import * as safeDownloadModule from "@/utils/security/safeDownload";
import { stubGlobalFetch } from "../../helpers/fetchStub";

const SERVER_ID = 7;
const API_KEY = "synthetic-elevenlabs-transcription-key";

function scribe(codename: string) {
  return transcriptionModelSchema.parse({ transcription_model_id: 5, provider: "elevenlabs", codename });
}

function audioMessage(): Message {
  const attachment = {
    name: "voice.ogg",
    contentType: "audio/ogg",
    url: "https://cdn.discordapp.com/attachments/voice.ogg",
    size: 3,
  } as Attachment;
  return { id: "message_1", attachments: new Collection([["attachment_1", attachment]]) } as unknown as Message;
}

describe("ElevenLabs transcription failure reporting", () => {
  const spies: Array<{ mockRestore(): void }> = [];
  let resolver: ReturnType<typeof spyOn<typeof speechEndpointResolver, "resolveTranscriptionTargets">>;
  let errorSpy: ReturnType<typeof spyOn<typeof log, "error">>;
  let status = 200;
  let detail: Record<string, string>;

  beforeEach(() => {
    detail = { status: "synthetic_outage", message: `rejected ${API_KEY}` };
    resolver = spyOn(speechEndpointResolver, "resolveTranscriptionTargets").mockResolvedValue([
      {
        kind: "hosted-model",
        model: scribe("scribe_v3"),
        owner: { kind: "personal", ownerId: 11 },
        credentialId: 3,
        credentialRevision: 1,
        credentialProvider: "elevenlabs",
        apiKey: API_KEY,
      },
    ]);
    spies.push(
      resolver,
      spyOn(safeDownloadModule, "safeDownload").mockResolvedValue({ success: true, buffer: Buffer.from("ogg") }),
      spyOn(log, "warn").mockImplementation(() => undefined),
      stubGlobalFetch(() => Response.json({ detail }, { status })),
    );
    errorSpy = spyOn(log, "error").mockResolvedValue(undefined);
    spies.push(errorSpy);
  });

  afterEach(() => {
    for (const spy of spies.splice(0)) spy.mockRestore();
  });

  it("sends the selected Scribe model", async () => {
    for (const codename of ["scribe_v3", "scribe_v2"]) {
      const [target] = await resolver(SERVER_ID, null);
      if (!target || target.kind !== "hosted-model") throw new Error("Missing hosted transcription fixture");
      resolver.mockResolvedValue([{ ...target, model: scribe(codename) }]);
      const sentModels: Array<FormDataEntryValue | null> = [];
      spies.push(
        stubGlobalFetch((_input, init) => {
          sentModels.push((init?.body as FormData).get("model_id"));
          return Response.json({ text: "Transcript", model_id: codename });
        }),
      );
      const result = await transcribeMessageAudioAttachment(audioMessage(), SERVER_ID, null);
      expect(result.transcriptText).toBe("Transcript");
      expect(sentModels).toEqual([codename]);
    }
  });

  it("keeps a key ID pasted as the key out of error logs although ElevenLabs answers it with a 400", async () => {
    for (const [type, errorLogs] of [
      ["authentication_error", 0],
      ["validation_error", 1],
    ] as const) {
      status = 400;
      detail = { type, code: "invalid_api_key", message: "API key ID used as API key" };
      errorSpy.mockClear();
      await transcribeMessageAudioAttachment(audioMessage(), SERVER_ID, null);
      expect(errorSpy).toHaveBeenCalledTimes(errorLogs);
    }
  });

  it("tries the server after personal failure only when the resolver includes it", async () => {
    const [personal] = await resolver(SERVER_ID, 11);
    if (!personal) throw new Error("Missing personal transcription fixture");
    const server = { ...personal, owner: { kind: "server" as const, ownerId: SERVER_ID }, apiKey: "test-server-key" };
    const fallbackFetch = stubGlobalFetch((_input, init) =>
      new Headers(init?.headers).get("xi-api-key") === API_KEY
        ? Response.json({ detail }, { status: 503 })
        : Response.json({ text: "Server transcript" }),
    );
    spies.push(fallbackFetch);
    for (const enabled of [false, true]) {
      resolver.mockResolvedValue(enabled ? [personal, server] : [personal]);
      const result = await transcribeMessageAudioAttachment(audioMessage(), SERVER_ID, 11);
      expect(result.transcriptText).toBe(enabled ? "Server transcript" : null);
    }
    expect(errorSpy.mock.calls.at(-1)?.[2]?.userId).toBe(11);
  });

  it("logs a provider outage with its body and keeps a rejected key out of error logs", async () => {
    for (const nextStatus of [500, 401]) {
      status = nextStatus;
      errorSpy.mockClear();
      const result = await transcribeMessageAudioAttachment(audioMessage(), SERVER_ID, null);
      expect(result.failureReason).toBe("stt_failed");
      expect(errorSpy).toHaveBeenCalledTimes(nextStatus === 500 ? 1 : 0);
      if (nextStatus !== 500) continue;
      const [message, , context] = errorSpy.mock.calls[0];
      expect(message).toContain("HTTP 500");
      expect(message).toContain("synthetic_outage");
      expect(message).not.toContain(API_KEY);
      expect(context?.serverId).toBe(SERVER_ID);
      expect(context?.metadata).toMatchObject({ operation: "transcription", providerStatus: 500 });
    }
  });
});
