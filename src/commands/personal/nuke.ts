import {
  MessageFlags,
  type ChatInputCommandInteraction,
  type Client,
  type SlashCommandSubcommandBuilder,
} from "discord.js";
import type { ErrorContext, UserRow } from "@/types/db/schema";
import { invalidateAllChannelContextNoteCacheForServer } from "@/utils/cache/channelContextNoteCacheStore";
import { invalidateGuildMcpConfigCache } from "@/utils/cache/guildMcpConfigCache";
import { invalidatePersonalSpotlightCache } from "@/utils/cache/personalSpotlightCache";
import { invalidatePersonaSpriteCache } from "@/utils/cache/personaSpriteCacheStore";
import { invalidateShortTermMemoryForUser } from "@/utils/cache/shortTermMemoryCache";
import { invalidateStPresetCache } from "@/utils/cache/stPresetCache";
import { invalidateTomoriStateCache } from "@/utils/cache/tomoriStateCache";
import { invalidateUserCache } from "@/utils/cache/userCache";
import { userRepository } from "@/utils/db/repositories";
import type { DeletedDmSetup } from "@/utils/db/repositories/ServerRepository";
import { replyInfoEmbed } from "@/utils/discord/ui/embeds";
import { ColorCode, log } from "@/utils/misc/logger";
import {
  deletePersonaAvatarFromStorage,
  isPersonaImageOwnedByServer,
  isSharedPresetAssetReference,
} from "@/utils/storage/avatarStorage";
import { deleteCharRef } from "@/utils/storage/charrefStorage";
import { deleteExpressionMedia } from "@/utils/storage/expressionStorage";
import { deleteStoredVoiceSample, isVoiceSampleOwnedBy } from "@/utils/storage/voiceSampleStorage";
import { localizer } from "@/utils/text/localizer";

// This subcommand stays DM-enabled without `guildOnly` because erasure is account-wide and users without a shared
// server must reach it.
export const configureSubcommand = (subcommand: SlashCommandSubcommandBuilder) =>
  subcommand
    .setName("nuke")
    .setDescription(localizer("en-US", "commands.personal.nuke.description"))
    .addStringOption((option) =>
      option
        .setName("confirmation")
        .setDescription(localizer("en-US", "commands.personal.nuke.confirmation_description"))
        .setRequired(true)
        .addChoices(
          { name: localizer("en-US", "commands.personal.nuke.confirmation_choice_yes"), value: "yes" },
          { name: localizer("en-US", "commands.personal.nuke.confirmation_choice_no"), value: "no" },
        ),
    );

async function deleteDmSetupFiles(userDiscId: string, setup: DeletedDmSetup): Promise<void> {
  const { serverId, personaIds } = setup;
  const logKept = (reference: string) =>
    log.warn(
      "[PersonalNuke] A DM setup file was not deleted",
      undefined,
      { errorType: "DmSetupFileKept", metadata: { reference } },
      { retain: true },
    );

  await Promise.all([
    ...setup.personaImages.map(async (reference) => {
      if (isSharedPresetAssetReference(reference)) return;
      if (!isPersonaImageOwnedByServer(reference, userDiscId)) return logKept(reference);
      await deletePersonaAvatarFromStorage(reference);
    }),
    ...setup.characterReferences.map(async ({ reference, used_elsewhere }) => {
      if (isSharedPresetAssetReference(reference)) return;
      const results = used_elsewhere
        ? []
        : await Promise.all(personaIds.map((personaId) => deleteCharRef(reference, "personas", personaId)));
      if (!results.includes(true)) logKept(reference);
    }),
    ...setup.voiceSamples.map(async ({ sample_id, file_path, has_zonos_references }) => {
      if (!isVoiceSampleOwnedBy(file_path, { serverId, sampleId: sample_id })) return logKept(file_path);
      await deleteStoredVoiceSample(file_path, has_zonos_references);
    }),
    ...setup.expressionMedia.map(({ custom_expression_id, storage_reference }) =>
      deleteExpressionMedia(storage_reference, serverId, custom_expression_id),
    ),
  ]);
}

export async function execute(
  _client: Client,
  interaction: ChatInputCommandInteraction,
  userData: UserRow,
  locale: string,
): Promise<void> {
  try {
    if (interaction.options.getString("confirmation", true) !== "yes") {
      await replyInfoEmbed(interaction, locale, {
        titleKey: "commands.personal.nuke.cancelled_title",
        descriptionKey: "commands.personal.nuke.cancelled_description",
        color: ColorCode.INFO,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    // userSchema leaves user_id optional for pre-insert shapes; a registered caller always has one.
    const erased = userData.user_id ? await userRepository.nukeUser(userData.user_id) : null;
    if (!erased) {
      await replyInfoEmbed(interaction, locale, {
        titleKey: "commands.personal.nuke.no_data_title",
        descriptionKey: "commands.personal.nuke.no_data_description",
        color: ColorCode.WARN,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    invalidateUserCache(erased.userDiscId);
    invalidateShortTermMemoryForUser(erased.userDiscId);
    invalidateTomoriStateCache(erased.userDiscId);
    for (const serverId of erased.affectedServerIds) {
      invalidatePersonalSpotlightCache(serverId, userData.user_id);
    }

    if (erased.dmSetup) {
      const { serverId, personaIds } = erased.dmSetup;
      for (const personaId of personaIds) invalidatePersonaSpriteCache(personaId);
      invalidateStPresetCache(serverId);
      invalidateGuildMcpConfigCache(serverId);
      invalidateAllChannelContextNoteCacheForServer(serverId);
      await deleteDmSetupFiles(erased.userDiscId, erased.dmSetup).catch((error) =>
        log.warn("[PersonalNuke] DM setup file cleanup failed", error, undefined, { retain: true }),
      );
    }

    await replyInfoEmbed(interaction, locale, {
      titleKey: "commands.personal.nuke.success_title",
      descriptionKey: "commands.personal.nuke.success_description",
      descriptionVars: { reminders_deleted: erased.remindersDeleted },
      color: ColorCode.SUCCESS,
      flags: MessageFlags.Ephemeral,
    });
  } catch (error) {
    const context: ErrorContext = {
      userId: userData.user_id,
      errorType: "CommandExecutionError",
      metadata: { command: "personal nuke" },
    };
    await log.error("Failed to erase personal data", error as Error, context);
  }
}
