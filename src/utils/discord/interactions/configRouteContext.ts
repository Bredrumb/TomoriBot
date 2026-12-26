import type { ImageModelPage } from "@/utils/discord/panelRouteCodec";
import { buildTriggerAccessBody } from "@/utils/discord/ui/moderationPanel";
import { type loadTriggerAccess, triggerPersonaNames } from "@/utils/moderation/moderationOperations";
import type { DraftPicker } from "@/utils/discord/ui/responseDraftingPanel";
import type {
  ResponseDraftingView,
  ResponseDraftingOperations,
  DraftCheckerChoice,
} from "@/utils/discord/interactions/responseDraftingOperations";
import {
  ComponentType,
  MessageFlags,
  type APIAttachment,
  type ChatInputCommandInteraction,
  type InteractionReplyOptions,
  type InteractionEditReplyOptions,
} from "discord.js";
import type {
  LlmRow,
  NaiPresetRow,
  AutochatPersonaOverride,
  PersonaSpriteRow,
  RandomTriggerRow,
  ServerStmConfigRow,
  StmCategoryRow,
  ServerSpeechConfigRow,
  VoiceSampleRow,
  TomoriState,
  TomoriPresetRow,
} from "@/types/db/schema";
import type { NoticeVerbosity, ToolNoticeKey } from "@/constants/toolNotices";
import type { DeliberateToolTriggerMap } from "@/utils/tools/deliberateToolMode";
import type { PanelReadStatus, PanelReceipt } from "@/types/discord/panel";
import type { LocalizerVariables } from "@/types/discord/global";
import type { GuildMcpConfigReadResult } from "@/utils/cache/guildMcpConfigCache";
import { getLastDbError } from "@/utils/cache/tomoriStateCache";
import type { AddressingStyle } from "@/types/personaNaming";
import type { ConditioningGroup } from "@/utils/db/repositories/ConditioningMemoryRepository";
import type { PersonaStmView } from "@/utils/discord/ui/personaStm";
import {
  buildConfigRouteId,
  type ConfigCategory,
  type ConfigModelCapability,
  type ConfigPage,
} from "@/utils/discord/configPanelCatalog";
import type {
  BlocklistChannelTarget,
  ChannelOverrideChannelTarget,
  ChecklistChannelTarget,
} from "@/utils/discord/channelChecklistManager";
import type { ChannelContextNote } from "@/utils/cache/channelContextNoteCacheStore";
import type { ChannelPromptOverride } from "@/utils/cache/channelPromptCacheStore";
import {
  resolvePersonaAdvancedActionState,
  type ConfigActor,
} from "@/utils/discord/interactions/configPermissionPolicy";
import type { ConfigPersonaOperations, GuildIdentityPort } from "@/utils/discord/interactions/configPersonaOperations";
import type { ConfigSpriteOperations } from "@/utils/discord/interactions/configSpriteOperations";
import type {
  ConfigModelOperations,
  StructuredOutputModelGroup,
} from "@/utils/discord/interactions/configModelOperations";
import type {
  VoiceSampleAddDependencies,
  VoiceSampleAddInput,
  VoiceSampleAddResult,
} from "@/utils/speech/voiceSampleAddOperation";
import { deliverGuardedPanel, validateAndFallbackPanelPayload } from "@/utils/discord/interactions/panelController";
import type { ConfigFallbackOption } from "@/utils/discord/ui/configModelModals";
import type { ConfigModelChoice } from "@/utils/discord/interactions/configModelOperations";
import type {
  ConfigFallbacksView,
  ConfigImageGenerationView,
  ConfigParametersView,
  ConfigSwitchModelsProviderPage,
  ConfigSwitchModelsView,
} from "@/utils/discord/ui/configModelsPanel";
import type { ConfigVoicesView } from "@/utils/discord/ui/configVoicesPanel";
import type { ConfigVoicesLoaderDependencies } from "@/utils/discord/interactions/configVoicesLoader";
import type { ConfigPersonaVoiceView } from "@/utils/discord/interactions/configPersonaVoiceLoader";
import type { ConfigPersonaVoiceRemoteView } from "@/utils/discord/ui/configVoicePanel";
import type { ElevenLabsVoiceCatalogResult } from "@/utils/audio/elevenLabsVoiceCatalog";
import {
  isElevenLabsTarget,
  type ElevenLabsSpeechTarget,
  type SpeechTargetResult,
} from "@/utils/provider/speechEndpointResolver";
import type { GlobalRoutableInteraction } from "@/utils/discord/interactions/routeRegistry";
import { type PersonaPanelAvatarData, withPersonaPanelAvatar } from "@/utils/discord/personaPanelAvatar";
import type { PersonaPanelCharacterReferenceData } from "@/utils/discord/personaPanelCharacterReference";
import { resolvePersonaFormPage } from "@/utils/discord/ui/personaFormPages";
import type { PersonaPageTarget } from "@/utils/discord/panelRouteCodec";
import {
  selectablePersonas,
  SELECT_OPTION_LIMIT,
  WELCOME_PERSONA_PAGE_SIZE,
} from "@/utils/discord/ui/configChannelModals";
import { RANDOM_TRIGGER_ADD_PERSONA_PAGE_SIZE } from "@/utils/discord/ui/configBehaviorModals";
import { buildConfigPanelPayload, type ConfigPanelView } from "@/utils/discord/ui/configPanel";
import type { RawModalPayload } from "@/utils/discord/ui/configModals";
import { buildPanelContainer } from "@/utils/discord/ui/panel";
import type { RecordPanelActionInput } from "@/utils/stats/panelActionMetrics";
import { localizer } from "@/utils/text/localizer";
import { resolvePrefillBlocker, type PrefillBlocker } from "@/utils/chat/assistantPrefill";
import { stPresetOperations } from "@/utils/stPreset/stPresetOperations";
import type { StPresetsPanelRenderInput } from "@/utils/discord/ui/stPresetsPanel";
import { type HumanizerSettings, pickHumanizerSettings } from "@/constants/humanizer";
import { DEFAULT_MESSAGE_FETCH_LIMIT } from "@/utils/discord/messageFetchLimit";
import type { McpConfigOperations } from "@/utils/mcp/mcpConfigOperations";
import type { McpSignInRequest, McpSignInStart } from "@/utils/mcp/oauth/signIn";
import type {
  NaturalNudgePanelDependencies,
  NaturalNudgesPanelState,
} from "@/modules/natural-nudges/discord/operations";

export interface ConfigScope {
  serverDiscId: string;
  guildId: string | null;
  internalServerId: number | null;
  userId: number;
  actor: ConfigActor;
  personas: TomoriState[];
  readStatus: PanelReadStatus;
  mcpRead?: GuildMcpConfigReadResult;
}

export interface ConfigPersonaMemoryView extends PersonaStmView {
  serverMemoryCount: number;
  personalMemoryCount: number;
  conditioningGroups: ConditioningGroup[];
}

export interface ConfigBehaviorGeneralView {
  systemPrompt: string | null;
  responsePrefill: string | null;
  prefillBlocker: PrefillBlocker | null;
  prefillModelName: string;
  contextNote: string | null;
  contextNoteDepth: number;
  humanizer: HumanizerSettings;
  messageFetchLimit: number;
  timezoneOffset: number;
  activeStPresetName?: string | null;
}

export interface ConfigBehaviorTriggerView {
  randomTriggers: Array<RandomTriggerRow & { trigger_id: number }>;
  cascadeLimit: number;
  matchLimit: number;
  deliberateTriggerMode: boolean;
  alwaysReplyEnabled: boolean;
  cooldownType: number;
  cooldownLength: number;
  fastRegenerationRetryEnabled: boolean;
  fastRegenerationContinueEnabled: boolean;
}

export interface ConfigBehaviorExperimentalView {
  deliberateToolMode: boolean;
  deliberateToolContextTurns: number;
  deliberateToolTriggers: DeliberateToolTriggerMap;
  sendLimit: number;
  selfDebugEnabled: boolean;
}

export interface ConfigBehaviorNoticesView {
  hiddenNoticeKeys: ToolNoticeKey[];
  verbosity: NoticeVerbosity;
  speechTranscriptsEnabled: boolean;
}

export interface ConfigBehaviorMemoryView {
  memoryTaggingEnabled: boolean;
  channelMemoryEnabled: boolean;
  stmEnabled: boolean;
  stmConfig: ServerStmConfigRow | null;
  stmCategories: StmCategoryRow[];
}

export interface ConfigBehaviorView {
  general: ConfigBehaviorGeneralView;
  trigger: ConfigBehaviorTriggerView;
  experimental?: ConfigBehaviorExperimentalView;
  notices?: ConfigBehaviorNoticesView;
  memory?: ConfigBehaviorMemoryView;
}

interface ConfigPermissionsCapabilitiesView {
  toolUseEnabled: boolean;
  includeElevenLabs: boolean;
  definitionStates: Readonly<Record<string, boolean>>;
}

interface ConfigPermissionsPrivacyView {
  stmPrivacyBypass: boolean;
}

export interface ConfigPermissionsView {
  capabilities: ConfigPermissionsCapabilitiesView;
  privacy: ConfigPermissionsPrivacyView;
}

interface ConfigChannelsDestinationsView {
  thoughtLogChannelId: string | null;
  welcomeChannelId: string | null;
  welcomePrompt: string | null;
  welcomePersonaId: number | null;
}

interface ConfigChannelsAutoTriggerView {
  enabledChannels: ChecklistChannelTarget[];
  personaOverrides: AutochatPersonaOverride[];
  threshold: number;
  maxThreshold: number;
}

interface ConfigChannelsRulesView {
  privateChannels: ChecklistChannelTarget[];
  roleplayChannels: ChecklistChannelTarget[];
  crossChannelBlocklist: BlocklistChannelTarget[];
}

export interface ConfigChannelsOverridesView {
  selectedChannelId: string | null;
  prompt: ChannelPromptOverride | null;
  contextNote: ChannelContextNote | null;
  textModelOverride: LlmRow | null;
}

export interface ConfigChannelsView {
  destinations: ConfigChannelsDestinationsView;
  autoTrigger: ConfigChannelsAutoTriggerView;
  rules: ConfigChannelsRulesView;
  availableTextChannels: ChecklistChannelTarget[];
  availableBlocklistChannels: BlocklistChannelTarget[];
  availableOverrideChannels: ChannelOverrideChannelTarget[];
  overrides: ConfigChannelsOverridesView;
}

export interface ConfigRouteDependencies {
  loadPersonaPreset(lineageId: number, language: string): Promise<TomoriPresetRow | null>;
  loadPresetSprites(personaId: number, lineageId: number, language: string): Promise<PersonaSpriteRow[]>;
  resolveScope(
    interaction: GlobalRoutableInteraction | ChatInputCommandInteraction,
    forceRefresh?: boolean,
  ): Promise<ConfigScope | null>;
  // Also reports the post-restart grace window behind empty cache reads, so settling connections are not misreported
  // as an unconfigured workspace.
  getLastDbError?(serverDiscId: string): { message: string; timestamp: number } | null;
  getPersonaAvatarData(
    interaction: GlobalRoutableInteraction | ChatInputCommandInteraction,
    persona: TomoriState,
  ): Promise<PersonaPanelAvatarData>;
  getPersonaAvatarReferenceData(reference: string, attachmentName: string): Promise<PersonaPanelAvatarData>;
  getPersonaCharacterReferenceData(
    reference: string,
    personaId: number,
    attachmentName: string,
  ): Promise<PersonaPanelCharacterReferenceData>;
  loadPersonaMemoryView(
    interaction: GlobalRoutableInteraction | ChatInputCommandInteraction,
    scope: ConfigScope,
    persona: TomoriState,
  ): Promise<ConfigPersonaMemoryView>;
  loadPersonaVoiceView(state: TomoriState, userId: number): Promise<ConfigPersonaVoiceView>;
  resolveActiveSpeechEndpoint(serverId: number, mode: "design" | "clone"): Promise<SpeechTargetResult | null>;
  loadElevenLabsImportChoices: typeof import("@/utils/speech/elevenLabsVoiceImport").loadElevenLabsImportChoices;
  importElevenLabsVoice: typeof import("@/utils/speech/elevenLabsVoiceImport").importElevenLabsVoice;
  resolveRegisteredElevenLabsTarget(serverId: number): Promise<ElevenLabsSpeechTarget | null>;
  fetchElevenLabsVoiceCatalog(apiKey: string): Promise<ElevenLabsVoiceCatalogResult>;
  setPersonaVoiceConfig(
    personaId: number,
    voice: {
      speech_voice_sample_id: number | null;
      speech_voice_id: string | null;
      speech_voice_name: string | null;
      speech_voice_design_prompt: string | null;
      voice_source_priority: "design" | "clone";
    },
  ): Promise<boolean>;
  invalidatePersonaVoiceCache(serverDiscId: string): void;
  loadServerHumanizer(serverId: number): Promise<HumanizerSettings | null>;
  loadPersonaSprites(personaId: number): Promise<PersonaSpriteRow[]>;
  loadSavedTextProviders(serverId: number): Promise<Array<{ provider: string }>>;
  loadPersonaTextModels(provider: string, serverId: number): Promise<LlmRow[]>;
  openServerMemoryPanel(
    interaction: GlobalRoutableInteraction,
    locale: string,
    lineageId: number,
  ): Promise<InteractionReplyOptions>;
  openPersonalMemoryPanel(
    interaction: GlobalRoutableInteraction,
    locale: string,
    lineageId: number,
  ): Promise<InteractionReplyOptions>;
  operations: ConfigPersonaOperations;
  spriteOperations: ConfigSpriteOperations;
  modelOperations: ConfigModelOperations;
  loadSwitchModelsView(
    state: TomoriState,
    workspaceDiscId: string,
    providerPage: ConfigSwitchModelsProviderPage | undefined,
  ): Promise<ConfigSwitchModelsView>;
  loadParametersView(
    state: TomoriState,
    requestedProvider: string | undefined,
    logitBiasPageStart: number,
    naiPresetPageStart?: number,
    workspaceKind?: "guild" | "dm",
  ): Promise<ConfigParametersView>;
  loadNaiPresets(target: "kayra" | "erato" | "xialong"): Promise<NaiPresetRow[]>;
  loadFallbacksView(
    state: TomoriState,
    locale: string,
    expandedProvider: string | null,
    entryStart: number,
  ): Promise<ConfigFallbacksView>;
  loadImageGenerationView(state: TomoriState, locale: string): Promise<ConfigImageGenerationView>;
  loadVoicesView(
    state: TomoriState,
    requestedStart?: number,
    loaderDependencies?: ConfigVoicesLoaderDependencies,
  ): Promise<ConfigVoicesView>;
  loadVoiceSamples(serverId: number): Promise<VoiceSampleRow[]>;
  countVoiceSampleRefs(serverId: number, sampleId: number): Promise<number>;
  removeVoiceSample(input: {
    serverId: number;
    serverDiscId: string;
    sampleId: number;
    filePath: string;
  }): Promise<{ storedFileRemoved: boolean }>;
  loadSpeechConfig(serverId: number): Promise<ServerSpeechConfigRow | null>;
  updateSpeechConfig(serverId: number, patch: Partial<ServerSpeechConfigRow>): Promise<boolean>;
  invalidateSpeechConfigCache(serverDiscId: string): void;
  addVoiceSample: (input: VoiceSampleAddInput, deps?: VoiceSampleAddDependencies) => Promise<VoiceSampleAddResult>;
  voiceSampleAddDependencies?: VoiceSampleAddDependencies;
  loadTriggerAccess: typeof loadTriggerAccess;
  loadBehaviorView?(state: TomoriState): Promise<ConfigBehaviorView>;
  loadPermissionsView(state: TomoriState): Promise<ConfigPermissionsView>;
  loadChannelsView(
    interaction: GlobalRoutableInteraction | ChatInputCommandInteraction,
    selectedChannelId?: string,
  ): Promise<ConfigChannelsView>;
  loadMcpRead(serverId: number, forceRefresh?: boolean): Promise<GuildMcpConfigReadResult>;
  mcpOperations: Pick<McpConfigOperations, "add" | "prepareReconnect" | "setEnabled" | "remove">;
  startMcpSignIn(request: McpSignInRequest): Promise<McpSignInStart>;
  loadModelChoices(
    state: TomoriState,
    capability: ConfigModelCapability,
    provider: string,
    locale: string,
  ): Promise<ConfigModelChoice[]>;
  loadFallbackOptions(state: TomoriState, provider: string, locale: string): Promise<ConfigFallbackOption[]>;
  loadModelProviders(state: TomoriState, capability: ConfigModelCapability): Promise<string[]>;
  createGuildIdentity(guildId: string, interaction: GlobalRoutableInteraction): GuildIdentityPort;
  loadResponseDraftingView(state: TomoriState, locale: string): Promise<ResponseDraftingView>;
  loadDraftModels(serverId: number, locale: string): Promise<StructuredOutputModelGroup[]>;
  loadDraftCheckers(serverId: number): Promise<DraftCheckerChoice[]>;
  draftingOperations: ResponseDraftingOperations;
  naturalNudges: NaturalNudgePanelDependencies;
  recordAction(input: RecordPanelActionInput): void;
  createNonce(): string;
  showModal(interaction: GlobalRoutableInteraction, payload: RawModalPayload): Promise<void>;
  takeFileUpload(interactionId: string, fieldId: string): APIAttachment | undefined;
  takeAvatarUpload(interactionId: string, nonce: string): APIAttachment | undefined;
  takeCheckboxValues(interactionId: string, fieldId: string): string[] | undefined;
  takeSelectValue(interactionId: string, fieldId: string): string | undefined;
  takeSelectValues(interactionId: string, fieldId: string): string[] | undefined;
  takeChannelSelectValues(interactionId: string, fieldId: string): string[] | undefined;
  storeSnapshot(nonce: string, values: readonly string[]): void;
  takeSnapshot(nonce: string): string[] | undefined;
}

export function asEphemeralComponentsV2FollowUp(
  payload: InteractionReplyOptions | InteractionEditReplyOptions,
): InteractionReplyOptions {
  return {
    ...payload,
    flags: MessageFlags.Ephemeral | MessageFlags.IsComponentsV2,
  } as InteractionReplyOptions;
}

export function terminalPayload(
  locale: string,
  key: string,
  variables?: LocalizerVariables,
): InteractionEditReplyOptions {
  return validateAndFallbackPanelPayload(
    {
      components: [
        buildPanelContainer([
          {
            type: ComponentType.TextDisplay,
            content: localizer(locale, key, variables),
          },
        ]),
      ],
      attachments: [],
      flags: MessageFlags.IsComponentsV2,
    },
    locale,
  );
}

export type ConfigMissingScopeKey =
  | "commands.config.panel.not_setup"
  | "commands.config.panel.not_setup_dm"
  | "commands.config.panel.unavailable";

const CONFIG_PANEL_COMMAND = "/config";

interface ConfigScopeInteraction {
  guildId: string | null;
  user: { id: string };
}

export function missingScopeMessageKey(
  interaction: ConfigScopeInteraction,
  dependencies: Pick<ConfigRouteDependencies, "getLastDbError"> = {},
): ConfigMissingScopeKey {
  const lookup = dependencies.getLastDbError ?? getLastDbError;
  if (lookup(interaction.guildId ?? interaction.user.id)) {
    return "commands.config.panel.unavailable";
  }
  return interaction.guildId ? "commands.config.panel.not_setup" : "commands.config.panel.not_setup_dm";
}

function outdatedConfigPanelMessage(locale: string): string {
  return localizer(locale, "commands.config.panel.outdated_panel", { command: CONFIG_PANEL_COMMAND });
}

export function missingScopeReceipt(
  locale: string,
  interaction: ConfigScopeInteraction,
  dependencies: Pick<ConfigRouteDependencies, "getLastDbError"> = {},
): PanelReceipt {
  const key = missingScopeMessageKey(interaction, dependencies);
  return key === "commands.config.panel.unavailable"
    ? {
        tone: "warning",
        heading: localizer(locale, "general.panel_notice.unavailable_heading"),
        detail: localizer(locale, key),
      }
    : {
        tone: "error",
        heading: localizer(locale, "general.errors.tomori_not_setup_title"),
        detail: localizer(locale, key),
      };
}

export function outdatedConfigPanelReceipt(locale: string): PanelReceipt {
  return {
    tone: "warning",
    heading: localizer(locale, "commands.config.panel.stale_heading"),
    detail: outdatedConfigPanelMessage(locale),
  };
}

export function outdatedConfigPanelPayload(locale: string): InteractionEditReplyOptions {
  return terminalPayload(locale, "commands.config.panel.outdated_panel", { command: CONFIG_PANEL_COMMAND });
}

export function deniedReceipt(locale: string): PanelReceipt {
  return {
    tone: "error",
    heading: localizer(locale, "commands.config.panel.denied_heading"),
    detail: localizer(locale, "commands.config.panel.denied_detail"),
  };
}

export function staleReceipt(locale: string): PanelReceipt {
  return {
    tone: "warning",
    heading: localizer(locale, "commands.config.panel.stale_heading"),
    detail: localizer(locale, "commands.config.panel.stale_detail"),
  };
}

export function resolveSelectedPersona(
  personas: readonly TomoriState[],
  requestedId: number | null,
): TomoriState | null {
  const requested = requestedId === null ? null : personas.find((persona) => persona.persona_id === requestedId);
  if (requested) return requested;
  return personas.find((persona) => persona.is_alter !== true) ?? personas[0] ?? null;
}

export interface ConfigRepaintOptions {
  naturalNudges?: NaturalNudgesPanelState;
  draftPicker?: DraftPicker;
  responseDraftingView?: ResponseDraftingView;
  locale: string;
  scope: ConfigScope;
  category: ConfigCategory;
  page: ConfigPage;
  selectedPersonaId: number | null;
  personaSelectStart?: number;
  attributePageStart?: number;
  selectedAttributeIndex?: number;
  dialoguePageStart?: number;
  selectedDialogueIndex?: number;
  namingStyle?: AddressingStyle;
  receipt?: PanelReceipt;
  view?: ConfigPanelView;
  personaMemoryView?: ConfigPersonaMemoryView;
  serverHumanizer?: HumanizerSettings | null;
  personaSprites?: PersonaSpriteRow[];
  spritePageStart?: number;
  selectedSpriteIndex?: number;
  personaVoiceView?: ConfigPersonaVoiceView;
  personaVoiceRemoteView?: ConfigPersonaVoiceRemoteView;
  personaVoicePageStart?: number;
  modelProviderPage?: ConfigSwitchModelsProviderPage;
  imageModelPage?: ImageModelPage;
  imageGenerationView?: ConfigImageGenerationView;
  behaviorView?: ConfigBehaviorView;
  permissionsView?: ConfigPermissionsView;
  channelsView?: ConfigChannelsView;
  mcpRead?: GuildMcpConfigReadResult;
  mcpPage?: import("@/utils/discord/ui/mcpsPanel").McpsPanelPage;
  stPresetsView?: Omit<StPresetsPanelRenderInput, "locale" | "routes">;
  channelsSelectedChannelId?: string | null;
  channelsAutoTriggerRangeIndex?: number;
  channelsPrivateRangeIndex?: number;
  channelsRoleplayRangeIndex?: number;
  channelsBlocklistRangeIndex?: number;
  randomTriggerPageStart?: number;
  randomTriggerRemoveMode?: boolean;
  parametersProvider?: string;
  logitBiasPageStart?: number;
  naiPresetPageStart?: number;
  fallbackExpandedProvider?: string | null;
  fallbackEntryStart?: number;
  voicesView?: ConfigVoicesView;
  voiceSamplePageStart?: number;
  selectedVoiceSampleIndex?: number;
  dependencies: ConfigRouteDependencies;
}

const PERSONA_FORMS = {
  "channels-welcome-page-open": {
    category: "channels",
    page: "destinations",
    pageSize: WELCOME_PERSONA_PAGE_SIZE,
    questionKey: "commands.config.panel.welcome_persona_question",
  },
  "channels-autoch-page-open": {
    category: "channels",
    page: "auto-trigger",
    pageSize: SELECT_OPTION_LIMIT,
    questionKey: "commands.config.panel.auto_trigger_persona_question",
  },
  "behavior-random-add-page-open": {
    category: "behavior",
    page: "trigger",
    pageSize: RANDOM_TRIGGER_ADD_PERSONA_PAGE_SIZE,
    questionKey: "commands.config.panel.random_trigger_persona_question",
  },
} as const;

export async function selectConfigPersonaPage(
  interaction: GlobalRoutableInteraction,
  scope: ConfigScope,
  dependencies: ConfigRouteDependencies,
  locale: string,
  action: keyof typeof PERSONA_FORMS,
  target?: PersonaPageTarget,
): Promise<readonly TomoriState[] | null> {
  const { category, page, pageSize, questionKey } = PERSONA_FORMS[action];
  const result = resolvePersonaFormPage({
    locale,
    personas: selectablePersonas(scope.personas),
    pageSize,
    questionKey,
    target,
    pageId: (choice) => buildConfigRouteId({ action, locale, ...choice }),
    cancelId: buildConfigRouteId({ action: "retry", locale, category, page }),
  });
  if (result.kind === "form") return result.personas;

  await interaction.deferUpdate();
  await repaint(interaction, {
    locale,
    scope,
    dependencies,
    category,
    page,
    selectedPersonaId: null,
    view: result.components ? { kind: "persona-pages", components: result.components } : undefined,
    receipt: result.stale ? staleReceipt(locale) : undefined,
  });
  return null;
}

export async function repaint(
  interaction: GlobalRoutableInteraction | ChatInputCommandInteraction,
  options: ConfigRepaintOptions,
): Promise<void> {
  const { locale, scope, category, page, selectedPersonaId, dependencies } = options;

  const choosingPersona = options.view?.kind === "persona-pages";
  const accessRead =
    !choosingPersona &&
    scope.guildId &&
    scope.internalServerId &&
    scope.actor.isManager &&
    (page === "triggers" || page === "trigger" || page === "trigger-access") &&
    scope.readStatus !== "unavailable"
      ? dependencies.loadTriggerAccess(scope.internalServerId)
      : undefined;
  let avatar: PersonaPanelAvatarData | undefined;
  let spriteAvatar: PersonaPanelAvatarData | undefined;
  let characterReference: PersonaPanelCharacterReferenceData | undefined;
  let personaMemoryView = options.personaMemoryView;
  let serverHumanizer = options.serverHumanizer;
  let personaSprites = options.personaSprites;
  let personaVoiceView = options.personaVoiceView;
  if (category === "persona") {
    const persona = scope.personas.find((candidate) => candidate.persona_id === selectedPersonaId);
    if (persona) {
      [avatar, personaMemoryView, serverHumanizer, personaSprites] = await Promise.all([
        dependencies.getPersonaAvatarData(interaction, persona),
        page === "memories" && !personaMemoryView
          ? dependencies.loadPersonaMemoryView(interaction, scope, persona)
          : Promise.resolve(personaMemoryView),
        page === "advanced" && serverHumanizer === undefined
          ? dependencies.loadServerHumanizer(persona.server_id)
          : Promise.resolve(serverHumanizer),
        page === "sprites" && personaSprites === undefined && persona.persona_id !== undefined
          ? dependencies.loadPersonaSprites(persona.persona_id)
          : Promise.resolve(personaSprites),
      ]);
      if (page === "sprites" && options.selectedSpriteIndex !== undefined) {
        const sprite = personaSprites?.[options.selectedSpriteIndex];
        if (sprite) {
          spriteAvatar = await dependencies.getPersonaAvatarReferenceData(
            sprite.avatar_url,
            `persona_sprite_${persona.persona_id}_${sprite.sprite_id ?? options.selectedSpriteIndex}.png`,
          );
        }
      }
      if (
        page === "appearance" &&
        !options.view &&
        resolvePersonaAdvancedActionState("character-reference", scope.actor) !== "omitted" &&
        persona.persona_id !== undefined &&
        persona.char_ref_url
      ) {
        characterReference = await dependencies.getPersonaCharacterReferenceData(
          persona.char_ref_url,
          persona.persona_id,
          `persona_char_ref_${persona.persona_id}.png`,
        );
      }
      if (page === "voice" && !personaVoiceView) {
        personaVoiceView = await dependencies.loadPersonaVoiceView(persona, scope.userId);
      }
    }
  }

  let switchModelsView: ConfigSwitchModelsView | undefined;
  let modelParametersView: ConfigParametersView | undefined;
  let modelFallbacksView: ConfigFallbacksView | undefined;
  let imageGenerationView: ConfigImageGenerationView | undefined;
  let voicesView = options.voicesView;
  let behaviorView = options.behaviorView;
  let mcpRead = options.mcpRead;
  let stPresetsView = options.stPresetsView;
  if (category === "models") {
    // Server model state lives on the assembled workspace config every persona row carries, so any
    // persona in the workspace is an equally authoritative source for it.
    const state = scope.personas[0];
    if (state) {
      if (page === "switch") {
        switchModelsView = await dependencies.loadSwitchModelsView(
          state,
          scope.serverDiscId,
          options.modelProviderPage,
        );
        switchModelsView.imageModels.page = options.imageModelPage;
      } else if (page === "parameters") {
        modelParametersView = await dependencies.loadParametersView(
          state,
          options.parametersProvider,
          options.logitBiasPageStart ?? 0,
          options.naiPresetPageStart ?? 0,
          scope.guildId ? "guild" : "dm",
        );
      } else if (page === "fallbacks") {
        modelFallbacksView = await dependencies.loadFallbacksView(
          state,
          locale,
          options.fallbackExpandedProvider ?? null,
          options.fallbackEntryStart ?? 0,
        );
      } else if (page === "image") {
        imageGenerationView =
          options.imageGenerationView ?? (await dependencies.loadImageGenerationView(state, locale));
      } else if (page === "voices") {
        const [view, cloneTarget] = await Promise.all([
          voicesView ?? dependencies.loadVoicesView(state, options.voiceSamplePageStart ?? 0),
          scope.readStatus === "fresh" ? dependencies.resolveActiveSpeechEndpoint(state.server_id, "clone") : null,
        ]);
        voicesView = {
          ...view,
          ...(!voicesView && options.selectedVoiceSampleIndex !== undefined
            ? { selectedIndex: options.selectedVoiceSampleIndex }
            : {}),
          canImportElevenLabs: isElevenLabsTarget(cloneTarget),
        };
      }
    }
  }

  let naturalNudges = options.naturalNudges;
  const nudgeServerId = scope.personas[0]?.server_id;
  const nudgePersona = scope.personas.find((candidate) => candidate.persona_id === selectedPersonaId);
  // On General only an unforked pointer needs the override, because it is what makes Resync available there.
  const needsNudgeConfig = page === "nudges" || (page === "general" && nudgePersona?.is_pointer === true);
  if (
    category === "persona" &&
    needsNudgeConfig &&
    naturalNudges?.personaConfig === undefined &&
    nudgePersona?.persona_id !== undefined
  ) {
    const loading = dependencies.naturalNudges.loadPersonaConfig(nudgePersona.persona_id);
    naturalNudges = {
      ...naturalNudges,
      // A failed read on the landing page only leaves Resync off instead of failing the whole panel.
      personaConfig: page === "general" ? await loading.catch(() => null) : await loading,
    };
  }
  if (
    category === "persona" &&
    page === "nudges" &&
    naturalNudges?.personaNudges === undefined &&
    nudgePersona?.persona_id !== undefined &&
    naturalNudges?.personaConfig
  ) {
    naturalNudges = {
      ...naturalNudges,
      personaNudges: await dependencies.naturalNudges
        .loadPersonaNudges(nudgePersona, scope.personas, naturalNudges.personaConfig)
        .catch(() => undefined),
    };
  }
  if (category === "plugins" && page === "natural-nudges" && !naturalNudges?.settings && nudgeServerId) {
    naturalNudges = {
      ...naturalNudges,
      settings: await dependencies.naturalNudges.loadSettings(nudgeServerId, locale, scope.personas[0] ?? null),
    };
  }

  let responseDraftingView = options.responseDraftingView;
  if (category === "plugins" && page === "response-drafting" && !responseDraftingView) {
    const state = scope.personas[0];
    if (state) responseDraftingView = await dependencies.loadResponseDraftingView(state, locale);
  }

  let permissionsView = options.permissionsView;
  if (
    ((category === "plugins" && (page === "available-tools" || page === "context-additions")) ||
      (category === "channels" && page === "rules")) &&
    !permissionsView
  ) {
    const state = scope.personas[0];
    if (state) permissionsView = await dependencies.loadPermissionsView(state);
  }

  if (category === "plugins" && page === "mcp-servers" && !mcpRead) {
    const state = scope.personas[0];
    if (state) mcpRead = await dependencies.loadMcpRead(state.server_id);
  }

  if (category === "plugins" && page === "sillytavern-presets" && !stPresetsView) {
    const data = await stPresetOperations.loadStPresetScopeData(scope.serverDiscId);
    stPresetsView = data
      ? {
          scope: scope.guildId ? "guild" : "dm",
          presets: data.presets,
          activePresetId: data.activePresetId,
          activeNodeCounts: data.activeNodeCounts,
          readStatus: data.readStatus,
          page: data.activePresetId !== null ? { kind: "preset", presetId: data.activePresetId } : { kind: "none" },
        }
      : {
          scope: scope.guildId ? "guild" : "dm",
          presets: [],
          activePresetId: null,
          readStatus: "unavailable" as const,
          page: { kind: "none" as const },
        };
  }

  let channelsView = options.channelsView;
  if (!choosingPersona && category === "channels" && !channelsView) {
    channelsView = await dependencies.loadChannelsView(
      interaction,
      page === "overrides" ? (options.channelsSelectedChannelId ?? undefined) : undefined,
    );
  }

  if (
    !choosingPersona &&
    ((category === "behavior" && page !== "trigger-access") ||
      (category === "plugins" && page === "context-additions")) &&
    !behaviorView
  ) {
    const state = scope.personas[0];
    if (state) {
      behaviorView = dependencies.loadBehaviorView
        ? await dependencies.loadBehaviorView(state)
        : {
            general: {
              systemPrompt: state.config.system_prompt ?? null,
              responsePrefill: state.config.response_prefill ?? null,
              prefillBlocker: resolvePrefillBlocker(state),
              prefillModelName: state.llm.llm_codename,
              contextNote: state.config.context_note ?? null,
              contextNoteDepth: state.config.context_note_depth ?? 0,
              humanizer: pickHumanizerSettings(state.config),
              messageFetchLimit: state.config.message_fetch_limit ?? DEFAULT_MESSAGE_FETCH_LIMIT,
              timezoneOffset: state.config.timezone_offset ?? 0,
            },
            trigger: {
              randomTriggers: [],
              cascadeLimit: state.config.cascade_limit ?? 3,
              matchLimit: state.config.match_limit ?? 3,
              deliberateTriggerMode: state.config.deliberate_trigger_mode ?? false,
              alwaysReplyEnabled: state.config.always_reply_enabled ?? false,
              cooldownType: state.config.cooldown_type ?? 0,
              cooldownLength: state.config.cooldown_length ?? 5,
              fastRegenerationRetryEnabled: state.config.fast_regeneration_retry_enabled,
              fastRegenerationContinueEnabled: state.config.fast_regeneration_continue_enabled,
            },
            experimental: {
              deliberateToolMode: state.config.deliberate_tool_mode ?? false,
              deliberateToolContextTurns: 0,
              deliberateToolTriggers: {},
              sendLimit: state.config.send_message_limit ?? 0,
              selfDebugEnabled: state.config.self_debug_enabled ?? false,
            },
          };
    }
  }

  const triggerAccess = await accessRead;
  await deliverGuardedPanel(
    interaction,
    withPersonaPanelAvatar(
      buildConfigPanelPayload({
        locale,
        actor: scope.actor,
        category,
        page,
        personas: scope.personas,
        selectedPersonaId,
        selectedPersonaAvatarUrl: avatar?.url,
        selectedPersonaCharacterReferenceUrl: characterReference?.url,
        selectedSpriteAvatarUrl: spriteAvatar?.url,
        personaSelectStart: options.personaSelectStart,
        attributePageStart: options.attributePageStart,
        selectedAttributeIndex: options.selectedAttributeIndex,
        dialoguePageStart: options.dialoguePageStart,
        selectedDialogueIndex: options.selectedDialogueIndex,
        personaMemoryView,
        serverHumanizer,
        personaSprites,
        spritePageStart: options.spritePageStart,
        selectedSpriteIndex: options.selectedSpriteIndex,
        personaVoiceView,
        personaVoiceRemoteView: options.personaVoiceRemoteView,
        personaVoicePageStart: options.personaVoicePageStart,
        namingStyle: options.namingStyle,
        readStatus: page === "trigger-access" && !triggerAccess ? "unavailable" : scope.readStatus,
        triggerAccess,
        triggerAccessBody:
          page === "trigger-access" && triggerAccess
            ? buildTriggerAccessBody({
                locale,
                whitelistPage: "channels",
                rangeIndex: 0,
                data: {
                  readStatus: scope.readStatus,
                  whitelist: { ...triggerAccess, personaNames: triggerPersonaNames(scope.personas) },
                },
              })
            : undefined,
        receipt: options.receipt,
        view: options.view,
        responseDraftingView,
        draftPicker: options.draftPicker,
        naturalNudges,
        switchModelsView,
        modelParametersView,
        modelFallbacksView,
        imageGenerationView,
        voicesView,
        randomTriggerPageStart: options.randomTriggerPageStart,
        randomTriggerRemoveMode: options.randomTriggerRemoveMode,
        behaviorView,
        permissionsView,
        channelsView,
        channelsSelectedChannelId: options.channelsSelectedChannelId,
        mcpRead,
        mcpPage: options.mcpPage,
        stPresetsView,
        channelsAutoTriggerRangeIndex: options.channelsAutoTriggerRangeIndex,
        channelsPrivateRangeIndex: options.channelsPrivateRangeIndex,
        channelsRoleplayRangeIndex: options.channelsRoleplayRangeIndex,
        channelsBlocklistRangeIndex: options.channelsBlocklistRangeIndex,
      }),
      [avatar, spriteAvatar, characterReference].filter((item): item is PersonaPanelAvatarData => item !== undefined),
    ),
    { locale, receipt: options.receipt, panel: `config:${category}:${page}` },
  );
}
