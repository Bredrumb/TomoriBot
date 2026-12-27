import { beforeAll, describe, expect, it } from "bun:test";
import {
  ComponentType,
  type ActionRowData,
  type ComponentInContainerData,
  type ContainerComponentData,
  type InteractionButtonComponentData,
  type StringSelectMenuComponentData,
} from "discord.js";
import type { StPresetNodeRow, StPresetRow } from "@/types/db/schema";
import type { PanelReceipt } from "@/types/discord/panel";
import {
  DISCORD_MESSAGE_TOTAL_COMPONENTS_MAX,
  validateComponentsV2MessageLimits,
} from "@/utils/discord/ui/componentsV2Limits";
import { CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER } from "@/utils/discord/configPanelCatalog";
import type { StPresetsPanelRoute } from "@/utils/discord/stPresetsPanelCatalog";
import {
  buildAddStPresetModal,
  buildNodesToggleModal,
  buildStPresetsPanelPayload,
} from "@/utils/discord/ui/stPresetsPanel";
import { takeRawModalFileUpload } from "@/utils/discord/ui/modals";
import { initializeLocalizer } from "@/utils/text/localizer";
import { localizedCopy, localizedPage, localizedProse } from "../../helpers/localeCases";

beforeAll(async () => initializeLocalizer());

function makePreset(id: number, overrides: Partial<StPresetRow> = {}): StPresetRow {
  return {
    preset_id: id,
    server_id: 1,
    preset_name: `Preset ${id}`,
    raw_json: {},
    is_active: false,
    description: `Description for preset ${id}`,
    created_at: new Date(id * 1000),
    updated_at: new Date(id * 1000),
    ...overrides,
  };
}

function makeNode(id: number, overrides: Partial<StPresetNodeRow> = {}): StPresetNodeRow {
  return {
    node_id: id,
    preset_id: 1,
    identifier: `node_${id}`,
    name: `Node ${id}`,
    role: "system",
    content: `Content for node ${id}`,
    is_marker: false,
    is_enabled: true,
    is_comment: false,
    node_order: id,
    injection_position: 0,
    injection_depth: 4,
    injection_order: 100,
    ...overrides,
  };
}

function receipt(tone: PanelReceipt["tone"]): PanelReceipt {
  return { tone, heading: `${tone} heading`, detail: `${tone} detail` };
}

describe("ST Presets route codec", () => {
  const WIRE_CONTRACT_V2: ReadonlyArray<{
    customId: string;
    parsed: StPresetsPanelRoute;
  }> = [
    { customId: "config:v2:st-presets-select:en-US", parsed: { action: "select", locale: "en-US" } },
    { customId: "config:v2:st-presets-retry:en-US", parsed: { action: "retry", locale: "en-US" } },
    { customId: "config:v2:st-presets-none:en-US", parsed: { action: "none", locale: "en-US" } },
    {
      customId: "config:v2:st-presets-disable:en-US",
      parsed: { action: "disable", locale: "en-US" },
    },
    {
      customId: "config:v2:st-presets-add-open:en-US",
      parsed: { action: "add-open", locale: "en-US" },
    },
    {
      customId: "config:v2:st-presets-range:en-US:2",
      parsed: { action: "range", locale: "en-US", rangeIndex: 2 },
    },
    {
      customId: "config:v2:st-presets-add-submit:en-US:nonce123456",
      parsed: { action: "add-submit", locale: "en-US", nonce: "nonce123456" },
    },
    {
      customId: "config:v2:st-presets-nodes-open:en-US:42",
      parsed: { action: "nodes-open", locale: "en-US", presetId: 42 },
    },
    {
      customId: "config:v2:st-presets-nodes-range:en-US:42:1",
      parsed: { action: "nodes-range", locale: "en-US", presetId: 42, rangeIndex: 1 },
    },
    {
      customId: "config:v2:st-presets-nodes-range-select:en-US:42",
      parsed: { action: "nodes-range-select", locale: "en-US", presetId: 42 },
    },
    {
      customId: "config:v2:st-presets-nodes-page:en-US:42:3",
      parsed: { action: "nodes-page", locale: "en-US", presetId: 42, chooserPage: 3 },
    },
    {
      customId: "config:v2:st-presets-nodes-submit:en-US:42:nonce123456",
      parsed: { action: "nodes-submit", locale: "en-US", presetId: 42, nonce: "nonce123456" },
    },
    {
      customId: "config:v2:st-presets-delete-prompt:en-US:42",
      parsed: { action: "delete-prompt", locale: "en-US", presetId: 42 },
    },
    {
      customId: "config:v2:st-presets-delete-cancel:en-US:42",
      parsed: { action: "delete-cancel", locale: "en-US", presetId: 42 },
    },
    {
      customId: "config:v2:st-presets-delete-confirm:en-US:42",
      parsed: { action: "delete-confirm", locale: "en-US", presetId: 42 },
    },
  ];

  it("decodes every literal v2 wire string to its exact route", () => {
    for (const c of WIRE_CONTRACT_V2) {
      const parts = c.customId.split(":");
      const namespace = parts[0] as string;
      const version = parts[1] as string;
      const segments = parts.slice(2);
      const parsed = CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER.parseRoute({ namespace, version, segments });
      expect(parsed).toEqual(c.parsed);
    }
  });

  it("encodes every typed route to exact literal wire bytes", () => {
    for (const c of WIRE_CONTRACT_V2) {
      expect(CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER.buildRouteId(c.parsed)).toBe(c.customId);
      const expectedSegments = c.customId.split(":").slice(2);
      expect(CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER.buildRouteSegments(c.parsed)).toEqual(expectedSegments);
    }
  });

  const wireActions = [...new Set(WIRE_CONTRACT_V2.map(({ parsed }) => parsed.action))].sort();

  it("covers all current routes in the panel and its modals", () => {
    const PRODUCERLESS_COMPATIBILITY_ACTIONS = ["add-open", "disable", "none", "nodes-range"] as const;

    const collectedCustomIds: string[] = [];

    function harvestCustomIds(val: unknown): void {
      if (Array.isArray(val)) {
        for (const item of val) harvestCustomIds(item);
        return;
      }
      if (!val || typeof val !== "object") return;
      const obj = val as Record<string, unknown>;
      if (typeof obj.customId === "string" && obj.customId.startsWith("config:v2:st-presets-")) {
        collectedCustomIds.push(obj.customId);
      }
      if (typeof obj.custom_id === "string" && obj.custom_id.startsWith("config:v2:st-presets-")) {
        collectedCustomIds.push(obj.custom_id);
      }
      for (const prop of Object.values(obj)) {
        harvestCustomIds(prop);
      }
    }

    const nonePayload = buildStPresetsPanelPayload({
      locale: "en-US",
      scope: "guild",
      presets: [makePreset(1)],
      activePresetId: null,
      readStatus: "stale",
      page: { kind: "none" },
      routes: CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER,
    });
    harvestCustomIds(nonePayload);

    const multiPagePayload = buildStPresetsPanelPayload({
      locale: "en-US",
      scope: "guild",
      presets: Array.from({ length: 24 }, (_, i) => makePreset(i + 1)),
      activePresetId: 1,
      readStatus: "fresh",
      page: { kind: "preset", presetId: 1 },
      rangeIndex: 1,
      routes: CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER,
    });
    harvestCustomIds(multiPagePayload);

    const presetPayload = buildStPresetsPanelPayload({
      locale: "en-US",
      scope: "guild",
      presets: [makePreset(1, { is_active: true })],
      activePresetId: 1,
      readStatus: "fresh",
      page: { kind: "preset", presetId: 1 },
      routes: CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER,
    });
    harvestCustomIds(presetPayload);

    const deletePayload = buildStPresetsPanelPayload({
      locale: "en-US",
      scope: "guild",
      presets: [makePreset(1)],
      activePresetId: 1,
      readStatus: "fresh",
      page: { kind: "delete", presetId: 1 },
      routes: CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER,
    });
    harvestCustomIds(deletePayload);

    const nodePaginationPayload = buildStPresetsPanelPayload({
      locale: "en-US",
      scope: "guild",
      presets: [makePreset(1)],
      activePresetId: 1,
      readStatus: "fresh",
      page: { kind: "preset", presetId: 1, nodeRangeIndex: 1, nodeRangeCount: 26, nodeTotalCount: 1251 },
      routes: CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER,
    });
    harvestCustomIds(nodePaginationPayload);

    const addModal = buildAddStPresetModal("en-US", "nonce123456", CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER);
    harvestCustomIds(addModal);

    const nodesModal = buildNodesToggleModal(
      "en-US",
      makePreset(1),
      [makeNode(1)],
      0,
      "nonce123456",
      CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER,
    );
    harvestCustomIds(nodesModal);

    const producedActions = new Set<string>();
    for (const customId of collectedCustomIds) {
      const parts = customId.split(":");
      const parsed = CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER.parseRoute({
        namespace: parts[0] as string,
        version: parts[1] as string,
        segments: parts.slice(2),
      });
      expect(parsed).not.toBeNull();
      if (parsed) {
        producedActions.add(parsed.action);
      }
    }

    for (const action of PRODUCERLESS_COMPATIBILITY_ACTIONS) {
      expect(producedActions.has(action)).toBe(false);
    }

    const unionedActions = [...new Set([...producedActions, ...PRODUCERLESS_COMPATIBILITY_ACTIONS])].sort();
    expect(unionedActions).toEqual(wireActions);
  });

  it("rejects unsupported locales and invalid segment counts", () => {
    expect(
      CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER.parseRoute({
        namespace: "config",
        version: "v2",
        segments: ["st-presets-select", "fr-FR"],
      }),
    ).toBeNull();
    expect(
      CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER.parseRoute({
        namespace: "config",
        version: "v2",
        segments: ["st-presets-select", ""],
      }),
    ).toBeNull();
    expect(
      CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER.parseRoute({
        namespace: "config",
        version: "v2",
        segments: ["st-presets-select", "en-US", "extra"],
      }),
    ).toBeNull();
    expect(
      CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER.parseRoute({
        namespace: "config",
        version: "v2",
        segments: ["st-presets-retry", "en-US", "extra"],
      }),
    ).toBeNull();
    expect(
      CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER.parseRoute({
        namespace: "config",
        version: "v2",
        segments: ["st-presets-none", "en-US", "extra"],
      }),
    ).toBeNull();
    expect(
      CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER.parseRoute({
        namespace: "config",
        version: "v2",
        segments: ["st-presets-disable", "en-US", "extra"],
      }),
    ).toBeNull();
    expect(
      CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER.parseRoute({
        namespace: "config",
        version: "v2",
        segments: ["st-presets-add-open", "en-US", "extra"],
      }),
    ).toBeNull();
    expect(
      CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER.parseRoute({
        namespace: "config",
        version: "v2",
        segments: ["st-presets-range", "en-US"],
      }),
    ).toBeNull();
    expect(
      CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER.parseRoute({
        namespace: "config",
        version: "v2",
        segments: ["st-presets-range", "en-US", "2", "extra"],
      }),
    ).toBeNull();
    expect(
      CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER.parseRoute({
        namespace: "config",
        version: "v2",
        segments: ["st-presets-add-submit", "en-US"],
      }),
    ).toBeNull();
    expect(
      CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER.parseRoute({
        namespace: "config",
        version: "v2",
        segments: ["st-presets-add-submit", "en-US", "nonce123456", "extra"],
      }),
    ).toBeNull();
    expect(
      CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER.parseRoute({
        namespace: "config",
        version: "v2",
        segments: ["st-presets-nodes-open", "en-US"],
      }),
    ).toBeNull();
    expect(
      CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER.parseRoute({
        namespace: "config",
        version: "v2",
        segments: ["st-presets-nodes-open", "en-US", "42", "extra"],
      }),
    ).toBeNull();
    expect(
      CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER.parseRoute({
        namespace: "config",
        version: "v2",
        segments: ["st-presets-nodes-range", "en-US", "42"],
      }),
    ).toBeNull();
    expect(
      CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER.parseRoute({
        namespace: "config",
        version: "v2",
        segments: ["st-presets-nodes-range", "en-US", "42", "1", "extra"],
      }),
    ).toBeNull();
    expect(
      CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER.parseRoute({
        namespace: "config",
        version: "v2",
        segments: ["st-presets-nodes-page", "en-US", "42"],
      }),
    ).toBeNull();
    expect(
      CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER.parseRoute({
        namespace: "config",
        version: "v2",
        segments: ["st-presets-nodes-page", "en-US", "42", "3", "extra"],
      }),
    ).toBeNull();
    expect(
      CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER.parseRoute({
        namespace: "config",
        version: "v2",
        segments: ["st-presets-nodes-submit", "en-US", "42"],
      }),
    ).toBeNull();
    expect(
      CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER.parseRoute({
        namespace: "config",
        version: "v2",
        segments: ["st-presets-nodes-submit", "en-US", "42", "nonce123456", "extra"],
      }),
    ).toBeNull();
    expect(
      CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER.parseRoute({
        namespace: "config",
        version: "v2",
        segments: ["st-presets-delete-prompt", "en-US"],
      }),
    ).toBeNull();
    expect(
      CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER.parseRoute({
        namespace: "config",
        version: "v2",
        segments: ["st-presets-delete-prompt", "en-US", "42", "extra"],
      }),
    ).toBeNull();
    expect(
      CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER.parseRoute({
        namespace: "config",
        version: "v2",
        segments: ["st-presets-delete-cancel", "en-US"],
      }),
    ).toBeNull();
    expect(
      CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER.parseRoute({
        namespace: "config",
        version: "v2",
        segments: ["st-presets-delete-cancel", "en-US", "42", "extra"],
      }),
    ).toBeNull();
    expect(
      CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER.parseRoute({
        namespace: "config",
        version: "v2",
        segments: ["st-presets-delete-confirm", "en-US"],
      }),
    ).toBeNull();
    expect(
      CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER.parseRoute({
        namespace: "config",
        version: "v2",
        segments: ["st-presets-delete-confirm", "en-US", "42", "extra"],
      }),
    ).toBeNull();
    expect(
      CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER.parseRoute({
        namespace: "wrong",
        version: "v2",
        segments: ["st-presets-select", "en-US"],
      }),
    ).toBeNull();
    expect(
      CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER.parseRoute({
        namespace: "config",
        version: "v1",
        segments: ["st-presets-select", "en-US"],
      }),
    ).toBeNull();
  });

  it("rejects non-positive or non-safe integer IDs", () => {
    expect(
      CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER.parseRoute({
        namespace: "config",
        version: "v2",
        segments: ["st-presets-nodes-open", "en-US", "0"],
      }),
    ).toBeNull();
    expect(
      CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER.parseRoute({
        namespace: "config",
        version: "v2",
        segments: ["st-presets-nodes-open", "en-US", "-5"],
      }),
    ).toBeNull();
    expect(
      CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER.parseRoute({
        namespace: "config",
        version: "v2",
        segments: ["st-presets-nodes-open", "en-US", "abc"],
      }),
    ).toBeNull();
    expect(
      CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER.parseRoute({
        namespace: "config",
        version: "v2",
        segments: ["st-presets-nodes-open", "en-US", "1.5"],
      }),
    ).toBeNull();
    expect(
      CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER.parseRoute({
        namespace: "config",
        version: "v2",
        segments: ["st-presets-nodes-range", "en-US", "42", "-1"],
      }),
    ).toBeNull();
    expect(
      CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER.parseRoute({
        namespace: "config",
        version: "v2",
        segments: ["st-presets-nodes-range", "en-US", "42", "1.5"],
      }),
    ).toBeNull();
    expect(
      CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER.parseRoute({
        namespace: "config",
        version: "v2",
        segments: ["st-presets-nodes-page", "en-US", "42", "-1"],
      }),
    ).toBeNull();
    expect(
      CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER.parseRoute({
        namespace: "config",
        version: "v2",
        segments: ["st-presets-range", "en-US", "-1"],
      }),
    ).toBeNull();
  });

  it("rejects smuggled names or invalid nonces", () => {
    expect(
      CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER.parseRoute({
        namespace: "config",
        version: "v2",
        segments: ["st-presets-add-submit", "en-US", "short"],
      }),
    ).toBeNull();
    expect(
      CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER.parseRoute({
        namespace: "config",
        version: "v2",
        segments: ["st-presets-add-submit", "en-US", "invalid nonce with spaces!"],
      }),
    ).toBeNull();
    expect(
      CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER.parseRoute({
        namespace: "config",
        version: "v2",
        segments: ["st-presets-add-submit", "en-US", "a".repeat(33)],
      }),
    ).toBeNull();
    expect(
      CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER.parseRoute({
        namespace: "config",
        version: "v2",
        segments: ["st-presets-nodes-submit", "en-US", "42", "bad!nonce#"],
      }),
    ).toBeNull();
    expect(
      CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER.parseRoute({
        namespace: "config",
        version: "v2",
        segments: ["st-presets-nodes-open", "en-US", "Preset Name"],
      }),
    ).toBeNull();
  });

  it("asserts realistic maximum-length routes stay comfortably within Discord's 100-character custom ID ceiling", () => {
    const maxLocale = "zh-Hans";
    const maxNonce = "nonce1234567";
    const maxPresetId = 2147483647;
    const maxIndex = 2147483647;

    const maxRoutes: StPresetsPanelRoute[] = [
      { action: "select", locale: maxLocale },
      { action: "retry", locale: maxLocale },
      { action: "none", locale: maxLocale },
      { action: "disable", locale: maxLocale },
      { action: "add-open", locale: maxLocale },
      { action: "range", locale: maxLocale, rangeIndex: maxIndex },
      { action: "add-submit", locale: maxLocale, nonce: maxNonce },
      { action: "nodes-open", locale: maxLocale, presetId: maxPresetId },
      { action: "nodes-range", locale: maxLocale, presetId: maxPresetId, rangeIndex: maxIndex },
      { action: "nodes-page", locale: maxLocale, presetId: maxPresetId, chooserPage: maxIndex },
      { action: "nodes-submit", locale: maxLocale, presetId: maxPresetId, nonce: maxNonce },
      { action: "delete-prompt", locale: maxLocale, presetId: maxPresetId },
      { action: "delete-cancel", locale: maxLocale, presetId: maxPresetId },
      { action: "delete-confirm", locale: maxLocale, presetId: maxPresetId },
    ];

    for (const route of maxRoutes) {
      const customId = CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER.buildRouteId(route);
      expect(customId.length).toBeLessThanOrEqual(100);
    }
  });
});

function presetControls(payload: ReturnType<typeof buildStPresetsPanelPayload>) {
  const container = payload.components.find(
    (c): c is ContainerComponentData<ComponentInContainerData> => c.type === ComponentType.Container,
  );
  if (!container) throw new Error("Missing preset panel");
  return container.components
    .filter(
      (c): c is ActionRowData<InteractionButtonComponentData | StringSelectMenuComponentData> =>
        c.type === ComponentType.ActionRow,
    )
    .flatMap((row) => row.components);
}

function getSelectOptions(
  payload: ReturnType<typeof buildStPresetsPanelPayload>,
  customId = "config:v2:st-presets-select:en-US",
) {
  const select = presetControls(payload).find((control) => control.customId === customId);
  if (select?.type !== ComponentType.StringSelect) throw new Error(`Missing selector ${customId}`);
  return select.options;
}

describe("ST Presets panel rendering", () => {
  it("orders selector options as None, + Add new Preset, and presets", () => {
    const presets = [makePreset(1, { is_active: true }), makePreset(2)];
    const payload = buildStPresetsPanelPayload({
      locale: "en-US",
      scope: "guild",
      presets,
      activePresetId: 1,
      readStatus: "fresh",
      page: { kind: "preset", presetId: 1 },
      routes: CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER,
    });

    expect(getSelectOptions(payload).map((option) => option.value)).toEqual(["none", "add", "1", "2"]);
    expect(getSelectOptions(payload).map((option) => option.label)).toEqual([
      localizedCopy("en-US", "commands.st-presets.select_none"),
      localizedCopy("en-US", "commands.st-presets.select_add"),
      "Preset 1",
      "Preset 2",
    ]);
    expect(JSON.stringify(payload)).toMatch(localizedProse("en-US", "commands.st-presets.selector_guidance"));
  });

  it("enforces selector ceiling of 23 presets and renders range controls only beyond it", () => {
    const presets23 = Array.from({ length: 23 }, (_, i) => makePreset(i + 1));
    const payload23 = buildStPresetsPanelPayload({
      locale: "en-US",
      scope: "guild",
      presets: presets23,
      activePresetId: 1,
      readStatus: "fresh",
      page: { kind: "preset", presetId: 1 },
      routes: CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER,
    });
    const serialized23 = JSON.stringify(payload23);
    expect(serialized23).not.toContain("config:v2:st-presets-range");

    const presets24 = Array.from({ length: 24 }, (_, i) => makePreset(i + 1));
    const payload24 = buildStPresetsPanelPayload({
      locale: "en-US",
      scope: "guild",
      presets: presets24,
      activePresetId: 1,
      readStatus: "fresh",
      page: { kind: "preset", presetId: 1 },
      rangeIndex: 0,
      routes: CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER,
    });
    expect(getSelectOptions(payload24)).toHaveLength(25);
    const getPaginationButtons = (payload: ReturnType<typeof buildStPresetsPanelPayload>) =>
      presetControls(payload).filter(
        (control): control is InteractionButtonComponentData =>
          control.type === ComponentType.Button &&
          (control.customId.startsWith("config:v2:st-presets-range:") ||
            control.customId.startsWith("pagination-indicator-")),
      );

    const firstPageButtons = getPaginationButtons(payload24);
    expect(firstPageButtons.map((button) => button.label)).toEqual([
      localizedCopy("en-US", "general.pagination.previous"),
      localizedPage(1, 2),
      localizedCopy("en-US", "general.pagination.next"),
    ]);
    expect(firstPageButtons.map((button) => button.disabled)).toEqual([true, true, false]);
    expect(firstPageButtons[0]?.customId).toBe("config:v2:st-presets-range:en-US:0");
    expect(firstPageButtons[2]?.customId).toBe("config:v2:st-presets-range:en-US:1");
    expect(new Set(firstPageButtons.map((button) => button.customId)).size).toBe(3);

    const secondPage = buildStPresetsPanelPayload({
      locale: "en-US",
      scope: "guild",
      presets: presets24,
      activePresetId: 1,
      readStatus: "fresh",
      page: { kind: "preset", presetId: 1 },
      rangeIndex: 1,
      routes: CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER,
    });
    const secondPageButtons = getPaginationButtons(secondPage);
    expect(secondPageButtons.map((button) => button.label)).toEqual([
      localizedCopy("en-US", "general.pagination.previous"),
      localizedPage(2, 2),
      localizedCopy("en-US", "general.pagination.next"),
    ]);
    expect(secondPageButtons.map((button) => button.disabled)).toEqual([false, true, true]);

    const stalePage = buildStPresetsPanelPayload({
      locale: "en-US",
      scope: "guild",
      presets: presets24,
      activePresetId: 1,
      readStatus: "stale",
      page: { kind: "preset", presetId: 1 },
      rangeIndex: 1,
      routes: CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER,
    });
    expect(getPaginationButtons(stalePage).map((button) => button.disabled)).toEqual([true, true, true]);
  });

  it("disables stale actions and leaves retry usable on both failed reads", () => {
    const presets = [makePreset(1, { is_active: true })];
    const stalePayload = buildStPresetsPanelPayload({
      locale: "en-US",
      scope: "guild",
      presets,
      activePresetId: 1,
      readStatus: "stale",
      page: { kind: "preset", presetId: 1 },
      routes: CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER,
    });
    const controls = presetControls(stalePayload);
    for (const customId of [
      "config:v2:st-presets-select:en-US",
      "config:v2:st-presets-nodes-open:en-US:1",
      "config:v2:st-presets-delete-prompt:en-US:1",
    ]) {
      expect(controls.find((control) => control.customId === customId)?.disabled, customId).toBe(true);
    }
    expect(JSON.stringify(stalePayload)).toMatch(localizedProse("en-US", "commands.st-presets.stale_warning"));

    const unavailablePayload = buildStPresetsPanelPayload({
      locale: "en-US",
      scope: "guild",
      presets: [],
      activePresetId: null,
      readStatus: "unavailable",
      page: { kind: "none" },
      routes: CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER,
    });
    expect(JSON.stringify(unavailablePayload)).toMatch(localizedProse("en-US", "commands.st-presets.unavailable"));
    const retryId = "config:v2:st-presets-retry:en-US";
    expect(presetControls(unavailablePayload).map((control) => control.customId)).toEqual([retryId]);
    for (const payload of [stalePayload, unavailablePayload]) {
      const retry = presetControls(payload).find((control) => control.customId === retryId);
      expect(retry?.type).toBe(ComponentType.Button);
      expect(retry?.disabled).not.toBe(true);
    }
  });

  it("renders None page in a single state with no action button regardless of active preset", () => {
    const noActivePayload = buildStPresetsPanelPayload({
      locale: "en-US",
      scope: "guild",
      presets: [makePreset(1)],
      activePresetId: null,
      readStatus: "fresh",
      page: { kind: "none" },
      routes: CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER,
    });
    const serializedNoActive = JSON.stringify(noActivePayload);
    expect(serializedNoActive).toContain(localizedCopy("en-US", "commands.st-presets.none_heading"));
    expect(serializedNoActive).toMatch(localizedProse("en-US", "commands.st-presets.none_disabled_explanation"));
    expect(serializedNoActive).not.toContain("config:v2:st-presets-disable");

    const activePayload = buildStPresetsPanelPayload({
      locale: "en-US",
      scope: "guild",
      presets: [makePreset(1, { is_active: true })],
      activePresetId: 1,
      readStatus: "fresh",
      page: { kind: "none" },
      routes: CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER,
    });
    const serializedActive = JSON.stringify(activePayload);
    expect(serializedActive).toContain(localizedCopy("en-US", "commands.st-presets.none_heading"));
    expect(serializedActive).toMatch(localizedProse("en-US", "commands.st-presets.none_disabled_explanation"));
    expect(serializedActive).not.toContain("config:v2:st-presets-disable");
  });

  it("derives exactly one default option across selector states to prevent Discord payload crash", () => {
    const presets24 = Array.from({ length: 24 }, (_, i) => makePreset(i + 1));

    const noneWithActive = buildStPresetsPanelPayload({
      locale: "en-US",
      scope: "guild",
      presets: presets24,
      activePresetId: 1,
      readStatus: "fresh",
      page: { kind: "none" },
      routes: CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER,
    });
    const defaultsNoneActive = getSelectOptions(noneWithActive).filter((o) => o.default);
    expect(defaultsNoneActive).toHaveLength(1);
    expect(defaultsNoneActive[0].value).toBe("none");

    const noneNoActive = buildStPresetsPanelPayload({
      locale: "en-US",
      scope: "guild",
      presets: presets24,
      activePresetId: null,
      readStatus: "fresh",
      page: { kind: "none" },
      routes: CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER,
    });
    const defaultsNoneNoActive = getSelectOptions(noneNoActive).filter((o) => o.default);
    expect(defaultsNoneNoActive).toHaveLength(1);
    expect(defaultsNoneNoActive[0].value).toBe("none");

    const presetPage = buildStPresetsPanelPayload({
      locale: "en-US",
      scope: "guild",
      presets: presets24,
      activePresetId: 1,
      readStatus: "fresh",
      page: { kind: "preset", presetId: 2 },
      routes: CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER,
    });
    const defaultsPreset = getSelectOptions(presetPage).filter((o) => o.default);
    expect(defaultsPreset).toHaveLength(1);
    expect(defaultsPreset[0].value).toBe("2");

    // Discord allows zero default options when the selected preset sits off the current range page.
    const presetOffRange = buildStPresetsPanelPayload({
      locale: "en-US",
      scope: "guild",
      presets: presets24,
      activePresetId: 1,
      readStatus: "fresh",
      page: { kind: "preset", presetId: 24 },
      rangeIndex: 0,
      routes: CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER,
    });
    const defaultsOffRange = getSelectOptions(presetOffRange).filter((o) => o.default);
    expect(defaultsOffRange).toHaveLength(0);
  });

  it("renders preset page without ### heading and with bold node counts for active preset", () => {
    const activePayload = buildStPresetsPanelPayload({
      locale: "en-US",
      scope: "guild",
      presets: [makePreset(1, { preset_name: "My Preset", is_active: true, description: "A test description" })],
      activePresetId: 1,
      activeNodeCounts: { total: 54, enabled: 47 },
      readStatus: "fresh",
      page: { kind: "preset", presetId: 1 },
      routes: CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER,
    });
    const serializedActive = JSON.stringify(activePayload);
    expect(serializedActive).not.toContain("### My Preset");
    const withCounts = localizedCopy("en-US", "commands.st-presets.currently_active_with_nodes", {
      enabled: 47,
      total: 54,
    });
    expect(serializedActive).toContain(`**🟢 ${withCounts}**`);
    expect(serializedActive).toContain("> A test description");

    const nonActivePayload = buildStPresetsPanelPayload({
      locale: "en-US",
      scope: "guild",
      presets: [
        makePreset(1, { preset_name: "First Preset", is_active: false }),
        makePreset(2, { preset_name: "Second Preset", is_active: true }),
      ],
      activePresetId: 2,
      activeNodeCounts: { total: 54, enabled: 47 },
      readStatus: "fresh",
      page: { kind: "preset", presetId: 1 },
      routes: CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER,
    });
    const serializedNonActive = JSON.stringify(nonActivePayload);
    expect(serializedNonActive).not.toContain("### First Preset");
    expect(serializedNonActive).toContain(`🟢 ${localizedCopy("en-US", "commands.st-presets.currently_active")}`);
    expect(serializedNonActive).not.toContain(withCounts);

    const noCountsPayload = buildStPresetsPanelPayload({
      locale: "en-US",
      scope: "guild",
      presets: [makePreset(1, { is_active: true })],
      activePresetId: 1,
      activeNodeCounts: null,
      readStatus: "fresh",
      page: { kind: "preset", presetId: 1 },
      routes: CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER,
    });
    const serializedNoCounts = JSON.stringify(noCountsPayload);
    expect(serializedNoCounts).not.toContain("### Preset 1");
    expect(serializedNoCounts).toContain(`🟢 ${localizedCopy("en-US", "commands.st-presets.currently_active")}`);
    expect(serializedNoCounts).not.toMatch(localizedProse("en-US", "commands.st-presets.currently_active_with_nodes"));
  });

  it("renders preset page with description quote row only when description exists", () => {
    const withDesc = buildStPresetsPanelPayload({
      locale: "en-US",
      scope: "guild",
      presets: [makePreset(1, { description: "An author-written note." })],
      activePresetId: 1,
      readStatus: "fresh",
      page: { kind: "preset", presetId: 1 },
      routes: CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER,
    });
    const serializedWithDesc = JSON.stringify(withDesc);
    expect(serializedWithDesc).toContain("> An author");

    const withoutDesc = buildStPresetsPanelPayload({
      locale: "en-US",
      scope: "guild",
      presets: [makePreset(1, { description: null })],
      activePresetId: 1,
      readStatus: "fresh",
      page: { kind: "preset", presetId: 1 },
      routes: CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER,
    });
    const serializedWithoutDesc = JSON.stringify(withoutDesc);
    expect(serializedWithoutDesc).not.toContain("> ");
  });

  it("renders delete confirmation view", () => {
    const payload = buildStPresetsPanelPayload({
      locale: "en-US",
      scope: "guild",
      presets: [makePreset(1, { preset_name: "My Special Preset" })],
      activePresetId: 1,
      readStatus: "fresh",
      page: { kind: "delete", presetId: 1 },
      routes: CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER,
    });
    const serialized = JSON.stringify(payload);
    expect(serialized).toMatch(
      localizedProse("en-US", "commands.st-presets.delete_description", { name: "My Special Preset" }),
    );
    expect(serialized).toContain("config:v2:st-presets-delete-confirm:en-US:1");
    expect(serialized).toContain("config:v2:st-presets-delete-cancel:en-US:1");
  });

  it("keeps the active preset body while exposing oversized node modal pages", () => {
    const payload = buildStPresetsPanelPayload({
      locale: "en-US",
      scope: "guild",
      presets: [makePreset(1)],
      activePresetId: 1,
      readStatus: "fresh",
      page: { kind: "preset", presetId: 1, nodeRangeIndex: 0, nodeRangeCount: 3 },
      routes: CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER,
    });
    const serialized = JSON.stringify(payload);
    expect(serialized).not.toContain("config:v2:st-presets-nodes-page:");
    expect(serialized).toContain(localizedCopy("en-US", "commands.st-presets.currently_active"));
    expect(serialized).toContain("config:v2:st-presets-nodes-range-select:en-US:1");
    // Every range including the first is its own option, so no slice is stranded behind a
    // disabled control.
    expect(getSelectOptions(payload, "config:v2:st-presets-nodes-range-select:en-US:1")).toEqual(
      [
        [1, 50],
        [51, 100],
        [101, 150],
      ].map(([start, end], index) => ({
        value: String(index),
        label: localizedCopy("en-US", "commands.st-presets.nodes_range_option", { start, end }),
      })),
    );
  });

  it("keeps a second-page preset selected and on its own selector page after a repaint", () => {
    const presets24 = Array.from({ length: 24 }, (_, i) => makePreset(i + 1));
    // Preset 24 sits on selector page 2; a repaint that names it carries no rangeIndex.
    const payload = buildStPresetsPanelPayload({
      locale: "en-US",
      scope: "guild",
      presets: presets24,
      activePresetId: 24,
      readStatus: "fresh",
      page: { kind: "preset", presetId: 24 },
      routes: CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER,
    });
    const serialized = JSON.stringify(payload);
    expect(serialized).toContain(localizedPage(2, 2));
    expect(serialized).toContain('"value":"24","description":"Description for preset 24","default":true');
    expect(serialized).not.toContain('"value":"1","description":"Description for preset 1"');
  });

  it("keeps a delete prompt on the selector page holding its target", () => {
    const presets24 = Array.from({ length: 24 }, (_, i) => makePreset(i + 1));
    const payload = buildStPresetsPanelPayload({
      locale: "en-US",
      scope: "guild",
      presets: presets24,
      activePresetId: 1,
      readStatus: "fresh",
      page: { kind: "delete", presetId: 24 },
      routes: CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER,
    });
    expect(JSON.stringify(payload)).toContain(localizedPage(2, 2));
  });

  it("still honours an explicit selector page over the selection anchor", () => {
    const presets24 = Array.from({ length: 24 }, (_, i) => makePreset(i + 1));
    const payload = buildStPresetsPanelPayload({
      locale: "en-US",
      scope: "guild",
      presets: presets24,
      activePresetId: 24,
      readStatus: "fresh",
      page: { kind: "preset", presetId: 24 },
      rangeIndex: 0,
      routes: CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER,
    });
    expect(JSON.stringify(payload)).toContain(localizedPage(1, 2));
  });

  it("labels a partial final node range from the real node total", () => {
    const payload = buildStPresetsPanelPayload({
      locale: "en-US",
      scope: "guild",
      presets: [makePreset(1)],
      activePresetId: 1,
      readStatus: "fresh",
      page: { kind: "preset", presetId: 1, nodeRangeIndex: 0, nodeRangeCount: 2, nodeTotalCount: 51 },
      routes: CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER,
    });
    const options = getSelectOptions(payload, "config:v2:st-presets-nodes-range-select:en-US:1");
    expect(options.map((option) => option.label)).toEqual([
      localizedCopy("en-US", "commands.st-presets.nodes_range_option", { start: 1, end: 50 }),
      localizedCopy("en-US", "commands.st-presets.nodes_range_option", { start: 51, end: 51 }),
    ]);
  });

  it("stays within the 40-component ceiling on the heaviest realistic payload", () => {
    const presets24 = Array.from({ length: 24 }, (_, i) =>
      makePreset(i + 1, {
        preset_name: `Preset ${i + 1} with long title`,
        description: `Long author description for preset ${i + 1}`,
      }),
    );
    const payload = buildStPresetsPanelPayload({
      locale: "en-US",
      scope: "guild",
      presets: presets24,
      activePresetId: 1,
      readStatus: "stale",
      page: { kind: "preset", presetId: 1 },
      rangeIndex: 0,
      receipt: receipt("warning"),
      routes: CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER,
    });

    const result = validateComponentsV2MessageLimits(payload);
    expect(
      result.valid,
      `Components V2 limit ${DISCORD_MESSAGE_TOTAL_COMPONENTS_MAX} violations: ${JSON.stringify(result.violations)}`,
    ).toBe(true);
  });
});

describe("Modal builders and raw modal transport", () => {
  it("builds the Add Preset modal with file upload and text inputs", () => {
    const modal = buildAddStPresetModal("en-US", "nonce123", CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER);
    expect(modal.custom_id).toBe("config:v2:st-presets-add-submit:en-US:nonce123");
    expect(modal.title).toBe(localizedCopy("en-US", "commands.st-presets.add_modal_title"));
    expect(modal.components).toHaveLength(3);

    const [fileComp, nameComp, descComp] = modal.components;
    expect(fileComp?.component?.type).toBe(19);
    expect(fileComp?.component?.custom_id).toBe("file_nonce123");
    expect(nameComp?.component?.type).toBe(4);
    expect(nameComp?.component?.custom_id).toBe("name_nonce123");
    expect(descComp?.component?.type).toBe(4);
    expect(descComp?.component?.custom_id).toBe("description_nonce123");
  });

  it("builds the Node Toggle modal chunked into groups of 10", () => {
    const nodes = Array.from({ length: 25 }, (_, i) => makeNode(i + 1));
    const preset = makePreset(1, { preset_name: "Preset Celia" });
    const modal = buildNodesToggleModal("en-US", preset, nodes, 0, "nonce456", CONFIG_ST_PRESETS_PANEL_ROUTE_ADAPTER);

    expect(modal.custom_id).toBe("config:v2:st-presets-nodes-submit:en-US:1:nonce456");
    expect(modal.title).toBe("Preset Celia");
    expect(modal.components).toHaveLength(3);

    const group0 = modal.components[0];
    expect(group0?.label).toMatch(/\b1-10\b/);
    expect(group0?.component?.type).toBe(22);
    expect(group0?.component?.options).toHaveLength(10);
  });

  it("takeRawModalFileUpload returns undefined for unknown interaction", () => {
    expect(takeRawModalFileUpload("nonexistent-interaction", "file_123")).toBeUndefined();
  });
});
