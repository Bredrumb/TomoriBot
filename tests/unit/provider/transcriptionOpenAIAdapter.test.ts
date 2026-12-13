import { describe, expect, it } from "bun:test";
import { transcribeViaOpenAIAdapter } from "@/providers/custom/styles/transcriptionOpenAIAdapter";
import { transcribeViaParakeetAdapter } from "@/providers/custom/styles/transcriptionParakeetAdapter";
import type { CustomEndpointRow } from "@/types/db/schema";
import { useEnvSandbox } from "../../helpers/env";

const RUN_ENV_NAME = "RUN_ENV";

function buildTranscriptionEndpoint(endpointUrl: string): CustomEndpointRow {
  return {
    connection_id: 1,
    label: "whisper",
    capability: "transcription",
    api_style: "openai-compatible-transcription",
    endpoint_url: endpointUrl,
    requires_auth: false,
    extra_config: { model: "whisper-1" },
    has_tools: false,
    sees_images: false,
    sees_videos: false,
    supports_structoutput: false,
    strict_role_alternation: false,
    supports_prefix_completion: false,
    supports_assistant_prefill: false,
    verbatim_tool_calling: false,
    is_default: false,
  };
}

describe("Custom transcription adapters", () => {
  useEnvSandbox([RUN_ENV_NAME]);

  it("sends language hints in OpenAI forms and raw audio to Parakeet", async () => {
    process.env[RUN_ENV_NAME] = "development";
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: async (request) => {
        const path = new URL(request.url).pathname;
        if (path === "/transcribe" && request.headers.get("Content-Type") === "application/octet-stream") {
          return Response.json({ text: await request.text() });
        }
        return Response.json({ text: (await request.formData()).get("language") });
      },
    });

    try {
      const endpoint = buildTranscriptionEndpoint(`http://localhost:${server.port}/`);
      const request = { apiKey: "", audioBuffer: Buffer.from("sample"), filename: "sample.wav" };
      const hinted = await transcribeViaOpenAIAdapter({
        ...request,
        endpoint: { ...endpoint, extra_config: { ...endpoint.extra_config, language: "ja" } },
      });
      expect(hinted.transcriptText).toBe("ja");
      const raw = await transcribeViaParakeetAdapter({
        ...request,
        endpoint: { ...endpoint, api_style: "parakeet-transcription", extra_config: {} },
      });
      expect(raw.transcriptText).toBe("sample");
    } finally {
      server.stop(true);
    }
  });

  it("appends /audio/transcriptions without doubling /v1 when the stored URL ends in /v1", async () => {
    process.env[RUN_ENV_NAME] = "development";
    const requestedPaths: string[] = [];
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request) => {
        requestedPaths.push(new URL(request.url).pathname);
        return Response.json({ text: "hello world" });
      },
    });

    try {
      const result = await transcribeViaOpenAIAdapter({
        endpoint: buildTranscriptionEndpoint(`http://localhost:${server.port}/v1`),
        apiKey: "",
        audioBuffer: Buffer.from("fake-audio"),
        filename: "sample.wav",
      });

      expect(result).toEqual({ success: true, transcriptText: "hello world" });
      expect(requestedPaths).toEqual(["/v1/audio/transcriptions"]);
    } finally {
      server.stop(true);
    }
  });

  it("POSTs to /v1/audio/transcriptions when the stored URL omits /v1", async () => {
    process.env[RUN_ENV_NAME] = "development";
    const requestedPaths: string[] = [];
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request) => {
        requestedPaths.push(new URL(request.url).pathname);
        return Response.json({ text: "general kenobi" });
      },
    });

    try {
      const result = await transcribeViaOpenAIAdapter({
        endpoint: buildTranscriptionEndpoint(`http://localhost:${server.port}`),
        apiKey: "",
        audioBuffer: Buffer.from("fake-audio"),
        filename: "sample.wav",
      });

      expect(result).toEqual({ success: true, transcriptText: "general kenobi" });
      expect(requestedPaths).toEqual(["/v1/audio/transcriptions"]);
    } finally {
      server.stop(true);
    }
  });
});
