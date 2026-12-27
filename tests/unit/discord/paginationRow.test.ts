import { beforeAll, describe, expect, it } from "bun:test";
import { ButtonStyle, ComponentType, type ActionRowData, type ButtonComponentData } from "discord.js";
import {
  buildModerationRouteSegments,
  MODERATION_ROUTE_NAMESPACE,
  MODERATION_ROUTE_VERSION,
  parseModerationPanelRoute,
} from "@/utils/discord/moderationPanelCatalog";
import { parseInteractionRoute } from "@/utils/discord/interactions/routeRegistry";
import { buildPaginationRow, type PaginationRouteSegments } from "@/utils/discord/ui/panel";
import { buildModerationPanelPayload } from "@/utils/discord/ui/moderationPanel";
import type { ModerationScopeData } from "@/utils/moderation/moderationOperations";
import { PrivacyLevel } from "@/types/db/schema";
import type { ComponentsV2MessagePayload } from "@/utils/discord/ui/componentsV2Limits";
import { buildConfigPanelPayload } from "@/utils/discord/ui/configPanel";
import { buildMemoriesPanelPayload } from "@/utils/discord/ui/memoriesPanel";
import { buildPersonalConfigPanelPayload } from "@/utils/discord/ui/personalConfigPanel";
import { buildPersonalMemoriesPanelPayload } from "@/utils/discord/ui/personalMemoriesPanel";
import { dashboardPayload } from "@/utils/metrics/status/statusPageRenderer";
import { createPersona, createUserRow } from "../../helpers/fixtures";
import { localizedCopy, localizedPage } from "../../helpers/localeCases";
import { expectSafePanelPayload } from "../../helpers/panelLimits";
import { initializeLocalizer } from "@/utils/text/localizer";

beforeAll(async () => initializeLocalizer());

function createScopeData(overrides: Partial<ModerationScopeData> = {}): ModerationScopeData {
  return {
    guildId: "12345",
    serverId: 1,
    readStatus: "fresh",
    serverModelAccess: { allowServerModels: true },
    memberAccess: {
      serverMemteachingEnabled: true,
      promptSnapshotEnabled: false,
      personaExportEnabled: false,
    },
    userBlacklist: {
      personalizationUserIds: [],
      personaBlocks: [],
    },
    whitelist: {
      channels: [],
      personaChannels: [],
      roles: [],
      personaNames: new Map(),
    },
    quotas: {
      image: { daily_user_quota: 5, serverwide_quota: 50, serverwide_quota_resets_in: 30 },
      text: { daily_user_quota: 10, serverwide_quota: 100, serverwide_quota_resets_in: 7 },
      video: { daily_user_quota: 0, serverwide_quota: 0, serverwide_quota_resets_in: 365 },
    },
    ...overrides,
  };
}

function buildModerationRangeSegments(
  category: "user-blacklist" | "whitelist",
  page: "channels" | "persona-channels" | "roles" | "none",
): PaginationRouteSegments {
  return {
    page: (rangeIndex) =>
      buildModerationRouteSegments({
        action: "range",
        locale: "en-US",
        category,
        page,
        rangeIndex,
      }),
  };
}

function buildRow(rangeIndex: number, rangeCount: number, disabled = false): ActionRowData<ButtonComponentData> | null {
  return buildPaginationRow({
    locale: "en-US",
    rangeIndex,
    rangeCount,
    namespace: MODERATION_ROUTE_NAMESPACE,
    version: MODERATION_ROUTE_VERSION,
    disabled,
    buildSegments: buildModerationRangeSegments("whitelist", "channels"),
  });
}

describe("buildPaginationRow", () => {
  it("omits the row when there is no other page", () => {
    expect(buildRow(0, 0)).toBeNull();
    expect(buildRow(0, 1)).toBeNull();
  });

  it.each([
    { requested: -5, current: 1, previous: 0, next: 1 },
    { requested: 0, current: 1, previous: 0, next: 1 },
    { requested: 1, current: 2, previous: 0, next: 2 },
    { requested: 2, current: 3, previous: 1, next: 2 },
    { requested: 99, current: 3, previous: 1, next: 2 },
  ])("bounds moderation navigation for index $requested", ({ requested, current, previous, next }) => {
    const row = buildRow(requested, 3);
    if (!row) throw new Error("Expected pagination controls");
    expect(row.type).toBe(ComponentType.ActionRow);
    expect(row.components.map((button) => button.label)).toEqual([
      localizedCopy("en-US", "general.pagination.previous"),
      localizedPage(current, 3),
      localizedCopy("en-US", "general.pagination.next"),
    ]);
    expect(row.components.every((button) => button.style === ButtonStyle.Secondary)).toBe(true);
    expect(row.components.map((button) => button.disabled)).toEqual([current === 1, true, current === 3]);

    const ids = row.components.map((button) => ("customId" in button ? button.customId : ""));
    expect(new Set(ids).size).toBe(3);
    expect(parseInteractionRoute(ids[1])).toBeNull();
    for (const [id, rangeIndex] of [
      [ids[0], previous],
      [ids[2], next],
    ] as const) {
      const route = parseInteractionRoute(id);
      if (!route) throw new Error("Expected a pagination route");
      expect(parseModerationPanelRoute(route)).toEqual({
        action: "range",
        locale: "en-US",
        category: "whitelist",
        page: "channels",
        rangeIndex,
      });
    }
  });

  it("disables navigation without changing the indicator ID on a stale repaint", () => {
    const fresh = buildRow(1, 3);
    const stale = buildRow(1, 3, true);
    expect(stale?.components.map((button) => button.disabled)).toEqual([true, true, true]);
    expect(stale?.components[1]).toEqual(fresh?.components[1]);
  });
});

describe("moderation pagination wiring", () => {
  it("uses the shared row for every paginated moderation collection", () => {
    const now = new Date();
    const channelEntries = Array.from({ length: 11 }, (_, index) => ({
      server_id: 1,
      channel_disc_id: `channel-${index + 1}`,
      cooldown_type: null,
      cooldown_length: null,
      created_at: now,
      updated_at: now,
    }));
    const personaEntries = Array.from({ length: 11 }, (_, index) => ({
      server_id: 1,
      persona_id: index + 1,
      channel_disc_id: `persona-channel-${index + 1}`,
      created_at: now,
    }));
    const roleEntries = Array.from({ length: 11 }, (_, index) => ({
      server_id: 1,
      role_disc_id: `role-${index + 1}`,
      created_at: now,
      updated_at: now,
    }));

    const cases = [
      {
        category: "user-blacklist" as const,
        whitelistPage: "channels" as const,
        data: createScopeData({
          userBlacklist: {
            personalizationUserIds: Array.from({ length: 11 }, (_, index) => `user-${index + 1}`),
            personaBlocks: [],
          },
        }),
        route: "moderation:v2:range:en-US:user-blacklist:none:1",
      },
      {
        category: "whitelist" as const,
        whitelistPage: "channels" as const,
        data: createScopeData({
          whitelist: { channels: channelEntries, personaChannels: [], roles: [], personaNames: new Map() },
        }),
        route: "moderation:v2:range:en-US:whitelist:channels:1",
      },
      {
        category: "whitelist" as const,
        whitelistPage: "persona-channels" as const,
        data: createScopeData({
          whitelist: {
            channels: [],
            personaChannels: personaEntries,
            roles: [],
            personaNames: new Map(personaEntries.map((entry) => [entry.persona_id, `Persona ${entry.persona_id}`])),
          },
        }),
        route: "moderation:v2:range:en-US:whitelist:persona-channels:1",
      },
      {
        category: "whitelist" as const,
        whitelistPage: "roles" as const,
        data: createScopeData({
          whitelist: { channels: [], personaChannels: [], roles: roleEntries, personaNames: new Map() },
        }),
        route: "moderation:v2:range:en-US:whitelist:roles:1",
      },
    ];

    for (const testCase of cases) {
      const payload = buildModerationPanelPayload({
        locale: "en-US",
        category: testCase.category,
        whitelistPage: testCase.whitelistPage,
        rangeIndex: 0,
        data: testCase.data,
      });
      const serialized = JSON.stringify(payload);

      expect(serialized).toContain(localizedPage(1, 2));
      expect(serialized).toContain(testCase.route);
    }
  });

  it("keeps the blacklist body on the routed page while navigation changes", () => {
    const data = createScopeData({
      userBlacklist: {
        personalizationUserIds: Array.from({ length: 11 }, (_, index) => `user-${index + 1}`),
        personaBlocks: [],
      },
    });
    const firstPage = JSON.stringify(
      buildModerationPanelPayload({
        locale: "en-US",
        category: "user-blacklist",
        whitelistPage: "channels",
        rangeIndex: 0,
        data,
      }),
    );
    const lastPage = JSON.stringify(
      buildModerationPanelPayload({
        locale: "en-US",
        category: "user-blacklist",
        whitelistPage: "channels",
        rangeIndex: 1,
        data,
      }),
    );

    expect(firstPage).toContain("> <@user-1>");
    expect(firstPage).not.toContain("> <@user-11>");
    expect(lastPage).not.toContain("> <@user-1>");
    expect(lastPage).toContain("> <@user-11>");
    expect(lastPage).toContain("moderation:v2:range:en-US:user-blacklist:none:0");
  });
});

it.each([40, 200])("reaches every one of %i personas across panel pages", (count) => {
  const personas = Array.from({ length: count }, (_, i) =>
    createPersona({
      persona_id: i + 1,
      persona_lineage_id: 1000 + i,
      persona_nickname: `Rose ${i + 1}`,
      is_alter: i > 0,
    }),
  );
  const ids = personas.map((persona) => String(persona.persona_id));
  const lineages = personas.map((persona) => String(persona.persona_lineage_id));
  const locale = "en-US";
  const common = { locale, personas, readStatus: "fresh" } as const;

  function check(label: string, expected: string[], render: (page: number) => ComponentsV2MessagePayload) {
    const seen: string[] = [];
    for (let page = 0; page < Math.ceil(count / 25); page++) {
      const payload = render(page);
      let canAdvance = false;
      expectSafePanelPayload(payload, `${label} page ${page}`);
      for (const container of payload.components) {
        if (!("components" in container)) continue;
        for (const row of container.components) {
          if (!("components" in row) || row.type !== ComponentType.ActionRow) continue;
          for (const control of row.components) {
            if ("options" in control && control.customId.includes("persona-select:")) {
              expect(control.disabled).not.toBe(true);
              seen.push(...control.options.map(({ value }) => value));
            }
            if (
              "label" in control &&
              "customId" in control &&
              "disabled" in control &&
              control.customId?.includes("persona-page:")
            ) {
              if (control.label === localizedCopy(locale, "general.pagination.next")) canAdvance = !control.disabled;
            }
          }
        }
      }
      expect(canAdvance, `${label} page ${page}`).toBe(seen.length < count);
    }
    expect(seen, label).toEqual(expected);
  }

  check("config", ids, (page) =>
    buildConfigPanelPayload({
      ...common,
      actor: { workspaceKind: "guild", isManager: true },
      category: "persona",
      page: "general",
      selectedPersonaId: 1,
      personaSelectStart: page * 25,
    }),
  );
  check("status", ids, (page) =>
    dashboardPayload(
      "status-test",
      locale,
      [
        {
          id: "persona",
          labelKey: "commands.status.scope_choice_persona",
          pages: [
            {
              titleKey: "commands.status.persona_page1_title",
              titleVars: { persona_name: personas[0].persona_nickname },
              fields: [],
            },
          ],
        },
      ],
      "persona",
      0,
      false,
      { personas, selectedPersonaId: 1, personaSelectStart: page * 25 },
    ),
  );
  for (const category of ["memories", "lorebooks", "documents", "stm"] as const) {
    check(category, category === "memories" || category === "lorebooks" ? lineages : ids, (personaRangeIndex) =>
      buildMemoriesPanelPayload({
        ...common,
        category,
        selectedLineageId: 1000,
        selectedDocumentPersonaId: 1,
        memories: [],
        canManage: true,
        stmView: { personaId: 1, channelId: null, stmCategories: [] },
        page: { kind: category === "documents" || category === "lorebooks" ? category : "main", personaRangeIndex },
      }),
    );
  }
  check("personal config", lineages, (personaRangeIndex) =>
    buildPersonalConfigPanelPayload({
      ...common,
      category: "profile",
      page: "persona",
      user: createUserRow(),
      resolvedNickname: "Iris",
      guildId: "guild-123",
      memoryCount: 0,
      stmCount: 0,
      personaRangeIndex,
    }),
  );
  check("personal memories", lineages, (personaRangeIndex) =>
    buildPersonalMemoriesPanelPayload({
      ...common,
      category: "persona",
      selectedLineageId: 1000,
      memories: [],
      stmCount: 0,
      privacyLevel: PrivacyLevel.MINIMAL,
      page: { kind: "main", personaRangeIndex },
    }),
  );
});
