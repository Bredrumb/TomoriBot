import { afterEach, describe, expect, it, mock } from "bun:test";
import type { CustomEndpointRow } from "@/types/db/schema";
import * as realUserRemoteFetch from "@/utils/security/userRemoteFetch";
import { synthesizeSpeechViaTtsCloneBuffer } from "@/providers/custom/styles/ttsCloningAdapter";
import { synthesizeSpeechViaTtsVoiceDesign } from "@/providers/custom/styles/ttsVoiceDesignAdapter";
import { streamBoundedResponse } from "@/utils/security/boundedResponse";
import type { SpeechAudioConsumer } from "@/utils/speech/speechAudioResponse";
import { createSpeechWav } from "../../helpers/speechAudio";
import { createScopedModuleMocker } from "../../helpers/mockSurface";

let requestBody: Record<string, unknown> | null = null;
const expectedWav = createSpeechWav();
const breezePcmHeaders = { "content-type": "audio/pcm", "x-sample-rate": "24000", "x-sample-format": "s16le" };
const breezeRequests: { url: string; body: FormData }[] = [];
const breezeReplies: (() => Response)[] = [];
const fetchMock = mock(async (input: unknown, init?: RequestInit) => {
  if (init?.signal?.aborted) {
    throw new DOMException("The operation was aborted.", "AbortError");
  }
  if (init?.body instanceof FormData) {
    breezeRequests.push({ url: String(input), body: init.body });
    const reply = breezeReplies.shift();
    if (reply) return reply();
    return new Response(new Uint8Array(expectedWav.subarray(44)), {
      headers: breezePcmHeaders,
    });
  }
  requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
  return new Response(Buffer.from("audio"), { headers: { "content-type": "audio/wav" } });
});

const scopedMock = createScopedModuleMocker(mock, {
  "@/utils/security/userRemoteFetch": realUserRemoteFetch,
});

scopedMock.module("@/utils/security/userRemoteFetch", () => ({
  ...realUserRemoteFetch,
  fetchUserRemoteUrl: fetchMock,
}));

const COSYVOICE3_ENDPOINT = {
  label: "CosyVoice 3",
  api_style: "tts-clone",
  endpoint_url: "https://cosyvoice.example.test",
  extra_config: {
    script_markup: "plain",
    supports_instruct: true,
  },
} as unknown as CustomEndpointRow;

describe("Breeze speech transport", () => {
  const endpoint = { ...COSYVOICE3_ENDPOINT, api_style: "breeze-tts-2" as const };
  const busy = () => Response.json({ error: "busy" }, { status: 409 });
  const designRequest = { endpoint, script: "Hello", designPrompt: "A soft voice", apiKey: "" };

  afterEach(() => {
    breezeReplies.length = 0;
  });

  it("converts vocal cues, uploads WAV and transcript, and packages the returned PCM", async () => {
    const result = await synthesizeSpeechViaTtsCloneBuffer({
      endpoint,
      refAudio: expectedWav,
      refText: "Reference words",
      script: "[laughs] Hello there. [嘆氣] (Please wait.)",
      voiceInstructions: "Speak softly.",
      apiKey: "",
    });

    const sent = breezeRequests.at(-1);
    expect(sent?.url).toBe("https://cosyvoice.example.test/v1/audio/speech");
    expect(sent?.body.get("text")).toBe("(laugh) Hello there. [叹气] (Please wait.)");
    expect(sent?.body.get("instruction")).toBe("Speak softly.");
    expect(sent?.body.get("ref_text")).toBe("Reference words");
    expect(Number(sent?.body.get("cfg_scale"))).toBeGreaterThan(1);
    const sample = sent?.body.get("ref_audio");
    expect(sample).toBeInstanceOf(Blob);
    if (!(sample instanceof Blob)) throw new Error("Missing reference audio");
    expect(Buffer.from(await sample.arrayBuffer()).equals(expectedWav)).toBe(true);
    expect(result).toMatchObject({ success: true, contentType: "audio/wav", extension: "wav" });
    expect(result.audioBuffer).toEqual(expectedWav);
    expect(result.cleanedCaptionText).toBe("Hello there. (Please wait.)");
  });

  it("sends a design instruction without cloning and rejects missing clone transcripts before requesting audio", async () => {
    expect(
      await synthesizeSpeechViaTtsVoiceDesign({ endpoint, script: "Hello", designPrompt: "A soft voice", apiKey: "" }),
    ).toMatchObject({ success: true });
    const sent = breezeRequests.at(-1)?.body;
    expect(sent?.get("instruction")).toBe("A soft voice");
    expect(sent?.has("ref_audio")).toBe(false);
    expect(sent?.has("cfg_scale")).toBe(false);

    const requests = fetchMock.mock.calls.length;
    expect(
      await synthesizeSpeechViaTtsCloneBuffer({
        endpoint,
        refAudio: expectedWav,
        refText: " ",
        script: "Hello",
        apiKey: "",
      }),
    ).toMatchObject({ success: false, errorKind: "reference_transcript_required" });
    expect(fetchMock.mock.calls).toHaveLength(requests);
  });

  it.each(["clone", "design"] as const)("hands %s PCM to the call consumer before the stream ends", async (mode) => {
    const firstRead = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    const pcm = expectedWav.subarray(44);
    breezeReplies.push(
      () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new Uint8Array(pcm.subarray(0, 3)));
            },
            async pull(controller) {
              firstRead.resolve();
              await finish.promise;
              controller.enqueue(new Uint8Array(pcm.subarray(3)));
              controller.close();
            },
          }),
          { headers: breezePcmHeaders },
        ),
    );
    const chunks: Uint8Array[] = [];
    const consumeAudio = mock<SpeechAudioConsumer>(async (response, _format, maxBytes, signal) => {
      for await (const chunk of streamBoundedResponse(response, maxBytes, signal)) chunks.push(chunk);
    });
    const request = { ...designRequest, consumeAudio };
    const pending =
      mode === "clone"
        ? synthesizeSpeechViaTtsCloneBuffer({ ...request, refAudio: expectedWav, refText: "Reference words" })
        : synthesizeSpeechViaTtsVoiceDesign(request);

    try {
      await Promise.race([firstRead.promise, pending]);
      expect(consumeAudio.mock.calls[0]?.[1]).toEqual({ codec: "pcm16", sampleRate: 24_000 });
    } finally {
      finish.resolve();
      await pending;
    }
    const result = await pending;
    expect(result.success).toBe(true);
    expect(result.audioBuffer).toBeUndefined();
    expect(Buffer.concat(chunks).equals(pcm)).toBe(true);
  });

  it("ends call synthesis when Breeze stays busy past the two short retries", async () => {
    breezeReplies.push(busy, busy, busy);
    const consumeAudio = mock<SpeechAudioConsumer>();
    const result = await synthesizeSpeechViaTtsVoiceDesign({ ...designRequest, consumeAudio });
    expect(result).toMatchObject({ success: false, providerCode: "409" });
    expect(consumeAudio).not.toHaveBeenCalled();
  });

  it("retries a busy response with the same speech request", async () => {
    breezeReplies.push(busy);
    const before = breezeRequests.length;
    const result = await synthesizeSpeechViaTtsVoiceDesign({ ...designRequest, apiKey: "busy" });
    expect(result.audioBuffer).toEqual(expectedWav);
    const requests = breezeRequests.slice(before);
    expect(requests.map(({ body }) => body.get("text"))).toEqual(["Hello", "Hello"]);
  });

  it("cancels the busy wait without another request", async () => {
    const abort = new AbortController();
    breezeReplies.push(() => {
      setTimeout(() => abort.abort(), 0);
      return busy();
    });
    const before = breezeRequests.length;
    const result = await synthesizeSpeechViaTtsVoiceDesign({ ...designRequest, abortSignal: abort.signal });
    expect(result).toMatchObject({ success: false, errorKind: "cancelled" });
    expect(breezeRequests.slice(before)).toHaveLength(1);
  });

  it("keeps a proxy error in restricted detail and redacts a JSON-escaped credential", async () => {
    const key = 'synthetic-proxy\\key"canary';
    breezeReplies.push(() => Response.json({ message: `Proxy refused ${key}` }, { status: 401 }));
    const before = breezeRequests.length;
    const result = await synthesizeSpeechViaTtsVoiceDesign({ ...designRequest, apiKey: key });
    expect(result).toMatchObject({ success: false, providerCode: "401" });
    expect(result.providerDetail).toContain("HTTP 401");
    expect(result.providerDetail).toContain("Proxy refused [REDACTED]");
    expect(result.providerDetail).not.toContain("canary");
    expect(result.details).toBeUndefined();
    expect(breezeRequests.slice(before)).toHaveLength(1);
  });
});

describe("CosyVoice 3 clone adapter contract", () => {
  it("maps generic voice instructions to the TTS server instruct field", async () => {
    requestBody = null;

    const result = await synthesizeSpeechViaTtsCloneBuffer({
      endpoint: COSYVOICE3_ENDPOINT,
      refAudio: Buffer.from("reference-audio"),
      refText: "Reference words",
      script: "[happy] Hello there",
      apiKey: "",
      voiceInstructions: "  speak softly  ",
    });

    expect(result.success).toBe(true);
    expect(requestBody).toMatchObject({
      text: "Hello there",
      ref_audio: Buffer.from("reference-audio").toString("base64"),
      ref_text: "Reference words",
      instruct: "speak softly",
    });
  });
});

const CHATTERBOX_SETTINGS = { turboEnabled: true, cfgWeight: 0.5, exaggeration: 0.5 };

function bracketTagEndpoint(label: string): CustomEndpointRow {
  return {
    label,
    api_style: "tts-clone",
    endpoint_url: "https://tts.example.test",
    extra_config: { script_markup: "bracket-tags" },
  } as unknown as CustomEndpointRow;
}

describe("bracket tag handling", () => {
  it("preserves Irodori directions in speech and omits them from both types of caption", async () => {
    const endpoint = {
      ...bracketTagEndpoint("Irodori v5"),
      extra_config: { voice_mode: "auto", script_markup: "paired-tags", supports_instruct: true },
    };
    const script = "[soft laugh] <whisper>Hello</whisper>";
    const request = { endpoint, script, apiKey: "", voiceInstructions: "Quietly" };
    const clone = await synthesizeSpeechViaTtsCloneBuffer({ ...request, refAudio: expectedWav, refText: "Hi" });
    expect(requestBody).toMatchObject({ text: script, instruct: "Quietly" });
    expect(clone.cleanedCaptionText).toBe("Hello");

    const design = await synthesizeSpeechViaTtsVoiceDesign({ ...request, designPrompt: "A clear voice" });
    expect(requestBody).toMatchObject({ text: script, instruct: "A clear voice", style_caption: "Quietly" });
    expect(design.cleanedCaptionText).toBe("Hello");
  });

  it("keeps directions in the design prompt for other endpoints that support paired tags", async () => {
    const endpoint = {
      ...bracketTagEndpoint("Studio"),
      extra_config: { voice_mode: "voice-design", script_markup: "paired-tags", supports_instruct: true },
    };
    const script = "[soft, measured] <slow>Hello</slow>";
    const design = await synthesizeSpeechViaTtsVoiceDesign({
      endpoint,
      script,
      apiKey: "",
      designPrompt: "A clear voice",
      voiceInstructions: "Quietly",
    });
    expect(requestBody).toMatchObject({ text: script, instruct: expect.stringMatching(/A clear voice.*Quietly/s) });
    expect(requestBody).not.toHaveProperty("style_caption");
    expect(design.cleanedCaptionText).toBe("Hello");
  });

  it("keeps free-form expression tags for a non-Chatterbox endpoint carrying Chatterbox settings", async () => {
    requestBody = null;

    await synthesizeSpeechViaTtsCloneBuffer({
      endpoint: bracketTagEndpoint("Fish S2 Pro"),
      refAudio: Buffer.from("reference-audio"),
      refText: "Reference words",
      script: "[whisper] Keep your voice down. [excited] Wait!",
      apiKey: "",
      chatterbox: CHATTERBOX_SETTINGS,
    });

    expect(requestBody).toMatchObject({ text: "[whisper] Keep your voice down. [excited] Wait!" });
  });

  it("limits a Chatterbox Turbo endpoint to its supported event tags", async () => {
    requestBody = null;

    await synthesizeSpeechViaTtsCloneBuffer({
      endpoint: bracketTagEndpoint("Chatterbox Turbo"),
      refAudio: Buffer.from("reference-audio"),
      refText: null,
      script: "[whisper] Keep your voice down. [laugh] Wait!",
      apiKey: "",
      chatterbox: CHATTERBOX_SETTINGS,
    });

    expect(requestBody).toMatchObject({ text: "Keep your voice down. [laugh] Wait!" });
  });

  it("strips every tag for standard Chatterbox", async () => {
    requestBody = null;

    await synthesizeSpeechViaTtsCloneBuffer({
      endpoint: bracketTagEndpoint("Chatterbox"),
      refAudio: Buffer.from("reference-audio"),
      refText: null,
      script: "[laugh] Keep your voice down.",
      apiKey: "",
      chatterbox: { ...CHATTERBOX_SETTINGS, turboEnabled: false },
    });

    expect(requestBody).toMatchObject({ text: "Keep your voice down." });
  });
});

describe("turn cancellation", () => {
  it("aborts the synthesis request on /kill and does not report it as a timeout", async () => {
    const controller = new AbortController();
    controller.abort();

    const result = await synthesizeSpeechViaTtsCloneBuffer({
      endpoint: COSYVOICE3_ENDPOINT,
      refAudio: Buffer.from("reference-audio"),
      refText: null,
      script: "Hello there",
      apiKey: "",
      abortSignal: controller.signal,
    });

    expect(result.success).toBe(false);
    expect(result.errorKind).toBe("request_failed");
  });
});

describe("failure details", () => {
  it("keeps an echoed credential in the endpoint's error body and headers out of details", async () => {
    const canary = "sk-live-CANARY0001";
    const request = {
      endpoint: COSYVOICE3_ENDPOINT,
      refAudio: Buffer.from("reference-audio"),
      refText: null,
      script: "Hello there",
      apiKey: canary,
    };

    fetchMock.mockImplementationOnce(async () =>
      Response.json({ detail: `rejected Authorization: Bearer ${canary} <@&42>` }, { status: 500 }),
    );
    const httpFailure = await synthesizeSpeechViaTtsCloneBuffer(request);

    fetchMock.mockImplementationOnce(
      async () => new Response("not audio", { headers: { "content-type": `text/html; echo=${canary}` } }),
    );
    const contentTypeFailure = await synthesizeSpeechViaTtsCloneBuffer(request);

    expect(httpFailure.details).toBe("HTTP 500");
    expect(httpFailure.providerDetail).toContain("rejected");
    expect(httpFailure.providerDetail).not.toContain(canary);
    expect(contentTypeFailure.success).toBe(false);
    expect(contentTypeFailure.details).not.toContain(canary);
  });
});
