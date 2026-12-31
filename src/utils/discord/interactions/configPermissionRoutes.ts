import { ComponentType, type ModalSubmitInteraction } from "discord.js";
import { MOTION_VIEWER_NUMBER_FIELDS, motionViewerConfigSchema, motionViewerEditSchema } from "@/types/motionViewer";
import type { PanelAction } from "@/constants/panelActions";
import type { TomoriState } from "@/types/db/schema";
import {
  buildCapabilitiesManageConfigWritePlan,
  getCapabilitiesManagePermissionDefinitions,
} from "@/utils/discord/manageConfigMapping";
import type { ConfigPanelRoute } from "@/utils/discord/configPanelCatalog";
import { isConfigRouteAuthorized, type ConfigActor } from "@/utils/discord/interactions/configPermissionPolicy";
import {
  repaint,
  staleReceipt,
  type ConfigRepaintOptions,
  type ConfigRouteDependencies,
  type ConfigScope,
  type ConfigPermissionsView,
  missingScopeReceipt,
  outdatedConfigPanelReceipt,
} from "@/utils/discord/interactions/configRouteContext";
import type { GlobalRoutableInteraction } from "@/utils/discord/interactions/routeRegistry";
import {
  CONFIG_PERMISSIONS_CHECKBOX_GROUP_PREFIX,
  CONFIG_PERMISSIONS_CHECKBOX_GROUP_SIZE,
  buildConfigPermissionsManageModal,
  buildMotionViewerModal,
} from "@/utils/discord/ui/configBehaviorModals";
import { buildConfigModalFieldId } from "@/utils/discord/ui/configModals";
import { configRepository } from "@/utils/db/repositories";
import { invalidateTomoriStateCache } from "@/utils/cache/tomoriStateCache";
import { localizer } from "@/utils/text/localizer";
import { replyPanelReceipt } from "@/utils/discord/ui/panel";

export const CONFIG_PERMISSION_MODAL_OPEN_ACTIONS = new Set<ConfigPanelRoute["action"]>([
  "permissions-manage-open",
  "motion-viewer-open",
]);

export const CONFIG_PERMISSION_MODAL_SUBMIT_ACTIONS = new Set<ConfigPanelRoute["action"]>([
  "motion-viewer-submit",
  "permissions-manage-submit",
]);

const CONFIG_PERMISSION_DIRECT_ACTIONS = new Set<ConfigPanelRoute["action"]>([
  "permissions-tool-use-set",
  "permissions-privacy-bypass-set",
]);

function receipt(
  locale: string,
  tone: "success" | "info" | "warning" | "error",
  heading: string,
  detail: string,
): ConfigRepaintOptions["receipt"] {
  return {
    tone,
    heading: localizer(locale, heading),
    detail: localizer(locale, detail),
  };
}

function writeFailed(locale: string): ConfigRepaintOptions["receipt"] {
  return receipt(
    locale,
    "error",
    "commands.config.panel.write_failed_heading",
    "commands.config.panel.write_failed_detail",
  );
}

function stateFromScope(scope: ConfigScope): TomoriState | null {
  return scope.personas[0] ?? null;
}

type ConfigPermissionManageRoute = Extract<
  ConfigPanelRoute,
  { action: "permissions-manage-open" | "permissions-manage-submit" }
>;

export async function loadConfigPermissionsView(state: TomoriState): Promise<ConfigPermissionsView> {
  const definitions = getCapabilitiesManagePermissionDefinitions();
  const definitionStates = Object.fromEntries(
    definitions.map((definition) => [definition.value, definition.getState(state.config)]),
  );
  return {
    capabilities: {
      toolUseEnabled: state.config.tool_use_enabled ?? true,
      includeElevenLabs: true,
      definitionStates,
    },
    privacy: {
      stmPrivacyBypass: state.config.stm_privacy_bypass ?? false,
    },
  };
}

function modal(interaction: GlobalRoutableInteraction): ModalSubmitInteraction {
  return interaction as ModalSubmitInteraction;
}

type PermissionWriteOutcome = {
  receipt: ConfigRepaintOptions["receipt"];
  telemetry?: PanelAction;
};

async function runPermissionWrite(
  interaction: GlobalRoutableInteraction,
  route: ConfigPanelRoute,
  scope: ConfigScope,
  dependencies: ConfigRouteDependencies,
): Promise<PermissionWriteOutcome | null> {
  const state = stateFromScope(scope);
  if (!state) return null;

  if (route.action === "motion-viewer-submit") {
    const submitted = modal(interaction);
    const numbers = MOTION_VIEWER_NUMBER_FIELDS.map(({ key }) => {
      const field = submitted.fields.fields.get(buildConfigModalFieldId(key, route.nonce));
      const raw =
        field?.type === ComponentType.TextInput && typeof field.value === "string" ? field.value.trim() : undefined;
      if (key === "motion_viewer_max_input_mb" && raw === "") return [key, null];
      return [key, raw && /^\d+$/.test(raw) ? Number(raw) : undefined];
    });
    const modeId = buildConfigModalFieldId("motion_viewer_gif_mode", route.nonce);
    const mode = dependencies.takeSelectValue(submitted.id, modeId);
    const modeType = Number(submitted.fields.fields.get(modeId)?.type);
    const parsed = motionViewerConfigSchema.safeParse({
      ...Object.fromEntries(numbers),
      motion_viewer_gif_mode: modeType === ComponentType.RadioGroup ? mode : undefined,
    });
    const size = parsed.data?.motion_viewer_max_input_mb;
    const sizeChanged = size !== state.config.motion_viewer_max_input_mb;
    if (
      !parsed.success ||
      (sizeChanged && !motionViewerEditSchema.shape.motion_viewer_max_input_mb.safeParse(size).success)
    ) {
      return {
        receipt: receipt(
          route.locale,
          "warning",
          "commands.config.panel.invalid_input_heading",
          "commands.config.panel.motion_viewer_invalid",
        ),
      };
    }
    const { motion_viewer_max_input_mb, ...patch } = parsed.data;
    const updated = await configRepository.updateCapabilitiesConfig(
      state.server_id,
      sizeChanged ? { ...patch, motion_viewer_max_input_mb } : patch,
    );
    if (!updated) return { receipt: writeFailed(route.locale) };
    invalidateTomoriStateCache(scope.serverDiscId);
    return {
      receipt: receipt(
        route.locale,
        "success",
        "commands.config.panel.state_updated_heading",
        "commands.config.panel.state_updated_detail",
      ),
    };
  }

  if (route.action === "permissions-tool-use-set") {
    const current = state.config.tool_use_enabled ?? true;
    if (current === route.enabled) {
      return {
        receipt: receipt(
          route.locale,
          "info",
          "commands.config.panel.state_no_changes_heading",
          "commands.config.panel.state_no_changes_detail",
        ),
      };
    }
    const updated = await configRepository.updateCapabilitiesConfig(state.server_id, {
      tool_use_enabled: route.enabled,
    });
    if (!updated) return { receipt: writeFailed(route.locale) };
    invalidateTomoriStateCache(scope.serverDiscId);
    return {
      receipt: receipt(
        route.locale,
        "success",
        "commands.config.panel.state_updated_heading",
        "commands.config.panel.state_updated_detail",
      ),
      telemetry: "server-config.workspace.tool-use.set",
    };
  }

  if (route.action === "permissions-privacy-bypass-set") {
    const current = state.config.stm_privacy_bypass ?? false;
    if (current === route.enabled) {
      return {
        receipt: receipt(
          route.locale,
          "info",
          "commands.config.panel.state_no_changes_heading",
          "commands.config.panel.state_no_changes_detail",
        ),
      };
    }
    const updated = await configRepository.updateChannelScopeConfig(state.server_id, {
      stm_privacy_bypass: route.enabled,
    });
    if (!updated) return { receipt: writeFailed(route.locale) };
    invalidateTomoriStateCache(scope.serverDiscId);
    return {
      receipt: receipt(
        route.locale,
        "success",
        "commands.config.panel.state_updated_heading",
        "commands.config.panel.state_updated_detail",
      ),
      telemetry: "server-config.workspace.stm-privacy-bypass.set",
    };
  }

  if (route.action !== "permissions-manage-submit") return null;

  const submitted = modal(interaction);
  // Older forms without the voice checkbox must not overwrite the saved permission.
  if (!route.includeElevenLabs) {
    return { receipt: staleReceipt(route.locale) };
  }

  const definitions = getCapabilitiesManagePermissionDefinitions({
    includeElevenLabs: route.includeElevenLabs,
    page: route.page,
  }).filter((definition) => definition.page === route.page);
  const selectedValues = new Set<string>();
  const groupCount = Math.ceil(definitions.length / CONFIG_PERMISSIONS_CHECKBOX_GROUP_SIZE);
  for (let groupIndex = 0; groupIndex < groupCount; groupIndex += 1) {
    const values = dependencies.takeCheckboxValues(
      submitted.id,
      buildConfigModalFieldId(`${CONFIG_PERMISSIONS_CHECKBOX_GROUP_PREFIX}_${groupIndex}`, route.nonce),
    );
    if (values === undefined) return { receipt: staleReceipt(route.locale) };
    for (const value of values) selectedValues.add(value);
  }

  const writePlan = buildCapabilitiesManageConfigWritePlan(state.config, selectedValues, {
    includeElevenLabs: route.includeElevenLabs,
    page: route.page,
  });
  if (writePlan.changes.length === 0) {
    return {
      receipt: receipt(
        route.locale,
        "info",
        "commands.config.panel.state_no_changes_heading",
        "commands.config.panel.state_no_changes_detail",
      ),
    };
  }

  const updated = await configRepository[writePlan.method](state.server_id, writePlan.patch);
  if (!updated) return { receipt: writeFailed(route.locale) };
  invalidateTomoriStateCache(scope.serverDiscId);
  return {
    receipt: receipt(
      route.locale,
      "success",
      "commands.config.panel.state_updated_heading",
      "commands.config.panel.state_updated_detail",
    ),
    telemetry: "server-config.workspace.capabilities.set",
  };
}

export async function handleConfigPermissionModalOpen(
  interaction: GlobalRoutableInteraction,
  route: ConfigPanelRoute,
  dependencies: ConfigRouteDependencies,
  actor: ConfigActor,
): Promise<boolean> {
  if (!CONFIG_PERMISSION_MODAL_OPEN_ACTIONS.has(route.action)) return false;
  if (!isConfigRouteAuthorized(route, actor)) {
    await replyPanelReceipt(interaction, {
      tone: "error",
      heading: localizer(route.locale, "commands.config.panel.denied_heading"),
      detail: localizer(route.locale, "commands.config.panel.denied_detail"),
    });
    return true;
  }

  const scope = await dependencies.resolveScope(interaction, false);
  if (!scope) {
    await replyPanelReceipt(interaction, missingScopeReceipt(route.locale, interaction, dependencies));
    return true;
  }
  const state = stateFromScope(scope);
  if (!state) {
    await replyPanelReceipt(interaction, outdatedConfigPanelReceipt(route.locale));
    return true;
  }

  if (route.action === "motion-viewer-open") {
    await dependencies.showModal(
      interaction,
      buildMotionViewerModal(route.locale, dependencies.createNonce(), state.config),
    );
    return true;
  }

  const manageRoute = route as ConfigPermissionManageRoute;
  await dependencies.showModal(
    interaction,
    buildConfigPermissionsManageModal(route.locale, dependencies.createNonce(), manageRoute.page, true, state.config),
  );
  return true;
}

export interface ConfigPermissionRouteContext {
  interaction: GlobalRoutableInteraction;
  route: ConfigPanelRoute;
  scope: ConfigScope;
  dependencies: ConfigRouteDependencies;
}

export async function handleConfigPermissionRoutes(context: ConfigPermissionRouteContext): Promise<boolean> {
  const { interaction, route, scope, dependencies } = context;
  if (
    !CONFIG_PERMISSION_DIRECT_ACTIONS.has(route.action) &&
    !CONFIG_PERMISSION_MODAL_SUBMIT_ACTIONS.has(route.action)
  ) {
    return false;
  }

  const outcome = await runPermissionWrite(interaction, route, scope, dependencies);
  if (!outcome) return false;
  const refreshed = (await dependencies.resolveScope(interaction, true)) ?? scope;
  if (outcome.telemetry && refreshed.internalServerId) {
    dependencies.recordAction({
      action: outcome.telemetry,
      serverId: refreshed.internalServerId,
      userDiscId: interaction.user.id,
    });
  }
  const page =
    route.action === "permissions-privacy-bypass-set"
      ? "rules"
      : route.action === "permissions-manage-submit"
        ? route.page
        : route.action === "motion-viewer-submit"
          ? "motion-viewer"
          : "available-tools";
  await repaint(interaction, {
    locale: route.locale,
    scope: refreshed,
    category: route.action === "permissions-privacy-bypass-set" ? "channels" : "plugins",
    page,
    selectedPersonaId: null,
    receipt: outcome.receipt,
    dependencies,
  });
  return true;
}
