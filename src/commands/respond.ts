import type { SlashCommandBuilder } from "discord.js";
import type { ChatInputCommandInteraction, Client, Message } from "discord.js";
import { DiscordAPIError, MessageFlags, PermissionFlagsBits, RESTJSONErrorCodes, escapeMarkdown } from "discord.js";
import { replyInfoEmbed, replyWithCommandError } from "@/utils/discord/interactionHelper";
import { handlePersonaAutocomplete } from "@/utils/discord/autocomplete/personaAutocomplete";
import { resolveSelectedSkill } from "@/utils/discord/autocomplete/skillAutocomplete";
import type { CommandExecuteFunction } from "@/utils/discord/commandLoader";
import { sendCooldownDM } from "@/utils/discord/cooldownDM";
import { ColorCode, log } from "@/utils/misc/logger";
import { createStandardEmbed } from "@/utils/discord/embedHelper";
import { statusNote } from "@/utils/discord/ui/statusTitle";
import { localizer } from "@/utils/text/localizer";
import type { LlmRow, UserRow } from "@/types/db/schema";
import { renderServerSkill } from "@/types/serverSkill";
import { ASSISTANT_PREFILL_MAX_LENGTH, resolvePrefillBlocker, resolvePrefillMode } from "@/utils/chat/assistantPrefill";
import { tomoriChat } from "@/events/messageCreate/tomoriChat";
import { llmModelRepo, personaRepository } from "@/utils/db/repositories";
import { skillRepository } from "@/utils/db/repositories/SkillRepository";
import { getCachedWhitelistStatus } from "@/utils/cache/channelWhitelistCache";
import { getCachedPersonalSpotlightStatus } from "@/utils/cache/personalSpotlightCache";
import { getCachedActiveBlocksForUser } from "@/utils/cache/personaUserBlockCache";
import { normalizeMessageFetchLimit } from "@/utils/discord/messageFetchLimit";
import { resolveFallbackPersona } from "@/utils/discord/personaTurnDetectionResolver";
import { filterPersonasForTrigger, isPersonaJailed } from "@/utils/persona/personaAccess";
import { resolveSelectedPersona } from "@/utils/persona/personaOptionValue";
import { CooldownType } from "@/types/db/schema";
import { cooldownRepository } from "@/utils/db/repositories/CooldownRepository";
import { isNoticeEmbedVisible } from "@/utils/discord/toolProgressNotice";
import { botSendBlockNotice, resolveBotSendBlock } from "@/utils/discord/botSendBlock";

const RESPOND_PROMPT_MAX_LENGTH = 2000;

export const autocomplete = handlePersonaAutocomplete;

export const configureCommand = (command: SlashCommandBuilder) =>
  command
    .setName("respond")
    .setDescription(localizer("en-US", "commands.respond.description"))
    .addStringOption((option) =>
      option
        .setName("persona")
        .setDescription(localizer("en-US", "commands.respond.persona_description"))
        .setAutocomplete(true)
        .setRequired(false),
    )
    .addBooleanOption((option) =>
      option
        .setName("reasoning")
        .setDescription(localizer("en-US", "commands.respond.reasoning_description"))
        .setRequired(false),
    )
    .addStringOption((option) =>
      option
        .setName("prompt")
        .setDescription(localizer("en-US", "commands.respond.prompt_description"))
        .setMaxLength(RESPOND_PROMPT_MAX_LENGTH)
        .setRequired(false),
    )
    .addStringOption((option) =>
      option
        .setName("prefill")
        .setDescription(localizer("en-US", "commands.respond.prefill_description"))
        .setMaxLength(ASSISTANT_PREFILL_MAX_LENGTH)
        .setRequired(false),
    );

export const execute: CommandExecuteFunction = (client, interaction, userData, locale) =>
  executeManualResponse(client, interaction, userData, locale, "respond");

export async function executeManualResponse(
  client: Client,
  interaction: ChatInputCommandInteraction,
  userData: UserRow,
  locale: string,
  command: "respond" | "skill",
): Promise<void> {
  if (command === "skill" && !interaction.guildId) {
    await replyInfoEmbed(interaction, locale, {
      titleKey: "commands.skills.server_only_title",
      descriptionKey: "commands.skills.server_only_description",
      color: ColorCode.WARN,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (!interaction.channel || !("messages" in interaction.channel)) {
    await replyInfoEmbed(interaction, locale, {
      titleKey: "general.errors.guild_only_title",
      descriptionKey: "general.errors.guild_only_description",
      color: ColorCode.ERROR,
    });
    return;
  }

  const isDMChannel = !interaction.guildId;
  const serverDiscId = interaction.guildId ?? interaction.user.id;

  if (!isDMChannel) {
    const botMember = interaction.guild?.members.me;
    if (!botMember || !interaction.guild) {
      await replyInfoEmbed(interaction, locale, {
        titleKey: "general.errors.unknown_error_title",
        descriptionKey: "general.errors.unknown_error_description",
        color: ColorCode.ERROR,
      });
      return;
    }

    const guildChannel = interaction.guild.channels.cache.get(interaction.channel.id) ?? interaction.channel;

    if (!("permissionsFor" in guildChannel)) {
      await replyInfoEmbed(interaction, locale, {
        titleKey: "general.errors.unknown_error_title",
        descriptionKey: "general.errors.unknown_error_description",
        color: ColorCode.ERROR,
      });
      return;
    }

    const permissions = guildChannel.permissionsFor(botMember);
    if (
      !permissions?.has(PermissionFlagsBits.ViewChannel) ||
      !permissions?.has(PermissionFlagsBits.ReadMessageHistory) ||
      // Discord requires Connect to fetch the text history of a voice channel.
      (guildChannel.isVoiceBased() && !permissions?.has(PermissionFlagsBits.Connect))
    ) {
      await replyInfoEmbed(interaction, locale, {
        titleKey: "general.errors.channel_missing_permissions_title",
        descriptionKey: "general.errors.channel_missing_permissions_description",
        color: ColorCode.ERROR,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const sendBlock = resolveBotSendBlock(guildChannel, botMember);
    if (sendBlock) {
      await replyInfoEmbed(interaction, locale, {
        ...botSendBlockNotice(sendBlock),
        color: ColorCode.WARN,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral | MessageFlags.SuppressNotifications });

  const tomoriState = await personaRepository.loadState(serverDiscId);
  if (!tomoriState) {
    await replyInfoEmbed(interaction, locale, {
      titleKey: "general.errors.unknown_error_title",
      descriptionKey: "general.errors.unknown_error_description",
      color: ColorCode.ERROR,
    });
    return;
  }

  const invokingMember = interaction.member as import("discord.js").GuildMember | null;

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
        descriptionKey:
          command === "skill" ? "commands.skill.channel_not_whitelisted" : "commands.respond.channel_not_whitelisted",
        color: ColorCode.WARN,
      });
      return;
    }

    const footerKey = cooldownRepository.getCooldownTypeFooterKey(cooldownResult.cooldownType);
    await sendCooldownDM(
      interaction.user,
      locale,
      "general.message_cooldown_title",
      command === "skill" ? "commands.skill.cooldown_active" : "commands.respond.cooldown_active",
      {
        seconds: cooldownResult.remainingSeconds.toString(),
        botName: tomoriState.persona_nickname,
      },
      footerKey,
      interaction,
      MessageFlags.Ephemeral,
    );
    if (!interaction.replied) await interaction.deleteReply();
    return;
  }

  const allPersonas = await personaRepository.loadAllForServer(serverDiscId);
  const parentChannelId = interaction.channel.isThread() ? interaction.channel.parent?.id : undefined;
  const whitelistStatus = await getCachedWhitelistStatus(
    serverDiscId,
    interaction.channel.id,
    invokingMember?.roles.cache.map((role) => role.id),
    parentChannelId,
  );
  const personalSpotlightStatus = userData.user_id
    ? await getCachedPersonalSpotlightStatus(
        tomoriState.server_id,
        userData.user_id,
        parentChannelId ?? interaction.channel.id,
      )
    : null;
  const availablePersonas = filterPersonasForTrigger(allPersonas, whitelistStatus, personalSpotlightStatus);

  if (availablePersonas.length === 0) {
    await replyInfoEmbed(interaction, locale, {
      titleKey: "general.message_cooldown_title",
      descriptionKey:
        command === "skill" ? "commands.skill.persona_access_blocked" : "commands.respond.persona_access_blocked",
      color: ColorCode.WARN,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const personaOption = interaction.options.getString("persona");
  const requestedPersona = personaOption === null ? null : resolveSelectedPersona(availablePersonas, personaOption);
  if (personaOption !== null && !requestedPersona) {
    await replyInfoEmbed(interaction, locale, {
      titleKey: "general.errors.invalid_option_title",
      descriptionKey: "commands.respond.invalid_persona_description",
      color: ColorCode.WARN,
    });
    return;
  }

  let manualPrompt: string | undefined;
  let skillName: string | undefined;
  if (command === "skill") {
    const skills = await skillRepository.list(tomoriState.server_id);
    const skill = resolveSelectedSkill(skills, interaction.options.getString("skill", true));
    if (!skill) {
      await replyInfoEmbed(interaction, locale, {
        titleKey: skills.length ? "commands.skills.stale_title" : "commands.skills.empty_title",
        descriptionKey: skills.length ? "commands.skills.stale_description" : "commands.skills.empty_description",
        color: ColorCode.WARN,
      });
      return;
    }

    skillName = skill.name;
    const input = interaction.options.getString("input")?.trim();
    manualPrompt = renderServerSkill(skill, input);
    if (!manualPrompt) {
      await replyInfoEmbed(interaction, locale, {
        titleKey: input ? "commands.skill.prompt_too_long_title" : "commands.skill.input_required_title",
        descriptionKey: input
          ? "commands.skill.prompt_too_long_description"
          : "commands.skill.input_required_description",
        color: ColorCode.INFO,
      });
      return;
    }
  } else {
    manualPrompt = interaction.options.getString("prompt")?.trim() || undefined;
  }

  const fetchedMessages = await interaction.channel.messages
    .fetch({ limit: normalizeMessageFetchLimit(tomoriState.config.message_fetch_limit) })
    .catch(async (error: unknown) => {
      // Channel overwrites can change after the cached permission check.
      if (
        !(error instanceof DiscordAPIError) ||
        (error.code !== RESTJSONErrorCodes.MissingAccess && error.code !== RESTJSONErrorCodes.MissingPermissions)
      ) {
        throw error;
      }
      await replyInfoEmbed(interaction, locale, {
        titleKey: "general.errors.channel_missing_permissions_title",
        descriptionKey: "general.errors.channel_missing_permissions_description",
        color: ColorCode.ERROR,
        flags: MessageFlags.Ephemeral,
      });
      return null;
    });
  if (!fetchedMessages) return;
  const messages = [...fetchedMessages.values()].reverse();
  const latestMessage = fetchedMessages.first();

  if (!latestMessage) {
    log.warn(`No messages found in channel ${interaction.channel.id} for /${command}.`);
    await replyInfoEmbed(interaction, locale, {
      titleKey: "commands.respond.no_messages_title",
      descriptionKey:
        command === "skill" ? "commands.skill.no_messages_description" : "commands.respond.no_messages_description",
      color: ColorCode.WARN,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const selectedPersona =
    requestedPersona ??
    (await resolveFallbackPersona({
      availablePersonas,
      allPersonas,
      tomoriState,
      effectiveChannelId: parentChannelId ?? interaction.channel.id,
      personalAutoTriggerPersonaId: personalSpotlightStatus?.autoTriggerPersonaId ?? null,
      clientUserId: client.user?.id,
      fetchRecentMessages: async () => messages,
    }));

  if (!selectedPersona) {
    await replyInfoEmbed(interaction, locale, {
      titleKey: "general.errors.unknown_error_title",
      descriptionKey: "general.errors.unknown_error_description",
      color: ColorCode.ERROR,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (selectedPersona.jailed_until && isPersonaJailed(selectedPersona)) {
    await replyInfoEmbed(interaction, locale, {
      titleKey: "commands.respond.jailed_title",
      descriptionKey: "commands.respond.jailed_description",
      descriptionVars: {
        bot: selectedPersona.persona_nickname,
        time: `<t:${Math.floor(selectedPersona.jailed_until.getTime() / 1000)}:R>`,
      },
      color: ColorCode.WARN,
    });
    return;
  }

  // Persona blocks only gate guild triggers, and chat admission drops a blocked turn without telling the invoker.
  if (!isDMChannel) {
    const activeBlocks = await getCachedActiveBlocksForUser(tomoriState.server_id, interaction.user.id);
    const personaBlock = activeBlocks.find((block) => block.persona_id === selectedPersona.persona_id);
    if (personaBlock) {
      const blockVars = { bot: selectedPersona.persona_nickname };
      await replyInfoEmbed(interaction, locale, {
        titleKey: "commands.respond.persona_blocked_title",
        titleVars: blockVars,
        descriptionKey:
          command === "skill"
            ? "commands.skill.persona_blocked_description"
            : "commands.respond.persona_blocked_description",
        descriptionVars: { ...blockVars, time: `<t:${Math.floor(personaBlock.expires_at.getTime() / 1000)}:R>` },
        color: ColorCode.WARN,
      });
      return;
    }
  }

  const hideEmbed = !isNoticeEmbedVisible(tomoriState.config, "respond_embed");
  const manualPrefill =
    command === "respond" ? interaction.options.getString("prefill")?.trim() || undefined : undefined;
  let forceReason: boolean | undefined;
  let llmOverrideCodename: string | undefined;
  let reasoningModel: LlmRow | undefined;

  if (command === "respond" && interaction.options.getBoolean("reasoning")) {
    const currentProvider = tomoriState.llm.llm_provider;
    const smartestModel = await llmModelRepo.loadSmartestModel(currentProvider);

    if (!smartestModel) {
      await replyInfoEmbed(interaction, locale, {
        titleKey: "commands.respond.no_smart_model_title",
        descriptionKey: "commands.respond.no_smart_model_description",
        color: ColorCode.ERROR,
      });
      return;
    }

    forceReason = true;
    llmOverrideCodename = smartestModel.llm_codename;
    reasoningModel = smartestModel;
  }

  try {
    // Fallback attempts can resolve differently, but a mismatch only costs an inaccurate hint.
    const prefillBecomesInstruction =
      manualPrefill !== undefined &&
      resolvePrefillMode(
        "manual",
        resolvePrefillBlocker(
          { llm: reasoningModel ?? selectedPersona.llm, config: selectedPersona.config },
          forceReason,
        ),
      ) === "instruction";
    const successDescription =
      skillName === undefined
        ? localizer(locale, "commands.respond.success_description")
        : localizer(locale, "commands.skill.success_description", {
            // The localizer substitutes with String.replace, so `$` patterns in a skill name must be escaped.
            skill: escapeMarkdown(skillName).replaceAll("$", "$$$$"),
          });
    const successEmbedOptions = {
      titleKey: command === "skill" ? "commands.skill.success_title" : "commands.respond.success_title",
      description: prefillBecomesInstruction
        ? `${successDescription}\n${statusNote("warning", localizer(locale, "commands.respond.prefill_instruction_notice"))}`
        : successDescription,
      color: ColorCode.SUCCESS,
      configHint: !hideEmbed,
    };
    if (hideEmbed) {
      await replyInfoEmbed(interaction, locale, successEmbedOptions);
    } else {
      // Discord keeps a deferred reply's visibility on its first follow-up, so delete the private defer before posting publicly.
      await interaction.deleteReply();
      const notice = createStandardEmbed(locale, {
        ...successEmbedOptions,
        footerKey: "commands.respond.notice_footer",
        footerVars: { user: interaction.user.username },
      });
      notice.setFooter({
        text: notice.data.footer?.text ?? "",
        iconURL: (invokingMember ?? interaction.user).displayAvatarURL({
          size: 64,
          extension: "png",
          forceStatic: true,
        }),
      });
      await interaction.followUp({ embeds: [notice], flags: MessageFlags.SuppressNotifications });
    }

    log.info(
      `/${command} triggered by ${interaction.user.id} in channel ${interaction.channel.id} for message ${latestMessage.id}`,
    );

    await tomoriChat({
      client,
      message: latestMessage as Message,
      isFromQueue: false,
      isManuallyTriggered: true,
      restartsPersonaChain: true,
      forceReason,
      reasoningQuery: forceReason ? manualPrompt : undefined,
      llmOverrideCodename,
      selectedPersonaId: selectedPersona?.persona_id ?? undefined,
      textQuotaSource: "user",
      textQuotaTriggerKey: interaction.id,
      textQuotaUserDiscId: interaction.user.id,
      manualSystemPrompt: manualPrompt,
      manualSkill: command === "skill",
      manualPrefill,
      manualTriggerInvoker: {
        userDiscId: interaction.user.id,
        username: interaction.user.username,
        locale,
        member: interaction.member as import("discord.js").GuildMember | null,
      },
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
    log.error(`Error in /${command}`, error, {
      errorType: command === "skill" ? "SkillCommandError" : "RespondCommandError",
      metadata: {
        userId: interaction.user.id,
        guildId: interaction.guild?.id ?? interaction.user.id,
        channelId: interaction.channel?.id,
      },
    });

    try {
      await replyWithCommandError(interaction, locale);
    } catch (followUpError) {
      log.error(`Failed to send error followup for /${command}`, followUpError);
    }
  }
}
