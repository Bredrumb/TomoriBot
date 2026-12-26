import { createHash } from "node:crypto";
import {
  ButtonStyle,
  ComponentType,
  MessageFlags,
  type ActionRowData,
  type RepliableInteraction,
  type ButtonComponentData,
  type ComponentInContainerData,
  type ContainerComponentData,
  type TextDisplayComponentData,
} from "discord.js";
import type { PanelReceipt } from "@/types/discord/panel";
import { buildInteractionRouteId } from "@/utils/discord/interactions/routeRegistry";
import { formatPanelComponentTree } from "@/utils/discord/ui/panelProse";
import { logPanelErrorReceipt } from "@/utils/discord/ui/errorNotice";
import { truncateDiscordText } from "@/utils/text/discordTextLimits";
import { DISCORD_BUTTON_LABEL_MAX } from "@/utils/discord/ui/componentsV2Limits";
import { log } from "@/utils/misc/logger";
import { localizer } from "@/utils/text/localizer";

const PANEL_ACCENT_BY_TONE = {
  success: 0x57f287,
  warning: 0xfee75c,
  error: 0xed4245,
  info: 0x65c6c5,
} as const;

export type PanelAccentTone = keyof typeof PANEL_ACCENT_BY_TONE;

export interface PaginationRouteSegments {
  page: (rangeIndex: number) => string[];
}

export function withLinePrefix(prefix: string, text: string): string {
  return text
    .split("\n")
    .map((line) => `${prefix}${line}`)
    .join("\n");
}

export function buildChannelScopeLine(
  locale: string,
  scope: { channel_disc_ids: readonly string[]; channel_scope_pending: boolean },
): string | null {
  if (scope.channel_scope_pending) return `-# ${localizer(locale, "commands.memories.channel_scope_unresolved_line")}`;
  if (scope.channel_disc_ids.length === 0) return null;
  const channels = scope.channel_disc_ids.map((id) => `<#${id}>`).join(", ");
  return `-# ${localizer(locale, "commands.memories.channel_scope_line", { channels })}`;
}

export interface BuildPanelContainerOptions {
  formatProse?: boolean;
}

export function buildPanelContainer(
  components: ComponentInContainerData[],
  accent?: number | PanelAccentTone | null,
  options?: BuildPanelContainerOptions,
): ContainerComponentData<ComponentInContainerData> {
  const accentColor = typeof accent === "string" ? PANEL_ACCENT_BY_TONE[accent] : accent;
  const shouldFormatProse = options?.formatProse ?? true;
  return {
    type: ComponentType.Container,
    ...(accentColor === null ? {} : { accentColor: accentColor ?? PANEL_ACCENT_BY_TONE.info }),
    components: shouldFormatProse ? formatPanelComponentTree(components) : components,
  };
}

export function buildOptionalThumbnailSection(
  heading: TextDisplayComponentData,
  thumbnailUrl?: string | null,
): ComponentInContainerData {
  return thumbnailUrl
    ? {
        type: ComponentType.Section,
        components: [heading],
        accessory: { type: ComponentType.Thumbnail, media: { url: thumbnailUrl } },
      }
    : heading;
}

export function buildPanelReceiptContainer(receipt: PanelReceipt): ContainerComponentData<ComponentInContainerData> {
  return buildPanelContainer(
    [
      {
        type: ComponentType.TextDisplay,
        content: `### ${receipt.heading}\n> ${receipt.detail}${receipt.metadata ? `\n-# ${receipt.metadata}` : ""}`,
      },
    ],
    receipt.tone,
  );
}

export async function editPanelReceipt(interaction: RepliableInteraction, receipt: PanelReceipt): Promise<void> {
  await interaction.editReply({
    components: [buildPanelReceiptContainer(receipt)],
    flags: MessageFlags.IsComponentsV2,
  });
  logPanelErrorReceipt(interaction, receipt, interaction.locale);
}

export async function restorePanelSelect(interaction: RepliableInteraction): Promise<void> {
  if (!("componentType" in interaction) || interaction.componentType === ComponentType.Button) return;
  const { message } = interaction;
  try {
    await interaction.webhook.editMessage(message.id, {
      components: message.components,
      allowedMentions: { parse: [] },
    });
  } catch (error) {
    const code = error instanceof Error && "code" in error ? error.code : undefined;
    log.warn("Failed to restore panel dropdown", undefined, {
      metadata: { interactionId: interaction.id, messageId: message.id, code },
    });
  }
}

// After deferUpdate(), editReply replaces the pressed panel, so refused presses must reply with a new ephemeral
// message.
export async function replyPanelReceipt(interaction: RepliableInteraction, receipt: PanelReceipt): Promise<void> {
  const payload = {
    components: [buildPanelReceiptContainer(receipt)],
    flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2,
  } as const;
  if (interaction.replied || interaction.deferred) {
    await interaction.followUp(payload);
  } else {
    await interaction.reply(payload);
    await restorePanelSelect(interaction);
  }
  logPanelErrorReceipt(interaction, receipt, interaction.locale);
}

export function buildCategoryButtonRow<TCategory extends string>(
  categories: readonly { id: TCategory; label: string; customId: string }[],
  activeCategory: TCategory,
  disabled = false,
): ActionRowData<ButtonComponentData> {
  return {
    type: ComponentType.ActionRow,
    components: categories.map((cat) => ({
      type: ComponentType.Button,
      style: cat.id === activeCategory ? ButtonStyle.Primary : ButtonStyle.Secondary,
      customId: cat.customId,
      label: truncateDiscordText(cat.label, DISCORD_BUTTON_LABEL_MAX),
      disabled,
    })),
  };
}

export interface StateControlChoice<TValue> {
  value: TValue;
  label: string;
  customId: string;
  available?: boolean;
}

export function buildStateControlRow<TValue>(
  choices: readonly StateControlChoice<TValue>[],
  selectedValue: TValue,
  writesDisabled = false,
): ActionRowData<ButtonComponentData> {
  return {
    type: ComponentType.ActionRow,
    components: choices.map((choice) => {
      const isSelected = choice.value === selectedValue;
      const isAvailable = choice.available !== false;
      return {
        type: ComponentType.Button,
        style: ButtonStyle.Secondary,
        customId: choice.customId,
        label: truncateDiscordText(choice.label, DISCORD_BUTTON_LABEL_MAX),
        disabled: writesDisabled || isSelected || !isAvailable,
      };
    }),
  };
}

export interface PaginationRowOptions {
  locale: string;
  rangeIndex: number;
  rangeCount: number;
  namespace: string;
  version: string;
  buildSegments: PaginationRouteSegments;
  disabled?: boolean;
}

function buildPaginationIndicatorId(pageRouteId: string): string {
  const digest = createHash("sha256").update(`pagination-indicator:${pageRouteId}`).digest("base64url");
  return `pagination-indicator-${digest}`;
}

export function buildPaginationRow(options: PaginationRowOptions): ActionRowData<ButtonComponentData> | null {
  if (options.rangeCount <= 1) return null;

  const rangeIndex = Math.min(Math.max(options.rangeIndex, 0), options.rangeCount - 1);
  const buildCustomId = (targetRangeIndex: number) =>
    buildInteractionRouteId(options.namespace, options.version, ...options.buildSegments.page(targetRangeIndex));
  const indicatorCustomId = buildPaginationIndicatorId(buildCustomId(rangeIndex));

  return {
    type: ComponentType.ActionRow,
    components: [
      {
        type: ComponentType.Button,
        style: ButtonStyle.Secondary,
        customId: buildCustomId(Math.max(0, rangeIndex - 1)),
        label: localizer(options.locale, "general.pagination.previous"),
        disabled: options.disabled || rangeIndex === 0,
      },
      {
        type: ComponentType.Button,
        style: ButtonStyle.Secondary,
        customId: indicatorCustomId,
        label: localizer(options.locale, "general.pagination.page_info", {
          current: rangeIndex + 1,
          total: options.rangeCount,
        }),
        disabled: true,
      },
      {
        type: ComponentType.Button,
        style: ButtonStyle.Secondary,
        customId: buildCustomId(Math.min(options.rangeCount - 1, rangeIndex + 1)),
        label: localizer(options.locale, "general.pagination.next"),
        disabled: options.disabled || rangeIndex === options.rangeCount - 1,
      },
    ],
  };
}
