import { checkFormPages, checkPageChanges, formPersonas, formButton } from "../../helpers/personaFormPages";
import type { RawModalPayload } from "@/utils/discord/ui/configModals";
import { humanizerSettingsFromDegree, pickHumanizerSettings } from "@/constants/humanizer";
import { type HumanizerCheckboxGroup, humanizerCheckboxFieldName } from "@/utils/discord/humanizerOptions";
import { beforeAll, describe, expect, it, spyOn } from "bun:test";
import { ChannelType, ComponentType, type Client } from "discord.js";
import {
  serverStmConfigSchema,
  type RandomTriggerRow,
  type ServerStmConfigRow,
  type TomoriState,
} from "@/types/db/schema";
import * as shortTermMemoryCache from "@/utils/cache/shortTermMemoryCache";
import * as tomoriStateCache from "@/utils/cache/tomoriStateCache";
import { configRepository, serverScheduleRepository } from "@/utils/db/repositories";
import { shortTermMemoryRepository } from "@/utils/db/repositories/ShortTermMemoryRepository";
import {
  CONFIG_PERSONA_SELECT_PAGE_SIZE,
  CONFIG_RANDOM_TRIGGER_CHECKBOX_CAPACITY,
  CONFIG_ROUTE_CODECS,
  buildConfigRouteId,
  computeRandomTriggerRemoveFingerprint,
  parseConfigPanelRoute,
} from "@/utils/discord/configPanelCatalog";
import { createConfigInteractionRoute } from "@/utils/discord/interactions/configRoutes";
import type { ConfigRouteDependencies, ConfigScope } from "@/utils/discord/interactions/configRouteContext";
import {
  InteractionRouteRegistry,
  parseInteractionRoute,
  type GlobalRoutableInteraction,
} from "@/utils/discord/interactions/routeRegistry";
import { dispatchGlobalInteraction } from "@/utils/discord/interactions/router";
import { buildConfigModalFieldId, CONFIG_PERSONA_PROMPT_PART_FIELDS } from "@/utils/discord/ui/configModals";
import {
  BEHAVIOR_COOLDOWN_LENGTH_FIELD,
  BEHAVIOR_COOLDOWN_TYPE_FIELD,
  BEHAVIOR_FETCH_LIMIT_FIELD,
  BEHAVIOR_HUMANIZER_FIELD,
  BEHAVIOR_PRESET_BUILT_IN,
  BEHAVIOR_PRESET_FIELD,
  BEHAVIOR_RANDOM_CHANNEL_FIELD,
  BEHAVIOR_RANDOM_PERSONA_FIELD,
  BEHAVIOR_RANDOM_PROMPT_FIELD,
  BEHAVIOR_RANDOM_SETTINGS_FIELD,
  buildBehaviorCooldownModal,
  buildBehaviorMemoryTaggingModal,
  buildBehaviorNoticeVisibilityModal,
  buildBehaviorStmParametersModal,
  BEHAVIOR_STM_CATEGORY_PREFIX,
  BEHAVIOR_STM_CONTENT_DEPTH_FIELD,
  BEHAVIOR_STM_CRUDE_MESSAGES_FIELD,
  BEHAVIOR_STM_REFRESH_CADENCE_FIELD,
  BEHAVIOR_STM_RENDER_MODE_FIELD,
  BEHAVIOR_STM_SUMMARIZER_INSTRUCTIONS_FIELD,
  buildBehaviorToolContextModal,
  buildBehaviorToolTriggerAddModal,
  buildBehaviorToolTriggerRemoveModal,
  buildBehaviorHumanizerModal,
  buildBehaviorRandomAddModal,
  buildBehaviorRandomRemoveModal,
} from "@/utils/discord/ui/configBehaviorModals";
import { DEFAULT_STM_REFRESH_CADENCE, DEFAULT_STM_SUMMARIZER_INSTRUCTIONS } from "@/utils/memory/stmSummarizer";
import { initializeLocalizer, localizer } from "@/utils/text/localizer";
import { TOOL_NOTICE_DEFINITIONS } from "@/constants/toolNotices";
import { localizedCopy, localizedProse } from "../../helpers/localeCases";
import { collectTextDisplays } from "../../helpers/panelLimits";
import {
  createInteractionRecorder,
  createRouteInteraction,
  type RouteInteraction,
} from "../../helpers/routeInteraction";

beforeAll(async () => initializeLocalizer());

const CLIENT = {} as Client;

type ConfigInteraction = Parameters<ReturnType<typeof createConfigInteractionRoute>["execute"]>[1];

function makeState(): TomoriState {
  return {
    server_id: 9,
    persona_id: 55,
    persona_nickname: "Mirri",
    is_alter: false,
    trigger_words: [],
    naming_config: { prefixes: {}, suffixes: {}, addressTerms: {} },
    attribute_list: [],
    sample_dialogues_in: [],
    sample_dialogues_out: [],
    config: {
      system_prompt: "Old prompt",
      context_note: null,
      context_note_depth: 0,
      ...humanizerSettingsFromDegree(1),
      message_fetch_limit: 80,
      timezone_offset: 0,
      cascade_limit: 3,
      match_limit: 3,
      deliberate_trigger_mode: false,
      always_reply_enabled: false,
      cooldown_type: 0,
      cooldown_length: 5,
      fast_regeneration_retry_enabled: false,
      fast_regeneration_continue_enabled: false,
    },
  } as unknown as TomoriState;
}

function makeRandomTrigger(): RandomTriggerRow & { trigger_id: number } {
  return {
    trigger_id: 9,
    server_id: 9,
    channel_disc_id: "channel-1",
    persona_id: 55,
    timer_hours: 2,
    random_offset_range: 1,
    chance_percent: 40,
    silence_threshold_hours: null,
    respond_to_self: false,
    custom_prompt: null,
    failure_threshold: null,
    consecutive_failures: 0,
    next_trigger_at: new Date("2026-01-01T00:00:00Z"),
  };
}

interface Harness {
  dependencies: Partial<ConfigRouteDependencies>;
  scope: ConfigScope;
  readonly edits: unknown[];
  readonly replies: unknown[];
  modals: RawModalPayload[];
  deferredAtWrite: boolean[];
  telemetry: string[];
  selectValues: Map<string, Map<string, string>>;
  checkboxValues: Map<string, Map<string, string[]>>;
  record: (interaction: RouteInteraction) => void;
}

function makeHarness(inGuild = true): Harness {
  const state = makeState();
  const scope: ConfigScope = {
    serverDiscId: inGuild ? "guild-1" : "user-1",
    guildId: inGuild ? "guild-1" : null,
    internalServerId: 9,
    userId: 1,
    actor: { workspaceKind: inGuild ? "guild" : "dm", isManager: true },
    personas: [state],
    readStatus: "fresh",
  };
  const recorder = createInteractionRecorder();
  const harness: Harness = {
    scope,
    get edits() {
      return recorder.edits;
    },
    get replies() {
      return recorder.replies;
    },
    modals: [],
    deferredAtWrite: [],
    telemetry: [],
    selectValues: new Map(),
    checkboxValues: new Map(),
    dependencies: {
      resolveScope: async () => scope,
      loadTriggerAccess: async () => ({ channels: [], roles: [], personaChannels: [] }),
      getPersonaAvatarData: async () => ({ url: null, files: [] }),
      createNonce: () => "nonce1234567",
      showModal: async (_interaction, payload) => {
        harness.modals.push(payload);
      },
      takeFileUpload: () => undefined,
      takeAvatarUpload: () => undefined,
      takeCheckboxValues: (interactionId: string, fieldId: string) => {
        const stored = harness.checkboxValues.get(interactionId);
        return stored ? stored.get(fieldId) : [];
      },
      takeSelectValue: (interactionId: string, fieldId: string) =>
        harness.selectValues.get(interactionId)?.get(fieldId),
      recordAction: ({ action }) => {
        harness.telemetry.push(action);
      },
      loadBehaviorView: async (current) => ({
        general: {
          responsePrefill: null,
          prefillBlocker: null,
          prefillModelName: "gemini-2.5-flash",
          systemPrompt: current.config.system_prompt ?? null,
          contextNote: current.config.context_note ?? null,
          contextNoteDepth: current.config.context_note_depth ?? 0,
          humanizer: pickHumanizerSettings(current.config),
          messageFetchLimit: current.config.message_fetch_limit ?? 80,
          timezoneOffset: current.config.timezone_offset ?? 0,
        },
        trigger: {
          randomTriggers: [],
          cascadeLimit: current.config.cascade_limit ?? 3,
          matchLimit: current.config.match_limit ?? 3,
          deliberateTriggerMode: current.config.deliberate_trigger_mode ?? false,
          alwaysReplyEnabled: current.config.always_reply_enabled ?? false,
          cooldownType: current.config.cooldown_type ?? 0,
          cooldownLength: current.config.cooldown_length ?? 5,
          fastRegenerationRetryEnabled: current.config.fast_regeneration_retry_enabled,
          fastRegenerationContinueEnabled: current.config.fast_regeneration_continue_enabled,
        },
      }),
      loadPermissionsView: async () => ({
        capabilities: { toolUseEnabled: true, includeElevenLabs: true, definitionStates: {} },
        privacy: { stmPrivacyBypass: false },
      }),
    },
    record: recorder.record,
  };
  return harness;
}

function makeInteraction(
  harness: Harness,
  customId: string,
  options: {
    kind?: "button" | "modal" | "select";
    fields?: Record<string, string>;
    componentTypes?: Record<string, number>;
    selectValues?: Record<string, string>;
    checkboxValues?: Record<string, string[]>;
    values?: string[];
    isManager?: boolean;
    inGuild?: boolean;
    onFollowUp?: () => void;
  } = {},
): RouteInteraction {
  const kind = options.kind ?? "button";
  const interactionId = "interaction-1";
  harness.selectValues.set(interactionId, new Map(Object.entries(options.selectValues ?? {})));
  if (options.checkboxValues) {
    harness.checkboxValues.set(interactionId, new Map(Object.entries(options.checkboxValues)));
  } else {
    harness.checkboxValues.delete(interactionId);
  }

  const interaction = createRouteInteraction({
    customId,
    kind: kind === "select" ? "string-select" : kind,
    guildId: options.inGuild === false ? null : "guild-1",
    isManager: options.isManager ?? true,
    values: options.values ?? [],
    overrides: { id: interactionId },
  });
  // Routes that resolve a chosen channel look it up in the guild cache, so the lounge the routes
  // repaint from has to be present there.
  interaction.guild?.channels.cache.set("channel-1", { type: ChannelType.GuildText, name: "lounge" });

  // The route checks each submitted component's type by custom id because discord.js keys all
  // components together, so this map adds the component type the shared factory omits.
  const submittedFields = options.fields ?? {};
  const fieldRows = new Map(
    Object.entries(submittedFields).map(([fieldId, value]) => [
      fieldId,
      { customId: fieldId, type: options.componentTypes?.[fieldId] ?? ComponentType.TextInput, value },
    ]),
  );
  interaction.fields = {
    fields: fieldRows as unknown as RouteInteraction["fields"]["fields"],
    getTextInputValue: (fieldId: string) => submittedFields[fieldId] ?? "",
  };
  if (options.onFollowUp) {
    const recordFollowUp = interaction.followUp;
    interaction.followUp = async (payload?: unknown) => {
      options.onFollowUp?.();
      return recordFollowUp(payload);
    };
  }

  harness.record(interaction);
  return interaction;
}

async function dispatch(harness: Harness, interaction: RouteInteraction): Promise<void> {
  const registry = new InteractionRouteRegistry([createConfigInteractionRoute(harness.dependencies)]);
  await registry.dispatch(CLIENT, interaction as unknown as ConfigInteraction);
}

function collectRawComponentTypes(value: unknown): number[] {
  if (Array.isArray(value)) return value.flatMap(collectRawComponentTypes);
  if (typeof value !== "object" || value === null) return [];
  const record = value as Record<string, unknown>;
  return [
    ...(typeof record.type === "number" ? [record.type] : []),
    ...Object.values(record).flatMap(collectRawComponentTypes),
  ];
}

function collectModalFieldTypes(payload: unknown): Map<string, number> {
  const types = new Map<string, number>();

  const walk = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const entry of value) walk(entry);
      return;
    }
    if (typeof value !== "object" || value === null) return;

    const record = value as Record<string, unknown>;
    if (typeof record.custom_id === "string" && typeof record.type === "number") {
      types.set(record.custom_id, record.type);
    }
    for (const entry of Object.values(record)) walk(entry);
  };

  walk(payload);
  return types;
}

const D9_WIRE_CONTRACT: ReadonlyArray<readonly [string, Parameters<typeof buildConfigRouteId>[0]]> = [
  ["config:v2:beh-prompt-open:en-US", { action: "behavior-prompt-open", locale: "en-US" }],
  [
    "config:v2:beh-prompt-sub:en-US:nonce1234567",
    { action: "behavior-prompt-submit", locale: "en-US", nonce: "nonce1234567" },
  ],
  ["config:v2:beh-preset-open:en-US", { action: "behavior-preset-open", locale: "en-US" }],
  [
    "config:v2:beh-preset-sub:en-US:nonce1234567",
    { action: "behavior-preset-submit", locale: "en-US", nonce: "nonce1234567" },
  ],
  ["config:v2:beh-prompt-remove:en-US", { action: "behavior-prompt-remove", locale: "en-US" }],
  ["config:v2:beh-prefill-open:en-US", { action: "behavior-prefill-open", locale: "en-US" }],
  [
    "config:v2:beh-prefill-sub:en-US:nonce1234567",
    { action: "behavior-prefill-submit", locale: "en-US", nonce: "nonce1234567" },
  ],
  ["config:v2:beh-context-open:en-US", { action: "behavior-context-open", locale: "en-US" }],
  [
    "config:v2:beh-context-sub:en-US:nonce1234567",
    { action: "behavior-context-submit", locale: "en-US", nonce: "nonce1234567" },
  ],
  ["config:v2:beh-humanizer-open:en-US", { action: "behavior-humanizer-open", locale: "en-US" }],
  [
    "config:v2:beh-humanizer-sub:en-US:nonce1234567",
    { action: "behavior-humanizer-submit", locale: "en-US", nonce: "nonce1234567" },
  ],
  ["config:v2:beh-fetch-open:en-US", { action: "behavior-fetch-open", locale: "en-US" }],
  [
    "config:v2:beh-fetch-sub:en-US:nonce1234567",
    { action: "behavior-fetch-submit", locale: "en-US", nonce: "nonce1234567" },
  ],
  ["config:v2:beh-timezone-open:en-US", { action: "behavior-timezone-open", locale: "en-US" }],
  [
    "config:v2:beh-timezone-sub:en-US:nonce1234567",
    { action: "behavior-timezone-submit", locale: "en-US", nonce: "nonce1234567" },
  ],
  ["config:v2:beh-random-add-open:en-US", { action: "behavior-random-add-open", locale: "en-US" }],
  [
    "config:v2:behavior-random-add-page-open:en-US:2:abcd1234",
    { action: "behavior-random-add-page-open", locale: "en-US", index: 2, fp: "abcd1234" },
  ],
  [
    "config:v2:beh-random-add-sub:en-US:nonce1234567",
    { action: "behavior-random-add-submit", locale: "en-US", nonce: "nonce1234567" },
  ],
  ["config:v2:beh-random-rem-open:en-US", { action: "behavior-random-remove-open", locale: "en-US" }],
  ["config:v2:beh-random-rem-open:en-US:1250", { action: "behavior-random-remove-open", locale: "en-US", start: 1250 }],
  ["config:v2:beh-random-rem-select:en-US", { action: "behavior-random-remove-select", locale: "en-US" }],
  ["config:v2:beh-random-rem-page:en-US:1250", { action: "behavior-random-remove-page", locale: "en-US", start: 1250 }],
  ["config:v2:beh-random-rem-cancel:en-US", { action: "behavior-random-remove-cancel", locale: "en-US" }],
  [
    "config:v2:beh-random-rem-cancel:en-US:1250",
    { action: "behavior-random-remove-cancel", locale: "en-US", start: 1250 },
  ],
  [
    "config:v2:beh-random-rem-sub:en-US:1250:abcd1234:nonce1234567",
    { action: "behavior-random-remove-submit", locale: "en-US", start: 1250, fp: "abcd1234", nonce: "nonce1234567" },
  ],
  ["config:v2:beh-limits-open:en-US", { action: "behavior-limits-open", locale: "en-US" }],
  [
    "config:v2:beh-limits-sub:en-US:nonce1234567",
    { action: "behavior-limits-submit", locale: "en-US", nonce: "nonce1234567" },
  ],
  ["config:v2:beh-dtm-set:en-US:1", { action: "behavior-dtm-set", locale: "en-US", enabled: true }],
  ["config:v2:beh-always-set:en-US:0", { action: "behavior-always-set", locale: "en-US", enabled: false }],
  ["config:v2:beh-retry-set:en-US:1", { action: "behavior-retry-set", locale: "en-US", enabled: true }],
  ["config:v2:beh-continue-set:en-US:0", { action: "behavior-continue-set", locale: "en-US", enabled: false }],
  ["config:v2:beh-cooldown-open:en-US", { action: "behavior-cooldown-open", locale: "en-US" }],
  [
    "config:v2:beh-cooldown-sub:en-US:nonce1234567",
    { action: "behavior-cooldown-submit", locale: "en-US", nonce: "nonce1234567" },
  ],
];

describe("config Behavior routes", () => {
  it("opens the access editor from Trigger Behavior and retries a failed read without showing empty lists", async () => {
    const harness = makeHarness();
    const shortcut = buildConfigRouteId({
      action: "category",
      locale: "en-US",
      category: "behavior",
      page: "trigger-access",
    });
    const page = buildConfigRouteId({ action: "page", locale: "en-US", category: "behavior", page: "general" });
    harness.dependencies.loadTriggerAccess = async () => ({
      channels: [],
      roles: [{ server_id: 9, role_disc_id: "111" }],
      personaChannels: [
        { server_id: 9, persona_id: 55, channel_disc_id: "222" },
        { server_id: 9, persona_id: 55, channel_disc_id: "333" },
      ],
    });
    await dispatch(harness, makeInteraction(harness, page, { kind: "select", values: ["trigger"] }));
    const summary = JSON.stringify(harness.edits.at(-1));
    expect(summary).toContain(shortcut);
    expect(summary).toMatch(localizedProse("en-US", "commands.config.panel.trigger_access_personas", { count: 1 }));
    expect(summary).toMatch(localizedProse("en-US", "commands.config.panel.trigger_access_roles", { count: 1 }));
    harness.dependencies.loadTriggerAccess = async () => null;
    await dispatch(harness, makeInteraction(harness, shortcut));
    const unavailable = JSON.stringify(harness.edits.at(-1));
    expect(unavailable).toMatch(localizedProse("en-US", "commands.config.panel.unavailable"));
    expect(unavailable).not.toContain("whitelist-channel-add-open");
    const retry = buildConfigRouteId({
      action: "retry",
      locale: "en-US",
      category: "behavior",
      page: "trigger-access",
      personaId: harness.scope.personas[0].persona_id,
    });
    expect(unavailable).toContain(retry);
    harness.dependencies.loadTriggerAccess = async () => ({ channels: [], roles: [], personaChannels: [] });
    await dispatch(harness, makeInteraction(harness, retry));
    expect(JSON.stringify(harness.edits.at(-1))).toContain("moderation:v2:whitelist-channel-add-open");
  });

  it("routes a v1 Config control to the stale-version outdated-panel path", async () => {
    const harness = makeHarness();
    const staleInteraction = makeInteraction(harness, "config:v1:beh-prompt-open:en-US");

    await dispatchGlobalInteraction(CLIENT, staleInteraction as unknown as GlobalRoutableInteraction);

    expect(harness.replies).toHaveLength(1);
    expect(collectTextDisplays(harness.replies[0]).join("\n")).toMatch(
      localizedProse("en-US", "commands.config.panel.outdated_panel", { command: "/config" }),
    );
  });

  it("writes Self-Debug through the real route and repaints Context Additions", async () => {
    const events: string[] = [];
    const update = spyOn(configRepository, "updateChatConfig").mockImplementation(async (_serverId, patch) => {
      events.push("write");
      expect(patch).toEqual({ self_debug_enabled: true });
      return true;
    });
    const invalidate = spyOn(tomoriStateCache, "invalidateTomoriStateCache").mockImplementation(() => {
      events.push("invalidate");
    });
    try {
      const harness = makeHarness();
      const interaction = makeInteraction(
        harness,
        buildConfigRouteId({ action: "behavior-self-debug-set", locale: "en-US", enabled: true }),
      );
      let acknowledged = false;
      update.mockImplementation(async (_serverId, patch) => {
        acknowledged = interaction.deferred || interaction.replied;
        events.push("write");
        expect(patch).toEqual({ self_debug_enabled: true });
        return true;
      });

      await dispatch(harness, interaction);

      expect(acknowledged).toBe(true);
      expect(events).toEqual(["write", "invalidate"]);
      expect(harness.telemetry).toEqual(["server-config.workspace.self-debug.set"]);
      expect(JSON.stringify(harness.edits.at(-1))).toContain("context-additions");
    } finally {
      update.mockRestore();
      invalidate.mockRestore();
    }
  });

  it("writes Automatic STM Summarization to the capabilities table and repaints Memory", async () => {
    const events: string[] = [];
    const update = spyOn(configRepository, "updateCapabilitiesConfig").mockImplementation(async (_serverId, patch) => {
      events.push("write");
      expect(patch).toEqual({ short_term_memory_enabled: true });
      return true;
    });
    const invalidate = spyOn(tomoriStateCache, "invalidateTomoriStateCache").mockImplementation(() => {
      events.push("invalidate");
    });
    try {
      const harness = makeHarness();
      const interaction = makeInteraction(
        harness,
        buildConfigRouteId({ action: "behavior-stm-enabled-set", locale: "en-US", enabled: true }),
      );

      await dispatch(harness, interaction);

      expect(events).toEqual(["write", "invalidate"]);
      expect(harness.telemetry).toEqual(["server-config.workspace.capabilities.set"]);
      expect(JSON.stringify(harness.edits.at(-1))).toContain("behavior:memory");
    } finally {
      update.mockRestore();
      invalidate.mockRestore();
    }
  });

  it("round-trips the literal D9 custom-ID wire contract", () => {
    for (const [customId, expected] of D9_WIRE_CONTRACT) {
      const parsed = parseInteractionRoute(customId);
      expect(parsed).not.toBeNull();
      if (!parsed) throw new Error(`D9 route did not parse: ${customId}`);
      expect(parseConfigPanelRoute(parsed)).toEqual(expected);
      expect(buildConfigRouteId(expected)).toBe(customId);
    }
  });

  it("pins every D9 action to its literal wire token and field order", () => {
    const expected: Record<string, { wireToken: string; fields: string[] }> = {
      "behavior-prompt-open": { wireToken: "beh-prompt-open", fields: [] },
      "behavior-prompt-submit": { wireToken: "beh-prompt-sub", fields: ["nonce"] },
      "behavior-preset-open": { wireToken: "beh-preset-open", fields: [] },
      "behavior-preset-submit": { wireToken: "beh-preset-sub", fields: ["nonce"] },
      "behavior-prompt-remove": { wireToken: "beh-prompt-remove", fields: [] },
      "behavior-prefill-open": { wireToken: "beh-prefill-open", fields: [] },
      "behavior-prefill-submit": { wireToken: "beh-prefill-sub", fields: ["nonce"] },
      "behavior-context-open": { wireToken: "beh-context-open", fields: [] },
      "behavior-context-submit": { wireToken: "beh-context-sub", fields: ["nonce"] },
      "behavior-humanizer-open": { wireToken: "beh-humanizer-open", fields: [] },
      "behavior-humanizer-submit": { wireToken: "beh-humanizer-sub", fields: ["nonce"] },
      "behavior-fetch-open": { wireToken: "beh-fetch-open", fields: [] },
      "behavior-fetch-submit": { wireToken: "beh-fetch-sub", fields: ["nonce"] },
      "behavior-timezone-open": { wireToken: "beh-timezone-open", fields: [] },
      "behavior-timezone-submit": { wireToken: "beh-timezone-sub", fields: ["nonce"] },
      "behavior-random-add-open": { wireToken: "beh-random-add-open", fields: [] },
      "behavior-random-add-page-open": { wireToken: "behavior-random-add-page-open", fields: ["index", "fp"] },
      "behavior-random-add-submit": { wireToken: "beh-random-add-sub", fields: ["nonce"] },
      "behavior-random-remove-open": { wireToken: "beh-random-rem-open", fields: ["start"] },
      "behavior-random-remove-select": { wireToken: "beh-random-rem-select", fields: [] },
      "behavior-random-remove-page": { wireToken: "beh-random-rem-page", fields: ["start"] },
      "behavior-random-remove-cancel": { wireToken: "beh-random-rem-cancel", fields: ["start"] },
      "behavior-random-remove-submit": { wireToken: "beh-random-rem-sub", fields: ["start", "fp", "nonce"] },
      "behavior-limits-open": { wireToken: "beh-limits-open", fields: [] },
      "behavior-limits-submit": { wireToken: "beh-limits-sub", fields: ["nonce"] },
      "behavior-dtm-set": { wireToken: "beh-dtm-set", fields: ["enabled"] },
      "behavior-always-set": { wireToken: "beh-always-set", fields: ["enabled"] },
      "behavior-retry-set": { wireToken: "beh-retry-set", fields: ["enabled"] },
      "behavior-continue-set": { wireToken: "beh-continue-set", fields: ["enabled"] },
      "behavior-cooldown-open": { wireToken: "beh-cooldown-open", fields: [] },
      "behavior-cooldown-submit": { wireToken: "beh-cooldown-sub", fields: ["nonce"] },
      "behavior-tool-mode-set": { wireToken: "beh-tool-mode-set", fields: ["enabled"] },
      "behavior-tool-context-open": { wireToken: "beh-tool-context-open", fields: [] },
      "behavior-tool-context-submit": { wireToken: "beh-tool-context-sub", fields: ["nonce"] },
      "behavior-tool-trigger-add-open": { wireToken: "beh-tool-trigger-add-open", fields: [] },
      "behavior-tool-trigger-add-submit": { wireToken: "beh-tool-trigger-add-sub", fields: ["nonce"] },
      "behavior-tool-trigger-remove-open": { wireToken: "beh-tool-trigger-remove-open", fields: [] },
      "behavior-tool-trigger-remove-submit": { wireToken: "beh-tool-trigger-remove-sub", fields: ["nonce"] },
      "behavior-send-limit-open": { wireToken: "beh-send-limit-open", fields: [] },
      "behavior-send-limit-submit": { wireToken: "beh-send-limit-sub", fields: ["nonce"] },
      "behavior-self-debug-set": { wireToken: "beh-self-debug-set", fields: ["enabled"] },
      "behavior-notice-visibility-open": { wireToken: "beh-notices-open", fields: [] },
      "behavior-notice-visibility-submit": { wireToken: "beh-notices-sub", fields: ["nonce"] },
      "behavior-notice-verbosity-set": { wireToken: "beh-notice-verbosity-set", fields: ["verbosity"] },
      "behavior-speech-transcripts-set": { wireToken: "beh-transcripts-set", fields: ["enabled"] },
      "behavior-memory-tagging-open": { wireToken: "beh-memory-tag-open", fields: [] },
      "behavior-memory-tagging-submit": { wireToken: "beh-memory-tag-sub", fields: ["nonce"] },
      "behavior-stm-enabled-set": { wireToken: "beh-stm-enabled-set", fields: ["enabled"] },
      "behavior-stm-parameters-open": { wireToken: "beh-stm-params-open", fields: [] },
      "behavior-stm-parameters-submit": { wireToken: "beh-stm-params-sub", fields: ["nonce"] },
      "behavior-stm-categories-open": { wireToken: "beh-stm-categories-open", fields: [] },
      "behavior-stm-categories-submit": { wireToken: "beh-stm-categories-sub", fields: ["nonce"] },
      "behavior-stm-prompt-open": { wireToken: "beh-stm-prompt-open", fields: [] },
      "behavior-stm-prompt-submit": { wireToken: "beh-stm-prompt-sub", fields: ["nonce"] },
    };

    expect(Object.keys(expected).sort()).toEqual(
      Object.keys(CONFIG_ROUTE_CODECS)
        .filter((action) => action.startsWith("behavior-"))
        .sort(),
    );
    for (const [action, contract] of Object.entries(expected)) {
      const codec = CONFIG_ROUTE_CODECS[action as keyof typeof CONFIG_ROUTE_CODECS];
      expect(codec.wireToken).toBe(contract.wireToken);
      expect<string[]>(codec.fields.map((field) => field.key)).toEqual(contract.fields);
    }
  });

  it("never renders a field the write path reads as text as a radio group", () => {
    // Reading a radio group with getTextInputValue fails discord.js's type check at runtime,
    // so pinning the raw component types catches builder-route mismatches in tests.
    const nonce = "nonce1234567";
    const humanizerFields = collectModalFieldTypes(
      buildBehaviorHumanizerModal("en-US", nonce, humanizerSettingsFromDegree(1)),
    );
    const cooldownFields = collectModalFieldTypes(buildBehaviorCooldownModal("en-US", nonce, 0, 5));

    expect(
      humanizerFields.get(
        buildConfigModalFieldId(humanizerCheckboxFieldName(BEHAVIOR_HUMANIZER_FIELD, "streaming"), nonce),
      ),
    ).toBe(22);
    expect(cooldownFields.get(buildConfigModalFieldId(BEHAVIOR_COOLDOWN_TYPE_FIELD, nonce))).toBe(21);
    expect(cooldownFields.get(buildConfigModalFieldId(BEHAVIOR_COOLDOWN_LENGTH_FIELD, nonce))).toBe(4);
  });

  it("emits literal raw modal component types for Behavior inputs", () => {
    const addModal = buildBehaviorRandomAddModal("en-US", "nonce1234567", [makeState()]);
    const humanizerModal = buildBehaviorHumanizerModal("en-US", "nonce1234567", humanizerSettingsFromDegree(1));
    const removeModal = buildBehaviorRandomRemoveModal("en-US", "nonce1234567", "abcd1234", 0, [makeRandomTrigger()]);
    const addTypes = collectRawComponentTypes(addModal);
    const humanizerTypes = collectRawComponentTypes(humanizerModal);
    const removeTypes = collectRawComponentTypes(removeModal);
    const experimentalTypes = collectRawComponentTypes(buildBehaviorToolContextModal("en-US", "nonce1234567", 4));
    const triggerTypes = collectRawComponentTypes(buildBehaviorToolTriggerAddModal("en-US", "nonce1234567"));
    const triggerRemoveTypes = collectRawComponentTypes(
      buildBehaviorToolTriggerRemoveModal("en-US", "nonce1234567", { image: ["draw it"] }),
    );
    const noticeTypes = collectRawComponentTypes(buildBehaviorNoticeVisibilityModal("en-US", "nonce1234567", []));
    const memoryTypes = collectRawComponentTypes(buildBehaviorMemoryTaggingModal("en-US", "nonce1234567", false, true));
    const stmTypes = collectRawComponentTypes(buildBehaviorStmParametersModal("en-US", "nonce1234567", null));

    expect(addTypes).toContain(18);
    expect(addTypes).toContain(8);
    expect(addTypes).toContain(22);
    expect(addTypes).toContain(4);
    expect(humanizerTypes).toContain(18);
    expect(humanizerTypes).toContain(22);
    expect(removeTypes).toContain(18);
    expect(removeTypes).toContain(22);
    expect(experimentalTypes).toContain(4);
    expect(triggerTypes).toContain(3);
    expect(triggerRemoveTypes).toContain(22);
    expect(noticeTypes).toContain(22);
    expect(memoryTypes).toContain(21);
    expect(stmTypes).toContain(21);

    const fiftyTriggerEntries = Object.fromEntries(
      ["image", "video", "voice", "reminder", "search"].map((target) => [
        target,
        Array.from({ length: 10 }, (_unused, index) => `trigger-${index}`),
      ]),
    );
    expect(buildBehaviorToolTriggerRemoveModal("en-US", "nonce1234567", fiftyTriggerEntries).components).toHaveLength(
      5,
    );
  });

  function randomScenario(harness: Harness) {
    return {
      openId: buildConfigRouteId({ action: "behavior-random-add-open", locale: "en-US" }),
      capacity: 24,
      modals: harness.modals,
      setPersonas: (rows: TomoriState[]) => {
        harness.scope.personas = rows;
      },
      dispatch: (interaction: RouteInteraction) => dispatch(harness, interaction),
    };
  }

  it.each([24, 25, 40, 1000])("opens each random trigger page for %i personas", async (count) => {
    const triggerCount = spyOn(serverScheduleRepository, "getServerTriggerCount").mockResolvedValue(0);
    try {
      await checkFormPages(randomScenario(makeHarness()), count);
    } finally {
      triggerCount.mockRestore();
    }
  });

  it("checks random trigger page labels after a roster change", async () => {
    const triggerCount = spyOn(serverScheduleRepository, "getServerTriggerCount").mockResolvedValue(0);
    try {
      await checkPageChanges(randomScenario(makeHarness()));
    } finally {
      triggerCount.mockRestore();
    }
  });

  it("acknowledges before a permitted DM General write", async () => {
    const harness = makeHarness(false);
    const nonce = "nonce1234567";
    const fields = Object.fromEntries(
      CONFIG_PERSONA_PROMPT_PART_FIELDS.map((field, index) => [
        buildConfigModalFieldId(field, nonce),
        index === 0 ? "New prompt" : "",
      ]),
    );
    const interaction = makeInteraction(
      harness,
      buildConfigRouteId({ action: "behavior-prompt-submit", locale: "en-US", nonce }),
      { kind: "modal", fields, inGuild: false },
    );
    const update = spyOn(configRepository, "updateChatConfig").mockImplementation(async () => {
      harness.deferredAtWrite.push(interaction.deferred || interaction.replied);
      return true;
    });
    await dispatch(harness, interaction);
    expect(harness.deferredAtWrite).toEqual([true]);
    expect(update).toHaveBeenCalledTimes(1);
    update.mockRestore();
  });

  it("refuses system prompt edits from a stale panel while a SillyTavern preset is active", async () => {
    const harness = makeHarness(true);
    const loadBase = harness.dependencies.loadBehaviorView;
    harness.dependencies.loadBehaviorView = async (current) => {
      // biome-ignore lint/style/noNonNullAssertion: makeHarness always supplies the loader
      const base = await loadBase!(current);
      return { ...base, general: { ...base.general, activeStPresetName: "Juno RP" } };
    };
    const update = spyOn(configRepository, "updateChatConfig").mockResolvedValue(true);
    for (const action of ["behavior-prompt-open", "behavior-preset-open"] as const) {
      const interaction = makeInteraction(harness, buildConfigRouteId({ action, locale: "en-US" }));
      await dispatch(harness, interaction);
      expect(collectTextDisplays(harness.replies.at(-1)).join("\n")).toMatch(
        localizedProse("en-US", "commands.config.panel.system_prompt_st_preset_locked_detail"),
      );
    }
    await dispatch(
      harness,
      makeInteraction(harness, buildConfigRouteId({ action: "behavior-prompt-remove", locale: "en-US" })),
    );
    expect(harness.modals).toHaveLength(0);
    expect(update).not.toHaveBeenCalled();
    update.mockRestore();
  });

  it("denies a forged guild-member General write without touching the repository", async () => {
    const harness = makeHarness(true);
    const update = spyOn(configRepository, "updateChatConfig").mockResolvedValue(true);
    const updateTrigger = spyOn(configRepository, "updateTriggerBehaviorConfig").mockResolvedValue(true);
    await dispatch(
      harness,
      makeInteraction(
        harness,
        buildConfigRouteId({ action: "behavior-fetch-submit", locale: "en-US", nonce: "nonce1234567" }),
        {
          kind: "modal",
          isManager: false,
          fields: { [buildConfigModalFieldId(BEHAVIOR_FETCH_LIMIT_FIELD, "nonce1234567")]: "60" },
        },
      ),
    );
    await dispatch(
      harness,
      makeInteraction(harness, buildConfigRouteId({ action: "behavior-dtm-set", locale: "en-US", enabled: false }), {
        isManager: false,
      }),
    );
    expect(update).not.toHaveBeenCalled();
    expect(updateTrigger).not.toHaveBeenCalled();
    update.mockRestore();
    updateTrigger.mockRestore();
  });

  it("denies Timezone and all Trigger routes in a DM", async () => {
    const harness = makeHarness(false);
    const updateChat = spyOn(configRepository, "updateChatConfig").mockResolvedValue(true);
    const updateTrigger = spyOn(configRepository, "updateTriggerBehaviorConfig").mockResolvedValue(true);
    await dispatch(
      harness,
      makeInteraction(
        harness,
        buildConfigRouteId({ action: "behavior-timezone-submit", locale: "en-US", nonce: "nonce1234567" }),
        {
          kind: "modal",
          inGuild: false,
          fields: { [buildConfigModalFieldId("behavior_timezone", "nonce1234567")]: "8" },
        },
      ),
    );
    await dispatch(
      harness,
      makeInteraction(harness, buildConfigRouteId({ action: "behavior-dtm-set", locale: "en-US", enabled: true }), {
        inGuild: false,
      }),
    );
    expect(updateChat).not.toHaveBeenCalled();
    expect(updateTrigger).not.toHaveBeenCalled();
    updateChat.mockRestore();
    updateTrigger.mockRestore();
  });

  it("reads the humanizer toggles from the checkbox store, not from the modal text fields", async () => {
    // Humanizer toggles render as a checkbox group, so submitting a text field with the same
    // prefix must leave the setting untouched rather than reading as all off.
    const harness = makeHarness(false);
    const update = spyOn(configRepository, "updateChatConfig").mockResolvedValue(true);
    const field = buildConfigModalFieldId(BEHAVIOR_HUMANIZER_FIELD, "nonce1234567");
    await dispatch(
      harness,
      makeInteraction(
        harness,
        buildConfigRouteId({ action: "behavior-humanizer-submit", locale: "en-US", nonce: "nonce1234567" }),
        { kind: "modal", inGuild: false, fields: { [field]: "3" }, checkboxValues: {} },
      ),
    );
    expect(update).not.toHaveBeenCalled();
    expect(harness.edits.length).toBeGreaterThan(0);
    update.mockRestore();
  });

  it("writes the checked humanizer toggles and reports them", async () => {
    const harness = makeHarness(false);
    const update = spyOn(configRepository, "updateChatConfig").mockResolvedValue(true);
    const field = (group: HumanizerCheckboxGroup) =>
      buildConfigModalFieldId(humanizerCheckboxFieldName(BEHAVIOR_HUMANIZER_FIELD, group), "nonce1234567");
    await dispatch(
      harness,
      makeInteraction(
        harness,
        buildConfigRouteId({ action: "behavior-humanizer-submit", locale: "en-US", nonce: "nonce1234567" }),
        {
          kind: "modal",
          inGuild: false,
          checkboxValues: {
            [field("streaming")]: ["humanizer_streaming_enabled"],
            [field("requires_streaming")]: [],
            [field("other")]: ["humanizer_lowercase_enabled"],
          },
        },
      ),
    );
    expect(update).toHaveBeenCalledWith(9, { ...humanizerSettingsFromDegree(1), humanizer_lowercase_enabled: true });
    expect(harness.telemetry).toContain("server-config.workspace.humanizer.set");
    update.mockRestore();
  });

  it("rejects a dependent humanizer toggle whose parent is unchecked", async () => {
    const harness = makeHarness(false);
    const update = spyOn(configRepository, "updateChatConfig").mockResolvedValue(true);
    const field = (group: HumanizerCheckboxGroup) =>
      buildConfigModalFieldId(humanizerCheckboxFieldName(BEHAVIOR_HUMANIZER_FIELD, group), "nonce1234567");
    await dispatch(
      harness,
      makeInteraction(
        harness,
        buildConfigRouteId({ action: "behavior-humanizer-submit", locale: "en-US", nonce: "nonce1234567" }),
        {
          kind: "modal",
          inGuild: false,
          checkboxValues: {
            [field("streaming")]: [],
            [field("requires_streaming")]: ["humanizer_pacing_enabled"],
            [field("other")]: [],
          },
        },
      ),
    );
    expect(update).not.toHaveBeenCalled();
    expect(harness.telemetry).not.toContain("server-config.workspace.humanizer.set");
    update.mockRestore();
  });

  it("opens the preset modal with the built-in default first even when the catalog is empty", async () => {
    const harness = makeHarness();
    const presets = spyOn(configRepository, "loadSystemPromptPresets").mockResolvedValue([]);
    try {
      await dispatch(
        harness,
        makeInteraction(harness, buildConfigRouteId({ action: "behavior-preset-open", locale: "en-US" })),
      );

      expect(harness.modals).toHaveLength(1);
      const select = (harness.modals[0] as { components: Array<{ component: { options: Array<{ value: string }> } }> })
        .components[0]?.component;
      expect(select?.options.map((option) => option.value)).toEqual([BEHAVIOR_PRESET_BUILT_IN]);
    } finally {
      presets.mockRestore();
    }
  });

  it("clears the custom prompt to NULL when the built-in default is chosen", async () => {
    const harness = makeHarness();
    const events: string[] = [];
    const update = spyOn(configRepository, "updateChatConfig").mockImplementation(async (_serverId, patch) => {
      events.push("write");
      expect(patch).toEqual({ system_prompt: null });
      return true;
    });
    const invalidate = spyOn(tomoriStateCache, "invalidateTomoriStateCache").mockImplementation(() => {
      events.push("invalidate");
    });
    const presets = spyOn(configRepository, "loadSystemPromptPresets").mockResolvedValue([]);
    const field = buildConfigModalFieldId(BEHAVIOR_PRESET_FIELD, "nonce1234567");
    try {
      await dispatch(
        harness,
        makeInteraction(
          harness,
          buildConfigRouteId({ action: "behavior-preset-submit", locale: "en-US", nonce: "nonce1234567" }),
          { kind: "modal", selectValues: { [field]: BEHAVIOR_PRESET_BUILT_IN } },
        ),
      );

      expect(events).toEqual(["write", "invalidate"]);
      expect(harness.telemetry).toEqual(["server-config.workspace.system-prompt.remove"]);
    } finally {
      update.mockRestore();
      invalidate.mockRestore();
      presets.mockRestore();
    }
  });

  it("does not write when the built-in default is chosen and no custom prompt is set", async () => {
    const harness = makeHarness();
    (harness.scope.personas[0] as TomoriState).config.system_prompt = null;
    const update = spyOn(configRepository, "updateChatConfig").mockResolvedValue(true);
    const presets = spyOn(configRepository, "loadSystemPromptPresets").mockResolvedValue([]);
    const field = buildConfigModalFieldId(BEHAVIOR_PRESET_FIELD, "nonce1234567");
    try {
      await dispatch(
        harness,
        makeInteraction(
          harness,
          buildConfigRouteId({ action: "behavior-preset-submit", locale: "en-US", nonce: "nonce1234567" }),
          { kind: "modal", selectValues: { [field]: BEHAVIOR_PRESET_BUILT_IN } },
        ),
      );

      expect(update).not.toHaveBeenCalled();
      expect(harness.telemetry).toEqual([]);
    } finally {
      update.mockRestore();
      presets.mockRestore();
    }
  });

  it("rejects a humanizer submission whose value is missing from the store", async () => {
    const harness = makeHarness(false);
    const update = spyOn(configRepository, "updateChatConfig").mockResolvedValue(true);
    await dispatch(
      harness,
      makeInteraction(
        harness,
        buildConfigRouteId({ action: "behavior-humanizer-submit", locale: "en-US", nonce: "nonce1234567" }),
        { kind: "modal", inGuild: false, checkboxValues: {} },
      ),
    );
    expect(update).not.toHaveBeenCalled();
    expect(harness.edits.length).toBeGreaterThan(0);
    update.mockRestore();
  });

  it("treats an already selected direct trigger state as a no-op", async () => {
    const harness = makeHarness(true);
    const update = spyOn(configRepository, "updateTriggerBehaviorConfig").mockResolvedValue(true);
    await dispatch(
      harness,
      makeInteraction(harness, buildConfigRouteId({ action: "behavior-dtm-set", locale: "en-US", enabled: false })),
    );
    expect(update).not.toHaveBeenCalled();
    update.mockRestore();
  });

  it("writes each reply reaction setting independently after acknowledging", async () => {
    const harness = makeHarness(true);
    const invalidate = spyOn(tomoriStateCache, "invalidateTomoriStateCache").mockImplementation(() => {});
    const update = spyOn(configRepository, "updateTriggerBehaviorConfig").mockResolvedValue(true);
    try {
      for (const [action, column] of [
        ["behavior-retry-set", "fast_regeneration_retry_enabled"],
        ["behavior-continue-set", "fast_regeneration_continue_enabled"],
      ] as const) {
        const interaction = makeInteraction(harness, buildConfigRouteId({ action, locale: "en-US", enabled: true }));
        update.mockImplementation(async (_serverId, patch) => {
          expect(interaction.deferred || interaction.replied).toBe(true);
          expect(patch).toEqual({ [column]: true });
          return true;
        });
        await dispatch(harness, interaction);
        expect(update).toHaveBeenLastCalledWith(9, { [column]: true });
        expect(invalidate).toHaveBeenLastCalledWith(harness.scope.serverDiscId);
      }
    } finally {
      update.mockRestore();
      invalidate.mockRestore();
    }
  });

  it("acknowledges before writing Deliberate Tool Mode", async () => {
    const harness = makeHarness(true);
    const interaction = makeInteraction(
      harness,
      buildConfigRouteId({ action: "behavior-tool-mode-set", locale: "en-US", enabled: true }),
    );
    const update = spyOn(configRepository, "updateTriggerBehaviorConfig").mockImplementation(
      async (_serverId, patch) => {
        harness.deferredAtWrite.push(interaction.deferred || interaction.replied);
        expect(patch).toEqual({ deliberate_tool_mode: true });
        return true;
      },
    );
    await dispatch(harness, interaction);
    expect(harness.deferredAtWrite).toEqual([true]);
    update.mockRestore();
  });

  it("adds a normalized custom tool trigger through the dedicated add flow", async () => {
    const harness = makeHarness(true);
    const nonce = "nonce1234567";
    harness.dependencies.takeSelectValue = (_interactionId, fieldId) =>
      fieldId === buildConfigModalFieldId("behavior_tool_trigger_target", nonce) ? "image" : undefined;
    const update = spyOn(configRepository, "updateTriggerBehaviorConfig").mockImplementation(
      async (_serverId, patch) => {
        harness.deferredAtWrite.push(true);
        expect(patch).toEqual({ deliberate_tool_triggers: { image: ["draw it"] } });
        return true;
      },
    );
    await dispatch(
      harness,
      makeInteraction(
        harness,
        buildConfigRouteId({ action: "behavior-tool-trigger-add-submit", locale: "en-US", nonce }),
        {
          kind: "modal",
          fields: {
            [buildConfigModalFieldId("behavior_tool_trigger_literal", nonce)]: "  Draw   It  ",
            [buildConfigModalFieldId("behavior_tool_trigger_regex", nonce)]: "",
          },
        },
      ),
    );
    expect(harness.deferredAtWrite).toEqual([true]);
    expect(update).toHaveBeenCalledTimes(1);
    update.mockRestore();
  });

  it("keeps the explicit no-write result when removal exceeds fifty triggers", async () => {
    const harness = makeHarness(true);
    const state = harness.scope.personas[0];
    if (!state) throw new Error("Test harness has no persona");
    state.config.deliberate_tool_triggers = Object.fromEntries(
      Array.from({ length: 51 }, (_unused, index) => [`target-${index}`, [`trigger-${index}`]]),
    );
    const update = spyOn(configRepository, "updateTriggerBehaviorConfig").mockResolvedValue(true);
    await dispatch(
      harness,
      makeInteraction(harness, buildConfigRouteId({ action: "behavior-tool-trigger-remove-open", locale: "en-US" })),
    );
    expect(harness.modals).toHaveLength(0);
    expect(harness.replies).toHaveLength(1);
    expect(update).not.toHaveBeenCalled();
    update.mockRestore();
  });

  it("does not record telemetry when a D10 write fails", async () => {
    const harness = makeHarness(true);
    const state = harness.scope.personas[0];
    if (!state) throw new Error("Test harness has no persona");
    state.config.send_message_limit = 4;
    const update = spyOn(configRepository, "updateChatConfig").mockResolvedValue(false);
    await dispatch(
      harness,
      makeInteraction(
        harness,
        buildConfigRouteId({ action: "behavior-send-limit-submit", locale: "en-US", nonce: "nonce1234567" }),
        {
          kind: "modal",
          fields: { [buildConfigModalFieldId("behavior_send_limit", "nonce1234567")]: "8" },
        },
      ),
    );
    expect(update).toHaveBeenCalledTimes(1);
    expect(harness.telemetry).toEqual([]);
    update.mockRestore();
  });

  it("denies both Notices writes to an ordinary guild member", async () => {
    const harness = makeHarness(true);
    const updateNotice = spyOn(configRepository, "updateNoticeEmbedsConfig").mockResolvedValue(true);
    const updateSpeech = spyOn(configRepository, "updateSpeechConfig").mockResolvedValue(true);
    await dispatch(
      harness,
      makeInteraction(harness, buildConfigRouteId({ action: "behavior-notice-visibility-open", locale: "en-US" }), {
        isManager: false,
      }),
    );
    await dispatch(
      harness,
      makeInteraction(
        harness,
        buildConfigRouteId({ action: "behavior-speech-transcripts-set", locale: "en-US", enabled: true }),
        { isManager: false },
      ),
    );
    expect(updateNotice).not.toHaveBeenCalled();
    expect(updateSpeech).not.toHaveBeenCalled();
    updateNotice.mockRestore();
    updateSpeech.mockRestore();
  });

  it("treats unchecked custom tool triggers as removals", async () => {
    const harness = makeHarness(true);
    const state = harness.scope.personas[0];
    if (!state) throw new Error("Test harness has no persona");
    state.config.deliberate_tool_triggers = { image: ["draw it"] };
    harness.dependencies.takeCheckboxValues = () => [];
    const update = spyOn(configRepository, "updateTriggerBehaviorConfig").mockImplementation(
      async (_serverId, patch) => {
        harness.deferredAtWrite.push(true);
        expect(patch).toEqual({ deliberate_tool_triggers: {} });
        return true;
      },
    );
    await dispatch(
      harness,
      makeInteraction(
        harness,
        buildConfigRouteId({ action: "behavior-tool-trigger-remove-submit", locale: "en-US", nonce: "nonce1234567" }),
        { kind: "modal" },
      ),
    );
    expect(update).toHaveBeenCalledTimes(1);
    update.mockRestore();
  });

  it("persists the complement of unchecked notice choices", async () => {
    const harness = makeHarness(true);
    harness.dependencies.takeCheckboxValues = () => [];
    const update = spyOn(configRepository, "updateNoticeEmbedsConfig").mockImplementation(async (_serverId, patch) => {
      harness.deferredAtWrite.push(true);
      expect(patch.tool_notice_hidden_keys).toHaveLength(TOOL_NOTICE_DEFINITIONS.length);
      return true;
    });
    await dispatch(
      harness,
      makeInteraction(
        harness,
        buildConfigRouteId({ action: "behavior-notice-visibility-submit", locale: "en-US", nonce: "nonce1234567" }),
        { kind: "modal" },
      ),
    );
    expect(update).toHaveBeenCalledTimes(1);
    update.mockRestore();
  });

  it("writes a Notice Verbosity change and skips the write when it is already selected", async () => {
    const harness = makeHarness(true);
    const state = harness.scope.personas[0];
    if (!state) throw new Error("Test harness has no persona");
    state.config.tool_notice_verbosity = "minimal";
    const update = spyOn(configRepository, "updateNoticeEmbedsConfig").mockResolvedValue(true);
    await dispatch(
      harness,
      makeInteraction(
        harness,
        buildConfigRouteId({ action: "behavior-notice-verbosity-set", locale: "en-US", verbosity: "verbose" }),
      ),
    );
    await dispatch(
      harness,
      makeInteraction(
        harness,
        buildConfigRouteId({ action: "behavior-notice-verbosity-set", locale: "en-US", verbosity: "minimal" }),
      ),
    );
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0]?.[1]).toEqual({ tool_notice_verbosity: "verbose" });
    expect(harness.telemetry).toEqual(["server-config.workspace.notice-verbosity.set"]);
    update.mockRestore();
  });

  it("prefills STM instructions and saves only changes to the override", async () => {
    const harness = makeHarness(true);
    const locale = "en-US";
    const nonce = "nonce1234567";
    const fieldId = buildConfigModalFieldId(BEHAVIOR_STM_SUMMARIZER_INSTRUCTIONS_FIELD, nonce);
    const openId = buildConfigRouteId({ action: "behavior-stm-prompt-open", locale });
    const submitId = buildConfigRouteId({ action: "behavior-stm-prompt-submit", locale, nonce });
    let config: ServerStmConfigRow | null = null;
    const getConfig = spyOn(shortTermMemoryRepository, "getStmConfig").mockImplementation(async () => config);
    const upsert = spyOn(shortTermMemoryRepository, "upsertStmConfig").mockImplementation(async (serverId, patch) => {
      config = serverStmConfigSchema.parse({ ...config, server_id: serverId, ...patch });
      return true;
    });
    const open = async (value: string) => {
      const interaction = makeInteraction(harness, openId);
      await dispatch(harness, interaction);
      expect(interaction.deferred).toBe(false);
      expect(harness.modals.at(-1)).toMatchObject({
        custom_id: submitId,
        components: [
          expect.objectContaining({
            label: localizedCopy(locale, "commands.config.panel.stm_summarizer_instructions_label"),
            description: localizedCopy(locale, "commands.config.panel.stm_summarizer_instructions_description"),
            component: expect.objectContaining({
              custom_id: fieldId,
              type: ComponentType.TextInput,
              value,
              required: false,
            }),
          }),
        ],
      });
    };
    const submit = (fields: Record<string, string>) =>
      dispatch(harness, makeInteraction(harness, submitId, { kind: "modal", fields }));
    const lastReceipt = () => collectTextDisplays(harness.edits.at(-1)).join("\n");
    const unchanged = localizedProse(locale, "commands.config.panel.state_no_changes_heading");
    const override = "Keep unresolved plans and decisions.";
    try {
      await open(DEFAULT_STM_SUMMARIZER_INSTRUCTIONS);
      await submit({ [fieldId]: DEFAULT_STM_SUMMARIZER_INSTRUCTIONS });
      expect(lastReceipt()).toMatch(unchanged);

      await submit({ [fieldId]: `  ${override}  ` });
      expect(lastReceipt()).toMatch(localizedProse(locale, "commands.config.panel.state_updated_heading"));
      await open(override);
      await submit({ [fieldId]: override });
      expect(lastReceipt()).toMatch(unchanged);

      await submit({});
      expect(lastReceipt()).toMatch(localizedProse(locale, "commands.config.panel.stale_heading"));
      await submit({ [fieldId]: "" });
      expect(lastReceipt()).toMatch(localizedProse(locale, "commands.config.panel.state_updated_heading"));
      await open(DEFAULT_STM_SUMMARIZER_INSTRUCTIONS);

      expect(upsert.mock.calls).toEqual([
        [9, { summarizer_instructions_override: override }],
        [9, { summarizer_instructions_override: null }],
      ]);
    } finally {
      upsert.mockRestore();
      getConfig.mockRestore();
    }
  });

  it("opens and saves the STM parameters without a nudge depth field", async () => {
    const harness = makeHarness(true);
    const locale = "en-US";
    const nonce = "nonce1234567";
    const cadenceId = buildConfigModalFieldId(BEHAVIOR_STM_REFRESH_CADENCE_FIELD, nonce);
    const renderModeId = buildConfigModalFieldId(BEHAVIOR_STM_RENDER_MODE_FIELD, nonce);
    const crudeId = buildConfigModalFieldId(BEHAVIOR_STM_CRUDE_MESSAGES_FIELD, nonce);
    const contentDepthId = buildConfigModalFieldId(BEHAVIOR_STM_CONTENT_DEPTH_FIELD, nonce);
    const getConfig = spyOn(shortTermMemoryRepository, "getStmConfig").mockResolvedValue(null);
    const upsert = spyOn(shortTermMemoryRepository, "upsertStmConfig").mockResolvedValue(true);
    try {
      await dispatch(
        harness,
        makeInteraction(harness, buildConfigRouteId({ action: "behavior-stm-parameters-open", locale })),
      );
      const [modal] = harness.modals;
      expect(collectModalFieldTypes(modal)).toEqual(
        new Map([
          [cadenceId, ComponentType.TextInput],
          [renderModeId, ComponentType.RadioGroup],
          [crudeId, ComponentType.TextInput],
          [contentDepthId, ComponentType.TextInput],
        ]),
      );
      expect(modal).toMatchObject({
        components: expect.arrayContaining([
          expect.objectContaining({
            label: localizedCopy(locale, "commands.config.panel.stm_refresh_cadence_label"),
            component: expect.objectContaining({ custom_id: cadenceId, value: String(DEFAULT_STM_REFRESH_CADENCE) }),
          }),
          expect.objectContaining({
            component: expect.objectContaining({
              custom_id: renderModeId,
              options: expect.arrayContaining([
                expect.objectContaining({ value: "supersede", default: false }),
                expect.objectContaining({ value: "crude_summary", default: true }),
              ]),
            }),
          }),
        ]),
      });

      await dispatch(
        harness,
        makeInteraction(harness, buildConfigRouteId({ action: "behavior-stm-parameters-submit", locale, nonce }), {
          kind: "modal",
          fields: { [cadenceId]: "100", [crudeId]: "8", [contentDepthId]: "-1" },
          selectValues: { [renderModeId]: "crude_summary" },
        }),
      );
      expect(upsert).toHaveBeenCalledWith(9, {
        refresh_cadence: 100,
        render_mode: "crude_summary",
        crude_message_count: 8,
        content_injection_depth: -1,
      });
      expect(collectTextDisplays(harness.edits.at(-1)).join("\n")).toMatch(
        localizedProse(locale, "commands.config.panel.state_updated_heading"),
      );
    } finally {
      upsert.mockRestore();
      getConfig.mockRestore();
    }
  });

  it("discloses active STM scopes before the category write and clears only those cache records", async () => {
    const harness = makeHarness(true);
    const nonce = "nonce1234567";
    const events: string[] = [];
    const categories = spyOn(shortTermMemoryRepository, "getStmCategories").mockResolvedValue([
      {
        server_id: 9,
        position: 0,
        label: "summary",
        description: "A running summary of recent events, topics, and context from this conversation.",
      },
    ]);
    const activeScopes = spyOn(shortTermMemoryCache, "getShortTermMemoriesForServer").mockReturnValue([
      { serverId: "guild-1", channelId: "channel-a", personaId: 55, messages: [], lastUpdated: 1 },
      { serverId: "guild-1", channelId: "channel-b", personaId: null, messages: [], lastUpdated: 2 },
      { serverId: "guild-1", channelId: "channel-a", personaId: 55, messages: [], lastUpdated: 3 },
    ]);
    await dispatch(
      harness,
      makeInteraction(harness, buildConfigRouteId({ action: "behavior-stm-categories-open", locale: "en-US" })),
    );
    expect(JSON.stringify(harness.modals[0])).toContain("<#channel-a>, <#channel-b>");
    const interaction = makeInteraction(
      harness,
      buildConfigRouteId({ action: "behavior-stm-categories-submit", locale: "en-US", nonce }),
      {
        kind: "modal",
        fields: {
          [buildConfigModalFieldId(`${BEHAVIOR_STM_CATEGORY_PREFIX}0`, nonce)]: "Topics: Recent conversation topics",
        },
      },
    );
    const upsert = spyOn(shortTermMemoryRepository, "upsertStmCategories").mockImplementation(
      async (_serverId, value) => {
        events.push("write");
        expect(interaction.deferred || interaction.replied).toBe(true);
        expect(value).toEqual([{ position: 0, label: "Topics", description: "Recent conversation topics" }]);
        return true;
      },
    );
    const clear = spyOn(shortTermMemoryRepository, "clearForServerChannel").mockImplementation(
      (serverId, channelId, personaId) => {
        events.push(`clear:${serverId}:${channelId}:${personaId ?? "none"}`);
      },
    );

    await dispatch(harness, interaction);

    expect(events).toEqual(["write", "clear:guild-1:channel-a:55", "clear:guild-1:channel-b:none"]);
    expect(clear).toHaveBeenCalledTimes(2);
    expect(clear).toHaveBeenNthCalledWith(1, "guild-1", "channel-a", 55);
    expect(clear).toHaveBeenNthCalledWith(2, "guild-1", "channel-b", null);
    categories.mockRestore();
    activeScopes.mockRestore();
    upsert.mockRestore();
    clear.mockRestore();
  });

  it("preserves random-trigger fields while updating the existing persona/channel identity", async () => {
    const harness = makeHarness(true);
    harness.scope.personas = formPersonas(40);
    const nonce = "nonce1234567";
    const fields = {
      [buildConfigModalFieldId(BEHAVIOR_RANDOM_SETTINGS_FIELD, nonce)]: "6,35,2,4,3",
      [buildConfigModalFieldId(BEHAVIOR_RANDOM_PROMPT_FIELD, nonce)]: "Start a topic.",
    };
    harness.dependencies.takeChannelSelectValues = (_interactionId, fieldId) =>
      fieldId === buildConfigModalFieldId(BEHAVIOR_RANDOM_CHANNEL_FIELD, nonce) ? ["channel-1"] : undefined;
    harness.dependencies.takeSelectValue = (_interactionId, fieldId) =>
      fieldId === buildConfigModalFieldId(BEHAVIOR_RANDOM_PERSONA_FIELD, nonce) ? "40" : undefined;
    harness.dependencies.takeCheckboxValues = () => ["yes"];
    const existing = { ...makeRandomTrigger(), persona_id: 40 };
    const count = spyOn(serverScheduleRepository, "getServerTriggerCount").mockResolvedValue(1);
    const lookup = spyOn(serverScheduleRepository, "getTriggerByPersonaAndChannel").mockResolvedValue(existing);
    const upsert = spyOn(serverScheduleRepository, "upsertTrigger").mockResolvedValue(existing);
    const openId = randomScenario(harness).openId;
    await dispatch(harness, makeInteraction(harness, openId));
    const page = formButton(harness.edits.at(-1), "C");
    await dispatch(harness, makeInteraction(harness, page.customId));
    const modal = harness.modals[0];
    expect(modal.components[1].component?.options?.some((option) => option.value === "40")).toBe(true);
    await dispatch(harness, makeInteraction(harness, modal.custom_id, { kind: "modal", fields }));
    expect(JSON.stringify(harness.edits.at(-1))).toContain(openId);
    expect(lookup).toHaveBeenCalledWith(9, "channel-1", 40);
    expect(upsert).toHaveBeenCalledWith(9, {
      serverId: 9,
      channelDiscId: "channel-1",
      personaId: 40,
      timerHours: 6,
      chancePercent: 35,
      randomOffsetRange: 2,
      silenceThresholdHours: 4,
      failureThreshold: 3,
      respondToSelf: true,
      customPrompt: "Start a topic.",
    });
    count.mockRestore();
    lookup.mockRestore();
    upsert.mockRestore();
  });

  it("refuses a blank Timing and Chance field instead of writing the retired 1,100,,, default", async () => {
    const harness = makeHarness(true);
    const nonce = "nonce1234567";
    harness.dependencies.takeChannelSelectValues = (_interactionId, fieldId) =>
      fieldId === buildConfigModalFieldId(BEHAVIOR_RANDOM_CHANNEL_FIELD, nonce) ? ["channel-1"] : undefined;
    harness.dependencies.takeCheckboxValues = () => [];
    const insert = spyOn(serverScheduleRepository, "insertTrigger").mockResolvedValue(makeRandomTrigger());
    const upsert = spyOn(serverScheduleRepository, "upsertTrigger").mockResolvedValue(makeRandomTrigger());
    await dispatch(
      harness,
      makeInteraction(harness, buildConfigRouteId({ action: "behavior-random-add-submit", locale: "en-US", nonce }), {
        kind: "modal",
        fields: {},
      }),
    );
    expect(insert).not.toHaveBeenCalled();
    expect(upsert).not.toHaveBeenCalled();
    expect(JSON.stringify(harness.edits)).toContain(
      localizedCopy("en-US", "commands.config.panel.random_trigger_settings_invalid_detail"),
    );
    insert.mockRestore();
    upsert.mockRestore();
  });

  it("re-reads random triggers and removes checked-list omissions, including an explicit empty selection", async () => {
    const harness = makeHarness(true);
    const trigger = makeRandomTrigger();
    const getTriggers = spyOn(serverScheduleRepository, "getServerTriggers").mockResolvedValue([trigger]);
    const deleteTrigger = spyOn(serverScheduleRepository, "deleteTrigger").mockResolvedValue(true);
    harness.dependencies.loadBehaviorView = async (current) => ({
      general: {
        responsePrefill: null,
        prefillBlocker: null,
        prefillModelName: "gemini-2.5-flash",
        systemPrompt: current.config.system_prompt ?? null,
        contextNote: current.config.context_note ?? null,
        contextNoteDepth: current.config.context_note_depth ?? 0,
        humanizer: pickHumanizerSettings(current.config),
        messageFetchLimit: current.config.message_fetch_limit ?? 80,
        timezoneOffset: current.config.timezone_offset ?? 0,
      },
      trigger: {
        randomTriggers: [trigger],
        cascadeLimit: current.config.cascade_limit ?? 3,
        matchLimit: current.config.match_limit ?? 3,
        deliberateTriggerMode: current.config.deliberate_trigger_mode ?? false,
        alwaysReplyEnabled: current.config.always_reply_enabled ?? false,
        cooldownType: current.config.cooldown_type ?? 0,
        cooldownLength: current.config.cooldown_length ?? 5,
        fastRegenerationRetryEnabled: current.config.fast_regeneration_retry_enabled,
        fastRegenerationContinueEnabled: current.config.fast_regeneration_continue_enabled,
      },
    });
    harness.dependencies.takeCheckboxValues = () => [];
    const fp = computeRandomTriggerRemoveFingerprint(9, [trigger]);
    await dispatch(
      harness,
      makeInteraction(
        harness,
        buildConfigRouteId({
          action: "behavior-random-remove-submit",
          locale: "en-US",
          start: 0,
          fp,
          nonce: "nonce1234567",
        }),
        { kind: "modal" },
      ),
    );
    expect(getTriggers).toHaveBeenCalledWith(9);
    expect(deleteTrigger).toHaveBeenCalledWith(9);
    getTriggers.mockRestore();
    deleteTrigger.mockRestore();
  });

  it("rejects random-trigger removal when checkbox evidence is missing", async () => {
    const harness = makeHarness(true);
    const trigger = makeRandomTrigger();
    const getTriggers = spyOn(serverScheduleRepository, "getServerTriggers").mockResolvedValue([trigger]);
    const deleteTrigger = spyOn(serverScheduleRepository, "deleteTrigger").mockResolvedValue(true);
    harness.dependencies.takeCheckboxValues = () => undefined;
    const fp = computeRandomTriggerRemoveFingerprint(9, [trigger]);
    await dispatch(
      harness,
      makeInteraction(
        harness,
        buildConfigRouteId({
          action: "behavior-random-remove-submit",
          locale: "en-US",
          start: 0,
          fp,
          nonce: "nonce1234567",
        }),
        { kind: "modal" },
      ),
    );
    expect(deleteTrigger).not.toHaveBeenCalled();
    getTriggers.mockRestore();
    deleteTrigger.mockRestore();
  });

  it("stops random-trigger removal when the live schedule fingerprint changed", async () => {
    const harness = makeHarness(true);
    const original = makeRandomTrigger();
    const changed = { ...original, chance_percent: original.chance_percent + 1 };
    const getTriggers = spyOn(serverScheduleRepository, "getServerTriggers").mockResolvedValue([changed]);
    const deleteTrigger = spyOn(serverScheduleRepository, "deleteTrigger").mockResolvedValue(true);
    harness.dependencies.takeCheckboxValues = () => [];
    const fp = computeRandomTriggerRemoveFingerprint(9, [original]);
    await dispatch(
      harness,
      makeInteraction(
        harness,
        buildConfigRouteId({
          action: "behavior-random-remove-submit",
          locale: "en-US",
          start: 0,
          fp,
          nonce: "nonce1234567",
        }),
        { kind: "modal" },
      ),
    );
    expect(getTriggers).toHaveBeenCalledWith(9);
    expect(deleteTrigger).not.toHaveBeenCalled();
    getTriggers.mockRestore();
    deleteTrigger.mockRestore();
  });

  it("opens the selected overflow page through the real select route", async () => {
    const harness = makeHarness(true);
    const first = makeRandomTrigger();
    const triggers = Array.from({ length: 51 }, (_entry, index) => ({ ...first, trigger_id: index + 1 }));
    harness.dependencies.loadBehaviorView = async (current) => ({
      general: {
        responsePrefill: null,
        prefillBlocker: null,
        prefillModelName: "gemini-2.5-flash",
        systemPrompt: current.config.system_prompt ?? null,
        contextNote: current.config.context_note ?? null,
        contextNoteDepth: current.config.context_note_depth ?? 0,
        humanizer: pickHumanizerSettings(current.config),
        messageFetchLimit: current.config.message_fetch_limit ?? 80,
        timezoneOffset: current.config.timezone_offset ?? 0,
      },
      trigger: {
        randomTriggers: triggers,
        cascadeLimit: current.config.cascade_limit ?? 3,
        matchLimit: current.config.match_limit ?? 3,
        deliberateTriggerMode: current.config.deliberate_trigger_mode ?? false,
        alwaysReplyEnabled: current.config.always_reply_enabled ?? false,
        cooldownType: current.config.cooldown_type ?? 0,
        cooldownLength: current.config.cooldown_length ?? 5,
        fastRegenerationRetryEnabled: current.config.fast_regeneration_retry_enabled,
        fastRegenerationContinueEnabled: current.config.fast_regeneration_continue_enabled,
      },
    });
    await dispatch(
      harness,
      makeInteraction(harness, buildConfigRouteId({ action: "behavior-random-remove-select", locale: "en-US" }), {
        kind: "select",
        values: ["50"],
      }),
    );
    expect(harness.modals).toHaveLength(1);
    expect((harness.modals[0] as { custom_id: string }).custom_id).toContain("beh-random-rem-sub");
    expect((harness.modals[0] as { components: unknown[] }).components).toHaveLength(1);
  });

  it("opens the removal modal directly when all schedules fit one modal", async () => {
    for (const scheduleCount of [1, 50]) {
      const harness = makeHarness(true);
      const first = makeRandomTrigger();
      const triggers = Array.from({ length: scheduleCount }, (_entry, index) => ({ ...first, trigger_id: index + 1 }));
      harness.dependencies.loadBehaviorView = async (current) => ({
        general: {
          responsePrefill: null,
          prefillBlocker: null,
          prefillModelName: "gemini-2.5-flash",
          systemPrompt: current.config.system_prompt ?? null,
          contextNote: current.config.context_note ?? null,
          contextNoteDepth: current.config.context_note_depth ?? 0,
          humanizer: pickHumanizerSettings(current.config),
          messageFetchLimit: current.config.message_fetch_limit ?? 80,
          timezoneOffset: current.config.timezone_offset ?? 0,
        },
        trigger: {
          randomTriggers: triggers,
          cascadeLimit: current.config.cascade_limit ?? 3,
          matchLimit: current.config.match_limit ?? 3,
          deliberateTriggerMode: current.config.deliberate_trigger_mode ?? false,
          alwaysReplyEnabled: current.config.always_reply_enabled ?? false,
          cooldownType: current.config.cooldown_type ?? 0,
          cooldownLength: current.config.cooldown_length ?? 5,
          fastRegenerationRetryEnabled: current.config.fast_regeneration_retry_enabled,
          fastRegenerationContinueEnabled: current.config.fast_regeneration_continue_enabled,
        },
      });
      await dispatch(
        harness,
        makeInteraction(harness, buildConfigRouteId({ action: "behavior-random-remove-open", locale: "en-US" })),
      );
      expect(harness.modals, `${scheduleCount} schedules`).toHaveLength(1);
      expect(harness.edits).toHaveLength(0);
      expect((harness.modals[0] as { custom_id: string }).custom_id).toContain("beh-random-rem-sub");
    }
  });

  it("reports no schedules when Remove opens with zero random triggers", async () => {
    const harness = makeHarness(true);
    await dispatch(
      harness,
      makeInteraction(harness, buildConfigRouteId({ action: "behavior-random-remove-open", locale: "en-US" })),
    );
    expect(harness.modals).toHaveLength(0);
    expect(harness.replies).toHaveLength(1);
    expect(JSON.stringify(harness.replies[0])).toContain(
      localizer("en-US", "commands.config.random-trigger.remove.none_description"),
    );
  });

  it("repaints into the removal-range state instead of refusing when Remove exceeds one modal", async () => {
    const harness = makeHarness(true);
    const first = makeRandomTrigger();
    const triggers = Array.from({ length: 51 }, (_entry, index) => ({ ...first, trigger_id: index + 1 }));
    harness.dependencies.loadBehaviorView = async (current) => ({
      general: {
        responsePrefill: null,
        prefillBlocker: null,
        prefillModelName: "gemini-2.5-flash",
        systemPrompt: current.config.system_prompt ?? null,
        contextNote: current.config.context_note ?? null,
        contextNoteDepth: current.config.context_note_depth ?? 0,
        humanizer: pickHumanizerSettings(current.config),
        messageFetchLimit: current.config.message_fetch_limit ?? 80,
        timezoneOffset: current.config.timezone_offset ?? 0,
      },
      trigger: {
        randomTriggers: triggers,
        cascadeLimit: current.config.cascade_limit ?? 3,
        matchLimit: current.config.match_limit ?? 3,
        deliberateTriggerMode: current.config.deliberate_trigger_mode ?? false,
        alwaysReplyEnabled: current.config.always_reply_enabled ?? false,
        cooldownType: current.config.cooldown_type ?? 0,
        cooldownLength: current.config.cooldown_length ?? 5,
        fastRegenerationRetryEnabled: current.config.fast_regeneration_retry_enabled,
        fastRegenerationContinueEnabled: current.config.fast_regeneration_continue_enabled,
      },
    });
    await dispatch(
      harness,
      makeInteraction(harness, buildConfigRouteId({ action: "behavior-random-remove-open", locale: "en-US" })),
    );
    expect(harness.modals).toHaveLength(0);
    expect(harness.replies).toHaveLength(0);
    expect(harness.edits).toHaveLength(1);
    const edit = JSON.stringify(harness.edits[0]);
    expect(edit).toContain(buildConfigRouteId({ action: "behavior-random-remove-select", locale: "en-US" }));
    expect(edit).toContain(buildConfigRouteId({ action: "behavior-random-remove-cancel", locale: "en-US" }));
    expect(edit).not.toContain(buildConfigRouteId({ action: "behavior-random-add-open", locale: "en-US" }));
  });

  it("returns from the removal-range state to the ordinary Trigger page through Cancel", async () => {
    const harness = makeHarness(true);
    const first = makeRandomTrigger();
    const triggers = Array.from({ length: 51 }, (_entry, index) => ({ ...first, trigger_id: index + 1 }));
    harness.dependencies.loadBehaviorView = async (current) => ({
      general: {
        responsePrefill: null,
        prefillBlocker: null,
        prefillModelName: "gemini-2.5-flash",
        systemPrompt: current.config.system_prompt ?? null,
        contextNote: current.config.context_note ?? null,
        contextNoteDepth: current.config.context_note_depth ?? 0,
        humanizer: pickHumanizerSettings(current.config),
        messageFetchLimit: current.config.message_fetch_limit ?? 80,
        timezoneOffset: current.config.timezone_offset ?? 0,
      },
      trigger: {
        randomTriggers: triggers,
        cascadeLimit: current.config.cascade_limit ?? 3,
        matchLimit: current.config.match_limit ?? 3,
        deliberateTriggerMode: current.config.deliberate_trigger_mode ?? false,
        alwaysReplyEnabled: current.config.always_reply_enabled ?? false,
        cooldownType: current.config.cooldown_type ?? 0,
        cooldownLength: current.config.cooldown_length ?? 5,
        fastRegenerationRetryEnabled: current.config.fast_regeneration_retry_enabled,
        fastRegenerationContinueEnabled: current.config.fast_regeneration_continue_enabled,
      },
    });
    await dispatch(
      harness,
      makeInteraction(harness, buildConfigRouteId({ action: "behavior-random-remove-cancel", locale: "en-US" })),
    );
    expect(harness.edits).toHaveLength(1);
    const edit = JSON.stringify(harness.edits[0]);
    expect(edit).toContain(buildConfigRouteId({ action: "behavior-random-add-open", locale: "en-US" }));
    expect(edit).not.toContain(buildConfigRouteId({ action: "behavior-random-remove-select", locale: "en-US" }));
    expect(edit).toContain(buildConfigRouteId({ action: "behavior-random-remove-open", locale: "en-US" }));
  });

  it("pages the removal selector beyond 25 page ranges through the real route registry", async () => {
    const harness = makeHarness(true);
    const first = makeRandomTrigger();
    const triggers = Array.from({ length: 1300 }, (_entry, index) => ({ ...first, trigger_id: index + 1 }));
    harness.dependencies.loadBehaviorView = async (current) => ({
      general: {
        responsePrefill: null,
        prefillBlocker: null,
        prefillModelName: "gemini-2.5-flash",
        systemPrompt: current.config.system_prompt ?? null,
        contextNote: current.config.context_note ?? null,
        contextNoteDepth: current.config.context_note_depth ?? 0,
        humanizer: pickHumanizerSettings(current.config),
        messageFetchLimit: current.config.message_fetch_limit ?? 80,
        timezoneOffset: current.config.timezone_offset ?? 0,
      },
      trigger: {
        randomTriggers: triggers,
        cascadeLimit: current.config.cascade_limit ?? 3,
        matchLimit: current.config.match_limit ?? 3,
        deliberateTriggerMode: current.config.deliberate_trigger_mode ?? false,
        alwaysReplyEnabled: current.config.always_reply_enabled ?? false,
        cooldownType: current.config.cooldown_type ?? 0,
        cooldownLength: current.config.cooldown_length ?? 5,
        fastRegenerationRetryEnabled: current.config.fast_regeneration_retry_enabled,
        fastRegenerationContinueEnabled: current.config.fast_regeneration_continue_enabled,
      },
    });

    await dispatch(
      harness,
      makeInteraction(
        harness,
        buildConfigRouteId({
          action: "behavior-random-remove-page",
          locale: "en-US",
          start: CONFIG_PERSONA_SELECT_PAGE_SIZE * CONFIG_RANDOM_TRIGGER_CHECKBOX_CAPACITY,
        }),
      ),
    );

    expect(harness.edits).toHaveLength(1);
    const edit = JSON.stringify(harness.edits[0]);
    expect(edit).toContain(buildConfigRouteId({ action: "behavior-random-remove-select", locale: "en-US" }));
    expect(edit).toContain(String(CONFIG_PERSONA_SELECT_PAGE_SIZE * CONFIG_RANDOM_TRIGGER_CHECKBOX_CAPACITY));
    expect(edit).toContain(buildConfigRouteId({ action: "behavior-random-remove-cancel", locale: "en-US" }));
    expect(edit).not.toContain(buildConfigRouteId({ action: "behavior-random-add-open", locale: "en-US" }));
  });

  it("returns from a later removal window to the first schedule page instead of stranding the summary", async () => {
    const harness = makeHarness(true);
    const first = makeRandomTrigger();
    const triggers = Array.from({ length: 1300 }, (_entry, index) => ({ ...first, trigger_id: index + 1 }));
    harness.dependencies.loadBehaviorView = async (current) => ({
      general: {
        responsePrefill: null,
        prefillBlocker: null,
        prefillModelName: "gemini-2.5-flash",
        systemPrompt: current.config.system_prompt ?? null,
        contextNote: current.config.context_note ?? null,
        contextNoteDepth: current.config.context_note_depth ?? 0,
        humanizer: pickHumanizerSettings(current.config),
        messageFetchLimit: current.config.message_fetch_limit ?? 80,
        timezoneOffset: current.config.timezone_offset ?? 0,
      },
      trigger: {
        randomTriggers: triggers,
        cascadeLimit: current.config.cascade_limit ?? 3,
        matchLimit: current.config.match_limit ?? 3,
        deliberateTriggerMode: current.config.deliberate_trigger_mode ?? false,
        alwaysReplyEnabled: current.config.always_reply_enabled ?? false,
        cooldownType: current.config.cooldown_type ?? 0,
        cooldownLength: current.config.cooldown_length ?? 5,
        fastRegenerationRetryEnabled: current.config.fast_regeneration_retry_enabled,
        fastRegenerationContinueEnabled: current.config.fast_regeneration_continue_enabled,
      },
    });

    await dispatch(
      harness,
      makeInteraction(
        harness,
        buildConfigRouteId({
          action: "behavior-random-remove-page",
          locale: "en-US",
          start: CONFIG_PERSONA_SELECT_PAGE_SIZE * CONFIG_RANDOM_TRIGGER_CHECKBOX_CAPACITY,
        }),
      ),
    );
    await dispatch(
      harness,
      makeInteraction(harness, buildConfigRouteId({ action: "behavior-random-remove-cancel", locale: "en-US" })),
    );

    expect(harness.edits).toHaveLength(2);
    const ordinary = JSON.stringify(harness.edits[1]);
    expect(ordinary).toContain(buildConfigRouteId({ action: "behavior-random-add-open", locale: "en-US" }));
    expect(ordinary).not.toContain(buildConfigRouteId({ action: "behavior-random-remove-select", locale: "en-US" }));
    expect(ordinary).toMatch(localizedProse("en-US", "commands.config.panel.random_trigger_more"));
  });
});
