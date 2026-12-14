import {
  AttachmentBuilder,
  EmbedBuilder,
  MessageFlags,
  type ChatInputCommandInteraction,
  type Client,
  type ModalSubmitInteraction,
  type SlashCommandSubcommandBuilder,
} from "discord.js";
import { configRepository, personaRepository, personaSpriteRepository } from "@/utils/db/repositories";
import { setGuildBotAvatar } from "@/utils/discord/guildIdentity";
import { invalidatePersonaSpriteCache } from "@/utils/cache/personaSpriteCache";
import { getCachedTomoriState, invalidateTomoriStateCache } from "../../utils/cache/tomoriStateCache";
import { localizer, getAllBaseTriggerWords, getBaseTriggerWords, getDefaultBotName } from "../../utils/text/localizer";
import { log, ColorCode } from "../../utils/misc/logger";
import { replyInfoEmbed, promptWithRawModal, safeSelectOptionText } from "../../utils/discord/interactionHelper";
import { type UserRow, type ErrorContext, tomoriSchema, type TomoriPresetRow } from "../../types/db/schema";
import type { SelectOption } from "../../types/discord/modal";
import { buildExportFilename } from "@/utils/discord/attachmentFilename";
import { getCachedPresetAvatar, getPresetAvatarBuffer } from "../../utils/image/avatarHelper";
import { getMemoryLimits } from "@/utils/misc/memoryLimits";
import { deletePersonaAvatarFromStorage, deletePersonaSpriteFromStorage } from "../../utils/storage/avatarStorage";
import { deleteCharRef } from "@/utils/storage/charrefStorage";
import { dedupeTriggerWords, normalizeTriggerWord, parseTriggerWordListInput } from "@/utils/text/triggerWords";
import { localizedStatusTitle } from "@/utils/discord/ui/statusTitle";
import { formatPersonaImportSummary, formatTriggerList } from "@/utils/persona/importSummary";
import { buildNoAlterTriggersRefusal, claimAlterTriggerWords } from "@/utils/persona/alterTriggerClaims";
import { presetExportDataSchema } from "@/types/preset/presetExport";

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" && error !== null && "code" in error && (error as { code?: string }).code === "23505"
  );
}

const MODAL_CUSTOM_ID = "preset_default_modal";
const PRESET_SELECT_ID = "preset_select";

type PersonaDefaultTargetType = "default" | "alter";

function normalizeForComparison(value: string): string {
  return normalizeTriggerWord(value);
}

function dedupeCaseInsensitive(values: string[]): string[] {
  return dedupeTriggerWords(values, { lowercase: false });
}

export function resolvePresetTriggerWords(preset: TomoriPresetRow, locale: string): string[] {
  const presetTriggerWords = dedupeCaseInsensitive(preset.preset_trigger_words ?? []);
  if (presetTriggerWords.length > 0) {
    return presetTriggerWords;
  }

  return dedupeCaseInsensitive(getBaseTriggerWords(locale));
}

function capitalizeTriggerFallbackName(candidate: string): string {
  const trimmed = candidate.trim();
  if (!/^[a-z][a-z0-9.'_\- ]*$/i.test(trimmed)) {
    return trimmed;
  }
  return `${trimmed.charAt(0).toUpperCase()}${trimmed.slice(1).toLowerCase()}`;
}

export function resolveAvailablePersonaName(
  defaultName: string,
  triggerWords: string[],
  takenNames: string[],
): string | null {
  const taken = new Set(takenNames.map((name) => normalizeForComparison(name)));
  const candidates = [defaultName, ...triggerWords];

  for (const [index, candidate] of candidates.entries()) {
    const trimmed = candidate.trim();
    if (trimmed.length === 0) {
      continue;
    }

    const resolvedCandidate = index === 0 ? trimmed : capitalizeTriggerFallbackName(trimmed);
    if (!taken.has(normalizeForComparison(resolvedCandidate))) {
      return resolvedCandidate;
    }
  }

  return null;
}

// Alters prefer a trigger they still answer to because the main persona usually owns the default name and `{bot}` in
// the prompt renders the chosen name.
export function resolveAlterPersonaName(
  defaultName: string,
  presetTriggerWords: string[],
  answeredTriggers: string[],
  takenNames: string[],
): string | null {
  const answered = new Set(answeredTriggers.map((trigger) => normalizeForComparison(trigger)));
  const answersTo = (candidate: string) => answered.has(normalizeForComparison(candidate));
  const preferredName = resolveAvailablePersonaName(
    answersTo(defaultName) ? defaultName : "",
    presetTriggerWords.filter(answersTo),
    takenNames,
  );
  return preferredName ?? resolveAvailablePersonaName(defaultName, presetTriggerWords, takenNames);
}

function normalizePresetLineageId(value: unknown): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === "bigint") {
    return Number(value);
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  return null;
}

export function resolvePresetLineageId(preset: TomoriPresetRow): number | null {
  return normalizePresetLineageId(preset.preset_lineage_id);
}

// Stays above addPresetDefaultOptions: check-locales reads the first `.setName()` in a command file as the
// subcommand name, so the option's `type` name must not come first.
export const configureSubcommand = (subcommand: SlashCommandSubcommandBuilder) =>
  addPresetDefaultOptions(
    subcommand.setName("default").setDescription(localizer("en-US", "commands.persona.default.description")),
  );

// Both default routes share this builder because the `/nsfw` route's option locale aliases assume identical option
// names.
export const addPresetDefaultOptions = (subcommand: SlashCommandSubcommandBuilder) =>
  subcommand
    .addStringOption((option) =>
      option
        .setName("type")
        .setDescription(localizer("en-US", "commands.persona.default.type_description"))
        .setRequired(true)
        .addChoices(
          {
            name: localizer("en-US", "commands.persona.default.type_choice_default"),
            value: "default",
          },
          {
            name: localizer("en-US", "commands.persona.default.type_choice_alter"),
            value: "alter",
          },
        ),
    )
    .addStringOption((option) =>
      option
        .setName("triggers")
        .setDescription(localizer("en-US", "commands.persona.default.triggers_description"))
        .setRequired(false),
    );

export async function execute(
  client: Client,
  interaction: ChatInputCommandInteraction,
  userData: UserRow,
  locale: string,
): Promise<void> {
  await applyPresetDefault(client, interaction, userData, locale, { nsfw: false });
}

export async function applyPresetDefault(
  _client: Client,
  interaction: ChatInputCommandInteraction,
  userData: UserRow,
  locale: string,
  options: { nsfw: boolean },
): Promise<void> {
  const commandLabel = options.nsfw ? "nsfw persona default" : "persona default";
  if (!interaction.channel) {
    await replyInfoEmbed(interaction, locale, {
      titleKey: "general.errors.channel_only_title",
      descriptionKey: "general.errors.channel_only_description",
      color: ColorCode.ERROR,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const targetType = interaction.options.getString("type", true) as PersonaDefaultTargetType;
  const additionalTriggerWords = parseTriggerWordListInput(interaction.options.getString("triggers") ?? "", {
    lowercase: false,
  });
  if (!presetExportDataSchema.shape.trigger_words.safeParse(additionalTriggerWords).success) {
    await replyInfoEmbed(interaction, locale, {
      titleKey: "general.panel_notice.invalid_heading",
      descriptionKey: "commands.persona.default.triggers_invalid",
      color: ColorCode.ERROR,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (targetType === "alter" && !interaction.guild) {
    await replyInfoEmbed(interaction, locale, {
      titleKey: "commands.persona.import.alter_dm_not_allowed_title",
      descriptionKey: "commands.persona.import.alter_dm_not_allowed_description",
      color: ColorCode.ERROR,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (interaction.guild) {
    const hasPermission = interaction.memberPermissions?.has("ManageGuild") ?? false;

    if (!hasPermission) {
      await replyInfoEmbed(interaction, locale, {
        titleKey: "commands.persona.default.no_permission_title",
        descriptionKey: "commands.persona.default.no_permission_description",
        color: ColorCode.ERROR,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
  }

  let modalSubmitInteraction: ModalSubmitInteraction | undefined;
  try {
    const serverDiscId = interaction.guild?.id ?? interaction.user.id;
    const tomoriState = await getCachedTomoriState(serverDiscId);
    if (!tomoriState) {
      await replyInfoEmbed(interaction, locale, {
        titleKey: "general.errors.tomori_not_setup_title",
        descriptionKey: "general.errors.tomori_not_setup_description",
        color: ColorCode.ERROR,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const presets = await configRepository.loadPresetRowsByLocale(locale, { nsfw: options.nsfw });

    if (!presets || presets.length === 0) {
      await replyInfoEmbed(interaction, locale, {
        titleKey: "commands.persona.default.no_presets_title",
        descriptionKey: "commands.persona.default.no_presets_description",
        color: ColorCode.WARN,
      });
      return;
    }

    const presetSelectOptions: SelectOption[] = presets.map((preset: TomoriPresetRow) => ({
      label: safeSelectOptionText(preset.persona_preset_name),
      value: safeSelectOptionText(preset.persona_preset_name),
      description: safeSelectOptionText(preset.persona_preset_desc),
    }));

    const modalResult = await promptWithRawModal(
      interaction,
      locale,
      {
        modalCustomId: MODAL_CUSTOM_ID,
        modalTitleKey: "commands.persona.default.modal_title",
        components: [
          {
            customId: PRESET_SELECT_ID,
            labelKey: "commands.persona.default.select_label",
            descriptionKey: "commands.persona.default.select_description",
            placeholder: "commands.persona.default.select_placeholder",
            required: true,
            options: presetSelectOptions,
          },
        ],
      },
      MessageFlags.Ephemeral,
    );

    if (modalResult.outcome !== "submit") {
      log.info(`Preset selection modal ${modalResult.outcome} for user ${userData.user_id}`);
      return;
    }

    // biome-ignore lint/style/noNonNullAssertion: Modal submission outcome "submit" guarantees these values exist
    modalSubmitInteraction = modalResult.interaction!;
    // biome-ignore lint/style/noNonNullAssertion: Modal submission outcome "submit" guarantees these values exist
    const selectedPresetName = modalResult.values![PRESET_SELECT_ID];

    // Resolving against the audience-filtered rows is what rejects a forged select value naming a preset
    // this route never listed.
    const selectedPreset = presets.find((preset) => preset.persona_preset_name === selectedPresetName);

    if (!selectedPreset) {
      await replyInfoEmbed(modalSubmitInteraction, locale, {
        titleKey: "general.panel_notice.invalid_heading",
        descriptionKey: "commands.persona.default.preset_not_found",
        color: ColorCode.ERROR,
      });
      return;
    }

    const presetPersonaPrompt = selectedPreset.persona_preset_desc || null;

    const presetTriggerWords = resolvePresetTriggerWords(selectedPreset, locale);
    const requestedTriggerWords = dedupeCaseInsensitive([...presetTriggerWords, ...additionalTriggerWords]);
    // A pointer reads triggers live from its preset unless it preserves identity, so extra triggers need this flag.
    const preservedNamingConfig = additionalTriggerWords.length > 0 ? selectedPreset.preset_naming_config : undefined;
    const defaultBotName = getDefaultBotName(locale);
    const resolvedLineageId = resolvePresetLineageId(selectedPreset);
    const shouldUseResolvedLineageId = resolvedLineageId !== null;

    const allPersonas = await personaRepository.loadAllForServer(serverDiscId);
    const allPersonaNames = allPersonas.map((persona) => persona.persona_nickname);
    const mainPersona = allPersonas.find((persona) => !persona.is_alter) ?? tomoriState;

    if (targetType === "default") {
      const targetPersonaId = mainPersona.persona_id ?? tomoriState.persona_id;
      if (!targetPersonaId) {
        await replyInfoEmbed(modalSubmitInteraction, locale, {
          titleKey: "general.errors.update_failed_title",
          descriptionKey: "general.errors.update_failed_description",
          color: ColorCode.ERROR,
        });
        return;
      }

      const takenNamesExcludingTarget = allPersonas
        .filter((persona) => persona.persona_id !== targetPersonaId)
        .map((persona) => persona.persona_nickname);
      const resolvedPersonaName = resolveAvailablePersonaName(
        defaultBotName,
        presetTriggerWords,
        takenNamesExcludingTarget,
      );

      if (!resolvedPersonaName) {
        await replyInfoEmbed(modalSubmitInteraction, locale, {
          titleKey: "commands.persona.name_conflict_title",
          descriptionKey: "commands.persona.name_conflict_description",
          descriptionVars: { name: defaultBotName },
          color: ColorCode.ERROR,
        });
        return;
      }

      // Captured before applyPresetPointerToPersona drops sprite rows and clears avatar/reference columns; storage delete
      // guards skip shared preset assets.
      const spritesBeforeReset = await personaSpriteRepository.listForPersona(targetPersonaId);

      const previousMainAvatarUrl = mainPersona.webhook_avatar_url ?? null;
      const previousCharRefUrl = mainPersona.char_ref_url ?? null;

      const updatedTomoriResult = await personaRepository.applyPresetPointerToPersona({
        personaId: targetPersonaId,
        nickname: resolvedPersonaName,
        preset: selectedPreset,
        personaLineageId: shouldUseResolvedLineageId ? resolvedLineageId : undefined,
        triggerWords: requestedTriggerWords,
        personaPrompt: presetPersonaPrompt,
        preservedNamingConfig,
      });

      if (!updatedTomoriResult) {
        const context: ErrorContext = {
          userId: userData.user_id,
          serverId: tomoriState.server_id,
          personaId: targetPersonaId,
          errorType: "DatabaseValidationError",
          metadata: {
            command: commandLabel,
            targetType,
            preset: selectedPreset.persona_preset_name,
            presetId: selectedPreset.persona_preset_id,
          },
        };
        await log.error(
          "Failed to update tomori after applying preset",
          new Error("PersonaRepository.applyPresetPointerToPersona returned null"),
          context,
        );

        await replyInfoEmbed(modalSubmitInteraction, locale, {
          titleKey: "general.errors.update_failed_title",
          descriptionKey: "general.errors.update_failed_description",
          color: ColorCode.ERROR,
        });
        return;
      }

      invalidateTomoriStateCache(serverDiscId);

      await Promise.all(spritesBeforeReset.map((sprite) => deletePersonaSpriteFromStorage(sprite.avatar_url)));
      invalidatePersonaSpriteCache(targetPersonaId);

      if (previousMainAvatarUrl) {
        await deletePersonaAvatarFromStorage(previousMainAvatarUrl);
      }
      if (previousCharRefUrl) {
        await deleteCharRef(previousCharRefUrl, "personas", targetPersonaId);
      }

      const isDM = !interaction.guild;
      let avatarUpdateFailed = false;
      let nicknameUpdateFailed = false;
      let presetAvatarBuffer: Buffer | null = null;

      if (!isDM) {
        try {
          if (interaction.guild?.members.me) {
            const nicknameToSet = resolvedPersonaName === defaultBotName ? null : resolvedPersonaName;
            try {
              await interaction.guild.members.me.setNickname(nicknameToSet);
              log.info(
                `Updated guild nickname for ${interaction.guild.id} after applying preset (default target)` +
                  ` to ${nicknameToSet ?? "(global default)"}`,
              );
            } catch (error) {
              nicknameUpdateFailed = true;
              log.warn(`Failed to update guild nickname after applying preset (non-fatal): ${error}`);
            }
          }

          if (interaction.guild) {
            const cachedAvatar = getCachedPresetAvatar(selectedPreset.persona_preset_id);
            if (!cachedAvatar) {
              presetAvatarBuffer = await getPresetAvatarBuffer(selectedPreset);
            }

            const avatarValue =
              cachedAvatar ??
              (presetAvatarBuffer ? `data:image/png;base64,${presetAvatarBuffer.toString("base64")}` : null);
            const response = await setGuildBotAvatar(interaction.guild.id, avatarValue);

            if (response.success) {
              const actionDescription = avatarValue
                ? `Set preset avatar for "${selectedPreset.persona_preset_name}"`
                : "Reset guild avatar to bot default";
              log.info(`${actionDescription} for guild ${interaction.guild.id} after applying preset`);
              // Stamps the applied avatar hash so the background reconciler skips redundant guild-avatar PATCHes until
              // catalog art changes.
              await personaRepository.markServerMainAvatarSynced(interaction.guild.id);
            } else {
              avatarUpdateFailed = true;
            }
          }
        } catch (avatarError) {
          avatarUpdateFailed = true;
          log.warn(`Failed to update avatar or nickname after applying preset: ${avatarError}`);
        }
      }

      const triggerSummary =
        requestedTriggerWords.length > 0 ? formatTriggerList(locale, requestedTriggerWords) : "N/A";
      const detailedSuccessDescription = localizer(locale, "commands.persona.default.success_details_description", {
        preset_name: selectedPreset.persona_preset_name,
        nickname: resolvedPersonaName,
        attribute_count: selectedPreset.preset_attribute_list.length,
        dialogue_count: selectedPreset.preset_sample_dialogues_in.length,
        trigger_word_count: requestedTriggerWords.length,
        triggers: triggerSummary,
      });

      const descriptionLines = [detailedSuccessDescription];
      if (nicknameUpdateFailed) {
        descriptionLines.push(localizer(locale, "commands.persona.import.nickname_update_failed"));
      }
      if (avatarUpdateFailed) {
        descriptionLines.push(localizer(locale, "commands.persona.import.avatar_update_failed"));
      }

      const successColor = isDM || avatarUpdateFailed || nicknameUpdateFailed ? ColorCode.WARN : ColorCode.SUCCESS;
      const successEmbed = new EmbedBuilder()
        .setTitle(localizedStatusTitle(locale, "commands.persona.default.success_title", successColor))
        .setDescription(descriptionLines.join("\n\n"))
        .setColor(successColor);

      const footerParts: string[] = [];
      if (isDM) {
        footerParts.push(localizer(locale, "commands.persona.default.avatar_update_skipped_dm"));
      } else if (avatarUpdateFailed) {
        footerParts.push(localizer(locale, "commands.persona.default.avatar_update_failed"));
      }
      footerParts.push(localizer(locale, "commands.persona.import.refresh_reminder"));
      successEmbed.setFooter({ text: footerParts.join(" • ") });

      presetAvatarBuffer = presetAvatarBuffer ?? (await getPresetAvatarBuffer(selectedPreset));
      let avatarAttachment: AttachmentBuilder | null = null;
      if (presetAvatarBuffer) {
        const avatarFilename = buildExportFilename({
          kind: "preset",
          subject: { value: resolvedPersonaName, fallback: "persona" },
          extension: "png",
        });
        avatarAttachment = new AttachmentBuilder(presetAvatarBuffer, {
          name: avatarFilename,
        });
        successEmbed.setImage(`attachment://${avatarFilename}`);
      }

      if (!interaction.channel || !("send" in interaction.channel)) {
        log.error("No channel available for persona default success message");
        await replyInfoEmbed(modalSubmitInteraction, locale, {
          titleKey: "general.errors.unknown_error_title",
          descriptionKey: "general.errors.unknown_error_description",
          color: ColorCode.ERROR,
        });
        return;
      }

      await interaction.channel.send({
        embeds: [successEmbed],
        files: avatarAttachment ? [avatarAttachment] : [],
      });

      log.success(
        `Applied preset "${selectedPreset.persona_preset_name}" to main persona for server ${tomoriState.server_id} by user ${userData.user_disc_id}`,
      );

      const confirmationColor = avatarUpdateFailed || nicknameUpdateFailed ? ColorCode.WARN : ColorCode.SUCCESS;
      await replyInfoEmbed(modalSubmitInteraction, locale, {
        titleKey: "commands.persona.default.success_title",
        descriptionKey: "commands.persona.default.success_confirmation",
        descriptionVars: { nickname: resolvedPersonaName },
        color: confirmationColor,
      });
      return;
    }

    const personaLimits = getMemoryLimits();
    if (allPersonas.length >= personaLimits.maxPersonasPerServer) {
      await replyInfoEmbed(modalSubmitInteraction, locale, {
        titleKey: "commands.persona.import.alter_limit_title",
        descriptionKey: "commands.persona.import.alter_limit_description",
        descriptionVars: {
          current: allPersonas.length,
          max: personaLimits.maxPersonasPerServer,
        },
        color: ColorCode.ERROR,
      });
      return;
    }

    // Drops triggers already claimed by existing personas so the new alter stays unambiguous, matching the loader's
    // single-owner priority.
    const { triggers: uniqueAlterTriggers, taken } = claimAlterTriggerWords(requestedTriggerWords, allPersonas, {
      nickname: mainPersona.persona_nickname,
      baseTriggerWords: getAllBaseTriggerWords(),
    });
    if (uniqueAlterTriggers.length === 0) {
      await replyInfoEmbed(modalSubmitInteraction, locale, {
        ...buildNoAlterTriggersRefusal(locale, taken, "commands.persona.import.alter_no_triggers_retry"),
        color: ColorCode.ERROR,
      });
      return;
    }

    const resolvedAlterName = resolveAlterPersonaName(
      defaultBotName,
      presetTriggerWords,
      uniqueAlterTriggers,
      allPersonaNames,
    );
    if (!resolvedAlterName) {
      await replyInfoEmbed(modalSubmitInteraction, locale, {
        titleKey: "commands.persona.name_conflict_title",
        descriptionKey: "commands.persona.name_conflict_description",
        descriptionVars: { name: defaultBotName },
        color: ColorCode.ERROR,
      });
      return;
    }

    const insertedAlterRow = await personaRepository.createPresetPointerAlterPersona({
      serverId: tomoriState.server_id,
      nickname: resolvedAlterName,
      preset: selectedPreset,
      personaLineageId: shouldUseResolvedLineageId ? resolvedLineageId : null,
      triggerWords: uniqueAlterTriggers,
      personaPrompt: presetPersonaPrompt,
      preservedNamingConfig,
    });
    invalidateTomoriStateCache(serverDiscId);

    const insertedValidation = tomoriSchema.safeParse(insertedAlterRow);
    if (!insertedValidation.success) {
      const context: ErrorContext = {
        userId: userData.user_id,
        serverId: tomoriState.server_id,
        errorType: "DatabaseValidationError",
        metadata: {
          command: commandLabel,
          targetType,
          preset: selectedPreset.persona_preset_name,
          presetId: selectedPreset.persona_preset_id,
          validationErrors: insertedValidation.error.flatten(),
        },
      };
      await log.error(
        "Failed to validate inserted alter persona after applying preset",
        new Error("Inserted alter row failed validation"),
        context,
      );

      await replyInfoEmbed(modalSubmitInteraction, locale, {
        titleKey: "general.errors.update_failed_title",
        descriptionKey: "general.errors.update_failed_description",
        color: ColorCode.ERROR,
      });
      return;
    }

    const newAlterId = insertedValidation.data.persona_id;
    if (!newAlterId) {
      await replyInfoEmbed(modalSubmitInteraction, locale, {
        titleKey: "general.errors.update_failed_title",
        descriptionKey: "general.errors.update_failed_description",
        color: ColorCode.ERROR,
      });
      return;
    }

    const successEmbed = new EmbedBuilder()
      .setTitle(localizedStatusTitle(locale, "commands.persona.import.alter_success_title", ColorCode.SUCCESS))
      .setDescription(
        formatPersonaImportSummary(locale, {
          nickname: resolvedAlterName,
          personaType: "alter",
          triggers: uniqueAlterTriggers,
          skippedTriggers: taken.map(({ trigger }) => trigger),
        }),
      )
      .setColor(ColorCode.SUCCESS);

    const presetAvatarBuffer = await getPresetAvatarBuffer(selectedPreset);
    let avatarAttachment: AttachmentBuilder | null = null;
    if (presetAvatarBuffer) {
      const avatarFilename = buildExportFilename({
        kind: "preset",
        subject: { value: resolvedAlterName, fallback: "persona" },
        extension: "png",
      });
      avatarAttachment = new AttachmentBuilder(presetAvatarBuffer, {
        name: avatarFilename,
      });
      successEmbed.setImage(`attachment://${avatarFilename}`);
    }

    const successChannel = modalSubmitInteraction.channel ?? interaction.channel;
    if (!successChannel || !("send" in successChannel)) {
      log.error("No channel available for persona default alter success message");
      await replyInfoEmbed(modalSubmitInteraction, locale, {
        titleKey: "general.errors.unknown_error_title",
        descriptionKey: "general.errors.unknown_error_description",
        color: ColorCode.ERROR,
      });
      return;
    }

    await successChannel.send({
      embeds: [successEmbed],
      files: avatarAttachment ? [avatarAttachment] : [],
    });

    // Preset-pointer alters leave webhook_avatar_url NULL and resolve shared preset art at load time so storage stays
    // deduplicated and catalog avatar updates fan out until the persona is forked.

    log.success(
      `Applied preset "${selectedPreset.persona_preset_name}" to alter persona "${resolvedAlterName}" with ${uniqueAlterTriggers.length} unique triggers for server ${tomoriState.server_id} by user ${userData.user_disc_id}`,
    );

    await replyInfoEmbed(modalSubmitInteraction, locale, {
      titleKey: "commands.persona.import.alter_success_title",
      descriptionKey: "commands.persona.import.imported_confirmation",
      descriptionVars: { nickname: resolvedAlterName },
      color: ColorCode.SUCCESS,
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      await replyInfoEmbed(modalSubmitInteraction ?? interaction, locale, {
        titleKey: "commands.persona.name_conflict_title",
        descriptionKey: "commands.persona.name_conflict_description",
        descriptionVars: { name: getDefaultBotName(locale) },
        color: ColorCode.ERROR,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    let serverIdForError: number | null = null;
    let personaIdForError: number | null = null;
    if (interaction.guild?.id) {
      const state = await getCachedTomoriState(interaction.guild.id);
      serverIdForError = state?.server_id ?? null;
      personaIdForError = state?.persona_id ?? null;
    }

    const context: ErrorContext = {
      userId: userData.user_id,
      serverId: serverIdForError,
      personaId: personaIdForError,
      errorType: "CommandExecutionError",
      metadata: {
        command: commandLabel,
        targetType,
        guildId: interaction.guild?.id ?? interaction.user.id,
        executorDiscordId: interaction.user.id,
      },
    };
    await log.error(`Error executing /${commandLabel} for user ${userData.user_disc_id}`, error as Error, context);

    await replyInfoEmbed(modalSubmitInteraction ?? interaction, locale, {
      titleKey: "general.errors.unknown_error_title",
      descriptionKey: "general.errors.unknown_error_description",
      color: ColorCode.ERROR,
      flags: MessageFlags.Ephemeral,
    });
  }
}
