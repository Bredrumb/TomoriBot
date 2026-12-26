import { type Client, escapeMarkdown } from "discord.js";
import type { SummaryEmbedOptions } from "@/types/discord/embed";
import type { TomoriState } from "@/types/db/schema";
import { configRepository, llmModelRepo, llmOverrideRepo, personaRepository } from "@/utils/db/repositories";
import { formatImageModelDefault, summarizeImageModels } from "@/utils/discord/ui/imageModelPicker";
import { loadImageModelOptions } from "@/utils/provider/usableImageModels";
import { getDiffusionModelById } from "@/utils/image/naiDiffusionModels";
import { getQuotaConfig } from "@/utils/quota/imageQuotaManager";
import { getTextQuotaConfig } from "@/utils/quota/textQuotaManager";
import { getVideoQuotaConfig } from "@/utils/quota/videoQuotaManager";
import {
  resolveConfiguredServerTranscriptionTarget,
  resolveSpeechTargets,
} from "@/utils/provider/speechEndpointResolver";
import { formatCustomModelDisplay } from "@/utils/provider/customProviderUtils";
import { formatLlmDisplayLabel } from "@/utils/provider/modelDisplay";
import { resolveCustomEndpointForProvider } from "@/utils/provider/customEndpointService";
import { getProviderDisplayName } from "@/utils/provider/providerInfoRegistry";
import { ColorCode } from "@/utils/misc/logger";
import { localizer } from "@/utils/text/localizer";
import { formatBooleanLocalized } from "@/utils/text/processors/formatters";
import { formatHumanizerSummary } from "@/utils/discord/humanizerOptions";
import { loadVideoModelById } from "@/utils/metrics/dbStats";
import { formatChannelLlmOverrides, formatPersonaLlmOverrides } from "@/utils/metrics/status/channelFormatters";
import { fitStatusListPage, type StatusListPage } from "@/utils/metrics/status/listPageFitter";
import {
  formatFallbackChain,
  formatOmittedSamplingParams,
  formatQuotaLimitValue,
  getThinkingLevelLabel,
} from "@/utils/metrics/status/sharedFormatters";

export async function buildServerModelPages(
  client: Client,
  serverDiscId: string,
  tomoriState: TomoriState,
  locale: string,
): Promise<SummaryEmbedOptions[]> {
  const config = tomoriState.config;
  const llm = tomoriState.llm;
  const [
    allPersonas,
    channelLlmOverrides,
    imageQuotaConfig,
    textQuotaConfig,
    videoQuotaConfig,
    diffusionModel,
    imageModels,
    imageStyles,
    embeddingModel,
    videoModel,
    naiDiffusionModel,
    speechModel,
    transcriptionModel,
    visionEndpoint,
  ] = await Promise.all([
    personaRepository.loadAllForServer(serverDiscId),
    llmOverrideRepo.getAllChannelLlmOverridesForServer(tomoriState.server_id),
    getQuotaConfig(tomoriState.server_id),
    getTextQuotaConfig(tomoriState.server_id),
    getVideoQuotaConfig(tomoriState.server_id),
    config.diffusion_model_id ? getDiffusionModelById(config.diffusion_model_id) : Promise.resolve(null),
    loadImageModelOptions({ kind: "server", ownerId: tomoriState.server_id }, true),
    configRepository.loadImageStyleSnippets(tomoriState.server_id),
    config.embedding_model_id ? llmModelRepo.loadEmbeddingModelById(config.embedding_model_id) : Promise.resolve(null),
    config.video_model_id ? loadVideoModelById(config.video_model_id) : Promise.resolve(null),
    config.nai_diffusion_model_id ? getDiffusionModelById(config.nai_diffusion_model_id) : Promise.resolve(null),
    resolveSpeechTargets(tomoriState.server_id),
    resolveConfiguredServerTranscriptionTarget(tomoriState.server_id),
    tomoriState.vision_llm
      ? resolveCustomEndpointForProvider(
          tomoriState.vision_llm.llm_provider.toLowerCase(),
          "text",
          config.vision_llm_id,
        )
      : Promise.resolve(null),
  ]);

  const modelValue = config.llm_id
    ? formatLlmDisplayLabel(llm, config.custom_model_name, config.other_model_codename)
    : config.user_byok_mode
      ? localizer(locale, "commands.choices.none_user_byok")
      : localizer(locale, "commands.choices.none");
  // Use the vision endpoint's own model_name rather than text overrides so custom vision models render accurately.
  const visionModelValue = tomoriState.vision_llm
    ? formatLlmDisplayLabel(tomoriState.vision_llm, visionEndpoint?.model_name, null)
    : localizer(locale, "commands.choices.none");
  const fallbackModelsValue = formatFallbackChain(
    tomoriState.fallback_chain,
    tomoriState.fallback_llms,
    locale,
    config.custom_model_name,
    config.other_model_codename,
  );
  const logitBiasesValue =
    config.llm_logit_biases.length > 0
      ? localizer(locale, "commands.status.item_count", { count: config.llm_logit_biases.length })
      : localizer(locale, "commands.choices.none");
  const diffusionModelValue = diffusionModel
    ? `${diffusionModel.codename} (${getProviderDisplayName(diffusionModel.provider)})`
    : localizer(locale, "commands.choices.none");
  const defaultStyle = imageStyles.find((style) => style.isDefault);
  const styleSummary = localizer(locale, "tools.image.style_snippet", {
    name: defaultStyle ? escapeMarkdown(defaultStyle.name) : localizer(locale, "commands.config.panel.none_label"),
  });
  const videoModelValue = videoModel
    ? `${videoModel.codename} (${getProviderDisplayName(videoModel.provider)})`
    : localizer(locale, "commands.choices.none");
  const embeddingModelValue = embeddingModel
    ? `${embeddingModel.codename} (${getProviderDisplayName(embeddingModel.provider)})`
    : localizer(locale, "commands.choices.none");
  const speechModelValues = (["design", "clone"] as const).map((mode) => {
    const target = speechModel[mode];
    return target
      ? target.kind === "hosted-model"
        ? `${target.model.codename} (${getProviderDisplayName(target.model.provider)})`
        : formatCustomModelDisplay(target.endpoint)
      : localizer(locale, "commands.choices.none");
  });
  const transcriptionModelValue = transcriptionModel
    ? transcriptionModel.kind === "hosted-model"
      ? `${transcriptionModel.model.codename} (${getProviderDisplayName(transcriptionModel.model.provider)})`
      : formatCustomModelDisplay(transcriptionModel.endpoint)
    : localizer(locale, "commands.choices.none");
  const customEndpointConfiguredValue = formatBooleanLocalized(!!config.custom_endpoint_url, locale);
  const naiDiffusionModelValue = naiDiffusionModel
    ? `${naiDiffusionModel.codename} (${getProviderDisplayName(naiDiffusionModel.provider)})`
    : localizer(locale, "commands.choices.none");
  const channelLlmOverrideLines = await formatChannelLlmOverrides(
    client,
    channelLlmOverrides,
    locale,
    config.custom_model_name,
    config.other_model_codename,
  );
  const personaLlmOverrideLines = formatPersonaLlmOverrides(
    allPersonas,
    locale,
    config.custom_model_name,
    config.other_model_codename,
  );

  const serverPage1: SummaryEmbedOptions = {
    titleKey: "commands.status.server_page4_title",
    descriptionKey: "commands.status.server_page4_description",
    color: ColorCode.INFO,
    fields: [
      {
        nameKey: "commands.status.field_model",
        value: modelValue,
        inline: false,
      },
      {
        nameKey: "commands.config.panel.capability_tts_design",
        value: speechModelValues[0] ?? localizer(locale, "commands.choices.none"),
        inline: true,
      },
      {
        nameKey: "commands.config.panel.capability_tts_clone",
        value: speechModelValues[1] ?? localizer(locale, "commands.choices.none"),
        inline: true,
      },
      {
        nameKey: "commands.status.field_transcription_model",
        value: transcriptionModelValue,
        inline: true,
      },
      {
        nameKey: "commands.status.field_temperature",
        value: String(config.llm_temperature),
        inline: true,
      },
      {
        nameKey: "commands.status.field_top_p",
        value: String(config.llm_top_p),
        inline: true,
      },
      {
        nameKey: "commands.status.field_top_k",
        value: String(config.llm_top_k),
        inline: true,
      },
      {
        nameKey: "commands.status.field_min_p",
        value: String(config.llm_min_p),
        inline: true,
      },
      {
        nameKey: "commands.status.field_frequency_penalty",
        value: String(config.llm_frequency_penalty),
        inline: true,
      },
      {
        nameKey: "commands.status.field_presence_penalty",
        value: String(config.llm_presence_penalty),
        inline: true,
      },
      {
        nameKey: "commands.status.field_omitted_params",
        value: formatOmittedSamplingParams(config.llm_disabled_params, locale),
        inline: false,
      },
      {
        nameKey: "commands.status.field_humanizer",
        value: formatHumanizerSummary(locale, config),
        inline: true,
      },
      {
        nameKey: "commands.status.field_thinking_level",
        value: getThinkingLevelLabel(locale, config.thinking_level),
        inline: true,
      },
      {
        nameKey: "commands.status.field_vision_model",
        value: visionModelValue,
        inline: false,
      },
      {
        nameKey: "commands.status.field_fallback_models",
        value: fallbackModelsValue,
        inline: false,
      },
      {
        nameKey: "commands.status.field_logit_biases",
        value: logitBiasesValue,
        inline: true,
      },
      {
        nameKey: "commands.status.field_diffusion_model",
        value: diffusionModelValue,
        inline: false,
      },
      {
        nameKey: "commands.config.panel.image_style_default_label",
        value: `${formatImageModelDefault(locale, summarizeImageModels(imageModels))}\n> ${styleSummary}`,
        inline: false,
      },
      {
        nameKey: "commands.status.field_video_model",
        value: videoModelValue,
        inline: true,
      },
      {
        nameKey: "commands.status.field_embedding_model",
        value: embeddingModelValue,
        inline: true,
      },
      {
        nameKey: "commands.status.field_custom_endpoint",
        value: customEndpointConfiguredValue,
        inline: true,
      },
    ],
  };

  const serverPage2: StatusListPage = {
    titleKey: "commands.status.server_page5_title",
    descriptionKey: "commands.status.server_page5_description",
    color: ColorCode.INFO,
    fields: [
      {
        nameKey: "commands.status.field_channel_llm_overrides",
        lines: channelLlmOverrideLines,
      },
      {
        nameKey: "commands.status.field_persona_llm_overrides",
        lines: personaLlmOverrideLines,
      },
    ],
  };

  const serverPage3: SummaryEmbedOptions = {
    titleKey: "commands.status.server_page10_title",
    descriptionKey: "commands.status.server_page10_description",
    color: ColorCode.INFO,
    fields: [
      {
        nameKey: "commands.status.field_image_quota_enabled",
        value: formatBooleanLocalized(imageQuotaConfig.enabled, locale),
        inline: true,
      },
      {
        nameKey: "commands.status.field_image_quota_daily_user",
        value: formatQuotaLimitValue(locale, imageQuotaConfig.daily_user_quota),
        inline: true,
      },
      {
        nameKey: "commands.status.field_image_quota_serverwide",
        value: formatQuotaLimitValue(locale, imageQuotaConfig.serverwide_quota),
        inline: true,
      },
      {
        nameKey: "commands.status.field_image_quota_reset_days",
        value: localizer(locale, "commands.status.field_quota_reset_days_value", {
          days: imageQuotaConfig.serverwide_quota_resets_in,
        }),
        inline: true,
      },
      {
        nameKey: "commands.status.field_text_quota_enabled",
        value: formatBooleanLocalized(textQuotaConfig.enabled, locale),
        inline: true,
      },
      {
        nameKey: "commands.status.field_text_quota_daily_user",
        value: formatQuotaLimitValue(locale, textQuotaConfig.daily_user_quota),
        inline: true,
      },
      {
        nameKey: "commands.status.field_text_quota_serverwide",
        value: formatQuotaLimitValue(locale, textQuotaConfig.serverwide_quota),
        inline: true,
      },
      {
        nameKey: "commands.status.field_text_quota_reset_days",
        value: localizer(locale, "commands.status.field_quota_reset_days_value", {
          days: textQuotaConfig.serverwide_quota_resets_in,
        }),
        inline: true,
      },
      {
        nameKey: "commands.status.field_video_quota_enabled",
        value: formatBooleanLocalized(videoQuotaConfig.enabled, locale),
        inline: true,
      },
      {
        nameKey: "commands.status.field_video_quota_daily_user",
        value: formatQuotaLimitValue(locale, videoQuotaConfig.daily_user_quota),
        inline: true,
      },
      {
        nameKey: "commands.status.field_video_quota_serverwide",
        value: formatQuotaLimitValue(locale, videoQuotaConfig.serverwide_quota),
        inline: true,
      },
      {
        nameKey: "commands.status.field_video_quota_reset_days",
        value: localizer(locale, "commands.status.field_quota_reset_days_value", {
          days: videoQuotaConfig.serverwide_quota_resets_in,
        }),
        inline: true,
      },
    ],
  };

  const serverPage4: SummaryEmbedOptions = {
    titleKey: "commands.status.server_page6_title",
    descriptionKey: "commands.status.server_page6_description",
    color: ColorCode.INFO,
    fields: [
      {
        nameKey: "commands.status.field_nai_diffusion_model",
        value: naiDiffusionModelValue,
        inline: false,
      },
      {
        nameKey: "commands.status.field_nai_preset",
        value: config.nai_preset_name ?? localizer(locale, "commands.choices.none"),
        inline: true,
      },
      {
        nameKey: "commands.status.field_nai_sampler",
        value: config.nai_sampler ?? localizer(locale, "commands.choices.none"),
        inline: true,
      },
      {
        nameKey: "commands.status.field_nai_steps",
        value: config.nai_steps != null ? String(config.nai_steps) : localizer(locale, "commands.choices.none"),
        inline: true,
      },
      {
        nameKey: "commands.status.field_nai_scale",
        value: config.nai_scale != null ? String(config.nai_scale) : localizer(locale, "commands.choices.none"),
        inline: true,
      },
      {
        nameKey: "commands.status.field_nai_noise_schedule",
        value: config.nai_noise_schedule ?? localizer(locale, "commands.choices.none"),
        inline: true,
      },
      {
        nameKey: "commands.status.field_nai_cfg_rescale",
        value:
          config.nai_cfg_rescale != null ? String(config.nai_cfg_rescale) : localizer(locale, "commands.choices.none"),
        inline: true,
      },
      {
        nameKey: "commands.status.field_image_default_positive_tags",
        value:
          config.image_default_positive_tags.length > 0
            ? config.image_default_positive_tags.join(", ")
            : localizer(locale, "commands.choices.none"),
        inline: false,
      },
      {
        nameKey: "commands.status.field_image_default_negative_tags",
        value:
          config.image_default_negative_tags.length > 0
            ? config.image_default_negative_tags.join(", ")
            : localizer(locale, "commands.choices.none"),
        inline: false,
      },
    ],
  };

  return [serverPage1, fitStatusListPage(serverPage2, locale), serverPage3, serverPage4];
}
