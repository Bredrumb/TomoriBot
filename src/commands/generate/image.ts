import { handlePersonaAutocomplete } from "@/utils/discord/autocomplete/personaAutocomplete";
import {
  resolveImageStyleOption,
  respondWithImageStyleChoices,
} from "@/utils/discord/autocomplete/imageStyleAutocomplete";
import { IMAGE_STYLE_LENGTHS } from "@/types/imageStyleSnippet";
import { withProviderUsageContext } from "@/utils/provider/providerUsage";
import {
  addGenerationModelOption,
  createGenerationModelAutocomplete,
  resolveGenerationModelOption,
  resolveDefaultImageModel,
  replyGenerationModelUnavailable,
} from "@/utils/discord/autocomplete/generationModelAutocomplete";
import { GenerationModelUnavailableError } from "@/utils/provider/generationModels";
import {
  findProviderRequestDeniedError,
  reportProviderUsage,
  getProviderRequestFailureCopy,
} from "@/utils/provider/providerUsage";
import { redactProviderDetail, reportProviderFailure } from "@/utils/provider/providerErrorMetrics";
import { buildRestrictedErrorDetail } from "@/utils/discord/stream/errorUi";
import { createProviderToolFailure } from "@/utils/provider/providerToolFailure";
import {
  getProviderContentRejectionCode,
  isAccountBalanceExhaustedError,
  isCredentialRejection,
  providerContentRejectionSchema,
} from "@/utils/provider/providerErrorClassification";

import {
  MessageFlags,
  TextInputStyle,
  EmbedBuilder,
  AttachmentBuilder,
  type ChatInputCommandInteraction,
  type Client,
  type ModalSubmitInteraction,
  type SlashCommandSubcommandBuilder,
  type APIAttachment,
} from "discord.js";
import { GoogleGenAI } from "@google/genai";
import { log, ColorCode } from "../../utils/misc/logger";
import { localizer } from "../../utils/text/localizer";
import { personaRepository, llmModelRepo, statRepository } from "@/utils/db/repositories";
import { replyInfoEmbed, promptWithRawModal } from "../../utils/discord/interactionHelper";
import type { UserRow } from "../../types/db/schema";
import {
  checkImageQuota,
  releaseImageQuota,
  reserveImageQuota,
  type QuotaCheckResult,
} from "../../utils/quota/imageQuotaManager";
import { QuotaUnavailableError } from "../../utils/quota/quotaErrors";
import type { QuotaReservation } from "../../utils/db/repositories/QuotaRepository";
import { getProviderDisplayName, resolveProviderFeatureImplementation } from "@/utils/provider/providerInfoRegistry";
import { resolveNativeImageGenerationCapability } from "@/utils/provider/providerCapabilityResolver";
import { ZAI_CODING_IMAGES_GENERATIONS_URL, ZAI_GENERAL_IMAGES_GENERATIONS_URL } from "@/providers/zai/zaiShared";
import { generateCustomImageViaEndpoint } from "@/providers/custom/customEndpointDispatcher";
import {
  CustomImageChatCompletionsRequiredError,
  customImageChatCompletionsTipKey,
} from "@/utils/provider/customImageEndpointSupport";
import {
  CredentialUnavailableError,
  PersonalProviderRequiredError,
  getResolvedCapabilityModelId,
  resolveCapabilityCredentials,
} from "@/utils/provider/credentialResolver";
import { applyPersonalProviderSelectionsToTomoriState } from "@/utils/provider/personalProviderRuntime";
import { formatCustomModelDisplay } from "@/utils/provider/customProviderUtils";
import { generateOpenRouterImage } from "@/providers/openrouter/openrouterImageGeneration";
import { buildGeminiImagePromptParts } from "@/providers/utils/geminiImageParts";
import { MEDIA_LIMITS } from "@/utils/security/rateLimiter";
import { safeDownload } from "@/utils/security/safeDownload";
import { executeAutoImageCommand } from "@/utils/image/autoImageCommand";
import { imagePromptWithStyleName, prepareGeneratedImage } from "@/utils/image/generatedImageMetadata";
import { buildStyledImagePrompt } from "@/utils/image/imageStyle";
import { uploadGeneratedMedia } from "@/utils/discord/generatedMediaDelivery";
import { recordMinimalNoticeRef } from "@/utils/discord/minimalNoticeBodies";
import { buildImageGenerationInputAttachment } from "@/utils/image/imageGenerationInput";
import { localizedStatusTitle } from "@/utils/discord/ui/statusTitle";
import { createStandardEmbed } from "@/utils/discord/embedHelper";
import { withProviderOptionCopy } from "@/utils/provider/providerOptionRegistry";
import { generationPersonaOptionValue } from "@/utils/persona/personaOptionValue";
import { canPersonaSpeak } from "@/utils/persona/personaAccess";

const MODAL_CUSTOM_ID = "generate_image_modal";
const PROMPT_INPUT_ID = "prompt_input";
const ASPECT_RATIO_SELECT_ID = "aspect_ratio_select";
const REFERENCE_IMAGE_INPUT_IDS = ["image_upload_1", "image_upload_2", "image_upload_3"] as const;

export const configureSubcommand = (subcommand: SlashCommandSubcommandBuilder) =>
  addGenerationModelOption(
    subcommand
      .setName("image")
      .setDescription(localizer("en-US", "commands.generate.image.description"))
      .addStringOption((option) =>
        option
          .setName("mode")
          .setDescription(localizer("en-US", "commands.generate.image.mode_description"))
          .setRequired(true)
          .addChoices(
            { name: localizer("en-US", "commands.generate.image.mode_choice_manual"), value: "manual" },
            { name: localizer("en-US", "commands.generate.image.mode_choice_auto"), value: "auto" },
          ),
      )
      .addStringOption((option) =>
        option
          .setName("persona")
          .setDescription(localizer("en-US", "commands.generate.image.persona_description"))
          .setRequired(false)
          .setAutocomplete(true),
      )
      .addStringOption((option) =>
        option
          .setName("style_snippet")
          .setDescription(localizer("en-US", "commands.generate.image.style_snippet_description"))
          .setRequired(false)
          .setMaxLength(IMAGE_STYLE_LENGTHS.name)
          .setAutocomplete(true),
      )
      .addBooleanOption((option) =>
        option
          .setName("nsfw")
          .setDescription(localizer("en-US", "commands.generate.image.nsfw_description"))
          .setRequired(false),
      ),
    "commands.generate.image.model_description",
  );

const modelAutocomplete = createGenerationModelAutocomplete("image");
export const autocomplete: typeof handlePersonaAutocomplete = (client, interaction) => {
  const focused = interaction.options.getFocused(true).name;
  if (focused === "model") return modelAutocomplete(client, interaction);
  if (focused === "style_snippet") return respondWithImageStyleChoices(interaction);
  return handlePersonaAutocomplete(client, interaction, generationPersonaOptionValue, canPersonaSpeak);
};

async function getDiffusionModelCodename(diffusionModelId: number): Promise<string> {
  const model = await llmModelRepo.loadDiffusionModelById(diffusionModelId);

  if (!model) {
    throw new Error(`Diffusion model not found: ${diffusionModelId}`);
  }

  return model.codename;
}

async function convertAttachmentToBase64(attachment: APIAttachment): Promise<{ mimeType: string; data: string }> {
  if (!attachment.content_type?.startsWith("image/")) {
    throw new Error(`Invalid image type: ${attachment.content_type}`);
  }

  const downloadResult = await safeDownload(attachment.url, {
    maxSizeMB: MEDIA_LIMITS.MAX_MEDIA_SIZE_MB,
    timeoutMs: 10_000,
    knownSize: attachment.size,
  });
  if (!downloadResult.success || !downloadResult.buffer) {
    throw new Error(`Failed to fetch image: ${downloadResult.details ?? downloadResult.error ?? "unknown error"}`);
  }

  const base64Data = downloadResult.buffer.toString("base64");

  log.info(`Converted attachment ${attachment.id} (${attachment.filename}) to base64`);

  return {
    mimeType: attachment.content_type,
    data: base64Data,
  };
}

async function replyImageQuotaExceeded(
  target: ChatInputCommandInteraction | ModalSubmitInteraction,
  locale: string,
  quotaCheck: QuotaCheckResult,
  tipKeys: string[],
): Promise<void> {
  const descriptionVars: Record<string, string> = {};

  if (quotaCheck.resetTime) {
    const now = new Date();
    const hoursUntilReset = Math.ceil((quotaCheck.resetTime.getTime() - now.getTime()) / (1000 * 60 * 60));

    if (hoursUntilReset < 24) {
      descriptionVars.reset_info = localizer(locale, "commands.generate.image.quota_resets_in_hours", {
        hours: hoursUntilReset.toString(),
      });
    } else {
      descriptionVars.reset_info = localizer(locale, "commands.generate.image.quota_resets_in_days", {
        days: Math.ceil(hoursUntilReset / 24).toString(),
      });
    }
  }

  await replyInfoEmbed(target, locale, {
    titleKey: "commands.generate.image.quota_exceeded_title",
    descriptionKey:
      quotaCheck.reason === "user_quota_exceeded"
        ? "commands.generate.image.user_quota_exceeded_description"
        : quotaCheck.reason === "serverwide_quota_exceeded"
          ? "commands.generate.image.serverwide_quota_exceeded_description"
          : "commands.generate.image.quota_exceeded_description",
    descriptionVars,
    footerKey: "commands.generate.image.quota_exceeded_footer",
    tipKeys,
    color: ColorCode.ERROR,
    flags: MessageFlags.Ephemeral,
  });
}

async function replyImageQuotaUnavailable(
  target: ChatInputCommandInteraction | ModalSubmitInteraction,
  locale: string,
): Promise<void> {
  await replyInfoEmbed(target, locale, {
    titleKey: "commands.generate.image.error_generation_failed_title",
    descriptionKey: "commands.generate.image.quota_unavailable_description",
    color: ColorCode.ERROR,
    flags: MessageFlags.Ephemeral,
  });
}

type ImageCredentials = Awaited<ReturnType<typeof resolveCapabilityCredentials>>;

type StandardImageRoute =
  | { kind: "custom"; endpoint: NonNullable<ImageCredentials["customEndpoint"]> }
  | { kind: "native"; provider: NonNullable<Awaited<ReturnType<typeof resolveNativeImageGenerationCapability>>> }
  | { kind: "openrouter" | "google" | "zai" | "nvidia" };

// Pre-modal validation and modal-submit dispatch both switch on this single route so providers cannot pass validation
// and miss dispatch.
async function resolveStandardImageRoute(creds: ImageCredentials): Promise<StandardImageRoute | null> {
  if (creds.customEndpoint) {
    return { kind: "custom", endpoint: creds.customEndpoint };
  }
  if (creds.provider === "vertex" || creds.provider === "vertexexpress") {
    const provider = await resolveNativeImageGenerationCapability(creds.provider);
    if (provider) {
      return { kind: "native", provider };
    }
  }
  const implementation = resolveProviderFeatureImplementation(creds.provider, "imageGeneration");
  switch (implementation) {
    case "openrouter":
    case "google":
    case "zai":
    case "nvidia":
      return { kind: implementation };
    default:
      return null;
  }
}

export async function execute(
  client: Client,
  interaction: ChatInputCommandInteraction,
  userData: UserRow,
  locale: string,
): Promise<void> {
  const mode = interaction.options.getString("mode", true);
  const spoiler = interaction.options.getBoolean("nsfw") ?? false;
  if (mode === "auto") {
    await executeAutoImageCommand(client, interaction, userData, locale);
    return;
  }

  if (!interaction.channel) {
    await replyInfoEmbed(interaction, locale, {
      titleKey: "general.errors.channel_only_title",
      descriptionKey: "general.errors.channel_only_description",
      color: ColorCode.ERROR,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const serverId = interaction.guild?.id ?? interaction.user.id;
  const baseTomoriState = await personaRepository.loadState(serverId);

  if (!baseTomoriState) {
    await replyInfoEmbed(interaction, locale, {
      titleKey: "general.errors.tomori_not_setup_title",
      descriptionKey: "general.errors.tomori_not_setup_description",
      color: ColorCode.ERROR,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const explicitSelection = await resolveGenerationModelOption(
    interaction,
    baseTomoriState.server_id,
    userData.user_id ?? null,
    locale,
    "image",
  );
  if (explicitSelection === false) return;
  if ((await resolveImageStyleOption(interaction, baseTomoriState.server_id, locale)) === false) return;
  const { tomoriState, activeConfigs } = await applyPersonalProviderSelectionsToTomoriState(
    baseTomoriState,
    userData.user_id ?? null,
  );
  const recoveryTips = async (tipKeys: string[], credentialSource: "server" | "personal") => {
    return withProviderOptionCopy(tipKeys, {
      surface: "recovery",
      managedProvider: imageCreds?.usageContext?.credentialProvider ?? null,
      userDiscId: interaction.user.id,
      serverId: tomoriState.server_id,
      credentialScope: credentialSource,
    });
  };

  if (!tomoriState.config.imagegen_enabled) {
    await replyInfoEmbed(interaction, locale, {
      titleKey: "commands.generate.image.disabled_title",
      descriptionKey: "commands.generate.image.disabled_description",
      color: ColorCode.ERROR,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const modelSelection =
    explicitSelection ??
    (await resolveDefaultImageModel(tomoriState, userData.user_id ?? null, "image", activeConfigs.image?.provider));
  let imageCreds: Awaited<ReturnType<typeof resolveCapabilityCredentials>>;
  try {
    imageCreds = await resolveCapabilityCredentials(tomoriState.server_id, "image-standard", {
      userId: userData.user_id ?? null,
      modelSelection,
    });
  } catch (error) {
    if (error instanceof GenerationModelUnavailableError) {
      await replyGenerationModelUnavailable(interaction, locale);
      return;
    }
    const denied = findProviderRequestDeniedError(error);
    if (denied) {
      await replyInfoEmbed(interaction, locale, {
        ...getProviderRequestFailureCopy(denied, locale),
        color: ColorCode.ERROR,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    if (error instanceof PersonalProviderRequiredError) {
      log.warn(`[Generate Image] Personal provider required for image generation`, error, {
        userId: userData.user_id,
        serverId: tomoriState.server_id,
        personaId: tomoriState.persona_id,
        metadata: {
          command: "generate image",
        },
      });
      if (!interaction.replied && !interaction.deferred)
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      await replyInfoEmbed(interaction, locale, {
        titleKey: "general.errors.personal_provider_required_title",
        descriptionKey: "general.errors.personal_provider_required_description",
        tipKeys: await recoveryTips([], "personal"),
        color: ColorCode.ERROR,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (error instanceof CredentialUnavailableError) {
      log.warn(
        `[Generate Image] Image credentials unavailable: source=${error.source}, reason=${error.reason}`,
        error,
        {
          userId: userData.user_id,
          serverId: tomoriState.server_id,
          personaId: tomoriState.persona_id,
          metadata: {
            command: "generate image",
            source: error.source,
            reason: error.reason,
          },
        },
      );
      if (error.source === "personal") {
        if (!interaction.replied && !interaction.deferred)
          await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        await replyInfoEmbed(interaction, locale, {
          titleKey: "general.errors.personal_provider_credentials_error_title",
          descriptionKey: "general.errors.personal_provider_credentials_error_description",
          tipKeys: await recoveryTips([], "personal"),
          color: ColorCode.ERROR,
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      if (error.reason === "missing_model_id") {
        if (error.provider === "novelai" || tomoriState.llm.llm_provider.toLowerCase() === "novelai") {
          await replyInfoEmbed(interaction, locale, {
            titleKey: "commands.generate.image.novelai_redirect_title",
            descriptionKey: "commands.generate.image.novelai_redirect_description",
            color: ColorCode.INFO,
            flags: MessageFlags.Ephemeral,
          });
          return;
        }

        if (!interaction.replied && !interaction.deferred)
          await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        await replyInfoEmbed(interaction, locale, {
          titleKey: "commands.generate.image.no_diffusion_model_title",
          descriptionKey: "commands.generate.image.no_diffusion_model_description",
          tipKeys: await recoveryTips([], "server"),
          color: ColorCode.ERROR,
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      if (!interaction.replied && !interaction.deferred)
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      await replyInfoEmbed(interaction, locale, {
        titleKey: "commands.generate.image.no_api_key_title",
        descriptionKey: "commands.generate.image.no_api_key_description",
        tipKeys: await recoveryTips([], "server"),
        color: ColorCode.ERROR,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    throw error;
  }

  const diffusionModelId =
    getResolvedCapabilityModelId(imageCreds, "image-standard") ?? tomoriState.config.diffusion_model_id;
  if (!diffusionModelId) {
    log.warn(`[Generate Image] No diffusion model configured for server ${tomoriState.server_id}`, undefined, {
      userId: userData.user_id,
      serverId: tomoriState.server_id,
      personaId: tomoriState.persona_id,
      metadata: {
        command: "generate image",
      },
    });
    if (!interaction.replied && !interaction.deferred) await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    await replyInfoEmbed(interaction, locale, {
      titleKey: "commands.generate.image.no_diffusion_model_title",
      descriptionKey: "commands.generate.image.no_diffusion_model_description",
      tipKeys: await recoveryTips([], imageCreds.source),
      color: ColorCode.ERROR,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  let apiKey = imageCreds.apiKey;
  const executionProvider = imageCreds.provider;

  let imageRoute = await resolveStandardImageRoute(imageCreds);
  if (!imageRoute) {
    if (executionProvider === "novelai") {
      await replyInfoEmbed(interaction, locale, {
        titleKey: "commands.generate.image.novelai_redirect_title",
        descriptionKey: "commands.generate.image.novelai_redirect_description",
        color: ColorCode.INFO,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (!interaction.replied && !interaction.deferred) await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    await replyInfoEmbed(interaction, locale, {
      titleKey: "commands.generate.image.unsupported_provider_title",
      descriptionKey: "commands.generate.image.unsupported_provider_description",
      descriptionVars: { provider: getProviderDisplayName(executionProvider) },
      tipKeys: await recoveryTips([], imageCreds.source),
      color: ColorCode.ERROR,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (imageCreds.source === "server") {
    let quotaCheck: QuotaCheckResult;
    try {
      quotaCheck = await checkImageQuota(tomoriState.server_id, interaction.user.id);
    } catch (error) {
      if (error instanceof QuotaUnavailableError) {
        await replyImageQuotaUnavailable(interaction, locale);
        return;
      }
      throw error;
    }

    if (!quotaCheck.allowed) {
      await replyImageQuotaExceeded(
        interaction,
        locale,
        quotaCheck,
        await recoveryTips(["genai.tips.use_personal_providers"], imageCreds.source),
      );
      return;
    }
  }

  let modalSubmitInteraction: ModalSubmitInteraction | undefined;
  let quotaReservation: QuotaReservation | null = null;
  let quotaConsumed = false;
  let submittedInput: { prompt: string; aspectRatio: string; referenceFilenames: string[] } | undefined;
  const recoveryOptions = () =>
    submittedInput
      ? {
          footerKey: "commands.generate.image.recovery_file_footer",
          files: [buildImageGenerationInputAttachment(locale, { kind: "standard", ...submittedInput })],
        }
      : {};

  try {
    const modalComponents = [
      {
        customId: PROMPT_INPUT_ID,
        labelKey: "commands.generate.image.modal.prompt_label",
        descriptionKey: "commands.generate.image.modal.prompt_description",
        placeholder: "commands.generate.image.modal.prompt_placeholder",
        required: true,
        style: TextInputStyle.Paragraph,
        maxLength: 2000,
      },
      {
        customId: REFERENCE_IMAGE_INPUT_IDS[0],
        labelKey: "commands.generate.image.modal.image_upload_label",
        descriptionKey: "commands.generate.image.modal.image_upload_description",
        minValues: 0,
        maxValues: 1,
        required: false,
      },
      {
        customId: REFERENCE_IMAGE_INPUT_IDS[1],
        labelKey: "commands.generate.image.modal.image_upload_2_label",
        descriptionKey: "commands.generate.image.modal.image_upload_description",
        minValues: 0,
        maxValues: 1,
        required: false,
      },
      {
        customId: REFERENCE_IMAGE_INPUT_IDS[2],
        labelKey: "commands.generate.image.modal.image_upload_3_label",
        descriptionKey: "commands.generate.image.modal.image_upload_description",
        minValues: 0,
        maxValues: 1,
        required: false,
      },
      {
        kind: "radioGroup" as const,
        customId: ASPECT_RATIO_SELECT_ID,
        labelKey: "commands.generate.image.modal.aspect_ratio_label",
        descriptionKey: "commands.generate.image.modal.aspect_ratio_description",
        required: true,
        options: [
          { label: "1:1 (Square)", value: "1:1" },
          { label: "2:3 (Portrait)", value: "2:3" },
          { label: "3:2 (Landscape)", value: "3:2" },
          { label: "3:4 (Portrait)", value: "3:4" },
          { label: "4:3 (Landscape)", value: "4:3" },
          { label: "4:5 (Portrait)", value: "4:5" },
          { label: "5:4 (Landscape)", value: "5:4" },
          { label: "9:16 (Mobile Portrait)", value: "9:16" },
          { label: "16:9 (Widescreen)", value: "16:9" },
          { label: "21:9 (Ultra-wide)", value: "21:9" },
        ],
      },
    ];

    const modalResult = await promptWithRawModal(
      interaction,
      locale,
      {
        modalCustomId: MODAL_CUSTOM_ID,
        modalTitleKey: "commands.generate.image.modal.title",
        components: modalComponents,
      },
      true,
    );

    if (modalResult.outcome !== "submit") {
      log.info(`Generate image modal ${modalResult.outcome}`);
      return;
    }

    modalSubmitInteraction = modalResult.interaction;
    const scene = modalResult.values?.[PROMPT_INPUT_ID];
    const aspectRatio = modalResult.values?.[ASPECT_RATIO_SELECT_ID];
    const imageAttachments = REFERENCE_IMAGE_INPUT_IDS.map((customId) => modalResult.attachments?.[customId]).filter(
      (attachment): attachment is APIAttachment => Boolean(attachment),
    );

    if (!modalSubmitInteraction || !scene || !aspectRatio) {
      log.error("Modal result unexpectedly missing required values");
      return;
    }
    submittedInput = {
      prompt: scene,
      aspectRatio,
      referenceFilenames: imageAttachments.map((attachment) => attachment.filename),
    };

    const style = await resolveImageStyleOption(
      interaction,
      tomoriState.server_id,
      locale,
      modalSubmitInteraction,
      recoveryOptions,
    );
    if (style === false) return;
    const displayPrompt = style ? imagePromptWithStyleName(locale, scene, style.name) : scene;
    const prompt = style ? buildStyledImagePrompt(scene, [], false, style.prompt) : scene;

    if (modelSelection) {
      try {
        imageCreds = await resolveCapabilityCredentials(tomoriState.server_id, "image-standard", {
          userId: userData.user_id ?? null,
          modelSelection,
        });
      } catch (error) {
        const denied = findProviderRequestDeniedError(error);
        if (!denied) throw error;
        await replyInfoEmbed(modalSubmitInteraction, locale, {
          ...getProviderRequestFailureCopy(denied, locale),
          color: ColorCode.ERROR,
          flags: MessageFlags.Ephemeral,
          ...recoveryOptions(),
        });
        return;
      }
      apiKey = imageCreds.apiKey;
      imageRoute = await resolveStandardImageRoute(imageCreds);
      if (!imageRoute) throw new GenerationModelUnavailableError();
    }
    const referenceImages: Array<{ mimeType: string; data: string }> = [];
    let referenceImageUrl: string | undefined;

    for (const imageAttachment of imageAttachments) {
      try {
        log.info(`Processing uploaded reference image: ${imageAttachment.filename}`);
        const converted = await convertAttachmentToBase64(imageAttachment);
        referenceImages.push(converted);
        if (!referenceImageUrl) {
          referenceImageUrl = imageAttachment.url;
        }
      } catch (error) {
        log.warn(`Failed to process attachment ${imageAttachment.id}:`, error as Error);

        await replyInfoEmbed(modalSubmitInteraction, locale, {
          titleKey: "commands.generate.image.invalid_image_title",
          descriptionKey: "commands.generate.image.invalid_image_description",
          color: ColorCode.ERROR,
          ...recoveryOptions(),
        });
        return;
      }
    }

    if (referenceImages.length > 0) {
      log.info(`Successfully processed ${referenceImages.length} reference image(s)`);
    }

    const modelCodename = await getDiffusionModelCodename(diffusionModelId);
    const displayModelName = imageCreds.customEndpoint
      ? formatCustomModelDisplay(imageCreds.customEndpoint)
      : modelCodename;

    log.info(
      `Generating image with ${executionProvider} via ${displayModelName}: "${scene.substring(0, 100)}${scene.length > 100 ? "..." : ""}" (aspect ratio: ${aspectRatio}, references: ${referenceImages.length})`,
    );

    if (imageCreds.source === "server") {
      const claim = await reserveImageQuota(tomoriState.server_id, interaction.user.id);
      if (!claim.allowed) {
        await replyImageQuotaExceeded(
          modalSubmitInteraction,
          locale,
          claim,
          await recoveryTips(["genai.tips.use_personal_providers"], "server"),
        );
        return;
      }
      quotaReservation = claim.reservation;
    }

    const startTime = performance.now();

    let generatedImageData: string | null = null;
    if (imageRoute.kind === "custom") {
      const endpoint = imageRoute.endpoint;
      const result = await withProviderUsageContext(imageCreds.usageContext, () =>
        generateCustomImageViaEndpoint({
          endpoint,
          apiKey,
          prompt,
          aspectRatio,
          referenceImages: referenceImages.length > 0 ? referenceImages : undefined,
        }),
      );
      generatedImageData = result.imageData;
    } else if (imageRoute.kind === "native") {
      const provider = imageRoute.provider;
      const result = await withProviderUsageContext(imageCreds.usageContext, () =>
        provider.generateNativeImage({
          apiKey,
          model: modelCodename,
          prompt,
          aspectRatio,
          ...(referenceImages.length > 0 ? { referenceImages } : {}),
        }),
      );
      generatedImageData = result.imageData;
    } else if (imageRoute.kind === "openrouter") {
      const result = await withProviderUsageContext(imageCreds.usageContext, async () =>
        generateOpenRouterImage({
          apiKey,
          modelCodename,
          prompt,
          aspectRatio,
          ...(referenceImages.length > 0 ? { referenceImages } : {}),
        }),
      );
      reportProviderUsage(imageCreds.usageContext, { modelCodename, costUsd: result.costUsd });
      generatedImageData = result.imageData;
    } else if (imageRoute.kind === "google") {
      const ai = new GoogleGenAI({ apiKey });
      const chat = ai.chats.create({
        model: modelCodename,
      });

      const messageParts = buildGeminiImagePromptParts(prompt, referenceImages);

      const response = await withProviderUsageContext(imageCreds.usageContext, () =>
        chat.sendMessage({
          message: messageParts,
          config: {
            responseModalities: ["IMAGE"],
            imageConfig: {
              aspectRatio: aspectRatio,
            },
          },
        }),
      );

      const rejection = getProviderContentRejectionCode(response);
      if (rejection) throw Object.assign(new Error("Image request blocked by the provider"), { code: rejection });
      if (response?.candidates && response.candidates.length > 0 && response.candidates[0]?.content?.parts) {
        for (const part of response.candidates[0].content.parts) {
          if (part.inlineData) {
            generatedImageData = part.inlineData.data ?? null;
            break;
          }
        }
      }
    } else if (imageRoute.kind === "zai") {
      if (referenceImages.length > 0) {
        await modalSubmitInteraction.followUp({
          embeds: [
            createStandardEmbed(locale, {
              titleKey: "commands.generate.image.reference_images_ignored_title",
              descriptionKey: "commands.generate.image.zai_no_img2img_warning",
              color: ColorCode.WARN,
            }),
          ],
        });
      }
      const { generateZaiNativeImage } = await import("@/providers/zai/zaiImageGeneration");
      const result = await withProviderUsageContext(imageCreds.usageContext, () =>
        generateZaiNativeImage({
          apiKey,
          model: modelCodename,
          prompt,
          aspectRatio,
          endpointUrl:
            executionProvider === "zaicoding" ? ZAI_CODING_IMAGES_GENERATIONS_URL : ZAI_GENERAL_IMAGES_GENERATIONS_URL,
        }),
      );
      generatedImageData = result.imageData;
    } else {
      if (referenceImages.length > 0) {
        await modalSubmitInteraction.followUp({
          embeds: [
            createStandardEmbed(locale, {
              titleKey: "commands.generate.image.reference_images_ignored_title",
              descriptionKey: "commands.generate.image.nvidia_no_img2img_warning",
              color: ColorCode.WARN,
            }),
          ],
        });
      }
      const { generateNvidiaNativeImage } = await import("@/providers/nvidia/nvidiaImageGeneration");
      const result = await withProviderUsageContext(imageCreds.usageContext, () =>
        generateNvidiaNativeImage({
          apiKey,
          model: modelCodename,
          prompt,
          aspectRatio,
          referenceImages: referenceImages.length > 0 ? referenceImages : undefined,
        }),
      );
      generatedImageData = result.imageData;
    }

    const endTime = performance.now();
    const generationTimeSeconds = ((endTime - startTime) / 1000).toFixed(1);

    if (!generatedImageData) {
      await reportProviderFailure({
        summary: "Image generation returned no data",
        errorType: "ImageGenerationFailed",
        error: new Error("Missing image data"),
        expected: false,
        dimensions: { operation: "image-generation", provider: executionProvider },
        serverId: tomoriState.server_id,
        userId: userData.user_id ?? null,
      });
      await replyInfoEmbed(modalSubmitInteraction, locale, {
        titleKey: "commands.generate.image.error_generation_failed_title",
        descriptionKey: "commands.generate.image.error_no_image",
        tipKeys: await recoveryTips(["genai.tips.wait_and_retry"], imageCreds.source),
        color: ColorCode.ERROR,
        ...recoveryOptions(),
      });
      return;
    }

    const preparedImage = await prepareGeneratedImage(
      Buffer.from(generatedImageData, "base64"),
      displayPrompt,
      locale,
      undefined,
      modalSubmitInteraction.attachmentSizeLimit,
    );
    const filename = `generated_${Date.now()}.${preparedImage.extension}`;
    const attachment = new AttachmentBuilder(preparedImage.buffer, { name: filename }).setSpoiler(spoiler);

    // Settled before Discord delivery so a failed send does not refund an already-generated image.
    quotaConsumed = true;
    // Record canonical generation telemetry; quota tables enforce limits only.
    if (userData.user_id) {
      statRepository.recordStat({
        serverId: tomoriState.server_id,
        userId: userData.user_id,
        lineageId: tomoriState.persona_lineage_id ?? 0,
        metric: "image_generated",
        // Keyed by model codename for per-model breakdown because this dimension cannot be reconstructed later.
        metricKey: modelCodename,
        credentialProvider: imageCreds.usageContext?.credentialProvider,
      });
    }

    const successEmbed = new EmbedBuilder()
      .setTitle(localizedStatusTitle(locale, "commands.generate.image.success_title", ColorCode.SUCCESS))
      .setColor(ColorCode.SUCCESS)
      .setFooter({
        text: localizer(
          locale,
          preparedImage.promptAttachment
            ? "commands.generate.image.prompt_attached_footer"
            : "commands.generate.image.prompt_embedded_footer",
        ),
      })
      .addFields([
        {
          name: localizer(locale, "commands.generate.image.field_model"),
          value: displayModelName,
          inline: true,
        },
        {
          name: localizer(locale, "commands.generate.image.field_generation_time"),
          value: `${generationTimeSeconds}s`,
          inline: true,
        },
        {
          name: localizer(locale, "commands.generate.image.field_aspect_ratio"),
          value: aspectRatio,
          inline: true,
        },
      ]);

    if (referenceImageUrl && !spoiler) {
      successEmbed.setThumbnail(referenceImageUrl);
    }

    const sentMessage = await uploadGeneratedMedia(
      modalSubmitInteraction,
      locale,
      {
        embeds: [successEmbed],
        files: preparedImage.promptAttachment ? [attachment, preparedImage.promptAttachment] : [attachment],
      },
      (keys) => recoveryTips(keys, imageCreds.source),
      recoveryOptions,
    );
    if (!sentMessage) return;
    await recordMinimalNoticeRef(sentMessage.id, {
      kind: "generation",
      source: { provider: executionProvider, model: imageCreds.customEndpoint?.model_name?.trim() || modelCodename },
      prompt: displayPrompt,
    });

    log.success(`Successfully generated and sent image (${generationTimeSeconds}s)`);
  } catch (error) {
    if (error instanceof QuotaUnavailableError) {
      await replyImageQuotaUnavailable(modalSubmitInteraction ?? interaction, locale);
      return;
    }
    if (error instanceof GenerationModelUnavailableError) {
      await replyGenerationModelUnavailable(modalSubmitInteraction ?? interaction, locale, recoveryOptions());
      return;
    }
    const denied = findProviderRequestDeniedError(error, imageCreds?.usageContext);
    if (denied) {
      await replyInfoEmbed(modalSubmitInteraction ?? interaction, locale, {
        ...getProviderRequestFailureCopy(denied, locale),
        color: ColorCode.ERROR,
        flags: MessageFlags.Ephemeral,
        ...recoveryOptions(),
      });
      return;
    }
    const errorMessage = error instanceof Error ? error.message : String(error);
    const failure = createProviderToolFailure(error, {
      locale,
      provider: executionProvider,
      credentialScope: imageCreds.source,
    }).failure;
    const failureCode = failure?.code;

    const requiresChatCompletions = error instanceof CustomImageChatCompletionsRequiredError;
    const personal = imageCreds.source === "personal";
    const accessDenied =
      isCredentialRejection(failure) || failureCode === "authentication" || /\bPERMISSION_DENIED\b/i.test(errorMessage);
    const balanceExhausted = isAccountBalanceExhaustedError({
      type: "api_error",
      message: errorMessage,
      retryable: false,
    });
    const rateLimited =
      ["429", "rate_limit", "RESOURCE_EXHAUSTED"].includes(failureCode ?? "") ||
      /\b(?:RESOURCE_EXHAUSTED|rate[_ -]?limit)\b/i.test(errorMessage);
    const blocked =
      providerContentRejectionSchema.safeParse(failureCode).success ||
      /\b(?:safety|content filter|RECITATION)\b/i.test(errorMessage);
    const billing =
      ["402", "quota"].includes(failureCode ?? "") ||
      /\b(?:billing|payment|quota|balance|credits?|402)\b/i.test(errorMessage);
    const refusal = requiresChatCompletions
      ? "none"
      : blocked
        ? "safety"
        : accessDenied
          ? "authentication"
          : balanceExhausted
            ? "billing"
            : rateLimited
              ? "rate_limit"
              : billing
                ? "billing"
                : "none";

    await reportProviderFailure({
      summary: "Image generation failed",
      errorType: "ImageGenerationFailed",
      error,
      expected: requiresChatCompletions || refusal !== "none",
      serverId: tomoriState.server_id,
      userId: userData.user_id ?? null,
      dimensions: { operation: "image-generation", provider: executionProvider, refusal },
      metadata: { credentialSource: imageCreds.source },
      redactValues: [apiKey],
    });

    const copy = {
      billing: {
        titleKey: "commands.generate.image.error_billing_title",
        descriptionKey: "commands.generate.image.error_billing_description",
        tip: "genai.tips.check_provider_quota",
      },
      safety: {
        titleKey: "commands.generate.image.error_safety_title",
        descriptionKey: "commands.generate.image.error_safety_description",
        tip: "genai.tips.revise_image_prompt",
      },
      authentication: {
        titleKey: "commands.generate.image.error_generation_failed_title",
        descriptionKey: "commands.generate.image.error_access_description",
        tip: personal ? "genai.tips.verify_api_key_personal" : "genai.tips.verify_api_key",
      },
      rate_limit: {
        titleKey: "genai.stream.rate_limit_title",
        descriptionKey: "commands.generate.image.error_rate_description",
        tip: "genai.tips.wait_and_retry",
      },
      none: {
        titleKey: "commands.generate.image.error_generation_failed_title",
        descriptionKey: "commands.generate.image.error_generation_failed_description",
        tip: requiresChatCompletions
          ? customImageChatCompletionsTipKey(imageCreds.source)
          : personal
            ? "genai.tips.switch_model_provider_personal"
            : "genai.tips.wait_and_retry",
      },
    }[refusal];
    await replyInfoEmbed(modalSubmitInteraction ?? interaction, locale, {
      titleKey: copy.titleKey,
      descriptionKey: copy.descriptionKey,
      descriptionVars: { error: failure?.reason ?? "" },
      color: ColorCode.ERROR,
      flags: MessageFlags.Ephemeral,
      tipKeys: await recoveryTips([copy.tip], imageCreds.source),
      // The modal submit was deferred publicly, so this reply lands in the channel despite its flag.
      restrictedDetail: buildRestrictedErrorDetail(redactProviderDetail(errorMessage, apiKey), {
        textCredentialSource: imageCreds.source,
        triggererDiscId: interaction.user.id,
      }),
      ...recoveryOptions(),
    });
  } finally {
    if (quotaReservation && !quotaConsumed) {
      await releaseImageQuota(tomoriState.server_id, interaction.user.id, quotaReservation);
    }
  }
}
