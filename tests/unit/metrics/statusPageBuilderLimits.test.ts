import { afterEach, beforeAll, describe, expect, it, mock } from "bun:test";
import { ComponentType, escapeMarkdown, type Client } from "discord.js";
import {
  CooldownType,
  type ChannelPersonaWhitelistRow,
  type ChannelWhitelistRow,
  type LlmRow,
  type RandomTriggerRow,
  type RoleWhitelistRow,
  type TomoriState,
  type UserRow,
} from "@/types/db/schema";
import {
  ComponentsV2LimitError,
  DISCORD_MESSAGE_TEXT_DISPLAY_TOTAL_MAX,
  measureComponentTextLength,
  validateComponentsV2MessageLimits,
} from "@/utils/discord/ui/componentsV2Limits";
import { measureFormattedPanelTextLength } from "@/utils/discord/ui/panelProse";
import {
  formatChannelLlmOverrides,
  formatPersonaLlmOverrides,
  formatRandomTriggers,
  formatWhitelistEntries,
  formatWhitelistPersonaEntries,
  formatWhitelistRolesEntries,
} from "@/utils/metrics/status/channelFormatters";
import {
  buildDashboardPagePayload,
  dashboardPayload,
  type DashboardPage,
  type StatusPageCategory,
} from "@/utils/metrics/status/statusPageRenderer";
import { initializeLocalizer, localizer } from "@/utils/text/localizer";
import * as realDbClient from "@/utils/db/client";
import * as realRepositories from "@/utils/db/repositories";
import type { OpenRouterModelScope } from "@/utils/db/repositories/LlmModelRepository";
import * as realToolRepository from "@/utils/db/repositories/ToolRepository";
import * as realPresetRepository from "@/utils/db/repositories/PresetRepository";
import * as realWhitelistRepository from "@/utils/db/repositories/WhitelistRepository";
import * as realNaiDiffusionModels from "@/utils/image/naiDiffusionModels";
import * as realImageQuotaManager from "@/utils/quota/imageQuotaManager";
import * as realTextQuotaManager from "@/utils/quota/textQuotaManager";
import * as realVideoQuotaManager from "@/utils/quota/videoQuotaManager";
import * as realSpeechEndpointResolver from "@/utils/provider/speechEndpointResolver";
import * as realImageModels from "@/utils/provider/usableImageModels";
import { speechModelSchema } from "@/types/db/schema";
import { ProviderRequestDeniedError } from "@/utils/provider/providerUsage";
import * as realCustomEndpointService from "@/utils/provider/customEndpointService";
import * as realDbStats from "@/utils/metrics/dbStats";
import { createScopedModuleMocker, overrideMembers, stubLogMembers } from "../../helpers/mockSurface";
import { createLlmRow, createPersona, createServerConfig, createUserRow } from "../../helpers/fixtures";
import { collectCaseFailures, localizedCopy, RUNTIME_LOCALES } from "../../helpers/localeCases";

const emptyRows = async () => [];

interface ServerLists {
  personas: TomoriState[];
  personaChannels: ChannelPersonaWhitelistRow[];
  channels: ChannelWhitelistRow[];
  roles: RoleWhitelistRow[];
  triggers: RandomTriggerRow[];
  channelModels: { channelDiscId: string; llm: LlmRow }[];
  blockedMemberIds: string[];
}

const noServerLists = (): ServerLists => ({
  personas: [],
  personaChannels: [],
  channels: [],
  roles: [],
  triggers: [],
  channelModels: [],
  blockedMemberIds: [],
});
let serverLists = noServerLists();

const quotaConfig = {
  enabled: false,
  daily_user_quota: null,
  serverwide_quota: null,
  serverwide_quota_resets_in: 0,
};

const scopedMock = createScopedModuleMocker(mock, {
  "@/utils/db/client": realDbClient,
  "@/utils/db/repositories": realRepositories,
  "@/utils/db/repositories/ToolRepository": realToolRepository,
  "@/utils/db/repositories/PresetRepository": realPresetRepository,
  "@/utils/db/repositories/WhitelistRepository": realWhitelistRepository,
  "@/utils/image/naiDiffusionModels": realNaiDiffusionModels,
  "@/utils/quota/imageQuotaManager": realImageQuotaManager,
  "@/utils/quota/textQuotaManager": realTextQuotaManager,
  "@/utils/quota/videoQuotaManager": realVideoQuotaManager,
  "@/utils/provider/speechEndpointResolver": realSpeechEndpointResolver,
  "@/utils/provider/usableImageModels": realImageModels,
  "@/utils/provider/customEndpointService": realCustomEndpointService,
  "@/utils/metrics/dbStats": realDbStats,
});

stubLogMembers({ warn: () => undefined });

scopedMock.module("@/utils/db/client", () => ({ ...realDbClient, sql: emptyRows }));
const defaultStyle = { name: "*Twilight*", purpose: "Style purpose", prompt: "Private style prompt", isDefault: true };
scopedMock.module("@/utils/db/repositories", () => ({
  ...realRepositories,
  configRepository: overrideMembers(realRepositories.configRepository, {
    loadImageStyleSnippets: async (serverId: number) => (serverId === 1 ? [defaultStyle] : []),
  }),
  llmProviderRepo: overrideMembers(realRepositories.llmProviderRepo, {
    loadSavedProviderConfigs: emptyRows,
    loadCustomEndpointsForServer: emptyRows,
    loadUserSavedProviderConfigs: emptyRows,
    loadCustomEndpointsForUser: emptyRows,
  }),
  llmModelRepo: overrideMembers(realRepositories.llmModelRepo, { loadEmbeddingModelById: async () => null }),
  llmOverrideRepo: overrideMembers(realRepositories.llmOverrideRepo, {
    getAllChannelLlmOverridesForServer: async () => serverLists.channelModels,
  }),
  personaRepository: overrideMembers(realRepositories.personaRepository, {
    loadAllForServer: async () => serverLists.personas,
  }),
  personalMemoryRepository: overrideMembers(realRepositories.personalMemoryRepository, {
    loadForUserLineage: emptyRows,
  }),
  serverScheduleRepository: overrideMembers(realRepositories.serverScheduleRepository, {
    getServerTriggers: async () => serverLists.triggers,
    getUserReminderCount: async () => 0,
  }),
  userRepository: overrideMembers(realRepositories.userRepository, {
    getBlacklistedMemberIds: async () => serverLists.blockedMemberIds,
  }),
}));
scopedMock.module("@/utils/db/repositories/ToolRepository", () => ({
  ...realToolRepository,
  toolRepository: overrideMembers(realToolRepository.toolRepository, { loadMcpServers: emptyRows }),
}));
scopedMock.module("@/utils/db/repositories/PresetRepository", () => ({
  ...realPresetRepository,
  presetRepository: overrideMembers(realPresetRepository.presetRepository, {
    loadPresetsForServer: emptyRows,
    loadToggleableNodes: emptyRows,
  }),
}));
scopedMock.module("@/utils/db/repositories/WhitelistRepository", () => ({
  ...realWhitelistRepository,
  whitelistRepository: overrideMembers(realWhitelistRepository.whitelistRepository, {
    getAllWhitelistPersonas: async () => serverLists.personaChannels,
    getAllWhitelistChannels: async () => serverLists.channels,
    getAllWhitelistRoles: async () => serverLists.roles,
  }),
}));
scopedMock.module("@/utils/image/naiDiffusionModels", () => ({
  ...realNaiDiffusionModels,
  getDiffusionModelById: async () => null,
}));
scopedMock.module("@/utils/quota/imageQuotaManager", () => ({
  ...realImageQuotaManager,
  getQuotaConfig: async () => quotaConfig,
}));
scopedMock.module("@/utils/quota/textQuotaManager", () => ({
  ...realTextQuotaManager,
  getTextQuotaConfig: async () => quotaConfig,
}));
scopedMock.module("@/utils/quota/videoQuotaManager", () => ({
  ...realVideoQuotaManager,
  getVideoQuotaConfig: async () => quotaConfig,
}));
let speechTargets: Awaited<ReturnType<typeof realSpeechEndpointResolver.resolveSpeechTargets>> = {
  design: null,
  clone: null,
};
scopedMock.module("@/utils/provider/speechEndpointResolver", () => ({
  ...realSpeechEndpointResolver,
  resolveSpeechTargets: async () => speechTargets,
  resolveConfiguredServerTranscriptionTarget: async () => null,
}));
scopedMock.module("@/utils/provider/usableImageModels", () => ({
  ...realImageModels,
  loadImageModelOptions: async ({
    kind,
    ownerId,
  }: OpenRouterModelScope): Promise<realImageModels.ImageModelOption[]> => {
    if (ownerId !== (kind === "server" ? 1 : 2)) return [];
    return [
      {
        kind: "image-nai",
        source: kind,
        provider: "novelai",
        providerLabel: "NovelAI",
        modelId: ownerId,
        name: kind === "server" ? "nai-diffusion-4-full" : "nai-diffusion-4-curated",
        enabled: true,
        purpose: "Private model purpose",
        isDefault: true,
        isExplicitDefault: kind === "server",
      },
    ];
  },
}));
scopedMock.module("@/utils/provider/customEndpointService", () => ({
  ...realCustomEndpointService,
  resolveCustomEndpointForProvider: async () => null,
}));
scopedMock.module("@/utils/metrics/dbStats", () => ({ ...realDbStats, loadVideoModelById: async () => null }));
const COMPONENT_BUDGET = 36;

function normalizeSerializedPanelProse(value: string): string {
  return value.replace(/(?:\\r)?\\n(?:-# |> )?/gu, "").replace(/\s+/gu, "");
}

function countComponents(component: unknown): number {
  if (Array.isArray(component)) return component.reduce((total, item) => total + countComponents(item), 0);
  if (!component || typeof component !== "object") return 0;
  const value = component as { components?: unknown[] };
  return 1 + (value.components?.reduce<number>((total, item) => total + countComponents(item), 0) ?? 0);
}

function emptyConfig(overrides: Partial<TomoriState["config"]> = {}): TomoriState["config"] {
  return createServerConfig(overrides);
}

const client = { channels: { cache: new Map() } } as unknown as Client;
const interaction = { user: { id: "status-user" } };
const state = createPersona({ server_id: 1, config: emptyConfig() });
const user = createUserRow({ user_id: 2, user_disc_id: interaction.user.id });
const populatedState = {
  ...state,
  config: emptyConfig({
    system_prompt: "configured system prompt ".repeat(800),
    context_note: "configured context note ".repeat(400),
    image_default_positive_tags: ["bright", "detailed"],
    image_default_negative_tags: ["blurry"],
    llm_disabled_params: ["topK"],
    llm_logit_biases: [{ id: "status", text: "status", value: 1, kind: "text", tokenizations: [] }],
    crosschannel_blocklist_ids: ["42"],
    private_channel_ids: ["43"],
    rp_channel_ids: ["44"],
    welcome_prompt: "welcome prompt",
  }),
};
const populatedUser = {
  ...user,
  impersonation_prompt: "personal prompt ".repeat(800),
  physical_appearance_tags: ["kind", "curious"],
  char_ref_url: "https://example.invalid/reference.png",
} as UserRow;

beforeAll(async () => {
  await initializeLocalizer();
});

describe("actual status page builders", () => {
  it("shows each scope's gesture model and only the server's escaped style name", async () => {
    const { buildServerModelPages } = await import("@/utils/metrics/status/serverModelPages");
    const { buildPersonalStatusPages } = await import("@/utils/metrics/status/personalPages");
    const key = "commands.config.panel.image_style_default_label";
    for (const locale of RUNTIME_LOCALES) {
      const [server] = await buildServerModelPages(client, "status-server", state, locale);
      const [, personal] = await buildPersonalStatusPages(interaction, user, locale);
      const model = localizedCopy(locale, "commands.config.panel.image_default_summary", {
        model: "NovelAI V4 Full (NovelAI)",
      });
      const style = localizedCopy(locale, "tools.image.style_snippet", { name: escapeMarkdown(defaultStyle.name) });
      expect(server.fields.find((field) => field.nameKey === key)?.value).toBe(`${model}\n> ${style}`);
      expect(personal.fields.find((field) => field.nameKey === key)?.value).toBe(
        localizedCopy(locale, "commands.config.panel.image_default_auto_summary", {
          model: "NovelAI V4 Curated (NovelAI)",
        }),
      );
    }
  });

  it("keeps status and the usable speech mode visible when the other mode is denied", async () => {
    const { buildServerModelPages } = await import("@/utils/metrics/status/serverModelPages");
    const denied = new ProviderRequestDeniedError(undefined, () => ({
      titleKey: "general.errors.api_key_error_title",
      description: "fixture",
    }));
    try {
      for (const mode of ["design", "clone"] as const) {
        const other = mode === "design" ? "clone" : "design";
        speechTargets = {
          design: null,
          clone: null,
          denials: { [other]: denied },
          [mode]: {
            kind: "hosted-model",
            endpoint: null,
            model: speechModelSchema.parse({
              speech_model_id: 1,
              provider: "google",
              codename: "fixture-speech",
              voice_mode: mode,
            }),
            owner: { kind: "server", ownerId: state.server_id },
            apiKey: "fixture",
            credentialId: 1,
            credentialRevision: 1,
            credentialProvider: "google",
          },
        };
        const pages = await buildServerModelPages(client, "fixture-server", state, "en-US");
        expect(pages.length).toBeGreaterThan(0);
        expect(JSON.stringify(pages)).toContain("fixture-speech");
      }
    } finally {
      speechTargets = { design: null, clone: null };
    }
  });

  it("omits protected text before reading it and permits authorized previews", async () => {
    const { buildServerConfigPages } = await import("@/utils/metrics/status/serverConfigPages");
    const { buildPersonaStatusPages } = await import("@/utils/metrics/status/personaPages");
    const secret = "FIXTURE_PRIVATE_PROMPT";
    const protectedState = createPersona({
      persona_prompt: secret,
      context_note: secret,
      config: { system_prompt: secret, context_note: secret },
    });
    const privateState = { ...protectedState, config: { ...protectedState.config } };
    for (const object of [privateState, privateState.config]) {
      for (const key of object === privateState
        ? ["persona_prompt", "context_note"]
        : ["system_prompt", "context_note"]) {
        Object.defineProperty(object, key, {
          get: () => {
            throw new Error("Protected text read before authorization");
          },
        });
      }
    }
    const hiddenPages = [
      ...(await buildServerConfigPages(client, privateState, "en-US", false)),
      ...(await buildPersonaStatusPages(privateState, user, "en-US", false)),
    ];
    expect(JSON.stringify(hiddenPages)).not.toContain(secret);
    expect(JSON.stringify(hiddenPages)).toContain(localizedCopy("en-US", "commands.status.prompt_hidden"));
    const visiblePages = [
      ...(await buildServerConfigPages(client, protectedState, "en-US", true)),
      ...(await buildPersonaStatusPages(protectedState, user, "en-US", true)),
    ];
    expect(JSON.stringify(visiblePages)).toContain(secret);
  });

  it("renders API and welcome prompt producers without their sensitive values", async () => {
    const apiKeySecret = "builder-api-secret";
    const welcomePromptSecret = "builder-welcome-prompt-secret";
    const producerState = {
      ...state,
      config: emptyConfig({ api_key: Buffer.from(apiKeySecret), welcome_prompt: welcomePromptSecret }),
    } as TomoriState;
    const { buildServerConfigPages } = await import("@/utils/metrics/status/serverConfigPages");
    const { buildServerChannelPages } = await import("@/utils/metrics/status/serverChannelPages");
    const [configPages, channelPages] = await Promise.all([
      buildServerConfigPages(client, producerState, "en-US"),
      buildServerChannelPages(client, "status-server", producerState, "en-US"),
    ]);
    const payloads = [...configPages, ...channelPages].map((page) =>
      buildDashboardPagePayload({ locale: "en-US", page: page as DashboardPage }),
    );
    const serialized = JSON.stringify(payloads);

    expect(serialized).toContain(localizer("en-US", "commands.status.field_api_key_set"));
    expect(serialized).toContain(localizer("en-US", "commands.status.field_welcome_prompt"));
    expect(serialized).toContain(localizer("en-US", "commands.choices.enabled"));
    expect(serialized).not.toContain(apiKeySecret);
    expect(serialized).not.toContain(welcomePromptSecret);
  });

  it("keeps every built page and its real dashboard controls within the reserved budget, with all fields surviving", async () => {
    const { buildPersonaStatusPages } = await import("@/utils/metrics/status/personaPages");
    const { buildServerConfigPages } = await import("@/utils/metrics/status/serverConfigPages");
    const { buildServerModelPages } = await import("@/utils/metrics/status/serverModelPages");
    const { buildServerChannelPages } = await import("@/utils/metrics/status/serverChannelPages");
    const { buildPersonalStatusPages } = await import("@/utils/metrics/status/personalPages");

    for (const locale of RUNTIME_LOCALES) {
      for (const [tomoriState, userData] of [
        [state, user],
        [populatedState, populatedUser],
      ] as const) {
        const [configPages, modelPages, channelPages, personaPages, personalPages] = await Promise.all([
          buildServerConfigPages(client, tomoriState, locale),
          buildServerModelPages(client, "status-server", tomoriState, locale),
          buildServerChannelPages(client, "status-server", tomoriState, locale),
          buildPersonaStatusPages(tomoriState, userData, locale),
          buildPersonalStatusPages(interaction, userData, locale),
        ]);

        const categories: StatusPageCategory[] = [
          {
            id: "persona",
            labelKey: "commands.status.scope_choice_persona",
            pages: personaPages,
          },
          {
            id: "behavior",
            labelKey: "commands.status.scope_choice_behavior",
            pages: [configPages[0], configPages[3], channelPages[0]],
          },
          {
            id: "models",
            labelKey: "commands.status.scope_choice_models",
            pages: [modelPages[0], modelPages[1], modelPages[3], configPages[4]],
          },
          {
            id: "access",
            labelKey: "commands.status.scope_choice_access",
            pages: [configPages[1], configPages[2], modelPages[2]],
          },
          {
            id: "personal",
            labelKey: "commands.status.scope_choice_personal",
            pages: personalPages,
          },
        ];

        expect(categories.map((c) => c.pages.length)).toEqual([5, 3, 4, 3, 2]);
        expect(categories.flatMap((c) => c.pages)).toHaveLength(17);

        for (const category of categories) {
          for (const [pageIndex, page] of category.pages.entries()) {
            const personaRoster = Array.from({ length: 51 }, (_, index) => ({
              persona_id: index + 1,
              persona_nickname: index === 0 ? "Mirri" : `Persona ${index + 1}`,
            })) as TomoriState[];
            const payload =
              category.id === "persona"
                ? dashboardPayload("status-test", locale, categories, category.id, pageIndex, false, {
                    selectedPersonaId: 1,
                    personas: personaRoster,
                    personaSelectStart: 25,
                  })
                : dashboardPayload("status-test", locale, categories, category.id, pageIndex, false);

            expect(countComponents(payload.components)).toBeLessThanOrEqual(COMPONENT_BUDGET);
            expect(validateComponentsV2MessageLimits(payload).valid).toBe(true);

            const serialized = JSON.stringify(payload);
            for (const field of page.fields) {
              if ("nameKey" in field && field.nameKey) {
                const expectedName = localizer(locale, field.nameKey, field.nameVars);
                expect(serialized).toContain(expectedName);
              }
            }
            if (page.footerKey) {
              const expectedFooter = localizer(locale, page.footerKey, page.footerVars);
              expect(normalizeSerializedPanelProse(serialized)).toContain(
                normalizeSerializedPanelProse(expectedFooter),
              );
            }
          }
        }
      }
    }
  });

  it("proves over-budget mutations fail validation", () => {
    const overBudgetPage: DashboardPage = {
      titleKey: "commands.status.personal_title",
      descriptionKey: "commands.status.personal_description",
      color: 0x65c6c5,
      fields: [
        {
          nameKey: "commands.status.field_user_nickname",
          value: "x".repeat(4500),
        },
      ],
    };

    expect(() =>
      buildDashboardPagePayload({
        locale: "en-US",
        page: overBudgetPage,
      }),
    ).toThrow(ComponentsV2LimitError);
  });

  it("proves field-loss mutations fail field-preservation assertions", () => {
    const page: DashboardPage = {
      titleKey: "commands.status.personal_title",
      descriptionKey: "commands.status.personal_description",
      color: 0x65c6c5,
      footerKey: "commands.status.export_footer_global_personal_memories",
      fields: [
        {
          nameKey: "commands.status.field_user_nickname",
          value: "Alice",
        },
        {
          nameKey: "commands.status.field_language_pref",
          value: "en-US",
        },
      ],
    };

    const mutatedPage: DashboardPage = {
      ...page,
      fields: [page.fields[0]],
    };

    const assertFieldsSurvive = (expectedPage: DashboardPage, renderedJson: string) => {
      for (const field of expectedPage.fields) {
        if ("nameKey" in field && field.nameKey) {
          expect(renderedJson).toContain(localizer("en-US", field.nameKey));
        }
      }
      if (expectedPage.footerKey) {
        expect(renderedJson).toContain(localizer("en-US", expectedPage.footerKey));
      }
    };

    const validPayload = buildDashboardPagePayload({ locale: "en-US", page });
    expect(() => assertFieldsSurvive(page, JSON.stringify(validPayload))).not.toThrow();

    const mutatedPayload = buildDashboardPagePayload({ locale: "en-US", page: mutatedPage });
    expect(() => assertFieldsSurvive(page, JSON.stringify(mutatedPayload))).toThrow();
  });
});

const snowflake = (index: number) => String(1_200_000_000_000_000_000n + BigInt(index));
const snowflakes = (count: number) => Array.from({ length: count }, (_, index) => snowflake(index));
const knownChannelClient = { channels: { fetch: async (id: string) => ({ id }) } } as unknown as Client;
const unknownChannelClient = {
  channels: {
    fetch: async () => {
      throw new Error("Unknown Channel");
    },
  },
} as unknown as Client;

const longestNames = {
  latin: (index: number) => `Persona ${index} `.padEnd(32, "x"),
  kana: (index: number) => `${index}`.padEnd(32, "\u30df"),
};

function createServerLists(personaCount: number, listLength: number, name: (index: number) => string): ServerLists {
  const llm = createLlmRow({
    llm_provider: "openrouter",
    llm_codename: "example-lab/example-model-large-instruct:free",
  });
  return {
    personas: Array.from({ length: personaCount }, (_, index) =>
      createPersona({
        persona_id: index + 1,
        persona_nickname: name(index + 1),
        is_alter: index > 0,
        persona_llm: llm,
      }),
    ),
    personaChannels: Array.from({ length: personaCount * 5 }, (_, index) => ({
      server_id: 1,
      channel_disc_id: snowflake(index % 5),
      persona_id: Math.floor(index / 5) + 1,
    })),
    channels: snowflakes(listLength).map((id) => ({
      server_id: 1,
      channel_disc_id: id,
      cooldown_type: CooldownType.STRICT_SERVER_WIDE,
      cooldown_length: 86_400,
    })),
    roles: snowflakes(listLength).map((id) => ({ server_id: 1, role_disc_id: id })),
    triggers: snowflakes(listLength).map((id, index) => ({
      server_id: 1,
      channel_disc_id: id,
      persona_id: (index % personaCount) + 1,
      timer_hours: 2_147_483_647,
      random_offset_range: 2_147_483_647,
      chance_percent: 100,
      silence_threshold_hours: 2_147_483_647,
      respond_to_self: true,
      custom_prompt: "Say hello.",
      failure_threshold: 2_147_483_647,
      next_trigger_at: new Date(0),
    })),
    channelModels: snowflakes(listLength).map((channelDiscId) => ({ channelDiscId, llm })),
    blockedMemberIds: snowflakes(5),
  };
}

const crowdedState = createPersona({
  server_id: 1,
  config: {
    autoch_disc_ids: snowflakes(5),
    autoch_persona_overrides: snowflakes(5).map((channel_disc_id, index) => ({
      channel_disc_id,
      persona_id: index + 1,
    })),
    rp_channel_ids: snowflakes(5),
    private_channel_ids: snowflakes(5),
    crosschannel_blocklist_ids: snowflakes(5),
    thought_log_channel_disc_id: snowflake(1),
    welcome_channel_disc_id: snowflake(1),
    welcome_persona_id: 1,
    welcome_prompt: "Welcome!",
  },
});

async function buildListPages(listClient: Client, tomoriState: TomoriState, locale: string) {
  const { buildServerChannelPages } = await import("@/utils/metrics/status/serverChannelPages");
  const { buildServerModelPages } = await import("@/utils/metrics/status/serverModelPages");
  const [channelPages, modelPages] = await Promise.all([
    buildServerChannelPages(listClient, "status-server", tomoriState, locale),
    buildServerModelPages(listClient, "status-server", tomoriState, locale),
  ]);
  return { channelsPage: channelPages[0] as DashboardPage, overridesPage: modelPages[1] as DashboardPage };
}

async function completeLines(listClient: Client, locale: string): Promise<Record<string, string[]>> {
  const { personas, personaChannels, channels, roles, triggers, channelModels } = serverLists;
  const names = new Map(personas.map((persona) => [persona.persona_id as number, persona.persona_nickname]));
  return {
    field_whitelist_personas: await formatWhitelistPersonaEntries(listClient, personaChannels, names, locale),
    field_whitelist_channels: await formatWhitelistEntries(listClient, channels, locale),
    field_whitelist_roles: formatWhitelistRolesEntries(roles, locale),
    field_random_triggers: await formatRandomTriggers(listClient, triggers, names, locale),
    field_channel_llm_overrides: await formatChannelLlmOverrides(listClient, channelModels, locale),
    field_persona_llm_overrides: formatPersonaLlmOverrides(personas, locale),
  };
}

function fieldValue(page: DashboardPage, key: string): string {
  const field = page.fields.find(
    (candidate) => "nameKey" in candidate && candidate.nameKey === `commands.status.${key}`,
  );
  if (!field || !("value" in field) || field.value === undefined) throw new Error(`Missing status field: ${key}`);
  return field.value;
}

function expectShortenedToFit(page: DashboardPage, complete: Record<string, string[]>, locale: string): void {
  const payload = buildDashboardPagePayload({ locale, page });
  expect(validateComponentsV2MessageLimits(payload).violations).toEqual([]);
  const unusedText = DISCORD_MESSAGE_TEXT_DISPLAY_TOTAL_MAX - measureComponentTextLength(payload.components);

  for (const field of page.fields) {
    if (!("nameKey" in field) || !field.nameKey) continue;
    expect(JSON.stringify(payload)).toContain(localizedCopy(locale, field.nameKey));
    const key = field.nameKey.replace("commands.status.", "");
    const allLines = complete[key];
    if (!allLines) continue;

    const lines = fieldValue(page, key).split("\n");
    const shown = lines.slice(0, -1);
    expect(shown.length).toBeGreaterThan(0);
    expect(shown).toEqual(allLines.slice(0, shown.length));
    expect(lines.at(-1)).toBe(
      localizedCopy(locale, "commands.config.panel.text_overrides_more_summary", {
        count: allLines.length - shown.length,
      }),
    );
    const nextLine = { type: ComponentType.TextDisplay, content: allLines[shown.length] };
    expect(unusedText).toBeLessThanOrEqual(measureFormattedPanelTextLength(nextLine));
  }
}

describe("status pages with long lists", () => {
  afterEach(() => {
    serverLists = noServerLists();
  });

  for (const personaCount of [40, 200]) {
    it(`fits both list pages with ${personaCount} personas and every list full in every language`, async () => {
      const cases = collectCaseFailures();
      for (const [script, name] of Object.entries(longestNames)) {
        serverLists = createServerLists(personaCount, 60, name);
        for (const [channelKind, listClient] of [
          ["known", knownChannelClient],
          ["unknown", unknownChannelClient],
        ] as const) {
          for (const locale of RUNTIME_LOCALES) {
            const pages = await buildListPages(listClient, crowdedState, locale);
            const complete = await completeLines(listClient, locale);
            for (const [pageName, page] of Object.entries(pages)) {
              cases.check(`${locale}, ${script} names, ${channelKind} channels, ${pageName}`, () =>
                expectShortenedToFit(page, complete, locale),
              );
            }
          }
        }
      }
      cases.expectNoFailures();
    });
  }

  it("shows every entry of short lists in the usual format", async () => {
    const short = createServerLists(2, 1, (index) => `Mirri ${index}`);
    serverLists = {
      ...short,
      personaChannels: short.personaChannels.filter((row) => row.channel_disc_id <= snowflake(1)),
      triggers: short.triggers.map((trigger) => ({
        ...trigger,
        timer_hours: 4,
        random_offset_range: null,
        silence_threshold_hours: null,
        respond_to_self: false,
        custom_prompt: null,
        failure_threshold: null,
      })),
    };
    const { channelsPage, overridesPage } = await buildListPages(knownChannelClient, state, "en-US");
    const [first, second] = snowflakes(2);
    const cooldown = localizedCopy("en-US", "commands.server.cooldown.triggers.type.choice_strict_server_wide");
    const timer = localizedCopy("en-US", "commands.status.random_trigger_timer_segment", { hours: 4 });
    const model = "`example-lab/example-model-large-instruct:free` (OpenRouter)";

    expect(fieldValue(channelsPage, "field_whitelist_personas")).toBe(
      `1. **Mirri 1**: <#${first}>, <#${second}>\n2. **Mirri 2**: <#${first}>, <#${second}>`,
    );
    expect(fieldValue(channelsPage, "field_whitelist_channels")).toBe(`1. <#${first}> (${cooldown}, 86400s)`);
    expect(fieldValue(channelsPage, "field_whitelist_roles")).toBe(`1. <@&${first}>`);
    expect(fieldValue(channelsPage, "field_random_triggers")).toBe(`1. <#${first}> · Mirri 1 · ${timer} · 100%`);
    expect(fieldValue(overridesPage, "field_channel_llm_overrides")).toBe(`1. <#${first}> → ${model}`);
    expect(fieldValue(overridesPage, "field_persona_llm_overrides")).toBe(
      `1. **Mirri 1** → ${model}\n2. **Mirri 2** → ${model}`,
    );
  });

  it("lets one long list use the room that the others leave free", async () => {
    serverLists = {
      ...noServerLists(),
      personas: createServerLists(20, 0, (index) => `Persona number ${index}`).personas,
      personaChannels: createServerLists(20, 0, longestNames.latin).personaChannels,
    };
    const complete = await completeLines(knownChannelClient, "en-US");
    const { channelsPage } = await buildListPages(knownChannelClient, state, "en-US");

    expect(fieldValue(channelsPage, "field_whitelist_personas")).toBe(complete.field_whitelist_personas.join("\n"));
    expect(fieldValue(channelsPage, "field_whitelist_roles")).toBe(
      localizedCopy("en-US", "commands.status.whitelist_roles_all_allowed"),
    );
  });

  it("keeps short lists complete beside a list that is shortened", async () => {
    serverLists = createServerLists(200, 2, longestNames.latin);
    const complete = await completeLines(knownChannelClient, "en-US");
    const { channelsPage } = await buildListPages(knownChannelClient, state, "en-US");

    for (const key of ["field_whitelist_channels", "field_whitelist_roles", "field_random_triggers"]) {
      expect(fieldValue(channelsPage, key)).toBe(complete[key].join("\n"));
    }
    const { field_whitelist_personas } = complete;
    expectShortenedToFit(channelsPage, { field_whitelist_personas }, "en-US");
  });
});
