import {
  resolveGenerationModelOption,
  replyGenerationModelUnavailable,
} from "@/utils/discord/autocomplete/generationModelAutocomplete";
import { GenerationModelUnavailableError, validateGenerationModelSelection } from "@/utils/provider/generationModels";
import { resolveImageStyleOption } from "@/utils/discord/autocomplete/imageStyleAutocomplete";
import {
  MessageFlags,
  PermissionFlagsBits,
  TextInputStyle,
  type BaseGuildTextChannel,
  type ChatInputCommandInteraction,
  type Client,
  type GuildMember,
  type TextChannel,
} from "discord.js";
import { sendCooldownDM } from "@/utils/discord/cooldownDM";
import { promptWithRawModal } from "@/utils/discord/ui/modals";
import { replyInfoEmbed } from "@/utils/discord/ui/embeds";
import { personaRepository } from "@/utils/db/repositories";
import { getOrCreateWebhook } from "@/utils/discord/webhook/lifecycle";
import { resolvePersonaWebhookIdentity } from "@/utils/discord/webhook/identity";
import { cooldownRepository } from "@/utils/db/repositories/CooldownRepository";
import { checkImageQuota } from "@/utils/quota/imageQuotaManager";
import { QuotaUnavailableError } from "@/utils/quota/quotaErrors";
import { loadUsableImageModels } from "@/utils/provider/usableImageModels";
import { CooldownType, type UserRow } from "@/types/db/schema";
import { localizer } from "@/utils/text/localizer";
import { log, ColorCode } from "@/utils/misc/logger";
import { runHiddenImageTurn } from "@/utils/provider/hiddenImageTurn";
import { createProviderToolFailure } from "@/utils/provider/providerToolFailure";
import { findProviderRequestDeniedError, getProviderRequestFailureCopy } from "@/utils/provider/providerUsage";
import { buildRestrictedErrorDetail } from "@/utils/discord/stream/errorUi";
import { applyPersonalProviderSelectionsToTomoriState } from "@/utils/provider/personalProviderRuntime";
import { getCachedAllPersonas } from "@/utils/cache/tomoriStateCache";
import { loadAvailablePersonas } from "@/utils/persona/availablePersonas";
import { resolveGenerationPersona } from "@/utils/persona/personaOptionValue";
import {
  findProviderOption,
  findProviderOptionByActiveProvider,
  withProviderOptionCopy,
} from "@/utils/provider/providerOptionRegistry";

const MODAL_CUSTOM_ID = "generate_image_auto_modal";
const PROMPT_INPUT_ID = "generate_image_auto_prompt";
const SETTING_INPUT_ID = "generate_image_auto_setting";

type SceneSettingId = "storybeat" | "character" | "snapshot" | "vertical";

interface SceneSettingPreset {
  aspectRatio: string;
  plannerLabel: string;
  plannerInstruction: string;
}

const SCENE_SETTING_PRESETS: Record<SceneSettingId, SceneSettingPreset> = {
  storybeat: {
    aspectRatio: "16:9",
    plannerLabel: "Story Beat",
    plannerInstruction:
      "Use a wider cinematic composition that captures the immediate scene, action, and surroundings.",
  },
  character: {
    aspectRatio: "3:4",
    plannerLabel: "Character Focus",
    plannerInstruction:
      "Prioritize the main character or speaker, with closer framing and readable expression/body language.",
  },
  snapshot: {
    aspectRatio: "1:1",
    plannerLabel: "Square Snapshot",
    plannerInstruction: "Create a balanced square composition that still shows the current moment clearly.",
  },
  vertical: {
    aspectRatio: "9:16",
    plannerLabel: "Phone Wallpaper",
    plannerInstruction:
      "Use tall vertical framing with strong silhouette, depth, and room for a wallpaper-style composition.",
  },
};

type ImageQuotaCheckResult = Awaited<ReturnType<typeof checkImageQuota>>;

function getSettingOptions(locale: string) {
  return [
    {
      label: localizer(locale, "commands.tool.visualize.modal.setting_storybeat_label"),
      value: "storybeat",
      description: localizer(locale, "commands.tool.visualize.modal.setting_storybeat_description"),
    },
    {
      label: localizer(locale, "commands.tool.visualize.modal.setting_character_label"),
      value: "character",
      description: localizer(locale, "commands.tool.visualize.modal.setting_character_description"),
    },
    {
      label: localizer(locale, "commands.tool.visualize.modal.setting_snapshot_label"),
      value: "snapshot",
      description: localizer(locale, "commands.tool.visualize.modal.setting_snapshot_description"),
    },
    {
      label: localizer(locale, "commands.tool.visualize.modal.setting_vertical_label"),
      value: "vertical",
      description: localizer(locale, "commands.tool.visualize.modal.setting_vertical_description"),
    },
  ];
}

async function replyQuotaExceeded(
  replyTarget: ChatInputCommandInteraction | import("discord.js").ModalSubmitInteraction,
  locale: string,
  quotaCheck: ImageQuotaCheckResult,
  tipKeys: string[],
): Promise<void> {
  const errorTitleKey = "commands.generate.image.quota_exceeded_title";
  let errorDescriptionKey = "commands.generate.image.quota_exceeded_description";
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

  if (quotaCheck.reason === "user_quota_exceeded") {
    errorDescriptionKey = "commands.generate.image.user_quota_exceeded_description";
  } else if (quotaCheck.reason === "serverwide_quota_exceeded") {
    errorDescriptionKey = "commands.generate.image.serverwide_quota_exceeded_description";
  }

  await replyInfoEmbed(replyTarget, locale, {
    titleKey: errorTitleKey,
    descriptionKey: errorDescriptionKey,
    descriptionVars,
    footerKey: "commands.generate.image.quota_exceeded_footer",
    tipKeys,
    color: ColorCode.ERROR,
    flags: MessageFlags.Ephemeral,
  });
}

export async function executeAutoImageCommand(
  client: Client,
  interaction: ChatInputCommandInteraction,
  userData: UserRow,
  locale: string,
): Promise<void> {
  if (!interaction.channel || !("messages" in interaction.channel)) {
    await replyInfoEmbed(interaction, locale, {
      titleKey: "general.errors.unknown_error_title",
      descriptionKey: "general.errors.unknown_error_description",
      color: ColorCode.ERROR,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const isDMChannel = !interaction.guildId;
  const serverDiscId = interaction.guildId ?? interaction.user.id;

  if (!isDMChannel) {
    const botMember = interaction.guild?.members.me;
    if (!botMember) {
      await replyInfoEmbed(interaction, locale, {
        titleKey: "general.errors.unknown_error_title",
        descriptionKey: "general.errors.unknown_error_description",
        color: ColorCode.ERROR,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const guildChannel = interaction.guild?.channels.cache.get(interaction.channel.id) ?? interaction.channel;
    if (!("permissionsFor" in guildChannel)) {
      await replyInfoEmbed(interaction, locale, {
        titleKey: "general.errors.unknown_error_title",
        descriptionKey: "general.errors.unknown_error_description",
        color: ColorCode.ERROR,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const permissions = guildChannel.permissionsFor(botMember);
    const requiresThreadSendPermission =
      "isThread" in guildChannel && typeof guildChannel.isThread === "function" && guildChannel.isThread();
    const canSendMessages = requiresThreadSendPermission
      ? permissions?.has(PermissionFlagsBits.SendMessagesInThreads)
      : permissions?.has(PermissionFlagsBits.SendMessages);

    if (
      !permissions?.has(PermissionFlagsBits.ViewChannel) ||
      !permissions?.has(PermissionFlagsBits.ReadMessageHistory) ||
      !permissions?.has(PermissionFlagsBits.AttachFiles) ||
      !canSendMessages
    ) {
      await replyInfoEmbed(interaction, locale, {
        titleKey: "commands.tool.visualize.missing_permissions_title",
        descriptionKey: "commands.tool.visualize.missing_permissions_description",
        color: ColorCode.ERROR,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
  }

  const baseTomoriState = await personaRepository.loadState(serverDiscId);
  if (!baseTomoriState) {
    await replyInfoEmbed(interaction, locale, {
      titleKey: "general.errors.unknown_error_title",
      descriptionKey: "general.errors.unknown_error_description",
      color: ColorCode.ERROR,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  const modelSelection = await resolveGenerationModelOption(
    interaction,
    baseTomoriState.server_id,
    userData.user_id ?? null,
    locale,
    "image",
  );
  if (modelSelection === false) return;
  if ((await resolveImageStyleOption(interaction, baseTomoriState.server_id, locale)) === false) return;

  let activeConfigs:
    | Awaited<ReturnType<typeof applyPersonalProviderSelectionsToTomoriState>>["activeConfigs"]
    | undefined;
  const overlay = await applyPersonalProviderSelectionsToTomoriState(baseTomoriState, userData.user_id ?? null);
  const tomoriState = overlay.tomoriState;
  activeConfigs = overlay.activeConfigs;
  const recoveryTips = async (
    tipKeys: string[],
    scopeOverride?: { credentialScope: "server" | "personal"; managedProvider: string | null },
  ) => {
    return withProviderOptionCopy(tipKeys, {
      surface: "recovery",
      managedProvider: scopeOverride
        ? scopeOverride.managedProvider
        : activeConfigs?.text
          ? (findProviderOption(activeConfigs.text.provider)?.value ?? null)
          : (findProviderOptionByActiveProvider(
              tomoriState.llm.llm_provider,
              { kind: "server", ownerId: tomoriState.server_id, state: tomoriState },
              "text",
            )?.value ?? null),
      userDiscId: interaction.user.id,
      serverId: tomoriState.server_id,
      credentialScope: scopeOverride ? scopeOverride.credentialScope : activeConfigs?.text ? "personal" : "server",
    });
  };

  const invokingMember = interaction.member as GuildMember | null;

  const cooldownType = tomoriState.config.cooldown_type ?? CooldownType.OFF;
  const cooldownLength = tomoriState.config.cooldown_length ?? 5;
  const cooldownResult = await cooldownRepository.checkMessageTriggerCooldownWithWhitelist(
    serverDiscId,
    interaction.user.id,
    interaction.channel.id,
    cooldownType,
    invokingMember,
  );

  if (cooldownResult.isOnCooldown) {
    if (cooldownResult.blockedByWhitelist) {
      await replyInfoEmbed(interaction, locale, {
        titleKey: "general.message_cooldown_title",
        descriptionKey: "commands.tool.visualize.channel_not_whitelisted",
        color: ColorCode.WARN,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const footerKey = cooldownRepository.getCooldownTypeFooterKey(cooldownResult.cooldownType);
    await sendCooldownDM(
      interaction.user,
      locale,
      "general.message_cooldown_title",
      "commands.tool.visualize.cooldown_active",
      {
        seconds: cooldownResult.remainingSeconds.toString(),
        botName: tomoriState.persona_nickname,
      },
      footerKey,
      interaction,
      MessageFlags.Ephemeral,
    );
    return;
  }

  const personaScope = {
    serverDiscId,
    serverId: tomoriState.server_id,
    userId: userData.user_id,
    channelId: interaction.channel.id,
    parentChannelId: !isDMChannel && interaction.channel.isThread() ? interaction.channel.parent?.id : undefined,
  };
  const availablePersonaSummaries = await loadAvailablePersonas({
    ...personaScope,
    member: invokingMember,
    personas: personaRepository.loadServerPersonaSummaries(tomoriState.server_id),
  });

  if (availablePersonaSummaries.length === 0) {
    await replyInfoEmbed(interaction, locale, {
      titleKey: "general.message_cooldown_title",
      descriptionKey: "commands.tool.visualize.persona_access_blocked",
      color: ColorCode.WARN,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }
  const requested = interaction.options.getString("persona");
  const selectedId = (
    requested === null ? availablePersonaSummaries[0] : resolveGenerationPersona(availablePersonaSummaries, requested)
  )?.persona_id;
  if (!selectedId) {
    await replyInfoEmbed(interaction, locale, {
      titleKey: "commands.generate.image.persona_unavailable_title",
      descriptionKey: "commands.generate.image.persona_unavailable_description",
      color: ColorCode.WARN,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (!tomoriState.config.imagegen_enabled) {
    await replyInfoEmbed(interaction, locale, {
      titleKey: "commands.generate.image.disabled_title",
      descriptionKey: "commands.generate.image.disabled_description",
      color: ColorCode.ERROR,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  // Hidden image planning invokes image tools, so models without tool-calling support cannot run it.
  if (!tomoriState.llm.has_tools) {
    if (!interaction.replied && !interaction.deferred) await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    await replyInfoEmbed(interaction, locale, {
      titleKey: "commands.tool.visualize.planner_unavailable_title",
      descriptionKey: "commands.tool.visualize.planner_unavailable_description",
      tipKeys: await recoveryTips([]),
      color: ColorCode.ERROR,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const availableImages = modelSelection
    ? [modelSelection]
    : await loadUsableImageModels(tomoriState.server_id, userData.user_id ?? null);
  if (!availableImages.length) {
    if (!interaction.replied && !interaction.deferred) await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    await replyInfoEmbed(interaction, locale, {
      titleKey: "commands.tool.visualize.no_backend_title",
      descriptionKey: "commands.tool.visualize.no_backend_description",
      descriptionVars: {
        current_provider: tomoriState.llm.llm_provider,
      },
      tipKeys: await recoveryTips([]),
      color: ColorCode.ERROR,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  // Quota runs before opening the modal so denied users do not fill inputs unnecessarily.
  const isPersonalImageBackend = availableImages.some((choice) => choice.source === "personal");
  const serverImageManagedProvider =
    availableImages.length === 1 ? (findProviderOption(availableImages[0].provider)?.value ?? null) : null;
  const imageQuotaScope = {
    credentialScope: "server" as const,
    managedProvider: serverImageManagedProvider,
  };

  let quotaCheck: ImageQuotaCheckResult;
  if (isPersonalImageBackend) {
    quotaCheck = { allowed: true };
  } else {
    try {
      quotaCheck = await checkImageQuota(tomoriState.server_id, interaction.user.id);
    } catch (error) {
      if (error instanceof QuotaUnavailableError) {
        if (!interaction.replied && !interaction.deferred)
          await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        await replyInfoEmbed(interaction, locale, {
          titleKey: "commands.generate.image.error_generation_failed_title",
          descriptionKey: "commands.generate.image.quota_unavailable_description",
          color: ColorCode.ERROR,
          flags: MessageFlags.Ephemeral,
          tipKeys: await recoveryTips([], imageQuotaScope),
        });
        return;
      }
      throw error;
    }
  }
  if (!quotaCheck.allowed) {
    if (!interaction.replied && !interaction.deferred) await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    await replyQuotaExceeded(
      interaction,
      locale,
      quotaCheck,
      await recoveryTips(["genai.tips.use_personal_providers"], imageQuotaScope),
    );
    return;
  }

  const modalResult = await promptWithRawModal(
    interaction,
    locale,
    {
      modalCustomId: MODAL_CUSTOM_ID,
      modalTitleKey: "commands.tool.visualize.modal.title",
      components: [
        {
          customId: PROMPT_INPUT_ID,
          labelKey: "commands.tool.visualize.modal.prompt_label",
          descriptionKey: "commands.tool.visualize.modal.prompt_description",
          placeholder: localizer(locale, "commands.tool.visualize.modal.prompt_placeholder"),
          required: false,
          style: TextInputStyle.Paragraph,
          maxLength: 1000,
        },
        {
          kind: "radioGroup" as const,
          customId: SETTING_INPUT_ID,
          labelKey: "commands.tool.visualize.modal.setting_label",
          descriptionKey: "commands.tool.visualize.modal.setting_description",
          required: true,
          options: getSettingOptions(locale),
        },
      ],
    },
    MessageFlags.Ephemeral,
  );

  if (modalResult.outcome !== "submit" || !modalResult.interaction) {
    return;
  }

  const modalSubmitInteraction = modalResult.interaction;

  try {
    const selectedStyle = await resolveImageStyleOption(
      interaction,
      tomoriState.server_id,
      locale,
      modalSubmitInteraction,
    );
    if (selectedStyle === false) return;
    if (modelSelection) {
      try {
        await validateGenerationModelSelection(tomoriState.server_id, userData.user_id ?? null, modelSelection);
      } catch (error) {
        const denied = findProviderRequestDeniedError(error);
        if (!denied) throw error;
        await replyInfoEmbed(modalSubmitInteraction, locale, {
          ...getProviderRequestFailureCopy(denied, locale),
          color: ColorCode.ERROR,
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
    }
    const selectedSetting = (modalResult.values?.[SETTING_INPUT_ID] as SceneSettingId | undefined) ?? "storybeat";
    const settingPreset = SCENE_SETTING_PRESETS[selectedSetting] ?? SCENE_SETTING_PRESETS.storybeat;

    const extraDirection = modalResult.values?.[PROMPT_INPUT_ID]?.trim();

    const senders = await loadAvailablePersonas({
      ...personaScope,
      member: modalSubmitInteraction.member as GuildMember | null,
      personas: getCachedAllPersonas(serverDiscId),
    });
    const selectedPersona = senders.find((persona) => persona.persona_id === selectedId);
    if (!selectedPersona) {
      await replyInfoEmbed(modalSubmitInteraction, locale, {
        titleKey: "commands.generate.image.persona_unavailable_title",
        descriptionKey: "commands.generate.image.persona_changed_description",
        color: ColorCode.WARN,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    let senderWebhook: import("discord.js").Webhook | undefined;
    let senderPersonaAvatarUrl: string | undefined;

    // Threads and channels without ManageWebhooks skip webhook creation and fall back to posting as the bot.
    const webhookChannel = interaction.guild?.channels.cache.get(interaction.channel.id) ?? interaction.channel;

    if ("fetchWebhooks" in webhookChannel) {
      try {
        const webhookResult = await getOrCreateWebhook(webhookChannel as TextChannel | BaseGuildTextChannel);
        if (webhookResult.webhook) {
          senderWebhook = webhookResult.webhook;
          const identity = await resolvePersonaWebhookIdentity(selectedPersona, interaction.guild ?? null);
          senderPersonaAvatarUrl = identity.avatarUrl ?? identity.avatarDataUri;
        }
      } catch (webhookError) {
        log.warn(
          "[/generate image:auto] Failed to resolve persona webhook; image will post as bot",
          webhookError as Error,
        );
      }
    }

    log.info(
      `[/generate image:auto] Starting hidden image agent for channel ${interaction.channel.id}, preset=${settingPreset.plannerLabel}, sender=${selectedPersona.persona_nickname}`,
    );

    const agentResult = await runHiddenImageTurn({
      spoiler: interaction.options.getBoolean("nsfw") ?? false,
      imageModelSelection: modelSelection ?? undefined,
      styleSnippet: selectedStyle?.name,
      channel: interaction.channel as Parameters<typeof runHiddenImageTurn>[0]["channel"],
      client,
      guild: interaction.guild ?? null,
      tomoriState,
      locale,
      interactingUserId: interaction.user.id,
      internalUserId: userData.user_id ?? null,
      presetLabel: settingPreset.plannerLabel,
      presetInstruction: settingPreset.plannerInstruction,
      aspectRatio: settingPreset.aspectRatio,
      extraDirection,
      webhook: senderWebhook,
      personaUsername: selectedPersona.persona_nickname,
      personaAvatarUrl: senderPersonaAvatarUrl,
      contextPersonaOverride: {
        tomoriNickname: selectedPersona.persona_nickname,
        personaPrompt: selectedPersona.persona_prompt,
        tomoriAttributes: selectedPersona.attribute_list,
        personaLineageId: selectedPersona.persona_lineage_id,
      },
    });

    if (!agentResult.success) {
      const isPersonalText = Boolean(activeConfigs?.text);
      const tipKeys = await recoveryTips([
        "genai.tips.refresh_context",
        ...(isPersonalText
          ? ["genai.tips.disable_personal_text_override", "genai.tips.switch_model_provider_personal"]
          : ["genai.tips.switch_model_provider"]),
      ]);
      await replyInfoEmbed(modalSubmitInteraction, locale, {
        titleKey: "commands.tool.visualize.planner_failed_title",
        descriptionKey: "commands.tool.visualize.planner_failed_description",
        descriptionVars: {
          error: agentResult.error ?? "Unknown image generation error",
        },
        color: ColorCode.ERROR,
        tipKeys,
      });
      return;
    }

    log.success(`[/generate image:auto] Hidden image agent completed for channel ${interaction.channel.id}`);

    await replyInfoEmbed(modalSubmitInteraction, locale, {
      titleKey: "commands.tool.visualize.success_title",
      descriptionKey: "commands.tool.visualize.success_description",
      color: ColorCode.SUCCESS,
    });

    await cooldownRepository.setMessageTriggerCooldownWithWhitelist(
      serverDiscId,
      interaction.user.id,
      interaction.channel.id,
      cooldownType,
      cooldownLength,
      invokingMember,
    );
  } catch (error) {
    if (error instanceof GenerationModelUnavailableError) {
      await replyGenerationModelUnavailable(modalSubmitInteraction, locale);
      return;
    }
    log.error("Error in /generate image:auto", error as Error, {
      errorType: "GenerateImageAutoCommandError",
      metadata: {
        userId: interaction.user.id,
        guildId: interaction.guild?.id ?? "DM",
        channelId: interaction.channel.id,
      },
    });

    const errorMessage = error instanceof Error ? error.message : "Unknown error";
    const isPersonalText = Boolean(activeConfigs?.text);
    const credentialScope = isPersonalText ? "personal" : "server";
    const tipKeys = await recoveryTips([
      "genai.tips.refresh_context",
      ...(isPersonalText
        ? ["genai.tips.disable_personal_text_override", "genai.tips.switch_model_provider_personal"]
        : ["genai.tips.switch_model_provider"]),
    ]);
    const failure = createProviderToolFailure(error, {
      locale,
      provider: tomoriState.llm.llm_provider,
      credentialScope,
    }).failure;
    await replyInfoEmbed(modalSubmitInteraction, locale, {
      titleKey: "commands.generate.image.error_generation_failed_title",
      descriptionKey: "commands.generate.image.error_generation_failed_description",
      descriptionVars: { error: failure?.reason ?? "" },
      color: ColorCode.ERROR,
      tipKeys,
      restrictedDetail: buildRestrictedErrorDetail(errorMessage, {
        textCredentialSource: credentialScope,
        triggererDiscId: interaction.user.id,
      }),
    });
  }
}
