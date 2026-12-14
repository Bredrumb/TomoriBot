import { verifyMessageWebhook } from "@/utils/chat/webhookIdentity";
import type { ChatInputCommandInteraction, Client, Message } from "discord.js";
import { BaseGuildTextChannel, MessageFlags, type SlashCommandSubcommandBuilder } from "discord.js";
import { tomoriChat } from "@/events/messageCreate/tomoriChat";
import type { UserRow } from "@/types/db/schema";
import { getCachedAllPersonas, getCachedMainPersona } from "@/utils/cache/tomoriStateCache";
import { handleServerPersonaAutocomplete } from "@/utils/discord/autocomplete/personaAutocomplete";
import { replyInfoEmbed } from "@/utils/discord/ui/embeds";
import { normalizeMessageFetchLimit } from "@/utils/discord/messageFetchLimit";
import { findLastPersonaTurnBlock } from "@/utils/discord/personaTurnDetection";
import { deletePersonaTurnMessages, tryAcquirePersonaTurnDeletion } from "@/utils/discord/personaTurnDeletion";
import { ColorCode, log } from "@/utils/misc/logger";
import { resolveSelectedPersona } from "@/utils/persona/personaOptionValue";
import { localizer } from "@/utils/text/localizer";

export const configureSubcommand = (subcommand: SlashCommandSubcommandBuilder) =>
  subcommand
    .setName("turn")
    .setDescription(localizer("en-US", "commands.tool.delete.turn.description"))
    .addBooleanOption((option) =>
      option
        .setName("regenerate")
        .setDescription(localizer("en-US", "commands.tool.delete.turn.regenerate_description"))
        .setRequired(false),
    )
    .addStringOption((option) =>
      option
        .setName("persona")
        .setDescription(localizer("en-US", "commands.tool.delete.turn.persona_description"))
        .setRequired(false)
        .setAutocomplete(true),
    );

export const autocomplete = handleServerPersonaAutocomplete;

export async function execute(
  client: Client,
  interaction: ChatInputCommandInteraction,
  _userData: UserRow,
  locale: string,
): Promise<void> {
  if (!interaction.guild || !interaction.channel) {
    await replyInfoEmbed(interaction, locale, {
      titleKey: "general.errors.guild_only_title",
      descriptionKey: "general.errors.guild_only_description",
      color: ColorCode.ERROR,
    });
    return;
  }

  const guildId = interaction.guild.id;
  const channelId = interaction.channelId;
  const channel = interaction.channel;
  const regenerate = interaction.options.getBoolean("regenerate") ?? false;
  const rawPersona = interaction.options.getString("persona");

  // Deferred before state and persona DB loads so every branch stays within Discord's 3s window.
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const tomoriState = await getCachedMainPersona(guildId);
  if (!tomoriState) {
    await replyInfoEmbed(interaction, locale, {
      titleKey: "general.errors.tomori_not_setup_title",
      descriptionKey: "general.errors.tomori_not_setup_description",
      color: ColorCode.ERROR,
    });
    return;
  }

  // Both channelId and parentChannelId are checked so threads inherit their parent channel's RP designation.
  const hasManageGuild = interaction.memberPermissions?.has("ManageGuild") ?? false;
  const parentChannelId = channel.isThread() ? channel.parentId : null;
  const isRpChannel =
    tomoriState.config.rp_channel_ids.includes(channelId) ||
    (parentChannelId !== null && tomoriState.config.rp_channel_ids.includes(parentChannelId));
  if (!hasManageGuild && !isRpChannel) {
    await replyInfoEmbed(interaction, locale, {
      titleKey: "commands.tool.delete.turn.no_permission_title",
      descriptionKey: "commands.tool.delete.turn.no_permission_description",
      color: ColorCode.ERROR,
    });
    return;
  }

  // Missing ManageMessages is non-fatal because webhook messages can still be deleted via the webhook API.
  const botMember = interaction.guild.members.me;
  let botHasManageMessages = false;
  if (botMember && "permissionsFor" in channel) {
    botHasManageMessages = Boolean(channel.permissionsFor(botMember)?.has("ManageMessages"));
  }

  const releaseDeletion = tryAcquirePersonaTurnDeletion(channelId);
  if (!releaseDeletion) {
    await replyInfoEmbed(interaction, locale, {
      titleKey: "commands.tool.delete.turn.already_running_title",
      descriptionKey: "commands.tool.delete.turn.already_running_description",
      color: ColorCode.WARN,
    });
    return;
  }

  try {
    const allPersonas = await getCachedAllPersonas(guildId);

    const requestedPersona = rawPersona === null ? null : resolveSelectedPersona(allPersonas, rawPersona);
    if (rawPersona !== null && !requestedPersona?.persona_id) {
      await replyInfoEmbed(interaction, locale, {
        titleKey: "commands.tool.delete.turn.persona_not_found_title",
        descriptionKey: "commands.tool.delete.turn.persona_not_found_description",
        color: ColorCode.WARN,
      });
      return;
    }

    const fetchLimit = normalizeMessageFetchLimit(tomoriState.config.message_fetch_limit);
    const fetched = await channel.messages.fetch({ limit: fetchLimit });

    // Discord returns fetched messages newest-first, so reverse them for chronological turn detection.
    const messages: Message[] = [...fetched.values()].reverse();

    await Promise.all(messages.map(verifyMessageWebhook));
    const detectedTurn = findLastPersonaTurnBlock({
      messages,
      allPersonas,
      clientUserId: client.user?.id,
      targetPersonaId: requestedPersona?.persona_id,
    });
    const blockMessages = detectedTurn.blockMessages;
    const resolvedPersona = detectedTurn.resolvedPersona;

    if (blockMessages.length === 0) {
      await replyInfoEmbed(interaction, locale, {
        titleKey: "commands.tool.delete.turn.no_persona_found_title",
        descriptionKey: "commands.tool.delete.turn.no_persona_found_description",
        color: ColorCode.WARN,
      });
      return;
    }

    const displayName = resolvedPersona?.persona_nickname ?? detectedTurn.targetPersonaKey ?? "Unknown";
    const totalCount = blockMessages.length;

    await replyInfoEmbed(interaction, locale, {
      titleKey: "commands.tool.delete.turn.deleting_title",
      descriptionKey: "commands.tool.delete.turn.deleting_description",
      descriptionVars: {
        count: totalCount,
        persona_name: displayName,
      },
      color: ColorCode.INFO,
    });

    const { deletedCount, failedCount } = await deletePersonaTurnMessages(channel, blockMessages, botHasManageMessages);

    const embedValues: Record<string, string> = {
      persona_name: displayName,
      count: String(deletedCount),
      deleted_count: String(deletedCount),
      total_count: String(totalCount),
    };

    let titleKey: string;
    let descKey: string;
    let embedColor: ColorCode;

    if (deletedCount === 0 && failedCount > 0) {
      titleKey = "commands.tool.delete.turn.bot_no_delete_title";
      descKey = !botHasManageMessages
        ? "commands.tool.delete.turn.bot_no_delete_description"
        : "commands.tool.delete.turn.bot_failed_delete_description";
      embedColor = ColorCode.ERROR;
    } else if (deletedCount < totalCount) {
      titleKey = "commands.tool.delete.turn.partial_title";
      descKey = !botHasManageMessages
        ? "commands.tool.delete.turn.partial_no_manage_messages_description"
        : "commands.tool.delete.turn.partial_description";
      embedColor = ColorCode.WARN;
    } else if (regenerate && resolvedPersona) {
      titleKey = "commands.tool.delete.turn.success_title";
      descKey = "commands.tool.delete.turn.success_regenerate_description";
      embedColor = ColorCode.SUCCESS;
    } else {
      titleKey = "commands.tool.delete.turn.success_title";
      descKey = "commands.tool.delete.turn.success_description";
      embedColor = ColorCode.SUCCESS;
    }

    await replyInfoEmbed(interaction, locale, {
      titleKey,
      descriptionKey: descKey,
      descriptionVars: embedValues,
      color: embedColor,
    });

    log.info(
      `[deleteTurn] Deleted ${deletedCount}/${totalCount} messages (${failedCount} failed) from persona="${displayName}" in channelId=${channelId}`,
    );

    if (regenerate && resolvedPersona && deletedCount === totalCount) {
      try {
        const remaining = await channel.messages.fetch({ limit: 1 });
        let lastMessage: Message | undefined = remaining.first();

        // Seeds a braille blank placeholder when deletion empties the channel because tomoriChat requires a trigger
        // Message.
        if (!lastMessage && channel instanceof BaseGuildTextChannel) {
          lastMessage = await channel.send("⠀");
        }

        if (lastMessage) {
          // Intentionally unawaited so the delete command completes without blocking on generation.
          void tomoriChat({
            client,
            message: lastMessage,
            isFromQueue: false,
            isManuallyTriggered: true,
            restartsPersonaChain: true,
            forceReason: false,
            selectedPersonaId: resolvedPersona.persona_id,
            isPersonaJob: false,
            isUserImpersonation: false,
            textQuotaSource: "user",
            textQuotaTriggerKey: interaction.id,
            textQuotaUserDiscId: interaction.user.id,
            suppressSelfReply: true,
            manualTriggerInvoker: {
              userDiscId: interaction.user.id,
              username: interaction.user.username,
              locale,
              member: interaction.member as import("discord.js").GuildMember | null,
            },
          });
        }
      } catch (regenError) {
        log.warn(`[deleteTurn] Failed to set up regenerate for persona="${displayName}"`, regenError);
      }
    }
  } catch (error) {
    log.error("[deleteTurn] Unexpected error during turn deletion", error, {
      errorType: "DeleteTurnError",
      metadata: {
        guildId: interaction.guildId,
        userId: interaction.user.id,
      },
    });

    try {
      await replyInfoEmbed(interaction, locale, {
        titleKey: "general.errors.unknown_error_title",
        descriptionKey: "general.errors.unknown_error_description",
        color: ColorCode.ERROR,
      });
    } catch {
      // This reply can fail because the interaction may have expired by now.
    }
  } finally {
    releaseDeletion();
  }
}
