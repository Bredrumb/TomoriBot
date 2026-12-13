import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { GoogleStreamAdapter } from "@/providers/google/googleStreamAdapter";
import type { RawStreamChunk } from "@/types/stream/interfaces";
import type { StreamConfig, StreamContext } from "@/types/stream/interfaces";
import { log } from "@/utils/misc/logger";
import { createLlmRow, createPersona } from "../../helpers/fixtures";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

it("records the final Google request shape on rejection without retaining its content", async () => {
  const info = spyOn(log, "info").mockImplementation(() => {});
  const section = spyOn(log, "section").mockImplementation(() => {});
  try {
    for (const withToolHistory of [false, true]) {
      let requestRoles: string[] = [];
      globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body)) as { contents: Array<{ role: string }> };
        requestRoles = body.contents.map((content) => content.role);
        return new Response(JSON.stringify({ error: { code: 400, message: "Rejected", status: "INVALID_ARGUMENT" } }), {
          status: 400,
        });
      }) as typeof fetch;
      const context = {
        channel: { id: "channel-1" },
        client: {},
        tomoriState: createPersona({
          llm: createLlmRow({ llm_provider: "google", llm_codename: "gemini-3.5-flash-lite" }),
        }),
        contextItems: Array.from({ length: 8 }, (_, index) => ({
          role: index % 2 === 0 ? "user" : "model",
          parts: [{ type: "text", text: index === 7 && !withToolHistory ? "PRIVATE_PREFILL" : "PRIVATE_PROMPT" }],
        })),
        currentTurnModelParts: [],
        provider: "google",
        locale: "en-US",
        outputPrefill: withToolHistory ? undefined : "PRIVATE_PREFILL",
        functionInteractionHistory: withToolHistory
          ? [
              {
                functionCall: { name: "fixture_tool", args: { value: "PRIVATE_ARGUMENT" } },
                functionResponse: { functionResponse: { name: "fixture_tool", response: { value: "PRIVATE_RESULT" } } },
              },
            ]
          : undefined,
      } as unknown as StreamContext;
      const adapter = new GoogleStreamAdapter();
      const chunks: RawStreamChunk[] = [];
      for await (const chunk of adapter.startStream(
        { model: "gemini-3.5-flash-lite", apiKey: "PRIVATE_KEY" } as StreamConfig,
        context,
      )) {
        chunks.push(chunk);
      }
      expect(adapter.processChunk(chunks.at(-1) as RawStreamChunk).type).toBe("error");
      expect(context.requestDiagnostics).toMatchObject({
        model: "gemini-3.5-flash-lite",
        contextItemCount: 8,
        contentsCount: requestRoles.length,
        tailRoles: requestRoles.slice(-5),
        functionHistoryCount: withToolHistory ? 1 : 0,
        prefillPresent: !withToolHistory,
        chunksReceived: 0,
        lastTurn: { textParts: withToolHistory ? 0 : 1, functionResponseParts: withToolHistory ? 1 : 0 },
      });
      const diagnostics = JSON.stringify(context.requestDiagnostics);
      for (const value of ["PRIVATE_KEY", "PRIVATE_PROMPT", "PRIVATE_PREFILL", "PRIVATE_ARGUMENT", "PRIVATE_RESULT"]) {
        expect(diagnostics).not.toContain(value);
      }
    }
  } finally {
    info.mockRestore();
    section.mockRestore();
  }
});

it("learns a rejected Gemini generation field while keeping other settings", async () => {
  const requests: Record<string, unknown>[] = [];
  globalThis.fetch = (async (_input, init) => {
    const { generationConfig } = JSON.parse(String(init?.body));
    requests.push(generationConfig);
    if ("topK" in generationConfig) {
      return Response.json(
        { error: { code: 400, message: "Unknown name 'top_k' at 'generation_config'", status: "INVALID_ARGUMENT" } },
        { status: 400 },
      );
    }
    const chunk = { candidates: [{ content: { role: "model", parts: [{ text: "Ready" }] }, finishReason: "STOP" }] };
    return new Response(`data: ${JSON.stringify(chunk)}\r\n\r\n`, { headers: { "content-type": "text/event-stream" } });
  }) as typeof fetch;
  const model = "gemini-3.5-flash-lite";
  const context = {
    channel: { id: "channel-1" },
    client: {},
    tomoriState: createPersona({ llm: createLlmRow({ llm_provider: "google", llm_codename: model }) }),
    contextItems: [{ role: "user", parts: [{ type: "text", text: "Hello" }] }],
    currentTurnModelParts: [],
    provider: "google",
    locale: "en-US",
  } as unknown as StreamContext;
  for (const topP of [0.8, 0.9]) {
    const config = { model, apiKey: "sampler-key", generationConfig: { topK: 25, topP } };
    for await (const _chunk of new GoogleStreamAdapter().startStream(config as unknown as StreamConfig, context)) {
    }
  }
  expect(requests).toHaveLength(3);
  expect(requests[2]).not.toHaveProperty("topK");
  expect(requests[2].topP).toBe(0.9);
});

it("retries without images once when Gemini cannot process an input image", async () => {
  const info = spyOn(log, "info").mockImplementation(() => {});
  const warn = spyOn(log, "warn").mockImplementation(() => {});
  const section = spyOn(log, "section").mockImplementation(() => {});
  const image =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jG5kAAAAASUVORK5CYII=";
  try {
    for (const retrySucceeds of [true, false]) {
      const requests: Array<{ contents: Array<{ parts: Array<Record<string, unknown>> }> }> = [];
      globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        if (String(input).startsWith("data:")) return originalFetch(input, init);
        requests.push(JSON.parse(String(init?.body)));
        if (requests.length === 1) {
          return new Response(
            JSON.stringify({
              error: { code: 400, message: "Unable to process input image. Please retry.", status: "INVALID_ARGUMENT" },
            }),
            { status: 400 },
          );
        }
        if (!retrySucceeds) {
          return new Response(
            JSON.stringify({ error: { code: 429, message: "Quota exceeded", status: "RESOURCE_EXHAUSTED" } }),
            { status: 429 },
          );
        }
        const chunk = {
          candidates: [{ content: { role: "model", parts: [{ text: "hello" }] }, finishReason: "STOP" }],
        };
        return new Response(`data: ${JSON.stringify(chunk)}\r\n\r\n`, {
          status: 200,
          headers: { "content-type": "text/event-stream" },
        });
      }) as typeof fetch;
      const context = {
        channel: { id: "channel-1" },
        client: {},
        tomoriState: createPersona({
          llm: createLlmRow({ llm_provider: "google", llm_codename: "gemini-3.5-flash-lite", sees_images: true }),
        }),
        contextItems: [
          {
            role: "user",
            parts: [
              { type: "text", text: "look" },
              { type: "image", uri: image, mimeType: "image/png" },
            ],
          },
        ],
        currentTurnModelParts: [],
        provider: "google",
        locale: "en-US",
      } as unknown as StreamContext;
      const adapter = new GoogleStreamAdapter();
      const chunks: RawStreamChunk[] = [];
      for await (const chunk of adapter.startStream(
        { model: "gemini-3.5-flash-lite", apiKey: "key" } as StreamConfig,
        context,
      )) {
        chunks.push(chunk);
      }

      const inlineParts = (request: (typeof requests)[number]) =>
        request.contents.flatMap((content) => content.parts).filter((part) => "inlineData" in part);
      expect(requests).toHaveLength(2);
      expect(inlineParts(requests[0])).toHaveLength(1);
      expect(inlineParts(requests[1])).toHaveLength(0);
      expect(context.requestDiagnostics).toMatchObject({ imageFallbackRemoved: 1, lastTurn: { inlineDataParts: 0 } });
      const processed = chunks.map((chunk) => adapter.processChunk(chunk));
      if (retrySucceeds) {
        expect(processed.map((chunk) => chunk.type)).not.toContain("error");
        expect(processed.filter((chunk) => chunk.type === "text").map((chunk) => chunk.content)).toEqual(["hello"]);
      } else {
        expect(processed.at(-1)?.type).toBe("error");
      }
    }
  } finally {
    info.mockRestore();
    warn.mockRestore();
    section.mockRestore();
  }
});

it("retries a rejected YouTube video while preserving images and the rest of the turn", async () => {
  const requests: Array<{ contents: Array<{ parts: Array<Record<string, unknown>> }> }> = [];
  globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as (typeof requests)[number];
    requests.push(body);
    if (body.contents.some((turn) => turn.parts.some((part) => part.fileData))) {
      return Response.json(
        {
          error: {
            code: 400,
            status: "INVALID_ARGUMENT",
            message: "The YouTube video cannot be processed: no supported video format is available for it.",
          },
        },
        { status: 400 },
      );
    }
    const chunk = { candidates: [{ content: { role: "model", parts: [{ text: "hello" }] }, finishReason: "STOP" }] };
    return new Response(`data: ${JSON.stringify(chunk)}\r\n\r\n`, {
      headers: { "content-type": "text/event-stream" },
    });
  }) as typeof fetch;
  const image = { mimeType: "image/png", data: "QUJD" };
  const videoUrl = "https://www.youtube.com/watch?v=abcdefghijk";
  const context = {
    channel: { id: "channel-1" },
    client: {},
    tomoriState: createPersona({
      llm: createLlmRow({
        llm_provider: "google",
        llm_codename: "gemini-3.5-flash-lite",
        sees_images: true,
        sees_videos: true,
        sees_youtube: true,
      }),
    }),
    contextItems: [
      {
        role: "user",
        parts: [
          { type: "text", text: "look" },
          { type: "image", inlineData: image },
          { type: "video", uri: videoUrl, mimeType: "video/mp4", isYouTubeLink: true, enhancedContext: true },
        ],
      },
    ],
    currentTurnModelParts: [],
    provider: "google",
    locale: "en-US",
    holdResponseText: true,
  } as unknown as StreamContext;
  const adapter = new GoogleStreamAdapter();
  const chunks = [];
  for await (const chunk of adapter.startStream(
    { model: "gemini-3.5-flash-lite", apiKey: "key" } as StreamConfig,
    context,
  )) {
    chunks.push(adapter.processChunk(chunk));
  }

  expect(requests).toHaveLength(2);
  expect(requests[0].contents[0].parts).toContainEqual({
    fileData: { fileUri: videoUrl, mimeType: "video/mp4" },
  });
  expect(requests[1].contents[0].parts).toEqual([
    { text: "look" },
    { inlineData: image },
    { text: expect.stringContaining("YouTube") },
  ]);
  expect(context.requestDiagnostics).toMatchObject({ youtubeFallbackRemoved: 1, lastTurn: { fileDataParts: 0 } });
  expect(chunks).toContainEqual(expect.objectContaining({ type: "text", content: "hello" }));
});

function makeGoogleChunk(data: Record<string, unknown>): RawStreamChunk {
  return { data, provider: "google", metadata: { timestamp: Date.now() } };
}

describe("GoogleStreamAdapter.processChunk", () => {
  it("preserves visible text exactly and produces no thought leakage", () => {
    const adapter = new GoogleStreamAdapter();
    const result = adapter.processChunk(makeGoogleChunk({ text: "Hello, world!" }));

    expect(result.type).toBe("text");
    expect(result.content).toBe("Hello, world!");
    expect(result.thoughts).toBeUndefined();
  });

  it("captures thought summary in thoughts and emits no visible text", () => {
    const adapter = new GoogleStreamAdapter();
    const result = adapter.processChunk(makeGoogleChunk({ thoughtSummary: "internal reasoning step" }));

    expect(result.type).toBe("text");
    expect(result.content).toBe("");
    expect(result.thoughts).toBeDefined();
    expect(result.thoughts?.[0]).toMatchObject({ kind: "summary", content: "internal reasoning step" });
  });

  it("captures thought summary alongside visible text, keeps both separate", () => {
    const adapter = new GoogleStreamAdapter();
    const result = adapter.processChunk(makeGoogleChunk({ text: "Visible reply.", thoughtSummary: "hidden thought" }));

    expect(result.type).toBe("text");
    expect(result.content).toBe("Visible reply.");
    expect(result.content).not.toContain("hidden thought");
    expect(result.thoughts?.[0]).toMatchObject({ kind: "summary", content: "hidden thought" });
  });

  it("captures candidate thought parts as raw thoughts and emits no visible text", () => {
    const adapter = new GoogleStreamAdapter();
    const result = adapter.processChunk(
      makeGoogleChunk({
        candidates: [
          {
            content: {
              parts: [{ text: "internal reasoning step", thought: true }],
            },
          },
        ],
      }),
    );

    expect(result.type).toBe("text");
    expect(result.content).toBe("");
    expect(result.thoughts?.[0]).toMatchObject({ kind: "raw", content: "internal reasoning step" });
  });

  it("keeps candidate thought parts separate from visible candidate text", () => {
    const adapter = new GoogleStreamAdapter();
    const result = adapter.processChunk(
      makeGoogleChunk({
        candidates: [
          {
            content: {
              parts: [{ text: "hidden thought", thought: true }, { text: "Visible reply." }],
            },
          },
        ],
      }),
    );

    expect(result.type).toBe("text");
    expect(result.content).toBe("Visible reply.");
    expect(result.content).not.toContain("hidden thought");
    expect(result.thoughts?.[0]).toMatchObject({ kind: "raw", content: "hidden thought" });
  });

  it("normalizes promptFeedback block to content_blocked error, not retryable", () => {
    const adapter = new GoogleStreamAdapter();
    // "SAFETY" is the string value of BlockedReason.SAFETY
    const result = adapter.processChunk(makeGoogleChunk({ promptFeedback: { blockReason: "SAFETY" } }));

    expect(result.type).toBe("error");
    expect(result.error?.type).toBe("content_blocked");
    expect(result.error?.retryable).toBe(false);
  });

  it("normalizes blocking finishReason (SAFETY) to content_blocked error, not retryable", () => {
    const adapter = new GoogleStreamAdapter();
    // "SAFETY" is the string value of FinishReason.SAFETY
    const result = adapter.processChunk(makeGoogleChunk({ candidates: [{ finishReason: "SAFETY" }] }));

    expect(result.type).toBe("error");
    expect(result.error?.type).toBe("content_blocked");
    expect(result.error?.retryable).toBe(false);
  });

  it("normalizes RECITATION finishReason to content_blocked error", () => {
    const adapter = new GoogleStreamAdapter();
    const result = adapter.processChunk(makeGoogleChunk({ candidates: [{ finishReason: "RECITATION" }] }));

    expect(result.type).toBe("error");
    expect(result.error?.type).toBe("content_blocked");
    expect(result.error?.retryable).toBe(false);
  });

  it("returns done for STOP finishReason with no text", () => {
    const adapter = new GoogleStreamAdapter();
    // "STOP" is the string value of FinishReason.STOP
    const result = adapter.processChunk(makeGoogleChunk({ candidates: [{ finishReason: "STOP" }] }));

    expect(result.type).toBe("done");
    expect(result.content).toBeUndefined();
  });

  it("extracts function call with correct name and args, type is function_call", () => {
    const adapter = new GoogleStreamAdapter();
    const result = adapter.processChunk(
      makeGoogleChunk({
        functionCalls: [{ name: "search_web", args: { query: "TomoriBot changelog" } }],
      }),
    );

    expect(result.type).toBe("function_call");
    expect(result.functionCall?.name).toBe("search_web");
    expect(result.functionCall?.args).toEqual({ query: "TomoriBot changelog" });
    expect(result.content).toBeUndefined();
  });

  it("does not produce visible content for an already-normalized error chunk", () => {
    const adapter = new GoogleStreamAdapter();
    const preNormalized = {
      error: {
        type: "rate_limit",
        message: "quota exceeded",
        retryable: true,
        code: "429",
      },
    };
    const result = adapter.processChunk(makeGoogleChunk(preNormalized));

    expect(result.type).toBe("error");
    expect(result.error?.type).toBe("rate_limit");
  });
});

describe("GoogleStreamAdapter.handleProviderError", () => {
  it("maps HTTP 429 JSON error to rate_limit, retryable true", () => {
    const adapter = new GoogleStreamAdapter();
    const error = new Error('{"error":{"code":429,"message":"Quota exceeded","status":"RESOURCE_EXHAUSTED"}}');
    const result = adapter.handleProviderError(error);

    expect(result.type).toBe("rate_limit");
    expect(result.retryable).toBe(true);
    expect(result.code).toBeDefined();
  });

  it("maps HTTP 503 JSON error to provider_overloaded, retryable true", () => {
    const adapter = new GoogleStreamAdapter();
    const error = new Error('{"error":{"code":503,"message":"The service is overloaded","status":"UNAVAILABLE"}}');
    const result = adapter.handleProviderError(error);

    expect(result.type).toBe("provider_overloaded");
    expect(result.retryable).toBe(true);
  });

  it("maps HTTP 401 JSON error to api_error, not retryable", () => {
    const adapter = new GoogleStreamAdapter();
    // Google double-nests the payload in error.message and echoes the called method in ErrorInfo, so extraction
    // must handle both without misclassifying.
    const nested = JSON.stringify({
      error: {
        code: 401,
        message:
          "Request had invalid authentication credentials. Expected OAuth 2 access token, login cookie or other valid authentication credential.",
        status: "UNAUTHENTICATED",
        details: [
          {
            "@type": "type.googleapis.com/google.rpc.ErrorInfo",
            reason: "ACCESS_TOKEN_TYPE_UNSUPPORTED",
            metadata: {
              method: "google.ai.generativelanguage.v1beta.GenerativeService.StreamGenerateContent",
              service: "generativelanguage.googleapis.com",
            },
          },
        ],
      },
    });
    const error = new Error(JSON.stringify({ error: { message: nested, code: 401, status: "Unauthorized" } }));
    const result = adapter.handleProviderError(error);

    expect(result.type).toBe("api_error");
    expect(result.retryable).toBe(false);
    expect(result.code).toBe("401");
  });

  it("does not treat the 'rate' inside GenerateContent method names as a rate limit", () => {
    const adapter = new GoogleStreamAdapter();
    // Without a status code, classification falls back to message heuristics where "StreamGenerateContent" contains
    // "rate".
    const error = new Error(
      "Stream failed for google.ai.generativelanguage.v1beta.GenerativeService.StreamGenerateContent",
    );
    const result = adapter.handleProviderError(error);

    expect(result.type).not.toBe("rate_limit");
  });

  it("classifies an explicit rate limit message as rate_limit", () => {
    const adapter = new GoogleStreamAdapter();
    const error = new Error("Rate limit exceeded for this project, please retry later");
    const result = adapter.handleProviderError(error);

    expect(result.type).toBe("rate_limit");
    expect(result.retryable).toBe(true);
  });

  it("maps HTTP 403 JSON error to api_error, not retryable", () => {
    const adapter = new GoogleStreamAdapter();
    const error = new Error('{"error":{"code":403,"message":"Permission denied","status":"PERMISSION_DENIED"}}');
    const result = adapter.handleProviderError(error);

    expect(result.type).toBe("api_error");
    expect(result.retryable).toBe(false);
  });

  it("maps HTTP 504 JSON error to timeout, retryable true", () => {
    const adapter = new GoogleStreamAdapter();
    const error = new Error('{"error":{"code":504,"message":"Gateway Timeout"}}');
    const result = adapter.handleProviderError(error);

    expect(result.type).toBe("timeout");
    expect(result.retryable).toBe(true);
  });

  it("classifies RESOURCE_EXHAUSTED message as rate_limit when no JSON code present", () => {
    const adapter = new GoogleStreamAdapter();
    // Plain errors without JSON trigger content heuristics where an "API key" substring would match first.
    const error = new Error("RESOURCE_EXHAUSTED: quota exceeded for this project");
    const result = adapter.handleProviderError(error);

    expect(result.type).toBe("rate_limit");
    expect(result.retryable).toBe(true);
  });

  it("classifies DEADLINE_EXCEEDED message as timeout, retryable true", () => {
    const adapter = new GoogleStreamAdapter();
    const error = new Error("DEADLINE_EXCEEDED: Request took too long");
    const result = adapter.handleProviderError(error);

    expect(result.type).toBe("timeout");
    expect(result.retryable).toBe(true);
  });

  it("returns a fully-formed ProviderError with required fields", () => {
    const adapter = new GoogleStreamAdapter();
    const error = new Error("Some unknown error");
    const result = adapter.handleProviderError(error);

    expect(typeof result.type).toBe("string");
    expect(typeof result.message).toBe("string");
    expect(typeof result.retryable).toBe("boolean");
    expect(result.originalError).toBe(error);
  });
});
