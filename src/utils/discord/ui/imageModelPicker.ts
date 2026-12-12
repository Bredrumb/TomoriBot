import { createHash } from "node:crypto";
import { ButtonStyle, ComponentType, type ComponentInContainerData } from "discord.js";
import type { OpenRouterModelScope } from "@/utils/db/repositories/LlmModelRepository";
import {
  CONFIG_ROUTE_NAMESPACE,
  CONFIG_ROUTE_VERSION,
  buildConfigRouteId,
  buildConfigRouteSegments,
} from "@/utils/discord/configPanelCatalog";
import {
  PERSONAL_CONFIG_ROUTE_NAMESPACE,
  PERSONAL_CONFIG_ROUTE_VERSION,
  buildPersonalConfigRouteId,
  buildPersonalConfigRouteSegments,
} from "@/utils/discord/personalConfigPanelCatalog";
import { buildCheckboxGroupComponent, type RawModalPayload } from "@/utils/discord/ui/configModals";
import { formatModelSelectionLabel } from "@/utils/discord/ui/modelRoutingControls";
import { safeSelectOptionText } from "@/utils/discord/ui/modals";
import { buildPaginationRow } from "@/utils/discord/ui/panel";
import type { ImageModelOption } from "@/utils/provider/usableImageModels";
import { getDiscordTextLength } from "@/utils/text/discordTextLimits";
import { localizer } from "@/utils/text/localizer";

export const IMAGE_GROUP_SIZE = 10;
export const IMAGE_PAGE_SIZE = 5 * IMAGE_GROUP_SIZE;

export interface ImageModelSummary {
  total: number;
  enabled: number;
  start?: number;
}

export function buildImageModelControls(
  kind: OpenRouterModelScope["kind"],
  locale: string,
  disabled: boolean,
  summary: ImageModelSummary,
): ComponentInContainerData[] {
  const personal = kind === "personal";
  const buildId = personal ? buildPersonalConfigRouteId : buildConfigRouteId;
  const buildSegments = personal ? buildPersonalConfigRouteSegments : buildConfigRouteSegments;
  const label = localizer(locale, "commands.config.panel.image_models_button");
  const ranges = Math.ceil(summary.total / IMAGE_PAGE_SIZE);
  if (!summary.start || ranges <= 1)
    return [
      { type: ComponentType.Separator },
      {
        type: ComponentType.TextDisplay,
        content: localizer(locale, "commands.config.panel.image_models_summary", {
          enabled: summary.enabled,
          total: summary.total,
        }),
      },
      {
        type: ComponentType.ActionRow,
        components: [
          {
            type: ComponentType.Button,
            style: ButtonStyle.Secondary,
            customId:
              ranges > 1
                ? buildId({ action: "image-models-page", locale, start: 1 })
                : buildId({ action: "image-models-open", locale, start: 0 }),
            label,
            disabled: disabled || summary.total === 0,
          },
        ],
      },
    ];
  const rangesPerPage = 10;
  const rangeCount = Math.ceil(ranges / rangesPerPage);
  const rangeIndex = Math.min(summary.start - 1, rangeCount - 1);
  const firstRange = rangeIndex * rangesPerPage;
  const controls: ComponentInContainerData[] = [
    {
      type: ComponentType.TextDisplay,
      content: localizer(locale, "general.pagination.select_page_description", {
        totalItems: summary.total,
        totalPages: ranges,
      }),
    },
  ];
  for (let first = firstRange; first < Math.min(ranges, firstRange + rangesPerPage); first += 5) {
    controls.push({
      type: ComponentType.ActionRow,
      components: Array.from({ length: Math.min(5, ranges - first) }, (_, index) => {
        const start = (first + index) * IMAGE_PAGE_SIZE;
        return {
          type: ComponentType.Button as const,
          style: ButtonStyle.Secondary as const,
          label: [start + 1, Math.min(start + IMAGE_PAGE_SIZE, summary.total)].join("-"),
          customId: buildId({ action: "image-models-open", locale, start }),
          disabled,
        };
      }),
    });
  }
  const pagination = buildPaginationRow({
    namespace: personal ? PERSONAL_CONFIG_ROUTE_NAMESPACE : CONFIG_ROUTE_NAMESPACE,
    version: personal ? PERSONAL_CONFIG_ROUTE_VERSION : CONFIG_ROUTE_VERSION,
    locale,
    rangeCount,
    rangeIndex,
    disabled,
    buildSegments: {
      page: (index) => buildSegments({ action: "image-models-page", locale, start: index + 1 }),
    },
  });
  if (pagination) controls.push(pagination);
  controls.push({
    type: ComponentType.ActionRow,
    components: [
      {
        type: ComponentType.Button,
        style: ButtonStyle.Secondary,
        label: localizer(locale, "general.pagination.cancel"),
        customId: buildId({ action: "image-models-page", locale, start: 0 }),
      },
    ],
  });
  return controls;
}

export function imageModelPageFingerprint(scope: OpenRouterModelScope, models: ImageModelOption[]): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        scope.kind,
        scope.ownerId,
        models.map((m) => [m.provider, m.modelId, m.enabled, m.name, m.purpose]),
      ]),
    )
    .digest("base64url")
    .slice(0, 8);
}

export function imageModelGroupId(nonce: string, group: number): string {
  return `image_models_${group}_${nonce}`;
}

function imageLabel(model: ImageModelOption): string {
  const provider = safeSelectOptionText(model.providerLabel, 48);
  const nai = model.kind === "image-nai" && /^nai-diffusion-(\d+(?:-\d+)?)-(curated|full)$/.exec(model.name);
  const name = nai ? `NovelAI V${nai[1].replace("-", ".")} ${nai[2] === "curated" ? "Curated" : "Full"}` : model.name;
  return formatModelSelectionLabel(safeSelectOptionText(name, 97 - getDiscordTextLength(provider)), provider, "");
}

export function buildImageModelPicker(
  scope: OpenRouterModelScope,
  locale: string,
  nonce: string,
  start: number,
  page: ImageModelOption[],
): RawModalPayload {
  const buildId = scope.kind === "personal" ? buildPersonalConfigRouteId : buildConfigRouteId;
  const components: RawModalPayload["components"] = [];
  for (let offset = 0; offset < page.length; offset += IMAGE_GROUP_SIZE) {
    const group = offset / IMAGE_GROUP_SIZE;
    components.push({
      type: 18,
      label: safeSelectOptionText(
        group === 0
          ? localizer(locale, "commands.config.panel.image_models_group")
          : localizer(locale, "commands.config.panel.image_models_continuation", { index: group }),
        45,
      ),
      description:
        group === 0
          ? safeSelectOptionText(
              localizer(
                locale,
                scope.kind === "server"
                  ? "commands.config.panel.image_models_description"
                  : "commands.personal.config.image_models_description",
              ),
            )
          : undefined,
      component: buildCheckboxGroupComponent(
        imageModelGroupId(nonce, group),
        page.slice(offset, offset + IMAGE_GROUP_SIZE),
        (model, index) => ({
          value: String(offset + index),
          label: imageLabel(model),
          description: safeSelectOptionText(model.purpose),
          default: model.enabled,
        }),
      ),
    });
  }
  return {
    custom_id: buildId({
      action: "image-models-submit",
      locale,
      nonce,
      start,
      fp: imageModelPageFingerprint(scope, page),
    }),
    title: safeSelectOptionText(localizer(locale, "commands.config.panel.image_models_button"), 45),
    components,
  };
}
