import { CONDITIONING_ACTION_LOCALE_KEYS, CONDITIONING_FOOTER_LOCALE_KEYS } from "@/utils/conditioning/conditioning";
import type {
  BaseGuildTextChannel,
  ChatInputCommandInteraction,
  Client,
  Message,
  SlashCommandSubcommandBuilder,
  TextChannel,
} from "discord.js";
import { MessageFlags, PermissionFlagsBits } from "discord.js";
import { replyInfoEmbed, replyWithCommandError } from "@/utils/discord/ui/embeds";
import { createUserImpersonationWebhook } from "@/utils/chat/webhookIdentity";
import {
  isGuildMessageCommandChannel,
  resolveGuildWebhookTargetChannel,
  resolveGuildWebhookThreadId,
} from "@/utils/discord/guildMessageChannel";
import { ColorCode, log } from "@/utils/misc/logger";
import { localizer } from "@/utils/text/localizer";
import type { ConditioningType, TomoriState, UserRow } from "@/types/db/schema";
import { personaRepository } from "@/utils/db/repositories";
import { getCachedWhitelistStatus } from "@/utils/cache/channelWhitelistCache";
import { getCachedPersonalSpotlightStatus } from "@/utils/cache/personalSpotlightCache";
import { getCachedActiveBlocksForUser } from "@/utils/cache/personaUserBlockCache";
import { tomoriChat } from "@/events/messageCreate/tomoriChat";
import { triggerJailRelease } from "@/timers/personaRelease";
import { stopPersonaTurns } from "@/utils/chat/channelQueue";
import { getVoiceSession, stopVoiceSession } from "@/utils/voice/voiceSession";
import { formatLocalizedDuration } from "@/utils/text/processors/formatters";
import { personaJailRepository } from "@/utils/db/repositories/PersonaJailRepository";
import {
  CONDITIONING_REASON_MAX_LENGTH,
  normalizeConditioningReason,
  type ConditioningActionKey,
} from "@/utils/conditioning/conditioning";
import { conditioningMemoryRepository } from "@/utils/db/repositories/ConditioningMemoryRepository";
import {
  canPersonaSpeak,
  filterPersonasForTrigger,
  isPersonaAllowedForTrigger,
  isPersonaJailed,
} from "@/utils/persona/personaAccess";
import { parsePersonaOptionId } from "@/utils/persona/personaOptionValue";
import { IMAGE_STYLE_LENGTHS } from "@/types/imageStyleSnippet";
import {
  resolveImageStyleOption,
  respondWithImageStyleChoices,
} from "@/utils/discord/autocomplete/imageStyleAutocomplete";
import { handlePersonaAutocomplete } from "@/utils/discord/autocomplete/personaAutocomplete";
import { resolveFallbackPersona } from "@/utils/discord/personaTurnDetectionResolver";
import { normalizeMessageFetchLimit } from "@/utils/discord/messageFetchLimit";
import {
  buildConditioningIgnoredEmbed,
  buildConditioningInteractionPost,
  type ConditioningPost,
  rememberInteractionImageError,
} from "@/utils/conditioning/conditioningEmbed";
import { buildConditioningInteractionEvent } from "@/utils/conditioning/conditioningInteractionContext";

import { illustrateInteraction, type InteractionImageError } from "@/utils/conditioning/conditioningImage";
import { recordGeneratedImage } from "@/utils/discord/generatedImageMessage";
import type { ToolContext } from "@/types/tool/interfaces";

const INVOKER_WEBHOOK_REASON = "TomoriBot reward or punish interaction";
const MAX_JAIL_HOURS = 48;

function resolveInvokerWebhookTarget(
  interaction: ChatInputCommandInteraction,
): TextChannel | BaseGuildTextChannel | null {
  if (!isGuildMessageCommandChannel(interaction.channel)) return null;
  const target = resolveGuildWebhookTargetChannel(interaction.channel);
  const botMember = target?.guild.members.me;
  return target && botMember && target.permissionsFor(botMember).has(PermissionFlagsBits.ManageWebhooks)
    ? target
    : null;
}

async function sendAsInvoker(
  client: Client,
  interaction: ChatInputCommandInteraction,
  target: TextChannel | BaseGuildTextChannel,
  post: ConditioningPost,
): Promise<Message> {
  const threadId = isGuildMessageCommandChannel(interaction.channel)
    ? resolveGuildWebhookThreadId(interaction.channel)
    : undefined;
  const { webhook } = await createUserImpersonationWebhook(
    client,
    target,
    interaction.user.id,
    INVOKER_WEBHOOK_REASON,
    "user_action",
  );
  try {
    return await webhook.send({
      ...post,
      flags: MessageFlags.SuppressNotifications,
      allowedMentions: { parse: [] },
      ...(threadId ? { threadId } : {}),
    });
  } finally {
    await webhook.delete(INVOKER_WEBHOOK_REASON).catch((error: unknown) => {
      log.warn("Failed to delete temporary reward or punish webhook", error);
    });
  }
}

async function sendPublicConditioningEmbed(
  interaction: ChatInputCommandInteraction,
  post: ConditioningPost,
): Promise<Message> {
  if (interaction.deferred) {
    // Discord makes the first follow-up after a pending defer ephemeral, so remove the defer before posting publicly.
    await interaction.deleteReply().catch(() => undefined);
    return await interaction.followUp({ ...post, flags: MessageFlags.SuppressNotifications });
  }
  await interaction.reply({ ...post, flags: MessageFlags.SuppressNotifications });
  return await interaction.fetchReply();
}

async function deliverConditioningEmbed(
  client: Client,
  interaction: ChatInputCommandInteraction,
  locale: string,
  post: ConditioningPost,
): Promise<Message> {
  const target = resolveInvokerWebhookTarget(interaction);
  if (!target) return await sendPublicConditioningEmbed(interaction, post);

  if (!interaction.deferred) await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  let message: Message;
  try {
    message = await sendAsInvoker(client, interaction, target, post);
  } catch (error) {
    log.warn(`Falling back to the interaction reply for a reward or punish embed in ${interaction.channelId}`, error);
    return await sendPublicConditioningEmbed(interaction, post);
  }

  await replyInfoEmbed(interaction, locale, {
    titleKey: "commands.conditioning.shared.sent_title",
    descriptionKey: "commands.conditioning.shared.sent_description",
    color: ColorCode.SUCCESS,
  });
  return message;
}

export function createConditioningInteractionCommand(type: ConditioningType, actionKey: ConditioningActionKey) {
  const commandKeys = CONDITIONING_ACTION_LOCALE_KEYS[actionKey];

  const configureSubcommand = (subcommand: SlashCommandSubcommandBuilder) => {
    subcommand.setName(actionKey).setDescription(localizer("en-US", commandKeys.description));
    if (actionKey === "jail") {
      subcommand.addIntegerOption((option) =>
        option
          .setName("hours")
          .setDescription(localizer("en-US", "commands.punish.jail.hours_description"))
          .setMinValue(1)
          .setMaxValue(MAX_JAIL_HOURS)
          .setRequired(false),
      );
    }
    if (actionKey === "feed") {
      subcommand.addStringOption((option) =>
        option
          .setName("food")
          .setDescription(localizer("en-US", "commands.reward.feed.food_description"))
          .setMaxLength(CONDITIONING_REASON_MAX_LENGTH)
          .setRequired(true),
      );
    }
    return subcommand
      .addStringOption((option) =>
        option
          .setName("persona")
          .setDescription(localizer("en-US", commandKeys.persona_description))
          .setAutocomplete(true)
          .setRequired(false),
      )
      .addUserOption((option) =>
        option.setName("user").setDescription(localizer("en-US", commandKeys.user_description)).setRequired(false),
      )
      .addStringOption((option) =>
        option
          .setName("reason")
          .setDescription(localizer("en-US", commandKeys.reason_description))
          .setMaxLength(CONDITIONING_REASON_MAX_LENGTH)
          .setRequired(false),
      )
      .addBooleanOption((option) =>
        option.setName("generate_image").setDescription(localizer("en-US", commandKeys.generate_image_description)),
      )
      .addStringOption((option) =>
        option
          .setName("style_snippet")
          .setDescription(localizer("en-US", commandKeys.style_snippet_description))
          .setRequired(false)
          .setMaxLength(IMAGE_STYLE_LENGTHS.name)
          .setAutocomplete(true),
      );
  };

  const autocomplete: typeof handlePersonaAutocomplete = (client, interaction) => {
    if (interaction.options.getFocused(true).name === "style_snippet") return respondWithImageStyleChoices(interaction);
    if (actionKey === "pardon") {
      if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) return interaction.respond([]);
      return handlePersonaAutocomplete(client, interaction, String, isPersonaJailed);
    }
    return handlePersonaAutocomplete(client, interaction);
  };

  async function execute(
    client: Client,
    interaction: ChatInputCommandInteraction,
    userData: UserRow,
    locale: string,
  ): Promise<void> {
    if (!interaction.channel || !("messages" in interaction.channel) || !interaction.guild) {
      await replyInfoEmbed(interaction, locale, {
        titleKey: "general.errors.guild_only_title",
        descriptionKey: "general.errors.guild_only_description",
        color: ColorCode.ERROR,
      });
      return;
    }

    const targetUser = interaction.options.getUser("user");
    const hours = actionKey === "jail" ? interaction.options.getInteger("hours") : null;
    if (
      (hours !== null || (actionKey === "pardon" && !targetUser)) &&
      !interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)
    ) {
      await replyInfoEmbed(interaction, locale, {
        titleKey: "general.errors.permission_denied_title",
        descriptionKey: "general.errors.permission_denied_description",
        color: ColorCode.ERROR,
      });
      return;
    }
    if (hours !== null && (targetUser || !Number.isInteger(hours) || hours < 1 || hours > MAX_JAIL_HOURS)) {
      await replyInfoEmbed(interaction, locale, {
        titleKey: "general.errors.invalid_option_title",
        descriptionKey: targetUser ? "commands.punish.jail.user_hours" : "commands.punish.jail.hours_description",
        color: ColorCode.ERROR,
      });
      return;
    }
    const personaOptionValue = interaction.options.getString("persona");
    const generateImage = interaction.options.getBoolean("generate_image") ?? true;
    const targetConflict = targetUser && personaOptionValue !== null;
    if (targetConflict || (!generateImage && interaction.options.getString("style_snippet") !== null)) {
      await replyInfoEmbed(interaction, locale, {
        titleKey: "general.errors.invalid_option_title",
        descriptionKey: targetConflict
          ? "commands.conditioning.shared.target_conflict_description"
          : "commands.conditioning.shared.style_requires_image",
        color: ColorCode.ERROR,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const guildId = interaction.guild.id;
    const needsState = !targetUser || generateImage;
    if (needsState) await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const tomoriState = needsState ? await personaRepository.loadState(guildId) : null;
    const style =
      generateImage && tomoriState
        ? await resolveImageStyleOption(interaction, tomoriState.server_id, locale)
        : undefined;
    if (style === false) return;

    const food = actionKey === "feed" ? interaction.options.getString("food", true).trim() : undefined;
    const reasonText = normalizeConditioningReason(interaction.options.getString("reason"));
    const deliver = async (
      target: TomoriState | string,
      targetName: string,
      footerKey: string | null,
    ): Promise<{ message: Message; imageAttached: boolean }> => {
      const params = {
        locale,
        type,
        actionKey,
        actorLabel: `<@${interaction.user.id}>`,
        targetName,
        targetMention: typeof target === "string" ? `<@${target}>` : undefined,
        reasonText,
        extraContext: {
          food_text: food ? ` \`${food}\`` : "",
          ...(hours && typeof target !== "string"
            ? { duration: formatLocalizedDuration(hours * 3_600_000, locale) }
            : {}),
        },
        footerKey,
      };
      if (!generateImage) {
        const message = await deliverConditioningEmbed(
          client,
          interaction,
          locale,
          buildConditioningInteractionPost(params),
        );
        return { message, imageAttached: false };
      }
      const state = typeof target === "string" ? tomoriState : target;
      let error: InteractionImageError;
      if (
        state &&
        isGuildMessageCommandChannel(interaction.channel) &&
        interaction.appPermissions?.has(PermissionFlagsBits.AttachFiles)
      ) {
        const context: ToolContext = {
          channel: interaction.channel,
          client,
          tomoriState: state,
          provider: state.llm.llm_provider,
          locale,
          guildId,
          userId: interaction.user.id,
          internalUserId: userData.user_id,
          streamContext: {
            disableYouTubeProcessing: true,
            imageToolState: { userId: userData.user_id ?? null, hasImages: false },
          },
        };
        const illustration = await illustrateInteraction(context, {
          actor: userData,
          target,
          action: actionKey,
          food,
          styleSnippet: style?.name,
        });
        if (illustration.image) {
          const post = buildConditioningInteractionPost(params, illustration);
          const message = await deliverConditioningEmbed(client, interaction, locale, post);
          await recordGeneratedImage(context, message.id, illustration.image, reasonText);
          return { message, imageAttached: true };
        }
        error = illustration.error;
      } else {
        error = {
          descriptionKey: state
            ? "commands.conditioning.shared.image_attach_permission"
            : "general.errors.tomori_not_setup_description",
        };
      }
      const post = buildConditioningInteractionPost(params, { error });
      const message = await deliverConditioningEmbed(client, interaction, locale, post);
      rememberInteractionImageError(message.id, error);
      return { message, imageAttached: false };
    };

    if (targetUser) {
      const targetMember = interaction.options.getMember("user");
      const targetName =
        targetMember && "displayName" in targetMember
          ? targetMember.displayName
          : (targetMember?.nick ?? targetUser.displayName);
      await deliver(targetUser.id, targetName, "commands.conditioning.shared.user_footer");
      return;
    }

    const botMember = interaction.guild.members.me;
    if (!botMember) {
      await replyInfoEmbed(interaction, locale, {
        titleKey: "general.errors.unknown_error_title",
        descriptionKey: "general.errors.unknown_error_description",
        color: ColorCode.ERROR,
      });
      return;
    }

    const commandChannel = interaction.channel;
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
      !permissions?.has(PermissionFlagsBits.ReadMessageHistory)
    ) {
      await replyInfoEmbed(interaction, locale, {
        titleKey: "general.errors.channel_missing_permissions_title",
        descriptionKey: "general.errors.channel_missing_permissions_description",
        color: ColorCode.ERROR,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (!tomoriState) {
      await replyInfoEmbed(interaction, locale, {
        titleKey: "general.errors.unknown_error_title",
        descriptionKey: "general.errors.unknown_error_description",
        color: ColorCode.ERROR,
      });
      return;
    }

    const allPersonas = await personaRepository.loadAllForServer(interaction.guild.id);
    if (allPersonas.length === 0) {
      await replyInfoEmbed(interaction, locale, {
        titleKey: "general.errors.tomori_not_setup_title",
        descriptionKey: "general.errors.tomori_not_setup_description",
        color: ColorCode.ERROR,
      });
      return;
    }

    const invokingMember = interaction.guild.members.cache.get(interaction.user.id);
    const memberRoleDiscIds = invokingMember?.roles.cache.map((role) => role.id);
    const isThread =
      "isThread" in guildChannel && typeof guildChannel.isThread === "function" && guildChannel.isThread();
    const parentChannelId = isThread && "parent" in guildChannel ? guildChannel.parent?.id : undefined;
    const whitelistStatus = await getCachedWhitelistStatus(
      interaction.guild.id,
      interaction.channel.id,
      memberRoleDiscIds,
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
        titleKey: "commands.conditioning.shared.persona_access_blocked_title",
        descriptionKey: "commands.conditioning.shared.persona_access_blocked_description",
        color: ColorCode.WARN,
      });
      return;
    }

    let selectedPersona: TomoriState;

    if (personaOptionValue !== null) {
      const personaId = parsePersonaOptionId(personaOptionValue);
      const foundPersona = availablePersonas.find((p) => p.persona_id === personaId);
      if (!foundPersona) {
        await replyInfoEmbed(interaction, locale, {
          titleKey: "general.errors.invalid_option_title",
          descriptionKey: "general.errors.invalid_option_description",
          color: ColorCode.ERROR,
        });
        return;
      }
      selectedPersona = foundPersona;
    } else {
      const jailed = actionKey === "pardon" ? availablePersonas.filter(isPersonaJailed) : [];
      const fallbackPersona = await resolveFallbackPersona({
        availablePersonas: jailed.length ? jailed : availablePersonas,
        allPersonas,
        tomoriState,
        effectiveChannelId: parentChannelId ?? interaction.channel.id,
        personalAutoTriggerPersonaId: personalSpotlightStatus?.autoTriggerPersonaId ?? null,
        clientUserId: client.user?.id,
        fetchRecentMessages: async () => {
          const fetched = await commandChannel.messages.fetch({
            limit: normalizeMessageFetchLimit(tomoriState.config.message_fetch_limit),
          });
          return [...fetched.values()].reverse();
        },
      });

      if (!fallbackPersona) {
        await replyInfoEmbed(interaction, locale, {
          titleKey: "commands.conditioning.shared.persona_access_blocked_title",
          descriptionKey: "commands.conditioning.shared.persona_access_blocked_description",
          color: ColorCode.WARN,
        });
        return;
      }
      selectedPersona = fallbackPersona;
    }

    const activeBlocks = await getCachedActiveBlocksForUser(tomoriState.server_id, interaction.user.id);
    const personaBlock = activeBlocks.find((block) => block.persona_id === selectedPersona.persona_id);
    if (personaBlock) {
      await sendPublicConditioningEmbed(interaction, {
        embeds: [
          buildConditioningIgnoredEmbed({
            locale,
            type,
            actionKey,
            targetName: selectedPersona.persona_nickname,
            expiresAt: personaBlock.expires_at,
          }),
        ],
      });
      return;
    }

    if (!userData.user_id || !selectedPersona.persona_id) {
      await replyInfoEmbed(interaction, locale, {
        titleKey: "general.errors.operation_failed_title",
        descriptionKey: "general.errors.operation_failed_description",
        color: ColorCode.ERROR,
      });
      return;
    }

    try {
      const botName =
        selectedPersona.persona_nickname ?? tomoriState.persona_nickname ?? process.env.DEFAULT_BOTNAME ?? "Tomori";
      const personaId = selectedPersona.persona_id;
      if (hours !== null) {
        const sentence = await personaJailRepository.jail(
          guildId,
          personaId,
          interaction.channelId,
          userData.user_id,
          hours,
          reasonText,
        );
        if (!sentence.created) {
          await replyInfoEmbed(interaction, locale, {
            titleKey: "commands.punish.jail.duplicate_title",
            descriptionKey: "commands.punish.jail.duplicate_description",
            descriptionVars: { bot: botName, time: `<t:${Math.floor(sentence.releaseAt.getTime() / 1000)}:R>` },
            color: ColorCode.WARN,
          });
          return;
        }
        stopPersonaTurns(guildId, personaId);
        const session = getVoiceSession(guildId);
        if (session?.personaId === personaId) stopVoiceSession(guildId, session);
      }
      if (actionKey === "pardon") {
        const sentence = await personaJailRepository.release(guildId, personaId, "pardon");
        if (!sentence) {
          await replyInfoEmbed(interaction, locale, {
            titleKey: "commands.reward.pardon.free_title",
            descriptionKey: "commands.reward.pardon.free_description",
            descriptionVars: { bot: botName },
            color: ColorCode.WARN,
          });
          return;
        }
        const { message } = await deliver(selectedPersona, botName, null);
        await triggerJailRelease(client, guildId, sentence, { userId: interaction.user.id, message });
        return;
      }
      const conditioningEvent = await conditioningMemoryRepository.recordEvent({
        serverId: tomoriState.server_id,
        personaLineageId: selectedPersona.persona_lineage_id ?? 0,
        conditioningType: type,
        actionKey,
        userId: userData.user_id,
        reason: reasonText,
        actionText: food ?? null,
      });

      const { message: interactionMessage, imageAttached } = await deliver(
        selectedPersona,
        botName,
        hours !== null
          ? "commands.punish.jail.footer"
          : conditioningEvent
            ? CONDITIONING_FOOTER_LOCALE_KEYS[type]
            : null,
      );
      if (hours !== null || !canPersonaSpeak(selectedPersona)) return;

      if (!whitelistStatus.isTriggerAllowed) {
        log.info(
          `${type} ${actionKey} interaction completed without chat response because channel ${interaction.channel.id} is blocked by whitelist policy (${whitelistStatus.blockReason ?? "unknown"})`,
        );
        return;
      }

      if (!isPersonaAllowedForTrigger(whitelistStatus, personalSpotlightStatus, selectedPersona.persona_id)) {
        log.info(
          `${type} ${actionKey} interaction completed without chat response because persona ${selectedPersona.persona_id} is blocked by persona access rules in ${interaction.channel.id}`,
        );
        return;
      }

      log.info(
        `${type} ${actionKey} triggered by ${interaction.user.id} in channel ${interaction.channel.id} for message ${interactionMessage.id}`,
      );

      await tomoriChat({
        client,
        message: interactionMessage,
        isFromQueue: false,
        isManuallyTriggered: true,
        restartsPersonaChain: true,
        selectedPersonaId: selectedPersona.persona_id,
        conditioningInteraction: {
          actorType: "user",
          type,
          action: actionKey,
          textOnly: !generateImage || imageAttached,
        },
        injectedContextItems: [
          buildConditioningInteractionEvent({
            actorName: `<@${interaction.user.id}>`,
            targetName: botName,
            action: actionKey,
            reason: reasonText,
            food,
            messageId: interactionMessage.id,
          }),
        ],
        textQuotaSource: "user",
        textQuotaTriggerKey: interaction.id,
        textQuotaUserDiscId: interaction.user.id,
        manualTriggerInvoker: {
          userDiscId: interaction.user.id,
          username: interaction.user.username,
          locale,
          member: interaction.member as import("discord.js").GuildMember | null,
        },
      });
    } catch (error) {
      await log.error(`Error in ${type} ${actionKey} command`, error, {
        errorType: `${type}_${actionKey}_command_error`,
        metadata: {
          userId: interaction.user.id,
          guildId: interaction.guild.id,
          channelId: interaction.channel?.id,
        },
      });

      try {
        await replyWithCommandError(interaction, locale);
      } catch (followUpError) {
        await log.error(`Failed to send error follow-up for ${type} ${actionKey} command`, followUpError, {
          errorType: `${type}_${actionKey}_command_error_followup`,
          metadata: {
            userId: interaction.user.id,
            guildId: interaction.guild.id,
          },
        });
      }
    }
  }

  return { configureSubcommand, execute, autocomplete };
}
