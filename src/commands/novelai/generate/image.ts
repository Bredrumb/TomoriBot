import { withProviderUsageContext } from "@/utils/provider/providerUsage";
import {
  addGenerationModelOption,
  createGenerationModelAutocomplete,
  resolveGenerationModelOption,
  resolveDefaultImageModel,
  replyGenerationModelUnavailable,
} from "@/utils/discord/autocomplete/generationModelAutocomplete";
import { GenerationModelUnavailableError, validateGenerationModelSelection } from "@/utils/provider/generationModels";
import type { GenerationModelSelection } from "@/types/provider/generationModels";
import {
  AttachmentBuilder,
  EmbedBuilder,
  MessageFlags,
  TextInputStyle,
  type APIAttachment,
  type ChatInputCommandInteraction,
  type Client,
  type ModalSubmitInteraction,
  type SlashCommandSubcommandBuilder,
} from "discord.js";
import { getCachedTomoriState } from "@/utils/cache/tomoriStateCache";
import { applyPersonalProviderSelectionsToTomoriState } from "@/utils/provider/personalProviderRuntime";
import { getOptApiKeyCredentials } from "@/utils/security/crypto";
import { CredentialUnavailableError, resolveCapabilityCredentials } from "@/utils/provider/credentialResolver";
import { ColorCode, log } from "@/utils/misc/logger";
import { localizer } from "@/utils/text/localizer";
import { promptWithRawModal } from "@/utils/discord/ui/modals";
import { replyInfoEmbed } from "@/utils/discord/ui/embeds";
import type { TomoriState, UserRow } from "@/types/db/schema";
import {
  checkImageQuota,
  releaseImageQuota,
  reserveImageQuota,
  type QuotaCheckResult,
} from "@/utils/quota/imageQuotaManager";
import { QuotaUnavailableError } from "@/utils/quota/quotaErrors";
import type { QuotaReservation } from "@/utils/db/repositories/QuotaRepository";
import { reportProviderFailure } from "@/utils/provider/providerErrorMetrics";
import { statRepository } from "@/utils/db/repositories";
import { resolveNaiImageParams } from "@/utils/image/naiImageParams";
import { resolveNaiDiffusionModel } from "@/utils/image/naiDiffusionModels";
import { normalizeNaiReferenceImage } from "@/utils/image/imageProcessor";
import { prepareGeneratedImage } from "@/utils/image/generatedImageMetadata";
import { recordMinimalNoticeRef } from "@/utils/discord/minimalNoticeBodies";
import { buildImageGenerationInputAttachment } from "@/utils/image/imageGenerationInput";
import { MEDIA_LIMITS } from "@/utils/security/rateLimiter";
import { safeDownload } from "@/utils/security/safeDownload";
import { localizedStatusTitle } from "@/utils/discord/ui/statusTitle";
import { withProviderOptionCopy } from "@/utils/provider/providerOptionRegistry";
import {
  NAI_DEFAULT_NEGATIVE_PROMPT,
  classifyNaiImageError,
  generateNovelAiImage,
  supportsNaiPreciseReference,
  type NaiImageReference,
} from "@/utils/image/naiImageGeneration";

const MODAL_CUSTOM_ID = "novelai_generate_image_modal";
const PROMPT_INPUT_ID = "nai_image_prompt";
const NEGATIVE_TAGS_INPUT_ID = "nai_image_negative_tags";
const CHARACTER_REFERENCE_INPUT_ID = "nai_image_character_reference";
const ORIENTATION_SELECT_ID = "nai_image_orientation";

async function replyNaiQuotaExceeded(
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

function splitTags(rawTags: string): string[] {
  return rawTags
    .split(/[,\u3001]/)
    .map((tag) => tag.trim())
    .filter((tag) => tag.length > 0);
}

async function resolveSelectedNaiCredentials(
  serverId: number,
  userId: number | null,
  modelSelection: GenerationModelSelection,
) {
  if (modelSelection.kind !== "image-nai" || modelSelection.provider !== "novelai") {
    throw new GenerationModelUnavailableError();
  }
  await validateGenerationModelSelection(serverId, userId, modelSelection);
  if (modelSelection.source === "server") {
    const apiKey = await getOptApiKeyCredentials(serverId, "novelai");
    if (apiKey) return { ...apiKey, source: "server" as const };
  }
  return resolveCapabilityCredentials(serverId, "image-nai", { userId, modelSelection });
}

async function prepareCharacterReference(attachment: APIAttachment): Promise<NaiImageReference> {
  if (!attachment.content_type?.startsWith("image/")) {
    throw new Error("Invalid character reference image type");
  }

  const downloadResult = await safeDownload(attachment.url, {
    maxSizeMB: MEDIA_LIMITS.MAX_MEDIA_SIZE_MB,
    timeoutMs: 10_000,
    knownSize: attachment.size,
  });
  if (!downloadResult.success || !downloadResult.buffer) {
    throw new Error(
      `Failed to fetch character reference image: ${downloadResult.details ?? downloadResult.error ?? "unknown error"}`,
    );
  }

  const normalizedBuffer = await normalizeNaiReferenceImage(downloadResult.buffer);

  return { data: normalizedBuffer.toString("base64"), role: "character_style" };
}

export const configureSubcommand = (subcommand: SlashCommandSubcommandBuilder) =>
  addGenerationModelOption(
    subcommand
      .setName("image")
      .setDescription(localizer("en-US", "commands.novelai.generate.image.description"))
      .addBooleanOption((option) =>
        option
          .setName("nsfw")
          .setDescription(localizer("en-US", "commands.novelai.generate.image.nsfw_description"))
          .setRequired(false),
      ),
    "commands.novelai.generate.image.model_description",
  );

export const autocomplete = createGenerationModelAutocomplete("image-nai");

export async function execute(
  _client: Client,
  interaction: ChatInputCommandInteraction,
  userData: UserRow,
  locale: string,
): Promise<void> {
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
  let modalSubmitInteraction: ModalSubmitInteraction | undefined;
  let quotaReservation: QuotaReservation | null = null;
  let quotaConsumed = false;
  let tomoriState: TomoriState | null = null;
  let resolvedModel: Awaited<ReturnType<typeof resolveNaiDiffusionModel>> | null = null;
  let imageCreds: Awaited<ReturnType<typeof resolveSelectedNaiCredentials>> | undefined;
  let submittedInput:
    | { prompt: string; negativeTags: string; orientation: string; referenceFilenames: string[] }
    | undefined;
  const recoveryOptions = () =>
    submittedInput
      ? {
          footerKey: "commands.generate.image.recovery_file_footer",
          files: [buildImageGenerationInputAttachment(locale, { kind: "novelai", ...submittedInput })],
        }
      : {};
  const recoveryTips = async (tipKeys: string[], credentialSource: "server" | "personal") => {
    return withProviderOptionCopy(tipKeys, {
      surface: "recovery",
      managedProvider: null,
      userDiscId: interaction.user.id,
      serverId: tomoriState?.server_id,
      credentialScope: credentialSource,
    });
  };

  try {
    tomoriState = await getCachedTomoriState(serverId);
    if (!tomoriState) {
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
      tomoriState.server_id,
      userData.user_id ?? null,
      locale,
      "image-nai",
    );
    if (explicitSelection === false) return;
    const spoiler = interaction.options.getBoolean("nsfw") ?? false;

    const overlay = await applyPersonalProviderSelectionsToTomoriState(tomoriState, userData.user_id ?? null);
    tomoriState = overlay.tomoriState;

    if (!tomoriState.config.imagegen_enabled) {
      await replyInfoEmbed(interaction, locale, {
        titleKey: "commands.generate.image.disabled_title",
        descriptionKey: "commands.generate.image.disabled_description",
        color: ColorCode.ERROR,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const selected =
      explicitSelection ?? (await resolveDefaultImageModel(tomoriState, userData.user_id ?? null, "image-nai"));
    const personal = overlay.activeConfigs.image_nai;
    const source = selected?.source ?? (personal ? "personal" : "server");
    if (source === "server" && tomoriState.config.user_byok_mode) {
      await replyInfoEmbed(interaction, locale, {
        titleKey: "general.errors.personal_provider_required_title",
        descriptionKey: "general.errors.personal_provider_required_description",
        tipKeys: await recoveryTips([], "personal"),
        color: ColorCode.ERROR,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    const modelId =
      selected?.modelId ?? (personal ? personal.nai_diffusion_model_id : tomoriState.config.nai_diffusion_model_id);
    if (modelId == null) {
      await replyInfoEmbed(interaction, locale, {
        titleKey: "commands.novelai.generate.image.no_model_title",
        descriptionKey: "commands.novelai.generate.image.no_model_description",
        tipKeys: await recoveryTips([], source),
        color: ColorCode.ERROR,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    const modelSelection: GenerationModelSelection = selected ?? {
      kind: "image-nai",
      provider: "novelai",
      source,
      modelId,
    };
    imageCreds = await resolveSelectedNaiCredentials(tomoriState.server_id, userData.user_id ?? null, modelSelection);

    const effectiveImageParams = resolveNaiImageParams(tomoriState.config);

    if (imageCreds.source === "server") {
      const quotaCheck = await checkImageQuota(tomoriState.server_id, interaction.user.id);
      if (!quotaCheck.allowed) {
        await replyNaiQuotaExceeded(
          interaction,
          locale,
          quotaCheck,
          await recoveryTips(["genai.tips.use_personal_providers"], "server"),
        );
        return;
      }
    }

    const modalResult = await promptWithRawModal(
      interaction,
      locale,
      {
        modalCustomId: MODAL_CUSTOM_ID,
        modalTitleKey: "commands.novelai.generate.image.modal_title",
        components: [
          {
            customId: PROMPT_INPUT_ID,
            labelKey: "commands.novelai.generate.image.prompt_label",
            descriptionKey: "commands.novelai.generate.image.prompt_modal_description",
            placeholder: "commands.novelai.generate.image.prompt_placeholder",
            required: true,
            style: TextInputStyle.Paragraph,
            maxLength: 2000,
          },
          {
            customId: NEGATIVE_TAGS_INPUT_ID,
            labelKey: "commands.novelai.generate.image.negative_tags_label",
            descriptionKey: "commands.novelai.generate.image.negative_tags_modal_description",
            placeholder: "commands.novelai.generate.image.negative_tags_placeholder",
            required: false,
            style: TextInputStyle.Paragraph,
            maxLength: 1000,
          },
          {
            customId: CHARACTER_REFERENCE_INPUT_ID,
            labelKey: "commands.novelai.generate.image.character_reference_label",
            descriptionKey: "commands.novelai.generate.image.character_reference_modal_description",
            minValues: 0,
            maxValues: 1,
            required: false,
          },
          {
            kind: "radioGroup" as const,
            customId: ORIENTATION_SELECT_ID,
            labelKey: "commands.novelai.generate.image.orientation_label",
            descriptionKey: "commands.novelai.generate.image.orientation_modal_description",
            required: true,
            options: [
              {
                label: localizer(locale, "commands.novelai.generate.image.orientation_choice_portrait"),
                value: "portrait",
              },
              {
                label: localizer(locale, "commands.novelai.generate.image.orientation_choice_landscape"),
                value: "landscape",
              },
              {
                label: localizer(locale, "commands.novelai.generate.image.orientation_choice_square"),
                value: "square",
              },
            ],
          },
        ],
      },
      true,
    );

    if (modalResult.outcome !== "submit") {
      return;
    }

    modalSubmitInteraction = modalResult.interaction;
    const prompt = modalResult.values?.[PROMPT_INPUT_ID]?.trim();
    const negativeTagsInput = modalResult.values?.[NEGATIVE_TAGS_INPUT_ID]?.trim() ?? "";
    const orientation = modalResult.values?.[ORIENTATION_SELECT_ID];
    const characterReference = modalResult.attachments?.[CHARACTER_REFERENCE_INPUT_ID];

    if (!modalSubmitInteraction || !prompt || !orientation) {
      log.error("NovelAI generate image modal missing required values");
      return;
    }
    imageCreds = await resolveSelectedNaiCredentials(tomoriState.server_id, userData.user_id ?? null, modelSelection);
    const { apiKey } = imageCreds;
    resolvedModel = await resolveNaiDiffusionModel({
      ...tomoriState.config,
      nai_diffusion_model_id: modelSelection.modelId,
    });
    if (resolvedModel?.diffusionModelId !== modelSelection.modelId) throw new GenerationModelUnavailableError();
    submittedInput = {
      prompt,
      negativeTags: negativeTagsInput,
      orientation,
      referenceFilenames: characterReference ? [characterReference.filename] : [],
    };

    if (characterReference && !supportsNaiPreciseReference(resolvedModel.codename)) {
      await replyInfoEmbed(modalSubmitInteraction, locale, {
        titleKey: "commands.novelai.generate.image.character_reference_requires_v4_title",
        descriptionKey: "commands.novelai.generate.image.character_reference_requires_v4_description",
        descriptionVars: {
          model: resolvedModel.codename,
        },
        color: ColorCode.ERROR,
        ...recoveryOptions(),
      });
      return;
    }

    const negativePromptParts =
      (tomoriState.config.image_default_negative_tags?.length ?? 0) > 0
        ? [...(tomoriState.config.image_default_negative_tags ?? [])]
        : [NAI_DEFAULT_NEGATIVE_PROMPT];
    const userNegativeTags = splitTags(negativeTagsInput);
    negativePromptParts.push(...userNegativeTags);
    const effectiveNegativePrompt = negativePromptParts.join(", ");
    const positivePromptParts = [...(tomoriState.config.image_default_positive_tags ?? []), ...splitTags(prompt)];
    const effectivePrompt = positivePromptParts.join(", ");

    const references: NaiImageReference[] = [];
    if (characterReference) {
      try {
        references.push(await prepareCharacterReference(characterReference));
      } catch (error) {
        await replyInfoEmbed(modalSubmitInteraction, locale, {
          titleKey: "commands.novelai.generate.image.invalid_reference_title",
          descriptionKey: "commands.novelai.generate.image.invalid_reference_description",
          color: ColorCode.ERROR,
          ...recoveryOptions(),
        });
        log.warn("[NAI] Invalid character reference attachment for slash command", error as Error);
        return;
      }
    }

    const startTime = performance.now();

    log.info(
      `[NAI] Slash command generation with model "${resolvedModel.codename}" (orientation: ${orientation}, references: ${references.length})`,
    );

    if (imageCreds.source === "server") {
      const claim = await reserveImageQuota(tomoriState.server_id, interaction.user.id);
      if (!claim.allowed) {
        await replyNaiQuotaExceeded(
          modalSubmitInteraction,
          locale,
          claim,
          await recoveryTips(["genai.tips.use_personal_providers"], "server"),
        );
        return;
      }
      quotaReservation = claim.reservation;
    }

    const generationModel = resolvedModel;
    const imageBuffer = await withProviderUsageContext(imageCreds.usageContext, () =>
      generateNovelAiImage({
        apiKey,
        model: generationModel.codename,
        prompt: effectivePrompt,
        negativePrompt: effectiveNegativePrompt,
        orientation,
        imageParams: effectiveImageParams,
        references,
      }),
    );

    const generationTimeSeconds = ((performance.now() - startTime) / 1000).toFixed(1);
    const preparedImage = await prepareGeneratedImage(
      imageBuffer,
      effectivePrompt,
      locale,
      effectiveNegativePrompt,
      modalSubmitInteraction.attachmentSizeLimit,
    );
    // Marked consumed before Discord upload so a failed message delivery does not refund generation quota.
    quotaConsumed = true;
    // Record canonical generation telemetry; quota tables enforce limits only.
    if (userData.user_id) {
      statRepository.recordStat({
        serverId: tomoriState.server_id,
        userId: userData.user_id,
        lineageId: tomoriState.persona_lineage_id ?? 0,
        metric: "image_generated",
        metricKey: resolvedModel.codename,
      });
    }

    const filename = `nai_generated_${Date.now()}.${preparedImage.extension}`;
    const attachment = new AttachmentBuilder(preparedImage.buffer, {
      name: filename,
    }).setSpoiler(spoiler);

    const successEmbed = new EmbedBuilder()
      .setTitle(localizedStatusTitle(locale, "commands.novelai.generate.image.success_title", ColorCode.SUCCESS))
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
          name: localizer(locale, "commands.novelai.generate.image.field_model"),
          value: resolvedModel.codename,
          inline: true,
        },
        {
          name: localizer(locale, "commands.novelai.generate.image.field_generation_time"),
          value: `${generationTimeSeconds}s`,
          inline: true,
        },
        {
          name: localizer(locale, "commands.novelai.generate.image.field_orientation"),
          value: orientation,
          inline: true,
        },
      ]);

    if (!spoiler) successEmbed.setImage(`attachment://${filename}`);

    if (characterReference?.url && !spoiler) {
      successEmbed.setThumbnail(characterReference.url);
    }

    const sentMessage = await modalSubmitInteraction.editReply({
      embeds: [successEmbed],
      files: preparedImage.promptAttachment ? [attachment, preparedImage.promptAttachment] : [attachment],
    });
    await recordMinimalNoticeRef(sentMessage.id, {
      kind: "generation",
      source: { provider: "novelai", model: resolvedModel.codename },
      prompt: effectivePrompt,
    });
  } catch (error) {
    if (error instanceof QuotaUnavailableError) {
      await replyInfoEmbed(modalSubmitInteraction ?? interaction, locale, {
        titleKey: "commands.generate.image.error_generation_failed_title",
        descriptionKey: "commands.generate.image.quota_unavailable_description",
        color: ColorCode.ERROR,
        flags: MessageFlags.Ephemeral,
        ...recoveryOptions(),
      });
      return;
    }
    if (error instanceof CredentialUnavailableError) {
      const personal = error.source === "personal";
      await replyInfoEmbed(modalSubmitInteraction ?? interaction, locale, {
        titleKey: personal
          ? "general.errors.personal_provider_credentials_error_title"
          : "commands.novelai.generate.image.no_api_key_title",
        descriptionKey: personal
          ? "general.errors.personal_provider_credentials_error_description"
          : "commands.novelai.generate.image.no_api_key_description",
        tipKeys: await recoveryTips([], error.source),
        color: ColorCode.ERROR,
        flags: MessageFlags.Ephemeral,
        ...recoveryOptions(),
      });
      return;
    }
    if (error instanceof GenerationModelUnavailableError) {
      await replyGenerationModelUnavailable(modalSubmitInteraction ?? interaction, locale);
      return;
    }
    const errorKind = classifyNaiImageError(error);
    await reportProviderFailure({
      summary: "Error in /novelai generate image command",
      errorType: "CommandExecutionError",
      error,
      expected: errorKind !== "other",
      redactValues: imageCreds ? [imageCreds.apiKey] : [],
      serverId: tomoriState?.server_id ?? null,
      userId: userData.user_id ?? null,
      dimensions: { operation: "image-generation", provider: "novelai", errorKind },
      metadata: {
        command: "novelai generate image",
        guildId: interaction.guild?.id ?? null,
        userDiscId: interaction.user.id,
        model: resolvedModel?.codename ?? null,
      },
    });

    const replyTarget = modalSubmitInteraction ?? interaction;
    const isPersonalNai = imageCreds?.source === "personal";
    const credentialSource = imageCreds?.source ?? "server";

    if (errorKind === "quota") {
      const tipKeys = await recoveryTips(
        isPersonalNai
          ? ["genai.tips.top_up_provider_balance", "genai.tips.disable_personal_text_override"]
          : ["genai.tips.wait_and_retry"],
        credentialSource,
      );
      await replyInfoEmbed(replyTarget, locale, {
        titleKey: "commands.novelai.generate.image.quota_error_title",
        descriptionKey: "commands.novelai.generate.image.quota_error_description",
        color: ColorCode.ERROR,
        tipKeys,
        ...recoveryOptions(),
      });
      return;
    }

    if (errorKind === "auth") {
      const tipKeys = await recoveryTips(
        isPersonalNai ? ["genai.tips.verify_api_key_personal"] : ["genai.tips.verify_api_key"],
        credentialSource,
      );
      await replyInfoEmbed(replyTarget, locale, {
        titleKey: "commands.novelai.generate.image.auth_error_title",
        descriptionKey: "commands.novelai.generate.image.auth_error_description",
        color: ColorCode.ERROR,
        tipKeys,
        ...recoveryOptions(),
      });
      return;
    }

    if (errorKind === "rate_limit") {
      await replyInfoEmbed(replyTarget, locale, {
        titleKey: "commands.novelai.generate.image.rate_limit_error_title",
        descriptionKey: "commands.novelai.generate.image.rate_limit_error_description",
        color: ColorCode.ERROR,
        tipKeys: await recoveryTips(["genai.tips.wait_and_retry"], credentialSource),
        ...recoveryOptions(),
      });
      return;
    }

    const tipKeys = await recoveryTips(
      isPersonalNai ? ["genai.tips.disable_personal_text_override"] : ["genai.tips.wait_and_retry"],
      credentialSource,
    );
    await replyInfoEmbed(replyTarget, locale, {
      titleKey: "commands.novelai.generate.image.error_title",
      descriptionKey: "commands.novelai.generate.image.error_description",
      descriptionVars: {
        error: localizer(
          locale,
          errorKind === "invalid_request" ? "genai.tool_failure.invalid_request" : "genai.tool_failure.provider_error",
        ),
      },
      color: ColorCode.ERROR,
      tipKeys,
      ...recoveryOptions(),
    });
  } finally {
    if (tomoriState && quotaReservation && !quotaConsumed) {
      await releaseImageQuota(tomoriState.server_id, interaction.user.id, quotaReservation);
    }
  }
}
