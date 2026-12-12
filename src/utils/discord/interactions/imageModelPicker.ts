import type { PanelReceipt } from "@/types/discord/panel";
import { invalidateTomoriStateCache } from "@/utils/cache/tomoriStateCache";
import { invalidateUserCache } from "@/utils/cache/userCache";
import { imageModelRepo } from "@/utils/db/repositories/ImageModelRepository";
import type { OpenRouterModelScope } from "@/utils/db/repositories/LlmModelRepository";
import type { ConfigPanelRoute } from "@/utils/discord/configPanelCatalog";
import type { RawModalPayload } from "@/utils/discord/ui/configModals";
import {
  buildImageModelPicker,
  imageModelGroupId,
  imageModelPageFingerprint,
  IMAGE_GROUP_SIZE,
  IMAGE_PAGE_SIZE,
} from "@/utils/discord/ui/imageModelPicker";
import { replyPanelReceipt } from "@/utils/discord/ui/panel";
import { showRoutedRawModal, takeRawModalCheckboxGroupValues } from "@/utils/discord/ui/modals";
import type { ButtonInteraction } from "discord.js";
import { findProviderOption } from "@/utils/provider/providerOptionRegistry";
import { findProviderRequestDeniedError, getProviderRequestFailureCopy } from "@/utils/provider/providerUsage";
import { loadImageModelOptions } from "@/utils/provider/usableImageModels";
import { localizer } from "@/utils/text/localizer";
import { log } from "@/utils/misc/logger";

function staleSelection(locale: string): PanelReceipt {
  return {
    tone: "warning",
    heading: localizer(locale, "commands.config.panel.stale_heading"),
    detail: localizer(locale, "commands.config.panel.image_models_stale"),
  };
}

async function loadImageModelPage(scope: OpenRouterModelScope, start: number) {
  if (start % IMAGE_PAGE_SIZE !== 0) return [];
  return (await loadImageModelOptions(scope)).slice(start, start + IMAGE_PAGE_SIZE);
}

export async function openImageModelPicker(
  interaction: ButtonInteraction,
  route: Extract<ConfigPanelRoute, { action: "image-models-open" }>,
  scope: OpenRouterModelScope,
  nonce: string,
  showModal: (interaction: ButtonInteraction, modal: RawModalPayload) => Promise<void> = showRoutedRawModal,
): Promise<void> {
  const page = await loadImageModelPage(scope, route.start);
  if (!page.length) {
    await replyPanelReceipt(interaction, staleSelection(route.locale));
    return;
  }
  await showModal(interaction, buildImageModelPicker(scope, route.locale, nonce, route.start, page));
}

export async function saveImageModelPicker(
  interactionId: string,
  route: Extract<ConfigPanelRoute, { action: "image-models-submit" }>,
  scope: OpenRouterModelScope,
  discordId: string,
  takeValues = takeRawModalCheckboxGroupValues,
): Promise<PanelReceipt> {
  const { locale, start, fp, nonce } = route;
  const page = await loadImageModelPage(scope, start);
  if (!page.length || fp !== imageModelPageFingerprint(scope, page)) return staleSelection(locale);
  const selected = new Set<number>();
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
  if (page.every((model, index) => model.enabled === selected.has(index))) {
    return {
      tone: "info",
      heading: localizer(locale, "commands.config.panel.no_changes_heading"),
      detail: localizer(locale, "commands.config.panel.state_no_changes_detail"),
    };
  }
  try {
    const enabled = page.filter((_, index) => selected.has(index));
    for (const model of enabled) {
      if (model.enabled) continue;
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
    await imageModelRepo.setEnabled(scope, enabled, page);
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
  return {
    tone: "success",
    heading: localizer(locale, "commands.config.panel.image_models_updated"),
    detail: localizer(locale, "commands.config.panel.image_models_saved", { count: selected.size }),
  };
}
