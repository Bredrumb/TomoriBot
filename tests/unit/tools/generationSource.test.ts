import { afterEach, beforeAll, expect, it, mock, spyOn } from "bun:test";
import { AttachmentBuilder, type Client, type Message } from "discord.js";
import sharp from "sharp";
import { GenerateImageTool } from "@/tools/functionCalls/generateImageTool";
import * as imageCapabilities from "@/tools/functionCalls/generateImageToolCapabilities";
import { GenerateVideoTool } from "@/tools/functionCalls/generateVideoTool";
import { customEndpointSchema, userSavedProviderConfigSchema, videoGenerationModelSchema } from "@/types/db/schema";
import type { ToolContext } from "@/types/tool/interfaces";
import * as comfyUi from "@/providers/custom/customComfyUiEndpoint";
import * as dispatcher from "@/providers/custom/customEndpointDispatcher";
import { configRepository, llmModelRepo } from "@/utils/db/repositories";
import * as delivery from "@/utils/discord/webhook/toolMediaDelivery";
import * as minimalNoticeBodies from "@/utils/discord/minimalNoticeBodies";
import * as naiModels from "@/utils/image/naiDiffusionModels";
import * as naiGeneration from "@/utils/image/naiImageGeneration";
import * as credentials from "@/utils/provider/credentialResolver";
import * as extractor from "@/utils/image/imageExtractor";
import { MessageIdMap } from "@/utils/text/messageIdMap";
import { initializeLocalizer } from "@/utils/text/localizer";
import { createPersona } from "../../helpers/fixtures";
import { localizedProse } from "../../helpers/localeCases";

let png: Buffer;
beforeAll(async () => {
  await initializeLocalizer();
  png = await sharp({ create: { width: 1, height: 1, channels: 4, background: "white" } })
    .png()
    .toBuffer();
});
afterEach(() => mock.restore());

function createGenerationFixture() {
  const context: ToolContext = {
    channel: { id: "fixture-channel" } as ToolContext["channel"],
    client: {} as Client,
    tomoriState: createPersona({ config: { imagegen_enabled: true, videogen_enabled: true } }),
    locale: "en-US",
    provider: "openrouter",
    userId: "200000000000000002",
    suppressProgressNotices: true,
  };
  const endpoint = customEndpointSchema.parse({
    connection_id: 1,
    custom_endpoint_id: 1,
    server_id: null,
    user_id: 1,
    capability: "image",
    api_style: "openai-compatible",
    label: "Fixture endpoint",
    model_name: "fixture/endpoint-model",
    endpoint_url: "https://endpoint.invalid/v1",
    requires_auth: false,
    extra_config: { image_modes: { txt2img: true, img2img: true } },
  });
  spyOn(credentials, "resolveCapabilityCredentials").mockImplementation(async (_server, capability) => {
    const provider = capability === "image-nai" ? "novelai" : "custom:1";
    return {
      provider,
      source: "personal",
      apiKey: "synthetic-credential",
      keyVersion: 1,
      modelId: capability === "video" ? 2 : capability === "image-nai" ? 3 : 1,
      ...(capability === "image-nai" ? {} : { customEndpoint: endpoint }),
      savedConfig: userSavedProviderConfigSchema.parse({
        user_id: 1,
        provider,
        api_key: null,
        llm_id: null,
        diffusion_model_id: 1,
        embedding_model_id: null,
        nai_diffusion_model_id: capability === "image-nai" ? 3 : null,
        nai_preset_name: null,
      }),
    };
  });
  const custom: imageCapabilities.ImageToolModel = {
    name: "fixture/endpoint-model",
    kind: "image",
    source: "personal",
    modelId: 1,
    provider: "custom:1",
    providerLabel: "Fixture endpoint",
    purpose: "Illustrations",
    enabled: true,
    ...imageCapabilities.resolveCustomEndpointImageCapabilities(endpoint),
  };
  const novelai: imageCapabilities.ImageToolModel = {
    ...custom,
    name: "nai-diffusion-5-full",
    referenceLimit: undefined,
    kind: "image-nai",
    provider: "novelai",
    modelId: 3,
    providerLabel: "NovelAI",
    negativePrompt: true,
    imageToImage: true,
  };
  spyOn(imageCapabilities, "resolveImageToolModels").mockResolvedValue([custom, novelai]);
  spyOn(llmModelRepo, "loadVideoGenerationModelById").mockResolvedValue(
    videoGenerationModelSchema.parse({ video_model_id: 2, provider: "custom:1", codename: "fixture/catalog-model" }),
  );
  const generateStandard = spyOn(dispatcher, "generateCustomImageViaEndpoint").mockImplementation(async () => ({
    imageData: png.toString("base64"),
    mimeType: "image/png",
  }));
  spyOn(comfyUi, "generateComfyUiVideoViaEndpoint").mockResolvedValue({
    videoData: Buffer.from("video"),
    mimeType: "video/mp4",
  });
  spyOn(naiModels, "resolveNaiDiffusionModel").mockResolvedValue({
    diffusionModelId: 3,
    codename: "nai-diffusion-5-full",
    source: "override",
  });
  const generate = spyOn(naiGeneration, "generateNovelAiImage").mockImplementation(async () => png);
  const send = spyOn(delivery, "sendToolMediaPost").mockResolvedValue({ id: "300000000000000003" } as Message);
  const record = spyOn(minimalNoticeBodies, "recordMinimalNoticeRef").mockResolvedValue(undefined);
  return { context, endpoint, custom, novelai, generateStandard, generate, send, record };
}

it("expands a style once for each image pipeline and keeps its body out of chat history and tool results", async () => {
  const { context, custom, novelai, generateStandard, generate, record, send } = createGenerationFixture();
  const style = {
    name: "Rainy Afternoon",
    purpose: "Nostalgic scenes",
    prompt: "watercolor, {muted colors}\nSoft shadows.",
  };
  const styles = spyOn(configRepository, "loadImageStyleSnippets").mockResolvedValue([style]);
  context.tomoriState.config.image_default_positive_tags = ["best quality"];
  const tool = new GenerateImageTool();
  for (const model of [custom, novelai]) {
    const result = await tool.execute(
      { prompt: "station", model: model.name, style_snippet: style.name.toLowerCase() },
      context,
    );
    expect(result.success).toBe(true);
    expect(styles).toHaveBeenLastCalledWith(context.tomoriState.server_id);
    const prompt = (model === custom ? generateStandard : generate).mock.calls.at(-1)?.[0].prompt;
    expect(prompt).toContain(`best quality, ${style.prompt}`);
    expect(prompt?.split(style.prompt)).toHaveLength(2);
    expect(prompt).toContain("station");
    const history = record.mock.calls.at(-1)?.[1];
    if (history?.kind !== "generation") throw new Error("Missing generation history");
    expect(history.prompt).toContain(style.name);
    expect(history.prompt).toContain("station");
    expect(history.prompt).not.toContain(style.prompt);
    const file = send.mock.calls.at(-1)?.[1]().files?.[0];
    if (!(file instanceof AttachmentBuilder) || !Buffer.isBuffer(file.attachment)) throw new Error("Missing PNG");
    expect(file.attachment.includes(style.name)).toBe(true);
    expect(file.attachment.includes(style.prompt)).toBe(false);
    expect(JSON.stringify(result)).not.toContain("watercolor");
  }
  styles.mockResolvedValue([]);
  const stale = await tool.execute({ prompt: "station", model: custom.name, style_snippet: style.name }, context);
  expect(stale.success).toBe(false);
  expect(stale.error).toMatch(localizedProse("en-US", "tools.generate_image.style_unavailable"));
  expect(generateStandard).toHaveBeenCalledTimes(1);
});

it("dispatches the advertised model name when a turn without images hides a same-named inpaint-only endpoint", async () => {
  const { context, custom, generateStandard } = createGenerationFixture();
  const inpaintOnly: imageCapabilities.ImageToolModel = {
    ...custom,
    provider: "custom:2",
    modelId: 4,
    textToImage: false,
    imageToImage: false,
    inpaint: true,
  };
  spyOn(imageCapabilities, "resolveImageToolModels").mockImplementation(
    async (_server, _user, _pinned, hasImages = true) => (hasImages ? [custom, inpaintOnly] : [custom]),
  );
  spyOn(configRepository, "loadImageStyleSnippets").mockResolvedValue([]);
  const imageToolState = { userId: 1, hasImages: false };
  const tool = new GenerateImageTool();
  const { server_id, llm, config } = context.tomoriState;
  const assembled = await tool.assembleForContext({
    provider: "openrouter",
    state: { server_id: String(server_id), llm, config, activePersonaHasElevenlabsVoice: false, imageToolState },
  });
  const advertised = assembled?.parameters.properties.model.enum?.[0];
  expect(advertised).toBe(custom.name);
  const result = await tool.execute(
    { prompt: "station", model: advertised },
    { ...context, streamContext: { disableYouTubeProcessing: false, imageToolState } },
  );
  expect(result.success).toBe(true);
  expect(generateStandard).toHaveBeenCalledTimes(1);
});

it("returns the resolved generation provider and model independently of the chat route and notice verbosity", async () => {
  const { context, endpoint, custom, novelai, generate, send, record } = createGenerationFixture();

  for (const verbosity of ["minimal", "verbose"] as const) {
    context.tomoriState.config.tool_notice_verbosity = verbosity;
    for (const model of [custom, novelai, null]) {
      const result = model
        ? await new GenerateImageTool().execute({ prompt: "landscape", model: model.name }, context)
        : await new GenerateVideoTool().execute({ prompt: "landscape" }, context);
      expect(result.success).toBe(true);
      expect(result.data).toEqual(
        model === novelai
          ? { provider: "novelai", model: "nai-diffusion-5-full" }
          : { provider: "custom:1", model: "fixture/endpoint-model" },
      );
      expect(JSON.stringify(result)).not.toContain(endpoint.endpoint_url);
      expect(JSON.stringify(result)).not.toContain("synthetic-credential");
      const payload = send.mock.calls.at(-1)?.[1]();
      expect(payload).toBeDefined();
      const sourceCopy = localizedProse("en-US", "tools.media.generation_source_line");
      if (verbosity === "verbose") expect(JSON.stringify(payload?.components)).toMatch(sourceCopy);
      else expect(JSON.stringify(payload?.components)).not.toMatch(sourceCopy);
      expect(record).toHaveBeenLastCalledWith("300000000000000003", {
        kind: "generation",
        source: result.data,
        prompt: expect.stringContaining("landscape"),
      });
    }
  }
  const media = new MessageIdMap();
  const messageId = "300000000000000004";
  const target = media.register(messageId, "media");
  const extract = spyOn(extractor, "extractImagesFromMessage").mockResolvedValue([
    { mimeType: "image/png", data: png.toString("base64") },
  ]);
  const oversized = await new GenerateImageTool().execute(
    {
      model: custom.name,
      prompt: "Landscape",
      references: Array.from({ length: 17 }, (_, i) => ({
        target: media.register(String(310000000000000000n + BigInt(i)), "media"),
      })),
    },
    { ...context, messageIdMap: media },
  );
  expect(oversized.success).toBe(false);
  expect(extract).not.toHaveBeenCalled();
  const referenced = await new GenerateImageTool().execute(
    {
      model: novelai.name,
      prompt: "landscape",
      negative_prompt: "rain",
      characters: [{ x: "left", y: "middle", tags: "short hair", spoken_text: "春" }],
      references: [{ target, index: 2, role: "outfit" }],
    },
    { ...context, messageIdMap: media },
  );
  expect(referenced.success).toBe(true);
  expect(extract).toHaveBeenCalledWith(messageId, expect.anything(), 2);
  expect(generate).toHaveBeenLastCalledWith(
    expect.objectContaining({
      model: novelai.name,
      prompt: expect.stringContaining("春"),
      negativePrompt: expect.stringContaining("rain"),
      references: [expect.objectContaining({ role: "outfit", data: expect.any(String) })],
      characters: [{ center: { x: 0.3, y: 0.5 }, prompt: "short hair" }],
    }),
  );
  extract.mockClear();
  const combined = await new GenerateImageTool().execute(
    {
      model: novelai.name,
      prompt: "portrait",
      references: [
        { target, role: "character" },
        { target, index: 1, role: "style" },
        { target, index: 2, role: "outfit" },
      ],
    },
    { ...context, messageIdMap: media },
  );
  expect(combined.success).toBe(true);
  expect(extract).toHaveBeenCalledTimes(2);
  expect(generate.mock.calls.at(-1)?.[0].references?.map((ref) => ref.role)).toEqual(["character_style", "outfit"]);
  extract.mockClear();
  const roles: naiGeneration.NaiImageReference["role"][] = ["character", "style", "outfit", "style"];
  const four = await new GenerateImageTool().execute(
    {
      model: novelai.name,
      prompt: "portrait",
      references: roles.map((role, i) => ({ target, index: i + 1, role })),
    },
    { ...context, messageIdMap: media },
  );
  expect(four.success).toBe(true);
  expect(extract.mock.calls.map(([id, , index]) => [id, index])).toEqual(
    [1, 2, 3, 4].map((index) => [messageId, index]),
  );
  expect(generate.mock.calls.at(-1)?.[0].references?.map((ref) => ref.role)).toEqual(roles);
});
