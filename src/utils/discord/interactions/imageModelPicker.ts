import { loadForPanelModal } from "@/utils/discord/interactions/panelController";
import type { PanelReceipt } from "@/types/discord/panel";
import { invalidateTomoriStateCache } from "@/utils/cache/tomoriStateCache";
import { invalidateUserCache } from "@/utils/cache/userCache";
import { imageModelRepo } from "@/utils/db/repositories/ImageModelRepository";
import type { OpenRouterModelScope } from "@/utils/db/repositories/LlmModelRepository";
import type { ImageModelRoute, ImageModelPage } from "@/utils/discord/panelRouteCodec";
import type { ProvidersRouteNamespace } from "@/utils/discord/providersPanelCatalog";
import type { RawModalPayload } from "@/utils/discord/ui/configModals";
import {
  buildImageModelPicker,
  imageModelGroupId,
  imageLabel,
  IMAGE_DEFAULT_PAGE_SIZE,
  imageModelPageFingerprint,
  IMAGE_GROUP_SIZE,
  IMAGE_PAGE_SIZE,
} from "@/utils/discord/ui/imageModelPicker";
import { replyPanelReceipt } from "@/utils/discord/ui/panel";
import {
  showRoutedRawModal,
  takeRawModalCheckboxGroupValues,
  takeRawModalSelectValue,
} from "@/utils/discord/ui/modals";
import { escapeMarkdown, type ButtonInteraction } from "discord.js";
import { findProviderOption } from "@/utils/provider/providerOptionRegistry";
import { findProviderRequestDeniedError, getProviderRequestFailureCopy } from "@/utils/provider/providerUsage";
import { isTextToImageModel, loadImageModelOptions, type ImageModelOption } from "@/utils/provider/usableImageModels";
import { localizer } from "@/utils/text/localizer";
import { log } from "@/utils/misc/logger";

function staleSelection(locale: string): PanelReceipt {
  return {
    tone: "warning",
    heading: localizer(locale, "commands.config.panel.stale_heading"),
    detail: localizer(locale, "commands.config.panel.image_models_stale"),
  };
}

function modelSnapshot(model: ImageModelOption) {
  const { provider, modelId, enabled } = model;
  return {
    provider,
    modelId,
    enabled,
    isExplicitDefault: isTextToImageModel(model) ? model.isExplicitDefault === true : null,
  };
}

async function loadImageModels(
  scope: OpenRouterModelScope,
  { start, mode }: ImageModelPage,
  loaded?: ImageModelOption[],
): Promise<ImageModelOption[]> {
  const isDefault = mode === "default";
  if (start % (isDefault ? IMAGE_DEFAULT_PAGE_SIZE : IMAGE_PAGE_SIZE) !== 0) return [];
  const models = loaded ?? (await loadImageModelOptions(scope, isDefault));
  return isDefault ? models.filter((model) => model.enabled && isTextToImageModel(model)) : models;
}

export async function openImageModelPicker(
  interaction: ButtonInteraction,
  route: Extract<ImageModelRoute, { action: "image-models-open" }>,
  scope: OpenRouterModelScope,
  nonce: string,
  showModal: (interaction: ButtonInteraction, modal: RawModalPayload) => Promise<void> = showRoutedRawModal,
  providers?: { namespace: ProvidersRouteNamespace; models: ImageModelOption[] },
): Promise<void> {
  const models = await loadForPanelModal(interaction, () => loadImageModels(scope, route, providers?.models));
  if (route.start >= models.length) {
    await replyPanelReceipt(interaction, staleSelection(route.locale));
    return;
  }
  await showModal(interaction, buildImageModelPicker(providers?.namespace ?? scope.kind, scope, route, nonce, models));
}

export async function saveImageModelPicker(
  interactionId: string,
  route: Extract<ImageModelRoute, { action: "image-models-submit" }>,
  scope: OpenRouterModelScope,
  discordId: string,
  takeValues = takeRawModalCheckboxGroupValues,
  takeValue = takeRawModalSelectValue,
  loaded?: ImageModelOption[],
): Promise<PanelReceipt> {
  const { locale, start, fp, nonce, mode } = route;
  const catalog = loaded ?? (await loadImageModelOptions(scope));
  const models = await loadImageModels(scope, route, catalog);
  const isDefault = mode === "default";
  const page = models.slice(start, start + (isDefault ? IMAGE_DEFAULT_PAGE_SIZE : IMAGE_PAGE_SIZE));
  const currentFp = isDefault
    ? imageModelPageFingerprint(scope, models, start)
    : imageModelPageFingerprint(scope, page);
  if (!page.length || fp !== currentFp) return staleSelection(locale);
  const selected = new Set<number>();
  let unchanged: boolean;
  if (isDefault) {
    const value = takeValue(interactionId, imageModelGroupId(nonce, 0));
    if (value === "auto") {
      unchanged = false;
    } else {
      const index = Number(value);
      if (!Number.isSafeInteger(index) || String(index) !== value || !page[index]) return staleSelection(locale);
      selected.add(index);
      unchanged = page[index].isExplicitDefault === true;
    }
  } else {
    for (let offset = 0; offset < page.length; offset += IMAGE_GROUP_SIZE) {
      const values = takeValues(interactionId, imageModelGroupId(nonce, offset / IMAGE_GROUP_SIZE));
      if (!values) return staleSelection(locale);
      for (const value of values) {
        const index = Number(value);
        if (
          !Number.isSafeInteger(index) ||
          String(index) !== value ||
          index < offset ||
          index >= offset + IMAGE_GROUP_SIZE ||
          index >= page.length ||
          selected.has(index)
        )
          return staleSelection(locale);
        selected.add(index);
      }
    }
    unchanged = page.every((model, index) => model.enabled === selected.has(index));
  }
  if (unchanged) {
    return {
      tone: "info",
      heading: localizer(locale, "commands.config.panel.no_changes_heading"),
      detail: localizer(locale, "commands.config.panel.state_no_changes_detail"),
    };
  }
  const enabled = page.filter((_, index) => selected.has(index));
  try {
    for (const model of enabled) {
      if (!isDefault && model.enabled) continue;
      const option = findProviderOption(model.provider);
      if (
        option?.selection.validateModel &&
        !(await option.selection.validateModel({
          scope,
          capability: "image",
          modelCodename: model.name,
        }))
      )
        return staleSelection(locale);
    }
    if (isDefault) {
      const model = enabled[0];
      const saved = await imageModelRepo.setDefault(
        scope,
        model ? { provider: model.provider, modelId: model.modelId } : null,
        catalog.filter(isTextToImageModel).map(modelSnapshot),
      );
      if (!saved) return staleSelection(locale);
    } else if (!(await imageModelRepo.setEnabled(scope, enabled, page.map(modelSnapshot))))
      return staleSelection(locale);
  } catch (error) {
    const denied = findProviderRequestDeniedError(error);
    if (denied) {
      const copy = getProviderRequestFailureCopy(denied, locale);
      return { tone: "error", heading: localizer(locale, copy.titleKey), detail: copy.description };
    }
    log.error("Could not save usable image models", error as Error, {
      metadata: { scope: scope.kind, ownerId: scope.ownerId },
    });
    return {
      tone: "error",
      heading: localizer(locale, "commands.config.panel.write_failed_heading"),
      detail: localizer(locale, "commands.config.panel.write_failed_detail"),
    };
  }
  if (scope.kind === "server") invalidateTomoriStateCache(discordId);
  else invalidateUserCache(discordId);
  if (isDefault) {
    return {
      tone: "success",
      heading: localizer(locale, "commands.config.panel.image_default_updated"),
      detail: enabled[0]
        ? localizer(locale, "commands.config.panel.image_default_saved", {
            model: escapeMarkdown(imageLabel(enabled[0])),
          })
        : localizer(locale, "commands.config.panel.image_default_auto_description"),
    };
  }
  return {
    tone: "success",
    heading: localizer(locale, "commands.config.panel.image_models_updated"),
    detail: localizer(locale, "commands.config.panel.image_models_saved", { count: selected.size }),
  };
}
