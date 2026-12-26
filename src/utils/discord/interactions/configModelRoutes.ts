import { escapeMarkdown, type ModalSubmitInteraction } from "discord.js";
import { IMAGE_STYLE_LIMIT } from "@/types/imageStyleSnippet";
import { openImageModelPicker, saveImageModelPicker } from "@/utils/discord/interactions/imageModelPicker";
import type { PanelAction } from "@/constants/panelActions";
import type { ThinkingLevelValue } from "@/constants/thinkingLevels";
import type { PanelReceipt, PanelReceiptTone } from "@/types/discord/panel";
import type { TomoriState } from "@/types/db/schema";
import {
  CONFIG_LOGIT_BIAS_PAGE_SIZE,
  CONFIG_MODEL_CLEAR_VALUE,
  CONFIG_STOP_STRING_CAPACITY,
  CONFIG_STOP_STRING_CHECKBOX_GROUP_SIZE,
  CONFIG_LOGIT_BIAS_CHECKBOX_GROUP_SIZE,
  CONFIG_FALLBACK_SLOT_COUNT,
  computeLogitBiasFingerprint,
  computeStopStringFingerprint,
  type ConfigModelCapability,
  CONFIG_MODEL_PAGE_SIZE,
  CONFIG_NAI_PRESET_PAGE_SIZE,
  CONFIG_NAI_PRESET_NEXT_VALUE,
  CONFIG_NAI_PRESET_PREVIOUS_VALUE,
  computeNaiPresetFingerprint,
  type ConfigPage,
  type ConfigPanelRoute,
} from "@/utils/discord/configPanelCatalog";
import {
  decodeConfigProviderPageValue,
  decodeConfigProviderRangeValue,
} from "@/utils/discord/interactions/configModelLoaders";
import {
  currentModelIdForCapability,
  resolveNaiPresetTarget,
  type ConfigParameterPatch,
} from "@/utils/discord/interactions/configModelOperations";
import {
  isConfigRouteAuthorized,
  MODELS_PAGE_BY_ROUTE,
  type ConfigActor,
} from "@/utils/discord/interactions/configPermissionPolicy";
import {
  repaint,
  staleReceipt,
  type ConfigRepaintOptions,
  type ConfigRouteDependencies,
  type ConfigScope,
  missingScopeReceipt,
  outdatedConfigPanelReceipt,
} from "@/utils/discord/interactions/configRouteContext";
import { loadForPanelModal, performPanelAction } from "@/utils/discord/interactions/panelController";
import type { GlobalRoutableInteraction } from "@/utils/discord/interactions/routeRegistry";
import { buildConfigModalFieldId } from "@/utils/discord/ui/configModals";
import {
  buildConfigFallbackModal,
  buildConfigFallbackSlotId,
  buildConfigGenerationModal,
  buildConfigImageTagsModal,
  buildDefaultImageStyleModal,
  buildImageStyleModal,
  buildConfigLogitBiasAddModal,
  buildConfigLogitBiasGroupId,
  buildConfigLogitBiasManageModal,
  buildConfigLogitBiasUploadModal,
  buildConfigNaiParametersModal,
  buildConfigSamplingModal,
  buildConfigStopStringAddModal,
  buildConfigStopStringGroupId,
  buildConfigStopStringManageModal,
  CONFIG_IMAGE_TAGS_FIELD,
  CONFIG_IMAGE_STYLE_DEFAULT_FIELD,
  CONFIG_LOGIT_FILE_FIELD,
  CONFIG_LOGIT_TERMS_FIELD,
  CONFIG_LOGIT_VALUE_FIELD,
  CONFIG_NAI_NOISE_FIELD,
  CONFIG_NAI_RESCALE_FIELD,
  CONFIG_NAI_SAMPLER_FIELD,
  CONFIG_NAI_SCALE_FIELD,
  CONFIG_NAI_STEPS_FIELD,
  CONFIG_MODEL_SELECT_FIELD,
  CONFIG_STOP_SPEAKER_PATTERN_FIELD,
  buildConfigModelSelectModal,
} from "@/utils/discord/ui/configModelModals";
import { NAI_IMAGE_NOISE_SCHEDULES, NAI_IMAGE_SAMPLERS } from "@/utils/image/naiImageParams";
import { formatImageTagsForConfirmation } from "@/utils/image/tagHelpers";
import { safeDownload } from "@/utils/security/safeDownload";
import { log } from "@/utils/misc/logger";
import { formatCustomModelDisplay } from "@/utils/provider/customProviderUtils";
import { getProviderDisplayName } from "@/utils/provider/providerInfoRegistry";
import { getProviderOptionFallbackRefOwner } from "@/utils/provider/providerOptionRegistry";
import { localizer } from "@/utils/text/localizer";
import { getProviderRequestFailureCopy, type ProviderRequestDeniedError } from "@/utils/provider/providerUsage";
import { replyPanelReceipt } from "@/utils/discord/ui/panel";

// Routes in this set open a modal and must not be deferred beforehand because Discord treats showModal as the
// interaction acknowledgement.
export const CONFIG_MODEL_MODAL_OPEN_ACTIONS = new Set<ConfigPanelRoute["action"]>([
  "image-models-open",
  "sampling-open",
  "generation-open",
  "stop-add-open",
  "stop-manage-open",
  "logit-add-open",
  "logit-upload-open",
  "logit-manage-open",
  "logit-manage-select",
  "fallback-provider-select",
  "model-provider-select",
  "image-tags-default-open",
  "image-style-default-open",
  "image-style-select",
  "nai-parameters-open",
]);

export const CONFIG_MODEL_SELECT_ACTIONS = new Set<ConfigPanelRoute["action"]>([
  "image-style-select",
  "image-style-delete-select",
  "model-provider-select",
  "parameters-provider-select",
  "nai-preset-select",
  "fallback-provider-select",
  "logit-manage-select",
]);

export const CONFIG_MODEL_MODAL_SUBMIT_ACTIONS = new Set<ConfigPanelRoute["action"]>([
  "image-models-submit",
  "sampling-submit",
  "generation-submit",
  "stop-add-submit",
  "stop-manage-submit",
  "logit-add-submit",
  "logit-upload-submit",
  "logit-manage-submit",
  "fallback-submit",
  "model-modal-submit",
  "image-tags-default-submit",
  "image-style-default-submit",
  "image-style-submit",
  "nai-parameters-submit",
]);

const MAX_LOGIT_BIAS_UPLOAD_MB = 2;
const LOGIT_BIAS_DOWNLOAD_TIMEOUT_MS = 15000;

function receipt(
  locale: string,
  tone: PanelReceiptTone,
  headingKey: string,
  detailKey: string,
  vars: Record<string, string | number> = {},
): PanelReceipt {
  return { tone, heading: localizer(locale, headingKey), detail: localizer(locale, detailKey, vars) };
}

function providerDeniedReceipt(locale: string, denied: ProviderRequestDeniedError): PanelReceipt {
  const copy = getProviderRequestFailureCopy(denied, locale);
  return { tone: "error", heading: localizer(locale, copy.titleKey), detail: copy.description };
}

function writeFailedReceipt(locale: string): PanelReceipt {
  return receipt(
    locale,
    "error",
    "commands.config.panel.write_failed_heading",
    "commands.config.panel.write_failed_detail",
  );
}

function noChangesReceipt(locale: string, detailKey: string): PanelReceipt {
  return receipt(locale, "info", "commands.config.panel.no_changes_heading", detailKey);
}

// Every persona row carries the assembled workspace config, so reading scope.personas[0] is authoritative for
// server-wide model state.
function serverStateFromScope(scope: ConfigScope): TomoriState | null {
  return scope.personas[0] ?? null;
}

function readSelectValue(context: ConfigModelRouteContext, fieldId: string): string | undefined {
  const modal = context.interaction as ModalSubmitInteraction;
  return context.dependencies.takeSelectValue(modal.id, fieldId);
}

function readOptionalNumber(modal: ModalSubmitInteraction, fieldId: string): number | null | undefined {
  if (!modal.fields.fields.has(fieldId)) return undefined;
  const raw = modal.fields.getTextInputValue(fieldId).trim();
  return raw ? Number(raw) : null;
}

export interface ConfigModelRouteContext {
  interaction: GlobalRoutableInteraction;
  route: ConfigPanelRoute;
  scope: ConfigScope;
  dependencies: ConfigRouteDependencies;
  selectedValue: string | null;
}

function baseRepaint(
  context: ConfigModelRouteContext,
  page: ConfigPage,
  extra: Partial<ConfigRepaintOptions> = {},
): Promise<void> {
  return repaint(context.interaction, {
    locale: context.route.locale,
    scope: context.scope,
    category: "models",
    page,
    selectedPersonaId: null,
    dependencies: context.dependencies,
    ...extra,
  });
}

// Modal-open handlers must run before the panel controller defers because Discord rejects showModal after an
// interaction is deferred.
export async function handleConfigModelModalOpen(
  interaction: GlobalRoutableInteraction,
  route: ConfigPanelRoute,
  dependencies: ConfigRouteDependencies,
  actor: ConfigActor,
): Promise<boolean> {
  if (!CONFIG_MODEL_MODAL_OPEN_ACTIONS.has(route.action)) return false;

  // Clear actions bypass the modal-open gate because clearing writes state and needs the deferred denial path.
  if (
    route.action === "model-provider-select" &&
    interaction.isStringSelectMenu() &&
    interaction.values[0] === CONFIG_MODEL_CLEAR_VALUE
  ) {
    return false;
  }

  const locale = route.locale;
  if (!isConfigRouteAuthorized(route, actor)) {
    await replyPanelReceipt(interaction, {
      tone: "error",
      heading: localizer(locale, "commands.config.panel.denied_heading"),
      detail: localizer(locale, "commands.config.panel.denied_detail"),
    });
    return true;
  }

  const scope = await loadForPanelModal(interaction, () => dependencies.resolveScope(interaction, false));
  if (!scope) {
    await replyPanelReceipt(interaction, missingScopeReceipt(locale, interaction, dependencies));
    return true;
  }
  const state = serverStateFromScope(scope);
  if (!state) {
    await replyPanelReceipt(interaction, outdatedConfigPanelReceipt(locale));
    return true;
  }

  const nonce = dependencies.createNonce();

  if (route.action === "image-models-open") {
    if (!interaction.isButton()) throw new Error("Image model selection requires a button");
    if (scope.readStatus !== "fresh") {
      await replyPanelReceipt(interaction, staleReceipt(locale));
      return true;
    }
    await openImageModelPicker(
      interaction,
      route,
      { kind: "server", ownerId: state.server_id },
      nonce,
      dependencies.showModal,
    );
    return true;
  }

  if (route.action === "sampling-open" || route.action === "generation-open") {
    const view = await dependencies.loadParametersView(state, route.provider, 0);
    // The view falls back to the active provider when the requested one is gone, so an exact match
    // is what stops the modal prefilling from a provider the submit would then refuse to write.
    if (view.selectedProvider?.toLowerCase() !== route.provider.toLowerCase()) {
      await replyPanelReceipt(interaction, {
        tone: "warning",
        heading: localizer(locale, "commands.config.panel.stale_heading"),
        detail: localizer(locale, "commands.config.panel.stale_detail"),
      });
      return true;
    }
    await dependencies.showModal(
      interaction,
      route.action === "sampling-open"
        ? buildConfigSamplingModal(locale, route.provider, nonce, view.selectedConfig)
        : buildConfigGenerationModal(locale, route.provider, nonce, view.selectedConfig),
    );
    return true;
  }

  if (route.action === "stop-add-open") {
    await dependencies.showModal(interaction, buildConfigStopStringAddModal(locale, nonce));
    return true;
  }

  if (route.action === "stop-manage-open") {
    const stopStrings = state.config.llm_stop_strings ?? [];
    // Beyond the modal's checkbox capacity a submission could only ever describe a prefix of the
    // list, and unchecked-means-remove would read the remainder as deselected.
    if (stopStrings.length > CONFIG_STOP_STRING_CAPACITY) {
      await replyPanelReceipt(interaction, {
        tone: "warning",
        heading: localizer(locale, "general.panel_notice.limit_heading"),
        detail: localizer(locale, "commands.config.panel.stop_too_many_detail", {
          count: stopStrings.length,
          max_entries: CONFIG_STOP_STRING_CAPACITY,
        }),
      });
      return true;
    }
    await dependencies.showModal(
      interaction,
      buildConfigStopStringManageModal(
        locale,
        nonce,
        computeStopStringFingerprint(state.server_id, stopStrings),
        stopStrings,
        state.config.llm_stop_speaker_pattern_enabled ?? false,
      ),
    );
    return true;
  }

  if (route.action === "image-style-default-open") {
    const { styles, styleFingerprint } = await loadForPanelModal(interaction, () =>
      dependencies.loadImageGenerationView(state, locale),
    );
    if (scope.readStatus !== "fresh" || route.fp !== styleFingerprint || !styles.length) {
      await replyPanelReceipt(interaction, staleReceipt(locale));
      return true;
    }
    await dependencies.showModal(interaction, buildDefaultImageStyleModal(locale, nonce, route.fp, styles));
    return true;
  }

  if (route.action === "image-style-select" && interaction.isStringSelectMenu()) {
    const { styles, styleFingerprint } = await loadForPanelModal(interaction, () =>
      dependencies.loadImageGenerationView(state, locale),
    );
    const value = interaction.values[0];
    const index = value === "add" ? styles.length : styles.findIndex((_, i) => String(i) === value);
    if (scope.readStatus !== "fresh" || route.fp !== styleFingerprint || index < 0 || index >= IMAGE_STYLE_LIMIT) {
      await replyPanelReceipt(interaction, staleReceipt(locale));
      return true;
    }
    await dependencies.showModal(interaction, buildImageStyleModal(locale, nonce, route.fp, index, styles[index]));
    return true;
  }

  if (route.action === "image-tags-default-open") {
    await dependencies.showModal(
      interaction,
      buildConfigImageTagsModal(
        locale,
        route.negative,
        nonce,
        route.negative ? state.config.image_default_negative_tags : state.config.image_default_positive_tags,
      ),
    );
    return true;
  }

  if (route.action === "nai-parameters-open") {
    await dependencies.showModal(
      interaction,
      buildConfigNaiParametersModal(locale, nonce, NAI_IMAGE_SAMPLERS, NAI_IMAGE_NOISE_SCHEDULES, {
        sampler: state.config.nai_sampler,
        steps: state.config.nai_steps,
        scale: state.config.nai_scale,
        noiseSchedule: state.config.nai_noise_schedule,
        cfgRescale: state.config.nai_cfg_rescale,
      }),
    );
    return true;
  }

  if (route.action === "logit-add-open") {
    await dependencies.showModal(interaction, buildConfigLogitBiasAddModal(locale, nonce));
    return true;
  }

  if (route.action === "logit-upload-open") {
    await dependencies.showModal(interaction, buildConfigLogitBiasUploadModal(locale, nonce));
    return true;
  }

  if (route.action === "logit-manage-open" || route.action === "logit-manage-select") {
    const requestedStart =
      route.action === "logit-manage-open"
        ? route.start
        : Number.parseInt(interaction.isStringSelectMenu() ? (interaction.values[0] ?? "") : "", 10);
    const entries = state.config.llm_logit_biases ?? [];
    if (entries.length === 0) {
      await replyPanelReceipt(interaction, {
        tone: "info",
        heading: localizer(locale, "general.panel_notice.empty_heading"),
        detail: localizer(locale, "commands.config.panel.logit_none_detail"),
      });
      return true;
    }
    if (!Number.isInteger(requestedStart) || requestedStart < 0) {
      await replyPanelReceipt(interaction, {
        tone: "warning",
        heading: localizer(locale, "commands.config.panel.stale_heading"),
        detail: localizer(locale, "commands.config.panel.stale_detail"),
      });
      return true;
    }
    const start = Math.min(requestedStart, Math.max(0, entries.length - 1));
    const pageStart = Math.floor(start / CONFIG_LOGIT_BIAS_PAGE_SIZE) * CONFIG_LOGIT_BIAS_PAGE_SIZE;
    const presented = entries.slice(pageStart, pageStart + CONFIG_LOGIT_BIAS_PAGE_SIZE);
    await dependencies.showModal(
      interaction,
      buildConfigLogitBiasManageModal(
        locale,
        nonce,
        pageStart,
        computeLogitBiasFingerprint(
          state.server_id,
          presented.map((entry) => entry.id),
        ),
        presented,
      ),
    );
    return true;
  }

  if (route.action === "model-provider-select") {
    const capability = route.capability;
    const selected = interaction.isStringSelectMenu() ? (interaction.values[0] ?? null) : null;

    // The advance entry rides the select too, because the provider selectors cannot each afford a
    // prev/next row under the forty-component budget.
    const range = selected ? decodeConfigProviderRangeValue(selected) : null;
    if (range) {
      await interaction.deferUpdate();
      await repaint(interaction, {
        locale,
        scope,
        category: "models",
        page: "switch",
        selectedPersonaId: null,
        modelProviderPage: {
          capability,
          provider: range.expandedProvider ?? undefined,
          start: range.start,
        },
        dependencies,
      });
      return true;
    }

    const chosenSlice = selected ? decodeConfigProviderPageValue(selected) : null;
    const chosenProvider = chosenSlice?.provider ?? selected;
    if (!chosenProvider) {
      await replyPanelReceipt(interaction, {
        tone: "warning",
        heading: localizer(locale, "commands.config.panel.stale_heading"),
        detail: localizer(locale, "commands.config.panel.stale_detail"),
      });
      return true;
    }
    // Both reads run before `showModal`, which must land inside Discord's acknowledgement window,
    // so the catalog is fetched alongside the provider check instead of after it.
    const [providers, speculativeModels] = await Promise.all([
      dependencies.loadModelProviders(state, capability),
      dependencies.loadModelChoices(state, capability, chosenProvider, locale),
    ]);
    const provider = providers.find((candidate) => candidate.toLowerCase() === chosenProvider.toLowerCase());
    if (!provider) {
      await replyPanelReceipt(interaction, {
        tone: "warning",
        heading: localizer(locale, "commands.config.panel.stale_heading"),
        detail: localizer(locale, "commands.config.panel.stale_detail"),
      });
      return true;
    }

    const models =
      provider === chosenProvider
        ? speculativeModels
        : await dependencies.loadModelChoices(state, capability, provider, locale);
    if (models.length === 0) {
      await replyPanelReceipt(interaction, {
        tone: "error",
        heading: localizer(locale, "commands.model.text.no_models_title"),
        detail: localizer(locale, "commands.model.text.no_models_description", {
          provider: getProviderDisplayName(provider),
        }),
      });
      return true;
    }

    // A slice value is the reader picking part of an already expanded provider, so it opens the
    // modal directly instead of expanding again.
    if (!chosenSlice && models.length > CONFIG_MODEL_PAGE_SIZE) {
      await interaction.deferUpdate();
      await repaint(interaction, {
        locale,
        scope,
        category: "models",
        page: "switch",
        selectedPersonaId: null,
        modelProviderPage: { capability, provider, start: 0 },
        receipt: receipt(
          locale,
          "info",
          "commands.config.panel.model_provider_paged_heading",
          "commands.config.panel.model_provider_paged_detail",
          { provider: getProviderDisplayName(provider), count: models.length },
        ),
        dependencies,
      });
      return true;
    }

    const sliceStart = chosenSlice?.start ?? 0;
    if (sliceStart % CONFIG_MODEL_PAGE_SIZE !== 0 || sliceStart >= models.length) {
      await replyPanelReceipt(interaction, {
        tone: "warning",
        heading: localizer(locale, "commands.config.panel.stale_heading"),
        detail: localizer(locale, "commands.config.panel.stale_detail"),
      });
      return true;
    }

    await dependencies.showModal(
      interaction,
      buildConfigModelSelectModal(
        locale,
        capability,
        provider,
        nonce,
        models.slice(sliceStart, sliceStart + CONFIG_MODEL_PAGE_SIZE),
        currentModelIdForCapability(state, capability, provider),
      ),
    );
    return true;
  }

  // The fallback provider select opens its modal directly: one option per option-page, so the
  // range is already chosen by the time the five slot selects are built.
  const chosen = interaction.isStringSelectMenu() ? (interaction.values[0] ?? null) : null;
  const decoded = chosen ? decodeConfigProviderPageValue(chosen) : null;
  if (!decoded) {
    await replyPanelReceipt(interaction, {
      tone: "warning",
      heading: localizer(locale, "commands.config.panel.stale_heading"),
      detail: localizer(locale, "commands.config.panel.stale_detail"),
    });
    return true;
  }

  const options = await dependencies.loadFallbackOptions(state, decoded.provider, locale);
  if (options.length === 0) {
    await replyPanelReceipt(interaction, {
      tone: "info",
      heading: localizer(locale, "general.panel_notice.empty_heading"),
      detail: localizer(locale, "commands.model.fallback.no_models_description"),
    });
    return true;
  }

  const refs = state.config.fallback_model_refs ?? [];
  const chain = state.fallback_chain ?? [];
  const noneLabel = localizer(locale, "general.none");
  const slotPlaceholders = Array.from({ length: CONFIG_FALLBACK_SLOT_COUNT }, (_slot, index) => {
    const entry = chain[index];
    if (entry) {
      return entry.kind === "llm"
        ? `${entry.model.llm_codename} (${getProviderDisplayName((refs[index] && getProviderOptionFallbackRefOwner(refs[index])) ?? entry.model.llm_provider, locale)})`
        : formatCustomModelDisplay(entry.endpoint);
    }
    return refs[index] ? `${localizer(locale, "general.unknown")} (#${refs[index].id})` : noneLabel;
  });

  await dependencies.showModal(
    interaction,
    buildConfigFallbackModal(
      locale,
      decoded.provider,
      decoded.start,
      nonce,
      options.slice(decoded.start, decoded.start + 24),
      slotPlaceholders,
    ),
  );
  return true;
}

function recordModelAction(context: ConfigModelRouteContext, action: PanelAction): void {
  if (!context.scope.internalServerId) return;
  context.dependencies.recordAction({
    action,
    serverId: context.scope.internalServerId,
    userDiscId: context.interaction.user.id,
  });
}

async function clearSwitchModel(context: ConfigModelRouteContext, capability: ConfigModelCapability): Promise<boolean> {
  const { dependencies, route } = context;
  const locale = route.locale;
  const state = serverStateFromScope(context.scope);
  if (!state) return false;

  const action = await performPanelAction(
    () =>
      dependencies.modelOperations.clearCapabilityModel({
        tomoriState: state,
        serverDiscId: context.scope.serverDiscId,
        capability,
      }),
    () => dependencies.resolveScope(context.interaction, true),
  );
  context.scope = action.state ?? context.scope;
  const result = action.result;
  if (result.status === "success") recordModelAction(context, "server-config.workspace.model.clear");
  await baseRepaint(context, "switch", {
    receipt:
      result.status === "success"
        ? receipt(
            locale,
            "success",
            "commands.config.panel.model_cleared_heading",
            "commands.config.panel.model_cleared_detail",
          )
        : result.status === "already-clear"
          ? noChangesReceipt(locale, "commands.config.panel.model_already_clear_detail")
          : writeFailedReceipt(locale),
  });
  return true;
}

async function handleSwitchModels(context: ConfigModelRouteContext): Promise<boolean> {
  const { route, dependencies } = context;
  const locale = route.locale;
  const state = serverStateFromScope(context.scope);
  if (!state) return false;
  if (route.action === "image-models-page" || route.action === "image-models-submit") {
    if (context.scope.readStatus !== "fresh") {
      await baseRepaint(context, "switch", { receipt: staleReceipt(locale) });
      return true;
    }
    const result =
      route.action === "image-models-submit"
        ? await saveImageModelPicker(
            context.interaction.id,
            route,
            { kind: "server", ownerId: state.server_id },
            context.scope.serverDiscId,
            dependencies.takeCheckboxValues,
            dependencies.takeSelectValue,
          )
        : undefined;
    if (result?.tone === "success") recordModelAction(context, "server-config.workspace.model.set");
    await baseRepaint(context, "switch", {
      receipt: result,
      imageModelPage: route.action === "image-models-page" ? route : undefined,
    });
    return true;
  }
  if (route.action !== "model-provider-select" && route.action !== "model-modal-submit") {
    return false;
  }
  const capability = route.capability;

  // The clearable slots fold their clear into the provider select, which the modal-open handler
  // declines so the write lands here with the interaction already deferred.
  if (route.action === "model-provider-select") {
    if (context.selectedValue !== CONFIG_MODEL_CLEAR_VALUE) {
      await baseRepaint(context, "switch", { receipt: staleReceipt(locale) });
      return true;
    }
    return await clearSwitchModel(context, capability);
  }

  if (route.action !== "model-modal-submit") return false;

  const modelId = Number(
    dependencies.takeSelectValue(
      context.interaction.id,
      buildConfigModalFieldId(CONFIG_MODEL_SELECT_FIELD, route.nonce),
    ),
  );
  if (!Number.isSafeInteger(modelId)) {
    await baseRepaint(context, "switch", { receipt: staleReceipt(locale) });
    return true;
  }

  const action = await performPanelAction(
    () =>
      dependencies.modelOperations.setCapabilityModel({
        tomoriState: state,
        serverDiscId: context.scope.serverDiscId,
        capability,
        provider: route.provider,
        modelId,
      }),
    () => dependencies.resolveScope(context.interaction, true),
  );
  context.scope = action.state ?? context.scope;
  const result = action.result;

  if (result.status === "success") {
    recordModelAction(context, "server-config.workspace.model.set");
    await baseRepaint(context, "switch", {
      receipt: receipt(
        locale,
        "success",
        "commands.config.panel.model_updated_heading",
        result.reembedded
          ? "commands.config.panel.model_updated_reembedded_detail"
          : "commands.config.panel.model_updated_detail",
        { model: result.modelName, provider: getProviderDisplayName(route.provider) },
      ),
    });
    return true;
  }

  await baseRepaint(context, "switch", {
    receipt:
      result.status === "novelai-unavailable"
        ? receipt(locale, "error", "commands.providers.change_failed", result.descriptionKey)
        : result.status === "provider-denied"
          ? providerDeniedReceipt(locale, result.denied)
          : result.status === "already-selected"
            ? noChangesReceipt(locale, "commands.config.panel.model_already_selected_detail")
            : result.status === "openrouter-moved"
              ? receipt(
                  locale,
                  "warning",
                  "commands.config.panel.model_moved_heading",
                  "commands.config.panel.model_moved_detail",
                )
              : result.status === "no-models"
                ? receipt(
                    locale,
                    "error",
                    "commands.model.text.no_models_title",
                    "commands.model.text.no_models_description",
                  )
                : result.status === "not-found"
                  ? staleReceipt(locale)
                  : writeFailedReceipt(locale),
  });
  return true;
}

async function handleParameters(context: ConfigModelRouteContext): Promise<boolean> {
  const { route, dependencies } = context;
  const locale = route.locale;
  const state = serverStateFromScope(context.scope);
  if (!state) return false;

  if (route.action === "nai-preset-select") {
    const target = resolveNaiPresetTarget(state);
    if (!target) {
      await baseRepaint(context, "parameters", { receipt: staleReceipt(locale) });
      return true;
    }

    const presets = await dependencies.loadNaiPresets(target);
    const fingerprint = computeNaiPresetFingerprint(
      target,
      presets.map((preset) => preset.preset_name),
    );
    if (route.fp !== fingerprint || route.start % CONFIG_NAI_PRESET_PAGE_SIZE !== 0 || route.start >= presets.length) {
      await baseRepaint(context, "parameters", { receipt: staleReceipt(locale) });
      return true;
    }

    const submittedValue = context.selectedValue;
    if (submittedValue === CONFIG_NAI_PRESET_PREVIOUS_VALUE || submittedValue === CONFIG_NAI_PRESET_NEXT_VALUE) {
      const pageCount = Math.max(1, Math.ceil(presets.length / CONFIG_NAI_PRESET_PAGE_SIZE));
      const pageIndex = Math.floor(route.start / CONFIG_NAI_PRESET_PAGE_SIZE);
      const nextPageIndex =
        submittedValue === CONFIG_NAI_PRESET_PREVIOUS_VALUE
          ? (pageIndex - 1 + pageCount) % pageCount
          : (pageIndex + 1) % pageCount;
      await baseRepaint(context, "parameters", {
        naiPresetPageStart: nextPageIndex * CONFIG_NAI_PRESET_PAGE_SIZE,
      });
      return true;
    }

    if (!submittedValue || !/^(0|[1-9]\d*)$/.test(submittedValue)) {
      await baseRepaint(context, "parameters", { receipt: staleReceipt(locale) });
      return true;
    }
    const position = Number(submittedValue);
    const expectedStart = Math.floor(position / CONFIG_NAI_PRESET_PAGE_SIZE) * CONFIG_NAI_PRESET_PAGE_SIZE;
    const chosenPreset = Number.isSafeInteger(position) && position >= 0 ? presets[position] : undefined;
    if (!chosenPreset || chosenPreset.model_target !== target || route.start !== expectedStart) {
      await baseRepaint(context, "parameters", { receipt: staleReceipt(locale) });
      return true;
    }

    const action = await performPanelAction(
      () =>
        dependencies.modelOperations.applyNaiPreset({
          tomoriState: state,
          serverDiscId: context.scope.serverDiscId,
          preset: chosenPreset,
        }),
      () => dependencies.resolveScope(context.interaction, true),
    );
    context.scope = action.state ?? context.scope;
    const result = action.result;
    if (result.status === "success") recordModelAction(context, "server-config.workspace.parameters.set");
    await baseRepaint(context, "parameters", {
      naiPresetPageStart: route.start,
      receipt:
        result.status === "success"
          ? receipt(
              locale,
              "success",
              "commands.config.panel.nai_preset.success_title",
              "commands.config.panel.nai_preset.success_description",
              { preset_name: chosenPreset.preset_name },
            )
          : result.status === "not-found"
            ? staleReceipt(locale)
            : writeFailedReceipt(locale),
    });
    return true;
  }

  if (route.action === "parameters-provider-select") {
    await baseRepaint(context, "parameters", { parametersProvider: context.selectedValue ?? undefined });
    return true;
  }

  if (route.action === "sampling-submit" || route.action === "generation-submit") {
    const modal = context.interaction as ModalSubmitInteraction;
    const patch: ConfigParameterPatch =
      route.action === "sampling-submit"
        ? {
            temperature: readOptionalNumber(modal, buildConfigModalFieldId("temperature", route.nonce)),
            min_p: readOptionalNumber(modal, buildConfigModalFieldId("min_p", route.nonce)),
            top_p: readOptionalNumber(modal, buildConfigModalFieldId("top_p", route.nonce)),
            top_k: readOptionalNumber(modal, buildConfigModalFieldId("top_k", route.nonce)),
          }
        : {
            frequency_penalty: readOptionalNumber(modal, buildConfigModalFieldId("frequency_penalty", route.nonce)),
            presence_penalty: readOptionalNumber(modal, buildConfigModalFieldId("presence_penalty", route.nonce)),
            max_output_tokens: readOptionalNumber(modal, buildConfigModalFieldId("max_output_tokens", route.nonce)),
            thinking_level: (dependencies.takeSelectValue(
              modal.id,
              buildConfigModalFieldId("thinking_level", route.nonce),
            ) ?? null) as ThinkingLevelValue | null,
          };

    const action = await performPanelAction(
      () =>
        dependencies.modelOperations.setProviderParameters({
          tomoriState: state,
          serverDiscId: context.scope.serverDiscId,
          provider: route.provider,
          patch,
        }),
      () => dependencies.resolveScope(context.interaction, true),
    );
    context.scope = action.state ?? context.scope;
    const result = action.result;
    if (result.status === "success") recordModelAction(context, "server-config.workspace.parameters.set");

    await baseRepaint(context, "parameters", {
      parametersProvider: route.provider,
      receipt:
        result.status === "success"
          ? receipt(
              locale,
              "success",
              "commands.config.panel.parameters_updated_heading",
              "commands.config.panel.parameters_updated_detail",
              { provider: getProviderDisplayName(route.provider) },
            )
          : result.status === "no-changes"
            ? noChangesReceipt(locale, "commands.config.panel.parameters_no_changes_detail")
            : result.status === "invalid-value"
              ? receipt(
                  locale,
                  "error",
                  "commands.config.panel.invalid_input_heading",
                  "commands.config.panel.parameters_invalid_detail",
                )
              : result.status === "not-found"
                ? staleReceipt(locale)
                : writeFailedReceipt(locale),
    });
    return true;
  }

  if (route.action === "stop-add-submit") {
    const modal = context.interaction as ModalSubmitInteraction;
    const rawInput = modal.fields.getTextInputValue(buildConfigModalFieldId("stop_strings", route.nonce));
    const action = await performPanelAction(
      () =>
        dependencies.modelOperations.addStopStrings({
          tomoriState: state,
          serverDiscId: context.scope.serverDiscId,
          rawInput,
        }),
      () => dependencies.resolveScope(context.interaction, true),
    );
    context.scope = action.state ?? context.scope;
    const result = action.result;
    if (result.status === "success") recordModelAction(context, "server-config.workspace.stop-strings.add");

    await baseRepaint(context, "parameters", {
      receipt:
        result.status === "success"
          ? receipt(
              locale,
              "success",
              "commands.config.panel.stop_added_heading",
              "commands.config.panel.stop_added_detail",
              { count: result.addedCount, total: result.totalCount },
            )
          : result.status === "no-changes"
            ? noChangesReceipt(locale, "commands.config.panel.stop_no_changes_detail")
            : result.status === "invalid-input"
              ? receipt(
                  locale,
                  "error",
                  "commands.config.panel.invalid_input_heading",
                  "commands.config.panel.stop_invalid_detail",
                )
              : result.status === "too-long"
                ? receipt(
                    locale,
                    "error",
                    "commands.config.panel.invalid_input_heading",
                    "commands.config.panel.stop_too_long_detail",
                    { max_length: result.maxLength },
                  )
                : result.status === "too-many"
                  ? receipt(
                      locale,
                      "error",
                      "commands.config.panel.invalid_input_heading",
                      "commands.config.panel.stop_limit_detail",
                      { max_count: result.maxCount },
                    )
                  : writeFailedReceipt(locale),
    });
    return true;
  }

  if (route.action === "stop-manage-submit") {
    const modal = context.interaction as ModalSubmitInteraction;
    const presented = state.config.llm_stop_strings ?? [];
    if (computeStopStringFingerprint(state.server_id, presented) !== route.fp) {
      await baseRepaint(context, "parameters", { receipt: staleReceipt(locale) });
      return true;
    }

    const keptIndices: number[] = [];
    let sawAnyGroup = false;
    for (let offset = 0; offset < presented.length; offset += CONFIG_STOP_STRING_CHECKBOX_GROUP_SIZE) {
      const groupIndex = offset / CONFIG_STOP_STRING_CHECKBOX_GROUP_SIZE;
      const values = dependencies.takeCheckboxValues(modal.id, buildConfigStopStringGroupId(groupIndex, route.nonce));
      if (values === undefined) continue;
      sawAnyGroup = true;
      for (const value of values) {
        const index = Number.parseInt(value, 10);
        if (Number.isInteger(index) && index >= 0 && index < presented.length) keptIndices.push(index);
      }
    }
    const speakerValues = dependencies.takeCheckboxValues(
      modal.id,
      buildConfigModalFieldId(CONFIG_STOP_SPEAKER_PATTERN_FIELD, route.nonce),
    );
    // A modal that carried no checkbox payload at all is a stale continuation, not an instruction
    // to remove every presented string.
    if (presented.length > 0 && !sawAnyGroup && speakerValues === undefined) {
      await baseRepaint(context, "parameters", { receipt: staleReceipt(locale) });
      return true;
    }

    const action = await performPanelAction(
      () =>
        dependencies.modelOperations.manageStopStrings({
          tomoriState: state,
          serverDiscId: context.scope.serverDiscId,
          presentedStopStrings: presented,
          keptIndices,
          speakerPatternEnabled: (speakerValues ?? []).includes("enabled"),
        }),
      () => dependencies.resolveScope(context.interaction, true),
    );
    context.scope = action.state ?? context.scope;
    const result = action.result;
    if (result.status === "success") recordModelAction(context, "server-config.workspace.stop-strings.manage");

    await baseRepaint(context, "parameters", {
      receipt:
        result.status === "success"
          ? receipt(
              locale,
              "success",
              "commands.config.panel.stop_updated_heading",
              "commands.config.panel.stop_updated_detail",
              { count: result.removedCount },
            )
          : result.status === "no-changes"
            ? noChangesReceipt(locale, "commands.config.panel.stop_no_changes_detail")
            : result.status === "stale"
              ? staleReceipt(locale)
              : writeFailedReceipt(locale),
    });
    return true;
  }

  if (route.action === "logit-add-submit") {
    const modal = context.interaction as ModalSubmitInteraction;
    const action = await performPanelAction(
      () =>
        dependencies.modelOperations.addLogitBias({
          tomoriState: state,
          serverDiscId: context.scope.serverDiscId,
          rawTerms: modal.fields.getTextInputValue(buildConfigModalFieldId(CONFIG_LOGIT_TERMS_FIELD, route.nonce)),
          rawBias: modal.fields.getTextInputValue(buildConfigModalFieldId(CONFIG_LOGIT_VALUE_FIELD, route.nonce)),
        }),
      () => dependencies.resolveScope(context.interaction, true),
    );
    context.scope = action.state ?? context.scope;
    const result = action.result;
    if (result.status === "success") recordModelAction(context, "server-config.workspace.logit-bias.add");

    await baseRepaint(context, "parameters", {
      receipt:
        result.status === "success"
          ? receipt(
              locale,
              "success",
              "commands.config.panel.logit_added_heading",
              "commands.config.panel.logit_added_detail",
              { added: result.addedCount, updated: result.updatedCount, total: result.totalCount },
            )
          : result.status === "no-changes"
            ? noChangesReceipt(locale, "commands.config.panel.logit_no_changes_detail")
            : result.status === "empty-terms"
              ? receipt(
                  locale,
                  "error",
                  "commands.config.panel.invalid_input_heading",
                  "commands.config.panel.logit_empty_detail",
                )
              : result.status === "term-too-long"
                ? receipt(
                    locale,
                    "error",
                    "commands.config.panel.invalid_input_heading",
                    "commands.config.panel.logit_term_long_detail",
                  )
                : result.status === "invalid-bias"
                  ? receipt(
                      locale,
                      "error",
                      "commands.config.panel.invalid_input_heading",
                      "commands.config.panel.logit_invalid_bias_detail",
                    )
                  : writeFailedReceipt(locale),
    });
    return true;
  }

  if (route.action === "logit-upload-submit") {
    const modal = context.interaction as ModalSubmitInteraction;
    const attachment = dependencies.takeFileUpload(
      modal.id,
      buildConfigModalFieldId(CONFIG_LOGIT_FILE_FIELD, route.nonce),
    );
    if (!attachment) {
      await baseRepaint(context, "parameters", {
        receipt: receipt(
          locale,
          "error",
          "commands.config.panel.invalid_input_heading",
          "commands.config.panel.logit_upload_missing_detail",
        ),
      });
      return true;
    }

    let payload: unknown;
    try {
      const download = await safeDownload(attachment.url, {
        maxSizeMB: MAX_LOGIT_BIAS_UPLOAD_MB,
        timeoutMs: LOGIT_BIAS_DOWNLOAD_TIMEOUT_MS,
        knownSize: attachment.size,
      });
      if (!download.success || !download.buffer) {
        await baseRepaint(context, "parameters", {
          receipt: receipt(
            locale,
            "error",
            "commands.config.panel.invalid_input_heading",
            "commands.config.panel.logit_upload_failed_detail",
          ),
        });
        return true;
      }
      payload = JSON.parse(download.buffer.toString("utf8"));
    } catch (error) {
      await log.error("Failed to read a /config logit-bias upload", error, {
        errorType: "InteractionRouteError",
        metadata: { serverDiscId: context.scope.serverDiscId },
      });
      await baseRepaint(context, "parameters", {
        receipt: receipt(
          locale,
          "error",
          "commands.config.panel.invalid_input_heading",
          "commands.config.panel.logit_upload_invalid_detail",
        ),
      });
      return true;
    }

    const action = await performPanelAction(
      () =>
        dependencies.modelOperations.uploadLogitBias({
          tomoriState: state,
          serverDiscId: context.scope.serverDiscId,
          payload,
        }),
      () => dependencies.resolveScope(context.interaction, true),
    );
    context.scope = action.state ?? context.scope;
    const result = action.result;
    if (result.status === "success") recordModelAction(context, "server-config.workspace.logit-bias.upload");

    await baseRepaint(context, "parameters", {
      receipt:
        result.status === "success"
          ? receipt(
              locale,
              "success",
              "commands.config.panel.logit_added_heading",
              "commands.config.panel.logit_added_detail",
              { added: result.addedCount, updated: result.updatedCount, total: result.totalCount },
            )
          : result.status === "no-changes"
            ? noChangesReceipt(locale, "commands.config.panel.logit_no_changes_detail")
            : result.status === "invalid-file"
              ? receipt(
                  locale,
                  "error",
                  "commands.config.panel.invalid_input_heading",
                  "commands.config.panel.logit_upload_invalid_detail",
                )
              : writeFailedReceipt(locale),
    });
    return true;
  }

  if (route.action !== "logit-manage-submit") return false;

  const modal = context.interaction as ModalSubmitInteraction;
  const entries = state.config.llm_logit_biases ?? [];
  const presented = entries.slice(route.start, route.start + CONFIG_LOGIT_BIAS_PAGE_SIZE);
  if (
    computeLogitBiasFingerprint(
      state.server_id,
      presented.map((entry) => entry.id),
    ) !== route.fp
  ) {
    await baseRepaint(context, "parameters", { receipt: staleReceipt(locale) });
    return true;
  }

  const keptIds: string[] = [];
  let sawAnyGroup = false;
  for (let offset = 0; offset < presented.length; offset += CONFIG_LOGIT_BIAS_CHECKBOX_GROUP_SIZE) {
    const groupIndex = offset / CONFIG_LOGIT_BIAS_CHECKBOX_GROUP_SIZE;
    const values = dependencies.takeCheckboxValues(modal.id, buildConfigLogitBiasGroupId(groupIndex, route.nonce));
    if (values === undefined) continue;
    sawAnyGroup = true;
    keptIds.push(...values);
  }
  // No checkbox payload at all is a stale continuation, not a request to remove the whole page.
  if (!sawAnyGroup) {
    await baseRepaint(context, "parameters", { receipt: staleReceipt(locale) });
    return true;
  }

  const action = await performPanelAction(
    () =>
      dependencies.modelOperations.removeLogitBias({
        tomoriState: state,
        serverDiscId: context.scope.serverDiscId,
        presentedIds: presented.map((entry) => entry.id),
        keptIds,
      }),
    () => dependencies.resolveScope(context.interaction, true),
  );
  context.scope = action.state ?? context.scope;
  const result = action.result;
  if (result.status === "success") recordModelAction(context, "server-config.workspace.logit-bias.remove");

  await baseRepaint(context, "parameters", {
    receipt:
      result.status === "success"
        ? receipt(
            locale,
            "success",
            "commands.config.panel.logit_removed_heading",
            "commands.config.panel.logit_removed_detail",
            { count: result.removedCount },
          )
        : result.status === "no-changes"
          ? noChangesReceipt(locale, "commands.config.panel.logit_no_changes_detail")
          : result.status === "stale"
            ? staleReceipt(locale)
            : writeFailedReceipt(locale),
  });
  return true;
}

async function handleFallbacks(context: ConfigModelRouteContext): Promise<boolean> {
  const { route, dependencies } = context;
  const locale = route.locale;
  const state = serverStateFromScope(context.scope);
  if (!state) return false;

  if (route.action === "fallback-provider-range" || route.action === "fallback-provider-page") {
    await baseRepaint(context, "fallbacks", {
      fallbackExpandedProvider: route.action === "fallback-provider-page" ? route.provider : null,
      fallbackEntryStart: route.start,
    });
    return true;
  }

  if (route.action === "randomizer-set") {
    const action = await performPanelAction(
      () =>
        dependencies.modelOperations.setModelRandomizer({
          tomoriState: state,
          serverDiscId: context.scope.serverDiscId,
          enabled: route.enabled,
        }),
      () => dependencies.resolveScope(context.interaction, true),
    );
    context.scope = action.state ?? context.scope;
    const result = action.result;
    if (result.status === "success") recordModelAction(context, "server-config.workspace.randomizer.set");

    await baseRepaint(context, "fallbacks", {
      receipt:
        result.status === "success"
          ? receipt(
              locale,
              "success",
              "commands.config.panel.randomizer_updated_heading",
              result.enabled
                ? "commands.config.panel.randomizer_enabled_detail"
                : "commands.config.panel.randomizer_disabled_detail",
            )
          : result.status === "no-changes"
            ? noChangesReceipt(locale, "commands.config.panel.randomizer_no_changes_detail")
            : result.status === "requires-fallbacks"
              ? receipt(
                  locale,
                  "warning",
                  "commands.config.panel.randomizer_blocked_heading",
                  "commands.config.panel.randomizer_blocked_detail",
                )
              : writeFailedReceipt(locale),
    });
    return true;
  }

  if (route.action !== "fallback-submit") return false;

  const slotValues = Array.from(
    { length: CONFIG_FALLBACK_SLOT_COUNT },
    (_slot, index) => readSelectValue(context, buildConfigFallbackSlotId(index, route.nonce)) ?? "",
  );

  const action = await performPanelAction(
    () =>
      dependencies.modelOperations.setFallbackChain({
        tomoriState: state,
        serverDiscId: context.scope.serverDiscId,
        provider: route.provider,
        slotValues,
      }),
    () => dependencies.resolveScope(context.interaction, true),
  );
  context.scope = action.state ?? context.scope;
  const result = action.result;
  if (result.status === "success") recordModelAction(context, "server-config.workspace.fallbacks.set");

  await baseRepaint(context, "fallbacks", {
    fallbackExpandedProvider: route.provider,
    receipt:
      result.status === "success"
        ? receipt(
            locale,
            "success",
            "commands.config.panel.fallback_updated_heading",
            result.refs.length === 0
              ? "commands.config.panel.fallback_cleared_detail"
              : "commands.config.panel.fallback_updated_detail",
            { count: result.refs.length },
          )
        : result.status === "no-changes"
          ? noChangesReceipt(locale, "commands.config.panel.fallback_no_changes_detail")
          : result.status === "primary-conflict"
            ? receipt(
                locale,
                "error",
                "commands.config.panel.fallback_conflict_heading",
                "commands.config.panel.fallback_conflict_detail",
                { model: result.primaryModelName },
              )
            : result.status === "openrouter-moved"
              ? receipt(
                  locale,
                  "warning",
                  "commands.config.panel.model_moved_heading",
                  "commands.config.panel.model_moved_detail",
                )
              : result.status === "not-found"
                ? staleReceipt(locale)
                : writeFailedReceipt(locale),
  });
  return true;
}

async function handleImageGeneration(context: ConfigModelRouteContext): Promise<boolean> {
  const { route, dependencies } = context;
  const locale = route.locale;
  const state = serverStateFromScope(context.scope);
  if (!state) return false;

  if (
    route.action === "image-style-submit" ||
    route.action === "image-style-default-submit" ||
    route.action === "image-style-delete" ||
    route.action === "image-style-delete-select" ||
    route.action === "image-style-delete-confirm"
  ) {
    const view = await dependencies.loadImageGenerationView(state, locale);
    const { styles, styleFingerprint } = view;
    if (context.scope.readStatus !== "fresh" || ("fp" in route && route.fp !== styleFingerprint)) {
      await baseRepaint(context, "image", { imageGenerationView: view, receipt: staleReceipt(locale) });
      return true;
    }
    if (route.action === "image-style-delete" || route.action === "image-style-delete-select") {
      const deleteStyle =
        route.action === "image-style-delete"
          ? "select"
          : styles.findIndex((_, i) => String(i) === context.selectedValue);
      await baseRepaint(
        context,
        "image",
        !styles.length || deleteStyle === -1
          ? { imageGenerationView: view, receipt: staleReceipt(locale) }
          : { imageGenerationView: { ...view, deleteStyle } },
      );
      return true;
    }

    const list = { serverId: state.server_id, serverDiscId: context.scope.serverDiscId, styles };
    if (route.action === "image-style-default-submit") {
      const result = await dependencies.modelOperations.setDefaultImageStyle({
        ...list,
        value: readSelectValue(context, buildConfigModalFieldId(CONFIG_IMAGE_STYLE_DEFAULT_FIELD, route.nonce)),
      });
      if (result.status === "success") recordModelAction(context, "server-config.workspace.image-style-default.set");
      await baseRepaint(context, "image", {
        receipt:
          result.status === "success"
            ? receipt(
                locale,
                "success",
                "commands.config.panel.state_updated_heading",
                result.name
                  ? "commands.config.panel.image_style_default_saved"
                  : "commands.config.panel.image_style_default_cleared",
                { name: escapeMarkdown(result.name ?? "") },
              )
            : result.status === "no-changes"
              ? noChangesReceipt(locale, "commands.config.panel.state_no_changes_detail")
              : result.status === "stale"
                ? staleReceipt(locale)
                : writeFailedReceipt(locale),
      });
      return true;
    }

    const modal = context.interaction as ModalSubmitInteraction;
    const snippet =
      route.action === "image-style-submit"
        ? {
            name: modal.fields.getTextInputValue(buildConfigModalFieldId("name", route.nonce)),
            purpose: modal.fields.getTextInputValue(buildConfigModalFieldId("purpose", route.nonce)),
            prompt: modal.fields.getTextInputValue(buildConfigModalFieldId("prompt", route.nonce)),
          }
        : null;
    const result = await dependencies.modelOperations.changeImageStyle({
      ...list,
      index: route.index,
      snippet,
    });
    let feedback: PanelReceipt;
    switch (result.status) {
      case "success":
        recordModelAction(
          context,
          snippet ? "server-config.workspace.image-style.set" : "server-config.workspace.image-style.delete",
        );
        feedback = receipt(
          locale,
          "success",
          snippet ? "commands.config.panel.image_style_saved" : "commands.config.panel.image_style_deleted",
          snippet
            ? "commands.config.panel.image_style_saved_detail"
            : "commands.config.panel.image_style_deleted_detail",
          { name: escapeMarkdown(result.name) },
        );
        break;
      case "invalid":
      case "duplicate":
        feedback = receipt(
          locale,
          "error",
          "commands.config.panel.invalid_input_heading",
          result.status === "duplicate"
            ? "commands.config.panel.image_style_duplicate"
            : "commands.config.panel.image_style_invalid",
        );
        break;
      case "no-changes":
        feedback = noChangesReceipt(locale, "commands.config.panel.state_no_changes_detail");
        break;
      case "stale":
        feedback = staleReceipt(locale);
        break;
      case "write-failed":
        feedback = writeFailedReceipt(locale);
        break;
    }
    await baseRepaint(context, "image", { receipt: feedback });
    return true;
  }

  if (route.action === "image-tags-default-submit") {
    const modal = context.interaction as ModalSubmitInteraction;
    const rawInput = modal.fields.getTextInputValue(buildConfigModalFieldId(CONFIG_IMAGE_TAGS_FIELD, route.nonce));
    const action = await performPanelAction(
      () =>
        dependencies.modelOperations.setImageDefaultTags({
          tomoriState: state,
          serverDiscId: context.scope.serverDiscId,
          negative: route.negative,
          rawInput,
        }),
      () => dependencies.resolveScope(context.interaction, true),
    );
    context.scope = action.state ?? context.scope;
    const result = action.result;
    if (result.status === "success") recordModelAction(context, "server-config.workspace.image-tags.set");

    await baseRepaint(context, "image", {
      receipt:
        result.status === "success"
          ? receipt(
              locale,
              "success",
              "commands.config.panel.image_tags_updated_heading",
              result.reset
                ? "commands.config.panel.image_tags_reset_detail"
                : "commands.config.panel.image_tags_updated_detail",
              { tags: formatImageTagsForConfirmation(result.tags) },
            )
          : result.status === "no-tags"
            ? receipt(
                locale,
                "error",
                "commands.config.panel.invalid_input_heading",
                "commands.config.panel.image_tags_empty_detail",
              )
            : result.status === "too-many"
              ? receipt(
                  locale,
                  "error",
                  "commands.config.panel.invalid_input_heading",
                  "commands.config.panel.image_tags_too_many_detail",
                )
              : result.status === "tag-too-long"
                ? receipt(
                    locale,
                    "error",
                    "commands.config.panel.invalid_input_heading",
                    "commands.config.panel.image_tags_too_long_detail",
                  )
                : result.status === "invalid"
                  ? receipt(
                      locale,
                      "error",
                      "commands.config.panel.invalid_input_heading",
                      "commands.config.panel.image_tags_invalid_detail",
                    )
                  : writeFailedReceipt(locale),
    });
    return true;
  }

  if (route.action !== "nai-parameters-submit") return false;

  const modal = context.interaction as ModalSubmitInteraction;
  const action = await performPanelAction(
    () =>
      dependencies.modelOperations.setNaiImageParameters({
        tomoriState: state,
        serverDiscId: context.scope.serverDiscId,
        values: {
          sampler: readSelectValue(context, buildConfigModalFieldId(CONFIG_NAI_SAMPLER_FIELD, route.nonce)) ?? null,
          steps: modal.fields.getTextInputValue(buildConfigModalFieldId(CONFIG_NAI_STEPS_FIELD, route.nonce)),
          scale: modal.fields.getTextInputValue(buildConfigModalFieldId(CONFIG_NAI_SCALE_FIELD, route.nonce)),
          noiseSchedule: readSelectValue(context, buildConfigModalFieldId(CONFIG_NAI_NOISE_FIELD, route.nonce)) ?? null,
          cfgRescale: modal.fields.getTextInputValue(buildConfigModalFieldId(CONFIG_NAI_RESCALE_FIELD, route.nonce)),
        },
      }),
    () => dependencies.resolveScope(context.interaction, true),
  );
  context.scope = action.state ?? context.scope;
  const result = action.result;
  if (result.status === "success") recordModelAction(context, "server-config.workspace.nai-parameters.set");

  await baseRepaint(context, "image", {
    receipt:
      result.status === "success"
        ? receipt(
            locale,
            "success",
            "commands.config.panel.nai_updated_heading",
            "commands.config.panel.nai_updated_detail",
          )
        : result.status === "write-failed"
          ? writeFailedReceipt(locale)
          : receipt(
              locale,
              "error",
              "commands.config.panel.invalid_input_heading",
              "commands.config.panel.nai_invalid_detail",
            ),
  });
  return true;
}

export async function handleConfigModelRoutes(context: ConfigModelRouteContext): Promise<boolean> {
  const page = MODELS_PAGE_BY_ROUTE[context.route.action];
  if (!page) return false;

  const state = serverStateFromScope(context.scope);
  if (!state) {
    await baseRepaint(context, page, { receipt: staleReceipt(context.route.locale) });
    return true;
  }

  switch (page) {
    case "switch":
      return handleSwitchModels(context);
    case "parameters":
      return handleParameters(context);
    case "fallbacks":
      return handleFallbacks(context);
    case "image":
      return handleImageGeneration(context);
    default:
      return false;
  }
}
