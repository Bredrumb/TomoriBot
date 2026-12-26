import { createHash } from "node:crypto";
import { ButtonStyle, ComponentType, escapeMarkdown, type ComponentInContainerData } from "discord.js";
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
import type { ImageModelRoute, ImageModelPage } from "@/utils/discord/panelRouteCodec";
import {
  buildProvidersRouteId,
  buildProvidersRouteSegments,
  PROVIDERS_ROUTE_VERSION,
  type ProvidersRouteNamespace,
} from "@/utils/discord/providersPanelCatalog";
import { DISCORD_RADIO_GROUP_OPTIONS_MAX } from "@/utils/discord/ui/componentsV2Limits";
import { buildCheckboxGroupComponent, type RawModalPayload } from "@/utils/discord/ui/configModals";
import { formatModelSelectionLabel } from "@/utils/discord/ui/modelRoutingControls";
import { safeSelectOptionText } from "@/utils/discord/ui/modals";
import { buildPaginationRow } from "@/utils/discord/ui/panel";
import { isTextToImageModel, type ImageModelOption } from "@/utils/provider/usableImageModels";
import { getDiscordTextLength } from "@/utils/text/discordTextLimits";
import { localizer } from "@/utils/text/localizer";

export const IMAGE_GROUP_SIZE = 10;
export const IMAGE_PAGE_SIZE = 5 * IMAGE_GROUP_SIZE;

export const IMAGE_DEFAULT_PAGE_SIZE = DISCORD_RADIO_GROUP_OPTIONS_MAX - 1;

export interface ImageModelSummary {
  total: number;
  enabled: number;
  eligible: number;
  current?: ImageModelOption;
  page?: ImageModelPage;
}

export function summarizeImageModels(models: ImageModelOption[]): ImageModelSummary {
  const enabled = models.filter((model) => model.enabled);
  const eligible = enabled.filter(isTextToImageModel);
  return {
    total: models.length,
    enabled: enabled.length,
    eligible: eligible.length,
    current: eligible.find((model) => model.isDefault),
  };
}

type ImageModelPanel = OpenRouterModelScope["kind"] | ProvidersRouteNamespace;

function imageModelRoutes(panel: ImageModelPanel): {
  namespace: string;
  version: string;
  buildId(route: ImageModelRoute): string;
  buildSegments(route: ImageModelRoute): string[];
} {
  if (panel === "server")
    return {
      namespace: CONFIG_ROUTE_NAMESPACE,
      version: CONFIG_ROUTE_VERSION,
      buildId: buildConfigRouteId,
      buildSegments: buildConfigRouteSegments,
    };
  if (panel === "personal")
    return {
      namespace: PERSONAL_CONFIG_ROUTE_NAMESPACE,
      version: PERSONAL_CONFIG_ROUTE_VERSION,
      buildId: buildPersonalConfigRouteId,
      buildSegments: buildPersonalConfigRouteSegments,
    };
  return {
    namespace: panel,
    version: PROVIDERS_ROUTE_VERSION,
    buildId: (route: ImageModelRoute) => buildProvidersRouteId(panel, route),
    buildSegments: buildProvidersRouteSegments,
  };
}

export function formatImageModelDefault(locale: string, summary: ImageModelSummary): string {
  return localizer(
    locale,
    summary.current && !summary.current.isExplicitDefault
      ? "commands.config.panel.image_default_auto_summary"
      : "commands.config.panel.image_default_summary",
    {
      model: summary.current
        ? escapeMarkdown(imageLabel(summary.current))
        : localizer(locale, "commands.config.panel.none_label"),
    },
  );
}

export function buildImageModelControls(
  panel: ImageModelPanel,
  locale: string,
  disabled: boolean,
  summary: ImageModelSummary,
): ComponentInContainerData[] {
  const { buildId } = imageModelRoutes(panel);
  const info = localizer(locale, "commands.config.panel.image_models_summary", {
    enabled: summary.enabled,
    total: summary.total,
  });
  const current = formatImageModelDefault(locale, summary);
  return [
    { type: ComponentType.Separator },
    { type: ComponentType.TextDisplay, content: [info, current].join("\n") },
    {
      type: ComponentType.ActionRow,
      components: [
        {
          type: ComponentType.Button,
          style: ButtonStyle.Secondary,
          customId:
            summary.total > IMAGE_PAGE_SIZE
              ? buildId({ action: "image-models-page", locale, start: 1 })
              : buildId({ action: "image-models-open", locale, start: 0 }),
          label: localizer(locale, "commands.config.panel.image_models_button"),
          disabled: disabled || summary.total === 0,
        },
        {
          type: ComponentType.Button,
          style: ButtonStyle.Secondary,
          customId:
            summary.eligible > IMAGE_DEFAULT_PAGE_SIZE
              ? buildId({ action: "image-models-page", locale, start: 1, mode: "default" })
              : buildId({ action: "image-models-open", locale, start: 0, mode: "default" }),
          label: localizer(locale, "commands.config.panel.image_default_button"),
          disabled: disabled || summary.eligible === 0,
        },
      ],
    },
  ];
}

export function buildImageModelRanges(
  panel: ImageModelPanel,
  locale: string,
  disabled: boolean,
  summary: ImageModelSummary,
): ComponentInContainerData[] | null {
  if (!summary.page?.start) return null;
  const { start, mode } = summary.page;
  const total = mode === "default" ? summary.eligible : summary.total;
  const pageSize = mode === "default" ? IMAGE_DEFAULT_PAGE_SIZE : IMAGE_PAGE_SIZE;
  const ranges = Math.ceil(total / pageSize);
  if (ranges <= 1) return null;
  const { buildId, buildSegments, namespace, version } = imageModelRoutes(panel);
  const rangesPerPage = 10;
  const rangeCount = Math.ceil(ranges / rangesPerPage);
  const rangeIndex = Math.min(start - 1, rangeCount - 1);
  const firstRange = rangeIndex * rangesPerPage;
  const controls: ComponentInContainerData[] = [
    {
      type: ComponentType.TextDisplay,
      content: localizer(locale, "general.pagination.select_page_description", {
        totalItems: total,
        totalPages: ranges,
      }),
    },
  ];
  for (let first = firstRange; first < Math.min(ranges, firstRange + rangesPerPage); first += 5) {
    controls.push({
      type: ComponentType.ActionRow,
      components: Array.from({ length: Math.min(5, ranges - first) }, (_, index) => {
        const offset = (first + index) * pageSize;
        return {
          type: ComponentType.Button as const,
          style: ButtonStyle.Secondary as const,
          label: [offset + 1, Math.min(offset + pageSize, total)].join("-"),
          customId: buildId({ action: "image-models-open", locale, start: offset, mode }),
          disabled,
        };
      }),
    });
  }
  const pagination = buildPaginationRow({
    namespace,
    version,
    locale,
    rangeCount,
    rangeIndex,
    disabled,
    buildSegments: {
      page: (index) => buildSegments({ action: "image-models-page", locale, start: index + 1, mode }),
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

export function imageModelPageFingerprint(
  scope: OpenRouterModelScope,
  models: ImageModelOption[],
  defaultStart?: number,
): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        scope.kind,
        scope.ownerId,
        models.map((m) => [m.provider, m.modelId, m.enabled, m.name, m.purpose, Boolean(m.isExplicitDefault)]),
        ...(defaultStart === undefined ? [] : [defaultStart, models.map((m) => Boolean(m.isDefault))]),
      ]),
    )
    .digest("base64url")
    .slice(0, 8);
}

export function imageModelGroupId(nonce: string, group: number): string {
  return `image_models_${group}_${nonce}`;
}

export function imageLabel(model: ImageModelOption): string {
  const provider = safeSelectOptionText(model.providerLabel, 48);
  const nai = model.kind === "image-nai" && /^nai-diffusion-(\d+(?:-\d+)?)-(curated|full)$/.exec(model.name);
  const name = nai ? `NovelAI V${nai[1].replace("-", ".")} ${nai[2] === "curated" ? "Curated" : "Full"}` : model.name;
  return formatModelSelectionLabel(safeSelectOptionText(name, 97 - getDiscordTextLength(provider)), provider, "");
}

export function buildImageModelPicker(
  panel: ImageModelPanel,
  scope: OpenRouterModelScope,
  route: Extract<ImageModelRoute, { action: "image-models-open" }>,
  nonce: string,
  models: ImageModelOption[],
): RawModalPayload {
  const { start, locale, mode } = route;
  const { buildId } = imageModelRoutes(panel);
  const isDefault = mode === "default";
  const page = models.slice(start, start + (isDefault ? IMAGE_DEFAULT_PAGE_SIZE : IMAGE_PAGE_SIZE));
  const customId = buildId({
    action: "image-models-submit",
    locale,
    nonce,
    start,
    mode,
    fp: isDefault ? imageModelPageFingerprint(scope, models, start) : imageModelPageFingerprint(scope, page),
  });
  if (isDefault) {
    return {
      custom_id: customId,
      title: safeSelectOptionText(localizer(locale, "commands.config.panel.image_default_button"), 45),
      components: [
        {
          type: 18,
          label: safeSelectOptionText(localizer(locale, "commands.config.panel.image_default_group"), 45),
          component: {
            type: 21,
            custom_id: imageModelGroupId(nonce, 0),
            required: true,
            options: [
              {
                value: "auto",
                label: safeSelectOptionText(localizer(locale, "commands.config.panel.image_default_auto")),
                description: safeSelectOptionText(
                  localizer(locale, "commands.config.panel.image_default_auto_description"),
                ),
                default: !models.some((model) => model.isExplicitDefault),
              },
              ...page.map((model, index) => ({
                value: String(index),
                label: imageLabel(model),
                description: safeSelectOptionText(model.purpose),
                default: model.isExplicitDefault === true,
              })),
            ],
          },
        },
      ],
    };
  }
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
    custom_id: customId,
    title: safeSelectOptionText(localizer(locale, "commands.config.panel.image_models_button"), 45),
    components,
  };
}
