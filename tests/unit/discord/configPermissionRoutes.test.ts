import { beforeAll, describe, expect, it, spyOn } from "bun:test";
import { useEnvSandbox } from "../../helpers/env";
import { ComponentType, type Client } from "discord.js";
import type { TomoriState } from "@/types/db/schema";
import * as tomoriStateCache from "@/utils/cache/tomoriStateCache";
import { configRepository, llmProviderRepo } from "@/utils/db/repositories";
import {
  buildCapabilitiesManageConfigWritePlan,
  getCapabilitiesManagePermissionDefinitions,
} from "@/utils/discord/manageConfigMapping";
import { buildConfigRouteId } from "@/utils/discord/configPanelCatalog";
import { createConfigInteractionRoute } from "@/utils/discord/interactions/configRoutes";
import type {
  ConfigChannelsView,
  ConfigPermissionsView,
  ConfigRouteDependencies,
  ConfigScope,
} from "@/utils/discord/interactions/configRouteContext";
import { InteractionRouteRegistry } from "@/utils/discord/interactions/routeRegistry";
import {
  CONFIG_PERMISSIONS_CHECKBOX_GROUP_PREFIX,
  CONFIG_PERMISSIONS_CHECKBOX_GROUP_SIZE,
  buildConfigPermissionsManageModal,
  buildMotionViewerModal,
} from "@/utils/discord/ui/configBehaviorModals";
import { buildConfigModalFieldId } from "@/utils/discord/ui/configModals";
import { buildConfigPanelPayload } from "@/utils/discord/ui/configPanel";
import { initializeLocalizer, localizer } from "@/utils/text/localizer";
import { createRouteInteraction, type RouteInteraction } from "../../helpers/routeInteraction";
import { localizedProse, localizedCopy } from "../../helpers/localeCases";
import { createLlmRow, createPersona } from "../../helpers/fixtures";

useEnvSandbox(["MAX_GIF_SIZE_MB"]);
beforeAll(async () => initializeLocalizer());

const CLIENT = {} as Client;

function makeState(overrides: Record<string, unknown> = {}): TomoriState {
  return {
    server_id: 9,
    persona_id: 55,
    persona_nickname: "Mirri",
    is_alter: false,
    trigger_words: [],
    attribute_list: [],
    naming_config: { prefixes: {}, suffixes: {}, addressTerms: {} },
    llm: createLlmRow(),
    config: {
      tool_use_enabled: false,
      self_teaching_enabled: true,
      personal_memories_enabled: true,
      user_info_updates_enabled: true,
      emoji_usage_enabled: true,
      sticker_usage_enabled: true,
      web_search_enabled: true,
      manage_message_enabled: true,
      thread_creation_enabled: true,
      dice_rolling_enabled: true,
      task_management_enabled: true,
      cross_channel_messaging_enabled: true,
      conditioning_interactions_enabled: true,
      imagegen_enabled: true,
      danbooru_enabled: true,
      videogen_enabled: true,
      motion_viewer_enabled: true,
      voice_message_enabled: true,
      user_blocking_enabled: true,
      short_term_memory_enabled: true,
      time_awareness_enabled: true,
      stm_privacy_bypass: false,
      ...overrides,
    },
  } as unknown as TomoriState;
}

function buildPermissionsView(state: TomoriState, includeElevenLabs: boolean): ConfigPermissionsView {
  const definitions = getCapabilitiesManagePermissionDefinitions({ includeElevenLabs });
  return {
    capabilities: {
      toolUseEnabled: state.config.tool_use_enabled ?? true,
      includeElevenLabs,
      definitionStates: Object.fromEntries(
        definitions.map((definition) => [definition.value, definition.getState(state.config)]),
      ),
    },
    privacy: { stmPrivacyBypass: state.config.stm_privacy_bypass ?? false },
  };
}

interface HarnessOptions {
  state?: TomoriState;
  includeElevenLabs?: boolean;
  inGuild?: boolean;
  isManager?: boolean;
  checkboxValues?: Map<string, string[] | undefined>;
}

interface Harness {
  state: TomoriState;
  includeElevenLabs: boolean;
  dependencies: Partial<ConfigRouteDependencies>;
  readonly edits: unknown[];
  readonly replies: unknown[];
  modals: unknown[];
  telemetry: string[];
  checkboxReads: string[];
  setInteraction: (interaction: RouteInteraction) => void;
}

function makeHarness(options: HarnessOptions = {}): Harness {
  const state = options.state ?? makeState();
  const includeElevenLabs = options.includeElevenLabs ?? true;
  const inGuild = options.inGuild ?? true;
  const scope: ConfigScope = {
    serverDiscId: inGuild ? "guild-1" : "user-1",
    guildId: inGuild ? "guild-1" : null,
    internalServerId: 9,
    userId: 1,
    actor: { workspaceKind: inGuild ? "guild" : "dm", isManager: inGuild ? (options.isManager ?? true) : true },
    personas: [state],
    readStatus: "fresh",
  };
  const modals: unknown[] = [];
  const telemetry: string[] = [];
  const checkboxReads: string[] = [];
  const checkboxValues = options.checkboxValues ?? new Map<string, string[] | undefined>();
  let interaction: RouteInteraction | undefined;

  return {
    state,
    includeElevenLabs,
    get edits(): unknown[] {
      return interaction?.edits ?? [];
    },
    get replies(): unknown[] {
      return interaction?.replies ?? [];
    },
    modals,
    telemetry,
    checkboxReads,
    setInteraction: (value: RouteInteraction) => {
      interaction = value;
    },
    dependencies: {
      resolveScope: async () => scope,
      getPersonaAvatarData: async () => ({ url: null, files: [] }),
      loadChannelsView: async () =>
        ({
          destinations: {
            thoughtLogChannelId: null,
            welcomeChannelId: null,
            welcomePrompt: null,
            welcomePersonaId: null,
          },
          autoTrigger: { enabledChannels: [], personaOverrides: [], threshold: 0, maxThreshold: 0 },
          rules: { privateChannels: [], roleplayChannels: [], crossChannelBlocklist: [] },
          availableTextChannels: [],
          availableBlocklistChannels: [],
          availableOverrideChannels: [],
          overrides: { selectedChannelId: null, prompt: null, contextNote: null, textModelOverride: null },
        }) as ConfigChannelsView,
      loadPermissionsView: async (current) => buildPermissionsView(current, includeElevenLabs),
      showModal: async (_interaction, payload) => {
        modals.push(payload);
      },
      takeFileUpload: () => undefined,
      takeAvatarUpload: () => undefined,
      takeCheckboxValues: (_interactionId, fieldId) => {
        checkboxReads.push(fieldId);
        return checkboxValues.get(fieldId);
      },
      takeSelectValue: () => undefined,
      recordAction: ({ action }) => {
        telemetry.push(action);
      },
    },
  };
}

function makeInteraction(
  customId: string,
  harness: Harness,
  options: {
    kind?: "button" | "modal";
    inGuild?: boolean;
    isManager?: boolean;
  } = {},
): RouteInteraction {
  const kind = options.kind ?? "button";
  const interaction = createRouteInteraction({
    customId,
    kind,
    guildId: options.inGuild === false ? null : "guild-1",
    isManager: options.isManager ?? true,
  });
  harness.setInteraction(interaction);
  return interaction;
}

async function dispatch(harness: Harness, interaction: RouteInteraction): Promise<void> {
  const registry = new InteractionRouteRegistry([createConfigInteractionRoute(harness.dependencies)]);
  await registry.dispatch(
    CLIENT,
    interaction as unknown as Parameters<ReturnType<typeof createConfigInteractionRoute>["execute"]>[1],
  );
}

function allDefinitionValues(includeElevenLabs = true): string[] {
  return getCapabilitiesManagePermissionDefinitions({ includeElevenLabs }).map((definition) => definition.value);
}

function checkboxValuesFor(
  nonce: string,
  includeElevenLabs: boolean,
  selectedValues: readonly string[],
): Map<string, string[]> {
  const definitions = getCapabilitiesManagePermissionDefinitions({ includeElevenLabs });
  const selected = new Set(selectedValues);
  const values = new Map<string, string[]>();
  for (
    let groupIndex = 0;
    groupIndex < Math.ceil(definitions.length / CONFIG_PERMISSIONS_CHECKBOX_GROUP_SIZE);
    groupIndex += 1
  ) {
    const group = definitions.slice(
      groupIndex * CONFIG_PERMISSIONS_CHECKBOX_GROUP_SIZE,
      (groupIndex + 1) * CONFIG_PERMISSIONS_CHECKBOX_GROUP_SIZE,
    );
    values.set(
      buildConfigModalFieldId(`${CONFIG_PERMISSIONS_CHECKBOX_GROUP_PREFIX}_${groupIndex}`, nonce),
      group.filter((definition) => selected.has(definition.value)).map((definition) => definition.value),
    );
  }
  return values;
}

function findComponentByCustomId(value: unknown, customId: string): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object") return undefined;
  if (Array.isArray(value)) {
    for (const entry of value) {
      const match = findComponentByCustomId(entry, customId);
      if (match) return match;
    }
    return undefined;
  }
  const record = value as Record<string, unknown>;
  if (record.customId === customId) return record;
  for (const entry of Object.values(record)) {
    const match = findComponentByCustomId(entry, customId);
    if (match) return match;
  }
  return undefined;
}

describe("permissions mapping and modal", () => {
  it("uses every presented definition and preserves the two-table partition", () => {
    const definitions = getCapabilitiesManagePermissionDefinitions();
    expect(definitions.map((definition) => [definition.value, definition.table, definition.dbColumn])).toEqual([
      ["selfteaching", "memberPermissions", "self_teaching_enabled"],
      ["userinfo", "capabilities", "user_info_updates_enabled"],
      ["stickerusage", "capabilities", "sticker_usage_enabled"],
      ["websearch", "capabilities", "web_search_enabled"],
      ["managemessage", "capabilities", "manage_message_enabled"],
      ["threadcreation", "capabilities", "thread_creation_enabled"],
      ["imagegen", "capabilities", "imagegen_enabled"],
      ["danbooru", "capabilities", "danbooru_enabled"],
      ["videogen", "capabilities", "videogen_enabled"],
      ["motionviewer", "capabilities", "motion_viewer_enabled"],
      ["voicemessage", "capabilities", "voice_message_enabled"],
      ["userblocking", "capabilities", "user_blocking_enabled"],
      ["dicerolling", "capabilities", "dice_rolling_enabled"],
      ["taskmanagement", "capabilities", "task_management_enabled"],
      ["crosschannelmessaging", "capabilities", "cross_channel_messaging_enabled"],
      ["conditioninginteractions", "capabilities", "conditioning_interactions_enabled"],
      ["personalization", "memberPermissions", "personal_memories_enabled"],
      ["emojiusage", "capabilities", "emoji_usage_enabled"],
      ["timeawareness", "capabilities", "time_awareness_enabled"],
    ]);

    const state = makeState();
    const selected = new Set(allDefinitionValues());
    selected.delete("selfteaching");
    selected.delete("userinfo");
    const plan = buildCapabilitiesManageConfigWritePlan(state.config, selected);
    expect(plan.changes).toHaveLength(2);
    expect(plan.patch.memberPermissions).toEqual({ self_teaching_enabled: false });
    expect(plan.patch.capabilities).toEqual({ user_info_updates_enabled: false });

    const noOp = buildCapabilitiesManageConfigWritePlan(state.config, allDefinitionValues());
    expect(noOp.changes).toEqual([]);
    expect(noOp.patch).toEqual({ capabilities: {}, memberPermissions: {} });

    const withoutElevenLabs = getCapabilitiesManagePermissionDefinitions({ includeElevenLabs: false });
    expect(withoutElevenLabs).toHaveLength(definitions.length - 1);
    expect(withoutElevenLabs.some((definition) => definition.value === "voicemessage")).toBe(false);
  });

  it("builds a page-scoped CheckboxGroup and pins the presented key state", () => {
    const modal = buildConfigPermissionsManageModal(
      "en-US",
      "nonce1234567",
      "available-tools",
      true,
      makeState().config,
    );
    expect(modal.components).toHaveLength(2);
    expect(modal.components.map((component) => (component as { component: { type: number } }).component.type)).toEqual([
      22, 22,
    ]);
    expect(modal.custom_id).toBe(
      buildConfigRouteId({
        action: "permissions-manage-submit",
        locale: "en-US",
        page: "available-tools",
        includeElevenLabs: true,
        nonce: "nonce1234567",
      }),
    );
  });
});

describe("permissions routes", () => {
  it("enforces the host limit, preserves an unchanged override, and resets a blank size to the host default", async () => {
    process.env.MAX_GIF_SIZE_MB = "5";
    const state = createPersona({ config: { motion_viewer_max_input_mb: 7 } });
    const harness = makeHarness({ state });
    harness.dependencies.takeSelectValue = () => "grid";
    const update = spyOn(configRepository, "updateCapabilitiesConfig").mockResolvedValue(true);
    const invalidate = spyOn(tomoriStateCache, "invalidateTomoriStateCache").mockImplementation(() => undefined);
    try {
      const open = makeInteraction(buildConfigRouteId({ action: "motion-viewer-open", locale: "en-US" }), harness);
      await dispatch(harness, open);
      expect(open.deferred).toBe(false);
      const modal = harness.modals[0] as ReturnType<typeof buildMotionViewerModal>;
      const selects = modal.components[0]?.component;
      const modeId = selects?.custom_id;
      if (!modeId) throw new Error("Expected a GIF layout field");
      expect(selects.options?.find((option) => option.default)?.value).toBe("individual");
      const fields = Object.fromEntries(
        modal.components.flatMap(({ component }) =>
          component?.custom_id && typeof component.value === "string" ? [[component.custom_id, component.value]] : [],
        ),
      );
      const sizeField = Object.keys(fields).find((key) => key.includes("motion_viewer_max_input_mb"));
      if (!sizeField) throw new Error("Expected a file size field");
      const inheritedModal = buildMotionViewerModal("en-US", "nonce1234567", createPersona().config);
      const inheritedSize = inheritedModal.components.find(({ component }) =>
        component?.custom_id?.includes("motion_viewer_max_input_mb"),
      );
      expect(inheritedSize?.component?.required).toBe(false);
      expect(inheritedSize?.component?.value).toBeUndefined();
      expect(inheritedSize?.description).toBe(
        localizedCopy("en-US", "commands.config.panel.motion_viewer_max_input_mb_hint", { defaultMb: 5, maxMb: 5 }),
      );
      expect(fields[sizeField]).toBe("7");

      const submit = async (data: Record<string, string>, modeType = ComponentType.RadioGroup) => {
        const interaction = createRouteInteraction({ customId: modal.custom_id, kind: "modal" });
        const submittedFields = Object.entries(data).map(
          ([id, value]) => [id, { type: ComponentType.TextInput, value }] as const,
        );
        Object.assign(interaction.fields, {
          fields: new Map<string, { type: ComponentType; value: string }>([
            ...submittedFields,
            [modeId, { type: modeType, value: "grid" }],
          ]),
        });
        harness.setInteraction(interaction);
        await dispatch(harness, interaction);
        expect(interaction.deferred).toBe(true);
      };
      const { [sizeField]: _size, ...fieldsWithoutSize } = fields;
      await submit(fieldsWithoutSize);
      await submit({ ...fields, [sizeField]: "0" });
      await submit({ ...fields, [sizeField]: "6" });
      await submit({ ...fields, [sizeField]: "5" }, ComponentType.StringSelect);
      expect(update).not.toHaveBeenCalled();
      expect(invalidate).not.toHaveBeenCalled();
      const layout = {
        motion_viewer_gif_mode: "grid",
        motion_viewer_grid_resolution: 1280,
        motion_viewer_frames_per_grid: 9,
        motion_viewer_max_grids: 2,
      };
      await submit(fields);
      expect(update).toHaveBeenLastCalledWith(state.server_id, layout);
      await submit({ ...fields, [sizeField]: "5" });
      expect(update).toHaveBeenLastCalledWith(state.server_id, { ...layout, motion_viewer_max_input_mb: 5 });
      await submit({ ...fields, [sizeField]: "" });
      expect(update).toHaveBeenLastCalledWith(state.server_id, { ...layout, motion_viewer_max_input_mb: null });
      expect(invalidate).toHaveBeenCalledTimes(3);
    } finally {
      update.mockRestore();
      invalidate.mockRestore();
    }
  });

  it("lets managers edit the shared voice permission without an ElevenLabs key", async () => {
    const key = spyOn(llmProviderRepo, "loadSavedProviderConfig").mockResolvedValue(null);
    try {
      const harness = makeHarness({ includeElevenLabs: false });
      const interaction = makeInteraction(
        buildConfigRouteId({ action: "permissions-manage-open", locale: "en-US", page: "available-tools" }),
        harness,
      );
      await dispatch(harness, interaction);

      expect(interaction.deferred).toBe(false);
      expect(harness.modals).toHaveLength(1);
      const modal = harness.modals[0] as {
        components: Array<{ component: { type: number; options: { value: string }[] } }>;
      };
      expect(modal.components.map((component) => component.component.type)).toEqual([22, 22]);
      expect(modal.components.flatMap(({ component }) => component.options).map(({ value }) => value)).toContain(
        "voicemessage",
      );
      expect(modal.components.flatMap(({ component }) => component.options).map(({ value }) => value)).toContain(
        "motionviewer",
      );
    } finally {
      key.mockRestore();
    }
  });

  it("acknowledges before Tool Use writes and invalidates only after success", async () => {
    const events: string[] = [];
    const update = spyOn(configRepository, "updateCapabilitiesConfig").mockImplementation(async (_serverId, patch) => {
      events.push(`write:${String(patch.tool_use_enabled)}`);
      return true;
    });
    const invalidate = spyOn(tomoriStateCache, "invalidateTomoriStateCache").mockImplementation((serverDiscId) => {
      events.push(`invalidate:${serverDiscId}`);
    });
    try {
      const harness = makeHarness({ state: makeState({ tool_use_enabled: false }) });
      const interaction = makeInteraction(
        buildConfigRouteId({ action: "permissions-tool-use-set", locale: "en-US", enabled: true }),
        harness,
      );
      let acknowledged = false;
      update.mockImplementation(async (_serverId, patch) => {
        acknowledged = interaction.deferred || interaction.replied;
        events.push(`write:${String(patch.tool_use_enabled)}`);
        return true;
      });

      await dispatch(harness, interaction);

      expect(acknowledged).toBe(true);
      expect(events).toEqual(["write:true", "invalidate:guild-1"]);
      expect(harness.telemetry).toEqual(["server-config.workspace.tool-use.set"]);
    } finally {
      update.mockRestore();
      invalidate.mockRestore();
    }
  });

  it("does not write or invalidate a no-op state press", async () => {
    const update = spyOn(configRepository, "updateCapabilitiesConfig").mockResolvedValue(true);
    const invalidate = spyOn(tomoriStateCache, "invalidateTomoriStateCache").mockImplementation(() => undefined);
    try {
      const harness = makeHarness({ state: makeState({ tool_use_enabled: true }) });
      const interaction = makeInteraction(
        buildConfigRouteId({ action: "permissions-tool-use-set", locale: "en-US", enabled: true }),
        harness,
      );
      await dispatch(harness, interaction);

      expect(update).not.toHaveBeenCalled();
      expect(invalidate).not.toHaveBeenCalled();
      expect(harness.telemetry).toEqual([]);
      expect(harness.edits).toHaveLength(1);
    } finally {
      update.mockRestore();
      invalidate.mockRestore();
    }
  });

  it("keeps the manage write acknowledged, partitioned, and invalidated", async () => {
    const events: string[] = [];
    const update = spyOn(configRepository, "updateCapabilitiesAndMemberPermissionsConfig").mockResolvedValue(true);
    const invalidate = spyOn(tomoriStateCache, "invalidateTomoriStateCache").mockImplementation(() => {
      events.push("invalidate");
    });
    const key = spyOn(llmProviderRepo, "loadSavedProviderConfig").mockResolvedValue({
      api_key: Buffer.from("synthetic-key"),
    } as never);
    try {
      const state = makeState();
      const selectedValues = allDefinitionValues().filter((value) => value !== "selfteaching" && value !== "userinfo");
      const harness = makeHarness({
        state,
        includeElevenLabs: true,
        checkboxValues: checkboxValuesFor("nonce1234567", true, selectedValues),
      });
      const interaction = makeInteraction(
        buildConfigRouteId({
          action: "permissions-manage-submit",
          locale: "en-US",
          page: "available-tools",
          includeElevenLabs: true,
          nonce: "nonce1234567",
        }),
        harness,
        { kind: "modal" },
      );
      let acknowledged = false;
      update.mockImplementation(async (_serverId, patch) => {
        acknowledged = interaction.deferred || interaction.replied;
        events.push("write");
        expect(patch).toEqual({
          memberPermissions: { self_teaching_enabled: false },
          capabilities: { user_info_updates_enabled: false },
        });
        return true;
      });

      await dispatch(harness, interaction);

      expect(acknowledged).toBe(true);
      expect(events).toEqual(["write", "invalidate"]);
      expect(update).toHaveBeenCalledTimes(1);
      expect(invalidate).toHaveBeenCalledTimes(1);
      expect(harness.telemetry).toEqual(["server-config.workspace.capabilities.set"]);
    } finally {
      update.mockRestore();
      invalidate.mockRestore();
      key.mockRestore();
    }
  });

  it("writes only Context Additions without changing Available Tools", async () => {
    const events: string[] = [];
    const update = spyOn(configRepository, "updateCapabilitiesAndMemberPermissionsConfig").mockResolvedValue(true);
    const invalidate = spyOn(tomoriStateCache, "invalidateTomoriStateCache").mockImplementation(() => {
      events.push("invalidate");
    });
    const key = spyOn(llmProviderRepo, "loadSavedProviderConfig").mockResolvedValue({
      api_key: Buffer.from("synthetic-key"),
    } as never);
    try {
      const selectedValues = getCapabilitiesManagePermissionDefinitions({ page: "context-additions" })
        .map((definition) => definition.value)
        .filter((value) => value !== "personalization");
      const harness = makeHarness({
        checkboxValues: new Map([
          [buildConfigModalFieldId(`${CONFIG_PERMISSIONS_CHECKBOX_GROUP_PREFIX}_0`, "nonce1234567"), selectedValues],
        ]),
      });
      const interaction = makeInteraction(
        buildConfigRouteId({
          action: "permissions-manage-submit",
          locale: "en-US",
          page: "context-additions",
          includeElevenLabs: true,
          nonce: "nonce1234567",
        }),
        harness,
        { kind: "modal" },
      );
      let acknowledged = false;
      update.mockImplementation(async (_serverId, patch) => {
        acknowledged = interaction.deferred || interaction.replied;
        events.push("write");
        expect(patch).toEqual({
          memberPermissions: { personal_memories_enabled: false },
          capabilities: {},
        });
        return true;
      });

      await dispatch(harness, interaction);

      expect(acknowledged).toBe(true);
      expect(events).toEqual(["write", "invalidate"]);
      expect(JSON.stringify(harness.edits.at(-1))).toContain("context-additions");
    } finally {
      update.mockRestore();
      invalidate.mockRestore();
      key.mockRestore();
    }
  });

  it("does not write or invalidate when the manage selection preserves every state", async () => {
    const update = spyOn(configRepository, "updateCapabilitiesAndMemberPermissionsConfig").mockResolvedValue(true);
    const invalidate = spyOn(tomoriStateCache, "invalidateTomoriStateCache").mockImplementation(() => undefined);
    const key = spyOn(llmProviderRepo, "loadSavedProviderConfig").mockResolvedValue({
      api_key: Buffer.from("synthetic-key"),
    } as never);
    try {
      const harness = makeHarness({
        state: makeState(),
        includeElevenLabs: true,
        checkboxValues: checkboxValuesFor("nonce1234567", true, allDefinitionValues()),
      });
      const interaction = makeInteraction(
        buildConfigRouteId({
          action: "permissions-manage-submit",
          locale: "en-US",
          page: "available-tools",
          includeElevenLabs: true,
          nonce: "nonce1234567",
        }),
        harness,
        { kind: "modal" },
      );

      await dispatch(harness, interaction);

      expect(update).not.toHaveBeenCalled();
      expect(invalidate).not.toHaveBeenCalled();
      expect(harness.telemetry).toEqual([]);
      expect(harness.edits).toHaveLength(1);
    } finally {
      update.mockRestore();
      invalidate.mockRestore();
      key.mockRestore();
    }
  });

  it("treats an empty selection as valid while a missing group is stale", async () => {
    const update = spyOn(configRepository, "updateCapabilitiesAndMemberPermissionsConfig").mockResolvedValue(true);
    const key = spyOn(llmProviderRepo, "loadSavedProviderConfig").mockResolvedValue({
      api_key: Buffer.from("synthetic-key"),
    } as never);
    try {
      const emptyHarness = makeHarness({
        checkboxValues: checkboxValuesFor("nonce1234567", true, []),
      });
      const emptyInteraction = makeInteraction(
        buildConfigRouteId({
          action: "permissions-manage-submit",
          locale: "en-US",
          page: "available-tools",
          includeElevenLabs: true,
          nonce: "nonce1234567",
        }),
        emptyHarness,
        { kind: "modal" },
      );
      await dispatch(emptyHarness, emptyInteraction);
      expect(update).toHaveBeenCalledTimes(1);

      update.mockClear();
      const staleHarness = makeHarness({
        checkboxValues: new Map(),
      });
      const staleInteraction = makeInteraction(
        buildConfigRouteId({
          action: "permissions-manage-submit",
          locale: "en-US",
          page: "available-tools",
          includeElevenLabs: true,
          nonce: "nonce1234567",
        }),
        staleHarness,
        { kind: "modal" },
      );
      await dispatch(staleHarness, staleInteraction);
      expect(update).not.toHaveBeenCalled();
      expect(staleHarness.edits).toHaveLength(1);
    } finally {
      update.mockRestore();
      key.mockRestore();
    }
  });

  it("rejects presented-set drift before writing", async () => {
    const update = spyOn(configRepository, "updateCapabilitiesAndMemberPermissionsConfig").mockResolvedValue(true);
    const key = spyOn(llmProviderRepo, "loadSavedProviderConfig").mockResolvedValue(null);
    try {
      const harness = makeHarness({
        includeElevenLabs: true,
        checkboxValues: checkboxValuesFor("nonce1234567", true, allDefinitionValues()),
      });
      const interaction = makeInteraction(
        buildConfigRouteId({
          action: "permissions-manage-submit",
          locale: "en-US",
          page: "available-tools",
          includeElevenLabs: true,
          nonce: "nonce1234567",
        }),
        harness,
        { kind: "modal" },
      );
      await dispatch(harness, interaction);

      expect(update).not.toHaveBeenCalled();
      expect(harness.telemetry).toEqual([]);
      expect(harness.edits).toHaveLength(1);
    } finally {
      update.mockRestore();
      key.mockRestore();
    }
  });

  it("writes Privacy only for a manager and denies all three writes to a member", async () => {
    const events: string[] = [];
    let privacyInteraction: ReturnType<typeof makeInteraction> | undefined;
    let privacyAcknowledged = false;
    const updatePrivacy = spyOn(configRepository, "updateChannelScopeConfig").mockImplementation(async () => {
      privacyAcknowledged = privacyInteraction?.deferred || privacyInteraction?.replied || false;
      events.push("write");
      return true;
    });
    const updateTool = spyOn(configRepository, "updateCapabilitiesConfig").mockResolvedValue(true);
    const updateManage = spyOn(configRepository, "updateCapabilitiesAndMemberPermissionsConfig").mockResolvedValue(
      true,
    );
    const invalidate = spyOn(tomoriStateCache, "invalidateTomoriStateCache").mockImplementation(() => {
      events.push("invalidate");
    });
    const key = spyOn(llmProviderRepo, "loadSavedProviderConfig").mockResolvedValue({
      api_key: Buffer.from("synthetic-key"),
    } as never);
    try {
      const manager = makeHarness({ state: makeState({ stm_privacy_bypass: false }) });
      privacyInteraction = makeInteraction(
        buildConfigRouteId({ action: "permissions-privacy-bypass-set", locale: "en-US", enabled: true }),
        manager,
      );
      await dispatch(manager, privacyInteraction);
      expect(privacyAcknowledged).toBe(true);
      expect(events).toEqual(["write", "invalidate"]);
      expect(updatePrivacy).toHaveBeenCalledWith(9, { stm_privacy_bypass: true });
      expect(JSON.stringify(manager.edits.at(-1))).toContain("rules");
      expect(JSON.stringify(manager.edits.at(-1))).toContain(
        localizer("en-US", "commands.config.panel.channels_rules_stm_sharing_title"),
      );

      for (const route of [
        { action: "permissions-tool-use-set", locale: "en-US", enabled: true },
        { action: "permissions-privacy-bypass-set", locale: "en-US", enabled: true },
        {
          action: "permissions-manage-submit",
          locale: "en-US",
          page: "available-tools",
          includeElevenLabs: true,
          nonce: "nonce1234567",
        },
      ] as const) {
        const member = makeHarness({ isManager: false, checkboxValues: checkboxValuesFor("nonce1234567", true, []) });
        const memberInteraction = makeInteraction(buildConfigRouteId(route), member, {
          kind: route.action === "permissions-manage-submit" ? "modal" : "button",
          isManager: false,
        });
        await dispatch(member, memberInteraction);
      }

      expect(updateTool).not.toHaveBeenCalled();
      expect(updateManage).not.toHaveBeenCalled();
      expect(invalidate).toHaveBeenCalledTimes(1);
    } finally {
      updatePrivacy.mockRestore();
      updateTool.mockRestore();
      updateManage.mockRestore();
      invalidate.mockRestore();
      key.mockRestore();
    }
  });

  it("keeps Capabilities available in DMs while denying Privacy", async () => {
    const updateTool = spyOn(configRepository, "updateCapabilitiesConfig").mockResolvedValue(true);
    const updatePrivacy = spyOn(configRepository, "updateChannelScopeConfig").mockResolvedValue(true);
    try {
      const dm = makeHarness({ inGuild: false, state: makeState({ tool_use_enabled: false }) });
      const capabilities = makeInteraction(
        buildConfigRouteId({ action: "permissions-tool-use-set", locale: "en-US", enabled: true }),
        dm,
        { inGuild: false },
      );
      await dispatch(dm, capabilities);
      expect(updateTool).toHaveBeenCalledTimes(1);

      const privacy = makeInteraction(
        buildConfigRouteId({ action: "permissions-privacy-bypass-set", locale: "en-US", enabled: true }),
        dm,
        { inGuild: false },
      );
      await dispatch(dm, privacy);
      expect(updatePrivacy).not.toHaveBeenCalled();
    } finally {
      updateTool.mockRestore();
      updatePrivacy.mockRestore();
    }
  });
});

describe("Plugins and Channel Rules panels", () => {
  it("renders page-partitioned capabilities, state controls, and Channel Rules privacy", () => {
    const state = makeState({ tool_use_enabled: true, stm_privacy_bypass: true });
    const view = buildPermissionsView(state, true);
    const payload = buildConfigPanelPayload({
      locale: "en-US",
      actor: { workspaceKind: "guild", isManager: true },
      category: "plugins",
      page: "available-tools",
      personas: [state],
      selectedPersonaId: null,
      readStatus: "fresh",
      permissionsView: view,
    });
    const serialized = JSON.stringify(payload);
    const capabilityDots = (serialized.match(/🟢/gu)?.length ?? 0) + (serialized.match(/🔴/gu)?.length ?? 0);
    expect(capabilityDots).toBe(getCapabilitiesManagePermissionDefinitions({ page: "available-tools" }).length);
    const description = serialized.search(
      localizedProse("en-US", "commands.config.panel.plugins_tool_use_description"),
    );
    const control = serialized.indexOf("perm-tool-use-set");
    const effect = serialized.search(localizedProse("en-US", "commands.config.panel.plugins_tool_use_on"));
    expect(description).toBeGreaterThanOrEqual(0);
    expect(control).toBeGreaterThan(description);
    expect(effect).toBeGreaterThan(control);
    const toolOffState = makeState({ tool_use_enabled: false });
    const toolOffSerialized = JSON.stringify(
      buildConfigPanelPayload({
        locale: "en-US",
        actor: { workspaceKind: "guild", isManager: true },
        category: "plugins",
        page: "available-tools",
        personas: [toolOffState],
        selectedPersonaId: null,
        readStatus: "fresh",
        permissionsView: buildPermissionsView(toolOffState, true),
      }),
    );
    expect(toolOffSerialized.match(/~~/gu)?.length).toBe(capabilityDots * 2);
    const contextSerialized = JSON.stringify(
      buildConfigPanelPayload({
        locale: "en-US",
        actor: { workspaceKind: "guild", isManager: true },
        category: "plugins",
        page: "context-additions",
        personas: [state],
        selectedPersonaId: null,
        readStatus: "fresh",
        permissionsView: view,
      }),
    );
    const contextDots = (contextSerialized.match(/🟢/gu)?.length ?? 0) + (contextSerialized.match(/🔴/gu)?.length ?? 0);
    expect(contextDots).toBe(3);
    expect(contextSerialized).toContain("Self-Debug");
    expect(contextSerialized).not.toContain("~~");

    const channelsView: ConfigChannelsView = {
      destinations: {
        thoughtLogChannelId: null,
        welcomeChannelId: null,
        welcomePrompt: null,
        welcomePersonaId: null,
      },
      autoTrigger: { enabledChannels: [], personaOverrides: [], threshold: 0, maxThreshold: 0 },
      rules: { privateChannels: [], roleplayChannels: [], crossChannelBlocklist: [] },
      availableTextChannels: [],
      availableBlocklistChannels: [],
      availableOverrideChannels: [],
      overrides: { selectedChannelId: null, prompt: null, contextNote: null, textModelOverride: null },
    };
    const privacySerialized = JSON.stringify(
      buildConfigPanelPayload({
        locale: "en-US",
        actor: { workspaceKind: "guild", isManager: true },
        category: "channels",
        page: "rules",
        personas: [state],
        selectedPersonaId: null,
        readStatus: "fresh",
        permissionsView: view,
        channelsView,
      }),
    );
    expect(privacySerialized).toContain(localizer("en-US", "commands.config.panel.channels_rules_stm_sharing_title"));
    expect(privacySerialized).toContain("/memories");

    const stalePayload = buildConfigPanelPayload({
      locale: "en-US",
      actor: { workspaceKind: "guild", isManager: true },
      category: "plugins",
      page: "available-tools",
      personas: [state],
      selectedPersonaId: null,
      readStatus: "stale",
      permissionsView: view,
    });
    for (const action of [
      { action: "permissions-tool-use-set", locale: "en-US", enabled: false },
      { action: "permissions-tool-use-set", locale: "en-US", enabled: true },
      { action: "permissions-manage-open", locale: "en-US", page: "available-tools" },
      { action: "permissions-privacy-bypass-set", locale: "en-US", enabled: false },
      { action: "permissions-privacy-bypass-set", locale: "en-US", enabled: true },
    ] as const) {
      const targetPayload = action.action.startsWith("permissions-privacy")
        ? buildConfigPanelPayload({
            locale: "en-US",
            actor: { workspaceKind: "guild", isManager: true },
            category: "channels",
            page: "rules",
            personas: [state],
            selectedPersonaId: null,
            readStatus: "stale",
            permissionsView: view,
            channelsView,
          })
        : stalePayload;
      const component = findComponentByCustomId(targetPayload, buildConfigRouteId(action));
      expect(component?.disabled).toBe(true);
    }
  });
});
