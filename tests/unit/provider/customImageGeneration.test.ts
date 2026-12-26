import { beforeAll, describe, expect, it, spyOn } from "bun:test";
import { customEndpointSchema } from "@/types/db/schema";
import { generateCustomImageViaEndpoint } from "@/providers/custom/customEndpointDispatcher";
import { createProviderToolFailure } from "@/utils/provider/providerToolFailure";
import * as remote from "@/utils/security/userRemoteFetch";
import { initializeLocalizer } from "@/utils/text/localizer";
import { useEnvSandbox } from "../../helpers/env";
import { localizedCopy } from "../../helpers/localeCases";

describe("custom image generation", () => {
  beforeAll(initializeLocalizer);
  useEnvSandbox(["RUN_ENV", "ALLOW_PRIVATE_NETWORK"]);

  it("routes each model by its declared format and preserves chat image MIME types", async () => {
    process.env.RUN_ENV = "development";
    const calls: Array<{ path: string; authorization: string | null; body: Record<string, unknown> }> = [];
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const path = new URL(request.url).pathname;
        calls.push({ path, authorization: request.headers.get("authorization"), body: await request.json() });
        if (/images\/(?:generations|edits)$/.test(path) && !/^\d+x\d+$/.test(String(calls.at(-1)?.body.size))) {
          return Response.json({ error: { code: "BAD_REQUEST" } }, { status: 400 });
        }
        return Response.json(
          path.endsWith("chat/completions")
            ? {
                choices: [
                  {
                    finish_reason: "stop",
                    message: {
                      content: null,
                      images: [{ type: "image_url", image_url: { url: "data:image/jpeg;base64,QUJD" } }],
                    },
                  },
                ],
              }
            : { data: [{ b64_json: "QUJD" }] },
        );
      },
    });
    process.env.ALLOW_PRIVATE_NETWORK = `127.0.0.1:${server.port}`;
    try {
      const reference = { mimeType: "image/png", data: "REVG" };
      const cases: Array<[format: string | undefined, aspectRatio: string, references?: Array<typeof reference>]> = [
        [undefined, "1:1", Array.from({ length: 17 }, () => reference)],
        [undefined, "3:2"],
        ["chat-completions", "3:2", [reference]],
      ];
      for (const [format, aspectRatio, referenceImages] of cases) {
        const endpoint = customEndpointSchema.parse({
          connection_id: 1,
          server_id: 7,
          label: "home-engine",
          capability: "image",
          api_style: "openai-compatible",
          endpoint_url: `http://127.0.0.1:${server.port}/v1/`,
          model_name: "arbitrary-image-model",
          extra_config: format ? { image_request_format: format } : {},
        });
        const result = await generateCustomImageViaEndpoint({
          endpoint,
          apiKey: "fixture-client-key",
          prompt: "Draw a circle",
          aspectRatio,
          referenceImages,
        });
        expect(result).toMatchObject({ imageData: "QUJD", mimeType: format ? "image/jpeg" : "image/png" });
      }
      expect(calls.map((call) => call.path)).toEqual([
        "/v1/images/edits",
        "/v1/images/generations",
        "/v1/chat/completions",
      ]);
      expect(calls.every((call) => call.authorization === "Bearer fixture-client-key")).toBe(true);
      expect(calls[0]?.body).toMatchObject({
        model: "arbitrary-image-model",
        prompt: "Draw a circle",
        size: "1024x1024",
        images: Array.from({ length: 16 }, () => ({ image_url: "data:image/png;base64,REVG" })),
      });
      expect(calls[1]?.body.size).toBe("1536x1024");
      expect(calls[1]?.body).not.toHaveProperty("images");
      for (const call of calls) expect(call.body).not.toHaveProperty("reference_images");
      expect(calls[2]?.body).toMatchObject({
        model: "arbitrary-image-model",
        stream: false,
        modalities: ["image", "text"],
        image_config: { aspect_ratio: "3:2" },
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: "Draw a circle" },
              { type: "image_url", image_url: { url: "data:image/png;base64,REVG" } },
            ],
          },
        ],
      });
    } finally {
      server.stop(true);
    }
  });

  it.each([
    { model: "gpt-image-2", ratio: "1:1", playful: true, path: "images/generations", size: "816x816", quality: "low" },
    { model: "gpt-image-2", ratio: "3:2", playful: true, path: "images/edits", size: "1008x672", quality: "low" },
    { model: "gpt-image-2", ratio: "3:2", playful: false, path: "images/generations", size: "1536x1024" },
    { model: "gpt-image-2-preview", ratio: "1:1", playful: true, path: "images/generations", size: "1024x1024" },
    { model: "gpt-image-2", ratio: "3:2", playful: true, path: "chat/completions" },
  ])("sizes $model $ratio requests via $path with playful=$playful", async (test) => {
    const chat = test.path === "chat/completions";
    const endpoint = customEndpointSchema.parse({
      connection_id: 1,
      server_id: 7,
      label: "home-engine",
      capability: "image",
      api_style: "openai-compatible",
      endpoint_url: "https://images.example.com/v1",
      model_name: test.model,
      extra_config: chat ? { image_request_format: "chat-completions" } : {},
    });
    const transport = spyOn(remote, "fetchUserRemoteUrl").mockResolvedValue(
      Response.json(chat ? { choices: [] } : { data: [{ b64_json: "QUJD" }] }),
    );
    try {
      await generateCustomImageViaEndpoint({
        endpoint,
        apiKey: "fixture-client-key",
        prompt: "Draw a circle",
        aspectRatio: test.ratio,
        playfulInteraction: test.playful,
        referenceImages: test.path === "images/edits" ? [{ mimeType: "image/png", data: "REVG" }] : undefined,
      });
      const [url, init] = transport.mock.calls[0];
      expect(url).toBe(`${endpoint.endpoint_url}/${test.path}`);
      const body: Record<string, unknown> = JSON.parse(String(init?.body));
      expect(body.size).toBe(test.size);
      expect(body.quality).toBe(test.quality);
      if (chat) expect(body.image_config).toEqual({ aspect_ratio: test.ratio });
    } finally {
      transport.mockRestore();
    }
  });

  it("rejects malformed images and preserves provider refusals without exposing credentials", async () => {
    process.env.RUN_ENV = "development";
    let payload: unknown = {};
    let status = 200;
    const apiKey = "fixture-private-client-key";
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch() {
        return Response.json(payload, { status });
      },
    });
    process.env.ALLOW_PRIVATE_NETWORK = `127.0.0.1:${server.port}`;
    const endpoint = customEndpointSchema.parse({
      connection_id: 1,
      label: "home-engine",
      capability: "image",
      api_style: "openai-compatible",
      endpoint_url: `http://127.0.0.1:${server.port}/v1`,
      model_name: "arbitrary-image-model",
      extra_config: { image_request_format: "chat-completions" },
    });
    const generate = () =>
      generateCustomImageViaEndpoint({ endpoint, apiKey, prompt: "Draw a circle", aspectRatio: "1:1" });
    try {
      for (const url of [
        42,
        "data:text/html;base64,QUJD",
        "data:image/png;base64,invalid!",
        "file:///private/image.png",
      ]) {
        payload = { choices: [{ message: { images: [{ image_url: { url } }] } }] };
        await expect(generate()).rejects.toThrow();
      }
      payload = { choices: [{ finish_reason: "content_filter", message: { content: null } }] };
      await expect(generate()).rejects.toMatchObject({ code: "content_filter" });
      payload = { choices: [{ message: { content: "No image" } }] };
      expect(await generate()).toMatchObject({ imageData: null });
      status = 401;
      payload = { error: { message: `Rejected ${apiKey}` } };
      const error: unknown = await generate().catch((failure: unknown) => failure);
      expect(error).toMatchObject({ status: 401 });
      expect((error as Error).message).not.toContain(apiKey);

      status = 400;
      payload = { error: { message: `Model is a chat model. Use /v1/chat/completions. Rejected ${apiKey}` } };
      const imagesEndpoint = { ...endpoint, extra_config: {} };
      const mismatch = await generateCustomImageViaEndpoint({
        endpoint: imagesEndpoint,
        apiKey,
        prompt: "Draw a circle",
        aspectRatio: "1:1",
      }).catch((failure: unknown) => failure);
      const failure = createProviderToolFailure(mismatch, {
        locale: "en-US",
        provider: "custom",
        credentialScope: "personal",
      });
      expect(failure.failure).toMatchObject({
        code: "image_chat_completions_required",
        suggestedActions: [localizedCopy("en-US", "genai.tips.image_chat_completions_personal")],
      });
      expect(JSON.stringify(failure)).not.toContain(apiKey);
      const chatFailure = await generate().catch((failure: unknown) => failure);
      expect(createProviderToolFailure(chatFailure, { locale: "en-US", provider: "custom" }).failure?.code).toBe("400");
    } finally {
      server.stop(true);
    }
  });
});
