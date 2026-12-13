import { afterEach, beforeAll, expect, it, mock, spyOn } from "bun:test";
import type { Client } from "discord.js";
import type { ToolContext } from "@/types/tool/interfaces";
import { customEndpointSchema, userSavedProviderConfigSchema } from "@/types/db/schema";
import * as avatars from "@/utils/discord/avatarResolver";
import * as credentials from "@/utils/provider/credentialResolver";
import { log } from "@/utils/misc/logger";
import * as realRemoteFetch from "@/utils/security/userRemoteFetch";
import { initializeLocalizer } from "@/utils/text/localizer";
import { createLlmRow, createPersona } from "../../helpers/fixtures";
import { createScopedModuleMocker } from "../../helpers/mockSurface";

const requestedUrls: string[] = [];
const remoteFetch = mock(async (input: RequestInfo | URL, _init?: RequestInit) => {
  requestedUrls.push(String(input));
  return Response.json({ choices: [{ message: { content: "A fixture avatar." } }] });
});
const scopedMock = createScopedModuleMocker(mock, { "@/utils/security/userRemoteFetch": realRemoteFetch });
scopedMock.module("@/utils/security/userRemoteFetch", () => ({ ...realRemoteFetch, fetchUserRemoteUrl: remoteFetch }));

const { PeekProfilePictureTool } = await import("@/tools/functionCalls/peekProfilePictureTool");

beforeAll(initializeLocalizer);
afterEach(() => {
  requestedUrls.length = 0;
  remoteFetch.mockClear();
  mock.restore();
});

function contextForVisionProvider(provider: string): ToolContext {
  const visionLlm = createLlmRow({ llm_id: 9, llm_provider: provider, llm_codename: "fixture/vision" });
  return {
    channel: { id: "fixture-channel" } as ToolContext["channel"],
    client: {} as Client,
    tomoriState: createPersona({ llm: createLlmRow({ sees_images: false }), vision_llm: visionLlm }),
    locale: "en-US",
    provider: "google",
    userId: "fixture-user",
    internalUserId: 1,
    guildId: "fixture-guild",
    suppressProgressNotices: true,
  };
}

it("sends a non-vision persona's avatar only to the vision provider's own endpoint", async () => {
  spyOn(log, "error").mockResolvedValue(undefined);
  spyOn(log, "warn").mockImplementation(() => {});
  spyOn(avatars, "resolveAvatarByIdentity").mockResolvedValue({
    sourceType: "user",
    username: "Juno",
    avatarUrl: "data:image/png;base64,aW1hZ2U=",
  });

  for (const [provider, expectedUrl] of [
    ["nvidia", "https://integrate.api.nvidia.com/v1/chat/completions"],
    ["nonexistent-provider", null],
  ] as const) {
    requestedUrls.length = 0;
    remoteFetch.mockClear();
    spyOn(credentials, "resolveCapabilityCredentials").mockResolvedValue({
      provider,
      source: "personal",
      apiKey: "fixture-vision-key",
      keyVersion: 1,
      modelId: 9,
      savedConfig: userSavedProviderConfigSchema.parse({
        user_id: 1,
        provider,
        api_key: null,
        llm_id: null,
        diffusion_model_id: null,
        embedding_model_id: null,
        nai_diffusion_model_id: null,
        nai_preset_name: null,
      }),
    });

    const retiredReason = "Fixture analysis rationale";
    const result = await new PeekProfilePictureTool().execute(
      { target_identity: "Juno", reason: retiredReason },
      contextForVisionProvider(provider),
    );

    expect(result.success).toBe(expectedUrl !== null);
    expect(requestedUrls).toEqual(expectedUrl ? [expectedUrl] : []);
    if (expectedUrl) {
      const body = remoteFetch.mock.calls[0]?.[1]?.body;
      expect(typeof body).toBe("string");
      expect(String(body)).not.toContain(retiredReason);
    }
  }
});

it("sends the labeled banner and avatar together to the personal vision model's Responses route", async () => {
  const provider = "custom:17";
  const apiKey = "fixture-vision-key";
  const avatarUrl = "data:image/png;base64,YXZhdGFy";
  const bannerUrl = "data:image/png;base64,YmFubmVy";
  spyOn(avatars, "resolveAvatarByIdentity").mockResolvedValue({
    sourceType: "user",
    username: "Juno",
    avatarUrl,
    bannerUrl,
  });
  spyOn(credentials, "resolveCapabilityCredentials").mockResolvedValue({
    provider,
    source: "personal",
    apiKey,
    keyVersion: 1,
    modelId: 9,
    customEndpoint: customEndpointSchema.parse({
      custom_endpoint_id: 4,
      connection_id: 17,
      user_id: 1,
      server_id: null,
      label: "vision",
      capability: "text",
      api_style: "openai-compatible",
      endpoint_url: "https://vision.example.invalid/v1",
      model_ref_id: 9,
      model_name: "vision-model",
      sees_images: true,
      extra_config: { text_request_format: "responses" },
    }),
    savedConfig: userSavedProviderConfigSchema.parse({
      user_id: 1,
      provider,
      api_key: Buffer.from(apiKey),
      vision_llm_id: 9,
      llm_id: null,
      diffusion_model_id: null,
      embedding_model_id: null,
      nai_diffusion_model_id: null,
      nai_preset_name: null,
    }),
  });
  remoteFetch.mockResolvedValueOnce(
    Response.json({
      status: "incomplete",
      incomplete_details: { reason: "max_output_tokens" },
      output: [
        {
          type: "message",
          role: "assistant",
          status: "incomplete",
          content: [{ type: "output_text", text: "fixture-caption" }],
        },
      ],
    }),
  );
  const run = () =>
    new PeekProfilePictureTool().execute({ target_identity: "Juno" }, contextForVisionProvider(provider));
  const result = await run();
  expect(result).toMatchObject({ success: true, message: "fixture-caption" });
  expect(remoteFetch).toHaveBeenCalledTimes(1);
  const [url, init] = remoteFetch.mock.calls[0];
  expect(String(url)).toBe("https://vision.example.invalid/v1/responses");
  expect(new Headers(init?.headers).get("Authorization")).toBe(`Bearer ${apiKey}`);
  expect(JSON.parse(String(init?.body))).toMatchObject({
    model: "vision-model",
    store: false,
    stream: false,
    max_output_tokens: 1024,
    input: [
      {
        role: "user",
        content: [
          { type: "input_text" },
          { type: "input_text", text: expect.any(String) },
          { type: "input_image", image_url: bannerUrl },
          { type: "input_text", text: expect.any(String) },
          { type: "input_image", image_url: avatarUrl },
        ],
      },
    ],
  });
  spyOn(log, "error").mockResolvedValue(undefined);
  spyOn(log, "warn").mockImplementation(() => {});
  const canary = "private-upstream-detail";
  remoteFetch.mockResolvedValueOnce(new Response(`${apiKey} ${canary}`, { status: 401 }));
  const failure = await run();
  expect(failure.success).toBe(false);
  expect(JSON.stringify(failure)).not.toContain(canary);
  expect(JSON.stringify(failure)).not.toContain(apiKey);
  expect(remoteFetch).toHaveBeenCalledTimes(2);
});
