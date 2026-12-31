import type {
  ChatInputCommandInteraction,
  Client,
  ModalSubmitInteraction,
  SlashCommandSubcommandBuilder,
} from "discord.js";
import { ButtonStyle, MessageFlags, escapeMarkdown } from "discord.js";
import { lorebookRepository } from "@/modules/lorebooks/db/repositories";
import type { LorebookEntryRow } from "@/modules/lorebooks/db/types";
import { promptWithConfirmation } from "@/utils/discord/ui/confirmation";
import type { TomoriState, UserRow } from "@/types/db/schema";
import type { SelectOption } from "@/types/discord/modal";
import { configRepository, personaRepository } from "@/utils/db/repositories";
import { replyInfoEmbed } from "@/utils/discord/ui/embeds";
import { promptWithPaginatedModal, safeSelectOptionText } from "@/utils/discord/ui/modals";
import { getPresetAvatarBuffer } from "@/utils/image/avatarHelper";
import { ColorCode, log } from "@/utils/misc/logger";
import { IMPORT_LIMITS, memoryGuard, reserveImportQuota } from "@/utils/security/rateLimiter";
import { safeDownload } from "@/utils/security/safeDownload";
import { localizer } from "@/utils/text/localizer";
import { resolvePersonaCardFile } from "@/utils/persona/resolvePersonaCardFile";
import { formatTriggerList } from "@/utils/persona/importSummary";
import { isNsfwPersonaImport, replyPersonaCardError } from "@/commands/persona/import";
import { replacePersonaCharacter, type PersonaReplacementSource } from "@/utils/persona/replacePersonaCharacter";

const MODAL_CUSTOM_ID = "persona_replace_modal";
const SOURCE_SELECT_ID = "source_persona";
const PRESET_SELECT_ID = "replacement_preset";
const MAX_FILE_SIZE = IMPORT_LIMITS.MAX_PERSONA_IMPORT_SIZE_MB * 1024 * 1024;

export const configureSubcommand = (subcommand: SlashCommandSubcommandBuilder) =>
  subcommand
    .setName("replace")
    .setDescription(localizer("en-US", "commands.persona.replace.description"))
    .addAttachmentOption((option) =>
      option
        .setName("file")
        .setDescription(localizer("en-US", "commands.persona.replace.file_description"))
        .setRequired(false),
    )
    .addStringOption((option) =>
      option
        .setName("lorebook")
        .setDescription(localizer("en-US", "commands.persona.replace.lorebook_description"))
        .addChoices(
          { name: localizer("en-US", "commands.persona.replace.preserve_option"), value: "preserve" },
          { name: localizer("en-US", "commands.persona.replace.import_option"), value: "import" },
          { name: localizer("en-US", "commands.persona.replace.clear_option"), value: "clear" },
        ),
    );

export async function execute(
  _client: Client,
  interaction: ChatInputCommandInteraction,
  _userData: UserRow,
  locale: string,
): Promise<void> {
  let responseInteraction: ChatInputCommandInteraction | ModalSubmitInteraction = interaction;

  try {
    if (!interaction.guild) {
      await replyInfoEmbed(interaction, locale, {
        titleKey: "general.errors.guild_only_title",
        descriptionKey: "general.errors.guild_only_description",
        color: ColorCode.ERROR,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    if (!(interaction.memberPermissions?.has("Administrator") ?? false)) {
      await replyInfoEmbed(interaction, locale, {
        titleKey: "commands.persona.replace.no_permission_title",
        descriptionKey: "commands.persona.replace.no_permission_description",
        color: ColorCode.ERROR,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const attachment = interaction.options.getAttachment("file");
    const lorebookMode = interaction.options.getString("lorebook") ?? "preserve";
    if (!["preserve", "import", "clear"].includes(lorebookMode) || (lorebookMode === "import" && !attachment)) {
      await replyInfoEmbed(interaction, locale, {
        titleKey: "commands.persona.replace.invalid_file_title",
        descriptionKey: "commands.persona.replace.lorebook_missing_description",
        color: ColorCode.ERROR,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    if (attachment) {
      const normalizedName = attachment.name.toLowerCase();
      if (!normalizedName.endsWith(".png") && !normalizedName.endsWith(".json")) {
        await replyInfoEmbed(interaction, locale, {
          titleKey: "commands.persona.replace.invalid_file_title",
          descriptionKey: "commands.persona.replace.card_types_description",
          color: ColorCode.ERROR,
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      if (attachment.size > MAX_FILE_SIZE) {
        await replyInfoEmbed(interaction, locale, {
          titleKey: "commands.persona.import.file_too_large_title",
          descriptionKey: "commands.persona.import.file_too_large_description",
          descriptionVars: { max_size: IMPORT_LIMITS.MAX_PERSONA_IMPORT_SIZE_MB },
          color: ColorCode.ERROR,
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
    }

    const allPersonas = await personaRepository.loadAllForServer(interaction.guild.id);
    if (allPersonas.length === 0) {
      await replyInfoEmbed(interaction, locale, {
        titleKey: "general.errors.tomori_not_setup_title",
        descriptionKey: "general.errors.tomori_not_setup_description",
        color: ColorCode.ERROR,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const presets = attachment ? [] : ((await configRepository.loadPresetRowsByLocale(locale, { nsfw: false })) ?? []);
    if (!attachment && presets.length === 0) {
      await replyInfoEmbed(interaction, locale, {
        titleKey: "commands.persona.default.no_presets_title",
        descriptionKey: "commands.persona.default.no_presets_description",
        color: ColorCode.WARN,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const sourceOptions: SelectOption[] = allPersonas.flatMap((persona) =>
      persona.persona_id
        ? [
            {
              label: safeSelectOptionText(persona.persona_nickname),
              value: String(persona.persona_id),
              description: localizer(
                locale,
                persona.is_alter
                  ? "commands.persona.replace.alter_persona_description"
                  : "commands.persona.replace.main_persona_description",
              ),
            },
          ]
        : [],
    );
    const presetOptions: SelectOption[] = presets.map((preset) => ({
      label: safeSelectOptionText(preset.persona_preset_name),
      value: String(preset.persona_preset_id),
      description: safeSelectOptionText(preset.persona_preset_desc),
    }));

    const modalResult = await promptWithPaginatedModal(interaction, locale, {
      modalCustomId: MODAL_CUSTOM_ID,
      modalTitleKey: "commands.persona.replace.modal_title",
      components: [
        {
          customId: SOURCE_SELECT_ID,
          labelKey: "commands.persona.replace.source_label",
          descriptionKey: "commands.persona.replace.source_description",
          placeholder: "commands.persona.replace.source_placeholder",
          required: true,
          options: sourceOptions,
        },
        ...(!attachment
          ? [
              {
                customId: PRESET_SELECT_ID,
                labelKey: "commands.persona.replace.preset_label",
                descriptionKey: "commands.persona.replace.preset_description",
                placeholder: "commands.persona.replace.preset_placeholder",
                required: true,
                options: presetOptions,
              },
            ]
          : []),
      ],
    });
    if (modalResult.outcome !== "submit" || !modalResult.interaction) return;

    const modalInteraction = modalResult.interaction;
    responseInteraction = modalInteraction;
    await modalInteraction.deferReply({ flags: MessageFlags.Ephemeral });

    const sourcePersonaId = Number(modalResult.values?.[SOURCE_SELECT_ID]);
    const sourcePersona = allPersonas.find((persona) => persona.persona_id === sourcePersonaId);
    if (!sourcePersona?.persona_id) {
      await replyInfoEmbed(modalInteraction, locale, {
        titleKey: "commands.persona.replace.invalid_selection_title",
        descriptionKey: "commands.persona.replace.invalid_selection_description",
        color: ColorCode.ERROR,
      });
      return;
    }

    let replacementName: string;
    let replacement: PersonaReplacementSource;
    let currentPersona: TomoriState | undefined;
    const replacementSource = sourcePersona;
    const guild = interaction.guild;
    let confirmedLorebook: LorebookEntryRow[] | undefined;

    async function confirmReplacement(replacement: string, entryCount: number): Promise<boolean> {
      if (
        allPersonas.some(
          (persona) =>
            persona.persona_id !== sourcePersonaId &&
            persona.persona_nickname.trim().toLowerCase() === replacement.trim().toLowerCase(),
        )
      ) {
        await replyInfoEmbed(modalInteraction, locale, {
          titleKey: "commands.persona.name_conflict_title",
          descriptionKey: "commands.persona.name_conflict_description",
          descriptionVars: { name: replacement },
          color: ColorCode.ERROR,
        });
        return false;
      }

      const lineageId = Number(replacementSource.persona_lineage_id);
      let existingCount = 0;
      if (lorebookMode !== "preserve") {
        const book = await lorebookRepository.listScope(replacementSource.server_id, lineageId);
        if (book.status !== "fresh") {
          await replyInfoEmbed(modalInteraction, locale, {
            titleKey: "general.errors.update_failed_title",
            descriptionKey: "general.errors.update_failed_description",
            color: ColorCode.ERROR,
          });
          return false;
        }
        existingCount = book.entries.length;
        confirmedLorebook = book.entries;
      }
      const shared = allPersonas.filter((persona) => Number(persona.persona_lineage_id) === lineageId);
      const confirmation = await promptWithConfirmation(modalInteraction, locale, {
        embedTitleKey: "commands.persona.replace.confirm_title",
        embedDescriptionKey: "commands.persona.replace.confirm_description",
        embedDescriptionVars: {
          source: escapeMarkdown(replacementSource.persona_nickname),
          replacement: escapeMarkdown(replacement),
          lorebook: localizer(locale, `commands.persona.replace.lorebook_${lorebookMode}_receipt`, {
            existing: existingCount,
            count: entryCount,
          }),
          shared:
            lorebookMode === "preserve"
              ? ""
              : localizer(locale, "commands.persona.replace.shared_lorebook_warning", {
                  count: shared.length,
                  lineage: lineageId,
                }),
        },
        continueLabelKey: "commands.persona.replace.confirm_button",
        cancelLabelKey: "general.pagination.cancel",
        continueCustomId: `persona_replace_confirm_${interaction.id}`,
        cancelCustomId: `persona_replace_cancel_${interaction.id}`,
        continueStyle: ButtonStyle.Danger,
        timeout: 60_000,
      });
      if (confirmation.outcome !== "continue") return false;
      await modalInteraction.editReply({ components: [] });
      if (!confirmation.interaction?.memberPermissions?.has("Administrator")) {
        await replyInfoEmbed(modalInteraction, locale, {
          titleKey: "commands.persona.replace.no_permission_title",
          descriptionKey: "commands.persona.replace.no_permission_description",
          color: ColorCode.ERROR,
        });
        return false;
      }
      const current = (await personaRepository.loadAllForServer(guild.id)).find(
        (persona) => persona.persona_id === sourcePersonaId,
      );
      if (
        !current ||
        current.server_id !== replacementSource.server_id ||
        current.persona_nickname !== replacementSource.persona_nickname ||
        current.is_alter !== replacementSource.is_alter ||
        Number(current.persona_lineage_id) !== lineageId
      ) {
        await replyInfoEmbed(modalInteraction, locale, {
          titleKey: "commands.persona.replace.invalid_selection_title",
          descriptionKey: "commands.persona.replace.invalid_selection_description",
          color: ColorCode.ERROR,
        });
        return false;
      }
      currentPersona = current;
      return true;
    }

    if (attachment) {
      const quota = reserveImportQuota(interaction.user.id);
      if (!quota.allowed) {
        await replyInfoEmbed(modalInteraction, locale, {
          titleKey: "rate_limit.error_quota_exceeded_title",
          descriptionKey: "rate_limit.error_quota_exceeded_description",
          descriptionVars: {
            reset_time: quota.resetAt ? new Date(quota.resetAt).toLocaleString(locale) : "unknown",
          },
          color: ColorCode.ERROR,
        });
        return;
      }
      if (memoryGuard.checkMemory().status === "critical") {
        await replyInfoEmbed(modalInteraction, locale, {
          titleKey: "rate_limit.error_memory_critical_title",
          descriptionKey: "rate_limit.error_memory_critical_description",
          color: ColorCode.ERROR,
        });
        return;
      }

      const download = await safeDownload(attachment.url, {
        maxSizeMB: IMPORT_LIMITS.MAX_PERSONA_IMPORT_SIZE_MB,
        timeoutMs: 15_000,
        knownSize: attachment.size,
      });
      if (!download.success || !download.buffer) {
        await replyInfoEmbed(modalInteraction, locale, {
          titleKey: "commands.persona.import.download_failed_title",
          descriptionKey: "commands.persona.import.download_failed_description",
          color: ColorCode.ERROR,
        });
        return;
      }

      const resolved = resolvePersonaCardFile(attachment.name, download.buffer, MAX_FILE_SIZE);
      if (!resolved.ok) {
        await replyPersonaCardError(modalInteraction, locale, resolved);
        return;
      }
      replacementName = resolved.presetData.tomori_nickname;
      replacement = { kind: "card", card: resolved.presetData, avatar: resolved.avatarImageBuffer };
      if (await isNsfwPersonaImport(resolved.presetData)) {
        await replyInfoEmbed(modalInteraction, locale, {
          titleKey: "commands.persona.replace.invalid_file_title",
          descriptionKey: "commands.persona.replace.nsfw_card_description",
          color: ColorCode.ERROR,
        });
        return;
      }
      if (lorebookMode === "import" && resolved.presetData.lorebook_entries === undefined) {
        await replyInfoEmbed(modalInteraction, locale, {
          titleKey: "commands.persona.replace.invalid_file_title",
          descriptionKey: "commands.persona.replace.lorebook_missing_description",
          color: ColorCode.ERROR,
        });
        return;
      }

      if (!(await confirmReplacement(replacementName, resolved.presetData.lorebook_entries?.length ?? 0))) return;
    } else {
      const presetId = Number(modalResult.values?.[PRESET_SELECT_ID]);
      const selectedPreset = presets.find((preset) => preset.persona_preset_id === presetId);
      if (!selectedPreset || selectedPreset.is_nsfw) {
        await replyInfoEmbed(modalInteraction, locale, {
          titleKey: "commands.persona.replace.invalid_selection_title",
          descriptionKey: "commands.persona.replace.invalid_selection_description",
          color: ColorCode.ERROR,
        });
        return;
      }
      replacementName = selectedPreset.persona_preset_name;
      const replacementAvatar = await getPresetAvatarBuffer(selectedPreset);
      replacement = { kind: "preset", preset: selectedPreset, avatar: replacementAvatar };
      if (
        !replacementAvatar &&
        (selectedPreset.preset_avatar_path?.trim() || selectedPreset.preset_avatar_shared_url)
      ) {
        await replyInfoEmbed(modalInteraction, locale, {
          titleKey: "commands.persona.export.avatar_failed_title",
          descriptionKey: "commands.persona.export.avatar_failed_description",
          color: ColorCode.ERROR,
        });
        return;
      }

      if (!(await confirmReplacement(replacementName, 0))) return;
    }

    if (!currentPersona) return;
    const result = await replacePersonaCharacter({
      persona: currentPersona,
      guildId: guild.id,
      source: replacement,
      expectedLorebookEntries: confirmedLorebook,
      lorebookEntries:
        lorebookMode === "clear"
          ? []
          : replacement.kind === "card" && lorebookMode === "import"
            ? replacement.card.lorebook_entries
            : undefined,
    });
    if (!result) {
      await replyInfoEmbed(modalInteraction, locale, {
        titleKey: "general.errors.update_failed_title",
        descriptionKey: "general.errors.update_failed_description",
        color: ColorCode.ERROR,
      });
      return;
    }
    const { identitySync } = result;

    const descriptionLines = [
      localizer(locale, "commands.persona.replace.success_description", {
        source: escapeMarkdown(sourcePersona.persona_nickname),
        replacement: escapeMarkdown(replacementName),
      }),
      localizer(locale, "commands.persona.replace.identity_preserved_description"),
      localizer(locale, `commands.persona.replace.lorebook_${lorebookMode}_success`),
    ];
    if (result.skippedTriggers.length) {
      descriptionLines.push(
        localizer(locale, "commands.persona.import.summary_skipped_triggers", {
          triggers: formatTriggerList(locale, result.skippedTriggers),
        }),
      );
    }
    if (replacement.kind === "card") {
      descriptionLines.push(localizer(locale, "commands.persona.replace.file_sprites_removed_description"));
      if (replacement.avatar === null) {
        descriptionLines.push(localizer(locale, "commands.persona.replace.avatar_preserved_description"));
      }
    }
    if (identitySync && (!identitySync.nicknameUpdated || !identitySync.avatarUpdated)) {
      descriptionLines.push(localizer(locale, "commands.persona.replace.identity_sync_warning"));
    }

    await replyInfoEmbed(modalInteraction, locale, {
      titleKey: "commands.persona.replace.success_title",
      description: descriptionLines.join("\n\n"),
      color:
        identitySync && (!identitySync.nicknameUpdated || !identitySync.avatarUpdated)
          ? ColorCode.WARN
          : ColorCode.SUCCESS,
    });

    log.success(
      `Replaced character definition for persona ${sourcePersonaId} in guild ${interaction.guild.id} with ${replacement.kind} "${replacementName}" while preserving lineage ${sourcePersona.persona_lineage_id}`,
    );
  } catch (error) {
    log.error("Error executing persona replace command:", error, {
      errorType: "CommandExecutionError",
      metadata: { commandName: "persona replace" },
    });
    await replyInfoEmbed(responseInteraction, locale, {
      titleKey: "general.errors.unknown_error_title",
      descriptionKey: "general.errors.unknown_error_description",
      color: ColorCode.ERROR,
      flags: MessageFlags.Ephemeral,
    });
  }
}
