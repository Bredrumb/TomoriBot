import {
  checkFormPages,
  checkPageChanges,
  formPersonas,
  formButtons,
  formButton,
} from "../../helpers/personaFormPages";
import { beforeAll, describe, expect, it, mock, spyOn } from "bun:test";
import { createGuildTextChannel } from "../../helpers/discordChannels";
import {
  type ActionRowData,
  ChannelType,
  type ChannelSelectMenuComponentData,
  type ComponentInContainerData,
  ComponentType,
  type ContainerComponentData,
  Client,
  type MessageActionRowComponentData,
  type StringSelectMenuComponentData,
} from "discord.js";
import type { LlmRow, TomoriState } from "@/types/db/schema";
import { configRepository } from "@/utils/db/repositories";
import * as tomoriStateCache from "@/utils/cache/tomoriStateCache";
import {
  computeAutoTriggerFingerprint,
  computeChannelOverridesFingerprint,
  computeChannelRulesFingerprint,
  CONFIG_ROUTE_CODECS,
  buildConfigRouteId,
  type ConfigPanelRoute,
} from "@/utils/discord/configPanelCatalog";
import {
  loadCachedGuildBlocklistChannels,
  loadCachedGuildChannelOverrideChannels,
  type BlocklistChannelTarget,
  type ChannelOverrideChannelTarget,
  type ChecklistChannelTarget,
  loadCachedGuildTextChecklistChannels,
} from "@/utils/discord/channelChecklistManager";
import type {
  ConfigChannelsOverridesView,
  ConfigChannelsView,
  ConfigRouteDependencies,
  ConfigScope,
} from "@/utils/discord/interactions/configRouteContext";
import { channelContextNoteRepo, channelPromptRepo } from "@/utils/db/repositories";
import { configPersonaOperations } from "@/utils/discord/interactions/configPersonaOperations";
import type { RawModalPayload } from "@/utils/discord/ui/configModals";
import { createConfigInteractionRoute } from "@/utils/discord/interactions/configRoutes";
import { InteractionRouteRegistry } from "@/utils/discord/interactions/routeRegistry";
import {
  buildConfigWelcomeModal,
  buildConfigAutoTriggerChannelsModal,
  buildConfigAutoTriggerConfigureModal,
  buildConfigBlocklistChannelsModal,
  buildConfigPrivateChannelsModal,
  buildConfigRoleplayChannelsModal,
  CONFIG_CHANNEL_AUTO_TRIGGER_CHECKBOX_PREFIX,
  CONFIG_CHANNEL_AUTO_TRIGGER_CHANNEL_FIELD,
  CONFIG_CHANNEL_AUTO_TRIGGER_ENABLED_FIELD,
  CONFIG_CHANNEL_AUTO_TRIGGER_PERSONA_FIELD,
  CONFIG_CHANNEL_AUTO_TRIGGER_THRESHOLD_FIELD,
  CONFIG_CHANNEL_BLOCKLIST_CHECKBOX_PREFIX,
  CONFIG_CHANNEL_PRIVATE_CHECKBOX_PREFIX,
  CONFIG_CHANNEL_RP_CHECKBOX_PREFIX,
  CONFIG_CHANNEL_LOG_FIELD,
  CONFIG_CHANNEL_WELCOME_FIELD,
  CONFIG_CHANNEL_WELCOME_PERSONA_FIELD,
  CONFIG_CHANNEL_WELCOME_PROMPT_FIELD,
  CONFIG_CHANNEL_OVERRIDE_CONTEXT_NOTE_DEPTH_FIELD,
  CONFIG_CHANNEL_OVERRIDE_CONTEXT_NOTE_TEXT_FIELD,
  CONFIG_CHANNEL_OVERRIDE_MODE_FIELD,
  CONFIG_CHANNEL_OVERRIDE_PROMPT_PART_FIELDS,
  CONFIG_CHANNEL_OVERRIDE_TEXT_MODEL_FIELD,
  WELCOME_PERSONA_PAGE_SIZE,
} from "@/utils/discord/ui/configChannelModals";
import { buildConfigModalFieldId } from "@/utils/discord/ui/configModals";
import { buildConfigPanelPayload } from "@/utils/discord/ui/configPanel";
import { localizedProse, localizedCopy, RUNTIME_LOCALES, collectCaseFailures } from "../../helpers/localeCases";
import { MAX_THRESHOLD } from "@/utils/discord/autoTriggerThreshold";
import { initializeLocalizer, localizer, hasLocaleKey } from "@/utils/text/localizer";
import { createRouteInteraction, type RouteInteraction } from "../../helpers/routeInteraction";
import { createLlmRow, createPersona, type PersonaFixtureOverrides } from "../../helpers/fixtures";

beforeAll(async () => initializeLocalizer());

const CLIENT = {} as Client;
const CHANNEL_ONE = "123456789012345678";
const CHANNEL_TWO = "223456789012345678";
const VOICE_CHANNEL = "623456789012345678";
const STAGE_CHANNEL = "723456789012345678";

function makePersona(overrides: PersonaFixtureOverrides = {}): TomoriState {
  return createPersona({ server_id: 9, persona_id: 55, ...overrides });
}

function makeScope(
  state: TomoriState,
  inGuild = true,
  isManager = true,
  personas: TomoriState[] = [state],
): ConfigScope {
  return {
    serverDiscId: inGuild ? "guild-1" : "user-1",
    guildId: inGuild ? "guild-1" : null,
    internalServerId: 9,
    userId: 1,
    actor: { workspaceKind: inGuild ? "guild" : "dm", isManager },
    personas,
    readStatus: "fresh",
  };
}

function makeChannelsView(
  state: TomoriState,
  availableTextChannels: ChecklistChannelTarget[] = [
    { id: CHANNEL_ONE, name: "lounge", rawPosition: 0, parentRawPosition: -1 },
    { id: CHANNEL_TWO, name: "welcome", rawPosition: 1, parentRawPosition: -1 },
  ],
  availableBlocklistChannels: BlocklistChannelTarget[] = availableTextChannels.map((channel) => ({
    ...channel,
    type: ChannelType.GuildText,
    parentName: null,
  })),
  availableOverrideChannels = availableTextChannels.map((channel) => ({
    ...channel,
    type: ChannelType.GuildText,
  })) as ChannelOverrideChannelTarget[],
  overrides: Partial<ConfigChannelsOverridesView> = {},
): ConfigChannelsView {
  const channelOverrides: ConfigChannelsOverridesView = {
    selectedChannelId: null,
    prompt: null,
    contextNote: null,
    textModelOverride: null,
    ...overrides,
  };
  return {
    destinations: {
      thoughtLogChannelId: state.config.thought_log_channel_disc_id ?? null,
      welcomeChannelId: state.config.welcome_channel_disc_id ?? null,
      welcomePrompt: state.config.welcome_prompt ?? null,
      welcomePersonaId: state.config.welcome_persona_id ?? null,
    },
    autoTrigger: {
      enabledChannels: availableTextChannels.filter((channel) => state.config.autoch_disc_ids?.includes(channel.id)),
      personaOverrides: state.config.autoch_persona_overrides ?? [],
      threshold: state.config.autoch_threshold ?? 0,
      maxThreshold: state.config.autoch_threshold_max ?? state.config.autoch_threshold ?? 0,
    },
    rules: {
      privateChannels: availableTextChannels.filter(
        (channel) => channel.privacyReason || state.config.private_channel_ids?.includes(channel.id),
      ),
      roleplayChannels: availableTextChannels.filter((channel) => state.config.rp_channel_ids?.includes(channel.id)),
      crossChannelBlocklist: availableBlocklistChannels.filter((channel) =>
        state.config.crosschannel_blocklist_ids?.includes(channel.id),
      ),
    },
    availableTextChannels,
    availableBlocklistChannels,
    availableOverrideChannels,
    overrides: channelOverrides,
  };
}

interface FakeInteractionOptions {
  route: ConfigPanelRoute;
  kind?: "button" | "modal" | "channel-select" | "string-select";
  isManager?: boolean;
  inGuild?: boolean;
  fields?: Record<string, string>;
  selectedValue?: string;
  fetch?: (channelId: string) => Promise<unknown>;
}

function makeInteraction(options: FakeInteractionOptions): RouteInteraction {
  const kind = options.kind ?? "button";
  const interaction = createRouteInteraction({
    customId: buildConfigRouteId(options.route),
    kind,
    guildId: options.inGuild === false ? null : "guild-1",
    isManager: options.isManager ?? true,
    fields: options.fields,
    values: options.selectedValue ? [options.selectedValue] : [CHANNEL_ONE],
    fetch: options.fetch,
  });
  // Routes that resolve a chosen channel read it back from the guild cache.
  interaction.guild?.channels.cache.set(CHANNEL_ONE, { id: CHANNEL_ONE, name: "lounge", type: ChannelType.GuildText });
  interaction.guild?.channels.cache.set(CHANNEL_TWO, { id: CHANNEL_TWO, name: "welcome", type: ChannelType.GuildText });
  return interaction;
}

interface HarnessOptions {
  state: TomoriState;
  isManager?: boolean;
  inGuild?: boolean;
  channelValues?: Record<string, string | undefined>;
  selectValues?: Record<string, string | undefined>;
  checkboxValues?: Record<string, string[] | undefined>;
  personas?: TomoriState[];
  loadChannelsView?: ConfigRouteDependencies["loadChannelsView"];
  loadSavedTextProviders?: ConfigRouteDependencies["loadSavedTextProviders"];
  loadPersonaTextModels?: ConfigRouteDependencies["loadPersonaTextModels"];
  recordAction?: ConfigRouteDependencies["recordAction"];
  showModal?: ConfigRouteDependencies["showModal"];
  operations?: ConfigRouteDependencies["operations"];
}

function makeHarness(options: HarnessOptions) {
  const state = options.state;
  const scope = makeScope(state, options.inGuild !== false, options.isManager ?? true, options.personas ?? [state]);
  const dependencies: Partial<ConfigRouteDependencies> = {
    resolveScope: async () => scope,
    getPersonaAvatarData: async () => ({ url: null, files: [] }),
    loadChannelsView: options.loadChannelsView ?? (async () => makeChannelsView(state)),
    loadSavedTextProviders: options.loadSavedTextProviders ?? (async () => []),
    loadPersonaTextModels: options.loadPersonaTextModels ?? (async () => []),
    recordAction: options.recordAction ?? (() => undefined),
    operations: options.operations ?? configPersonaOperations,
    showModal: async (interaction, payload) => options.showModal?.(interaction, payload),
    takeChannelSelectValues: (_interactionId, fieldId) => {
      const channelId = options.channelValues?.[fieldId];
      return channelId === undefined ? undefined : [channelId];
    },
    takeSelectValue: (_interactionId, fieldId) => options.selectValues?.[fieldId],
    takeCheckboxValues: (_interactionId, fieldId) => options.checkboxValues?.[fieldId],
  };
  return {
    dependencies,
    dispatch: async (interaction: RouteInteraction) => {
      const registry = new InteractionRouteRegistry([createConfigInteractionRoute(dependencies)]);
      await registry.dispatch(
        CLIENT,
        interaction as unknown as Parameters<ReturnType<typeof createConfigInteractionRoute>["execute"]>[1],
      );
    },
  };
}

function welcomeFields(nonce: string, personaValue: string, prompt: string) {
  return {
    [buildConfigModalFieldId(CONFIG_CHANNEL_WELCOME_PROMPT_FIELD, nonce)]: prompt,
    [buildConfigModalFieldId(CONFIG_CHANNEL_WELCOME_PERSONA_FIELD, nonce)]: personaValue,
    [buildConfigModalFieldId(CONFIG_CHANNEL_WELCOME_FIELD, nonce)]: CHANNEL_TWO,
  };
}

function makeChecklistChannels(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: String(100000000000000000n + BigInt(index)),
    name: `channel-${index}`,
    rawPosition: index,
    parentRawPosition: -1,
  }));
}

function autoTriggerFingerprint(state: TomoriState, channels: readonly { id: string }[]): string {
  return computeAutoTriggerFingerprint(
    state.server_id,
    channels.map((channel) => channel.id),
    state.config.autoch_disc_ids ?? [],
    state.config.autoch_persona_overrides ?? [],
  );
}

function channelRulesFingerprint(
  state: TomoriState,
  collection: "private" | "roleplay" | "blocklist",
  channels: readonly { id: string }[],
): string {
  const selectedIds =
    collection === "private"
      ? (state.config.private_channel_ids ?? [])
      : collection === "roleplay"
        ? (state.config.rp_channel_ids ?? [])
        : (state.config.crosschannel_blocklist_ids ?? []);
  return computeChannelRulesFingerprint(
    state.server_id,
    collection,
    channels.map((channel) => channel.id),
    selectedIds,
  );
}

function checkboxValues(nonce: string, groups: string[][]): Record<string, string[]> {
  return Object.fromEntries(
    groups.map((values, groupIndex) => [
      buildConfigModalFieldId(`${CONFIG_CHANNEL_AUTO_TRIGGER_CHECKBOX_PREFIX}_${groupIndex}`, nonce),
      values,
    ]),
  );
}

function rulesCheckboxValues(nonce: string, prefix: string, groups: string[][]): Record<string, string[]> {
  return Object.fromEntries(
    groups.map((values, groupIndex) => [buildConfigModalFieldId(`${prefix}_${groupIndex}`, nonce), values]),
  );
}

function thresholdFields(nonce: string, value: string): Record<string, string> {
  return {
    [buildConfigModalFieldId(CONFIG_CHANNEL_AUTO_TRIGGER_THRESHOLD_FIELD, nonce)]: value,
  };
}

function makeOverrideChannels(): ChannelOverrideChannelTarget[] {
  return [
    { id: CHANNEL_ONE, name: "lounge", type: ChannelType.GuildText, rawPosition: 0, parentRawPosition: -1 },
    {
      id: CHANNEL_TWO,
      name: "announcements",
      type: ChannelType.GuildAnnouncement,
      rawPosition: 1,
      parentRawPosition: -1,
    },
    {
      id: "323456789012345678",
      name: "public-thread",
      type: ChannelType.PublicThread,
      rawPosition: 2,
      parentRawPosition: 0,
    },
    {
      id: "423456789012345678",
      name: "private-thread",
      type: ChannelType.PrivateThread,
      rawPosition: 3,
      parentRawPosition: 0,
    },
    {
      id: "523456789012345678",
      name: "announcement-thread",
      type: ChannelType.AnnouncementThread,
      rawPosition: 4,
      parentRawPosition: 1,
    },
    { id: VOICE_CHANNEL, name: "studio", type: ChannelType.GuildVoice, rawPosition: 5, parentRawPosition: -1 },
  ];
}

function makeLlm(llmId: number, provider: string, codename: string): LlmRow {
  return createLlmRow({
    llm_id: llmId,
    llm_provider: provider,
    llm_codename: codename,
  });
}

function promptOverrideFields(
  nonce: string,
  parts: readonly string[],
  mode: "append" | "replace" = "append",
): Record<string, string> {
  return {
    [buildConfigModalFieldId(CONFIG_CHANNEL_OVERRIDE_MODE_FIELD, nonce)]: mode,
    ...Object.fromEntries(
      CONFIG_CHANNEL_OVERRIDE_PROMPT_PART_FIELDS.map((field, index) => [
        buildConfigModalFieldId(field, nonce),
        parts[index] ?? "",
      ]),
    ),
  };
}

function contextNoteFields(nonce: string, note: string, depth: number | string): Record<string, string> {
  return {
    [buildConfigModalFieldId(CONFIG_CHANNEL_OVERRIDE_CONTEXT_NOTE_TEXT_FIELD, nonce)]: note,
    [buildConfigModalFieldId(CONFIG_CHANNEL_OVERRIDE_CONTEXT_NOTE_DEPTH_FIELD, nonce)]: String(depth),
  };
}

function overrideFingerprint(
  state: TomoriState,
  channelId: string,
  values: Partial<ConfigChannelsOverridesView> = {},
): string {
  return computeChannelOverridesFingerprint(
    state.server_id,
    channelId,
    values.prompt ?? null,
    values.contextNote ?? null,
    values.textModelOverride?.llm_id ?? null,
    state.llm?.llm_id ?? null,
  );
}

function makeOverrideLoader(
  state: TomoriState,
  channels: ChannelOverrideChannelTarget[],
  values: Partial<ConfigChannelsOverridesView> = {},
): ConfigRouteDependencies["loadChannelsView"] {
  return async (_interaction, selectedChannelId) =>
    makeChannelsView(state, undefined, undefined, channels, {
      ...values,
      selectedChannelId: selectedChannelId ?? values.selectedChannelId ?? null,
    });
}

describe("Channels Destinations routes", () => {
  it("uses the native Channel Select component type 8 in the welcome modal", () => {
    const modal = buildConfigWelcomeModal("en-US", "nonce1234567", [makePersona()], null, null);
    expect(modal.components[0]?.component?.type).toBe(8);
  });

  it("opens a modal without pre-deferring the button interaction", async () => {
    let acknowledgedBeforeModal = true;
    const harness = makeHarness({
      state: makePersona(),
      showModal: async (interaction) => {
        const target = interaction as { deferred: boolean; replied: boolean };
        acknowledgedBeforeModal = target.deferred || target.replied;
      },
    });
    const interaction = makeInteraction({ route: { action: "channels-log-open", locale: "en-US" } });

    await harness.dispatch(interaction);

    expect(acknowledgedBeforeModal).toBe(false);
  });

  it("opens both destination modals without loading the channel view and preserves Welcome defaults", async () => {
    const state = makePersona({
      config: {
        welcome_channel_disc_id: CHANNEL_TWO,
        welcome_prompt: "Welcome aboard.",
        welcome_persona_id: 55,
      } as TomoriState["config"],
    });
    const loadChannelsView = mock(async () => makeChannelsView(state));
    const shownModals: RawModalPayload[] = [];
    const harness = makeHarness({
      state,
      loadChannelsView,
      showModal: async (_interaction, payload) => {
        expect(loadChannelsView).not.toHaveBeenCalled();
        shownModals.push(payload);
      },
    });

    await harness.dispatch(makeInteraction({ route: { action: "channels-log-open", locale: "en-US" } }));
    await harness.dispatch(makeInteraction({ route: { action: "channels-welcome-open", locale: "en-US" } }));

    expect(loadChannelsView).not.toHaveBeenCalled();
    expect(shownModals).toHaveLength(2);
    const welcomeModal = shownModals[1];
    expect(welcomeModal?.components[1]?.component?.options).toContainEqual(
      expect.objectContaining({ value: "55", default: true }),
    );
    expect(welcomeModal?.components[2]?.component?.value).toBe("Welcome aboard.");
  });

  for (const [action, capacity] of [
    ["channels-welcome-open", 24],
    ["channels-autoch-configure-open", 25],
  ] as const) {
    function scenario() {
      const modals: RawModalPayload[] = [];
      const personas = formPersonas(40);
      const { dispatch } = makeHarness({
        state: personas[0],
        personas,
        showModal: async (_, modal) => {
          modals.push(modal);
        },
      });
      return {
        openId: buildConfigRouteId({ action, locale: "en-US" }),
        capacity,
        dispatch,
        modals,
        setPersonas: (rows: TomoriState[]) => {
          personas.splice(0, personas.length, ...rows);
        },
      };
    }

    it.each([
      capacity,
      capacity + 1,
      40,
      1000,
    ])(`${action} opens every advertised page for %i personas`, async (count) => {
      await checkFormPages(scenario(), count);
    });

    it(`${action} checks the displayed letters against the current roster`, async () => {
      await checkPageChanges(scenario());
    });
  }

  it("keeps category and page navigation active, and Cancel restores Welcome", async () => {
    const personas = formPersonas(40);
    const harness = makeHarness({ state: personas[0], personas });
    const open = makeInteraction({ route: { action: "channels-welcome-open", locale: "en-US" } });
    await harness.dispatch(open);
    const buttons = formButtons(open.edits[0]);
    const cancel = buttons.find((b) => b.label === localizedCopy("en-US", "general.pagination.cancel"));
    const category = buttons.find(
      (b) =>
        b.customId ===
        buildConfigRouteId({ action: "category", locale: "en-US", category: "channels", page: "destinations" }),
    );
    if (!cancel || !category) throw new Error("Missing navigation");
    for (const button of [cancel, category]) {
      expect(button.disabled).toBe(false);
      const back = createRouteInteraction({ customId: button.customId });
      await harness.dispatch(back);
      expect(JSON.stringify(back.edits)).toContain(open.customId);
    }
    const menu = buildConfigRouteId({ action: "page", locale: "en-US", category: "channels", page: "destinations" });
    expect(JSON.stringify(open.edits)).toContain(menu);
    const next = createRouteInteraction({ kind: "string-select", customId: menu, values: ["auto-trigger"] });
    await harness.dispatch(next);
    expect(JSON.stringify(next.edits)).toContain(
      buildConfigRouteId({ action: "channels-autoch-configure-open", locale: "en-US" }),
    );
  });

  it.each([
    "channels-welcome-open",
    "channels-autoch-configure-open",
  ] as const)("saves persona 40 from %s and returns to the channel page", async (action) => {
    const nonce = "nonce1234567";
    const personas = formPersonas(40);
    personas[0].config.welcome_persona_id = 40;
    const welcome = action === "channels-welcome-open";
    const modals: RawModalPayload[] = [];
    const harness = makeHarness({
      state: personas[0],
      personas,
      showModal: async (_, modal) => {
        modals.push(modal);
      },
      channelValues: {
        [buildConfigModalFieldId(
          welcome ? CONFIG_CHANNEL_WELCOME_FIELD : CONFIG_CHANNEL_AUTO_TRIGGER_CHANNEL_FIELD,
          nonce,
        )]: CHANNEL_ONE,
      },
      selectValues: {
        [buildConfigModalFieldId(
          welcome ? CONFIG_CHANNEL_WELCOME_PERSONA_FIELD : CONFIG_CHANNEL_AUTO_TRIGGER_PERSONA_FIELD,
          nonce,
        )]: "40",
        [buildConfigModalFieldId(CONFIG_CHANNEL_AUTO_TRIGGER_ENABLED_FIELD, nonce)]: "true",
      },
    });
    harness.dependencies.createNonce = () => nonce;
    const open = makeInteraction({ route: { action, locale: "en-US" } });
    await harness.dispatch(open);
    const choice = formButton(open.edits[0], "C");
    await harness.dispatch(createRouteInteraction({ customId: choice.customId }));
    const modal = modals[0];
    const option = modal.components[welcome ? 1 : 2].component?.options?.find((o) => o.value === "40");
    expect(option).toBeDefined();
    expect(option?.default).toBe(welcome);
    const saveWelcome = spyOn(configRepository, "updateWelcomeConfig").mockResolvedValue(true);
    const saveAuto = spyOn(configRepository, "updateAutoTriggerConfig").mockResolvedValue(true);
    const invalidate = spyOn(tomoriStateCache, "invalidateTomoriStateCache").mockImplementation(() => undefined);
    try {
      const submit = createRouteInteraction({
        customId: modal.custom_id,
        kind: "modal",
        fields: welcomeFields(nonce, "40", "Say hi"),
      });
      await harness.dispatch(submit);
      if (welcome) {
        expect(saveWelcome).toHaveBeenCalledWith(9, expect.objectContaining({ welcome_persona_id: 40 }));
        expect(saveAuto).not.toHaveBeenCalled();
      } else {
        expect(saveAuto).toHaveBeenCalledWith(9, {
          autoch_disc_ids: [CHANNEL_ONE],
          autoch_persona_overrides: [{ channel_disc_id: CHANNEL_ONE, persona_id: 40 }],
        });
        expect(saveWelcome).not.toHaveBeenCalled();
      }
      expect(JSON.stringify(submit.edits)).toContain(open.customId);
    } finally {
      saveWelcome.mockRestore();
      saveAuto.mockRestore();
      invalidate.mockRestore();
    }
  });

  it("does not clear Logs when Set receives the already configured channel", async () => {
    const nonce = "nonce1234567";
    const state = makePersona({ config: { thought_log_channel_disc_id: CHANNEL_ONE } as TomoriState["config"] });
    const recordAction = mock(() => undefined);
    const harness = makeHarness({
      state,
      recordAction,
      channelValues: { [buildConfigModalFieldId("channels_log_channel", nonce)]: CHANNEL_ONE },
    });
    const update = spyOn(configRepository, "updateChannelScopeConfig");
    const interaction = makeInteraction({
      route: { action: "channels-log-submit", locale: "en-US", nonce },
      kind: "modal",
    });

    await harness.dispatch(interaction);

    expect(update).not.toHaveBeenCalled();
    expect(recordAction).not.toHaveBeenCalled();
    expect(JSON.stringify(interaction.edits)).toContain("Already Set");
    update.mockRestore();
  });

  it("records telemetry after setting Logs", async () => {
    const nonce = "nonce1234567";
    const state = makePersona({ config: { autoch_disc_ids: [CHANNEL_ONE] } as TomoriState["config"] });
    const recordAction = mock(() => undefined);
    const harness = makeHarness({
      state,
      recordAction,
      channelValues: { [buildConfigModalFieldId(CONFIG_CHANNEL_LOG_FIELD, nonce)]: CHANNEL_ONE },
    });
    const update = spyOn(configRepository, "updateChannelScopeConfig").mockImplementation(async () => true);
    const invalidate = spyOn(tomoriStateCache, "invalidateTomoriStateCache").mockImplementation(() => undefined);
    const interaction = makeInteraction({
      route: { action: "channels-log-submit", locale: "en-US", nonce },
      kind: "modal",
    });

    await harness.dispatch(interaction);

    expect(recordAction).toHaveBeenCalledTimes(1);
    expect(recordAction).toHaveBeenCalledWith({
      action: "server-config.workspace.thought-logs-channel.set",
      serverId: 9,
      userDiscId: "user-1",
    });
    update.mockRestore();
    invalidate.mockRestore();
  });

  it("clears Logs through the repository after acknowledging the interaction", async () => {
    const state = makePersona({ config: { thought_log_channel_disc_id: CHANNEL_ONE } as TomoriState["config"] });
    const recordAction = mock(() => undefined);
    const harness = makeHarness({ state, recordAction });
    const events: string[] = [];
    const update = spyOn(configRepository, "updateChannelScopeConfig").mockImplementation(async () => {
      events.push("write");
      expect(interaction.deferred || interaction.replied).toBe(true);
      return true;
    });
    const invalidate = spyOn(tomoriStateCache, "invalidateTomoriStateCache").mockImplementation(() => {
      events.push("invalidate");
    });
    const interaction = makeInteraction({
      route: { action: "channels-log-clear", locale: "en-US", channelId: CHANNEL_ONE },
    });

    await harness.dispatch(interaction);

    expect(update).toHaveBeenCalledWith(9, { thought_log_channel_disc_id: null });
    expect(events).toEqual(["write", "invalidate"]);
    expect(recordAction).toHaveBeenCalledTimes(1);
    expect(recordAction).toHaveBeenCalledWith({
      action: "server-config.workspace.thought-logs-channel.clear",
      serverId: 9,
      userDiscId: "user-1",
    });
    update.mockRestore();
    invalidate.mockRestore();
  });

  it("writes the welcome channel, prompt, and Random persona together", async () => {
    const nonce = "nonce1234567";
    const state = makePersona({ config: {} as TomoriState["config"] });
    const recordAction = mock(() => undefined);
    const harness = makeHarness({
      state,
      recordAction,
      channelValues: { [buildConfigModalFieldId(CONFIG_CHANNEL_WELCOME_FIELD, nonce)]: CHANNEL_TWO },
      selectValues: { [buildConfigModalFieldId(CONFIG_CHANNEL_WELCOME_PERSONA_FIELD, nonce)]: "random" },
    });
    const update = spyOn(configRepository, "updateWelcomeConfig").mockImplementation(async (_serverId, patch) => {
      expect(interaction.deferred || interaction.replied).toBe(true);
      expect(patch).toEqual({
        welcome_channel_disc_id: CHANNEL_TWO,
        welcome_prompt: "Welcome aboard.",
        welcome_persona_id: null,
      });
      return true;
    });
    const invalidate = spyOn(tomoriStateCache, "invalidateTomoriStateCache").mockImplementation(() => undefined);
    const interaction = makeInteraction({
      route: { action: "channels-welcome-submit", locale: "en-US", nonce },
      kind: "modal",
      fields: welcomeFields(nonce, "random", "  Welcome aboard.  "),
    });

    await harness.dispatch(interaction);

    expect(update).toHaveBeenCalledTimes(1);
    expect(invalidate).toHaveBeenCalledWith("guild-1");
    expect(recordAction).toHaveBeenCalledTimes(1);
    expect(recordAction).toHaveBeenCalledWith({
      action: "server-config.workspace.welcome-channel.set",
      serverId: 9,
      userDiscId: "user-1",
    });
    update.mockRestore();
    invalidate.mockRestore();
  });

  it("refuses an empty prompt and an unknown persona before writing", async () => {
    const nonce = "nonce1234567";
    const state = makePersona({ config: {} as TomoriState["config"] });
    const recordAction = mock(() => undefined);
    const update = spyOn(configRepository, "updateWelcomeConfig");
    const emptyPromptHarness = makeHarness({
      state,
      recordAction,
      channelValues: { [buildConfigModalFieldId(CONFIG_CHANNEL_WELCOME_FIELD, nonce)]: CHANNEL_TWO },
      selectValues: { [buildConfigModalFieldId(CONFIG_CHANNEL_WELCOME_PERSONA_FIELD, nonce)]: "random" },
    });
    await emptyPromptHarness.dispatch(
      makeInteraction({
        route: { action: "channels-welcome-submit", locale: "en-US", nonce },
        kind: "modal",
        fields: welcomeFields(nonce, "random", "   "),
      }),
    );
    expect(update).not.toHaveBeenCalled();

    const unknownPersonaHarness = makeHarness({
      state,
      recordAction,
      channelValues: { [buildConfigModalFieldId(CONFIG_CHANNEL_WELCOME_FIELD, nonce)]: CHANNEL_TWO },
      selectValues: { [buildConfigModalFieldId(CONFIG_CHANNEL_WELCOME_PERSONA_FIELD, nonce)]: "999" },
    });
    await unknownPersonaHarness.dispatch(
      makeInteraction({
        route: { action: "channels-welcome-submit", locale: "en-US", nonce },
        kind: "modal",
        fields: welcomeFields(nonce, "999", "Welcome aboard."),
      }),
    );
    expect(update).not.toHaveBeenCalled();
    expect(recordAction).not.toHaveBeenCalled();
    update.mockRestore();
  });

  it("records telemetry after clearing Welcome", async () => {
    const state = makePersona({
      config: {
        welcome_channel_disc_id: CHANNEL_TWO,
        welcome_prompt: "Welcome aboard.",
        welcome_persona_id: 55,
      } as TomoriState["config"],
    });
    const recordAction = mock(() => undefined);
    const harness = makeHarness({ state, recordAction });
    const update = spyOn(configRepository, "updateWelcomeConfig").mockImplementation(async () => true);
    const invalidate = spyOn(tomoriStateCache, "invalidateTomoriStateCache").mockImplementation(() => undefined);
    const interaction = makeInteraction({
      route: { action: "channels-welcome-clear", locale: "en-US", channelId: CHANNEL_TWO },
    });

    await harness.dispatch(interaction);

    expect(recordAction).toHaveBeenCalledTimes(1);
    expect(recordAction).toHaveBeenCalledWith({
      action: "server-config.workspace.welcome-channel.clear",
      serverId: 9,
      userDiscId: "user-1",
    });
    update.mockRestore();
    invalidate.mockRestore();
  });

  it("does not write when Clear Welcome is already unconfigured", async () => {
    const state = makePersona({ config: {} as TomoriState["config"] });
    const recordAction = mock(() => undefined);
    const harness = makeHarness({ state, recordAction });
    const update = spyOn(configRepository, "updateWelcomeConfig");
    const interaction = makeInteraction({ route: { action: "channels-welcome-clear", locale: "en-US" } });

    await harness.dispatch(interaction);

    expect(update).not.toHaveBeenCalled();
    expect(recordAction).not.toHaveBeenCalled();
    expect(JSON.stringify(interaction.edits)).toContain(
      localizer("en-US", "commands.config.panel.channels_welcome_not_configured_heading"),
    );
    update.mockRestore();
  });

  it("does not record telemetry for a stale Logs clear", async () => {
    const state = makePersona({ config: { thought_log_channel_disc_id: CHANNEL_ONE } as TomoriState["config"] });
    const recordAction = mock(() => undefined);
    const harness = makeHarness({ state, recordAction });
    const update = spyOn(configRepository, "updateChannelScopeConfig");
    const interaction = makeInteraction({
      route: { action: "channels-log-clear", locale: "en-US", channelId: CHANNEL_TWO },
    });

    await harness.dispatch(interaction);

    expect(update).not.toHaveBeenCalled();
    expect(recordAction).not.toHaveBeenCalled();
    update.mockRestore();
  });

  it("denies every Destinations write route to a non-manager and to a DM", async () => {
    const nonce = "nonce1234567";
    const state = makePersona({ config: { thought_log_channel_disc_id: CHANNEL_ONE } as TomoriState["config"] });
    const updateLog = spyOn(configRepository, "updateChannelScopeConfig");
    const updateWelcome = spyOn(configRepository, "updateWelcomeConfig");
    const routes: Array<{ route: ConfigPanelRoute; kind: "button" | "modal"; fields?: Record<string, string> }> = [
      {
        route: { action: "channels-log-submit", locale: "en-US", nonce },
        kind: "modal",
        fields: welcomeFields(nonce, "random", "Welcome aboard."),
      },
      { route: { action: "channels-log-clear", locale: "en-US", channelId: CHANNEL_ONE }, kind: "button" },
      {
        route: { action: "channels-welcome-submit", locale: "en-US", nonce },
        kind: "modal",
        fields: welcomeFields(nonce, "random", "Welcome aboard."),
      },
      { route: { action: "channels-welcome-clear", locale: "en-US", channelId: CHANNEL_ONE }, kind: "button" },
    ];

    for (const entry of routes) {
      const harness = makeHarness({ state, isManager: false });
      await harness.dispatch(makeInteraction({ ...entry, isManager: false }));
      const dmHarness = makeHarness({ state, inGuild: false });
      await dmHarness.dispatch(makeInteraction({ ...entry, inGuild: false }));
    }

    expect(updateLog).not.toHaveBeenCalled();
    expect(updateWelcome).not.toHaveBeenCalled();
    updateLog.mockRestore();
    updateWelcome.mockRestore();
  });

  it("keeps every declared route in the bounded custom-ID format", () => {
    const longest = buildConfigRouteId({
      action: "channels-welcome-clear",
      locale: "en-US",
      channelId: "12345678901234567890",
    });
    expect(longest.length).toBeLessThan(100);
    expect(Object.keys(CONFIG_ROUTE_CODECS)).toContain("channels-welcome-clear");
  });
});

describe("Channels Destinations panel", () => {
  it("renders both destination sections and disables every write on a stale read", () => {
    const state = makePersona({
      config: {
        thought_log_channel_disc_id: CHANNEL_ONE,
        welcome_channel_disc_id: CHANNEL_TWO,
        welcome_prompt: "Welcome aboard.",
        welcome_persona_id: 55,
      } as TomoriState["config"],
    });
    const view = makeChannelsView(state);
    const payload = buildConfigPanelPayload({
      locale: "en-US",
      actor: { workspaceKind: "guild", isManager: true },
      category: "channels",
      page: "destinations",
      personas: [state],
      selectedPersonaId: null,
      readStatus: "stale",
      channelsView: view,
    });
    const serialized = JSON.stringify(payload);

    expect(serialized).toContain("Logs & Welcome");
    expect(serialized).toContain("Logs");
    expect(serialized).toContain(localizer("en-US", "commands.config.panel.channels_welcome_title"));
    expect(serialized).toMatch(localizedProse("en-US", "commands.config.panel.channels_logs_description"));
    expect(serialized).toContain("Welcome aboard.");
    expect(serialized).toContain('"disabled":true');
  });

  it("keeps both channel persona actions as buttons when the roster grows", () => {
    for (const [page, action, capacity] of [
      ["destinations", "channels-welcome-open", WELCOME_PERSONA_PAGE_SIZE],
      ["auto-trigger", "channels-autoch-configure-open", 25],
    ] as const) {
      for (const count of [capacity, capacity + 1]) {
        const personas = formPersonas(count);
        const payload = buildConfigPanelPayload({
          locale: "en-US",
          actor: { workspaceKind: "guild", isManager: true },
          category: "channels",
          page,
          personas,
          selectedPersonaId: null,
          readStatus: "fresh",
          channelsView: makeChannelsView(personas[0]),
        });
        expect(formButtons(payload)).toContainEqual(
          expect.objectContaining({
            customId: buildConfigRouteId({ action, locale: "en-US" }),
            disabled: false,
          }),
        );
      }
    }
  });

  it("renders only the Destinations heading when its view is absent", () => {
    const payload = buildConfigPanelPayload({
      locale: "en-US",
      actor: { workspaceKind: "guild", isManager: true },
      category: "channels",
      page: "destinations",
      personas: [makePersona()],
      selectedPersonaId: null,
      readStatus: "fresh",
    });

    const serialized = JSON.stringify(payload);
    expect(serialized).toContain("### Logs & Welcome");
    expect(serialized).not.toContain(localizer("en-US", "commands.config.panel.channels_welcome_title"));
  });
});

describe("Channels Auto-Trigger routes", () => {
  it("reads only cached text channels with the shared checklist ordering", () => {
    let fetchCalled = false;
    const guild = {
      channels: {
        cache: new Map([
          ["2", { id: "2", name: "same-position-z", type: ChannelType.GuildText, rawPosition: 2, parent: null }],
          [
            "1",
            {
              id: "1",
              name: "same-position-a",
              type: ChannelType.GuildText,
              rawPosition: 2,
              parent: { rawPosition: -1 },
            },
          ],
          ["3", { id: "3", name: "voice", type: ChannelType.GuildVoice, rawPosition: 0, parent: null }],
        ]),
        fetch: async () => {
          fetchCalled = true;
          throw new Error("panel channel reads must not fetch");
        },
      },
    };

    for (const channel of guild.channels.cache.values()) {
      Object.assign(channel, {
        isDMBased: () => false,
        isThread: () => false,
        permissionsFor: createGuildTextChannel(channel.id).permissionsFor,
        permissionOverwrites: createGuildTextChannel(channel.id).permissionOverwrites,
        guild: createGuildTextChannel(channel.id).guild,
      });
    }
    const channels = loadCachedGuildTextChecklistChannels(guild as never);

    expect(fetchCalled).toBe(false);
    expect(channels.map((channel) => channel.id)).toEqual(["1", "2"]);
  });

  it("renders Auto-Trigger controls, five-group checkbox type 22, and bounded routes", () => {
    const state = makePersona();
    const channels = makeChecklistChannels(51);
    const view = makeChannelsView(state, channels);
    const payload = buildConfigPanelPayload({
      locale: "en-US",
      actor: { workspaceKind: "guild", isManager: true },
      category: "channels",
      page: "auto-trigger",
      personas: [state],
      selectedPersonaId: null,
      readStatus: "fresh",
      channelsView: view,
      channelsAutoTriggerRangeIndex: 1,
    });
    const modal = buildConfigAutoTriggerChannelsModal(
      "en-US",
      "nonce1234567",
      1,
      autoTriggerFingerprint(state, channels),
      channels.slice(50),
      new Set(),
    );
    const configureModal = buildConfigAutoTriggerConfigureModal(
      "en-US",
      "nonce1234567",
      autoTriggerFingerprint(state, channels),
      [state],
    );

    expect(JSON.stringify(payload)).toContain(localizer("en-US", "commands.config.panel.channels_auto_trigger_title"));
    expect(JSON.stringify(payload)).toContain(
      localizer("en-US", "commands.config.panel.channels_auto_trigger_manage_button"),
    );
    expect(JSON.stringify(payload)).not.toContain("Add Channels");
    expect(JSON.stringify(payload)).toContain(
      localizer("en-US", "commands.config.panel.channels_auto_trigger_configure_button"),
    );
    expect(JSON.stringify(payload)).toContain(
      localizer("en-US", "commands.config.panel.channels_auto_trigger_edit_threshold_button"),
    );
    expect(modal.components[0]?.component?.type).toBe(22);
    expect(configureModal.components[0]?.component?.type).toBe(8);
    expect(
      buildConfigRouteId({
        action: "channels-autoch-submit",
        locale: "en-US",
        start: 1,
        fp: "abcd1234",
        nonce: "nonce1234567",
      }).length,
    ).toBeLessThan(100);
  });

  it("keeps channels outside the submitted range in both directions", async () => {
    const channels = makeChecklistChannels(51);
    const rangeOneChannel = channels[0];
    const rangeTwoChannel = channels[50];
    if (!rangeOneChannel || !rangeTwoChannel) throw new Error("test channels missing");

    const firstState = makePersona({
      config: { autoch_disc_ids: [rangeOneChannel.id, rangeTwoChannel.id] } as TomoriState["config"],
    });
    const firstNonce = "nonce1234567";
    const firstUpdate = spyOn(configRepository, "updateAutoTriggerConfig").mockImplementation(async () => true);
    const firstRecordAction = mock(() => undefined);
    const firstHarness = makeHarness({
      state: firstState,
      recordAction: firstRecordAction,
      loadChannelsView: async () => {
        return makeChannelsView(firstState, channels);
      },
      checkboxValues: checkboxValues(firstNonce, [[], [], [], [], []]),
    });
    await firstHarness.dispatch(
      makeInteraction({
        route: {
          action: "channels-autoch-submit",
          locale: "en-US",
          start: 0,
          fp: autoTriggerFingerprint(firstState, channels),
          nonce: firstNonce,
        },
        kind: "modal",
      }),
    );
    expect(firstUpdate).toHaveBeenCalledWith(9, {
      autoch_disc_ids: [rangeTwoChannel.id],
      autoch_persona_overrides: [],
    });
    expect(firstRecordAction).toHaveBeenCalledWith({
      action: "server-config.workspace.auto-trigger-channels.set",
      serverId: 9,
      userDiscId: "user-1",
    });
    firstUpdate.mockRestore();

    const secondState = makePersona({
      config: { autoch_disc_ids: [rangeOneChannel.id] } as TomoriState["config"],
    });
    const secondNonce = "nonce2234567";
    const secondUpdate = spyOn(configRepository, "updateAutoTriggerConfig").mockImplementation(async () => true);
    const secondHarness = makeHarness({
      state: secondState,
      loadChannelsView: async () => makeChannelsView(secondState, channels),
      checkboxValues: checkboxValues(secondNonce, [[rangeTwoChannel.id]]),
    });
    await secondHarness.dispatch(
      makeInteraction({
        route: {
          action: "channels-autoch-submit",
          locale: "en-US",
          start: 1,
          fp: autoTriggerFingerprint(secondState, channels),
          nonce: secondNonce,
        },
        kind: "modal",
      }),
    );
    expect(secondUpdate).toHaveBeenCalledWith(9, {
      autoch_disc_ids: [rangeOneChannel.id, rangeTwoChannel.id],
      autoch_persona_overrides: [],
    });
    secondUpdate.mockRestore();
  });

  it("preserves retained persona overrides and prunes removed ones", async () => {
    const alterPersona = makePersona({ persona_id: 56, persona_nickname: "Juno", is_alter: true });
    const state = makePersona({
      config: {
        autoch_disc_ids: [CHANNEL_ONE, CHANNEL_TWO],
        autoch_persona_overrides: [
          { channel_disc_id: CHANNEL_TWO, persona_id: 56 },
          { channel_disc_id: CHANNEL_ONE, persona_id: 56 },
        ],
      } as TomoriState["config"],
    });
    const nonce = "nonce3234567";
    const update = spyOn(configRepository, "updateAutoTriggerConfig").mockImplementation(async () => true);
    const harness = makeHarness({
      state,
      personas: [state, alterPersona],
      checkboxValues: checkboxValues(nonce, [[CHANNEL_ONE]]),
    });

    await harness.dispatch(
      makeInteraction({
        route: {
          action: "channels-autoch-submit",
          locale: "en-US",
          start: 0,
          fp: autoTriggerFingerprint(state, [{ id: CHANNEL_ONE }, { id: CHANNEL_TWO }]),
          nonce,
        },
        kind: "modal",
      }),
    );

    expect(update).toHaveBeenCalledWith(9, {
      autoch_disc_ids: [CHANNEL_ONE],
      autoch_persona_overrides: [{ channel_disc_id: CHANNEL_ONE, persona_id: 56 }],
    });
    update.mockRestore();
  });

  it("deletes a single-channel override when returning to main or disabling", async () => {
    const alterPersona = makePersona({ persona_id: 56, persona_nickname: "Juno", is_alter: true });
    const state = makePersona({
      config: {
        autoch_disc_ids: [CHANNEL_ONE],
        autoch_persona_overrides: [{ channel_disc_id: CHANNEL_ONE, persona_id: 56 }],
      } as TomoriState["config"],
    });
    const nonce = "nonce4234567";
    const channelField = buildConfigModalFieldId(CONFIG_CHANNEL_AUTO_TRIGGER_CHANNEL_FIELD, nonce);
    const enabledField = buildConfigModalFieldId(CONFIG_CHANNEL_AUTO_TRIGGER_ENABLED_FIELD, nonce);
    const personaField = buildConfigModalFieldId(CONFIG_CHANNEL_AUTO_TRIGGER_PERSONA_FIELD, nonce);
    const update = spyOn(configRepository, "updateAutoTriggerConfig").mockImplementation(async () => true);
    const recordAction = mock(() => undefined);
    const firstHarness = makeHarness({
      state,
      personas: [state, alterPersona],
      recordAction,
      channelValues: { [channelField]: CHANNEL_ONE },
      selectValues: { [enabledField]: "true", [personaField]: "55" },
    });
    await firstHarness.dispatch(
      makeInteraction({
        route: {
          action: "channels-autoch-configure-submit",
          locale: "en-US",
          fp: autoTriggerFingerprint(state, [{ id: CHANNEL_ONE }, { id: CHANNEL_TWO }]),
          nonce,
        },
        kind: "modal",
      }),
    );
    expect(update).toHaveBeenCalledWith(9, {
      autoch_disc_ids: [CHANNEL_ONE],
      autoch_persona_overrides: [],
    });
    expect(recordAction).toHaveBeenCalledTimes(1);
    expect(recordAction).toHaveBeenCalledWith({
      action: "server-config.workspace.auto-trigger-channels.configure",
      serverId: 9,
      userDiscId: "user-1",
    });

    update.mockClear();
    const secondHarness = makeHarness({
      state,
      personas: [state, alterPersona],
      channelValues: { [channelField]: CHANNEL_ONE },
      selectValues: { [enabledField]: "false", [personaField]: "56" },
    });
    await secondHarness.dispatch(
      makeInteraction({
        route: {
          action: "channels-autoch-configure-submit",
          locale: "en-US",
          fp: autoTriggerFingerprint(state, [{ id: CHANNEL_ONE }, { id: CHANNEL_TWO }]),
          nonce,
        },
        kind: "modal",
      }),
    );
    expect(update).toHaveBeenCalledWith(9, {
      autoch_disc_ids: [],
      autoch_persona_overrides: [],
    });
    update.mockRestore();
  });

  it("accepts every threshold mode and passes the rolled target with the range", async () => {
    const random = spyOn(Math, "random").mockReturnValue(0.5);
    const calls: Array<[number, number, number, number, number]> = [];
    const setThreshold = spyOn(configRepository, "setAutoChatThreshold").mockImplementation(
      async (serverId, personaId, threshold, maxThreshold, nextTarget) => {
        calls.push([serverId, personaId, threshold, maxThreshold, nextTarget]);
        return { persona_id: personaId, autoch_counter: 0, autoch_next_target: nextTarget };
      },
    );
    const modes = [
      { current: [1, 1] as const, input: "0", next: [0, 0] as const },
      { current: [0, 0] as const, input: "5", next: [5, 5] as const },
      { current: [5, 5] as const, input: "2-8", next: [2, 8] as const },
      { current: [2, 8] as const, input: "9999", next: [9999, 9999] as const },
    ];

    for (const [index, mode] of modes.entries()) {
      const state = makePersona({
        config: {
          autoch_threshold: mode.current[0],
          autoch_threshold_max: mode.current[1],
        } as TomoriState["config"],
      });
      const nonce = `nonce${index + 5}234567`;
      const recordAction = mock(() => undefined);
      const harness = makeHarness({
        state,
        recordAction,
      });
      const interaction = makeInteraction({
        route: {
          action: "channels-autoch-threshold-submit",
          locale: "en-US",
          fp: autoTriggerFingerprint(state, [{ id: CHANNEL_ONE }, { id: CHANNEL_TWO }]),
          nonce,
        },
        kind: "modal",
        fields: thresholdFields(nonce, mode.input),
      });
      let acknowledged = false;
      setThreshold.mockImplementationOnce(async (serverId, personaId, threshold, maxThreshold, nextTarget) => {
        acknowledged = interaction.deferred || interaction.replied;
        calls.push([serverId, personaId, threshold, maxThreshold, nextTarget]);
        return { persona_id: personaId, autoch_counter: 0, autoch_next_target: nextTarget };
      });

      await harness.dispatch(interaction);

      expect(acknowledged).toBe(true);
      expect(recordAction).toHaveBeenCalledTimes(1);
      expect(recordAction).toHaveBeenCalledWith({
        action: "server-config.workspace.auto-trigger-threshold.set",
        serverId: 9,
        userDiscId: "user-1",
      });
    }

    expect(calls).toEqual([
      [9, 55, 0, 0, 0],
      [9, 55, 5, 5, 5],
      [9, 55, 2, 8, 5],
      [9, 55, 9999, 9999, 9999],
    ]);
    setThreshold.mockRestore();
    random.mockRestore();
  });

  it("rejects invalid threshold input without writing", async () => {
    const setThreshold = spyOn(configRepository, "setAutoChatThreshold");
    const state = makePersona({
      config: { autoch_threshold: 5, autoch_threshold_max: 5 } as TomoriState["config"],
    });
    const inputs = ["0-1", "5-3", "10000-10000", "abc", "5-", "-5", "1-2-3"];
    for (const [index, input] of inputs.entries()) {
      const nonce = `nonce${index + 3}234567`;
      const harness = makeHarness({ state });
      const interaction = makeInteraction({
        route: {
          action: "channels-autoch-threshold-submit",
          locale: "en-US",
          fp: autoTriggerFingerprint(state, [{ id: CHANNEL_ONE }, { id: CHANNEL_TWO }]),
          nonce,
        },
        kind: "modal",
        fields: thresholdFields(nonce, input),
      });
      await harness.dispatch(interaction);
      expect(JSON.stringify(interaction.edits)).toMatch(
        localizedProse("en-US", "commands.config.panel.channels_auto_trigger_threshold_invalid_detail", {
          max: MAX_THRESHOLD,
        }),
      );
    }
    expect(setThreshold).not.toHaveBeenCalled();
    setThreshold.mockRestore();
  });

  it("returns a no-op receipt without writing or telemetry for bulk and threshold submissions", async () => {
    const state = makePersona({
      config: {
        autoch_disc_ids: [CHANNEL_ONE],
        autoch_threshold: 5,
        autoch_threshold_max: 5,
      } as TomoriState["config"],
    });
    const nonce = "nonce6234567";
    const update = spyOn(configRepository, "updateAutoTriggerConfig");
    const setThreshold = spyOn(configRepository, "setAutoChatThreshold");
    const recordAction = mock(() => undefined);
    const harness = makeHarness({
      state,
      recordAction,
      checkboxValues: checkboxValues(nonce, [[CHANNEL_ONE]]),
    });
    const bulkInteraction = makeInteraction({
      route: {
        action: "channels-autoch-submit",
        locale: "en-US",
        start: 0,
        fp: autoTriggerFingerprint(state, [{ id: CHANNEL_ONE }, { id: CHANNEL_TWO }]),
        nonce,
      },
      kind: "modal",
    });
    await harness.dispatch(bulkInteraction);
    const thresholdInteraction = makeInteraction({
      route: {
        action: "channels-autoch-threshold-submit",
        locale: "en-US",
        fp: autoTriggerFingerprint(state, [{ id: CHANNEL_ONE }, { id: CHANNEL_TWO }]),
        nonce,
      },
      kind: "modal",
      fields: thresholdFields(nonce, "5"),
    });
    await harness.dispatch(thresholdInteraction);

    expect(update).not.toHaveBeenCalled();
    expect(setThreshold).not.toHaveBeenCalled();
    expect(recordAction).not.toHaveBeenCalled();
    expect(JSON.stringify(bulkInteraction.edits)).toContain("Already Set");
    expect(JSON.stringify(thresholdInteraction.edits)).toContain("Already Set");
    update.mockRestore();
    setThreshold.mockRestore();
  });

  it("rejects a stale auto-trigger submit without writing or telemetry", async () => {
    const state = makePersona({ config: { autoch_disc_ids: [CHANNEL_ONE] } as TomoriState["config"] });
    const nonce = "nonce6534567";
    const update = spyOn(configRepository, "updateAutoTriggerConfig");
    const recordAction = mock(() => undefined);
    const harness = makeHarness({
      state,
      recordAction,
      checkboxValues: checkboxValues(nonce, [[]]),
    });

    await harness.dispatch(
      makeInteraction({
        route: {
          action: "channels-autoch-submit",
          locale: "en-US",
          start: 0,
          fp: "stale123",
          nonce,
        },
        kind: "modal",
      }),
    );

    expect(update).not.toHaveBeenCalled();
    expect(recordAction).not.toHaveBeenCalled();
    update.mockRestore();
  });

  it("acknowledges each auto-trigger write and invalidates only after success", async () => {
    const state = makePersona({ config: { autoch_disc_ids: [CHANNEL_ONE] } as TomoriState["config"] });
    const invalidationEvents: string[] = [];
    const invalidate = spyOn(tomoriStateCache, "invalidateTomoriStateCache").mockImplementation(() => {
      invalidationEvents.push("invalidate");
    });
    const update = spyOn(configRepository, "updateAutoTriggerConfig").mockImplementation(async () => {
      invalidationEvents.push("write");
      expect(interaction.deferred || interaction.replied).toBe(true);
      return true;
    });
    const nonce = "nonce7234567";
    const interaction = makeInteraction({
      route: {
        action: "channels-autoch-submit",
        locale: "en-US",
        start: 0,
        fp: autoTriggerFingerprint(state, [{ id: CHANNEL_ONE }, { id: CHANNEL_TWO }]),
        nonce,
      },
      kind: "modal",
    });
    const harness = makeHarness({
      state,
      checkboxValues: checkboxValues(nonce, [[]]),
    });
    await harness.dispatch(interaction);
    expect(invalidationEvents).toEqual(["write", "invalidate"]);
    update.mockRestore();

    const configureUpdate = spyOn(configRepository, "updateAutoTriggerConfig").mockImplementation(async () => {
      expect(configureInteraction.deferred || configureInteraction.replied).toBe(true);
      return true;
    });
    const configureNonce = "nonce8234567";
    const configureInteraction = makeInteraction({
      route: {
        action: "channels-autoch-configure-submit",
        locale: "en-US",
        fp: autoTriggerFingerprint(state, [{ id: CHANNEL_ONE }, { id: CHANNEL_TWO }]),
        nonce: configureNonce,
      },
      kind: "modal",
    });
    const configureHarness = makeHarness({
      state,
      channelValues: {
        [buildConfigModalFieldId(CONFIG_CHANNEL_AUTO_TRIGGER_CHANNEL_FIELD, configureNonce)]: CHANNEL_ONE,
      },
      selectValues: {
        [buildConfigModalFieldId(CONFIG_CHANNEL_AUTO_TRIGGER_ENABLED_FIELD, configureNonce)]: "false",
        [buildConfigModalFieldId(CONFIG_CHANNEL_AUTO_TRIGGER_PERSONA_FIELD, configureNonce)]: "55",
      },
    });
    await configureHarness.dispatch(configureInteraction);
    configureUpdate.mockRestore();

    const thresholdUpdate = spyOn(configRepository, "setAutoChatThreshold").mockImplementation(async () => {
      expect(thresholdInteraction.deferred || thresholdInteraction.replied).toBe(true);
      return { persona_id: 55, autoch_counter: 0, autoch_next_target: 5 };
    });
    const thresholdNonce = "nonce9234567";
    const thresholdInteraction = makeInteraction({
      route: {
        action: "channels-autoch-threshold-submit",
        locale: "en-US",
        fp: autoTriggerFingerprint(state, [{ id: CHANNEL_ONE }, { id: CHANNEL_TWO }]),
        nonce: thresholdNonce,
      },
      kind: "modal",
      fields: thresholdFields(thresholdNonce, "5"),
    });
    const thresholdHarness = makeHarness({ state });
    await thresholdHarness.dispatch(thresholdInteraction);
    thresholdUpdate.mockRestore();
    invalidate.mockRestore();
  });

  it("rejects every forged auto-trigger write route for members and DMs", async () => {
    const state = makePersona();
    const update = spyOn(configRepository, "updateAutoTriggerConfig");
    const setThreshold = spyOn(configRepository, "setAutoChatThreshold");
    const routes: ConfigPanelRoute[] = [
      {
        action: "channels-autoch-submit",
        locale: "en-US",
        start: 0,
        fp: "abcd1234",
        nonce: "nonce1234567",
      },
      {
        action: "channels-autoch-configure-submit",
        locale: "en-US",
        fp: "abcd1234",
        nonce: "nonce1234567",
      },
      {
        action: "channels-autoch-threshold-submit",
        locale: "en-US",
        fp: "abcd1234",
        nonce: "nonce1234567",
      },
    ];
    for (const route of routes) {
      await makeHarness({ state, isManager: false }).dispatch(
        makeInteraction({ route, kind: "modal", isManager: false }),
      );
      await makeHarness({ state, inGuild: false }).dispatch(makeInteraction({ route, kind: "modal", inGuild: false }));
    }
    expect(update).not.toHaveBeenCalled();
    expect(setThreshold).not.toHaveBeenCalled();
    update.mockRestore();
    setThreshold.mockRestore();
  });

  it("opens Auto-Trigger modals without pre-deferring and uses the cache-only view", async () => {
    const state = makePersona();
    let acknowledgedBeforeModal = true;
    const loadChannelsView = mock(async () => makeChannelsView(state));
    const harness = makeHarness({
      state,
      loadChannelsView,
      showModal: async (interaction) => {
        acknowledgedBeforeModal = interaction.deferred || interaction.replied;
      },
    });

    await harness.dispatch(makeInteraction({ route: { action: "channels-autoch-manage-open", locale: "en-US" } }));
    await harness.dispatch(makeInteraction({ route: { action: "channels-autoch-configure-open", locale: "en-US" } }));
    await harness.dispatch(makeInteraction({ route: { action: "channels-autoch-threshold-open", locale: "en-US" } }));

    expect(acknowledgedBeforeModal).toBe(false);
    expect(loadChannelsView).toHaveBeenCalledTimes(3);
  });
});

describe("Channels Rules", () => {
  it("shows automatic and manual privacy with explicit sharing choices across locales", () => {
    const cases = collectCaseFailures();
    for (const locale of RUNTIME_LOCALES) {
      for (const bypass of [false, true]) {
        cases.check(`${locale}, bypass=${bypass}`, () => {
          const resolvedLocale = (key: string) => (hasLocaleKey(locale, key) ? locale : "en-US");
          const state = makePersona({ config: { private_channel_ids: [CHANNEL_TWO], stm_privacy_bypass: bypass } });
          const channels: ChecklistChannelTarget[] = [
            { id: CHANNEL_ONE, name: "mods", rawPosition: 0, parentRawPosition: -1, privacyReason: "restricted" },
            { id: CHANNEL_TWO, name: "quiet", rawPosition: 1, parentRawPosition: -1 },
          ];
          const payload = buildConfigPanelPayload({
            locale,
            actor: { workspaceKind: "guild", isManager: true },
            category: "channels",
            page: "rules",
            personas: [state],
            selectedPersonaId: null,
            readStatus: "fresh",
            channelsView: makeChannelsView(state, channels),
            permissionsView: {
              capabilities: { toolUseEnabled: true, includeElevenLabs: false, definitionStates: {} },
              privacy: { stmPrivacyBypass: bypass },
            },
          });
          const serialized = JSON.stringify(payload);
          expect(serialized).toMatch(
            localizedProse(
              resolvedLocale("commands.config.panel.channels_rules_private_automatic"),
              "commands.config.panel.channels_rules_private_automatic",
              {
                channel: `<#${CHANNEL_ONE}>`,
              },
            ),
          );
          expect(serialized).toMatch(
            localizedProse(
              resolvedLocale("commands.config.panel.channels_rules_private_manual"),
              "commands.config.panel.channels_rules_private_manual",
              {
                channel: `<#${CHANNEL_TWO}>`,
              },
            ),
          );
          expect(serialized).toContain(
            localizedCopy(
              resolvedLocale("commands.config.panel.channels_rules_stm_sharing_title"),
              "commands.config.panel.channels_rules_stm_sharing_title",
            ),
          );
          expect(serialized).toContain(
            localizedCopy(
              resolvedLocale("commands.config.panel.permissions_privacy_blocked_button"),
              "commands.config.panel.permissions_privacy_blocked_button",
            ),
          );
          expect(serialized).toContain(
            localizedCopy(
              resolvedLocale("commands.config.panel.permissions_privacy_allowed_button"),
              "commands.config.panel.permissions_privacy_allowed_button",
            ),
          );
          const statusKey = bypass
            ? "commands.config.panel.permissions_stm_sharing_allowed"
            : "commands.config.panel.permissions_stm_sharing_blocked";
          expect(serialized).toMatch(localizedProse(resolvedLocale(statusKey), statusKey));
        });
      }
    }
    cases.expectNoFailures();
  });

  it("edits only public channels and preserves manual privacy on automatically restricted channels", async () => {
    const state = makePersona({ config: { private_channel_ids: [CHANNEL_ONE] } });
    const channels: ChecklistChannelTarget[] = [
      { id: CHANNEL_ONE, name: "mods", rawPosition: 0, parentRawPosition: -1, privacyReason: "restricted" },
      { id: CHANNEL_TWO, name: "quiet", rawPosition: 1, parentRawPosition: -1 },
    ];
    const modals: RawModalPayload[] = [];
    const nonce = "nonce1234567";
    const update = spyOn(configRepository, "updateChannelScopeConfig").mockResolvedValue(true);
    const invalidate = spyOn(tomoriStateCache, "invalidateTomoriStateCache").mockImplementation(() => undefined);
    try {
      const harness = makeHarness({
        state,
        loadChannelsView: async () => makeChannelsView(state, channels),
        showModal: async (_interaction, modal) => {
          modals.push(modal);
        },
        checkboxValues: rulesCheckboxValues(nonce, CONFIG_CHANNEL_PRIVATE_CHECKBOX_PREFIX, [[CHANNEL_TWO]]),
      });
      harness.dependencies.loadPermissionsView = async () => ({
        capabilities: { toolUseEnabled: true, includeElevenLabs: false, definitionStates: {} },
        privacy: { stmPrivacyBypass: false },
      });
      await harness.dispatch(makeInteraction({ route: { action: "channels-private-manage-open", locale: "en-US" } }));
      const options = modals.flatMap((modal) =>
        modal.components.flatMap((component) => component.component?.options ?? []),
      );
      expect(options.map((option) => option.value)).toEqual([CHANNEL_TWO]);
      await harness.dispatch(
        makeInteraction({
          kind: "modal",
          route: {
            action: "channels-private-submit",
            locale: "en-US",
            start: 0,
            fp: channelRulesFingerprint(
              state,
              "private",
              channels.filter((channel) => !channel.privacyReason),
            ),
            nonce,
          },
        }),
      );
      expect(update).toHaveBeenCalledWith(9, { private_channel_ids: [CHANNEL_ONE, CHANNEL_TWO] });
    } finally {
      update.mockRestore();
      invalidate.mockRestore();
    }
  });

  it("keeps Private and Roleplay text-only while Blocklist includes all four supported channel types", () => {
    let fetchCalled = false;
    const guild = {
      channels: {
        cache: new Map([
          ["1", { id: "1", name: "chat", type: ChannelType.GuildText, rawPosition: 1, parent: null }],
          [
            "2",
            {
              id: "2",
              name: "announcements",
              type: ChannelType.GuildAnnouncement,
              rawPosition: 2,
              parent: { name: "Public", rawPosition: 0 },
            },
          ],
          [
            "3",
            {
              id: "3",
              name: "forum",
              type: ChannelType.GuildForum,
              rawPosition: 3,
              parent: { name: "Public", rawPosition: 0 },
            },
          ],
          [
            "4",
            {
              id: "4",
              name: "media",
              type: ChannelType.GuildMedia,
              rawPosition: 4,
              parent: { name: "Public", rawPosition: 0 },
            },
          ],
          ["5", { id: "5", name: "voice", type: ChannelType.GuildVoice, rawPosition: 5, parent: null }],
        ]),
        fetch: async () => {
          fetchCalled = true;
          throw new Error("panel channel reads must not fetch");
        },
      },
    };

    for (const channel of guild.channels.cache.values()) {
      Object.assign(channel, createGuildTextChannel(channel.id), {
        type: channel.type,
        name: channel.name,
        rawPosition: channel.rawPosition,
        parent: channel.parent,
      });
    }
    const textChannels = loadCachedGuildTextChecklistChannels(guild as never);
    const blocklistChannels = loadCachedGuildBlocklistChannels(guild as never);
    const blocklistModal = buildConfigBlocklistChannelsModal(
      "en-US",
      "nonce1234567",
      0,
      "abcd1234",
      blocklistChannels,
      new Set(),
    );
    const blocklistOptions = blocklistModal.components.flatMap((component) => component.component?.options ?? []);

    expect(fetchCalled).toBe(false);
    expect(textChannels.map((channel) => channel.id)).toEqual(["1"]);
    expect(blocklistChannels.map((channel) => channel.id)).toEqual(["1", "2", "3", "4"]);
    expect(blocklistOptions.map((option) => option.label)).toEqual([
      "#chat",
      "#announcements",
      "forum [Forum]",
      "media [Media]",
    ]);
    expect(blocklistOptions.map((option) => option.description)).toContain("Category: Public");
    expect(blocklistModal.components[0]?.component?.type).toBe(22);
  });

  it("renders all three collections with None states, one Manage control, and bounded routes", () => {
    const state = makePersona();
    const view = makeChannelsView(state);
    const payload = buildConfigPanelPayload({
      locale: "en-US",
      actor: { workspaceKind: "guild", isManager: true },
      category: "channels",
      page: "rules",
      personas: [state],
      selectedPersonaId: null,
      readStatus: "fresh",
      channelsView: view,
    });
    const serialized = JSON.stringify(payload);

    expect(serialized).toContain(localizer("en-US", "commands.config.panel.page_channels_rules"));
    expect(serialized).toContain(localizer("en-US", "commands.config.panel.channels_rules_private_title"));
    expect(serialized).toContain(localizer("en-US", "commands.config.panel.channels_rules_roleplay_title"));
    expect(serialized).toContain(localizer("en-US", "commands.config.panel.channels_rules_blocklist_title"));
    expect(serialized).toContain(localizer("en-US", "commands.config.panel.channels_rules_private_manage_button"));
    expect(serialized).toContain(localizer("en-US", "commands.config.panel.channels_rules_roleplay_manage_button"));
    expect(serialized).toContain(localizer("en-US", "commands.config.panel.channels_rules_blocklist_manage_button"));
    expect(serialized).not.toContain("Add Private Channels");
    expect(serialized).toContain(`**${localizer("en-US", "commands.config.panel.channels_rules_roleplay_title")}**`);

    const routes: ConfigPanelRoute[] = [
      {
        action: "channels-private-submit",
        locale: "en-US",
        start: 0,
        fp: "abcd1234",
        nonce: "nonce1234567",
      },
      {
        action: "channels-rp-submit",
        locale: "en-US",
        start: 0,
        fp: "abcd1234",
        nonce: "nonce1234567",
      },
      {
        action: "channels-blocklist-submit",
        locale: "en-US",
        start: 0,
        fp: "abcd1234",
        nonce: "nonce1234567",
      },
    ];
    for (const route of routes) {
      expect(buildConfigRouteId(route).length).toBeLessThan(100);
    }
    expect(
      buildConfigPrivateChannelsModal("en-US", "nonce1234567", 0, "abcd1234", view.availableTextChannels, new Set())
        .components[0]?.component?.type,
    ).toBe(22);
    expect(
      buildConfigRoleplayChannelsModal("en-US", "nonce1234567", 0, "abcd1234", view.availableTextChannels, new Set())
        .components[0]?.component?.type,
    ).toBe(22);
  });

  it("keeps members outside the submitted range in both directions", async () => {
    const channels = makeChecklistChannels(51);
    const firstRangeChannel = channels[0];
    const secondRangeChannel = channels[50];
    if (!firstRangeChannel || !secondRangeChannel) throw new Error("test channels missing");

    const firstState = makePersona({
      config: { private_channel_ids: [firstRangeChannel.id, secondRangeChannel.id] } as TomoriState["config"],
    });
    const update = spyOn(configRepository, "updateChannelScopeConfig").mockImplementation(async () => true);
    const firstNonce = "nonce1234567";
    await makeHarness({
      state: firstState,
      loadChannelsView: async () => makeChannelsView(firstState, channels),
      checkboxValues: rulesCheckboxValues(firstNonce, CONFIG_CHANNEL_PRIVATE_CHECKBOX_PREFIX, [[], [], [], [], []]),
    }).dispatch(
      makeInteraction({
        route: {
          action: "channels-private-submit",
          locale: "en-US",
          start: 0,
          fp: channelRulesFingerprint(firstState, "private", channels),
          nonce: firstNonce,
        },
        kind: "modal",
      }),
    );
    expect(update).toHaveBeenLastCalledWith(9, { private_channel_ids: [secondRangeChannel.id] });

    const secondState = makePersona({
      config: { private_channel_ids: [firstRangeChannel.id] } as TomoriState["config"],
    });
    const secondNonce = "nonce2234567";
    await makeHarness({
      state: secondState,
      loadChannelsView: async () => makeChannelsView(secondState, channels),
      checkboxValues: rulesCheckboxValues(secondNonce, CONFIG_CHANNEL_PRIVATE_CHECKBOX_PREFIX, [
        [secondRangeChannel.id],
      ]),
    }).dispatch(
      makeInteraction({
        route: {
          action: "channels-private-submit",
          locale: "en-US",
          start: 1,
          fp: channelRulesFingerprint(secondState, "private", channels),
          nonce: secondNonce,
        },
        kind: "modal",
      }),
    );
    expect(update).toHaveBeenLastCalledWith(9, {
      private_channel_ids: [firstRangeChannel.id, secondRangeChannel.id],
    });
    update.mockRestore();
  });

  it("writes only the selected collection, acknowledges first, invalidates after success, and records telemetry", async () => {
    const updatePatches: unknown[] = [];
    const events: string[] = [];
    let currentInteraction: ReturnType<typeof makeInteraction> | undefined;
    const update = spyOn(configRepository, "updateChannelScopeConfig").mockImplementation(async (_serverId, patch) => {
      events.push("write");
      updatePatches.push(patch);
      expect(currentInteraction?.deferred || currentInteraction?.replied).toBe(true);
      return true;
    });
    const invalidate = spyOn(tomoriStateCache, "invalidateTomoriStateCache").mockImplementation(() => {
      events.push("invalidate");
    });
    const actions = [
      [
        "private",
        "private_channel_ids",
        CONFIG_CHANNEL_PRIVATE_CHECKBOX_PREFIX,
        "server-config.workspace.private-channels.set",
      ],
      ["roleplay", "rp_channel_ids", CONFIG_CHANNEL_RP_CHECKBOX_PREFIX, "server-config.workspace.rp-channels.set"],
      [
        "blocklist",
        "crosschannel_blocklist_ids",
        CONFIG_CHANNEL_BLOCKLIST_CHECKBOX_PREFIX,
        "server-config.workspace.crosschannel-blocklist.set",
      ],
    ] as const;
    const recordAction = mock(() => undefined);

    for (const [collection, column, prefix, action] of actions) {
      const state = makePersona({ config: {} as TomoriState["config"] });
      const available =
        collection === "blocklist"
          ? makeChannelsView(state).availableBlocklistChannels
          : makeChannelsView(state).availableTextChannels;
      const nonce = `nonce${collection === "private" ? "3" : collection === "roleplay" ? "4" : "5"}234567`;
      currentInteraction = makeInteraction({
        route: {
          action:
            collection === "private"
              ? "channels-private-submit"
              : collection === "roleplay"
                ? "channels-rp-submit"
                : "channels-blocklist-submit",
          locale: "en-US",
          start: 0,
          fp: channelRulesFingerprint(state, collection, available),
          nonce,
        },
        kind: "modal",
      });
      const harness = makeHarness({
        state,
        recordAction,
        checkboxValues: rulesCheckboxValues(nonce, prefix, [[CHANNEL_ONE]]),
      });
      await harness.dispatch(currentInteraction);
      expect(updatePatches.at(-1)).toEqual({ [column]: [CHANNEL_ONE] });
      expect(recordAction).toHaveBeenLastCalledWith({ action, serverId: 9, userDiscId: "user-1" });
    }

    expect(events).toEqual(["write", "invalidate", "write", "invalidate", "write", "invalidate"]);
    update.mockRestore();
    invalidate.mockRestore();
  });

  it("returns a no-op receipt with no write or telemetry for each collection", async () => {
    const update = spyOn(configRepository, "updateChannelScopeConfig");
    const recordAction = mock(() => undefined);
    const collections = [
      ["private", "private_channel_ids", CONFIG_CHANNEL_PRIVATE_CHECKBOX_PREFIX, "channels-private-submit"],
      ["roleplay", "rp_channel_ids", CONFIG_CHANNEL_RP_CHECKBOX_PREFIX, "channels-rp-submit"],
      [
        "blocklist",
        "crosschannel_blocklist_ids",
        CONFIG_CHANNEL_BLOCKLIST_CHECKBOX_PREFIX,
        "channels-blocklist-submit",
      ],
    ] as const;

    for (const [collection, column, prefix, action] of collections) {
      const state = makePersona();
      state.config[column] = [CHANNEL_ONE];
      const available =
        collection === "blocklist"
          ? makeChannelsView(state).availableBlocklistChannels
          : makeChannelsView(state).availableTextChannels;
      const nonce = `nonce${collection === "private" ? "6" : collection === "roleplay" ? "7" : "8"}234567`;
      const interaction = makeInteraction({
        route: {
          action,
          locale: "en-US",
          start: 0,
          fp: channelRulesFingerprint(state, collection, available),
          nonce,
        },
        kind: "modal",
      });
      await makeHarness({
        state,
        recordAction,
        checkboxValues: rulesCheckboxValues(nonce, prefix, [[CHANNEL_ONE]]),
      }).dispatch(interaction);
      expect(JSON.stringify(interaction.edits)).toContain("Already Set");
    }

    expect(update).not.toHaveBeenCalled();
    expect(recordAction).not.toHaveBeenCalled();
    update.mockRestore();
  });

  it("refuses stale fingerprints and forged member or DM write routes", async () => {
    const update = spyOn(configRepository, "updateChannelScopeConfig");
    const recordAction = mock(() => undefined);
    const state = makePersona({ config: { private_channel_ids: [CHANNEL_ONE] } as TomoriState["config"] });
    const staleRoute: ConfigPanelRoute = {
      action: "channels-private-submit",
      locale: "en-US",
      start: 0,
      fp: "stale123",
      nonce: "nonce1234567",
    };
    await makeHarness({ state, recordAction }).dispatch(makeInteraction({ route: staleRoute, kind: "modal" }));

    const routes: ConfigPanelRoute[] = [
      { action: "channels-private-submit", locale: "en-US", start: 0, fp: "abcd1234", nonce: "nonce1234567" },
      { action: "channels-rp-submit", locale: "en-US", start: 0, fp: "abcd1234", nonce: "nonce1234567" },
      { action: "channels-blocklist-submit", locale: "en-US", start: 0, fp: "abcd1234", nonce: "nonce1234567" },
    ];
    for (const route of routes) {
      await makeHarness({ state, isManager: false, recordAction }).dispatch(
        makeInteraction({ route, kind: "modal", isManager: false }),
      );
      await makeHarness({ state, inGuild: false, recordAction }).dispatch(
        makeInteraction({ route, kind: "modal", inGuild: false }),
      );
    }

    expect(update).not.toHaveBeenCalled();
    expect(recordAction).not.toHaveBeenCalled();
    update.mockRestore();
  });

  it("opens all Rules modals without pre-deferring and loads the cache-only view", async () => {
    const state = makePersona();
    const loadChannelsView = mock(async () => makeChannelsView(state));
    const acknowledgements: boolean[] = [];
    const harness = makeHarness({
      state,
      loadChannelsView,
      showModal: async (interaction) => {
        acknowledgements.push(interaction.deferred || interaction.replied);
      },
    });

    await harness.dispatch(makeInteraction({ route: { action: "channels-private-manage-open", locale: "en-US" } }));
    await harness.dispatch(makeInteraction({ route: { action: "channels-rp-manage-open", locale: "en-US" } }));
    await harness.dispatch(makeInteraction({ route: { action: "channels-blocklist-manage-open", locale: "en-US" } }));

    expect(acknowledgements).toEqual([false, false, false]);
    expect(loadChannelsView).toHaveBeenCalledTimes(3);
  });
});

describe("Channels Overrides", () => {
  it("includes voice channels only in the override list and excludes Stage, forum, media and category channels", async () => {
    const client = new Client({ intents: [] });
    const guildId = "823456789012345678";
    const channels = [
      { id: CHANNEL_ONE, type: ChannelType.GuildText, name: "lounge" },
      { id: VOICE_CHANNEL, type: ChannelType.GuildVoice, name: "studio" },
      { id: STAGE_CHANNEL, type: ChannelType.GuildStageVoice, name: "stage" },
      { id: CHANNEL_TWO, type: ChannelType.GuildForum, name: "forum" },
      { id: "323456789012345678", type: ChannelType.GuildMedia, name: "media" },
      { id: "423456789012345678", type: ChannelType.GuildCategory, name: "category" },
    ];
    const get = spyOn(client.rest, "get").mockResolvedValue({
      id: guildId,
      channels: channels.map((channel, position) => ({ ...channel, position })),
    });
    try {
      const guild = await client.guilds.fetch(guildId);
      expect(loadCachedGuildChannelOverrideChannels(guild).map(({ id }) => id)).toEqual([CHANNEL_ONE, VOICE_CHANNEL]);
      expect(loadCachedGuildTextChecklistChannels(guild).map(({ id }) => id)).toEqual([CHANNEL_ONE]);
    } finally {
      get.mockRestore();
      await client.destroy();
    }
  });

  it("offers text channels, threads and voice channels in the native selector", () => {
    const state = makePersona({ llm: makeLlm(10, "openrouter", "server-default") });
    const channels = makeOverrideChannels();
    const payload = buildConfigPanelPayload({
      locale: "en-US",
      actor: { workspaceKind: "guild", isManager: true },
      category: "channels",
      page: "overrides",
      personas: [state],
      selectedPersonaId: null,
      readStatus: "fresh",
      channelsView: makeChannelsView(state, undefined, undefined, channels),
    });
    const container = payload.components.find(
      (component): component is ContainerComponentData<ComponentInContainerData> =>
        component.type === ComponentType.Container,
    );
    if (!container) throw new Error("config container missing");
    const selectorRow = container.components.find(
      (component): component is ActionRowData<MessageActionRowComponentData> =>
        component.type === ComponentType.ActionRow &&
        "components" in component &&
        component.components.some((child) => "customId" in child && child.type === ComponentType.ChannelSelect),
    );
    if (!selectorRow) throw new Error("channel selector missing");
    const selector = selectorRow.components.find(
      (component): component is ChannelSelectMenuComponentData =>
        "customId" in component && component.type === ComponentType.ChannelSelect,
    );
    if (!selector) throw new Error("channel selector has wrong type");

    expect(selector.type).toBe(ComponentType.ChannelSelect);
    expect(selector.channelTypes).toEqual([
      ChannelType.GuildText,
      ChannelType.GuildAnnouncement,
      ChannelType.PublicThread,
      ChannelType.PrivateThread,
      ChannelType.AnnouncementThread,
      ChannelType.GuildVoice,
    ]);
    expect(JSON.stringify(payload)).toContain(
      localizer("en-US", "commands.config.panel.channels_overrides_prompt_title"),
    );
    expect(JSON.stringify(payload)).toContain(
      localizer("en-US", "commands.config.panel.channels_overrides_context_note_title"),
    );
    expect(JSON.stringify(payload)).toContain(
      localizedCopy("en-US", "commands.config.panel.channels_overrides_text_model_title"),
    );
    expect(JSON.stringify(payload)).not.toContain(localizer("en-US", "commands.config.panel.change_override_button"));
  });

  it.each([CHANNEL_TWO, VOICE_CHANNEL])("selects cached channel %s without fetching the guild", async (channelId) => {
    const state = makePersona();
    const loadChannelsView = mock(makeOverrideLoader(state, makeOverrideChannels()));
    let fetchCalled = false;
    const interaction = makeInteraction({
      route: { action: "channels-overrides-select", locale: "en-US" },
      kind: "channel-select",
      selectedValue: channelId,
      fetch: async () => {
        fetchCalled = true;
      },
    });

    await makeHarness({ state, loadChannelsView }).dispatch(interaction);

    expect(loadChannelsView).toHaveBeenCalledTimes(1);
    expect(loadChannelsView).toHaveBeenCalledWith(interaction, channelId);
    expect(JSON.stringify(interaction.edits)).toContain(
      buildConfigRouteId({ action: "channels-overrides-text-open", locale: "en-US", channelId }),
    );
    expect(fetchCalled).toBe(false);
    expect(interaction.deferred).toBe(true);
  });

  it("rejects a Stage channel selection without keeping it as the default", async () => {
    const state = makePersona();
    const interaction = makeInteraction({
      route: { action: "channels-overrides-select", locale: "en-US" },
      kind: "channel-select",
      selectedValue: STAGE_CHANNEL,
    });
    interaction.guild?.channels.cache.set(STAGE_CHANNEL, {
      id: STAGE_CHANNEL,
      name: "stage",
      type: ChannelType.GuildStageVoice,
    });
    await makeHarness({
      state,
      loadChannelsView: async ({ guild }) =>
        makeChannelsView(state, [], [], guild ? loadCachedGuildChannelOverrideChannels(guild) : []),
    }).dispatch(interaction);

    const panel = JSON.stringify(interaction.edits);
    expect(panel).toMatch(localizedProse("en-US", "commands.config.panel.channels_overrides_invalid_channel_detail"));
    expect(panel).not.toContain(STAGE_CHANNEL);
  });

  it("bounds the model range chooser to Discord's 25-option limit", () => {
    const state = makePersona();
    const channels = makeOverrideChannels();
    const payload = buildConfigPanelPayload({
      locale: "en-US",
      actor: { workspaceKind: "guild", isManager: true },
      category: "channels",
      page: "overrides",
      personas: [state],
      selectedPersonaId: null,
      readStatus: "fresh",
      channelsView: makeChannelsView(state, undefined, undefined, channels, { selectedChannelId: CHANNEL_ONE }),
      channelsSelectedChannelId: CHANNEL_ONE,
      view: {
        kind: "channel-text-override-model-range",
        channelId: CHANNEL_ONE,
        fp: overrideFingerprint(state, CHANNEL_ONE),
        provider: "openrouter",
        modelCount: 626,
        rangePageIndex: 0,
      },
    });
    const container = payload.components.find(
      (component): component is ContainerComponentData<ComponentInContainerData> =>
        component.type === ComponentType.Container,
    );
    if (!container) throw new Error("config container missing");
    const modelSelect = container.components
      .filter(
        (component): component is ActionRowData<MessageActionRowComponentData> =>
          component.type === ComponentType.ActionRow && "components" in component,
      )
      .flatMap((row) => row.components)
      .find(
        (component): component is StringSelectMenuComponentData =>
          "customId" in component &&
          component.type === ComponentType.StringSelect &&
          component.customId ===
            buildConfigRouteId({
              action: "channels-overrides-text-model-range-select",
              locale: "en-US",
              channelId: CHANNEL_ONE,
              provider: "openrouter",
              fp: overrideFingerprint(state, CHANNEL_ONE),
            }),
      );
    if (!modelSelect || modelSelect.type !== ComponentType.StringSelect) throw new Error("model range missing");

    expect(modelSelect.options).toHaveLength(25);
    expect(modelSelect.options.at(-1)?.value).toContain("__range__");
  });

  it("opens a provider's model modal directly and rejects forged or stale selections", async () => {
    const state = makePersona({ llm: makeLlm(10, "openrouter", "server-default") });
    const channels = makeOverrideChannels();
    const selectedChannelId = CHANNEL_ONE;
    const values: Partial<ConfigChannelsOverridesView> = { selectedChannelId };
    const fp = overrideFingerprint(state, selectedChannelId, values);
    const model = makeLlm(20, "openrouter", "channel-model");
    const loadPersonaTextModels = mock(async (_provider: string, _serverId: number) => [model]);
    const recordAction = mock(() => undefined);
    let modal: RawModalPayload | undefined;
    let acknowledgedBeforeModal = true;
    const shared = {
      state,
      recordAction,
      loadChannelsView: makeOverrideLoader(state, channels, values),
      loadSavedTextProviders: async () => [{ provider: "openrouter" }],
      loadPersonaTextModels,
      showModal: async (interaction: unknown, payload: RawModalPayload) => {
        const target = interaction as { deferred: boolean; replied: boolean };
        acknowledgedBeforeModal = target.deferred || target.replied;
        modal = payload;
      },
    };

    const validInteraction = makeInteraction({
      route: {
        action: "channels-overrides-text-provider-select",
        locale: "en-US",
        channelId: selectedChannelId,
        fp,
      },
      kind: "string-select",
      selectedValue: "openrouter",
    });
    await makeHarness(shared).dispatch(validInteraction);

    expect(acknowledgedBeforeModal).toBe(false);
    expect(validInteraction.deferred).toBe(false);
    expect(modal?.custom_id).toContain("ch-ov-t-submit");
    expect(modal?.components[0]?.type).toBe(18);
    expect(modal?.components[0]?.component?.type).toBe(3);
    expect(modal?.components[0]?.component?.options?.[0]?.value).toBe(model.llm_codename);
    expect(loadPersonaTextModels).toHaveBeenCalledWith("openrouter", state.server_id);

    for (const testCase of [
      { selectedValue: "forged-provider", fp },
      { selectedValue: "openrouter", fp: "stale123" },
    ]) {
      const interaction = makeInteraction({
        route: {
          action: "channels-overrides-text-provider-select",
          locale: "en-US",
          channelId: selectedChannelId,
          fp: testCase.fp,
        },
        kind: "string-select",
        selectedValue: testCase.selectedValue,
      });
      await makeHarness(shared).dispatch(interaction);

      expect(interaction.deferred).toBe(false);
      expect(interaction.replied).toBe(true);
      expect(interaction.edits).toHaveLength(0);
    }

    expect(loadPersonaTextModels).toHaveBeenCalledTimes(1);
    expect(recordAction).not.toHaveBeenCalled();
  });

  it.each([CHANNEL_ONE, VOICE_CHANNEL])("saves a model from a later page for channel %s", async (selectedChannelId) => {
    const state = makePersona({ llm: makeLlm(10, "openrouter", "server-default") });
    const channels = makeOverrideChannels();
    const values: Partial<ConfigChannelsOverridesView> = { selectedChannelId };
    const fp = overrideFingerprint(state, selectedChannelId, values);
    const models = Array.from({ length: 51 }, (_, index) => makeLlm(index + 20, "openrouter", `model-${index}`));
    let modal: RawModalPayload | undefined;
    const providerInteraction = makeInteraction({
      route: {
        action: "channels-overrides-text-provider-select",
        locale: "en-US",
        channelId: selectedChannelId,
        fp,
      },
      kind: "string-select",
      selectedValue: "openrouter",
    });
    const shared = {
      state,
      loadChannelsView: makeOverrideLoader(state, channels, values),
      loadSavedTextProviders: async () => [{ provider: "openrouter" }],
      loadPersonaTextModels: async () => models,
    };

    await makeHarness(shared).dispatch(providerInteraction);

    expect(providerInteraction.deferred).toBe(true);
    const rangeRoute = buildConfigRouteId({
      action: "channels-overrides-text-model-range-select",
      locale: "en-US",
      channelId: selectedChannelId,
      provider: "openrouter",
      fp,
    });
    const rangePayload = JSON.stringify(providerInteraction.edits);
    expect(rangePayload).toContain(rangeRoute);
    expect(rangePayload).toContain('"value":"25"');

    const rangeInteraction = makeInteraction({
      route: {
        action: "channels-overrides-text-model-range-select",
        locale: "en-US",
        channelId: selectedChannelId,
        provider: "openrouter",
        fp,
      },
      kind: "string-select",
      selectedValue: "25",
    });
    await makeHarness({
      ...shared,
      showModal: async (_interaction, payload) => {
        modal = payload;
      },
    }).dispatch(rangeInteraction);

    expect(rangeInteraction.deferred).toBe(false);
    expect(modal?.components[0]?.type).toBe(18);
    expect(modal?.components[0]?.component?.type).toBe(3);
    expect(modal?.components[0]?.component?.options?.[0]?.value).toBe("model-25");
    expect(modal?.components[0]?.component?.options?.some((option) => option.value === "model-0")).toBe(false);

    const nonce = modal?.custom_id.split(":").at(-1);
    if (!nonce) throw new Error("model modal nonce missing");
    const textWrite = mock(async () => ({ status: "success" as const }));
    const submitInteraction = makeInteraction({
      route: {
        action: "channels-overrides-text-model-submit",
        locale: "en-US",
        channelId: selectedChannelId,
        provider: "openrouter",
        fp,
        nonce,
      },
      kind: "modal",
    });
    await makeHarness({
      ...shared,
      selectValues: {
        [buildConfigModalFieldId(CONFIG_CHANNEL_OVERRIDE_TEXT_MODEL_FIELD, nonce)]: "model-25",
      },
      operations: { ...configPersonaOperations, setTextModelOverride: textWrite },
    }).dispatch(submitInteraction);

    expect(submitInteraction.deferred).toBe(true);
    expect(textWrite).toHaveBeenCalledWith({
      scope: "channel",
      serverId: state.server_id,
      channelId: selectedChannelId,
      llmId: models[25]?.llm_id,
      serverDiscId: "guild-1",
    });

    const staleSubmit = makeInteraction({
      route: {
        action: "channels-overrides-text-model-submit",
        locale: "en-US",
        channelId: selectedChannelId,
        provider: "openrouter",
        fp: "stale123",
        nonce,
      },
      kind: "modal",
    });
    await makeHarness({
      ...shared,
      selectValues: {
        [buildConfigModalFieldId(CONFIG_CHANNEL_OVERRIDE_TEXT_MODEL_FIELD, nonce)]: "model-25",
      },
      operations: { ...configPersonaOperations, setTextModelOverride: textWrite },
    }).dispatch(staleSubmit);

    expect(staleSubmit.deferred).toBe(true);
    expect(textWrite).toHaveBeenCalledTimes(1);
  });

  it("accepts prompts and context notes for every thread target", async () => {
    const state = makePersona();
    const channels = makeOverrideChannels();
    const threadTargets = channels.filter(
      ({ type }) =>
        type === ChannelType.PublicThread ||
        type === ChannelType.PrivateThread ||
        type === ChannelType.AnnouncementThread,
    );
    const promptSet = spyOn(channelPromptRepo, "setChannelPromptOverride").mockResolvedValue(true);
    let contextWriteAcknowledged = false;
    const contextSet = spyOn(channelContextNoteRepo, "setChannelContextNote").mockImplementation(async () => {
      contextWriteAcknowledged = contextInteraction.deferred || contextInteraction.replied;
      return true;
    });
    const loadChannelsView = makeOverrideLoader(state, channels);

    expect(threadTargets).toHaveLength(3);
    expect(threadTargets.map(({ type }) => type)).toEqual([
      ChannelType.PublicThread,
      ChannelType.PrivateThread,
      ChannelType.AnnouncementThread,
    ]);
    for (const [index, target] of threadTargets.entries()) {
      const nonce = `nonce${index + 1}234567`;
      const values: Partial<ConfigChannelsOverridesView> = { selectedChannelId: target.id };
      const prompt = `${target.name} prompt`;
      await makeHarness({
        state,
        loadChannelsView,
        selectValues: { [buildConfigModalFieldId(CONFIG_CHANNEL_OVERRIDE_MODE_FIELD, nonce)]: "append" },
      }).dispatch(
        makeInteraction({
          route: {
            action: "channels-overrides-prompt-submit",
            locale: "en-US",
            channelId: target.id,
            fp: overrideFingerprint(state, target.id, values),
            nonce,
          },
          kind: "modal",
          fields: promptOverrideFields(nonce, [prompt]),
        }),
      );
    }

    const announcementTarget = threadTargets.find(({ type }) => type === ChannelType.AnnouncementThread);
    if (!announcementTarget) throw new Error("announcement-thread fixture target missing");
    const selectedChannelId = announcementTarget.id;
    const values: Partial<ConfigChannelsOverridesView> = { selectedChannelId };
    const nonce = "nonce4234567";
    const fp = overrideFingerprint(state, selectedChannelId, values);
    const contextInteraction = makeInteraction({
      route: {
        action: "channels-overrides-context-note-submit",
        locale: "en-US",
        channelId: selectedChannelId,
        fp,
        nonce,
      },
      kind: "modal",
      fields: contextNoteFields(nonce, "announcement thread note", 2),
    });
    await makeHarness({ state, loadChannelsView }).dispatch(contextInteraction);

    expect(promptSet).toHaveBeenCalledTimes(threadTargets.length);
    for (const [index, target] of threadTargets.entries()) {
      expect(promptSet).toHaveBeenNthCalledWith(index + 1, 9, target.id, `${target.name} prompt`, "append");
    }
    expect(contextSet).toHaveBeenCalledWith(9, selectedChannelId, "announcement thread note", 2);
    expect(contextWriteAcknowledged).toBe(true);
    expect(contextInteraction.deferred).toBe(true);
    expect(contextInteraction.replied).toBe(false);
    expect(contextInteraction.edits).toHaveLength(1);
    expect(JSON.stringify(contextInteraction.edits)).toContain(
      localizer("en-US", "commands.config.panel.channels_overrides_context_note_updated_heading"),
    );
    promptSet.mockRestore();
    contextSet.mockRestore();
  });

  it.each([
    CHANNEL_ONE,
    VOICE_CHANNEL,
  ])("saves the prompt and context note separately on channel %s", async (selectedChannelId) => {
    const state = makePersona();
    const current = {
      selectedChannelId,
      prompt: { prompt: "old prompt", mode: "append" as const },
      contextNote: { note: "old note", depth: 3 },
    };
    const promptSet = spyOn(channelPromptRepo, "setChannelPromptOverride").mockResolvedValue(true);
    const contextSet = spyOn(channelContextNoteRepo, "setChannelContextNote").mockResolvedValue(true);
    const nonce = "nonce2234567";
    const loadChannelsView = makeOverrideLoader(state, makeOverrideChannels(), current);
    await makeHarness({
      state,
      loadChannelsView,
      selectValues: { [buildConfigModalFieldId(CONFIG_CHANNEL_OVERRIDE_MODE_FIELD, nonce)]: "replace" },
    }).dispatch(
      makeInteraction({
        route: {
          action: "channels-overrides-prompt-submit",
          locale: "en-US",
          channelId: selectedChannelId,
          fp: overrideFingerprint(state, selectedChannelId, current),
          nonce,
        },
        kind: "modal",
        fields: promptOverrideFields(nonce, ["new prompt"], "replace"),
      }),
    );
    expect(promptSet).toHaveBeenCalledTimes(1);
    expect(promptSet).toHaveBeenCalledWith(state.server_id, selectedChannelId, "new prompt", "replace");
    expect(contextSet).not.toHaveBeenCalled();

    promptSet.mockClear();
    const contextNonce = "nonce3234567";
    await makeHarness({ state, loadChannelsView }).dispatch(
      makeInteraction({
        route: {
          action: "channels-overrides-context-note-submit",
          locale: "en-US",
          channelId: selectedChannelId,
          fp: overrideFingerprint(state, selectedChannelId, current),
          nonce: contextNonce,
        },
        kind: "modal",
        fields: contextNoteFields(contextNonce, "new note", 4),
      }),
    );
    expect(contextSet).toHaveBeenCalledTimes(1);
    expect(contextSet).toHaveBeenCalledWith(state.server_id, selectedChannelId, "new note", 4);
    expect(promptSet).not.toHaveBeenCalled();
    promptSet.mockRestore();
    contextSet.mockRestore();
  });

  it("removes an all-empty prompt submission instead of storing an empty string", async () => {
    const state = makePersona();
    const selectedChannelId = CHANNEL_ONE;
    const values: Partial<ConfigChannelsOverridesView> = {
      selectedChannelId,
      prompt: { prompt: "stored", mode: "replace" },
    };
    const remove = spyOn(channelPromptRepo, "deleteChannelPromptOverride").mockResolvedValue(true);
    const set = spyOn(channelPromptRepo, "setChannelPromptOverride").mockResolvedValue(true);
    const nonce = "nonce4234567";
    await makeHarness({
      state,
      loadChannelsView: makeOverrideLoader(state, makeOverrideChannels(), values),
      selectValues: { [buildConfigModalFieldId(CONFIG_CHANNEL_OVERRIDE_MODE_FIELD, nonce)]: "replace" },
    }).dispatch(
      makeInteraction({
        route: {
          action: "channels-overrides-prompt-submit",
          locale: "en-US",
          channelId: selectedChannelId,
          fp: overrideFingerprint(state, selectedChannelId, values),
          nonce,
        },
        kind: "modal",
        fields: promptOverrideFields(nonce, ["", "", "", ""], "replace"),
      }),
    );

    expect(remove).toHaveBeenCalledWith(9, selectedChannelId);
    expect(set).not.toHaveBeenCalled();
    remove.mockRestore();
    set.mockRestore();
  });

  it("rejects oversized context notes and depths without writing", async () => {
    const state = makePersona();
    const selectedChannelId = CHANNEL_ONE;
    const values: Partial<ConfigChannelsOverridesView> = { selectedChannelId };
    const set = spyOn(channelContextNoteRepo, "setChannelContextNote").mockResolvedValue(true);
    const remove = spyOn(channelContextNoteRepo, "deleteChannelContextNote").mockResolvedValue(true);
    const cases = [
      { nonce: "nonce5234567", note: "x".repeat(2001), depth: 1 },
      { nonce: "nonce6234567", note: "valid note", depth: 101 },
    ];
    for (const entry of cases) {
      await makeHarness({
        state,
        loadChannelsView: makeOverrideLoader(state, makeOverrideChannels(), values),
      }).dispatch(
        makeInteraction({
          route: {
            action: "channels-overrides-context-note-submit",
            locale: "en-US",
            channelId: selectedChannelId,
            fp: overrideFingerprint(state, selectedChannelId, values),
            nonce: entry.nonce,
          },
          kind: "modal",
          fields: contextNoteFields(entry.nonce, entry.note, entry.depth),
        }),
      );
    }
    expect(set).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    set.mockRestore();
    remove.mockRestore();
  });

  it.each([
    CHANNEL_ONE,
    VOICE_CHANNEL,
  ])("offers and clears only the Text model on channel %s", async (selectedChannelId) => {
    const state = makePersona({ llm: makeLlm(10, "openrouter", "server-default") });
    const channelModel = makeLlm(20, "openrouter", "channel-model");
    const values: Partial<ConfigChannelsOverridesView> = {
      selectedChannelId,
      textModelOverride: channelModel,
    };
    const setTextModelOverride = mock(async () => ({ status: "success" as const }));
    const operations = { ...configPersonaOperations, setTextModelOverride };
    const payload = buildConfigPanelPayload({
      locale: "en-US",
      actor: { workspaceKind: "guild", isManager: true },
      category: "channels",
      page: "overrides",
      personas: [state],
      selectedPersonaId: null,
      readStatus: "fresh",
      channelsView: makeChannelsView(state, undefined, undefined, makeOverrideChannels(), values),
      channelsSelectedChannelId: selectedChannelId,
    });
    const serialized = JSON.stringify(payload);
    expect(serialized).toContain(localizer("en-US", "commands.config.panel.change_override_button"));
    expect(serialized).not.toContain("Vision");
    expect(serialized).not.toContain("Embedding");
    expect(serialized).not.toContain("Image");
    expect(serialized).not.toContain("Video");

    const fp = overrideFingerprint(state, selectedChannelId, values);
    await makeHarness({
      state,
      loadChannelsView: makeOverrideLoader(state, makeOverrideChannels(), values),
      operations,
    }).dispatch(
      makeInteraction({
        route: { action: "channels-overrides-text-clear", locale: "en-US", channelId: selectedChannelId, fp },
      }),
    );

    expect(setTextModelOverride).toHaveBeenCalledWith({
      scope: "channel",
      serverId: 9,
      channelId: selectedChannelId,
      llmId: null,
      serverDiscId: "guild-1",
    });
  });

  it("refuses deleted or inaccessible channels and stale fingerprints before any write", async () => {
    const state = makePersona();
    const promptDelete = spyOn(channelPromptRepo, "deleteChannelPromptOverride").mockResolvedValue(true);
    const contextSet = spyOn(channelContextNoteRepo, "setChannelContextNote").mockResolvedValue(true);
    const values: Partial<ConfigChannelsOverridesView> = {
      selectedChannelId: CHANNEL_ONE,
      prompt: { prompt: "stored", mode: "append" },
    };
    const inaccessibleLoader = makeOverrideLoader(state, [], values);
    await makeHarness({ state, loadChannelsView: inaccessibleLoader }).dispatch(
      makeInteraction({
        route: {
          action: "channels-overrides-prompt-clear",
          locale: "en-US",
          channelId: CHANNEL_ONE,
          fp: overrideFingerprint(state, CHANNEL_ONE, values),
        },
      }),
    );
    const staleLoader = makeOverrideLoader(state, makeOverrideChannels(), values);
    const nonce = "nonce7234567";
    await makeHarness({ state, loadChannelsView: staleLoader }).dispatch(
      makeInteraction({
        route: {
          action: "channels-overrides-context-note-submit",
          locale: "en-US",
          channelId: CHANNEL_ONE,
          fp: "stale123",
          nonce,
        },
        kind: "modal",
        fields: contextNoteFields(nonce, "new note", 2),
      }),
    );

    expect(promptDelete).not.toHaveBeenCalled();
    expect(contextSet).not.toHaveBeenCalled();
    promptDelete.mockRestore();
    contextSet.mockRestore();
  });

  it("denies every override write route to forged guild members and DMs", async () => {
    const state = makePersona();
    const promptSet = spyOn(channelPromptRepo, "setChannelPromptOverride").mockResolvedValue(true);
    const promptDelete = spyOn(channelPromptRepo, "deleteChannelPromptOverride").mockResolvedValue(true);
    const contextSet = spyOn(channelContextNoteRepo, "setChannelContextNote").mockResolvedValue(true);
    const textWrite = mock(async () => ({ status: "success" as const }));
    const operations = { ...configPersonaOperations, setTextModelOverride: textWrite };
    const nonce = "nonce8234567";
    const values = { selectedChannelId: CHANNEL_ONE } satisfies Partial<ConfigChannelsOverridesView>;
    const fp = overrideFingerprint(state, CHANNEL_ONE, values);
    const routes: Array<{
      route: ConfigPanelRoute;
      kind: "button" | "modal" | "string-select";
      fields?: Record<string, string>;
    }> = [
      {
        route: { action: "channels-overrides-prompt-submit", locale: "en-US", channelId: CHANNEL_ONE, fp, nonce },
        kind: "modal",
        fields: promptOverrideFields(nonce, ["new prompt"]),
      },
      {
        route: { action: "channels-overrides-prompt-clear", locale: "en-US", channelId: CHANNEL_ONE, fp },
        kind: "button",
      },
      {
        route: { action: "channels-overrides-context-note-submit", locale: "en-US", channelId: CHANNEL_ONE, fp, nonce },
        kind: "modal",
        fields: contextNoteFields(nonce, "new note", 2),
      },
      {
        route: {
          action: "channels-overrides-text-model-submit",
          locale: "en-US",
          channelId: CHANNEL_ONE,
          provider: "openrouter",
          fp,
          nonce,
        },
        kind: "modal",
      },
      {
        route: { action: "channels-overrides-text-clear", locale: "en-US", channelId: CHANNEL_ONE, fp },
        kind: "button",
      },
    ];
    for (const entry of routes) {
      await makeHarness({ state, isManager: false, operations }).dispatch(
        makeInteraction({ ...entry, isManager: false }),
      );
      await makeHarness({ state, inGuild: false, operations }).dispatch(makeInteraction({ ...entry, inGuild: false }));
    }

    expect(promptSet).not.toHaveBeenCalled();
    expect(promptDelete).not.toHaveBeenCalled();
    expect(contextSet).not.toHaveBeenCalled();
    expect(textWrite).not.toHaveBeenCalled();
    promptSet.mockRestore();
    promptDelete.mockRestore();
    contextSet.mockRestore();
  });

  it("acknowledges every override database write before entering its mock", async () => {
    const state = makePersona({ llm: makeLlm(10, "openrouter", "server-default") });
    const selectedChannelId = CHANNEL_ONE;
    const promptValues = { selectedChannelId } satisfies Partial<ConfigChannelsOverridesView>;
    const promptNonce = "nonce9234567";
    const promptInteraction = makeInteraction({
      route: {
        action: "channels-overrides-prompt-submit",
        locale: "en-US",
        channelId: selectedChannelId,
        fp: overrideFingerprint(state, selectedChannelId, promptValues),
        nonce: promptNonce,
      },
      kind: "modal",
      fields: promptOverrideFields(promptNonce, ["prompt"]),
    });
    let promptAcknowledged = false;
    const promptSet = spyOn(channelPromptRepo, "setChannelPromptOverride").mockImplementation(async () => {
      promptAcknowledged = promptInteraction.deferred || promptInteraction.replied;
      return true;
    });
    await makeHarness({
      state,
      loadChannelsView: makeOverrideLoader(state, makeOverrideChannels(), promptValues),
      selectValues: { [buildConfigModalFieldId(CONFIG_CHANNEL_OVERRIDE_MODE_FIELD, promptNonce)]: "append" },
    }).dispatch(promptInteraction);

    const contextValues = { selectedChannelId } satisfies Partial<ConfigChannelsOverridesView>;
    const contextNonce = "nonce0334567";
    const contextInteraction = makeInteraction({
      route: {
        action: "channels-overrides-context-note-submit",
        locale: "en-US",
        channelId: selectedChannelId,
        fp: overrideFingerprint(state, selectedChannelId, contextValues),
        nonce: contextNonce,
      },
      kind: "modal",
      fields: contextNoteFields(contextNonce, "note", 1),
    });
    let contextAcknowledged = false;
    const contextSet = spyOn(channelContextNoteRepo, "setChannelContextNote").mockImplementation(async () => {
      contextAcknowledged = contextInteraction.deferred || contextInteraction.replied;
      return true;
    });
    await makeHarness({
      state,
      loadChannelsView: makeOverrideLoader(state, makeOverrideChannels(), contextValues),
    }).dispatch(contextInteraction);

    const textValues = { selectedChannelId } satisfies Partial<ConfigChannelsOverridesView>;
    const textModel = makeLlm(20, "openrouter", "new-model");
    const textNonce = "nonce0434567";
    const textInteraction = makeInteraction({
      route: {
        action: "channels-overrides-text-model-submit",
        locale: "en-US",
        channelId: selectedChannelId,
        provider: "openrouter",
        fp: overrideFingerprint(state, selectedChannelId, textValues),
        nonce: textNonce,
      },
      kind: "modal",
    });
    let textAcknowledged = false;
    const textWrite = mock(async () => {
      textAcknowledged = textInteraction.deferred || textInteraction.replied;
      return { status: "success" as const };
    });
    await makeHarness({
      state,
      loadChannelsView: makeOverrideLoader(state, makeOverrideChannels(), textValues),
      loadSavedTextProviders: async () => [{ provider: "openrouter" }],
      loadPersonaTextModels: async () => [textModel],
      selectValues: {
        [buildConfigModalFieldId(CONFIG_CHANNEL_OVERRIDE_TEXT_MODEL_FIELD, textNonce)]: textModel.llm_codename,
      },
      operations: { ...configPersonaOperations, setTextModelOverride: textWrite },
    }).dispatch(textInteraction);

    expect(promptAcknowledged).toBe(true);
    expect(contextAcknowledged).toBe(true);
    expect(textAcknowledged).toBe(true);
    promptSet.mockRestore();
    contextSet.mockRestore();
  });

  it("opens override modals without pre-deferring", async () => {
    const state = makePersona();
    const values = { selectedChannelId: CHANNEL_ONE } satisfies Partial<ConfigChannelsOverridesView>;
    const acknowledgements: boolean[] = [];
    const harness = makeHarness({
      state,
      loadChannelsView: makeOverrideLoader(state, makeOverrideChannels(), values),
      showModal: async (interaction) => {
        acknowledgements.push(interaction.deferred || interaction.replied);
      },
    });
    await harness.dispatch(
      makeInteraction({ route: { action: "channels-overrides-prompt-open", locale: "en-US", channelId: CHANNEL_ONE } }),
    );
    await harness.dispatch(
      makeInteraction({
        route: { action: "channels-overrides-context-note-open", locale: "en-US", channelId: CHANNEL_ONE },
      }),
    );
    expect(acknowledgements).toEqual([false, false]);
  });

  it("returns no-op receipts without writes or telemetry for every override write", async () => {
    const state = makePersona({ llm: makeLlm(10, "openrouter", "server-default") });
    const channelModel = makeLlm(20, "openrouter", "channel-model");
    const recordAction = mock(() => undefined);
    const setPrompt = spyOn(channelPromptRepo, "setChannelPromptOverride");
    const deletePrompt = spyOn(channelPromptRepo, "deleteChannelPromptOverride");
    const setContext = spyOn(channelContextNoteRepo, "setChannelContextNote");
    const deleteContext = spyOn(channelContextNoteRepo, "deleteChannelContextNote");
    const textWrite = mock(async () => ({ status: "success" as const }));
    const values: Partial<ConfigChannelsOverridesView> = {
      selectedChannelId: CHANNEL_ONE,
      prompt: { prompt: "stored", mode: "append" },
      contextNote: { note: "stored note", depth: 2 },
      textModelOverride: channelModel,
    };
    const loader = makeOverrideLoader(state, makeOverrideChannels(), values);
    const promptNonce = "nonce1334567";
    await makeHarness({
      state,
      recordAction,
      loadChannelsView: loader,
      selectValues: { [buildConfigModalFieldId(CONFIG_CHANNEL_OVERRIDE_MODE_FIELD, promptNonce)]: "append" },
    }).dispatch(
      makeInteraction({
        route: {
          action: "channels-overrides-prompt-submit",
          locale: "en-US",
          channelId: CHANNEL_ONE,
          fp: overrideFingerprint(state, CHANNEL_ONE, values),
          nonce: promptNonce,
        },
        kind: "modal",
        fields: promptOverrideFields(promptNonce, ["stored"]),
      }),
    );
    await makeHarness({
      state,
      recordAction,
      loadChannelsView: makeOverrideLoader(state, makeOverrideChannels(), {}),
    }).dispatch(
      makeInteraction({
        route: {
          action: "channels-overrides-prompt-clear",
          locale: "en-US",
          channelId: CHANNEL_ONE,
          fp: overrideFingerprint(state, CHANNEL_ONE, {}),
        },
      }),
    );
    const contextNonce = "nonce1434567";
    await makeHarness({
      state,
      recordAction,
      loadChannelsView: loader,
    }).dispatch(
      makeInteraction({
        route: {
          action: "channels-overrides-context-note-submit",
          locale: "en-US",
          channelId: CHANNEL_ONE,
          fp: overrideFingerprint(state, CHANNEL_ONE, values),
          nonce: contextNonce,
        },
        kind: "modal",
        fields: contextNoteFields(contextNonce, "stored note", 2),
      }),
    );
    await makeHarness({
      state,
      recordAction,
      loadChannelsView: makeOverrideLoader(state, makeOverrideChannels(), {}),
    }).dispatch(
      makeInteraction({
        route: {
          action: "channels-overrides-context-note-submit",
          locale: "en-US",
          channelId: CHANNEL_ONE,
          fp: overrideFingerprint(state, CHANNEL_ONE, {}),
          nonce: contextNonce,
        },
        kind: "modal",
        fields: contextNoteFields(contextNonce, "", 0),
      }),
    );
    const textModel = makeLlm(20, "openrouter", "channel-model");
    const textNonce = "nonce1534567";
    await makeHarness({
      state,
      recordAction,
      loadChannelsView: loader,
      loadSavedTextProviders: async () => [{ provider: "openrouter" }],
      loadPersonaTextModels: async () => [textModel],
      operations: { ...configPersonaOperations, setTextModelOverride: textWrite },
    }).dispatch(
      makeInteraction({
        route: {
          action: "channels-overrides-text-model-submit",
          locale: "en-US",
          channelId: CHANNEL_ONE,
          provider: "openrouter",
          fp: overrideFingerprint(state, CHANNEL_ONE, values),
          nonce: textNonce,
        },
        kind: "modal",
      }),
    );
    await makeHarness({
      state,
      recordAction,
      loadChannelsView: makeOverrideLoader(state, makeOverrideChannels(), {}),
      operations: { ...configPersonaOperations, setTextModelOverride: textWrite },
    }).dispatch(
      makeInteraction({
        route: {
          action: "channels-overrides-text-clear",
          locale: "en-US",
          channelId: CHANNEL_ONE,
          fp: overrideFingerprint(state, CHANNEL_ONE, {}),
        },
      }),
    );

    expect(setPrompt).not.toHaveBeenCalled();
    expect(deletePrompt).not.toHaveBeenCalled();
    expect(setContext).not.toHaveBeenCalled();
    expect(deleteContext).not.toHaveBeenCalled();
    expect(textWrite).not.toHaveBeenCalled();
    expect(recordAction).not.toHaveBeenCalled();
    setPrompt.mockRestore();
    deletePrompt.mockRestore();
    setContext.mockRestore();
    deleteContext.mockRestore();
  });

  it("records each successful override write once", async () => {
    const state = makePersona({ llm: makeLlm(10, "openrouter", "server-default") });
    const channelModel = makeLlm(20, "openrouter", "channel-model");
    const recordAction = mock<ConfigRouteDependencies["recordAction"]>(() => undefined);
    const values: Partial<ConfigChannelsOverridesView> = {
      selectedChannelId: CHANNEL_ONE,
      prompt: { prompt: "stored", mode: "append" },
      contextNote: { note: "stored note", depth: 2 },
      textModelOverride: channelModel,
    };
    const promptSet = spyOn(channelPromptRepo, "setChannelPromptOverride").mockResolvedValue(true);
    const promptDelete = spyOn(channelPromptRepo, "deleteChannelPromptOverride").mockResolvedValue(true);
    const contextSet = spyOn(channelContextNoteRepo, "setChannelContextNote").mockResolvedValue(true);
    const contextDelete = spyOn(channelContextNoteRepo, "deleteChannelContextNote").mockResolvedValue(true);
    const textWrite = mock(async () => ({ status: "success" as const }));
    const loader = makeOverrideLoader(state, makeOverrideChannels(), values);
    const promptNonce = "nonce1534567";
    await makeHarness({
      state,
      recordAction,
      loadChannelsView: loader,
      selectValues: { [buildConfigModalFieldId(CONFIG_CHANNEL_OVERRIDE_MODE_FIELD, promptNonce)]: "replace" },
    }).dispatch(
      makeInteraction({
        route: {
          action: "channels-overrides-prompt-submit",
          locale: "en-US",
          channelId: CHANNEL_ONE,
          fp: overrideFingerprint(state, CHANNEL_ONE, values),
          nonce: promptNonce,
        },
        kind: "modal",
        fields: promptOverrideFields(promptNonce, ["new prompt"], "replace"),
      }),
    );
    await makeHarness({ state, recordAction, loadChannelsView: loader }).dispatch(
      makeInteraction({
        route: {
          action: "channels-overrides-prompt-clear",
          locale: "en-US",
          channelId: CHANNEL_ONE,
          fp: overrideFingerprint(state, CHANNEL_ONE, values),
        },
      }),
    );
    const contextNonce = "nonce1634567";
    await makeHarness({ state, recordAction, loadChannelsView: loader }).dispatch(
      makeInteraction({
        route: {
          action: "channels-overrides-context-note-submit",
          locale: "en-US",
          channelId: CHANNEL_ONE,
          fp: overrideFingerprint(state, CHANNEL_ONE, values),
          nonce: contextNonce,
        },
        kind: "modal",
        fields: contextNoteFields(contextNonce, "new note", 4),
      }),
    );
    await makeHarness({ state, recordAction, loadChannelsView: loader }).dispatch(
      makeInteraction({
        route: {
          action: "channels-overrides-context-note-submit",
          locale: "en-US",
          channelId: CHANNEL_ONE,
          fp: overrideFingerprint(state, CHANNEL_ONE, values),
          nonce: contextNonce,
        },
        kind: "modal",
        fields: contextNoteFields(contextNonce, "", 0),
      }),
    );
    await makeHarness({
      state,
      recordAction,
      loadChannelsView: loader,
      loadSavedTextProviders: async () => [{ provider: "openrouter" }],
      loadPersonaTextModels: async () => [makeLlm(30, "openrouter", "new-channel-model")],
      selectValues: {
        [buildConfigModalFieldId(CONFIG_CHANNEL_OVERRIDE_TEXT_MODEL_FIELD, "nonce1734567")]: "new-channel-model",
      },
      operations: { ...configPersonaOperations, setTextModelOverride: textWrite },
    }).dispatch(
      makeInteraction({
        route: {
          action: "channels-overrides-text-model-submit",
          locale: "en-US",
          channelId: CHANNEL_ONE,
          provider: "openrouter",
          fp: overrideFingerprint(state, CHANNEL_ONE, values),
          nonce: "nonce1734567",
        },
        kind: "modal",
      }),
    );
    await makeHarness({
      state,
      recordAction,
      loadChannelsView: loader,
      operations: { ...configPersonaOperations, setTextModelOverride: textWrite },
    }).dispatch(
      makeInteraction({
        route: {
          action: "channels-overrides-text-clear",
          locale: "en-US",
          channelId: CHANNEL_ONE,
          fp: overrideFingerprint(state, CHANNEL_ONE, values),
        },
      }),
    );

    expect(recordAction.mock.calls.map(([entry]) => entry.action)).toEqual([
      "server-config.workspace.channel-prompt.set",
      "server-config.workspace.channel-prompt.clear",
      "server-config.workspace.channel-context-note.set",
      "server-config.workspace.channel-context-note.clear",
      "server-config.workspace.channel-text-model.set",
      "server-config.workspace.channel-text-model.clear",
    ]);
    expect(promptSet).toHaveBeenCalledTimes(1);
    expect(promptDelete).toHaveBeenCalledTimes(1);
    expect(contextSet).toHaveBeenCalledTimes(1);
    expect(contextDelete).toHaveBeenCalledTimes(1);
    expect(textWrite).toHaveBeenCalledTimes(2);
    promptSet.mockRestore();
    promptDelete.mockRestore();
    contextSet.mockRestore();
    contextDelete.mockRestore();
  });
});
