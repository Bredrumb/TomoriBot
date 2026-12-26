import {
  ComponentType,
  escapeMarkdown,
  MessageFlags,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type InteractionEditReplyOptions,
  type ModalSubmitInteraction,
} from "discord.js";
import type { TomoriState } from "@/types/db/schema";
import { getInteractionImageError } from "@/utils/conditioning/conditioningEmbed";
import { replyInfoEmbed } from "@/utils/discord/ui/embeds";
import {
  conditioningMemoryRepository,
  type ConditioningGroup,
} from "@/utils/db/repositories/ConditioningMemoryRepository";
import { minimalNoticeRefRepository } from "@/utils/db/repositories/MinimalNoticeRefRepository";
import { buildTextDisplayModal } from "@/utils/discord/textDisplayModal";
import { resolveUserLocale } from "@/utils/discord/interactionLocale";
import { personaRepository } from "@/utils/db/repositories";
import type { GlobalInteractionRoute, GlobalRoutableInteraction } from "@/utils/discord/interactions/routeRegistry";
import { validateAndFallbackPanelPayload } from "@/utils/discord/interactions/panelController";
import { createNonce } from "@/utils/discord/panelRouteTokens";
import {
  CONDITIONING_MODAL_CAPACITY,
  CONDITIONING_ROUTE_NAMESPACE,
  CONDITIONING_ROUTE_VERSION,
  computeConditioningAggregateFingerprint,
  parseConditioningPanelRoute,
  type ConditioningAggregateEntry,
} from "@/utils/discord/conditioningPanelCatalog";
import { buildConditioningCheckboxGroupId, buildConditioningRemoveModal } from "@/utils/discord/ui/conditioningPanel";
import { logDiscordErrorNotice } from "@/utils/discord/ui/errorNotice";
import { showRoutedRawModal, takeRawModalCheckboxGroupValues } from "@/utils/discord/ui/modals";
import { buildPanelContainer, replyPanelReceipt } from "@/utils/discord/ui/panel";
import { createStandardEmbed } from "@/utils/discord/embedHelper";
import { ColorCode } from "@/utils/misc/logger";
import { localizer } from "@/utils/text/localizer";

const CONFIG_CONDITIONING_CHECKBOX_GROUP_SIZE = 10;

interface ConditioningScope {
  guildId: string;
  entries: ConditioningAggregateEntry[];
}

export interface ConditioningRouteDependencies {
  resolveScope(interaction: GlobalRoutableInteraction | ChatInputCommandInteraction): Promise<ConditioningScope | null>;
  deleteGroups(
    serverId: number,
    personaLineageId: number,
    groups: Array<Pick<ConditioningGroup, "conditioningType" | "actionKey" | "reasonNormalized">>,
  ): Promise<number>;
  showRemoveModal(
    interaction: ButtonInteraction,
    locale: string,
    page: number,
    fp: string,
    nonce: string,
    entries: readonly ConditioningAggregateEntry[],
  ): Promise<void>;
  takeCheckboxValues(interactionId: string, fieldId: string): string[] | undefined;
  createNonce(): string;
}

function isAuthorized(interaction: GlobalRoutableInteraction): boolean {
  return Boolean(interaction.guildId && (interaction.memberPermissions?.has("ManageGuild") ?? false));
}

function terminalPayload(locale: string, key: string): InteractionEditReplyOptions {
  return validateAndFallbackPanelPayload(
    {
      components: [
        buildPanelContainer([
          {
            type: ComponentType.TextDisplay,
            content: localizer(locale, key),
          },
        ]),
      ],
      flags: MessageFlags.IsComponentsV2,
    },
    locale,
  );
}

export async function loadConditioningManageEntriesWithPersonas(
  personas: TomoriState[],
): Promise<ConditioningAggregateEntry[]> {
  const personaEntries = await Promise.all(
    personas.map(async (persona) => {
      const groups = await conditioningMemoryRepository.loadGroupsForPersona(
        persona.server_id,
        persona.persona_lineage_id ?? 0,
      );
      return groups.map(
        (group): ConditioningAggregateEntry => ({
          ...group,
          serverId: persona.server_id,
          personaName: persona.persona_nickname,
          personaLineageId: persona.persona_lineage_id ?? 0,
        }),
      );
    }),
  );

  return personaEntries
    .flat()
    .filter((entry) => entry.reasonText.trim().length > 0)
    .sort((a, b) => {
      const timeDiff = b.updatedAt.getTime() - a.updatedAt.getTime();
      if (timeDiff !== 0) return timeDiff;
      return a.personaName.localeCompare(b.personaName);
    });
}

async function defaultResolveScope(
  interaction: GlobalRoutableInteraction | ChatInputCommandInteraction,
): Promise<ConditioningScope | null> {
  const guildId = interaction.guildId;
  if (!guildId) return null;

  const personas = await personaRepository.loadAllForServer(guildId);
  if (personas.length === 0) return null;

  const entries = await loadConditioningManageEntriesWithPersonas(personas);
  return { guildId, entries };
}

async function editResult(
  interaction: ModalSubmitInteraction,
  locale: string,
  titleKey: string,
  descriptionKey: string,
  descriptionVars?: Record<string, string>,
): Promise<void> {
  const color = titleKey.includes("success")
    ? ColorCode.SUCCESS
    : titleKey.includes("write_failed")
      ? ColorCode.ERROR
      : ColorCode.INFO;
  const options = { titleKey, descriptionKey, descriptionVars, color };
  await interaction.editReply({ embeds: [createStandardEmbed(locale, options)], components: [] });
  logDiscordErrorNotice(locale, options, { interactionId: interaction.id });
}

export function createConditioningInteractionRoute(
  overrides: Partial<ConditioningRouteDependencies> = {},
): GlobalInteractionRoute {
  const dependencies: ConditioningRouteDependencies = {
    resolveScope: defaultResolveScope,
    deleteGroups: (serverId, personaLineageId, groups) =>
      conditioningMemoryRepository.deleteGroupsForPersona(serverId, personaLineageId, groups),
    showRemoveModal: (interaction, locale, page, fp, nonce, entries) =>
      showRoutedRawModal(interaction, buildConditioningRemoveModal(locale, page, fp, nonce, entries)),
    takeCheckboxValues: takeRawModalCheckboxGroupValues,
    createNonce,
    ...overrides,
  };

  return {
    namespace: CONDITIONING_ROUTE_NAMESPACE,
    version: CONDITIONING_ROUTE_VERSION,
    async execute(_client, interaction, parsed): Promise<void> {
      const route = parseConditioningPanelRoute(parsed);
      if (!route) throw new Error(`Malformed conditioning panel route: ${interaction.customId}`);

      const expectsModal = route.action === "remove-submit";
      if (expectsModal && !interaction.isModalSubmit()) {
        throw new Error("Conditioning remove-submit route requires a modal submission");
      }
      if (!expectsModal && !interaction.isButton()) {
        throw new Error(`Conditioning ${route.action} route requires a button interaction`);
      }

      if (route.action === "image-error" && interaction.isButton()) {
        const locale = await resolveUserLocale(interaction);
        const error = getInteractionImageError(interaction.message.id);
        await replyInfoEmbed(interaction, locale, {
          titleKey: "commands.conditioning.shared.image_error_button",
          color: ColorCode.ERROR,
          ...(error ?? { descriptionKey: "commands.conditioning.shared.image_error_expired" }),
        });
        return;
      }

      if (route.action === "reason" && interaction.isButton()) {
        const id = interaction.message.id;
        const [locale, records] = await Promise.all([
          resolveUserLocale(interaction),
          minimalNoticeRefRepository.resolveByMessageIds([id]),
        ]);
        const ref = records.get(id);
        const reason =
          ref?.ref_kind === "generation"
            ? ref.generation_source.interactionReason
            : ref?.ref_kind === "interaction_reason" && ref.notice_body;
        await interaction.showModal(
          buildTextDisplayModal({
            customId: "conditioning_reason_modal",
            title: localizer(locale, "commands.conditioning.shared.reason_button"),
            content: reason
              ? escapeMarkdown(reason)
              : localizer(locale, "commands.conditioning.shared.reason_unavailable"),
          }),
        );
        return;
      }

      if (route.action === "stand-in" && interaction.isButton()) {
        const locale = await resolveUserLocale(interaction);
        const lines = [localizer(locale, "commands.conditioning.shared.stand_in_description")];
        if (route.subject !== "persona")
          lines.push(localizer(locale, "commands.conditioning.shared.user_appearance_hint"));
        if (route.subject !== "user")
          lines.push(localizer(locale, "commands.conditioning.shared.persona_appearance_hint"));
        await interaction.showModal(
          buildTextDisplayModal({
            customId: "conditioning_stand_in_modal",
            title: localizer(locale, "commands.conditioning.shared.stand_in_button"),
            content: lines.join("\n- "),
          }),
        );
        return;
      }

      if (route.action === "page") {
        if (!isAuthorized(interaction)) {
          await replyPanelReceipt(interaction, {
            tone: "error",
            heading: localizer(route.locale, "general.errors.permission_denied_title"),
            detail: localizer(route.locale, "general.errors.permission_denied_description"),
          });
          return;
        }

        const scope = await dependencies.resolveScope(interaction);
        if (!scope) {
          await replyPanelReceipt(interaction, {
            tone: "error",
            heading: localizer(route.locale, "general.errors.tomori_not_setup_title"),
            detail: localizer(route.locale, "general.errors.tomori_not_setup_description"),
          });
          return;
        }

        const startIndex = route.page * CONDITIONING_MODAL_CAPACITY;
        const pageEntries = scope.entries.slice(startIndex, startIndex + CONDITIONING_MODAL_CAPACITY);
        if (pageEntries.length === 0) {
          await replyPanelReceipt(interaction, {
            tone: "info",
            heading: localizer(route.locale, "commands.conditioning.remove.empty_title"),
            detail: localizer(route.locale, "commands.conditioning.remove.empty_description"),
          });
          return;
        }

        const fp = computeConditioningAggregateFingerprint(pageEntries, route.page);
        const nonce = dependencies.createNonce();
        await dependencies.showRemoveModal(
          interaction as ButtonInteraction,
          route.locale,
          route.page,
          fp,
          nonce,
          pageEntries,
        );
        return;
      }

      if (route.action === "remove-submit") {
        const modal = interaction as ModalSubmitInteraction;
        await modal.deferReply({ flags: MessageFlags.Ephemeral });

        if (!isAuthorized(interaction)) {
          dependencies.takeCheckboxValues(modal.id, buildConditioningCheckboxGroupId(0, route.nonce));
          await interaction.editReply(terminalPayload(route.locale, "general.errors.permission_denied_description"));
          return;
        }

        const initialScope = await dependencies.resolveScope(interaction);
        if (!initialScope) {
          dependencies.takeCheckboxValues(modal.id, buildConditioningCheckboxGroupId(0, route.nonce));
          await interaction.editReply(terminalPayload(route.locale, "general.errors.tomori_not_setup_description"));
          return;
        }
        const scope = initialScope;
        const startIndex = route.page * CONDITIONING_MODAL_CAPACITY;
        const pageEntries = scope.entries.slice(startIndex, startIndex + CONDITIONING_MODAL_CAPACITY);
        const currentFp = computeConditioningAggregateFingerprint(pageEntries, route.page);

        const groupCount = Math.max(1, Math.ceil(pageEntries.length / CONFIG_CONDITIONING_CHECKBOX_GROUP_SIZE));

        if (currentFp !== route.fp) {
          for (let groupIndex = 0; groupIndex < groupCount; groupIndex++) {
            dependencies.takeCheckboxValues(modal.id, buildConditioningCheckboxGroupId(groupIndex, route.nonce));
          }
          await editResult(
            modal,
            route.locale,
            "commands.conditioning.panel.stale_heading",
            "commands.conditioning.panel.stale_detail",
          );
          return;
        }

        const checked = new Set<number>();
        let hasCheckboxEvidence = false;

        for (let groupIndex = 0; groupIndex < groupCount; groupIndex++) {
          const values = dependencies.takeCheckboxValues(
            modal.id,
            buildConditioningCheckboxGroupId(groupIndex, route.nonce),
          );
          if (values === undefined) continue;
          hasCheckboxEvidence = true;
          for (const value of values) {
            const parsed = Number.parseInt(value, 10);
            if (Number.isInteger(parsed)) checked.add(parsed);
          }
        }

        if (!hasCheckboxEvidence) {
          await editResult(
            modal,
            route.locale,
            "commands.conditioning.panel.stale_heading",
            "commands.conditioning.panel.stale_detail",
          );
          return;
        }

        const uncheckedEntries = pageEntries.filter((_, index) => !checked.has(index));
        if (uncheckedEntries.length === 0) {
          await editResult(
            modal,
            route.locale,
            "commands.conditioning.panel.no_changes_heading",
            "commands.conditioning.panel.no_changes_detail",
          );
          return;
        }

        const byLineage = new Map<
          string,
          {
            serverId: number;
            personaLineageId: number;
            groups: Array<Pick<ConditioningGroup, "conditioningType" | "actionKey" | "reasonNormalized">>;
          }
        >();

        for (const entry of uncheckedEntries) {
          const key = `${entry.serverId}:${entry.personaLineageId}`;
          let item = byLineage.get(key);
          if (!item) {
            item = {
              serverId: entry.serverId,
              personaLineageId: entry.personaLineageId,
              groups: [],
            };
            byLineage.set(key, item);
          }
          item.groups.push({
            conditioningType: entry.conditioningType,
            actionKey: entry.actionKey,
            reasonNormalized: entry.reasonNormalized,
          });
        }

        let totalDeleted = 0;
        for (const item of byLineage.values()) {
          const count = await dependencies.deleteGroups(item.serverId, item.personaLineageId, item.groups);
          totalDeleted += count;
        }

        if (totalDeleted === 0) {
          await editResult(
            modal,
            route.locale,
            "commands.conditioning.panel.write_failed_heading",
            "commands.conditioning.panel.write_failed_detail",
          );
        } else {
          await editResult(
            modal,
            route.locale,
            "commands.conditioning.panel.success_heading",
            "commands.conditioning.panel.success_detail",
            { count: String(uncheckedEntries.length) },
          );
        }
        return;
      }
    },
  };
}

export const conditioningInteractionRoute = createConditioningInteractionRoute();
