import * as imageCapabilities from "@/tools/functionCalls/generateImageToolCapabilities";
import { afterEach, beforeAll, expect, it, mock, spyOn } from "bun:test";
import type { ButtonInteraction, Client } from "discord.js";
import { PeekProfilePictureTool } from "@/tools/functionCalls/peekProfilePictureTool";
import { GenerateImageTool } from "@/tools/functionCalls/generateImageTool";
import { GenerateVideoTool } from "@/tools/functionCalls/generateVideoTool";
import type { ToolContext } from "@/types/tool/interfaces";
import type { RestrictedDetailModal } from "@/types/discord/embed";
import * as avatars from "@/utils/discord/avatarResolver";
import * as credentials from "@/utils/provider/credentialResolver";
import { ProviderRequestDeniedError } from "@/utils/provider/providerUsage";
import * as imageQuota from "@/utils/quota/imageQuotaManager";
import * as naiModels from "@/utils/image/naiDiffusionModels";
import * as naiGeneration from "@/utils/image/naiImageGeneration";
import {
  customEndpointSchema,
  savedProviderConfigSchema,
  userSavedProviderConfigSchema,
  videoGenerationModelSchema,
} from "@/types/db/schema";
import { llmModelRepo } from "@/utils/db/repositories";
import { log } from "@/utils/misc/logger";
import { initializeLocalizer } from "@/utils/text/localizer";
import { createPersona } from "../../helpers/fixtures";
import { createRouteInteraction } from "../../helpers/routeInteraction";
import { STUB_PUBLIC_HOST, stubGlobalFetch } from "../../helpers/fetchStub";

beforeAll(initializeLocalizer);
afterEach(() => mock.restore());

const context: ToolContext = {
  channel: { id: "fixture-channel" } as ToolContext["channel"],
  client: {} as Client,
  tomoriState: createPersona({
    config: { imagegen_enabled: true, diffusion_model_id: 1, videogen_enabled: true, video_model_id: 2 },
  }),
  locale: "en-US",
  provider: "custom:1",
  userId: "fixture-user",
  internalUserId: 1,
  guildId: "fixture-guild",
  suppressProgressNotices: true,
};

it("counts unresolved avatar targets as expected failures and preserves unexpected processing errors", async () => {
  const errors = spyOn(log, "error").mockResolvedValue(undefined);
  const warnings = spyOn(log, "warn").mockImplementation(() => {});
  const resolve = spyOn(avatars, "resolveAvatarByIdentity");
  for (const [message, expected] of [
    ["No user found matching Mirri", true],
    ["Unexpected avatar decoder failure", false],
  ] as const) {
    errors.mockClear();
    warnings.mockClear();
    resolve.mockRejectedValue(new Error(message));
    const result = await new PeekProfilePictureTool().execute({ target_identity: "Mirri" }, context);
    expect(result.success).toBe(false);
    expect(errors.mock.calls.length).toBe(expected ? 0 : 1);
    expect(warnings.mock.calls.length).toBe(expected ? 1 : 0);
  }
});

it("classifies real custom image HTTP failures without hiding malformed-request incidents", async () => {
  spyOn(credentials, "resolveCapabilityCredentials").mockResolvedValue({
    provider: "custom:1",
    source: "personal",
    apiKey: "fixture-key",
    keyVersion: 1,
    modelId: 1,
    savedConfig: userSavedProviderConfigSchema.parse({
      user_id: 1,
      provider: "custom:1",
      api_key: null,
      llm_id: null,
      diffusion_model_id: 1,
      embedding_model_id: null,
      nai_diffusion_model_id: null,
      nai_preset_name: null,
    }),
    customEndpoint: customEndpointSchema.parse({
      connection_id: 1,
      custom_endpoint_id: 1,
      server_id: null,
      user_id: 1,
      capability: "image",
      api_style: "openai-compatible",
      label: "Fixture",
      endpoint_url: `https://${STUB_PUBLIC_HOST}/v1`,
      requires_auth: false,
    }),
  });
  const model: imageCapabilities.ImageToolModel = {
    source: "personal",
    provider: "custom:1",
    providerLabel: "Fixture",
    modelId: 1,
    name: "fixture/model",
    kind: "image",
    enabled: true,
    purpose: "Fixture",
    textToImage: true,
    imageToImage: false,
    inpaint: false,
    outpaint: false,
    negativePrompt: false,
  };
  spyOn(imageCapabilities, "resolveImageToolModels").mockResolvedValue([model]);
  const errors = spyOn(log, "error").mockResolvedValue(undefined);
  const warnings = spyOn(log, "warn").mockImplementation(() => {});
  let responseStatus = 401;
  const fetch = stubGlobalFetch(
    async () => new Response("UPSTREAM_FAILURE", { status: responseStatus, statusText: "Fixture status fixture-key" }),
  );
  for (const status of [401, 403, 422]) {
    responseStatus = status;
    errors.mockClear();
    warnings.mockClear();
    fetch.mockClear();
    const result = await new GenerateImageTool().execute({ model: model.name, prompt: "fixture prompt" }, context);
    expect(result.success).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(result.failure?.code).toBe(String(status));
    expect(errors.mock.calls.length).toBe(status === 422 ? 1 : 0);
    expect(warnings.mock.calls.length).toBe(status === 422 ? 0 : 1);
    expect(result.error).not.toContain("UPSTREAM_FAILURE");
  }
  const details: RestrictedDetailModal[] = [];
  const owner = createRouteInteraction({ isManager: false });
  const result = await new GenerateImageTool().generate(
    { model: model.name, prompt: "fixture prompt" },
    { ...context, userId: owner.user.id },
    (detail) => details.push(detail),
  );
  expect(details).toHaveLength(1);
  expect(details[0].content).toContain("UPSTREAM_FAILURE");
  expect(details[0].content).not.toContain("fixture-key");
  expect(details[0].access.canOpen(owner as unknown as ButtonInteraction)).toBe(true);
  expect(details[0].access.deniedKey).toBe("genai.error_detail.personal_only");
  expect(JSON.stringify(result)).not.toContain("UPSTREAM_FAILURE");
});

it("restricts NovelAI server errors to managers and omits details for local denials", async () => {
  const model: imageCapabilities.ImageToolModel = {
    source: "server",
    provider: "novelai",
    providerLabel: "NovelAI",
    modelId: 3,
    name: "nai-diffusion-5-full",
    kind: "image-nai",
    enabled: true,
    purpose: "Illustrations",
    textToImage: true,
    imageToImage: false,
    inpaint: false,
    outpaint: false,
    negativePrompt: true,
  };
  spyOn(imageCapabilities, "resolveImageToolModels").mockResolvedValue([model]);
  spyOn(credentials, "resolveCapabilityCredentials").mockResolvedValue({
    provider: model.provider,
    source: model.source,
    apiKey: "fixture-nai-key",
    keyVersion: 1,
    modelId: model.modelId,
    savedConfig: savedProviderConfigSchema.parse({
      server_id: context.tomoriState.server_id,
      provider: model.provider,
      api_key: Buffer.from("stored-key"),
      llm_id: null,
      diffusion_model_id: null,
      embedding_model_id: null,
      nai_diffusion_model_id: model.modelId,
      nai_preset_name: null,
    }),
  });
  spyOn(imageQuota, "reserveImageQuota").mockResolvedValue({ allowed: true, reservation: null });
  spyOn(naiModels, "resolveNaiDiffusionModel").mockResolvedValue({
    diffusionModelId: model.modelId,
    codename: model.name,
    source: "override",
  });
  spyOn(log, "error").mockResolvedValue(undefined);
  spyOn(naiGeneration, "generateNovelAiImage")
    .mockRejectedValueOnce(new ProviderRequestDeniedError(undefined, () => ({ titleKey: "denied", description: "" })))
    .mockRejectedValueOnce(new Error("UPSTREAM_NAI_FAILURE fixture-nai-key"));
  const details: RestrictedDetailModal[] = [];
  const generate = () =>
    new GenerateImageTool().generate({ model: model.name, prompt: "fixture prompt" }, context, (detail) =>
      details.push(detail),
    );
  await generate();
  expect(details).toHaveLength(0);
  const result = await generate();
  expect(details).toHaveLength(1);
  expect(details[0].content).toContain("UPSTREAM_NAI_FAILURE");
  expect(details[0].content).not.toContain("fixture-nai-key");
  expect(details[0].access.deniedKey).toBe("genai.error_detail.manage_server_only");
  expect(JSON.stringify(result)).not.toContain("UPSTREAM_NAI_FAILURE");
});

it("reports Z.ai video HTTP failures once with scrubbed provider details and the correct severity", async () => {
  const apiKey = "fixture-zai-credential";
  spyOn(credentials, "resolveCapabilityCredentials").mockResolvedValue({
    provider: "zai",
    source: "personal",
    apiKey,
    keyVersion: 1,
    modelId: 2,
    savedConfig: userSavedProviderConfigSchema.parse({
      user_id: 1,
      provider: "zai",
      api_key: null,
      llm_id: null,
      diffusion_model_id: null,
      embedding_model_id: null,
      nai_diffusion_model_id: null,
      nai_preset_name: null,
    }),
  });
  spyOn(llmModelRepo, "loadVideoGenerationModelById").mockResolvedValue(
    videoGenerationModelSchema.parse({ video_model_id: 2, provider: "zai", codename: "cogvideox-3" }),
  );
  const errors = spyOn(log, "error").mockResolvedValue(undefined);
  const warnings = spyOn(log, "warn").mockImplementation(() => {});
  const metrics = spyOn(log, "metric").mockImplementation(() => {});
  let responseStatus = 401;
  let responseBody = "UPSTREAM_ZAI_DETAIL";
  const fetch = stubGlobalFetch(
    async () => new Response(`${responseBody} ${apiKey}`, { status: responseStatus, statusText: "Fixture status" }),
  );
  for (const status of [401, 403, 400, 422]) {
    responseStatus = status;
    responseBody = status === 400 ? "UPSTREAM_ZAI_DETAIL content blocked" : "UPSTREAM_ZAI_DETAIL";
    errors.mockClear();
    warnings.mockClear();
    metrics.mockClear();
    fetch.mockClear();
    const result = await new GenerateVideoTool().execute({ prompt: "fixture prompt" }, context);
    expect(result.success).toBe(false);
    expect(result.failure?.code).toBe(String(status));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(errors.mock.calls.length).toBe(status === 422 ? 1 : 0);
    expect(warnings.mock.calls.length).toBe(status === 422 ? 0 : 1);
    expect(metrics.mock.calls.length).toBe(status === 422 ? 0 : 1);
    const recorded = status === 422 ? errors.mock.calls[0] : warnings.mock.calls[0];
    expect(recorded?.[1]).toMatchObject({ status, message: expect.stringContaining("UPSTREAM_ZAI_DETAIL") });
    expect(recorded?.[2]?.metadata).toMatchObject({ provider: "zai" });
    const error = recorded?.[1];
    expect(error).toBeInstanceOf(Error);
    if (!(error instanceof Error)) throw new Error("Missing diagnostic error");
    expect(error.message + error.stack).not.toContain(apiKey);
    expect(JSON.stringify(result)).not.toContain("UPSTREAM_ZAI_DETAIL");
    expect(JSON.stringify(result)).not.toContain(apiKey);
  }
});
