import type { ChatInputCommandInteraction } from "discord.js";
import type { CustomEndpointRow, UserRow, UserSavedProviderConfigRow } from "@/types/db/schema";
import type { SummaryEmbedOptions } from "@/types/discord/embed";
import { llmProviderRepo, personalMemoryRepository, serverScheduleRepository } from "@/utils/db/repositories";
import { formatImageModelDefault, summarizeImageModels } from "@/utils/discord/ui/imageModelPicker";
import { loadImageModelOptions, type ImageModelOption } from "@/utils/provider/usableImageModels";
import { ColorCode } from "@/utils/misc/logger";
import { getMemoryLimits } from "@/utils/misc/memoryLimits";
import { formatBooleanLocalized } from "@/utils/text/processors/formatters";
import {
  formatCustomEndpoints,
  formatNumberedList,
  formatPromptPreview,
  getPrivacyLevelLabel,
  MEMORY_TRUNCATE_LENGTH,
} from "@/utils/metrics/status/sharedFormatters";
import { formatUserSavedProviders } from "@/utils/metrics/providerStats";
import { localizer } from "@/utils/text/localizer";
import { PrivacyLevel } from "@/types/db/schema";
import { renderStatusPageDashboard } from "@/utils/metrics/status/statusPageRenderer";

const DTM_LABEL_KEYS: Record<NonNullable<UserRow["personal_dtm"]>, string> = {
  off: "commands.personal.deliberatetriggermode.off_option",
  follow: "commands.personal.deliberatetriggermode.follow_option",
  on: "commands.personal.deliberatetriggermode.on_option",
};

const TOOL_MODE_LABEL_KEYS: Record<NonNullable<UserRow["personal_deliberate_tool_mode"]>, string> = {
  off: "commands.personal.deliberatetoolmode.off_option",
  follow: "commands.personal.deliberatetoolmode.follow_option",
  on: "commands.personal.deliberatetoolmode.on_option",
};

export type PersonalStatusIdentity = Pick<
  UserRow,
  | "user_id"
  | "user_disc_id"
  | "user_nickname"
  | "language_pref"
  | "privacy_level"
  | "impersonation_prompt"
  | "personal_dtm"
  | "personal_deliberate_tool_mode"
  | "shortterm_cache_crossserver_opt_in"
  | "natural_nudge_opt_out"
  | "physical_appearance_tags"
  | "char_ref_url"
>;

export interface StatusViewerInteraction {
  user: { id: string };
  memberPermissions?: { has(permission: "ManageGuild"): boolean } | null;
}

export async function buildPersonalStatusPages(
  interaction: StatusViewerInteraction,
  userData: PersonalStatusIdentity,
  locale: string,
): Promise<SummaryEmbedOptions[]> {
  const limits = getMemoryLimits();
  let globalPersonalMemoryList: string[] = [];
  let userSavedProviderConfigs: UserSavedProviderConfigRow[] = [];
  let userCustomEndpoints: CustomEndpointRow[] = [];
  let imageModels: ImageModelOption[] = [];
  if (userData.user_id) {
    [globalPersonalMemoryList, userSavedProviderConfigs, userCustomEndpoints, imageModels] = await Promise.all([
      personalMemoryRepository
        .loadForUserLineage(userData.user_id, 0, false)
        .then((rows) => rows.map((row) => row.content)),
      llmProviderRepo.loadUserSavedProviderConfigs(userData.user_id),
      llmProviderRepo.loadCustomEndpointsForUser(userData.user_id),
      loadImageModelOptions({ kind: "personal", ownerId: userData.user_id }, true),
    ]);
  }

  const globalPersonalMemoriesValue = formatNumberedList(
    globalPersonalMemoryList,
    locale,
    MEMORY_TRUNCATE_LENGTH,
    1600,
  );
  const globalPersonalMemoriesCount = globalPersonalMemoryList.length;

  const reminderCount = await serverScheduleRepository.getUserReminderCount(interaction.user.id);
  const rawImpersonationPrompt = userData.impersonation_prompt?.trim() ?? null;
  const impersonationPromptValue = rawImpersonationPrompt
    ? formatPromptPreview(rawImpersonationPrompt, locale)
    : localizer(locale, "commands.status.field_impersonation_prompt_not_set");

  const userSavedProvidersValue = formatUserSavedProviders(userSavedProviderConfigs, locale);
  const userCustomEndpointsValue = formatCustomEndpoints(userCustomEndpoints, locale);

  const personalPage: SummaryEmbedOptions = {
    titleKey: "commands.status.personal_title",
    descriptionKey: "commands.status.personal_description",
    color: ColorCode.INFO,
    footerKey: "commands.status.export_footer_global_personal_memories",
    fields: [
      {
        nameKey: "commands.status.field_user_nickname",
        value: userData.user_nickname ?? userData.user_disc_id,
        inline: true,
      },
      {
        nameKey: "commands.status.field_language_pref",
        value: userData.language_pref,
        inline: true,
      },
      {
        nameKey: "commands.status.field_privacy",
        value: getPrivacyLevelLabel(locale, userData.privacy_level ?? PrivacyLevel.MINIMAL),
        inline: true,
      },
      {
        nameKey: "commands.status.field_impersonation_prompt",
        value: impersonationPromptValue,
        inline: false,
      },
      {
        nameKey: "commands.status.field_reminders_count",
        value: String(reminderCount),
        inline: true,
      },
      {
        nameKey: "commands.status.field_personal_dtm",
        value: localizer(locale, DTM_LABEL_KEYS[userData.personal_dtm ?? "follow"]),
        inline: true,
      },
      {
        nameKey: "commands.status.field_personal_deliberate_tool_mode",
        value: localizer(locale, TOOL_MODE_LABEL_KEYS[userData.personal_deliberate_tool_mode ?? "follow"]),
        inline: true,
      },
      {
        nameKey: "commands.status.field_crossserver_stm",
        value: formatBooleanLocalized(userData.shortterm_cache_crossserver_opt_in ?? false, locale),
        inline: true,
      },
      {
        nameKey: "commands.status.field_ping_users",
        value: formatBooleanLocalized(!userData.natural_nudge_opt_out, locale),
        inline: true,
      },
      {
        nameKey: "commands.status.field_physical_appearance_tags",
        value:
          (userData.physical_appearance_tags?.length ?? 0) > 0
            ? `${userData.physical_appearance_tags.length} tags`
            : localizer(locale, "commands.choices.none"),
        inline: true,
      },
      {
        nameKey: "commands.status.field_char_ref",
        value: formatBooleanLocalized(!!userData.char_ref_url, locale),
        inline: true,
      },
      {
        nameKey: "commands.status.field_global_personal_memories_with_count",
        nameVars: {
          current: globalPersonalMemoriesCount,
          max: limits.maxPersonalMemories,
        },
        value: globalPersonalMemoriesValue,
        inline: false,
      },
    ],
  };

  const personalProvidersPage: SummaryEmbedOptions = {
    titleKey: "commands.status.personal_page2_title",
    descriptionKey: "commands.status.personal_page2_description",
    color: ColorCode.INFO,
    fields: [
      {
        nameKey: "commands.status.field_personal_providers_with_count",
        nameVars: { count: userSavedProviderConfigs.length },
        value: userSavedProvidersValue,
        inline: false,
      },
      {
        nameKey: "commands.config.panel.image_style_default_label",
        value: formatImageModelDefault(locale, summarizeImageModels(imageModels)),
        inline: false,
      },
      {
        nameKey: "commands.status.field_personal_custom_endpoints_with_count",
        nameVars: { count: userCustomEndpoints.length },
        value: userCustomEndpointsValue,
        inline: false,
      },
    ],
  };

  return [personalPage, personalProvidersPage];
}

export async function showPersonalStatus(
  interaction: ChatInputCommandInteraction,
  userData: UserRow,
  locale: string,
): Promise<void> {
  const pages = await buildPersonalStatusPages(interaction, userData, locale);
  await renderStatusPageDashboard(
    interaction,
    locale,
    [{ id: "personal", labelKey: "commands.status.scope_choice_personal", pages }],
    "personal",
  );
}
