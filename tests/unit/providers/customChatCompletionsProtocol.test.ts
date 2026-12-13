import { initializeLocalizer } from "@/utils/text/localizer";
import { localizedCopy } from "../../helpers/localeCases";
import { resolveContextBudget } from "@/utils/provider/contextBudget";
import * as toolRegistry from "@/tools/toolRegistry";
import { generatePresetFromPromptCustom } from "@/providers/custom/customPresetGenerator";
import type { ToolContext } from "@/types/tool/interfaces";
import { CustomResponsesStreamAdapter } from "@/providers/custom/customResponsesStreamAdapter";
import { CustomProvider } from "@/providers/custom/customProvider";
import { llmProviderRepo } from "@/utils/db/repositories";
import { normalizeProviderUsage } from "@/utils/text/tokenEstimate";
import { generateConversationSummaryCustom } from "@/providers/custom/customCompactGenerator";
import { describe, expect, it, spyOn } from "bun:test";
import { humanizerSettingsFromDegree } from "@/constants/humanizer";
import { CustomStreamAdapter, type CustomStreamConfig } from "@/providers/custom/customStreamAdapter";
import { callCustomText } from "@/providers/custom/customOpenAICompatibleUtils";
import { callCustomStructuredJSON } from "@/providers/custom/customStructuredOutput";
import {
  normalizeCustomEndpointUrlForStorage,
  validateCustomEndpointReachability,
} from "@/utils/provider/customEndpointService";
import type { ProcessedChunk, StreamContext } from "@/types/stream/interfaces";
import { z } from "zod";
import { createLlmRow, createPersona } from "../../helpers/fixtures";
import { useEnvSandbox } from "../../helpers/env";

const key = "synthetic-client-key";
const model = "fixture-chat";

function context(): StreamContext {
  return {
    channel: { id: "fixture-channel" } as StreamContext["channel"],
    client: {} as StreamContext["client"],
    tomoriState: createPersona({
      llm: createLlmRow({ llm_provider: "custom", llm_codename: model, has_tools: true }),
      config: { thinking_level: "auto", llm_stop_speaker_pattern_enabled: false },
    }),
    contextItems: [
      { role: "system", parts: [{ type: "text", text: "Use the supplied tools." }] },
      { role: "user", parts: [{ type: "text", text: "Check the fixture." }] },
    ],
    currentTurnModelParts: [],
    provider: "custom",
    locale: "en-US",
    holdResponseText: true,
  };
}

function config(endpointUrl: string): CustomStreamConfig {
  return {
    model,
    apiKey: key,
    endpointUrl,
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
    tools: [
      { type: "function", function: { name: "inspect_fixture", parameters: { type: "object", properties: {} } } },
    ],
  };
}

function sse(events: unknown[]): Response {
  const bytes = new TextEncoder().encode(
    `: heartbeat\n\n${events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("")}data: [DONE]\n\n`,
  );
  let offset = 0;
  return new Response(
    new ReadableStream<Uint8Array>({
      pull(controller) {
        if (offset === bytes.length) return controller.close();
        const end = Math.min(offset + 17, bytes.length);
        controller.enqueue(bytes.slice(offset, end));
        offset = end;
      },
    }),
    { headers: { "Content-Type": "text/event-stream" } },
  );
}

async function collect(
  endpointUrl: string,
  streamContext: StreamContext,
  overrides?: Partial<CustomStreamConfig>,
): Promise<ProcessedChunk[]> {
  const adapter = new CustomStreamAdapter();
  const chunks: ProcessedChunk[] = [];
  for await (const chunk of adapter.startStream({ ...config(endpointUrl), ...overrides }, streamContext))
    chunks.push(adapter.processChunk(chunk));
  return chunks;
}

describe("custom Chat Completions proxy protocol", () => {
  useEnvSandbox(["RUN_ENV", "ALLOW_PRIVATE_NETWORK"]);

  it("routes a filtered completion to the provider error path", async () => {
    process.env.RUN_ENV = "development";
    process.env.ALLOW_PRIVATE_NETWORK = "true";
    const usage = { prompt_tokens: 12, completion_tokens: 0, total_tokens: 12 };
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: () =>
        sse([
          {
            choices: [{ index: 0, delta: { content: "The prompt was blocked." }, finish_reason: "content_filter" }],
            usage,
          },
        ]),
    });
    try {
      const chunks = await collect(`http://127.0.0.1:${server.port}/v1`, context());
      const failure = chunks.find((chunk) => chunk.type === "error");
      expect(failure?.error).toMatchObject({ type: "content_blocked", code: "content_filter", retryable: false });
      expect(failure?.metadata?.usage).toEqual(usage);
      expect(chunks.some((chunk) => chunk.type === "text" && chunk.content)).toBe(false);
    } finally {
      server.stop(true);
    }
  });

  it("sends extra-high effort in the streaming request body", async () => {
    process.env.RUN_ENV = "development";
    process.env.ALLOW_PRIVATE_NETWORK = "true";
    const bodies: Array<Record<string, unknown>> = [];
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        bodies.push((await request.json()) as Record<string, unknown>);
        return sse([{ choices: [{ index: 0, delta: { content: "Ready." }, finish_reason: "stop" }] }]);
      },
    });
    try {
      const streamContext = context();
      streamContext.tomoriState.config.thinking_level = "xhigh";
      await collect(`http://127.0.0.1:${server.port}/v1`, streamContext);
      expect(bodies[0]?.reasoning_effort).toBe("xhigh");
    } finally {
      server.stop(true);
    }
  });

  it("replaces images with a notice when the endpoint reports a text-only model", async () => {
    process.env.RUN_ENV = "development";
    process.env.ALLOW_PRIVATE_NETWORK = "true";
    const bodies: Record<string, unknown>[] = [];
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const body = (await request.json()) as Record<string, unknown>;
        bodies.push(body);
        if (JSON.stringify(body.messages).includes('"type":"image_url"'))
          return Response.json(
            {
              error: {
                message: "This model accepts text only. Remove the images, or pick a model that accepts images.",
              },
            },
            { status: 400 },
          );
        return sse([{ choices: [{ delta: { content: "Ready." }, finish_reason: "stop" }] }]);
      },
    });
    try {
      const streamContext = context();
      const userParts = streamContext.contextItems[1].parts;
      userParts.push({
        type: "image",
        uri: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jG5kAAAAASUVORK5CYII=",
        mimeType: "image/png",
      });
      const chunks = await collect(`http://127.0.0.1:${server.port}/v1`, streamContext, { seesImages: true });
      expect(bodies).toHaveLength(2);
      expect(JSON.stringify(bodies[0].messages)).toContain('"type":"image_url"');
      expect(JSON.stringify(bodies[1].messages)).toContain("Check the fixture.");
      expect(JSON.stringify(bodies[1].messages)).not.toContain('"type":"image_url"');
      expect(bodies[1].tools).toEqual(bodies[0].tools);
      expect(chunks.some((chunk) => chunk.type === "text" && chunk.content)).toBe(true);
    } finally {
      server.stop(true);
    }
  });

  it("retains images, tools and the current reply limit across four rejections and the next stream", async () => {
    process.env.RUN_ENV = "development";
    process.env.ALLOW_PRIVATE_NETWORK = "true";
    const bodies: Record<string, unknown>[] = [];
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const body = (await request.json()) as Record<string, unknown>;
        bodies.push(body);
        const param = ["top_k", "repetition_penalty", "max_tokens", "stop"].find((key) => key in body);
        if (param) {
          const message =
            param === "max_tokens"
              ? "Unsupported parameter: 'max_tokens'. Use 'max_completion_tokens' instead."
              : param === "top_k"
                ? "Unknown parameter: 'top_k'. Did you mean 'top_p'?"
                : `Unknown parameter: '${param}'.`;
          return Response.json(
            { error: { param, code: param === "max_tokens" ? "unsupported_parameter" : "unknown_parameter", message } },
            { status: 400 },
          );
        }
        return sse([{ choices: [{ delta: { content: "Ready." }, finish_reason: "stop" }] }]);
      },
    });
    try {
      const endpoint = `http://127.0.0.1:${server.port}/v1`;
      for (const maxOutputTokens of [256, 512]) {
        const streamContext = context();
        streamContext.tomoriState.config.llm_stop_speaker_pattern_enabled = true;
        streamContext.contextItems[1].parts.push({
          type: "image",
          uri: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jG5kAAAAASUVORK5CYII=",
          mimeType: "image/png",
        });
        const chunks = await collect(endpoint, streamContext, {
          seesImages: true,
          topK: 25,
          topP: 0.9,
          repetitionPenalty: 1.1,
          maxOutputTokens,
        });
        expect(chunks.some((chunk) => chunk.type === "text" && chunk.content)).toBe(true);
        expect(bodies.at(-1)?.max_completion_tokens).toBe(maxOutputTokens);
      }
      expect(bodies).toHaveLength(6);
      expect(JSON.stringify(bodies[0].messages)).toContain('"type":"image_url"');
      for (const body of bodies) {
        expect(body.messages).toEqual(bodies[0].messages);
        expect(body.tools).toEqual(config(endpoint).tools);
        expect(body.top_p).toBe(0.9);
        expect(body).toHaveProperty("stream_options");
      }
    } finally {
      server.stop(true);
    }
  });

  it("learns to disable reasoning only on requests that send tools", async () => {
    process.env.RUN_ENV = "development";
    process.env.ALLOW_PRIVATE_NETWORK = "true";
    const bodies: Record<string, unknown>[] = [];
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const body = (await request.json()) as Record<string, unknown>;
        bodies.push(body);
        if (body.tools && body.reasoning_effort !== "none") {
          return Response.json(
            {
              error: {
                param: "reasoning_effort",
                message:
                  "Function tools with reasoning_effort are not supported in /v1/chat/completions. Set reasoning_effort to 'none'.",
              },
            },
            { status: 400 },
          );
        }
        return sse([{ choices: [{ delta: { content: "Ready." }, finish_reason: "stop" }] }]);
      },
    });
    try {
      const endpoint = `http://127.0.0.1:${server.port}/v1`;
      const chunks = await collect(endpoint, context());
      expect(bodies[0]).not.toHaveProperty("reasoning_effort");
      expect(bodies[0].tools).toEqual(config(endpoint).tools);
      expect(bodies[1]).toEqual({ ...bodies[0], reasoning_effort: "none" });
      expect(chunks.some((chunk) => chunk.type === "text" && chunk.content)).toBe(true);

      const explicit = context();
      explicit.tomoriState.config.thinking_level = "xhigh";
      await collect(endpoint, context());
      await collect(endpoint, explicit);
      await collect(endpoint, explicit, { tools: [] });
      await collect(endpoint, context(), { tools: [] });
      expect(bodies).toHaveLength(6);
      expect(bodies[2]).toEqual(bodies[1]);
      expect(bodies[3]).toEqual(bodies[1]);
      expect(bodies[4].reasoning_effort).toBe("xhigh");
      expect(bodies[5]).not.toHaveProperty("reasoning_effort");
    } finally {
      server.stop(true);
    }
  });

  it("authenticates discovery, preserves system turns, and continues a fragmented tool call", async () => {
    process.env.RUN_ENV = "development";
    process.env.ALLOW_PRIVATE_NETWORK = "true";
    const bodies: Array<Record<string, unknown>> = [];
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        if (request.headers.get("Authorization") !== `Bearer ${key}`)
          return Response.json({ error: { type: "authentication_error" } }, { status: 401 });
        const path = new URL(request.url).pathname;
        if (path === "/v1/models") return Response.json({ object: "list", data: [{ id: model, object: "model" }] });
        if (path !== "/v1/chat/completions") return new Response(null, { status: 404 });
        const body = (await request.json()) as Record<string, unknown>;
        bodies.push(body);
        if (bodies.length === 1)
          return sse([
            { choices: [{ index: 0, delta: { reasoning_content: "Checking." } }] },
            {
              choices: [
                {
                  index: 0,
                  delta: {
                    tool_calls: [
                      {
                        index: 0,
                        id: "call_fixture",
                        type: "function",
                        function: { name: "inspect_fixture", arguments: "{" },
                      },
                    ],
                  },
                },
              ],
            },
            {
              choices: [
                {
                  index: 0,
                  delta: { tool_calls: [{ index: 0, function: { arguments: "}" } }] },
                  finish_reason: "tool_calls",
                },
              ],
            },
          ]);
        return sse([
          { choices: [{ index: 0, delta: { content: "Ready." } }] },
          { choices: [{ index: 0, delta: {}, finish_reason: "stop" }] },
          { choices: [], usage: { prompt_tokens: 8, completion_tokens: 2, total_tokens: 10 } },
        ]);
      },
    });
    try {
      const endpointUrl = normalizeCustomEndpointUrlForStorage("openai-compatible", `http://127.0.0.1:${server.port}`);
      expect(await validateCustomEndpointReachability({ apiStyle: "openai-compatible", endpointUrl })).toMatchObject({
        ok: false,
      });
      expect(
        await validateCustomEndpointReachability({ apiStyle: "openai-compatible", endpointUrl, apiKey: "wrong-key" }),
      ).toMatchObject({ ok: false });
      expect(
        await validateCustomEndpointReachability({ apiStyle: "openai-compatible", endpointUrl, apiKey: key }),
      ).toEqual({ ok: true });
      const first = await collect(endpointUrl, context());
      const tool = first.find((chunk) => chunk.type === "function_call")?.functionCall;
      expect(tool).toMatchObject({ id: "call_fixture", name: "inspect_fixture", args: {} });
      expect(first.some((chunk) => chunk.thoughts?.length)).toBe(true);
      expect(bodies[0]?.model).toBe(model);
      expect(bodies[0]?.messages).toContainEqual(expect.objectContaining({ role: "system" }));
      expect(tool).toBeDefined();
      if (!tool) throw new Error("Missing tool call");
      const next = context();
      next.functionInteractionHistory = [{ functionCall: tool, functionResponse: { ready: true } }];
      const second = await collect(endpointUrl, next);
      expect(bodies[1]?.messages).toContainEqual(expect.objectContaining({ role: "tool", tool_call_id: tool.id }));
      expect(second.some((chunk) => chunk.content === "Ready.")).toBe(true);
      expect(second.some((chunk) => chunk.metadata?.usage)).toBe(true);
    } finally {
      server.stop(true);
    }
  });

  it("retries a rejected stream option before output and retains tools", async () => {
    process.env.RUN_ENV = "development";
    process.env.ALLOW_PRIVATE_NETWORK = "true";
    const bodies: Array<Record<string, unknown>> = [];
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const body = (await request.json()) as Record<string, unknown>;
        bodies.push(body);
        if ("stream_options" in body)
          return Response.json({ error: { message: "Unsupported parameter: stream_options" } }, { status: 400 });
        return sse([{ choices: [{ index: 0, delta: { content: "Ready." }, finish_reason: "stop" }] }]);
      },
    });
    try {
      const chunks = await collect(`http://127.0.0.1:${server.port}/v1`, context());
      expect(bodies.length).toBeGreaterThan(1);
      expect(bodies.at(-1)).not.toHaveProperty("stream_options");
      expect(bodies.at(-1)?.tools).toEqual(bodies[0]?.tools);
      expect(chunks.some((chunk) => chunk.content === "Ready.")).toBe(true);
    } finally {
      server.stop(true);
    }
  });

  it("renames only the rejected token limit and remembers the name across structured calls", async () => {
    process.env.RUN_ENV = "development";
    process.env.ALLOW_PRIVATE_NETWORK = "true";
    const bodies: Record<string, unknown>[] = [];
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        expect(request.headers.get("Authorization")).toBe(`Bearer ${key}`);
        const body = (await request.json()) as Record<string, unknown>;
        expect(body.stream).not.toBe(true);
        expect(body.response_format).toMatchObject({ type: "json_schema" });
        expect(body.reasoning_effort).toBe("xhigh");
        bodies.push(body);
        if ("max_tokens" in body) {
          return Response.json(
            {
              error: {
                param: "max_tokens",
                code: "unsupported_parameter",
                message:
                  "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.",
              },
            },
            { status: 400 },
          );
        }
        return Response.json({ choices: [{ message: { content: JSON.stringify({ ready: true }) } }] });
      },
    });
    try {
      const run = (maxOutputTokens: number) =>
        callCustomStructuredJSON(
          {
            apiKey: key,
            endpointUrl: `http://127.0.0.1:${server.port}/v1`,
            model,
            systemPrompt: "Return JSON.",
            userPrompt: "Check the fixture.",
            thinkingLevel: "xhigh",
            maxOutputTokens,
          },
          {
            type: "object",
            properties: { ready: { type: "boolean" } },
            required: ["ready"],
            additionalProperties: false,
          },
          z.object({ ready: z.boolean() }),
        );
      for (const limit of [512, 1024]) {
        expect(await run(limit)).toMatchObject({ success: true, data: { ready: true } });
      }
      const { max_tokens, ...rest } = bodies[0];
      expect(max_tokens).toBe(512);
      expect(bodies.slice(1)).toEqual([
        { ...rest, max_completion_tokens: 512 },
        { ...rest, max_completion_tokens: 1024 },
      ]);
    } finally {
      server.stop(true);
    }
  });

  it("keeps private reviews single-shot and never retries a summary without a token limit", async () => {
    process.env.RUN_ENV = "development";
    process.env.ALLOW_PRIVATE_NETWORK = "true";
    const bodies: Record<string, unknown>[] = [];
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const body = (await request.json()) as Record<string, unknown>;
        bodies.push(body);
        const message =
          "max_tokens" in body
            ? "Unsupported parameter: max_tokens. Use max_completion_tokens instead."
            : "Unknown parameter: max_completion_tokens";
        return Response.json({ error: { message } }, { status: 400 });
      },
    });
    try {
      const request = {
        apiKey: key,
        endpointUrl: `http://127.0.0.1:${server.port}/v1`,
        model,
        systemPrompt: "Review",
        userPrompt: "Check",
      };
      const summary = await generateConversationSummaryCustom({ ...request, deferFailureReport: true });
      expect(summary.error).toBeDefined();
      expect(bodies).toHaveLength(2);
      expect(bodies[0].max_tokens).toBeGreaterThan(0);
      expect(bodies[1].max_completion_tokens).toBe(bodies[0].max_tokens);
      const review = await callCustomStructuredJSON(
        { ...request, privateOutput: true },
        { type: "object" },
        z.object({}),
      );
      expect(review).toMatchObject({ success: false, failure: "transport", httpStatus: 400 });
      expect(bodies).toHaveLength(3);
      expect(bodies[2]).toHaveProperty("max_tokens");
    } finally {
      server.stop(true);
    }
  });

  it("honors an already aborted non-streaming request without contacting the origin", async () => {
    process.env.RUN_ENV = "development";
    process.env.ALLOW_PRIVATE_NETWORK = "true";
    let requests = 0;
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch() {
        requests++;
        return Response.json({});
      },
    });
    try {
      const result = await callCustomText({
        endpointUrl: `http://127.0.0.1:${server.port}/v1`,
        apiKey: key,
        body: { model, messages: [] },
        logLabel: "fixture",
        abortSignal: AbortSignal.abort(),
      });
      expect(result.success).toBe(false);
      expect(requests).toBe(0);
    } finally {
      server.stop(true);
    }
  });
});

describe("custom Responses protocol", () => {
  useEnvSandbox(["RUN_ENV", "ALLOW_PRIVATE_NETWORK"]);

  async function round(adapter: CustomResponsesStreamAdapter, endpointUrl: string, state: StreamContext) {
    const chunks: ProcessedChunk[] = [];
    for await (const raw of adapter.startStream(
      { ...config(endpointUrl), topP: 0.9, seesImages: true, maxOutputTokens: 640 },
      state,
    )) {
      chunks.push(adapter.processChunk(raw));
    }
    return chunks;
  }

  const reason = { type: "reasoning", id: "rs_1", summary: [], encrypted_content: "opaque-fixture" };
  const usage = { input_tokens: 100, output_tokens: 12, input_tokens_details: { cached_tokens: 50 } };
  const call = { type: "function_call", id: "fc_1", call_id: "call_1", name: "inspect_fixture", arguments: "" };
  const reply = { type: "message", role: "assistant", content: [{ type: "output_text", text: "Ready." }] };
  const complete = { type: "response.completed", response: { status: "completed", output: [reply], usage } };

  it("keeps root-level text routes and discovers their models at the root", async () => {
    process.env.RUN_ENV = "development";
    process.env.ALLOW_PRIVATE_NETWORK = "true";
    const paths: string[] = [];
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(req) {
        const { pathname, search } = new URL(req.url);
        paths.push(pathname + search);
        if (pathname === "/models") return Response.json({ data: [] });
        if (pathname === "/chat/completions")
          return sse([{ choices: [{ delta: { content: "Ready." }, finish_reason: "stop" }] }]);
        if (pathname === "/responses") return sse([complete]);
        return new Response(null, { status: 404 });
      },
    });
    try {
      for (const path of ["chat/completions", "responses"]) {
        paths.length = 0;
        const endpointUrl = normalizeCustomEndpointUrlForStorage(
          "openai-compatible",
          `http://127.0.0.1:${server.port}/${path}/?region=x`,
        );
        expect(normalizeCustomEndpointUrlForStorage("openai-compatible", endpointUrl)).toBe(endpointUrl);
        expect(await validateCustomEndpointReachability({ apiStyle: "openai-compatible", endpointUrl })).toEqual({
          ok: true,
        });
        await collect(endpointUrl, context());
        await round(new CustomResponsesStreamAdapter(), endpointUrl, context());
        expect(paths).toEqual(["/models?region=x", "/chat/completions?region=x", "/responses?region=x"]);
      }
    } finally {
      server.stop(true);
    }
  });

  it("distinguishes a missing resource from a rejected request route in both formats", async () => {
    await initializeLocalizer();
    for (const [adapter, route] of [
      [new CustomStreamAdapter(), "/chat/completions"],
      [new CustomResponsesStreamAdapter(), "/responses"],
    ] as const) {
      const missing = adapter.handleProviderError(new Error("HTTP 404: Not Found"));
      const description = adapter.createErrorDescription(missing, "en-US");
      expect(description).toContain("404");
      expect(description).toContain(localizedCopy("en-US", "genai.custom.404_default_message"));
      for (const code of ["405", "501"]) {
        const rejected = adapter.handleProviderError(new Error(`HTTP ${code}`));
        expect(adapter.createErrorDescription(rejected, "en-US")).toContain(
          localizedCopy("en-US", "commands.providers.text_route_unsupported", { route, code }),
        );
      }
    }
  });

  it("routes the selected sibling even with a mirrored URL and a stale model name", async () => {
    process.env.RUN_ENV = "development";
    process.env.ALLOW_PRIVATE_NETWORK = "true";
    const provider = new CustomProvider();
    const stream = context();
    const state = stream.tomoriState;
    const paths: string[] = [];
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(req) {
        const body = (await req.json()) as Record<string, unknown>;
        const route = new URL(req.url).pathname;
        paths.push(route);
        if (body.model === "model-43" && route === "/v1/responses" && body.input && !body.messages)
          return sse([complete]);
        if (body.model === "model-42" && route === "/v1/chat/completions" && body.messages && !body.input) {
          return sse([{ choices: [{ index: 0, delta: { content: "Ready." }, finish_reason: "stop" }] }]);
        }
        return new Response(null, { status: 404 });
      },
    });
    state.llm.has_tools = false;
    state.llm.llm_provider = "custom:73";
    state.config.custom_endpoint_url = `http://127.0.0.1:${server.port}/v1`;
    state.config.custom_model_name = "old";
    state.config.custom_num_ctx = 16384;
    const lookup = spyOn(llmProviderRepo, "loadCustomEndpointByConnection").mockImplementation(
      async (connection, capability, id) => {
        if (connection !== 73 || capability !== "text") return null;
        return {
          num_ctx: id === 43 ? 4096 : 8192,
          model_name: `model-${id}`,
          endpoint_url: state.config.custom_endpoint_url,
          api_style: "openai-compatible",
          extra_config: id === 43 ? { text_request_format: "responses" } : {},
        } as never;
      },
    );
    try {
      for (const id of [42, 43, 42]) {
        state.llm.llm_id = id;
        const selected = await provider.createConfig(state, key);
        expect(selected.model).toBe(`model-${id}`);
        expect(selected.numCtx).toBe(id === 43 ? 4096 : 8192);
        expect(await resolveContextBudget(state)).toMatchObject({
          contextLength: selected.numCtx,
          outputReserve: selected.maxOutputTokens,
        });
        const result = await provider.streamToDiscord(
          stream.channel as Parameters<CustomProvider["streamToDiscord"]>[0],
          stream.client,
          state,
          selected,
          stream.contextItems,
          [],
          undefined,
          undefined,
          undefined,
          undefined,
          { holdResponseText: true, disableYouTubeProcessing: true, suppressUserErrors: true },
        );
        expect(result.status).toBe("completed");
        expect(result.pendingResponse?.text).toContain("Ready.");
      }
      expect(paths).toEqual(["/v1/chat/completions", "/v1/responses", "/v1/chat/completions"]);
    } finally {
      server.stop(true);
      lookup.mockRestore();
    }
  });

  it("replays private reasoning and interleaved calls once each with the original IDs", async () => {
    process.env.RUN_ENV = "development";
    process.env.ALLOW_PRIVATE_NETWORK = "true";
    const bodies: Record<string, unknown>[] = [];
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(req) {
        if (new URL(req.url).pathname !== "/v1/responses" || req.headers.get("authorization") !== `Bearer ${key}`)
          return new Response(null, { status: 404 });
        bodies.push((await req.json()) as Record<string, unknown>);
        if (bodies.length === 3) return Response.json({ error: { message: key, item: reason } }, { status: 400 });
        return bodies.length === 1
          ? sse([
              { type: "response.output_item.done", output_index: 0, item: reason },
              { type: "response.output_item.added", output_index: 1, item: call },
              { type: "response.output_item.added", output_index: 2, item: { ...call, id: "fc_2", call_id: "call_2" } },
              { type: "response.function_call_arguments.delta", output_index: 1, delta: '{"a":' },
              { type: "response.function_call_arguments.delta", output_index: 2, delta: '{"b":2}' },
              { type: "response.function_call_arguments.delta", output_index: 1, delta: "1}" },
              { type: "response.function_call_arguments.done", output_index: 2, arguments: '{"b":2}' },
              { type: "response.completed", response: { status: "completed", usage } },
            ])
          : sse([{ type: "response.output_text.delta", delta: "Ready." }, complete]);
      },
    });
    try {
      const adapter = new CustomResponsesStreamAdapter();
      const state = context();
      state.tomoriState.llm.sees_images = true;
      state.tomoriState.config.thinking_level = "high";
      state.contextItems[1].parts.push({
        type: "image",
        mimeType: "image/png",
        uri: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jG5kAAAAASUVORK5CYII=",
      });
      state.functionInteractionHistory = [];
      const url = `http://127.0.0.1:${server.port}/v1/responses/`;
      for (const [id, args] of [
        ["call_1", { a: 1 }],
        ["call_2", { b: 2 }],
      ] as const) {
        const chunks = await round(adapter, url, state);
        const tool = chunks[0];
        expect(chunks).toHaveLength(1);
        expect(tool.functionCall).toEqual({ id, name: "inspect_fixture", args });
        expect(normalizeProviderUsage(tool.metadata?.usage)).toEqual(
          id === "call_1" ? { inputTokens: 100, outputTokens: 12, cacheReadTokens: 50 } : null,
        );
        if (!tool.functionCall) throw new Error("Missing tool call");
        state.functionInteractionHistory.push({ functionCall: tool.functionCall, functionResponse: { ok: true } });
      }
      const result = await round(adapter, url, state);
      expect(result.map((chunk) => chunk.type)).toEqual(["text", "done"]);
      expect(result[0].content).toBe("Ready.");
      expect(result[1].metadata?.usage).toEqual(usage);
      expect(JSON.stringify([result, state, adapter])).not.toContain(reason.encrypted_content);
      expect(bodies).toHaveLength(2);
      expect(bodies[0]).toMatchObject({
        model,
        store: false,
        stream: true,
        max_output_tokens: 640,
        reasoning: { effort: "high" },
        tools: [{ type: "function", name: call.name, strict: false }],
      });
      expect(bodies[0]).not.toHaveProperty("messages");
      expect(JSON.stringify(bodies[0].input)).toContain("input_image");
      expect((bodies[1].input as unknown[]).slice(-5)).toEqual([
        reason,
        { ...call, arguments: '{"a":1}' },
        { ...call, id: "fc_2", call_id: "call_2", arguments: '{"b":2}' },
        ...["call_1", "call_2"].map((call_id) => ({ type: "function_call_output", call_id, output: '{"ok":true}' })),
      ]);
      const failure = await round(adapter, url, state);
      expect(failure[0].type).toBe("error");
      for (const value of [key, reason.id, reason.encrypted_content])
        expect(JSON.stringify(failure)).not.toContain(value);
      await round(adapter, url, context());
      expect(JSON.stringify(bodies.at(-1))).not.toContain(reason.encrypted_content);
    } finally {
      server.stop(true);
    }
  });

  it("isolates learned samplers and refuses to retry after output or tool activity", async () => {
    process.env.RUN_ENV = "development";
    process.env.ALLOW_PRIVATE_NETWORK = "true";
    const bodies: Record<string, unknown>[] = [];
    const rejection = { type: "error", code: "unsupported_parameter", param: "temperature", message: key };
    let events: unknown[] = [complete];
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(req) {
        bodies.push((await req.json()) as Record<string, unknown>);
        if (new URL(req.url).pathname.endsWith("/chat/completions"))
          return sse([{ choices: [{ delta: { content: "OK" } }] }]);
        return sse(bodies.length === 1 ? [rejection] : events);
      },
    });
    try {
      const url = `http://127.0.0.1:${server.port}/v1`;
      const adapter = new CustomResponsesStreamAdapter();
      await round(adapter, url, context());
      await round(adapter, url, context());
      await collect(url, context());
      expect(bodies.map((body) => body.temperature)).toEqual([0.7, undefined, undefined, 0.7]);
      for (const first of [
        { type: "response.output_text.delta", delta: "ok" },
        { type: "response.output_item.added", output_index: 0, item: call },
      ]) {
        events = [first, { ...rejection, param: "top_p" }];
        const count = bodies.length;
        const chunks = await round(adapter, url, context());
        expect(chunks.at(-1)?.type).toBe("error");
        expect(JSON.stringify(chunks)).not.toContain(key);
        expect(bodies.length).toBe(count + 1);
      }
      events = [{ type: "response.refusal.delta", delta: "private" }, complete];
      expect((await round(adapter, url, context()))[0].error?.type).toBe("content_blocked");
      events = [
        { type: "response.incomplete", response: { incomplete_details: { reason: "max_output_tokens" }, usage } },
      ];
      expect((await round(adapter, url, context()))[0].metadata).toMatchObject({ finishReason: "length", usage });
      events = [{ type: "response.output_item.done", output_index: 0, item: { ...call, arguments: "{}" } }];
      expect((await round(adapter, url, context()))[0].type).toBe("error");
      const finishedCall = { ...call, arguments: "{}" };
      for (const output of [
        [finishedCall, finishedCall],
        [{ ...finishedCall, name: "unavailable" }],
        [{ ...finishedCall, arguments: "{" }],
      ]) {
        events = [{ type: "response.completed", response: { status: "completed", output } }];
        expect((await round(adapter, url, context())).map((chunk) => chunk.type)).toEqual(["error"]);
      }
      events = [
        { type: "response.output_item.added", output_index: 0, item: finishedCall },
        { type: "response.completed", response: { status: "completed", output: [] } },
      ];
      expect((await round(adapter, url, context())).map((chunk) => chunk.type)).toEqual(["done"]);
      events = [{ type: "response.output_text.delta", delta: "hello" }, complete];
      const controller = new AbortController();
      const partial = adapter.startStream(config(url), { ...context(), abortSignal: controller.signal });
      expect(adapter.processChunk((await partial.next()).value).type).toBe("text");
      controller.abort();
      expect((await partial.next()).done).toBe(true);
      const count = bodies.length;
      expect(await round(adapter, url, { ...context(), abortSignal: AbortSignal.abort() })).toEqual([]);
      expect(bodies.length).toBe(count);
    } finally {
      server.stop(true);
    }
  });

  it("executes a preset search once and replays its result with the private Responses items", async () => {
    process.env.RUN_ENV = "development";
    process.env.ALLOW_PRIVATE_NETWORK = "true";
    const bodies: Record<string, unknown>[] = [];
    const search = { ...call, name: "web_search", arguments: JSON.stringify({ query: "Mirri" }) };
    const fields = {
      attribute_list: ["a", "b", "c", "d", "e", "f"],
      sample_dialogues_in: ["a", "b", "c", "d", "e"],
      sample_dialogues_out: ["a", "b", "c", "d", "e"],
    };
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(req) {
        if (new URL(req.url).pathname !== "/v1/responses") return new Response(null, { status: 404 });
        bodies.push((await req.json()) as Record<string, unknown>);
        return Response.json({
          status: "completed",
          output:
            bodies.length === 1
              ? [reason, search]
              : [{ ...reply, content: [{ type: "output_text", text: JSON.stringify(fields) }] }],
          usage,
        });
      },
    });
    const execute = spyOn(toolRegistry, "executeTool").mockResolvedValue({
      success: true,
      data: { result: "caretaker" },
    });
    try {
      const state = context();
      const result = await generatePresetFromPromptCustom(
        key,
        {
          characterName: "Mirri",
          characterDescription: "A telescope caretaker.",
          speechExamples: "Hello.",
          useWebSearch: true,
        },
        "en-US",
        {
          endpointUrl: `http://127.0.0.1:${server.port}/v1`,
          textRequestFormat: "responses",
          model,
          tools: [
            {
              type: "function",
              function: {
                name: search.name,
                parameters: { type: "object", properties: { query: { type: "string" } } },
              },
            },
          ],
          toolContext: {
            channel: state.channel as ToolContext["channel"],
            client: state.client,
            tomoriState: state.tomoriState,
            provider: "custom",
            locale: "en-US",
          },
        },
      );
      expect(execute).toHaveBeenCalledTimes(1);
      expect(execute.mock.calls[0].slice(0, 2)).toEqual([search.name, { query: "Mirri" }]);
      expect((bodies[1].input as unknown[]).slice(-3)).toEqual([
        reason,
        search,
        expect.objectContaining({
          type: "function_call_output",
          call_id: search.call_id,
          output: expect.stringContaining("caretaker"),
        }),
      ]);
      expect(result.preset?.tomori_nickname).toBe("Mirri");
      expect(JSON.stringify(result)).not.toContain(reason.encrypted_content);
    } finally {
      execute.mockRestore();
      server.stop(true);
    }
  });

  it("recovers length-limited text without dispatching truncated tool rounds or accepting filtered output", async () => {
    process.env.RUN_ENV = "development";
    process.env.ALLOW_PRIVATE_NETWORK = "true";
    let output: unknown[] = [
      reason,
      { ...reply, status: "incomplete", content: [{ type: "output_text", text: '{"ok":true,"unfinished":"x' }] },
    ];
    let cause = "max_output_tokens";
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch() {
        return Response.json({ status: "incomplete", incomplete_details: { reason: cause }, usage, output });
      },
    });
    try {
      const recorded: unknown[] = [];
      const request = {
        endpointUrl: `http://127.0.0.1:${server.port}/v1`,
        model,
        apiKey: key,
        systemPrompt: "task",
        userPrompt: "input",
        textRequestFormat: "responses" as const,
        onUsage: (value: unknown) => {
          recorded.push(value);
        },
      };
      const structured = await callCustomStructuredJSON(request, { type: "object" }, z.object({ ok: z.boolean() }));
      expect(structured).toEqual({ success: true, data: { ok: true } });
      expect(recorded).toEqual([normalizeProviderUsage(usage)]);
      output = [reason, reply];
      expect((await generateConversationSummaryCustom(request)).summary).toBe("Ready.");
      const replay = new Map<string, unknown[]>();
      const run = () =>
        callCustomText({
          ...request,
          logLabel: "fixture",
          replay,
          body: { model, messages: [], tools: config(request.endpointUrl).tools },
        });
      for (const args of ["{}", '{"a":']) {
        output = [reason, reply, { ...call, arguments: args }];
        expect(await run()).toMatchObject({
          success: true,
          data: { choices: [{ finish_reason: "length", message: { content: "Ready.", tool_calls: [] } }] },
        });
        expect(replay.size).toBe(0);
      }
      output = [reply];
      cause = "content_filter";
      const filtered = await run();
      expect(filtered.success && filtered.data.choices?.[0].message).toEqual({ refusal: true });
    } finally {
      server.stop(true);
    }
  });

  it("uses Responses for structured data and summaries without switching routes on 404", async () => {
    process.env.RUN_ENV = "development";
    process.env.ALLOW_PRIVATE_NETWORK = "true";
    const bodies: Record<string, unknown>[] = [];
    const paths: string[] = [];
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(req) {
        paths.push(new URL(req.url).pathname);
        const body = (await req.json()) as Record<string, unknown>;
        bodies.push(body);
        if (body.stream) return new Response(key, { status: 404 });
        return Response.json({
          status: "completed",
          output: [
            reason,
            { ...reply, content: [{ type: "output_text", text: body.text ? '{"ok":true}' : "Summary." }] },
          ],
          usage,
        });
      },
    });
    try {
      const endpointUrl = `http://127.0.0.1:${server.port}/v1`;
      const request = {
        endpointUrl,
        model,
        apiKey: key,
        systemPrompt: "task",
        userPrompt: "input",
        textRequestFormat: "responses" as const,
      };
      const result = await callCustomStructuredJSON(request, { type: "object" }, z.object({ ok: z.boolean() }));
      expect(result).toEqual({ success: true, data: { ok: true } });
      expect(bodies[0]).toMatchObject({ text: { format: { type: "json_schema" } }, store: false, stream: false });
      expect((await generateConversationSummaryCustom(request)).summary).toBe("Summary.");
      const failure = await round(new CustomResponsesStreamAdapter(), endpointUrl, context());
      expect(failure[0].error?.code).toBe("404");
      expect(JSON.stringify(failure)).not.toContain(key);
      expect(paths).toEqual(Array(3).fill("/v1/responses"));
    } finally {
      server.stop(true);
    }
  });
});
