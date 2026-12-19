import { expect, spyOn, test } from "bun:test";
import { humanizerSettingsFromDegree } from "@/constants/humanizer";
import { CustomStreamAdapter, type CustomStreamConfig } from "@/providers/custom/customStreamAdapter";
import type { StreamContext } from "@/types/stream/interfaces";
import { buildStreamContext } from "@/utils/provider/streamContext";
import * as remote from "@/utils/security/userRemoteFetch";
import { createLlmRow, createPersona, createSpokenTurn } from "../../helpers/fixtures";

test("cancelling a spoken KoboldCpp stream aborts the keyed server request", async () => {
  const source = new AbortController();
  const endpoint = "http://127.0.0.1:5001";
  const model = "fixture-chat";
  const apiKey = "fixture-key";
  const generation = Promise.withResolvers<{ genkey: string; signal: AbortSignal | null | undefined }>();
  const streamAbort = spyOn(remote, "fetchUserRemoteUrl").mockImplementation(async (input, init) => {
    if (String(input) === `${endpoint}/api/extra/version`) return Response.json({ result: "KoboldCpp" });
    if (String(input) === `${endpoint}/v1/chat/completions`) {
      const body = JSON.parse(String(init?.body)) as { genkey: string };
      generation.resolve({ genkey: body.genkey, signal: init?.signal });
      return await new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason), { once: true });
      });
    }
    if (String(input) === `${endpoint}/api/extra/abort`) return Response.json({ success: "true", done: "true" });
    throw new Error("Unexpected provider request");
  });
  const context = buildStreamContext({
    channel: { id: "123456789012345678" } as StreamContext["channel"],
    client: {} as StreamContext["client"],
    tomoriState: createPersona({ llm: createLlmRow({ llm_provider: "custom", llm_codename: model }) }),
    contextItems: [{ role: "user", parts: [{ type: "text", text: "Did you find the lantern?" }] }],
    currentTurnModelParts: [],
    provider: "custom",
    streamingContext: {
      disableYouTubeProcessing: true,
      spokenTurn: createSpokenTurn(),
      abortSignal: source.signal,
    },
  });
  const config: CustomStreamConfig = {
    endpointUrl: `${endpoint}/v1`,
    apiKey,
    model,
    temperature: 0.7,
    maxMessageLength: 2000,
    flushBufferSize: 1000,
    flushBufferSizeCodeBlock: 15000,
    inactivityTimeoutMs: 5000,
    baseTypeSpeedMsPerChar: 0,
    maxTypingTimeMs: 0,
    minVisibleTypingDurationMs: 0,
    humanizer: humanizerSettingsFromDegree(0),
    emojiUsageEnabled: false,
  };
  try {
    const adapter = new CustomStreamAdapter();
    const run = (async () => {
      for await (const chunk of adapter.startStream(config, context)) adapter.processChunk(chunk);
    })();
    const { genkey, signal } = await generation.promise;
    expect(genkey).toBeTruthy();
    source.abort();
    await run;
    const abort = streamAbort.mock.calls.find(([input]) => String(input) === `${endpoint}/api/extra/abort`);
    expect(abort?.[1]).toMatchObject({
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ genkey }),
    });
    expect(signal?.aborted).toBe(true);
    expect(abort?.[1]?.signal?.aborted).toBe(false);
  } finally {
    source.abort();
    streamAbort.mockRestore();
  }
});
