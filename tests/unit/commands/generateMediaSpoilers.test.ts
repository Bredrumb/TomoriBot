import { afterEach, beforeAll, beforeEach, describe, expect, it, mock, spyOn } from "bun:test";
import type {
  AttachmentBuilder,
  ButtonInteraction,
  ChatInputCommandInteraction,
  ModalSubmitInteraction,
  Client,
  EmbedBuilder,
} from "discord.js";
import sharp from "sharp";
import { execute as image } from "@/commands/generate/image";
import { execute as naiImage } from "@/commands/novelai/generate/image";
import * as imageModels from "@/utils/provider/usableImageModels";
import * as generationModels from "@/utils/provider/generationModels";
import * as noticeBodies from "@/utils/discord/minimalNoticeBodies";
import * as states from "@/utils/cache/tomoriStateCache";
import * as crypto from "@/utils/security/crypto";
import * as naiModels from "@/utils/image/naiDiffusionModels";
import * as naiGeneration from "@/utils/image/naiImageGeneration";
import { execute as video } from "@/commands/generate/video";
import {
  customEndpointSchema,
  diffusionModelSchema,
  savedProviderConfigSchema,
  videoGenerationModelSchema,
} from "@/types/db/schema";
import * as openRouterVideo from "@/providers/openrouter/openrouterVideoGeneration";
import * as providerUsage from "@/utils/provider/providerUsage";
import * as comfyUi from "@/providers/custom/customComfyUiEndpoint";
import * as dispatcher from "@/providers/custom/customEndpointDispatcher";
import { CustomImageChatCompletionsRequiredError } from "@/utils/provider/customImageEndpointSupport";
import { configRepository, llmModelRepo, personaRepository, statRepository } from "@/utils/db/repositories";
import * as modals from "@/utils/discord/ui/modals";
import * as textDisplayModal from "@/utils/discord/textDisplayModal";
import * as credentials from "@/utils/provider/credentialResolver";
import * as providerOptions from "@/utils/provider/providerOptionRegistry";
import * as personal from "@/utils/provider/personalProviderRuntime";
import * as imageQuota from "@/utils/quota/imageQuotaManager";
import * as videoQuota from "@/utils/quota/videoQuotaManager";
import { log } from "@/utils/misc/logger";
import { initializeLocalizer } from "@/utils/text/localizer";
import { createPersona, createUserRow } from "../../helpers/fixtures";
import { makeFakeInteraction } from "../../helpers/fakeInteraction";
import { localizedCopy } from "../../helpers/localeCases";
import * as downloads from "@/utils/security/safeDownload";
import * as nvidia from "@/providers/nvidia/nvidiaImageGeneration";
import * as zai from "@/providers/zai/zaiImageGeneration";
import { STUB_PUBLIC_HOST, stubGlobalFetch } from "../../helpers/fetchStub";

const unusedViewer = {} as ButtonInteraction;

let png: Buffer;
let modal: ReturnType<typeof makeFakeInteraction>;
const referenceUrl = "https://cdn.discordapp.com/attachments/1/2/reference.png";

async function submitModal(): Promise<ModalSubmitInteraction> {
  const { interaction } = modal;
  await interaction.deferReply();
  return {
    ...interaction,
    editReply: async (...args: unknown[]) => {
      await interaction.editReply(...args);
      return interaction.fetchReply();
    },
  } as unknown as ModalSubmitInteraction;
}

const state = createPersona({
  config: {
    imagegen_enabled: true,
    videogen_enabled: true,
    nai_diffusion_model_id: 3,
    diffusion_model_id: 1,
    video_model_id: 2,
  },
});
const endpoint = customEndpointSchema.parse({
  connection_id: 1,
  custom_endpoint_id: 1,
  server_id: 1,
  user_id: null,
  label: "Media fixture",
  capability: "image",
  api_style: "comfyui",
  endpoint_url: "http://127.0.0.1:9001",
  requires_auth: false,
});

beforeAll(async () => {
  await initializeLocalizer();
  png = await sharp({ create: { width: 1, height: 1, channels: 4, background: "white" } })
    .png()
    .toBuffer();
});
beforeEach(() => {
  modal = makeFakeInteraction();
  spyOn(imageModels, "loadUsableImageModels").mockResolvedValue([]);
  spyOn(generationModels, "validateGenerationModelSelection").mockResolvedValue({
    kind: "image-nai",
    modelId: 3,
    name: "nai-diffusion-4-5-full",
    source: "server",
    provider: "novelai",
  });
  spyOn(noticeBodies, "recordMinimalNoticeRef").mockResolvedValue(undefined);
  spyOn(personaRepository, "loadState").mockResolvedValue(state);
  spyOn(states, "getCachedTomoriState").mockResolvedValue(state);
  spyOn(crypto, "getOptApiKeyCredentials").mockResolvedValue({ apiKey: "synthetic-nai-key", usageContext: {} });
  spyOn(naiModels, "resolveNaiDiffusionModel").mockResolvedValue({
    diffusionModelId: 3,
    codename: "nai-diffusion-4-5-full",
    source: "override",
  });
  spyOn(naiGeneration, "generateNovelAiImage").mockImplementation(async () => png);
  spyOn(personal, "applyPersonalProviderSelectionsToTomoriState").mockResolvedValue({
    tomoriState: state,
    activeConfigs: {},
  });
  spyOn(credentials, "resolveCapabilityCredentials").mockImplementation(async (_server, capability) => ({
    provider: "custom:1",
    source: "server",
    apiKey: "",
    keyVersion: 1,
    customEndpoint: endpoint,
    modelId: capability === "video" ? 2 : 1,
    savedConfig: savedProviderConfigSchema.parse({
      server_id: 1,
      provider: "custom:1",
      api_key: null,
      llm_id: null,
      diffusion_model_id: 1,
      embedding_model_id: null,
      nai_diffusion_model_id: null,
      nai_preset_name: null,
    }),
  }));
  spyOn(llmModelRepo, "loadDiffusionModelById").mockResolvedValue(
    diffusionModelSchema.parse({ diffusion_model_id: 1, provider: "custom:1", codename: "image-model" }),
  );
  spyOn(llmModelRepo, "loadVideoGenerationModelById").mockResolvedValue(
    videoGenerationModelSchema.parse({ video_model_id: 2, provider: "custom:1", codename: "video-model" }),
  );
  mockGenerationModal();
  spyOn(dispatcher, "generateCustomImageViaEndpoint").mockImplementation(async () => ({
    imageData: png.toString("base64"),
    mimeType: "image/png",
  }));
  spyOn(comfyUi, "generateComfyUiVideoViaEndpoint").mockImplementation(async () => ({
    videoData: Buffer.from("fixture video"),
    mimeType: "video/mp4",
    filename: "generated.mp4",
  }));
  spyOn(imageQuota, "checkImageQuota").mockResolvedValue({ allowed: true });
  spyOn(imageQuota, "reserveImageQuota").mockResolvedValue({ allowed: true, reservation: null });
  spyOn(imageQuota, "releaseImageQuota").mockResolvedValue(undefined);
  spyOn(videoQuota, "checkVideoQuota").mockResolvedValue({ allowed: true });
  spyOn(videoQuota, "reserveVideoQuota").mockResolvedValue({ allowed: true, reservation: null });
  spyOn(videoQuota, "releaseVideoQuota").mockResolvedValue(undefined);
  spyOn(statRepository, "recordStat").mockImplementation(() => undefined);
});
afterEach(() => mock.restore());

function mockGenerationModal(referenceField?: string) {
  const reference = {
    id: "2",
    filename: "reference.png",
    url: referenceUrl,
    proxy_url: referenceUrl,
    content_type: "image/png",
    size: png.length,
  };
  spyOn(modals, "promptWithRawModal").mockImplementation(async () => ({
    outcome: "submit",
    interaction: await submitModal(),
    values: {
      nai_image_prompt: "fixture prompt",
      nai_image_orientation: "portrait",
      prompt_input: "fixture prompt",
      aspect_ratio_select: "1:1",
      duration_input: "5",
    },
    attachments: referenceField ? { [referenceField]: reference } : {},
  }));
}

describe("Generation command spoilers", () => {
  it("spoils image and video attachments only when requested and keeps the flag out of generation requests", async () => {
    spyOn(downloads, "safeDownload").mockResolvedValue({ success: true, buffer: png, contentType: "image/png" });
    for (const [command, field] of [
      [image, "image_upload_1"],
      [video, undefined],
      [naiImage, "nai_image_character_reference"],
    ] as const) {
      for (const spoiler of [null, false, true]) {
        const referenceField = spoiler === false ? undefined : field;
        mockGenerationModal(referenceField);
        modal = makeFakeInteraction();
        const { interaction } = makeFakeInteraction({
          channel: {},
          options: {
            getString: (name) => (name === "mode" ? "manual" : null),
            getBoolean: () => spoiler,
          },
        });
        await command({} as Client, interaction as unknown as ChatInputCommandInteraction, createUserRow(), "en-US");
        const payloads = modal.calls
          .filter((call) => call.method === "editReply")
          .map((call) => call.args[0] as { files?: AttachmentBuilder[]; embeds?: EmbedBuilder[] });
        const output = payloads.find((payload) => payload.files?.length);
        expect(output?.files?.[0].spoiler).toBe(spoiler === true);
        if (command !== video) {
          expect(output?.files?.filter((file) => file.name?.endsWith(".png"))).toHaveLength(1);
          expect(output?.embeds).toHaveLength(1);
          expect(output?.embeds?.[0].data.image).toBeUndefined();
          expect(output?.embeds?.[0].data.thumbnail?.url).toBe(referenceField && !spoiler ? referenceUrl : undefined);
        }
      }
    }
    for (const method of [
      dispatcher.generateCustomImageViaEndpoint,
      comfyUi.generateComfyUiVideoViaEndpoint,
      naiGeneration.generateNovelAiImage,
    ]) {
      for (const [request] of (method as ReturnType<typeof spyOn>).mock.calls) {
        expect(request).not.toHaveProperty("nsfw");
        expect(request).toMatchObject({ prompt: expect.stringContaining("fixture prompt") });
      }
    }
  });
});

async function runMediaCommand(command: typeof image | typeof video, styleSnippet: string | null = null) {
  const { interaction } = makeFakeInteraction({
    channel: {},
    options: {
      getString: (name) => (name === "mode" ? "manual" : name === "style_snippet" ? styleSnippet : null),
      getBoolean: () => false,
    },
  });
  await command({} as Client, interaction as unknown as ChatInputCommandInteraction, createUserRow(), "en-US");
}

describe("Manual image style snippets", () => {
  const style = { name: "Paper", purpose: "Illustrations", prompt: "visible paper grain" };

  it("expands the current style only in the provider request", async () => {
    spyOn(configRepository, "loadImageStyleSnippets")
      .mockResolvedValueOnce([{ ...style, prompt: "old prompt" }])
      .mockResolvedValue([style]);
    const generate = spyOn(dispatcher, "generateCustomImageViaEndpoint");
    const record = spyOn(noticeBodies, "recordMinimalNoticeRef");
    await runMediaCommand(image, style.name);
    const request = generate.mock.lastCall?.[0].prompt;
    expect(request).toContain("fixture prompt");
    expect(request?.split(style.prompt)).toHaveLength(2);
    const notice = record.mock.lastCall?.[1];
    expect(notice).toMatchObject({ kind: "generation", prompt: expect.stringContaining(style.name) });
    expect(JSON.stringify(notice)).not.toContain(style.prompt);
    const reply = modal.calls.at(-1)?.args[0] as { files: AttachmentBuilder[] };
    const output = reply.files[0].attachment;
    expect(Buffer.isBuffer(output) && output.includes(style.name)).toBe(true);
    expect(Buffer.isBuffer(output) && output.includes(style.prompt)).toBe(false);
  });

  it("returns the submitted scene without spending quota if the style was removed while typing", async () => {
    spyOn(configRepository, "loadImageStyleSnippets").mockResolvedValueOnce([style]).mockResolvedValue([]);
    await runMediaCommand(image, style.name);
    expect(imageQuota.reserveImageQuota).not.toHaveBeenCalled();
    expect(dispatcher.generateCustomImageViaEndpoint).not.toHaveBeenCalled();
    const reply = modal.calls.at(-1)?.args[0] as { files: AttachmentBuilder[]; embeds: EmbedBuilder[] };
    expect(reply.embeds[0].data.description).toBe(localizedCopy("en-US", "tools.generate_image.style_unavailable"));
    expect(String(reply.files[0].attachment)).toContain("fixture prompt");
    expect(String(reply.files[0].attachment)).not.toContain(style.prompt);
  });
});

describe("Media generation failures", () => {
  it("distinguishes rejected and unconfirmed Discord uploads from image or video generation errors", async () => {
    const errors = spyOn(log, "error").mockResolvedValue(undefined);
    const warnings = spyOn(log, "warn").mockImplementation(() => {});
    const copy = spyOn(providerOptions, "withProviderOptionCopy");
    spyOn(downloads, "safeDownload").mockResolvedValue({ success: true, buffer: png, contentType: "image/png" });
    const reservation = { quotaDate: "2026-10-28", userCounted: true, serverwidePeriodStart: null };
    spyOn(imageQuota, "reserveImageQuota").mockResolvedValue({ allowed: true, reservation });
    spyOn(videoQuota, "reserveVideoQuota").mockResolvedValue({ allowed: true, reservation });
    for (const command of [image, video]) {
      mockGenerationModal(command === image ? "image_upload_1" : undefined);
      for (const [status, method, key] of [
        [413, "editReply", "commands.generate.delivery_failed"],
        [503, "followUp", "commands.generate.delivery_unconfirmed"],
      ] as const) {
        modal = makeFakeInteraction();
        const original = modal.interaction.editReply;
        modal.interaction.editReply = async (...args) => {
          const payload = args[0] as { files?: AttachmentBuilder[] };
          if (payload.files?.some((file) => file.name !== "image_generation_input.txt")) {
            throw Object.assign(new Error("Upload error"), { status });
          }
          return original(...args);
        };
        await runMediaCommand(command);
        const last = modal.calls.at(-1);
        const notice = last?.args[0] as { files?: AttachmentBuilder[]; embeds?: EmbedBuilder[] };
        expect(modal.calls.filter((call) => ["editReply", "followUp"].includes(call.method))).toHaveLength(
          command === video ? 2 : 1,
        );
        expect(last?.method).toBe(method);
        expect(notice.embeds?.[0]?.data.description).toBe(localizedCopy("en-US", key));
        if (command === image && status === 413) {
          expect(notice.embeds?.[0]?.data.footer?.text).toBe(
            localizedCopy("en-US", "commands.generate.image.recovery_file_footer"),
          );
          expect(notice.files).toEqual([expect.objectContaining({ name: "image_generation_input.txt" })]);
          const input = String(notice.files?.[0]?.attachment);
          for (const value of ["fixture prompt", "1:1", "reference.png"]) expect(input).toContain(value);
        } else {
          expect(notice.files).toBeUndefined();
        }
        expect(copy.mock.lastCall?.[0]).toEqual(["genai.tips.check_media_delivery"]);
      }
    }
    expect(imageQuota.releaseImageQuota).not.toHaveBeenCalled();
    expect(videoQuota.releaseVideoQuota).not.toHaveBeenCalled();
    for (const recorded of [errors, warnings]) {
      expect(
        recorded.mock.calls.some((call) =>
          ["VideoGenerationFailed", "ImageGenerationFailed"].includes(call[2]?.errorType ?? ""),
        ),
      ).toBe(false);
    }
  });

  it("preserves usage and quota when a completed OpenRouter video cannot be downloaded", async () => {
    const base = await credentials.resolveCapabilityCredentials(1, "video");
    spyOn(credentials, "resolveCapabilityCredentials").mockResolvedValue({
      ...base,
      provider: "openrouter",
      apiKey: "fixture-key",
      customEndpoint: undefined,
    });
    const usage = spyOn(providerUsage, "reportProviderUsage");
    spyOn(videoQuota, "reserveVideoQuota").mockResolvedValue({
      allowed: true,
      reservation: { quotaDate: "2026-10-28", userCounted: true, serverwidePeriodStart: null },
    });
    spyOn(openRouterVideo, "generateOpenRouterNativeVideo").mockResolvedValue({
      videoData: null,
      mimeType: null,
      downloadFailed: true,
      costUsd: 0.25,
      providerRequestId: "fixture-job",
    });
    await runMediaCommand(video);
    expect(JSON.stringify(modal.calls.at(-1)?.args[0])).toContain(
      localizedCopy("en-US", "commands.generate.video.download_failed_description"),
    );
    expect(usage.mock.lastCall?.[1]).toMatchObject({ costUsd: 0.25, providerRequestId: "fixture-job" });
    expect(videoQuota.releaseVideoQuota).not.toHaveBeenCalled();
  });

  it("does not treat video content types as safety refusals", async () => {
    spyOn(log, "error").mockResolvedValue(undefined);
    for (const [error, key] of [
      [new Error("Invalid content type"), "commands.generate.video.generic_error_description"],
      [new Error("Host blocked"), "commands.generate.video.generic_error_description"],
      [new Error("Content safety filter triggered"), "commands.generate.video.blocked_description"],
      [Object.assign(new Error("Rejected"), { code: "content_filter" }), "commands.generate.video.blocked_description"],
    ] as const) {
      modal = makeFakeInteraction();
      spyOn(comfyUi, "generateComfyUiVideoViaEndpoint").mockRejectedValue(error);
      await runMediaCommand(video);
      expect(JSON.stringify(modal.calls.at(-1)?.args[0])).toContain(localizedCopy("en-US", key));
    }
  });

  it("matches image recovery advice to the provider refusal and credential owner", async () => {
    const copy = spyOn(providerOptions, "withProviderOptionCopy");
    const base = await credentials.resolveCapabilityCredentials(1, "image-standard");
    for (const source of ["server", "personal"] as const) {
      spyOn(credentials, "resolveCapabilityCredentials").mockResolvedValue({ ...base, source });
      for (const [status, message, description, tip] of [
        [
          403,
          "PERMISSION_DENIED",
          "error_access_description",
          source === "server" ? "verify_api_key" : "verify_api_key_personal",
        ],
        [402, "Payment required", "error_billing_description", "check_provider_quota"],
        [429, "Insufficient balance", "error_billing_description", "check_provider_quota"],
        [429, "Rate limit", "error_rate_description", "wait_and_retry"],
        [400, "RECITATION", "error_safety_description", "revise_image_prompt"],
      ] as const) {
        modal = makeFakeInteraction();
        spyOn(dispatcher, "generateCustomImageViaEndpoint").mockRejectedValue(
          Object.assign(new Error(message), { status }),
        );
        await runMediaCommand(image);
        expect(JSON.stringify(modal.calls.at(-1)?.args[0])).toContain(
          localizedCopy("en-US", `commands.generate.image.${description}`),
        );
        expect(copy.mock.lastCall?.[0]).toEqual([`genai.tips.${tip}`]);
        expect(copy.mock.lastCall?.[1]).toMatchObject({ credentialScope: source, surface: "recovery" });
      }
    }
  });

  it.each(["google", "vertexexpress"])("separates %s image refusals from empty responses", async (provider) => {
    const errors = spyOn(log, "error").mockResolvedValue(undefined);
    const base = await credentials.resolveCapabilityCredentials(1, "image-standard");
    spyOn(credentials, "resolveCapabilityCredentials").mockResolvedValue({
      ...base,
      provider,
      apiKey: "fixture-key",
      customEndpoint: undefined,
    });
    const copy = spyOn(providerOptions, "withProviderOptionCopy");
    for (const [body, description, tip] of [
      [{ promptFeedback: { blockReason: "SAFETY" } }, "error_safety_description", "revise_image_prompt"],
      [{ candidates: [{ finishReason: "IMAGE_SAFETY" }] }, "error_safety_description", "revise_image_prompt"],
      [
        { candidates: [{ finishReason: "STOP", content: { role: "model", parts: [] } }] },
        "error_no_image",
        "wait_and_retry",
      ],
    ] as const) {
      modal = makeFakeInteraction();
      errors.mockClear();
      const fetch = stubGlobalFetch(() => Response.json(body));
      try {
        await runMediaCommand(image);
        expect(fetch).toHaveBeenCalled();
        expect(JSON.stringify(modal.calls.at(-1)?.args[0])).toContain(
          localizedCopy("en-US", `commands.generate.image.${description}`),
        );
        expect(copy.mock.lastCall?.[0]).toEqual([`genai.tips.${tip}`]);
        expect(errors.mock.calls.some((call) => call[2]?.errorType === "ImageGenerationFailed")).toBe(
          description === "error_no_image",
        );
      } finally {
        fetch.mockRestore();
      }
    }
  });

  it("sends reference-image warnings through the acknowledged modal and continues generation", async () => {
    spyOn(downloads, "safeDownload").mockResolvedValue({ success: true, buffer: png, contentType: "image/png" });
    for (const provider of ["nvidia", "zai"] as const) {
      modal = makeFakeInteraction();
      spyOn(credentials, "resolveCapabilityCredentials").mockResolvedValue({
        provider,
        source: "personal",
        apiKey: "fixture-key",
        keyVersion: 1,
        modelId: 1,
        savedConfig: savedProviderConfigSchema.parse({
          server_id: 1,
          provider,
          api_key: null,
          llm_id: null,
          diffusion_model_id: 1,
          embedding_model_id: null,
          nai_diffusion_model_id: null,
          nai_preset_name: null,
        }),
      });
      const generate =
        provider === "nvidia" ? spyOn(nvidia, "generateNvidiaNativeImage") : spyOn(zai, "generateZaiNativeImage");
      generate.mockResolvedValue({ imageData: png.toString("base64"), mimeType: "image/png" });
      mockGenerationModal("image_upload_1");
      const originalFollowUp = mock(async () => {
        throw new Error("Original command interaction was not acknowledged");
      });
      const { interaction } = makeFakeInteraction({
        channel: {},
        followUp: originalFollowUp,
        options: { getString: (name) => (name === "mode" ? "manual" : null), getBoolean: () => false },
      });
      await image({} as Client, interaction as unknown as ChatInputCommandInteraction, createUserRow(), "en-US");
      expect(originalFollowUp).not.toHaveBeenCalled();
      expect(modal.calls.some((call) => call.method === "followUp")).toBe(true);
      expect(generate).toHaveBeenCalled();
      expect(
        modal.calls.some(
          (call) => call.method === "editReply" && Boolean((call.args[0] as { files?: unknown[] }).files?.length),
        ),
      ).toBe(true);
    }
  });

  it("keeps provider text out of the public image failure reply and offers it behind the gated button", async () => {
    spyOn(log, "error").mockResolvedValue(undefined);
    const providerText = "connect ECONNREFUSED 100.64.0.7:8188 at /home/mirri/ComfyUI";
    spyOn(dispatcher, "generateCustomImageViaEndpoint").mockRejectedValue(new Error(providerText));
    const { interaction } = makeFakeInteraction({
      channel: {},
      options: { getString: (name) => (name === "mode" ? "manual" : null), getBoolean: () => false },
    });
    await image({} as Client, interaction as unknown as ChatInputCommandInteraction, createUserRow(), "en-US");
    const reply = modal.calls.findLast((call) => call.method === "editReply")?.args[0] as {
      embeds?: EmbedBuilder[];
      components?: unknown[];
    };
    expect(JSON.stringify(reply.embeds)).not.toContain("100.64.0.7");
    expect(JSON.stringify(reply.components)).toContain("error_full_detail");
  });

  it("offers the image request format setting when the model requires Chat Completions", async () => {
    const warn = spyOn(log, "warn").mockImplementation(() => {});
    const error = spyOn(log, "error").mockResolvedValue(undefined);
    const tips: string[] = [];
    spyOn(textDisplayModal, "attachTextDisplayModalCollector").mockImplementation((options) => {
      tips.push(options.render("en-US", unusedViewer).content);
    });
    spyOn(dispatcher, "generateCustomImageViaEndpoint").mockRejectedValue(
      new CustomImageChatCompletionsRequiredError(400, "Provider-only detail"),
    );
    const { interaction } = makeFakeInteraction({
      channel: {},
      options: { getString: (name) => (name === "mode" ? "manual" : null), getBoolean: () => false },
    });
    await image({} as Client, interaction as unknown as ChatInputCommandInteraction, createUserRow(), "en-US");
    const reply = modal.calls.findLast((call) => call.method === "editReply")?.args[0];
    expect(JSON.stringify(reply)).toContain(
      localizedCopy("en-US", "genai.tool_failure.image_chat_completions_required"),
    );
    expect(JSON.stringify(reply)).not.toContain("Provider-only detail");
    expect(tips.some((tip) => tip.includes(localizedCopy("en-US", "genai.tips.image_chat_completions")))).toBe(true);
    expect(warn.mock.calls.some((call) => call[2]?.errorType === "ImageGenerationFailed")).toBe(true);
    expect(error.mock.calls.some((call) => call[2]?.errorType === "ImageGenerationFailed")).toBe(false);
  });

  it("classifies real custom image HTTP failures as warnings or operational errors", async () => {
    const errorLog = spyOn(log, "error").mockResolvedValue(undefined);
    const warnLog = spyOn(log, "warn").mockImplementation(() => {});
    const baseCredentials = await credentials.resolveCapabilityCredentials(1, "image-standard");
    spyOn(credentials, "resolveCapabilityCredentials").mockResolvedValue({
      ...baseCredentials,
      customEndpoint: customEndpointSchema.parse({
        ...endpoint,
        api_style: "openai-compatible",
        endpoint_url: `https://${STUB_PUBLIC_HOST}/v1`,
      }),
    });
    spyOn(dispatcher, "generateCustomImageViaEndpoint").mockRestore();
    let responseStatus = 401;
    const fetch = stubGlobalFetch(
      async () => new Response("UPSTREAM_AUTH", { status: responseStatus, statusText: "Fixture status" }),
    );
    for (const status of [401, 403, 422]) {
      responseStatus = status;
      errorLog.mockClear();
      warnLog.mockClear();
      fetch.mockClear();
      modal = makeFakeInteraction();
      const { interaction } = makeFakeInteraction({
        channel: {},
        options: { getString: (name) => (name === "mode" ? "manual" : null), getBoolean: () => false },
      });
      await image({} as Client, interaction as unknown as ChatInputCommandInteraction, createUserRow(), "en-US");
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(errorLog.mock.calls.filter((call) => call[2]?.errorType === "ImageGenerationFailed").length).toBe(
        status === 422 ? 1 : 0,
      );
      const warnings = warnLog.mock.calls.filter((call) => call[2]?.errorType === "ImageGenerationFailed");
      expect(warnings.length).toBe(status === 422 ? 0 : 1);
      if (status !== 422) expect(warnings[0]?.[1]).toMatchObject({ status });
    }
  });

  it("acknowledges missing-credential errors before awaiting recovery copy and leaves successful modal flows alone", async () => {
    for (const command of [image, video]) {
      const pending = Promise.withResolvers<string[]>();
      const entered = Promise.withResolvers<void>();
      const { interaction, calls } = makeFakeInteraction({
        channel: {},
        options: { getString: (name) => (name === "mode" ? "manual" : null), getBoolean: () => null },
      });
      let acknowledged = false;
      const copy = spyOn(providerOptions, "withProviderOptionCopy").mockImplementation(async (_keys, context) => {
        acknowledged = interaction.deferred;
        expect(context).toMatchObject({
          surface: "recovery",
          userDiscId: interaction.user.id,
          credentialScope: "personal",
          managedProvider: null,
        });
        entered.resolve();
        return pending.promise;
      });
      spyOn(credentials, "resolveCapabilityCredentials").mockRejectedValue(
        new credentials.PersonalProviderRequiredError(command === image ? "image-standard" : "video"),
      );
      const execution = command(
        {} as Client,
        interaction as unknown as ChatInputCommandInteraction,
        createUserRow(),
        "en-US",
      );
      await entered.promise;
      expect(acknowledged).toBe(true);
      expect(calls.map(({ method }) => method)).toEqual(["deferReply"]);
      pending.resolve([]);
      await execution;
      expect(calls.some(({ method }) => method === "editReply")).toBe(true);
      expect(modals.promptWithRawModal).not.toHaveBeenCalled();
      copy.mockRestore();
    }
  });

  it("keeps quota and safety refusals out of error_logs while still logging other failures", async () => {
    const errorLog = spyOn(log, "error").mockResolvedValue(undefined);
    const warnLog = spyOn(log, "warn").mockImplementation(() => undefined);
    for (const [command, failGeneration, summary] of [
      [
        image,
        (error: Error) => spyOn(dispatcher, "generateCustomImageViaEndpoint").mockRejectedValue(error),
        "Image generation failed",
      ],
      [
        video,
        (error: Error) => spyOn(comfyUi, "generateComfyUiVideoViaEndpoint").mockRejectedValue(error),
        "Video generation command failed",
      ],
    ] as const) {
      for (const [message, expected] of [
        ["RESOURCE_EXHAUSTED: You exceeded your current quota", true],
        ["Prompt blocked by the provider's safety filter", true],
        ["Upstream returned malformed output", false],
      ] as const) {
        errorLog.mockClear();
        warnLog.mockClear();
        modal = makeFakeInteraction();
        failGeneration(new Error(message));
        const { interaction } = makeFakeInteraction({
          channel: {},
          options: { getString: (name) => (name === "mode" ? "manual" : null), getBoolean: () => null },
        });
        await command({} as Client, interaction as unknown as ChatInputCommandInteraction, createUserRow(), "en-US");
        const recorded = (calls: unknown[][]) => calls.some(([text]) => String(text).startsWith(summary));
        expect(recorded(errorLog.mock.calls)).toBe(!expected);
        expect(recorded(warnLog.mock.calls)).toBe(expected);
      }
    }
  });

  it("includes a What You Can Do button pointing to /personal providers on pre-modal and post-modal image quota refusals", async () => {
    const resetTime = new Date(Date.now() + 60_000);
    const renderedModals: Array<{ title: string; content: string }> = [];
    spyOn(textDisplayModal, "attachTextDisplayModalCollector").mockImplementation((options) => {
      renderedModals.push(options.render("en-US", unusedViewer));
    });

    spyOn(imageQuota, "checkImageQuota").mockResolvedValueOnce({
      allowed: false,
      reason: "user_quota_exceeded",
      userRemaining: 0,
      resetTime,
    });
    const preModal = makeFakeInteraction({
      channel: {},
      options: { getString: (name) => (name === "mode" ? "manual" : null), getBoolean: () => false },
    });
    await image({} as Client, preModal.interaction as unknown as ChatInputCommandInteraction, createUserRow(), "en-US");
    const preReply = preModal.calls.findLast((call) => call.method === "reply")?.args[0] as {
      components?: Array<{ toJSON(): { components?: Array<{ label?: string }> } }>;
    };
    expect(dispatcher.generateCustomImageViaEndpoint).not.toHaveBeenCalled();
    expect(preReply?.components?.[0]?.toJSON().components?.[0]?.label).toBe(
      localizedCopy("en-US", "genai.tips.button"),
    );
    expect(renderedModals.at(-1)?.content).toContain(localizedCopy("en-US", "genai.tips.use_personal_providers"));
    expect(renderedModals.at(-1)?.content).toContain("/personal providers");

    modal = makeFakeInteraction();
    spyOn(imageQuota, "reserveImageQuota").mockResolvedValueOnce({
      allowed: false,
      reason: "serverwide_quota_exceeded",
      userRemaining: 0,
      resetTime,
      reservation: null,
    });
    const postModal = makeFakeInteraction({
      channel: {},
      options: { getString: (name) => (name === "mode" ? "manual" : null), getBoolean: () => false },
    });
    await image(
      {} as Client,
      postModal.interaction as unknown as ChatInputCommandInteraction,
      createUserRow(),
      "en-US",
    );
    const postReply = modal.calls.findLast((call) => call.method === "editReply")?.args[0] as {
      components?: Array<{ toJSON(): { components?: Array<{ label?: string }> } }>;
    };
    expect(dispatcher.generateCustomImageViaEndpoint).not.toHaveBeenCalled();
    expect(postReply?.components?.[0]?.toJSON().components?.[0]?.label).toBe(
      localizedCopy("en-US", "genai.tips.button"),
    );
    expect(renderedModals.at(-1)?.content).toContain(localizedCopy("en-US", "genai.tips.use_personal_providers"));
  });
});
