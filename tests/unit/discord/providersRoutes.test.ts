import type { ImageModelOption } from "@/utils/provider/usableImageModels";
import * as ownership from "@/utils/db/repositories/ProviderOwnershipRepository";
import * as userCache from "@/utils/cache/userCache";
import { imageModelRepo } from "@/utils/db/repositories/ImageModelRepository";
import { buildImageModelPicker } from "@/utils/discord/ui/imageModelPicker";
import type { RawModalPayload } from "@/utils/discord/ui/configModals";
import { validateRawModalLimits } from "@/utils/discord/ui/componentsV2Limits";
import { beforeAll, describe, expect, it, spyOn } from "bun:test";
import { readFileSync } from "node:fs";
import {
  MessageFlags,
  MessageFlagsBitField,
  RESTJSONErrorCodes,
  type ChatInputCommandInteraction,
  type Client,
} from "discord.js";
import type { TomoriState } from "@/types/db/schema";
import type { ProviderPanelEntry } from "@/types/discord/providerPanel";
import { providerPanelOperations, type LoadedProviderPanelScope } from "@/utils/provider/providerPanelOperations";
import { executeProvidersCommand } from "@/commands/providers";
import {
  buildInitialPersonalProvidersPanel,
  buildInitialProvidersPanel,
  createProvidersInteractionRoute,
} from "@/utils/discord/interactions/providersRoutes";
import { parseInteractionRoute } from "@/utils/discord/interactions/routeRegistry";
import {
  buildProvidersRouteId,
  buildProvidersRouteSegments,
  parseProvidersPanelRoute,
  PERSONAL_PROVIDERS_ROUTE_NAMESPACE,
  PROVIDERS_ROUTE_CODECS,
  PROVIDERS_ROUTE_NAMESPACE,
  type ProvidersPanelRoute,
} from "@/utils/discord/providersPanelCatalog";
import {
  buildAddEndpointModal,
  buildAddProviderModal,
  buildEditEndpointModal,
  buildEditProviderModal,
  buildVerifyOwnershipModal,
  buildProviderModelModal,
  buildProviderModelModalFieldId,
  buildProvidersPanelPayload,
  PROVIDERS_ENTRIES_PER_SELECTOR_PAGE,
  type ProvidersPanelRenderInput,
} from "@/utils/discord/ui/providersPanel";
import { makeFakeInteraction } from "../../helpers/fakeInteraction";
import { createPersona } from "../../helpers/fixtures";
import { createRouteInteraction } from "../../helpers/routeInteraction";
import * as providerOptionRegistry from "@/utils/provider/providerOptionRegistry";
import { localizedCopy, localizedProse } from "../../helpers/localeCases";
import { initializeLocalizer, localizer } from "@/utils/text/localizer";
import { ProviderRequestDeniedError } from "@/utils/provider/providerUsage";

beforeAll(async () => initializeLocalizer());

it("returns a provider panel with a receipt from an already acknowledged component", async () => {
  for (const build of [buildInitialProvidersPanel, buildInitialPersonalProvidersPanel]) {
    const interaction = createRouteInteraction();
    await interaction.deferUpdate();
    const payload = await build(interaction as never, "en-US", {
      resolveScope: async () => scope,
      receipt: {
        tone: "info",
        heading: localizedCopy("en-US", "commands.providers.entry_kind_provider"),
        detail: "fixture completion",
      },
    });
    expect(JSON.stringify(payload)).toContain("fixture completion");
    expect(interaction.calls.map(({ method }) => method)).toEqual(["deferUpdate"]);
  }
});

const WIRE_CONTRACT_V1: ReadonlyArray<readonly [string, ProvidersPanelRoute]> = [
  ["providers:v1:select:en-US", { action: "select", locale: "en-US" }],
  ["providers:v1:image-open:en-US:0", { action: "image-models-open", locale: "en-US", start: 0 }],
  [
    "providers:v1:image-page:en-US:1:default",
    { action: "image-models-page", locale: "en-US", start: 1, mode: "default" },
  ],
  [
    "providers:v1:image-submit:en-US:9:abcd1234:nonce1234567:default",
    {
      action: "image-models-submit",
      locale: "en-US",
      start: 9,
      mode: "default",
      fp: "abcd1234",
      nonce: "nonce1234567",
    },
  ],
  [
    "providers:v1:verify-open:en-US:provider:google",
    { action: "verify-open", locale: "en-US", entryKind: "provider", entryKey: "google" },
  ],
  [
    "providers:v1:verify-submit:en-US:provider:google:abcdefgh",
    { action: "verify-submit", locale: "en-US", entryKind: "provider", entryKey: "google", nonce: "abcdefgh" },
  ],
  ["providers:v1:retry:en-US", { action: "retry", locale: "en-US" }],
  ["providers:v1:range-open:en-US", { action: "range-open", locale: "en-US" }],
  ["providers:v1:range-cancel:en-US", { action: "range-cancel", locale: "en-US" }],
  ["providers:v1:range:en-US:2", { action: "range", locale: "en-US", rangeIndex: 2 }],
  ["providers:v1:range-page:en-US:2", { action: "range-page", locale: "en-US", rangeIndex: 2 }],
  [
    "providers:v1:model-open:en-US:provider:google",
    { action: "model-open", locale: "en-US", entryKind: "provider", entryKey: "google" },
  ],
  [
    "providers:v1:model-select:en-US:endpoint:73",
    { action: "model-select", locale: "en-US", entryKind: "endpoint", entryKey: "73" },
  ],
  [
    "providers:v1:model-close:en-US:provider:google",
    { action: "model-close", locale: "en-US", entryKind: "provider", entryKey: "google" },
  ],
  [
    "providers:v1:model-range:en-US:provider:google:1",
    { action: "model-range", locale: "en-US", entryKind: "provider", entryKey: "google", rangeIndex: 1 },
  ],
  [
    "providers:v1:model-submit:en-US:endpoint:73:image:9:abcdefgh",
    {
      action: "model-submit",
      locale: "en-US",
      entryKind: "endpoint",
      entryKey: "73",
      capability: "image",
      editingModelId: 9,
      nonce: "abcdefgh",
    },
  ],
  [
    "providers:v1:model-submit:en-US:provider:google:text:0:abcdefgh",
    {
      action: "model-submit",
      locale: "en-US",
      entryKind: "provider",
      entryKey: "google",
      capability: "text",
      editingModelId: null,
      nonce: "abcdefgh",
    },
  ],
  [
    "providers:v1:edit-provider-open:en-US:google:2",
    { action: "edit-provider-open", locale: "en-US", provider: "google", rotationKeyCount: 2 },
  ],
  [
    "providers:v1:edit-provider-submit:en-US:google:abcdefgh",
    { action: "edit-provider-submit", locale: "en-US", provider: "google", nonce: "abcdefgh" },
  ],
  ["providers:v1:edit-endpoint-open:en-US:73", { action: "edit-endpoint-open", locale: "en-US", connectionId: 73 }],
  [
    "providers:v1:edit-endpoint-submit:en-US:73:abcdefgh",
    { action: "edit-endpoint-submit", locale: "en-US", connectionId: 73, nonce: "abcdefgh" },
  ],
  [
    "providers:v1:remove-prompt:en-US:brave:brave",
    { action: "remove-prompt", locale: "en-US", entryKind: "brave", entryKey: "brave" },
  ],
  [
    "providers:v1:remove-cancel:en-US:endpoint:73",
    { action: "remove-cancel", locale: "en-US", entryKind: "endpoint", entryKey: "73" },
  ],
  [
    "providers:v1:remove-confirm:en-US:provider:google",
    { action: "remove-confirm", locale: "en-US", entryKind: "provider", entryKey: "google" },
  ],
  ["providers:v1:add-submit:en-US:abcdefgh", { action: "add-submit", locale: "en-US", nonce: "abcdefgh" }],
  ["providers:v1:endpoint-submit:en-US:abcdefgh", { action: "endpoint-submit", locale: "en-US", nonce: "abcdefgh" }],
];

function imageChoices(source: "server" | "personal", count: number): ImageModelOption[] {
  return Array.from({ length: count }, (_, index) => ({
    source,
    kind: "image",
    name: `image-${index}`,
    modelId: index + 1,
    provider: "openrouter",
    providerLabel: "OpenRouter",
    purpose: "Illustration",
    enabled: true,
    imageSupports: { txt2img: true, img2img: false, inpaint: false, negative_prompt: false },
    isDefault: index === 0,
  }));
}

const scope: LoadedProviderPanelScope = {
  state: { server_id: 42 } as TomoriState,
  data: {
    readStatus: "fresh",
    entries: [
      {
        id: "provider:google",
        kind: "provider",
        provider: "google",
        displayName: "Google",
        savedAt: null,
        rotationKeyCount: 2,
        capabilities: [
          {
            capability: "text",
            availability: "available",
            models: [
              {
                id: 91,
                codeName: "google/gemini-example",
                isWorkspaceActive: true,
                isWorkspaceFallback: false,
                isProviderFallback: false,
                isCustomRegistration: true,
                textSettings: {
                  numCtx: 4096,
                  hasTools: true,
                  seesImages: false,
                  supportsStructOutput: false,
                  strictRoleAlternation: false,
                  supportsPrefixCompletion: false,
                  supportsAssistantPrefill: false,
                  verbatimToolCalling: false,
                },
              },
            ],
          },
        ],
      },
    ],
    initialEntryId: "provider:google",
  },
};

const voiceEndpointEntry: ProviderPanelEntry = {
  id: "endpoint:88",
  kind: "endpoint",
  displayName: "voicebox",
  savedAt: null,
  connectionIds: [88, 89],
  connectionDetails: [
    {
      connectionId: 88,
      endpointUrl: "https://voice.example.invalid",
      apiStyle: "tts-clone",
      capability: "speech",
      vramHandoff: null,
    },
    {
      connectionId: 89,
      endpointUrl: "https://voice.example.invalid",
      apiStyle: "openai-compatible-transcription",
      capability: "transcription",
      vramHandoff: null,
    },
  ],
  capabilities: [
    {
      capability: "speech",
      availability: "available",
      apiStyle: "tts-clone",
      models: [
        {
          id: 501,
          codeName: "voicebox-alpha",
          isWorkspaceActive: true,
          isWorkspaceFallback: false,
          isProviderFallback: false,
          isCustomRegistration: true,
        },
        {
          id: 502,
          codeName: "voicebox-beta",
          isWorkspaceActive: false,
          isWorkspaceFallback: false,
          isProviderFallback: false,
          isCustomRegistration: true,
        },
      ],
    },
    {
      capability: "transcription",
      availability: "available",
      apiStyle: "openai-compatible-transcription",
      models: [
        {
          id: 601,
          codeName: "voicebox-scribe",
          isWorkspaceActive: false,
          isWorkspaceFallback: false,
          isProviderFallback: false,
          isCustomRegistration: true,
        },
      ],
    },
  ],
};

function parsed(customId: string) {
  const route = parseInteractionRoute(customId);
  if (!route) throw new Error("Expected a parsed route");
  return route;
}

describe("providers routes", () => {
  it("decodes every literal v1 wire string to its exact route", () => {
    for (const [customId, expected] of WIRE_CONTRACT_V1) {
      expect(parseProvidersPanelRoute(parsed(customId), PROVIDERS_ROUTE_NAMESPACE)).toEqual(expected);
    }
  });

  it("rejects the retired endpoint activation route", () => {
    const route = parseInteractionRoute("providers:v1:endpoint-activate:en-US:73");
    expect(route).not.toBeNull();
    if (!route) return;
    expect(parseProvidersPanelRoute(route, PROVIDERS_ROUTE_NAMESPACE)).toBeNull();
  });

  it("encodes every canonical typed route to exact literal wire bytes", () => {
    for (const [customId, expected] of WIRE_CONTRACT_V1) {
      expect(buildProvidersRouteId(PROVIDERS_ROUTE_NAMESPACE, expected)).toBe(customId);
      const expectedSegments = customId.split(":").slice(2);
      expect(buildProvidersRouteSegments(expected)).toEqual(expectedSegments);
    }
  });

  it("round trips every canonical route through the personal namespace", () => {
    for (const [, expected] of WIRE_CONTRACT_V1) {
      const personalId = buildProvidersRouteId(PERSONAL_PROVIDERS_ROUTE_NAMESPACE, expected);
      const personalParsed = parseProvidersPanelRoute(parsed(personalId), PERSONAL_PROVIDERS_ROUTE_NAMESPACE);
      expect(personalParsed).toEqual(expected);
    }
  });

  it("guarantees action exhaustiveness across catalog, accepted actions, wire contract, and route handler comparisons", () => {
    const ACCEPTED_ACTIONS = [
      "add-submit",
      "edit-endpoint-open",
      "edit-endpoint-submit",
      "edit-provider-open",
      "edit-provider-submit",
      "endpoint-submit",
      "image-models-open",
      "image-models-page",
      "image-models-submit",
      "model-close",
      "model-open",
      "model-range",
      "model-select",
      "model-submit",
      "range",
      "range-cancel",
      "range-open",
      "range-page",
      "remove-cancel",
      "remove-confirm",
      "remove-prompt",
      "retry",
      "verify-open",
      "verify-submit",
      "select",
    ].sort();

    const wireActions: string[] = [...new Set(WIRE_CONTRACT_V1.map(([, route]) => route.action))].sort();
    const codecTableActions = Object.keys(PROVIDERS_ROUTE_CODECS).sort();

    const routesSource = readFileSync(
      new URL("../../../src/utils/discord/interactions/providersRoutes.ts", import.meta.url),
      "utf8",
    );
    const handlerActions = new Set([...routesSource.matchAll(/route\.action === "([a-z0-9-]+)"/g)].map((m) => m[1]));

    expect(wireActions).toEqual(ACCEPTED_ACTIONS);
    expect(codecTableActions).toEqual(ACCEPTED_ACTIONS);

    expect(handlerActions.size).toBe(ACCEPTED_ACTIONS.length);
    expect([...handlerActions].sort()).toEqual(ACCEPTED_ACTIONS);
    expect(ACCEPTED_ACTIONS.filter((a) => !handlerActions.has(a))).toEqual([]);
    expect([...handlerActions].filter((a) => !ACCEPTED_ACTIONS.includes(a))).toEqual([]);
    expect(codecTableActions.filter((a) => !handlerActions.has(a))).toEqual([]);
    expect([...handlerActions].filter((a) => !codecTableActions.includes(a))).toEqual([]);
  });

  it("guarantees producer coverage against production UI and modal surfaces with explicit allowlist for producerless actions", () => {
    const PRODUCERLESS_ACTIONS = ["model-open", "model-close", "range-cancel", "range-open", "range-page"] as const;
    const ACCEPTED_ACTIONS = [
      "add-submit",
      "edit-endpoint-open",
      "edit-endpoint-submit",
      "edit-provider-open",
      "edit-provider-submit",
      "endpoint-submit",
      "image-models-open",
      "image-models-page",
      "image-models-submit",
      "model-close",
      "model-open",
      "model-range",
      "model-select",
      "model-submit",
      "range",
      "range-cancel",
      "range-open",
      "range-page",
      "remove-cancel",
      "remove-confirm",
      "remove-prompt",
      "retry",
      "verify-open",
      "verify-submit",
      "select",
    ].sort();

    const customIds: string[] = [];

    customIds.push(buildAddProviderModal("en-US", "nonce1234567").custom_id);
    customIds.push(buildAddEndpointModal("en-US", "nonce1234567").custom_id);
    customIds.push(buildEditProviderModal("en-US", "google", 2, "nonce1234567").custom_id);
    customIds.push(
      buildEditEndpointModal(
        "en-US",
        {
          connectionId: 73,
          label: "ep",
          endpointUrl: "https://example.com",
        },
        "nonce1234567",
      ).custom_id,
    );
    customIds.push(buildProviderModelModal("en-US", "provider", "google", "text", null, "nonce1234567").custom_id);

    const models = imageChoices("server", 10);
    customIds.push(
      buildImageModelPicker(
        PROVIDERS_ROUTE_NAMESPACE,
        { kind: "server", ownerId: 42 },
        {
          action: "image-models-open",
          locale: "en-US",
          start: 9,
          mode: "default",
        },
        "nonce1234567",
        models,
      ).custom_id,
    );
    const verification = buildVerifyOwnershipModal("en-US", scope.data.entries[0], "Garden Club", "nonce1234567");
    customIds.push(verification.custom_id);
    expect(validateRawModalLimits(verification).violations).toEqual([]);
    expect(verification.components[1].component).not.toHaveProperty("value");
    const panelInputs: ProvidersPanelRenderInput[] = [
      {
        locale: "en-US",
        entries: scope.data.entries.map((entry) => ({ ...entry, canVerifyOwnership: true })),
        canManageServer: true,
        imageModels: models,
        initialEntryId: "provider:google",
        readStatus: "fresh",
        page: { kind: "entry", entryId: "provider:google" },
        enabledActions: new Set(["add-provider", "add-endpoint", "model", "edit", "remove"]),
      },
      {
        locale: "en-US",
        entries: [],
        initialEntryId: null,
        readStatus: "unavailable",
        page: { kind: "entry" },
      },
      {
        locale: "en-US",
        entries: Array.from({ length: 600 }, (_, i) => ({
          id: `provider:p${i}`,
          kind: "provider",
          provider: `p${i}`,
          displayName: `P${i}`,
          savedAt: null,
          rotationKeyCount: 0,
          capabilities: [],
        })),
        initialEntryId: "provider:p0",
        readStatus: "fresh",
        page: { kind: "entry", entryId: "provider:p0", modelRangeIndex: 0 },
      },
      {
        locale: "en-US",
        entries: scope.data.entries,
        initialEntryId: "provider:google",
        readStatus: "fresh",
        page: { kind: "remove", entryId: "provider:google" },
      },
      {
        locale: "en-US",
        entries: [
          {
            id: "endpoint:73",
            kind: "endpoint",
            displayName: "EP",
            savedAt: null,
            connectionIds: [73],
            connectionDetails: [
              {
                connectionId: 73,
                endpointUrl: "https://models.example.com/v1",
                apiStyle: "openai-compatible",
                capability: "text",
                vramHandoff: null,
              },
            ],
            capabilities: [
              {
                capability: "text",
                availability: "available",
                models: Array.from({ length: 30 }, (_, i) => ({
                  id: 100 + i,
                  codeName: `model-${i}`,
                  isWorkspaceActive: false,
                  isWorkspaceFallback: false,
                  isProviderFallback: false,
                  isCustomRegistration: true,
                })),
              },
            ],
          },
        ],
        initialEntryId: "endpoint:73",
        readStatus: "fresh",
        page: { kind: "entry", entryId: "endpoint:73", modelRangeIndex: 1 },
        enabledActions: new Set(["model", "edit", "remove"]),
      },
      {
        locale: "en-US",
        entries: [voiceEndpointEntry],
        initialEntryId: "endpoint:88",
        readStatus: "fresh",
        page: { kind: "entry", entryId: "endpoint:88" },
        enabledActions: new Set(["model", "edit", "remove"]),
      },
    ];

    for (const input of panelInputs) {
      const payload = buildProvidersPanelPayload(input);
      const extractCustomIds = (obj: unknown): void => {
        if (!obj || typeof obj !== "object") return;
        if (Array.isArray(obj)) {
          for (const item of obj) extractCustomIds(item);
        } else {
          const record = obj as Record<string, unknown>;
          if (typeof record.customId === "string") customIds.push(record.customId);
          if (typeof record.custom_id === "string") customIds.push(record.custom_id);
          for (const val of Object.values(record)) extractCustomIds(val);
        }
      };
      extractCustomIds(payload);
    }

    const voicePayload = buildProvidersPanelPayload(panelInputs[5]);
    expect(JSON.stringify(voicePayload)).not.toContain("endpoint-activate");

    const producedActions = new Set<string>();
    for (const id of customIds) {
      if (id.startsWith("pagination-indicator-")) continue;
      const parsedRoute = parseProvidersPanelRoute(
        parsed(id),
        id.startsWith("personal-providers") ? PERSONAL_PROVIDERS_ROUTE_NAMESPACE : PROVIDERS_ROUTE_NAMESPACE,
      );
      expect(parsedRoute).not.toBeNull();
      if (parsedRoute) producedActions.add(parsedRoute.action);
    }

    for (const producerless of PRODUCERLESS_ACTIONS) {
      expect(producedActions.has(producerless)).toBe(false);
    }

    const unionedActions = [...new Set([...producedActions, ...PRODUCERLESS_ACTIONS])].sort();
    expect(unionedActions).toEqual(ACCEPTED_ACTIONS);
  });

  it("enforces exact 100-character bound for the maximum personal route and covers guild namespace", () => {
    const maxPersonalRoute: ProvidersPanelRoute = {
      action: "model-submit",
      locale: "zh-Hans",
      entryKind: "endpoint",
      entryKey: "2147483647",
      capability: "transcription",
      editingModelId: 2147483647,
      nonce: "nonce1234567",
    };

    const personalCustomId = buildProvidersRouteId(PERSONAL_PROVIDERS_ROUTE_NAMESPACE, maxPersonalRoute);
    expect(personalCustomId).toBe(
      "personal-providers:v1:model-submit:zh-Hans:endpoint:2147483647:transcription:2147483647:nonce1234567",
    );
    expect(personalCustomId.length).toBe(100);

    const guildCustomId = buildProvidersRouteId(PROVIDERS_ROUTE_NAMESPACE, maxPersonalRoute);
    expect(guildCustomId).toBe(
      "providers:v1:model-submit:zh-Hans:endpoint:2147483647:transcription:2147483647:nonce1234567",
    );
    expect(guildCustomId.length).toBe(91);

    const maxEnUsRoute: ProvidersPanelRoute = {
      ...maxPersonalRoute,
      locale: "en-US",
    };
    const enUsPersonalCustomId = buildProvidersRouteId(PERSONAL_PROVIDERS_ROUTE_NAMESPACE, maxEnUsRoute);
    const parsedPersonal = parseProvidersPanelRoute(parsed(enUsPersonalCustomId), PERSONAL_PROVIDERS_ROUTE_NAMESPACE);
    expect(parsedPersonal).toEqual(maxEnUsRoute);

    const enUsGuildCustomId = buildProvidersRouteId(PROVIDERS_ROUTE_NAMESPACE, maxEnUsRoute);
    const parsedGuild = parseProvidersPanelRoute(parsed(enUsGuildCustomId), PROVIDERS_ROUTE_NAMESPACE);
    expect(parsedGuild).toEqual(maxEnUsRoute);
  });

  it("rejects malformed, empty, negative, or invalid-enum route segments", () => {
    expect(parseProvidersPanelRoute({ namespace: "wrong", version: "v1", segments: ["select", "en-US"] })).toBeNull();
    expect(
      parseProvidersPanelRoute({ namespace: "providers", version: "v2", segments: ["select", "en-US"] }),
    ).toBeNull();

    expect(parseProvidersPanelRoute(parsed("providers:v1:select:invalid-locale"))).toBeNull();
    expect(parseProvidersPanelRoute(parsed("providers:v1:unknown-action:en-US"))).toBeNull();

    expect(parseProvidersPanelRoute(parsed("providers:v1:range:en-US"))).toBeNull();
    expect(parseProvidersPanelRoute(parsed("providers:v1:edit-provider-open:en-US:google"))).toBeNull();
    expect(parseProvidersPanelRoute(parsed("providers:v1:model-submit:en-US:provider:google:text:0"))).toBeNull();

    expect(parseProvidersPanelRoute(parsed("providers:v1:select:en-US:extra"))).toBeNull();
    expect(parseProvidersPanelRoute(parsed("providers:v1:image-open:en-US:0:unknown"))).toBeNull();
    expect(parseProvidersPanelRoute(parsed("providers:v1:range:en-US:1:extra"))).toBeNull();

    expect(parseProvidersPanelRoute(parsed("providers:v1:range:en-US:-1"))).toBeNull();
    expect(parseProvidersPanelRoute(parsed("providers:v1:edit-endpoint-open:en-US:-5"))).toBeNull();
    expect(parseProvidersPanelRoute(parsed("providers:v1:edit-endpoint-open:en-US:0"))).toBeNull();

    expect(parseProvidersPanelRoute(parsed("providers:v1:model-open:en-US:invalidkind:google"))).toBeNull();
    expect(parseProvidersPanelRoute(parsed("providers:v1:model-open:en-US:brave:brave"))).toBeNull();

    expect(
      parseProvidersPanelRoute(parsed("providers:v1:model-submit:en-US:provider:google:invalidcap:0:abcdefgh")),
    ).toBeNull();

    expect(parseProvidersPanelRoute(parsed("providers:v1:add-submit:en-US:short"))).toBeNull();
    expect(parseProvidersPanelRoute(parsed("providers:v1:add-submit:en-US:invalid!nonce#"))).toBeNull();
  });

  it("keeps personal interactions unrestricted and marked as personal writes", async () => {
    const calls: string[] = [];
    const customId = buildProvidersRouteId(PERSONAL_PROVIDERS_ROUTE_NAMESPACE, {
      action: "edit-provider-submit",
      locale: "en-US",
      provider: "google",
      nonce: "abcdefgh",
    });
    const personalScope: LoadedProviderPanelScope = {
      ...scope,
      scopeKind: "personal",
      ownerId: 77,
      routeNamespace: PERSONAL_PROVIDERS_ROUTE_NAMESPACE,
    };
    const interaction = {
      id: "interaction",
      customId,
      guildId: "123",
      user: { id: "456" },
      memberPermissions: { has: () => false },
      fields: {
        getTextInputValue: (id: string) => {
          if (id.startsWith("rotation-key")) throw new Error("Personal modal requested a rotation field");
          return "new-primary-key";
        },
      },
      isStringSelectMenu: () => false,
      isModalSubmit: () => true,
      isButton: () => false,
      deferUpdate: async () => calls.push("deferUpdate"),
      editReply: async () => calls.push("editReply"),
    };
    const route = createProvidersInteractionRoute(
      {
        resolveScope: async () => personalScope,
        operations: {
          ...providerPanelOperations,
          editServerProvider: async (input) => {
            calls.push(`write:${input.scopeKind}:${input.ownerId}:${input.rotationKey}`);
            return { status: "success", entryId: "provider:google", changed: ["api-key"] };
          },
        },
      },
      {
        namespace: PERSONAL_PROVIDERS_ROUTE_NAMESPACE,
        authorize: () => true,
        includeBrave: false,
        allowRotation: false,
      },
    );

    await route.execute({} as Client, interaction as never, parsed(customId));
    expect(calls).toEqual(["deferUpdate", "write:personal:77:", "editReply"]);
  });

  it("keeps the personal default picker in scope across range pages and saves the single trailing choice", async () => {
    const imageModels = imageChoices("personal", 91);
    const personalScope: LoadedProviderPanelScope = {
      scopeKind: "personal",
      ownerId: 77,
      state: null,
      routeNamespace: PERSONAL_PROVIDERS_ROUTE_NAMESPACE,
      data: { ...scope.data, imageModels },
    };
    const modals: RawModalPayload[] = [];
    const save = spyOn(imageModelRepo, "setDefault").mockResolvedValue(true);
    const invalidate = spyOn(userCache, "invalidateUserCache").mockImplementation(() => undefined);
    const route = createProvidersInteractionRoute(
      {
        resolveScope: async () => personalScope,
        showImageModelModal: async (_interaction, modal) => {
          modals.push(modal);
        },
        takeImageModel: () => "0",
      },
      {
        namespace: PERSONAL_PROVIDERS_ROUTE_NAMESPACE,
        authorize: () => true,
        includeBrave: false,
        allowRotation: false,
      },
    );
    const dispatch = async (customId: string, kind: "button" | "modal" = "button") => {
      const interaction = createRouteInteraction({ customId, kind, isManager: false });
      await route.execute({} as Client, interaction as never, parsed(customId));
      return interaction;
    };
    try {
      const first = await dispatch("personal-providers:v1:image-page:en-US:1:default");
      expect(JSON.stringify(first.edits)).toContain("personal-providers:v1:image-page:en-US:2:default");
      const last = await dispatch("personal-providers:v1:image-page:en-US:2:default");
      const openId = "personal-providers:v1:image-open:en-US:90:default";
      expect(JSON.stringify(last.edits)).toContain(openId);
      expect((await dispatch(openId)).calls).toHaveLength(0);
      const modal = modals[0];
      expect(validateRawModalLimits(modal).violations).toEqual([]);
      const radio = modal.components[0].component;
      expect(radio?.options?.map((option) => [option.value, option.default])).toEqual([
        ["auto", true],
        ["0", false],
      ]);
      expect(radio?.options?.[1].label).toContain("image-90");
      imageModels[0].isExplicitDefault = true;
      await dispatch(modal.custom_id, "modal");
      expect(save).not.toHaveBeenCalled();
      imageModels[0].isExplicitDefault = false;
      const submit = await dispatch(modal.custom_id, "modal");
      expect(submit.calls[0].method).toBe("deferUpdate");
      expect(save).toHaveBeenCalledWith(
        { kind: "personal", ownerId: 77 },
        { provider: "openrouter", modelId: 91 },
        expect.arrayContaining([{ provider: "openrouter", modelId: 1, enabled: true, isExplicitDefault: false }]),
      );
      expect(invalidate).toHaveBeenCalledWith(submit.user.id);
      expect(JSON.stringify(submit.edits)).toContain("personal-providers:v1:image-page:en-US:1:default");
    } finally {
      save.mockRestore();
      invalidate.mockRestore();
    }
  });

  it("rechecks server management permission and read status before opening or saving a default", async () => {
    const imageModels = imageChoices("server", 2);
    const server = { ...scope, data: { ...scope.data, imageModels } };
    const opens: RawModalPayload[] = [];
    const route = createProvidersInteractionRoute({
      resolveScope: async () => server,
      showImageModelModal: async (_interaction, modal) => {
        opens.push(modal);
      },
      takeImageModel: () => "1",
    });
    const save = spyOn(imageModelRepo, "setDefault").mockResolvedValue(true);
    const dispatch = async (customId: string, kind: "button" | "modal", isManager: boolean) => {
      const interaction = createRouteInteraction({ customId, kind, isManager });
      await route.execute({} as Client, interaction as never, parsed(customId));
    };
    try {
      const openId = "providers:v1:image-open:en-US:0:default";
      await dispatch(openId, "button", false);
      expect(opens).toHaveLength(0);
      await dispatch(openId, "button", true);
      await dispatch(opens[0].custom_id, "modal", false);
      server.data.readStatus = "stale";
      await dispatch(opens[0].custom_id, "modal", true);
      expect(save).not.toHaveBeenCalled();
    } finally {
      save.mockRestore();
    }
  });

  it("opens Edit Provider directly with the provider-scoped rotation count", async () => {
    const calls: string[] = [];
    const customId = buildProvidersRouteId(PROVIDERS_ROUTE_NAMESPACE, {
      action: "edit-provider-open",
      locale: "en-US",
      provider: "google",
      rotationKeyCount: 2,
    });
    const interaction = {
      customId,
      guildId: "123",
      user: { id: "456" },
      memberPermissions: { has: () => true },
      isStringSelectMenu: () => false,
      isModalSubmit: () => false,
      isButton: () => true,
      deferUpdate: async () => calls.push("deferUpdate"),
    };
    const route = createProvidersInteractionRoute({
      createNonce: () => "abcdefgh",
      showProviderEditModal: async (_interaction, _locale, provider, count) => {
        calls.push(`show:${provider}:${count}`);
      },
    });

    await route.execute({} as Client, interaction as never, parsed(customId));
    expect(calls).toEqual(["show:google:2"]);
  });

  it("resolves a fresh endpoint before opening Edit Endpoint without deferring", async () => {
    const calls: string[] = [];
    const endpointScope: LoadedProviderPanelScope = {
      ...scope,
      data: {
        ...scope.data,
        entries: [
          {
            id: "endpoint:73",
            kind: "endpoint",
            displayName: "juno",
            savedAt: null,
            connectionIds: [73],
            connectionDetails: [
              {
                connectionId: 73,
                endpointUrl: "https://models.example.com/v1",
                apiStyle: "openai-compatible",
                capability: "text",
                vramHandoff: null,
              },
            ],
            capabilities: [],
          },
        ],
      },
    };
    const customId = buildProvidersRouteId(PROVIDERS_ROUTE_NAMESPACE, {
      action: "edit-endpoint-open",
      locale: "en-US",
      connectionId: 73,
    });
    const interaction = {
      customId,
      guildId: "123",
      user: { id: "456" },
      memberPermissions: { has: () => true },
      isStringSelectMenu: () => false,
      isModalSubmit: () => false,
      isButton: () => true,
      deferUpdate: async () => calls.push("deferUpdate"),
    };
    const route = createProvidersInteractionRoute({
      createNonce: () => "abcdefgh",
      resolveScope: async () => {
        calls.push("load");
        return endpointScope;
      },
      showEndpointEditModal: async (_interaction, _locale, context) => {
        calls.push(`show:${context.label}:${context.endpointUrl}`);
      },
    });

    await route.execute({} as Client, interaction as never, parsed(customId));
    expect(calls).toEqual(["load", "show:juno:https://models.example.com/v1"]);
  });

  it("rechecks Manage Server before verifying an unowned key and keeps the entry private", async () => {
    const customId = buildProvidersRouteId(PROVIDERS_ROUTE_NAMESPACE, {
      action: "verify-submit",
      locale: "en-US",
      entryKind: "provider",
      entryKey: "google",
      nonce: "abcdefgh",
    });
    const input = "synthetic_unassigned_key";
    const verify = spyOn(ownership, "verifyProviderOwnership").mockResolvedValue(true);
    const route = createProvidersInteractionRoute({
      resolveScope: async () => ({
        ...scope,
        data: {
          ...scope.data,
          entries: scope.data.entries.map((entry) => ({
            ...entry,
            canVerifyOwnership: verify.mock.calls.length === 0,
          })),
        },
      }),
      recordAction: () => {},
    });
    try {
      for (const isManager of [false, true]) {
        const interaction = createRouteInteraction({
          customId,
          kind: "modal",
          isManager,
          fields: { "api-key_abcdefgh": input },
        });
        await route.execute({} as Client, interaction as never, parsed(customId));
        expect(JSON.stringify([interaction.edits, interaction.replies])).not.toContain(input);
        if (!isManager) {
          expect(verify).not.toHaveBeenCalled();
          expect(interaction.replies).toHaveLength(1);
        } else {
          expect(verify).toHaveBeenCalledWith(interaction.guildId, interaction.user.id, "provider:google", input);
          expect(JSON.stringify(interaction.edits)).toContain(
            localizedCopy("en-US", "commands.providers.verified_title"),
          );
        }
      }
    } finally {
      verify.mockRestore();
    }
  });

  it("reauthorizes, writes, and reloads after Edit Provider submit", async () => {
    const calls: string[] = [];
    const customId = buildProvidersRouteId(PROVIDERS_ROUTE_NAMESPACE, {
      action: "edit-provider-submit",
      locale: "en-US",
      provider: "google",
      nonce: "abcdefgh",
    });
    const interaction = {
      id: "interaction",
      customId,
      guildId: "123",
      user: { id: "456" },
      memberPermissions: { has: () => true },
      fields: {
        getTextInputValue: (id: string) => (id.startsWith("rotation-key") ? "new-rotation-key" : "new-primary-key"),
      },
      isStringSelectMenu: () => false,
      isModalSubmit: () => true,
      isButton: () => false,
      deferUpdate: async () => calls.push("deferUpdate"),
      editReply: async () => calls.push("editReply"),
    };
    const route = createProvidersInteractionRoute({
      takeDeleteRotation: () => "keep",
      resolveScope: async (_interaction, forceRefresh) => {
        calls.push(forceRefresh ? "reload" : "load");
        return scope;
      },
      operations: {
        ...providerPanelOperations,
        editServerProvider: async (input) => {
          calls.push(`write:${input.provider}:${input.deleteRotationKeys}`);
          return { status: "success", entryId: "provider:google", changed: ["api-key", "rotation-key"] };
        },
      },
    });

    await route.execute({} as Client, interaction as never, parsed(customId));
    expect(calls).toEqual(["deferUpdate", "reload", "write:google:false", "reload", "editReply"]);
  });

  it("reauthorizes and re-resolves the target after destructive confirmation", async () => {
    const calls: string[] = [];
    const customId = buildProvidersRouteId(PROVIDERS_ROUTE_NAMESPACE, {
      action: "remove-confirm",
      locale: "en-US",
      entryKind: "provider",
      entryKey: "google",
    });
    const interaction = {
      customId,
      guildId: "123",
      user: { id: "456" },
      memberPermissions: { has: () => true },
      isStringSelectMenu: () => false,
      isModalSubmit: () => false,
      isButton: () => true,
      deferUpdate: async () => calls.push("deferUpdate"),
      editReply: async () => calls.push("editReply"),
    };
    const route = createProvidersInteractionRoute({
      resolveScope: async (_interaction, forceRefresh) => {
        calls.push(forceRefresh ? "reload" : "load");
        return scope;
      },
      operations: {
        ...providerPanelOperations,
        removeServerProviderEntry: async (input) => {
          calls.push(`write:${input.entry.id}`);
          return { status: "success", entryId: input.entry.id, displayName: input.entry.displayName };
        },
      },
    });

    await route.execute({} as Client, interaction as never, parsed(customId));
    expect(calls).toEqual(["deferUpdate", "reload", "write:provider:google", "reload", "editReply"]);
  });

  it("opens Add New Provider as the select acknowledgement without deferring", async () => {
    const calls: string[] = [];
    const interaction = {
      customId: buildProvidersRouteId(PROVIDERS_ROUTE_NAMESPACE, { action: "select", locale: "en-US" }),
      guildId: "123",
      user: { id: "456" },
      memberPermissions: { has: () => true },
      values: ["action:add-provider"],
      isStringSelectMenu: () => true,
      isModalSubmit: () => false,
      isButton: () => false,
      deferUpdate: async () => calls.push("deferUpdate"),
      editReply: async () => calls.push("editReply"),
    };
    const route = createProvidersInteractionRoute({
      createNonce: () => "abcdefgh",
      showAddProviderModal: async () => {
        calls.push("showModal");
      },
      resolveScope: async () => {
        calls.push("load");
        return scope;
      },
    });

    await route.execute({} as Client, interaction as never, parsed(interaction.customId));
    expect(calls).toEqual(["showModal"]);
  });

  it("reauthorizes and auto-repaints after an Add Provider modal write", async () => {
    const calls: string[] = [];
    const customId = buildProvidersRouteId(PROVIDERS_ROUTE_NAMESPACE, {
      action: "add-submit",
      locale: "en-US",
      nonce: "abcdefgh",
    });
    const interaction = {
      id: "interaction",
      customId,
      guildId: "123",
      user: { id: "456" },
      memberPermissions: { has: () => true },
      fields: { getTextInputValue: () => "valid-api-key" },
      isStringSelectMenu: () => false,
      isModalSubmit: () => true,
      isButton: () => false,
      deferUpdate: async () => calls.push("deferUpdate"),
      editReply: async () => calls.push("editReply"),
    };
    const route = createProvidersInteractionRoute({
      takeProvider: () => "google",
      resolveScope: async (_interaction, forceRefresh) => {
        calls.push(forceRefresh ? "reload" : "load");
        return scope;
      },
      operations: {
        ...providerPanelOperations,
        addServerProvider: async () => {
          calls.push("write");
          return {
            status: "success",
            entryId: "provider:google",
            displayName: "Google Gemini",
            modelName: "model-one",
            updated: false,
          };
        },
        addCustomEndpointConnection: async () => ({
          status: "write-failed",
        }),
      },
    });

    await route.execute({} as Client, interaction as never, parsed(customId));
    expect(calls).toEqual(["deferUpdate", "load", "write", "reload", "editReply"]);
  });

  it("opens Add New Custom Endpoint directly without deferring", async () => {
    const calls: string[] = [];
    const customId = buildProvidersRouteId(PROVIDERS_ROUTE_NAMESPACE, { action: "select", locale: "en-US" });
    const interaction = {
      customId,
      guildId: "123",
      user: { id: "456" },
      memberPermissions: { has: () => true },
      values: ["action:add-endpoint"],
      isStringSelectMenu: () => true,
      isModalSubmit: () => false,
      isButton: () => false,
      deferUpdate: async () => calls.push("deferUpdate"),
      editReply: async () => calls.push("editReply"),
    };
    const route = createProvidersInteractionRoute({
      createNonce: () => "abcdefgh",
      showAddEndpointModal: async (_interaction, _locale, nonce) => {
        calls.push(`show:${nonce}`);
      },
    });

    await route.execute({} as Client, interaction as never, parsed(customId));
    expect(calls).toEqual(["show:abcdefgh"]);
  });

  it("opens a selected model modal as the interaction acknowledgement", async () => {
    const calls: string[] = [];
    const customId = buildProvidersRouteId(PROVIDERS_ROUTE_NAMESPACE, {
      action: "model-select",
      locale: "en-US",
      entryKind: "provider",
      entryKey: "google",
    });
    const interaction = {
      customId,
      guildId: "123",
      user: { id: "456" },
      memberPermissions: { has: () => true },
      values: ["edit:text:91"],
      isStringSelectMenu: () => true,
      isModalSubmit: () => false,
      isButton: () => false,
      deferUpdate: async () => calls.push("deferUpdate"),
    };
    let openedWith: unknown;
    const route = createProvidersInteractionRoute({
      createNonce: () => "abcdefgh",
      showModelModal: async (_interaction, _locale, _kind, _key, capability, modelId, _nonce, defaults) => {
        openedWith = defaults;
        calls.push(`show:${capability}:${modelId}`);
      },
      resolveScope: async () => {
        calls.push("load");
        return scope;
      },
    });

    await route.execute({} as Client, interaction as never, parsed(customId));

    expect(calls).toEqual(["load", "show:text:91"]);
    expect(openedWith).toEqual({
      codeName: "google/gemini-example",
      text: {
        numCtx: 4096,
        hasTools: true,
        seesImages: false,
        supportsStructOutput: false,
        strictRoleAlternation: false,
        supportsPrefixCompletion: false,
        supportsAssistantPrefill: false,
        verbatimToolCalling: false,
      },
    });
  });

  it("reloads scope before and after a model submit", async () => {
    const calls: string[] = [];
    const customId = buildProvidersRouteId(PROVIDERS_ROUTE_NAMESPACE, {
      action: "model-submit",
      locale: "en-US",
      entryKind: "provider",
      entryKey: "google",
      capability: "text",
      editingModelId: null,
      nonce: "abcdefgh",
    });
    const interaction = {
      id: "interaction",
      customId,
      guildId: "123",
      user: { id: "456" },
      memberPermissions: { has: () => true },
      fields: {
        getTextInputValue: (id: string) => (id.startsWith("code-name") ? "google/new-model" : "8192"),
      },
      isStringSelectMenu: () => false,
      isModalSubmit: () => true,
      isButton: () => false,
      deferUpdate: async () => calls.push("deferUpdate"),
      editReply: async () => calls.push("editReply"),
    };
    const route = createProvidersInteractionRoute({
      takeModelFlags: () => ["tools", "structured"],
      takeWorkflow: () => undefined,
      resolveScope: async (_interaction, forceRefresh) => {
        calls.push(forceRefresh ? "reload" : "load");
        return scope;
      },
      operations: {
        ...providerPanelOperations,
        addServerProvider: async () => ({ status: "write-failed" }),
        addCustomEndpointConnection: async () => ({ status: "write-failed" }),
        saveProviderModel: async (input) => {
          calls.push(`write:${input.codeName}:${input.hasTools}:${input.supportsStructOutput}`);
          return {
            status: "success",
            entryId: "provider:google",
            codeName: input.codeName,
          };
        },
      },
    });

    await route.execute({} as Client, interaction as never, parsed(customId));
    expect(calls).toEqual(["deferUpdate", "reload", "write:google/new-model:true:true", "reload", "editReply"]);
  });

  it("shows the provider's refusal when model registration cannot be priced", async () => {
    const denied = new ProviderRequestDeniedError(undefined, () => ({
      titleKey: "commands.providers.model_save_failed",
      description: localizedCopy("en-US", "commands.providers.model_unsupported"),
    }));
    const customId = buildProvidersRouteId(PROVIDERS_ROUTE_NAMESPACE, {
      action: "model-submit",
      locale: "en-US",
      entryKind: "provider",
      entryKey: "google",
      capability: "text",
      editingModelId: null,
      nonce: "abcdefgh",
    });
    const interaction = createRouteInteraction({
      kind: "modal",
      customId,
      fields: { [buildProviderModelModalFieldId("code-name", "abcdefgh")]: "example/model" },
    });
    const route = createProvidersInteractionRoute({
      resolveScope: async () => scope,
      takeModelFlags: () => [],
      operations: {
        ...providerPanelOperations,
        saveProviderModel: async () => ({ status: "provider-denied", denied }),
      },
    });
    await route.execute({} as Client, interaction as never, parsed(customId));

    expect(interaction.calls[0].method).toBe("deferUpdate");
    expect(JSON.stringify(interaction.edits)).toContain(localizedCopy("en-US", "commands.providers.model_unsupported"));
    expect(JSON.stringify(interaction.edits)).not.toContain(localizedCopy("en-US", "commands.providers.model_invalid"));
  });

  it("carries stored image capabilities into the edit modal it opens as the acknowledgement", async () => {
    const calls: string[] = [];
    const customId = buildProvidersRouteId(PROVIDERS_ROUTE_NAMESPACE, {
      action: "model-select",
      locale: "en-US",
      entryKind: "endpoint",
      entryKey: "73",
    });
    const interaction = {
      customId,
      guildId: "123",
      user: { id: "456" },
      memberPermissions: { has: () => true },
      values: ["edit:image:42"],
      isStringSelectMenu: () => true,
      isModalSubmit: () => false,
      isButton: () => false,
      deferUpdate: async () => calls.push("deferUpdate"),
    };
    let openedWith: unknown;
    const route = createProvidersInteractionRoute({
      createNonce: () => "abcdefgh",
      showModelModal: async (_interaction, _locale, _kind, _key, capability, modelId, _nonce, defaults) => {
        openedWith = defaults;
        calls.push(`show:${capability}:${modelId}`);
      },
      resolveScope: async () => ({
        ...scope,
        data: {
          ...scope.data,
          entries: [
            {
              id: "endpoint:73",
              kind: "endpoint" as const,
              displayName: "juno",
              savedAt: null,
              connectionIds: [73],
              connectionDetails: [
                {
                  connectionId: 73,
                  endpointUrl: "https://comfy.example.com",
                  apiStyle: "comfyui" as const,
                  capability: "image" as const,
                  vramHandoff: null,
                },
              ],
              capabilities: [
                {
                  capability: "image" as const,
                  availability: "available" as const,
                  apiStyle: "comfyui" as const,
                  models: [
                    {
                      id: 42,
                      codeName: "anima-v1",
                      isWorkspaceActive: true,
                      isWorkspaceFallback: false,
                      isProviderFallback: false,
                      isCustomRegistration: true,
                      imageSettings: { txt2img: true, img2img: false, inpaint: true, negative_prompt: false },
                    },
                  ],
                },
              ],
            },
          ],
        },
      }),
    });

    await route.execute({} as Client, interaction as never, parsed(customId));

    expect(calls).toEqual(["show:image:42"]);
    expect(openedWith).toEqual({
      apiStyle: "comfyui",
      codeName: "anima-v1",
      text: undefined,
      decision: undefined,
      image: {
        supports: { txt2img: true, img2img: false, inpaint: true, negative_prompt: false },
        allowInpaint: true,
      },
    });
  });

  it("restores and submits each custom image model's purpose and request format in both provider panels", async () => {
    for (const namespace of [PROVIDERS_ROUTE_NAMESPACE, PERSONAL_PROVIDERS_ROUTE_NAMESPACE] as const) {
      const customId = buildProvidersRouteId(namespace, {
        action: "model-submit",
        locale: "en-US",
        entryKind: "endpoint",
        entryKey: "73",
        capability: "image",
        editingModelId: 42,
        nonce: "abcdefgh",
      });
      const model = {
        id: 42,
        codeName: "arbitrary-image-model",
        isWorkspaceActive: true,
        isWorkspaceFallback: false,
        isProviderFallback: false,
        isCustomRegistration: true,
        imageRequestFormat: "chat-completions" as const,
        imagePurpose: "Scenes",
      };
      const loadedScope: LoadedProviderPanelScope = {
        ...scope,
        scopeKind: namespace === PROVIDERS_ROUTE_NAMESPACE ? "server" : "personal",
        routeNamespace: namespace,
        ownerId: 77,
        data: {
          ...scope.data,
          entries: [
            {
              id: "endpoint:73",
              kind: "endpoint",
              displayName: "juno",
              savedAt: null,
              connectionIds: [73],
              connectionDetails: [
                {
                  connectionId: 73,
                  endpointUrl: "https://engine.example.com/v1",
                  apiStyle: "openai-compatible",
                  capability: "image",
                  vramHandoff: null,
                },
              ],
              capabilities: [
                { capability: "image", availability: "available", apiStyle: "openai-compatible", models: [model] },
              ],
            },
          ],
        },
      };
      let submitted: string | undefined;
      let submittedPurpose: string | undefined;
      let defaults: Parameters<typeof buildProviderModelModal>[6];
      const route = createProvidersInteractionRoute(
        {
          resolveScope: async () => loadedScope,
          takeImageRequestFormat: () => "chat-completions",
          takeImageSupports: () => ["txt2img"],
          showModelModal: async (_interaction, _locale, _kind, _key, _capability, _id, _nonce, input) => {
            defaults = input;
          },
          operations: {
            ...providerPanelOperations,
            saveProviderModel: async (input) => {
              submitted = input.imageRequestFormat;
              submittedPurpose = input.imagePurpose;
              return { status: "success", entryId: input.entryId, codeName: input.codeName };
            },
          },
        },
        { namespace, authorize: () => true, includeBrave: false, allowRotation: false },
      );
      const openId = buildProvidersRouteId(namespace, {
        action: "model-select",
        locale: "en-US",
        entryKind: "endpoint",
        entryKey: "73",
      });
      const open = createRouteInteraction({ customId: openId, kind: "string-select", values: ["edit:image:42"] });
      await route.execute({} as Client, open as never, parsed(openId));
      expect(defaults?.image?.requestFormat).toBe("chat-completions");
      expect(defaults?.imagePurpose).toBe(model.imagePurpose);
      const submit = createRouteInteraction({
        customId,
        kind: "modal",
        fields: { "code-name_abcdefgh": model.codeName, "image-purpose_abcdefgh": "Portraits" },
      });
      await route.execute({} as Client, submit as never, parsed(customId));
      expect(submitted).toBe("chat-completions");
      expect(submittedPurpose).toBe("Portraits");
      expect(submit.calls[0]?.method).toBe("deferUpdate");
    }
  });

  it("passes submitted image capability values through to the model write", async () => {
    const calls: string[] = [];
    const customId = buildProvidersRouteId(PROVIDERS_ROUTE_NAMESPACE, {
      action: "model-submit",
      locale: "en-US",
      entryKind: "endpoint",
      entryKey: "73",
      capability: "image",
      editingModelId: null,
      nonce: "abcdefgh",
    });
    const interaction = {
      id: "interaction",
      customId,
      guildId: "123",
      user: { id: "456" },
      memberPermissions: { has: () => true },
      fields: { getTextInputValue: () => "flux" },
      isStringSelectMenu: () => false,
      isModalSubmit: () => true,
      isButton: () => false,
      deferUpdate: async () => calls.push("deferUpdate"),
      editReply: async () => calls.push("editReply"),
    };
    const route = createProvidersInteractionRoute({
      takeModelFlags: () => [],
      takeImageSupports: () => ["txt2img", "inpaint"],
      takeWorkflow: () => undefined,
      resolveScope: async () => ({
        ...scope,
        data: {
          ...scope.data,
          entries: [
            {
              id: "endpoint:73",
              kind: "endpoint" as const,
              displayName: "juno",
              savedAt: null,
              connectionIds: [73],
              connectionDetails: [
                {
                  connectionId: 73,
                  endpointUrl: "https://comfy.example.com",
                  apiStyle: "comfyui" as const,
                  capability: "image" as const,
                  vramHandoff: null,
                },
              ],
              capabilities: [],
            },
          ],
        },
      }),
      operations: {
        ...providerPanelOperations,
        addServerProvider: async () => ({ status: "write-failed" }),
        addCustomEndpointConnection: async () => ({ status: "write-failed" }),
        saveProviderModel: async (input) => {
          calls.push(`write:${input.imageSupportValues?.join("+")}`);
          return { status: "success", entryId: "endpoint:73", codeName: input.codeName };
        },
      },
    });

    await route.execute({} as Client, interaction as never, parsed(customId));

    expect(calls).toContain("write:txt2img+inpaint");
  });

  it("acknowledges selection before loading and performs no write", async () => {
    const calls: string[] = [];
    const customId = buildProvidersRouteId(PROVIDERS_ROUTE_NAMESPACE, { action: "select", locale: "en-US" });
    const interaction = {
      customId,
      guildId: "123",
      user: { id: "456" },
      memberPermissions: { has: () => true },
      values: ["provider:google"],
      isStringSelectMenu: () => true,
      isButton: () => false,
      deferUpdate: async () => calls.push("deferUpdate"),
      editReply: async () => calls.push("editReply"),
    };
    const route = createProvidersInteractionRoute({
      resolveScope: async () => {
        calls.push("load");
        return scope;
      },
    });

    await route.execute({} as Client, interaction as never, parsed(interaction.customId));
    expect(calls).toEqual(["deferUpdate", "load", "editReply"]);
  });

  it("keeps a stored compatibility flag the provider never offered instead of clearing it", async () => {
    const written: Array<Record<string, unknown>> = [];
    const editedScope: LoadedProviderPanelScope = {
      ...scope,
      data: {
        ...scope.data,
        entries: [
          {
            id: "provider:openrouter",
            kind: "provider" as const,
            provider: "openrouter",
            displayName: "OpenRouter",
            savedAt: null,
            rotationKeyCount: 0,
            capabilities: [
              {
                capability: "text" as const,
                availability: "available" as const,
                models: [
                  {
                    id: 91,
                    codeName: "anthropic/claude-example",
                    isWorkspaceActive: true,
                    isWorkspaceFallback: false,
                    isProviderFallback: false,
                    isCustomRegistration: true,
                    textSettings: {
                      numCtx: null,
                      hasTools: true,
                      seesImages: false,
                      supportsStructOutput: false,
                      strictRoleAlternation: true,
                      supportsPrefixCompletion: true,
                      supportsAssistantPrefill: false,
                      verbatimToolCalling: false,
                    },
                  },
                ],
              },
            ],
          },
        ],
        initialEntryId: "provider:openrouter",
      },
    };
    const customId = buildProvidersRouteId(PROVIDERS_ROUTE_NAMESPACE, {
      action: "model-submit",
      locale: "en-US",
      entryKind: "provider",
      entryKey: "openrouter",
      capability: "text",
      editingModelId: 91,
      nonce: "abcdefgh",
    });
    const interaction = {
      id: "interaction",
      customId,
      guildId: "123",
      user: { id: "456" },
      memberPermissions: { has: () => true },
      fields: { getTextInputValue: () => "anthropic/claude-example" },
      isStringSelectMenu: () => false,
      isModalSubmit: () => true,
      isButton: () => false,
      deferUpdate: async () => undefined,
      editReply: async () => undefined,
    };
    const route = createProvidersInteractionRoute({
      takeModelFlags: () => ["tools"],
      takeCompatFlags: () => undefined,
      takeWorkflow: () => undefined,
      resolveScope: async () => editedScope,
      operations: {
        ...providerPanelOperations,
        saveProviderModel: async (input) => {
          written.push(input as unknown as Record<string, unknown>);
          return { status: "success", entryId: "provider:openrouter", codeName: input.codeName };
        },
      },
    });

    await route.execute({} as Client, interaction as never, parsed(customId));

    expect(written[0]?.hasTools).toBe(true);
    expect(written[0]?.strictRoleAlternation).toBe(true);
    expect(written[0]?.supportsPrefixCompletion).toBe(true);
  });

  it("writes an offered compatibility flag exactly as the group was submitted", async () => {
    const written: Array<Record<string, unknown>> = [];
    const customId = buildProvidersRouteId(PROVIDERS_ROUTE_NAMESPACE, {
      action: "model-submit",
      locale: "en-US",
      entryKind: "endpoint",
      entryKey: "73",
      capability: "text",
      editingModelId: null,
      nonce: "abcdefgh",
    });
    const interaction = {
      id: "interaction",
      customId,
      guildId: "123",
      user: { id: "456" },
      memberPermissions: { has: () => true },
      fields: { getTextInputValue: (id: string) => (id.startsWith("code-name") ? "llama-3" : "") },
      isStringSelectMenu: () => false,
      isModalSubmit: () => true,
      isButton: () => false,
      deferUpdate: async () => undefined,
      editReply: async () => undefined,
    };
    const route = createProvidersInteractionRoute({
      takeModelFlags: () => [],
      takeTextRequestFormat: (_id, nonce) => (nonce === "abcdefgh" ? "responses" : undefined),
      takeCompatFlags: () => ["strict-roles"],
      takeWorkflow: () => undefined,
      resolveScope: async () => ({
        ...scope,
        data: {
          ...scope.data,
          entries: [
            {
              id: "endpoint:73",
              kind: "endpoint" as const,
              displayName: "juno",
              savedAt: null,
              connectionIds: [73],
              connectionDetails: [
                {
                  connectionId: 73,
                  endpointUrl: "https://models.example.com/v1",
                  apiStyle: "openai-compatible" as const,
                  capability: "text" as const,
                  vramHandoff: null,
                },
              ],
              capabilities: [{ capability: "text" as const, availability: "available" as const, models: [] }],
            },
          ],
          initialEntryId: "endpoint:73",
        },
      }),
      operations: {
        ...providerPanelOperations,
        saveProviderModel: async (input) => {
          written.push(input as unknown as Record<string, unknown>);
          return { status: "success", entryId: "endpoint:73", codeName: input.codeName };
        },
      },
    });

    await route.execute({} as Client, interaction as never, parsed(customId));

    expect(written[0]?.textRequestFormat).toBe("responses");
    expect(written[0]?.strictRoleAlternation).toBe(true);
    expect(written[0]?.supportsPrefixCompletion).toBe(false);
  });

  it("prefills the speech modal from the stored endpoint settings it opens with", async () => {
    const calls: string[] = [];
    let openedWith: unknown;
    const customId = buildProvidersRouteId(PROVIDERS_ROUTE_NAMESPACE, {
      action: "model-select",
      locale: "en-US",
      entryKind: "endpoint",
      entryKey: "73",
    });
    const interaction = {
      customId,
      guildId: "123",
      user: { id: "456" },
      memberPermissions: { has: () => true },
      values: ["edit:speech:12"],
      isStringSelectMenu: () => true,
      isModalSubmit: () => false,
      isButton: () => false,
      deferUpdate: async () => calls.push("deferUpdate"),
    };
    const route = createProvidersInteractionRoute({
      createNonce: () => "abcdefgh",
      showModelModal: async (_interaction, _locale, _kind, _key, capability, modelId, _nonce, defaults) => {
        openedWith = defaults;
        calls.push(`show:${capability}:${modelId}`);
      },
      resolveScope: async () => ({
        ...scope,
        data: {
          ...scope.data,
          entries: [
            {
              id: "endpoint:73",
              kind: "endpoint" as const,
              displayName: "chatterbox",
              savedAt: null,
              connectionIds: [73],
              connectionDetails: [
                {
                  connectionId: 73,
                  endpointUrl: "https://tts.example.com",
                  apiStyle: "tts-clone" as const,
                  capability: "speech" as const,
                  vramHandoff: null,
                },
              ],
              capabilities: [
                {
                  capability: "speech" as const,
                  availability: "available" as const,
                  apiStyle: "tts-clone" as const,
                  models: [
                    {
                      id: 12,
                      codeName: "chatterbox-v1",
                      isWorkspaceActive: true,
                      isWorkspaceFallback: false,
                      isProviderFallback: false,
                      isCustomRegistration: true,
                      speechSettings: {
                        voiceMode: "auto" as const,
                        scriptMarkup: "emoji" as const,
                        supportsInstruct: true,
                      },
                    },
                  ],
                },
              ],
            },
          ],
          initialEntryId: "endpoint:73",
        },
      }),
    });

    await route.execute({} as Client, interaction as never, parsed(customId));

    expect(calls).toEqual(["show:speech:12"]);
    expect(openedWith).toMatchObject({
      codeName: "chatterbox-v1",
      speech: {
        settings: { voiceMode: "auto", scriptMarkup: "emoji", supportsInstruct: true },
      },
    });
  });

  it("explains a built-in OpenRouter speech mode conflict and rejects unsupported clone markup", async () => {
    const modal = buildProviderModelModal("en-US", "provider", "openrouter", "speech", null, "abcdefgh");
    const entry: ProviderPanelEntry = {
      id: "provider:openrouter",
      kind: "provider",
      provider: "openrouter",
      displayName: "OpenRouter",
      savedAt: null,
      rotationKeyCount: 0,
      capabilities: [{ capability: "speech", availability: "available", models: [] }],
    };
    for (const markup of ["plain", "paired-tags", "emoji", "unknown"]) {
      const interaction = createRouteInteraction({
        customId: modal.custom_id,
        kind: "modal",
        fields: { [buildProviderModelModalFieldId("code-name", "abcdefgh")]: "qwen/qwen-audio-3.1-tts-next" },
      });
      const route = createProvidersInteractionRoute({
        resolveScope: async () => ({ ...scope, data: { ...scope.data, entries: [entry], initialEntryId: entry.id } }),
        takeVoiceMode: (_id, _nonce, hosted) => (hosted ? "clone" : undefined),
        takeScriptMarkup: (_id, _nonce, hosted) => (hosted ? markup : undefined),
      });
      await route.execute({} as Client, interaction as never, parsed(modal.custom_id));
      expect(interaction.calls[0].method).toBe("deferUpdate");
      expect(JSON.stringify(interaction.edits)).toMatch(
        markup === "unknown"
          ? localizedProse("en-US", "commands.providers.model_invalid")
          : localizedProse("en-US", "commands.providers.speech_mode_mismatch", {
              mode: localizedCopy("en-US", "commands.providers.speech_modes.design"),
            }),
      );
    }
  });

  it("carries the speech modal's stored behavior fields into the model write", async () => {
    const calls: string[] = [];
    let written: Record<string, unknown> | undefined;
    const customId = buildProvidersRouteId(PROVIDERS_ROUTE_NAMESPACE, {
      action: "model-submit",
      locale: "en-US",
      entryKind: "endpoint",
      entryKey: "73",
      capability: "speech",
      editingModelId: null,
      nonce: "abcdefgh",
    });
    const interaction = {
      id: "interaction",
      customId,
      guildId: "123",
      user: { id: "456" },
      memberPermissions: { has: () => true },
      fields: { getTextInputValue: () => "chatterbox-v1" },
      isStringSelectMenu: () => false,
      isModalSubmit: () => true,
      isButton: () => false,
      deferUpdate: async () => calls.push("deferUpdate"),
      editReply: async () => calls.push("editReply"),
    };
    const route = createProvidersInteractionRoute({
      takeModelFlags: () => [],
      takeWorkflow: () => undefined,
      takeVoiceMode: () => "voice-design",
      takeScriptMarkup: () => "emoji",
      takeSupportsInstruct: () => [],
      resolveScope: async () => ({
        ...scope,
        data: {
          ...scope.data,
          entries: [
            {
              id: "endpoint:73",
              kind: "endpoint" as const,
              displayName: "chatterbox",
              savedAt: null,
              connectionIds: [73],
              connectionDetails: [
                {
                  connectionId: 73,
                  endpointUrl: "https://tts.example.com",
                  apiStyle: "tts-clone" as const,
                  capability: "speech" as const,
                  vramHandoff: null,
                },
              ],
              capabilities: [
                {
                  capability: "speech" as const,
                  availability: "available" as const,
                  apiStyle: "tts-clone" as const,
                  models: [],
                },
              ],
            },
          ],
          initialEntryId: "endpoint:73",
        },
      }),
      operations: {
        ...providerPanelOperations,
        saveProviderModel: async (input) => {
          written = input as unknown as Record<string, unknown>;
          calls.push("write");
          return { status: "success", entryId: "endpoint:73", codeName: input.codeName };
        },
      },
    });

    await route.execute({} as Client, interaction as never, parsed(customId));

    expect(calls).toEqual(["deferUpdate", "write", "editReply"]);
    expect(written?.speechVoiceMode).toBe("voice-design");
    expect(written?.speechScriptMarkup).toBe("emoji");
    expect(written?.speechInstructValues).toEqual([]);
  });

  it("refuses a stale add option for a capability the entry no longer exposes", async () => {
    const calls: string[] = [];
    const customId = buildProvidersRouteId(PROVIDERS_ROUTE_NAMESPACE, {
      action: "model-select",
      locale: "en-US",
      entryKind: "endpoint",
      entryKey: "73",
    });
    const replies: unknown[] = [];
    const interaction = {
      customId,
      guildId: "123",
      user: { id: "456" },
      memberPermissions: { has: () => true },
      values: ["add:speech"],
      isStringSelectMenu: () => true,
      isModalSubmit: () => false,
      isButton: () => false,
      deferUpdate: async () => calls.push("deferUpdate"),
      reply: async (payload: unknown) => {
        calls.push("reply");
        replies.push(payload);
      },
    };
    const route = createProvidersInteractionRoute({
      createNonce: () => "abcdefgh",
      showModelModal: async () => {
        calls.push("show");
      },
      resolveScope: async () => ({
        ...scope,
        data: {
          ...scope.data,
          entries: [
            {
              id: "endpoint:73",
              kind: "endpoint" as const,
              displayName: "juno",
              savedAt: null,
              connectionIds: [73],
              connectionDetails: [
                {
                  connectionId: 73,
                  endpointUrl: "https://models.example.com/v1",
                  apiStyle: "openai-compatible" as const,
                  capability: "text" as const,
                  vramHandoff: null,
                },
              ],
              capabilities: [
                { capability: "text" as const, availability: "available" as const, models: [] },
                { capability: "speech" as const, availability: "unavailable" as const, models: [] },
              ],
            },
          ],
          initialEntryId: "endpoint:73",
        },
      }),
    });

    await route.execute({} as Client, interaction as never, parsed(customId));

    expect(calls).toEqual(["reply"]);
    expect(JSON.stringify(replies[0])).toContain(localizer("en-US", "commands.providers.unavailable"));
  });

  it("pages model ranges on the entry page itself without writing or changing provider", async () => {
    const calls: string[] = [];
    const pagedScope: LoadedProviderPanelScope = {
      state: {} as TomoriState,
      data: {
        readStatus: "fresh",
        entries: [
          {
            id: "provider:google",
            kind: "provider" as const,
            provider: "google",
            displayName: "Google",
            savedAt: null,
            rotationKeyCount: 0,
            capabilities: [
              {
                capability: "text" as const,
                availability: "available" as const,
                models: Array.from({ length: 20 }, (_, index) => ({
                  id: index + 1,
                  codeName: `custom/model-${index + 1}`,
                  isWorkspaceActive: false,
                  isWorkspaceFallback: false,
                  isProviderFallback: false,
                  isCustomRegistration: true,
                })),
              },
            ],
          },
        ],
        initialEntryId: "provider:google",
      },
    };
    const payloads: unknown[] = [];
    const customId = buildProvidersRouteId(PROVIDERS_ROUTE_NAMESPACE, {
      action: "model-range",
      locale: "en-US",
      entryKind: "provider",
      entryKey: "google",
      rangeIndex: 1,
    });
    const interaction = {
      customId,
      guildId: "123",
      user: { id: "456" },
      memberPermissions: { has: () => true },
      isStringSelectMenu: () => false,
      isModalSubmit: () => false,
      isButton: () => true,
      deferUpdate: async () => calls.push("deferUpdate"),
      editReply: async (payload: unknown) => {
        calls.push("editReply");
        payloads.push(payload);
      },
    };
    const route = createProvidersInteractionRoute({
      resolveScope: async () => {
        calls.push("load");
        return pagedScope;
      },
      operations: new Proxy({} as never, {
        get: (_target, property) => () => {
          throw new Error(`Model range navigation called ${String(property)}`);
        },
      }),
    });

    await route.execute({} as Client, interaction as never, parsed(customId));
    const rendered = JSON.stringify(payloads[0]);

    expect(calls).toEqual(["deferUpdate", "load", "editReply"]);
    expect(rendered).toContain('"value":"provider:google"');
    expect(rendered).toContain('"default":true');
    expect(rendered).toContain("edit:text:20");
    expect(rendered).not.toContain('edit:text:1"');
    expect(rendered).toContain(localizer("en-US", "commands.providers.remove_provider"));
  });

  it("routes oversized collections through the shared in-place row", async () => {
    const entries = Array.from({ length: 24 }, (_, index) => ({
      id: `provider:p${index}`,
      kind: "provider" as const,
      provider: `p${index}`,
      displayName: `Provider ${index}`,
      savedAt: null,
      rotationKeyCount: 0,
      capabilities: [],
    }));
    const oversizedScope: LoadedProviderPanelScope = {
      state: {} as TomoriState,
      data: { readStatus: "fresh", entries, initialEntryId: entries[0]?.id ?? null },
    };
    const payloads: unknown[] = [];
    const interaction = (customId: string) => ({
      customId,
      guildId: "123",
      user: { id: "456" },
      memberPermissions: { has: () => true },
      isStringSelectMenu: () => false,
      isModalSubmit: () => false,
      isButton: () => true,
      deferUpdate: async () => undefined,
      editReply: async (payload: unknown) => payloads.push(payload),
    });
    const route = createProvidersInteractionRoute({ resolveScope: async () => oversizedScope });
    const openId = buildProvidersRouteId(PROVIDERS_ROUTE_NAMESPACE, { action: "range-open", locale: "en-US" });
    const selectId = buildProvidersRouteId(PROVIDERS_ROUTE_NAMESPACE, {
      action: "range",
      locale: "en-US",
      rangeIndex: 1,
    });
    const pageId = buildProvidersRouteId(PROVIDERS_ROUTE_NAMESPACE, {
      action: "range-page",
      locale: "en-US",
      rangeIndex: 1,
    });
    const cancelId = buildProvidersRouteId(PROVIDERS_ROUTE_NAMESPACE, {
      action: "range-cancel",
      locale: "en-US",
    });

    await route.execute({} as Client, interaction(openId) as never, parsed(openId));
    await route.execute({} as Client, interaction(selectId) as never, parsed(selectId));
    await route.execute({} as Client, interaction(pageId) as never, parsed(pageId));
    await route.execute({} as Client, interaction(cancelId) as never, parsed(cancelId));

    expect(JSON.stringify(payloads[0])).toContain('"label":"Page 1 of 2"');
    expect(JSON.stringify(payloads[0])).toContain('"label":"Next →"');
    expect(JSON.stringify(payloads[0])).not.toContain("Select Page");
    expect(JSON.stringify(payloads[1])).toContain(
      '"value":"provider:p23","description":"Saved provider","default":true',
    );
    expect(JSON.stringify(payloads[1])).toContain(localizer("en-US", "commands.providers.entry_no_models"));
    expect(JSON.stringify(payloads[1])).not.toContain("Select Page");
    expect(JSON.stringify(payloads[2])).toContain('"label":"Page 2 of 2"');
    expect(JSON.stringify(payloads[2])).not.toContain("Select Page");
    expect(JSON.stringify(payloads[3])).toContain('"label":"Page 1 of 2"');
    expect(JSON.stringify(payloads[3])).not.toContain("Select Page");

    const personalPayloads: unknown[] = [];
    const personalScope: LoadedProviderPanelScope = {
      ...oversizedScope,
      scopeKind: "personal",
      ownerId: 456,
      routeNamespace: PERSONAL_PROVIDERS_ROUTE_NAMESPACE,
    };
    const personalRoute = createProvidersInteractionRoute(
      { resolveScope: async () => personalScope },
      {
        namespace: PERSONAL_PROVIDERS_ROUTE_NAMESPACE,
        authorize: () => true,
        includeBrave: false,
        allowRotation: false,
      },
    );
    const personalPageId = buildProvidersRouteId(PERSONAL_PROVIDERS_ROUTE_NAMESPACE, {
      action: "range",
      locale: "en-US",
      rangeIndex: 1,
    });
    await personalRoute.execute(
      {} as Client,
      {
        ...interaction(personalPageId),
        editReply: async (payload: unknown) => personalPayloads.push(payload),
      } as never,
      parsed(personalPageId),
    );
    expect(JSON.stringify(personalPayloads[0])).toContain('"label":"Page 2 of 2"');
    expect(JSON.stringify(personalPayloads[0])).toContain("personal-providers:v1:range:en-US:0");
    expect(JSON.stringify(personalPayloads[0])).not.toContain("Select Page");
  });

  it("repaints an entry action on the selector page that lists the entry", async () => {
    const entries = Array.from({ length: PROVIDERS_ENTRIES_PER_SELECTOR_PAGE + 1 }, (_, index) => ({
      id: `provider:p${index}`,
      kind: "provider" as const,
      provider: `p${index}`,
      displayName: `Provider ${index}`,
      savedAt: null,
      rotationKeyCount: 0,
      capabilities: [],
    }));
    const scope: LoadedProviderPanelScope = {
      state: {} as TomoriState,
      data: { readStatus: "fresh", entries, initialEntryId: entries[0]?.id ?? null },
    };
    const route = createProvidersInteractionRoute({ resolveScope: async () => scope });
    const render = async (entryIndex: number): Promise<string> => {
      const payloads: unknown[] = [];
      const customId = buildProvidersRouteId(PROVIDERS_ROUTE_NAMESPACE, {
        action: "remove-cancel",
        locale: "en-US",
        entryKind: "provider",
        entryKey: `p${entryIndex}`,
      });
      const interaction = {
        customId,
        guildId: "123",
        user: { id: "456" },
        memberPermissions: { has: () => true },
        isStringSelectMenu: () => false,
        isModalSubmit: () => false,
        isButton: () => true,
        deferUpdate: async () => undefined,
        editReply: async (payload: unknown) => payloads.push(payload),
      };
      await route.execute({} as Client, interaction as never, parsed(customId));
      return JSON.stringify(payloads[0]);
    };

    const lastOnFirstPage = await render(PROVIDERS_ENTRIES_PER_SELECTOR_PAGE - 1);
    const firstOnSecondPage = await render(PROVIDERS_ENTRIES_PER_SELECTOR_PAGE);

    const pageLabel = (current: number) => localizer("en-US", "general.pagination.page_info", { current, total: 2 });
    expect(lastOnFirstPage).toContain(`"label":"${pageLabel(1)}"`);
    expect(lastOnFirstPage).toContain(`"value":"provider:p${PROVIDERS_ENTRIES_PER_SELECTOR_PAGE - 1}"`);
    expect(firstOnSecondPage).toContain(`"label":"${pageLabel(2)}"`);
    expect(firstOnSecondPage).toContain(`"value":"provider:p${PROVIDERS_ENTRIES_PER_SELECTOR_PAGE}"`);
  });

  it("rechecks guild permission before loading current scope", async () => {
    const calls: string[] = [];
    const customId = buildProvidersRouteId(PROVIDERS_ROUTE_NAMESPACE, { action: "retry", locale: "en-US" });
    const interaction = {
      customId,
      guildId: "123",
      user: { id: "456" },
      memberPermissions: { has: () => false },
      isStringSelectMenu: () => false,
      isButton: () => true,
      deferUpdate: async () => calls.push("deferUpdate"),
      editReply: async () => calls.push("editReply"),
    };
    const route = createProvidersInteractionRoute({
      resolveScope: async () => {
        calls.push("load");
        return scope;
      },
    });

    await route.execute({} as Client, interaction as never, parsed(interaction.customId));
    expect(calls).toEqual(["deferUpdate", "editReply"]);
  });

  it("defers the slash command before panel data loads", async () => {
    const { interaction, calls } = makeFakeInteraction();
    await executeProvidersCommand(interaction as unknown as ChatInputCommandInteraction, "en-US", async () => {
      expect(calls).toEqual([{ method: "deferReply", args: [{ flags: MessageFlags.Ephemeral, withResponse: true }] }]);
      return { components: [], flags: MessageFlags.IsComponentsV2 };
    });
    expect(calls.map(({ method }) => method)).toEqual(["deferReply", "editReply"]);
  });

  it.each([
    ["a private pending reply", MessageFlags.Ephemeral | MessageFlags.Loading, true],
    ["a completed private reply", MessageFlags.Ephemeral, false],
    ["a public pending reply", MessageFlags.Loading, false],
    ["an unavailable reply", null, false],
  ] as const)("handles an acknowledgement conflict with %s", async (_, flags, resume) => {
    const { interaction, calls } = makeFakeInteraction({
      deferReply: async () => {
        throw Object.assign(new Error(), { code: RESTJSONErrorCodes.InteractionHasAlreadyBeenAcknowledged });
      },
      fetchReply: async () => {
        if (flags === null) throw new Error();
        return { id: "original", createdTimestamp: Date.now(), flags: new MessageFlagsBitField(flags) };
      },
    });
    const command = interaction as unknown as ChatInputCommandInteraction;
    let loads = 0;
    await executeProvidersCommand(command, "en-US", async () => {
      loads++;
      expect(command.deferred).toBe(true);
      expect(command.ephemeral).toBe(true);
      return { components: [], flags: MessageFlags.IsComponentsV2 };
    });
    expect(loads).toBe(resume ? 1 : 0);
    expect(calls.map(({ method }) => method)).toEqual(resume ? ["editReply"] : []);
  });

  it("propagates other deferral errors without trying to recover the reply", async () => {
    const error = Object.assign(new Error(), { code: RESTJSONErrorCodes.UnknownInteraction });
    const { interaction } = makeFakeInteraction({
      deferReply: async () => {
        throw error;
      },
    });
    await expect(executeProvidersCommand(interaction as unknown as ChatInputCommandInteraction, "en-US")).rejects.toBe(
      error,
    );
  });

  it("offers registration-failed copy only when the provider rejects the key", async () => {
    const key = "genai.tips.wait_and_retry";
    const surfaces: string[] = [];
    const copy = spyOn(providerOptionRegistry, "withProviderOptionCopy").mockImplementation(async (keys, context) => {
      surfaces.push(context.surface);
      return [...keys, key];
    });
    try {
      for (const status of ["validation-failed", "no-balance", "invalid-key", "write-failed"] as const) {
        const customId = buildProvidersRouteId(PROVIDERS_ROUTE_NAMESPACE, {
          action: "add-submit",
          locale: "en-US",
          nonce: "nonce-12345678",
        });
        const replies: unknown[] = [];
        const interaction = {
          id: "interaction-add",
          customId,
          guildId: "123",
          user: { id: "user-456" },
          memberPermissions: { has: () => true },
          fields: { getTextInputValue: () => "api-key" },
          isStringSelectMenu: () => false,
          isModalSubmit: () => true,
          isButton: () => false,
          deferUpdate: async () => {},
          editReply: async (payload: unknown) => replies.push(payload),
        };
        const route = createProvidersInteractionRoute({
          resolveScope: async () => scope,
          operations: { addServerProvider: async () => ({ status }) } as never,
        });
        surfaces.length = 0;
        await route.execute({} as Client, interaction as never, parsed(customId));
        const rejected = status === "validation-failed" || status === "no-balance";
        expect(surfaces).toEqual(rejected ? ["registration_failed"] : []);
        expect(JSON.stringify(replies.at(-1)).includes(`-# ${localizedCopy("en-US", key)}`)).toBe(rejected);
      }
    } finally {
      copy.mockRestore();
    }
  });

  it("offers registration-failed copy only when a new endpoint is unreachable", async () => {
    const key = "genai.tips.wait_and_retry";
    const surfaces: string[] = [];
    const copy = spyOn(providerOptionRegistry, "withProviderOptionCopy").mockImplementation(async (keys, context) => {
      surfaces.push(context.surface);
      return [...keys, key];
    });
    try {
      for (const result of [
        { status: "unreachable", reason: "timeout", credentialsWithheld: false },
        { status: "write-failed" },
      ] as const) {
        const customId = buildProvidersRouteId(PROVIDERS_ROUTE_NAMESPACE, {
          action: "endpoint-submit",
          locale: "en-US",
          nonce: "nonce-12345678",
        });
        const replies: unknown[] = [];
        const interaction = {
          id: "interaction-endpoint",
          customId,
          guildId: "123",
          user: { id: "user-456" },
          memberPermissions: { has: () => true },
          fields: { getTextInputValue: () => "value" },
          isStringSelectMenu: () => false,
          isModalSubmit: () => true,
          isButton: () => false,
          deferUpdate: async () => {},
          editReply: async (payload: unknown) => replies.push(payload),
        };
        const route = createProvidersInteractionRoute({
          resolveScope: async () => scope,
          operations: { addCustomEndpointConnection: async () => result } as never,
        });
        surfaces.length = 0;
        await route.execute({} as Client, interaction as never, parsed(customId));
        const unreachable = result.status === "unreachable";
        expect(surfaces).toEqual(unreachable ? ["registration_failed"] : []);
        expect(JSON.stringify(replies.at(-1)).includes(`-# ${localizedCopy("en-US", key)}`)).toBe(unreachable);
      }
    } finally {
      copy.mockRestore();
    }
  });

  it("records panel_action telemetry on provider operations across scopes", async () => {
    const recorded: string[] = [];
    const recordAction = (input: { action: string; serverId: number; userDiscId: string }) => {
      recorded.push(`${input.action}:${input.serverId}:${input.userDiscId}`);
    };

    const addCustomId = buildProvidersRouteId(PROVIDERS_ROUTE_NAMESPACE, {
      action: "add-submit",
      locale: "en-US",
      nonce: "nonce-12345678",
    });
    const addInteraction = {
      id: "interaction-add",
      customId: addCustomId,
      guildId: "123",
      user: { id: "user-456" },
      memberPermissions: { has: () => true },
      fields: { getTextInputValue: () => "api-key" },
      isStringSelectMenu: () => false,
      isModalSubmit: () => true,
      isButton: () => false,
      deferUpdate: async () => {},
      editReply: async () => {},
    };
    const addRoute = createProvidersInteractionRoute({
      resolveScope: async () => scope,
      operations: {
        addServerProvider: async () => ({ status: "success", entryId: "provider:google" }),
      } as never,
      recordAction,
    });
    await addRoute.execute({} as Client, addInteraction as never, parsed(addCustomId));
    expect(recorded).toContain("providers.workspace.provider.add:42:user-456");

    const personalScope: LoadedProviderPanelScope = {
      ...scope,
      scopeKind: "personal",
      ownerId: 77,
      routeNamespace: PERSONAL_PROVIDERS_ROUTE_NAMESPACE,
    };
    const removeCustomId = buildProvidersRouteId(PERSONAL_PROVIDERS_ROUTE_NAMESPACE, {
      action: "remove-confirm",
      locale: "en-US",
      entryKind: "provider",
      entryKey: "google",
    });
    const removeInteraction = {
      customId: removeCustomId,
      guildId: "123",
      user: { id: "user-456" },
      memberPermissions: { has: () => true },
      isStringSelectMenu: () => false,
      isModalSubmit: () => false,
      isButton: () => true,
      deferUpdate: async () => {},
      editReply: async () => {},
    };
    const removeRoute = createProvidersInteractionRoute(
      {
        resolveScope: async () => personalScope,
        operations: {
          removeServerProviderEntry: async () => ({ status: "success", deletedEntryId: "provider:google" }),
        } as never,
        recordAction,
      },
      {
        namespace: PERSONAL_PROVIDERS_ROUTE_NAMESPACE,
        authorize: () => true,
        includeBrave: false,
        allowRotation: false,
      },
    );
    await removeRoute.execute({} as Client, removeInteraction as never, parsed(removeCustomId));
    expect(recorded).toContain("providers.personal.entry.remove:42:user-456");

    const endpointAddCustomId = buildProvidersRouteId(PROVIDERS_ROUTE_NAMESPACE, {
      action: "endpoint-submit",
      locale: "en-US",
      nonce: "nonce-12345678",
    });
    const endpointAddInteraction = {
      id: "interaction-endpoint-add",
      customId: endpointAddCustomId,
      guildId: "123",
      user: { id: "user-456" },
      memberPermissions: { has: () => true },
      fields: {
        getTextInputValue: (fieldId: string) => (fieldId.startsWith("endpoint-url") ? "https://api.example.com" : ""),
      },
      isStringSelectMenu: () => false,
      isModalSubmit: () => true,
      isButton: () => false,
      deferUpdate: async () => {},
      editReply: async () => {},
    };
    const endpointAddRoute = createProvidersInteractionRoute({
      resolveScope: async () => scope,
      operations: {
        addCustomEndpointConnection: async () => ({ status: "success", entryId: "endpoint:custom-1:1" }),
      } as never,
      recordAction,
    });
    await endpointAddRoute.execute({} as Client, endpointAddInteraction as never, parsed(endpointAddCustomId));
    expect(recorded).toContain("providers.workspace.endpoint.add:42:user-456");

    const modelSaveCustomId = buildProvidersRouteId(PERSONAL_PROVIDERS_ROUTE_NAMESPACE, {
      action: "model-submit",
      locale: "en-US",
      entryKind: "provider",
      entryKey: "google",
      capability: "text",
      editingModelId: null,
      nonce: "nonce-12345678",
    });
    const modelSaveInteraction = {
      id: "interaction-model-save",
      customId: modelSaveCustomId,
      guildId: "123",
      user: { id: "user-456" },
      memberPermissions: { has: () => true },
      fields: {
        getTextInputValue: (fieldId: string) => (fieldId.startsWith("code-name") ? "gemini-pro" : ""),
      },
      isStringSelectMenu: () => false,
      isModalSubmit: () => true,
      isButton: () => false,
      deferUpdate: async () => {},
      editReply: async () => {},
    };
    const modelSaveRoute = createProvidersInteractionRoute(
      {
        resolveScope: async () => personalScope,
        operations: {
          saveProviderModel: async () => ({ status: "success", entryId: "provider:google" }),
        } as never,
        recordAction,
      },
      {
        namespace: PERSONAL_PROVIDERS_ROUTE_NAMESPACE,
        authorize: () => true,
        includeBrave: false,
        allowRotation: false,
      },
    );
    await modelSaveRoute.execute({} as Client, modelSaveInteraction as never, parsed(modelSaveCustomId));
    expect(recorded).toContain("providers.personal.model.save:42:user-456");
  });
});

describe("Decision registration routes", () => {
  const entry: ProviderPanelEntry = {
    id: "endpoint:73",
    kind: "endpoint",
    displayName: "Fixture Decisions",
    savedAt: null,
    connectionIds: [73],
    connectionDetails: [
      {
        connectionId: 73,
        endpointUrl: "https://example.invalid/v1",
        apiStyle: "system-one",
        capability: "decision",
        vramHandoff: null,
      },
    ],
    capabilities: [
      {
        capability: "decision",
        availability: "available",
        apiStyle: "system-one",
        models: [
          {
            id: 91,
            codeName: "jev-latest",
            isWorkspaceActive: false,
            isWorkspaceFallback: false,
            isProviderFallback: false,
            isCustomRegistration: true,
            decisionSettings: { inputTokenLimit: 32000 },
          },
        ],
      },
    ],
  };
  const decisionScope: LoadedProviderPanelScope = {
    ...scope,
    state: createPersona(),
    data: { ...scope.data, entries: [entry], initialEntryId: entry.id },
  };

  it("acknowledges by opening the inherited Decision model modal", async () => {
    const customId = buildProvidersRouteId(PROVIDERS_ROUTE_NAMESPACE, {
      action: "model-select",
      locale: "en-US",
      entryKind: "endpoint",
      entryKey: "73",
    });
    const interaction = createRouteInteraction({ customId, kind: "string-select", values: ["edit:decision:91"] });
    let opened: unknown;
    const route = createProvidersInteractionRoute({
      resolveScope: async () => decisionScope,
      createNonce: () => "abcdefgh",
      showModelModal: async (_interaction, _locale, _kind, _key, capability, id, _nonce, defaults) => {
        opened = { capability, id, defaults };
      },
    });
    await route.execute({} as Client, interaction as never, parsed(customId));
    expect(opened).toEqual({
      capability: "decision",
      id: 91,
      defaults: { codeName: "jev-latest", decision: { inputTokenLimit: 32000 } },
    });
    expect(interaction.deferred).toBe(false);
  });

  it("takes delete before acknowledgement, reauthorizes, and reports localized removal", async () => {
    const customId = buildProvidersRouteId(PROVIDERS_ROUTE_NAMESPACE, {
      action: "model-submit",
      locale: "en-US",
      entryKind: "endpoint",
      entryKey: "73",
      capability: "decision",
      editingModelId: 91,
      nonce: "abcdefgh",
    });
    const interaction = createRouteInteraction({
      customId,
      kind: "modal",
      fields: {
        [buildProviderModelModalFieldId("code-name", "abcdefgh")]: "jev-latest",
        [buildProviderModelModalFieldId("num-ctx", "abcdefgh")]: "32000",
      },
    });
    let wrote = false;
    const route = createProvidersInteractionRoute({
      takeDecisionAction: () => {
        expect(interaction.deferred).toBe(false);
        return "delete";
      },
      resolveScope: async () => decisionScope,
      recordAction: () => {},
      operations: {
        ...providerPanelOperations,
        saveProviderModel: async (input) => {
          expect(interaction.deferred).toBe(true);
          expect(input).toMatchObject({
            capability: "decision",
            removeDecisionModel: true,
            editingModelId: 91,
            numCtx: 32000,
          });
          wrote = true;
          return { status: "success", entryId: entry.id, codeName: input.codeName, removed: true };
        },
      },
    });
    await route.execute({} as Client, interaction as never, parsed(customId));
    expect(wrote).toBe(true);
    expect(JSON.stringify(interaction.edits)).toContain(localizedCopy("en-US", "commands.providers.decision_removed"));
  });

  it("delivers server or DM copy when initial providers panel resolution has no scope", async () => {
    const serverInteraction = {
      guildId: "123",
      user: { id: "456" },
      memberPermissions: { has: () => true },
    } as unknown as ChatInputCommandInteraction;

    const dmInteraction = {
      guildId: null,
      user: { id: "456" },
      memberPermissions: { has: () => true },
    } as unknown as ChatInputCommandInteraction;

    const serverPayload = await buildInitialProvidersPanel(serverInteraction, "en-US", {
      resolveScope: async () => null,
    });
    expect(JSON.stringify(serverPayload)).toContain(localizedCopy("en-US", "commands.providers.not_setup"));

    const dmPayload = await buildInitialProvidersPanel(dmInteraction, "en-US", { resolveScope: async () => null });
    expect(JSON.stringify(dmPayload)).toContain(localizedCopy("en-US", "commands.providers.not_setup_dm"));

    const serverPersonalPayload = await buildInitialPersonalProvidersPanel(serverInteraction, "en-US", {
      resolveScope: async () => null,
    });
    expect(JSON.stringify(serverPersonalPayload)).toContain(localizedCopy("en-US", "commands.providers.not_setup"));

    const dmPersonalPayload = await buildInitialPersonalProvidersPanel(dmInteraction, "en-US", {
      resolveScope: async () => null,
    });
    expect(JSON.stringify(dmPersonalPayload)).toContain(localizedCopy("en-US", "commands.providers.not_setup_dm"));
  });

  it("routes missing scope in component interactions to server or DM copy", async () => {
    const customId = buildProvidersRouteId(PROVIDERS_ROUTE_NAMESPACE, {
      action: "retry",
      locale: "en-US",
    });

    const serverEdits: unknown[] = [];
    const serverInteraction = {
      customId,
      guildId: "123",
      user: { id: "456" },
      memberPermissions: { has: () => true },
      isStringSelectMenu: () => false,
      isModalSubmit: () => false,
      isButton: () => true,
      deferUpdate: async () => {},
      editReply: async (payload: unknown) => {
        serverEdits.push(payload);
      },
    };

    const serverRoute = createProvidersInteractionRoute({
      resolveScope: async () => null,
    });
    await serverRoute.execute({} as Client, serverInteraction as never, parsed(customId));
    expect(JSON.stringify(serverEdits)).toContain(localizedCopy("en-US", "commands.providers.not_setup"));

    const dmEdits: unknown[] = [];
    const dmInteraction = {
      customId,
      guildId: null,
      user: { id: "456" },
      memberPermissions: { has: () => true },
      isStringSelectMenu: () => false,
      isModalSubmit: () => false,
      isButton: () => true,
      deferUpdate: async () => {},
      editReply: async (payload: unknown) => {
        dmEdits.push(payload);
      },
    };

    const dmRoute = createProvidersInteractionRoute({
      resolveScope: async () => null,
    });
    await dmRoute.execute({} as Client, dmInteraction as never, parsed(customId));
    expect(JSON.stringify(dmEdits)).toContain(localizedCopy("en-US", "commands.providers.not_setup_dm"));
  });
});
