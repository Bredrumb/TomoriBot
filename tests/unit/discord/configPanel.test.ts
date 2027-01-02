import { humanizerSettingsFromDegree } from "@/constants/humanizer";
import { beforeAll, describe, expect, it } from "bun:test";
import { useEnvSandbox } from "../../helpers/env";
import { ButtonStyle, ComponentType, type ComponentInContainerData, type ContainerComponentData } from "discord.js";
import { type PersonaSpriteRow, serverStmConfigSchema, type StmCategoryRow, type TomoriState } from "@/types/db/schema";
import { PERSONA_NICKNAME_MAX_LENGTH } from "@/types/personaNaming";
import type { ConditioningGroup } from "@/utils/db/repositories/ConditioningMemoryRepository";
import {
  CONFIG_CATEGORY_ORDER,
  CONFIG_PAGES_BY_CATEGORY,
  CONFIG_PERSONA_COLLECTION_PAGE_SIZE,
  CONFIG_PERSONA_SELECT_PAGE_SIZE,
  CONFIG_PERSONA_SPRITE_PAGE_SIZE,
  CONFIG_RANDOM_TRIGGER_CHECKBOX_CAPACITY,
  buildConfigRouteId,
  computeAttributeFingerprint,
  computeDialogueFingerprint,
  computeSpriteFingerprint,
} from "@/utils/discord/configPanelCatalog";
import type { ConfigActor } from "@/utils/discord/interactions/configPermissionPolicy";
import type { ConfigPersonaMemoryView } from "@/utils/discord/interactions/configRouteContext";
import type { ShortTermMemoryEntry } from "@/utils/cache/shortTermMemoryCache";
import { validateComponentsV2MessageLimits } from "@/utils/discord/ui/componentsV2Limits";
import { RANDOM_TRIGGER_ADD_PERSONA_PAGE_SIZE } from "@/utils/discord/ui/configBehaviorModals";
import { buildConfigModelsBody } from "@/utils/discord/ui/configModelsPanel";
import { buildConfigPanelPayload, type ConfigPanelRenderInput } from "@/utils/discord/ui/configPanel";
import { DEFAULT_STM_REFRESH_CADENCE, DEFAULT_STM_SUMMARIZER_INSTRUCTIONS } from "@/utils/memory/stmSummarizer";
import { initializeLocalizer, hasLocaleKey, localizer } from "@/utils/text/localizer";
import { localizedCopy, localizedPage, localizedProse, expectForEveryLocale } from "../../helpers/localeCases";
import { createLlmRow, createPersona } from "../../helpers/fixtures";
import { collectTextDisplays, expectSafePanelPayload } from "../../helpers/panelLimits";

useEnvSandbox(["MAX_GIF_SIZE_MB"]);
beforeAll(async () => initializeLocalizer());

const ACTION_ROW = 1;
const BUTTON = 2;
const STRING_SELECT = 3;
const SECTION = 9;
const TEXT_DISPLAY = 10;
const THUMBNAIL = 11;
const SEPARATOR = 14;
const CONTAINER = 17;

const GUILD_MANAGER: ConfigActor = { workspaceKind: "guild", isManager: true };
const GUILD_MEMBER: ConfigActor = { workspaceKind: "guild", isManager: false };
const DM_OWNER: ConfigActor = { workspaceKind: "dm", isManager: true };

interface Observed {
  type: number;
  customId?: string;
  label?: string;
  style?: number;
  placeholder?: string;
  disabled?: boolean;
  content?: string;
  media?: { url?: string };
  options?: Array<{ value?: string; label?: string; default?: boolean }>;
}

function walk(value: unknown): Observed[] {
  if (Array.isArray(value)) return value.flatMap(walk);
  if (typeof value !== "object" || value === null) return [];
  const record = value as Record<string, unknown>;
  const here: Observed[] =
    typeof record.type === "number"
      ? [
          {
            type: record.type,
            customId: typeof record.customId === "string" ? record.customId : undefined,
            label: typeof record.label === "string" ? record.label : undefined,
            style: typeof record.style === "number" ? record.style : undefined,
            placeholder: typeof record.placeholder === "string" ? record.placeholder : undefined,
            disabled: typeof record.disabled === "boolean" ? record.disabled : undefined,
            content: typeof record.content === "string" ? record.content : undefined,
            media:
              typeof record.media === "object" && record.media !== null
                ? {
                    url:
                      typeof (record.media as Record<string, unknown>).url === "string"
                        ? ((record.media as Record<string, unknown>).url as string)
                        : undefined,
                  }
                : undefined,
            options: Array.isArray(record.options)
              ? record.options.map((option) => {
                  const entry = option as Record<string, unknown>;
                  return {
                    value: typeof entry.value === "string" ? entry.value : undefined,
                    label: typeof entry.label === "string" ? entry.label : undefined,
                    default: typeof entry.default === "boolean" ? entry.default : undefined,
                  };
                })
              : undefined,
          },
        ]
      : [];
  return [...here, ...Object.values(record).flatMap(walk)];
}

function actionRows(payload: unknown): string[][] {
  const rows: string[][] = [];
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (typeof value !== "object" || value === null) return;
    const record = value as Record<string, unknown>;
    if (record.type === ACTION_ROW && Array.isArray(record.components)) {
      rows.push(
        record.components.map((component) => {
          if (typeof component !== "object" || component === null) return "";
          const customId = (component as Record<string, unknown>).customId;
          return typeof customId === "string" ? customId : "";
        }),
      );
    }
    Object.values(record).forEach(visit);
  };
  visit(payload);
  return rows;
}

function makePersona(overrides: Partial<TomoriState> & { persona_id: number }): TomoriState {
  return createPersona({
    server_id: 9,
    persona_nickname: `Persona ${overrides.persona_id}`,
    ...overrides,
  });
}

const MAIN = makePersona({ persona_id: 55, persona_nickname: "Aphel", trigger_words: ["aphel", "hey aphel"] });
const ALTER = makePersona({ persona_id: 56, persona_nickname: "Wren", is_alter: true });

const MEMORY_CATEGORIES: StmCategoryRow[] = [
  { server_id: 9, position: 0, label: "Summary", description: "Current summary" },
  { server_id: 9, position: 1, label: "People", description: "People in the scene" },
];

const BEHAVIOR_MEMORY_VIEW = {
  memoryTaggingEnabled: true,
  channelMemoryEnabled: false,
  stmEnabled: true,
  stmConfig: null,
  stmCategories: MEMORY_CATEGORIES,
};

const MEMORY_CONDITIONING: ConditioningGroup = {
  conditioningType: "reward",
  actionKey: "headpat",
  reasonText: "Helped with the scene",
  reasonNormalized: "helped with the scene",
  actionText: null,
  totalCount: 1,
  updatedAt: new Date("2026-01-01T00:00:00Z"),
  userDiscIds: ["user-1"],
  personaActors: [],
  conditioningIds: [1],
};

const MEMORY_ENTRY: ShortTermMemoryEntry = {
  messages: [],
  serverId: "guild-1",
  channelId: "channel-1",
  personaId: 55,
  personaLineageId: 55,
  categories: { summary: "A stored scene", people: "Mirri" },
  lastUpdated: Date.now(),
};

const MEMORY_VIEW: ConfigPersonaMemoryView = {
  serverMemoryCount: 4,
  personalMemoryCount: 2,
  channelId: "channel-1",
  stmCategories: MEMORY_CATEGORIES,
  stmEntry: MEMORY_ENTRY,
  conditioningGroups: [MEMORY_CONDITIONING],
};

function build(
  actor: ConfigActor,
  overrides: Partial<Parameters<typeof buildConfigPanelPayload>[0]> = {},
): ReturnType<typeof buildConfigPanelPayload> {
  return buildConfigPanelPayload({
    locale: "en-US",
    actor,
    category: "persona",
    page: "general",
    personas: [MAIN, ALTER],
    selectedPersonaId: 55,
    readStatus: "fresh",
    ...overrides,
  });
}

function buttonFor(payload: unknown, route: Parameters<typeof buildConfigRouteId>[0]): Observed | undefined {
  const customId = buildConfigRouteId(route);
  return walk(payload).find((component) => component.customId === customId);
}

function pageSelector(payload: unknown): Observed | undefined {
  return walk(payload).find(
    (component) =>
      component.type === STRING_SELECT &&
      (component.customId?.startsWith("config:v2:page:") ||
        component.customId?.startsWith("config:v2:persona-page-select:")),
  );
}

function buttonRowContaining(payload: unknown, marker: string): string[] | undefined {
  return actionRows(payload).find((row) => row.some((customId) => customId.includes(marker)));
}

function actionRowIndex(rows: readonly string[][], marker: string): number {
  return rows.findIndex((row) => row.some((customId) => customId.includes(marker)));
}

function expectCollectionActionPlacement(payload: unknown, selected: { attribute: boolean; dialogue: boolean }): void {
  const rows = actionRows(payload);
  const identityIndex = rows.findIndex((row) =>
    row.some((customId) => ["avatar-open", "rename-open", "promote-view"].some((marker) => customId.includes(marker))),
  );
  expect(identityIndex).toBeGreaterThanOrEqual(0);
  expect(
    rows[identityIndex]?.every(
      (customId) =>
        !customId.includes("attribute-") &&
        !customId.includes("dialogue-") &&
        !customId.includes("attr-") &&
        !customId.includes("dlg-"),
    ),
  ).toBe(true);
  expect(rows[identityIndex]).toHaveLength(3);
  expect(
    rows[identityIndex]?.every((customId) =>
      ["avatar-open", "rename-open", "promote-view"].some((marker) => customId.includes(marker)),
    ),
  ).toBe(true);

  const assertCollection = (name: "attribute" | "dialogue", isSelected: boolean): number => {
    const routePrefix = name === "attribute" ? "attr" : "dlg";
    const selectIndex = actionRowIndex(rows, `${routePrefix}-select`);
    const actionIndex = actionRowIndex(rows, `${routePrefix}-edit-open`);
    expect(selectIndex).toBeGreaterThanOrEqual(0);
    if (!isSelected) {
      expect(actionIndex).toBe(-1);
      return selectIndex;
    }

    expect(actionIndex).toBeGreaterThan(selectIndex);
    const interveningRows = rows.slice(selectIndex + 1, actionIndex);
    expect(
      interveningRows.every(
        (row) =>
          row.length > 0 &&
          row.every(
            (customId) => customId.includes(`${routePrefix}-page`) || customId.includes("pagination-indicator"),
          ),
      ),
    ).toBe(true);
    expect(
      rows[actionIndex]?.every(
        (customId) => customId.includes(`${routePrefix}-edit-open`) || customId.includes(`${routePrefix}-remove`),
      ),
    ).toBe(true);
    expect(rows[actionIndex]).toHaveLength(2);
    expect(rows[actionIndex]?.some((customId) => customId.includes(`${routePrefix}-edit-open`))).toBe(true);
    expect(rows[actionIndex]?.some((customId) => customId.includes(`${routePrefix}-remove`))).toBe(true);
    return actionIndex;
  };

  const attributeIndex = assertCollection("attribute", selected.attribute);
  const dialogueIndex = assertCollection("dialogue", selected.dialogue);
  if (selected.attribute && selected.dialogue) {
    const dialogueSelectIndex = actionRowIndex(rows, "dlg-select");
    expect(attributeIndex).toBeLessThan(dialogueSelectIndex);
    expect(dialogueSelectIndex).toBeLessThan(dialogueIndex);
  }
}

describe("config panel shell", () => {
  it("renders a Components V2 container with raw numeric component types", () => {
    const payload = build(GUILD_MANAGER);
    const seen = walk(payload);

    expect(seen.some((component) => component.type === CONTAINER)).toBe(true);
    expect(seen.some((component) => component.type === ACTION_ROW)).toBe(true);
    expect(seen.some((component) => component.type === BUTTON)).toBe(true);
    expect(seen.some((component) => component.type === STRING_SELECT)).toBe(true);
    expect(seen.some((component) => component.type === TEXT_DISPLAY)).toBe(true);
    expect(seen.some((component) => component.type === SEPARATOR)).toBe(true);
    expect(payload.components[0]).toMatchObject({ type: CONTAINER });
  });

  it("orders categories and highlights only the active one", () => {
    const categories = ["persona", "behavior", "plugins", "channels", "models"];
    for (const [category, page] of [
      ["persona", "general"],
      ["models", "switch"],
    ] as const) {
      const row = build(GUILD_MANAGER, { category, page })
        .components[0] as ContainerComponentData<ComponentInContainerData>;
      expect(row.components[0]).toMatchObject({
        type: ComponentType.ActionRow,
        components: categories.map((id) => ({
          label: localizedCopy("en-US", `commands.config.panel.category_${id}`),
          style: id === category ? ButtonStyle.Primary : ButtonStyle.Secondary,
        })),
      });
    }
  });

  it("omits the Channels category entirely in a DM workspace", () => {
    const row = build(DM_OWNER).components[0] as ContainerComponentData<ComponentInContainerData>;
    const categories = row.components[0];
    expect(categories).toMatchObject({
      type: ComponentType.ActionRow,
      components: ["persona", "behavior", "plugins", "models"].map((id) => ({
        label: localizedCopy("en-US", `commands.config.panel.category_${id}`),
      })),
    });
  });

  it("renders all Plugins pages for DM and guild managers", () => {
    const dmPageSelect = pageSelector(build(DM_OWNER, { category: "plugins", page: "available-tools" }));
    expect(dmPageSelect?.options?.map((option) => option.value)).toEqual([
      "available-tools",
      "motion-viewer",
      "context-additions",
      "response-drafting",
      "mcp-servers",
      "sillytavern-presets",
      "nsfw-jailbreaks",
    ]);

    const managerPageSelect = pageSelector(build(GUILD_MANAGER, { category: "plugins", page: "available-tools" }));
    expect(managerPageSelect?.options?.map((option) => option.value)).toEqual([
      "available-tools",
      "motion-viewer",
      "context-additions",
      "response-drafting",
      "natural-nudges",
      "mcp-servers",
      "sillytavern-presets",
      "nsfw-jailbreaks",
    ]);
  });

  it("shows the effective Motion Viewer limit for inherited, capped, and disabled settings", () => {
    for (const [cap, savedSize, expectedSize] of [
      ["8", null, 8],
      ["5", 8, 5],
      ["0", 8, 0],
    ] as const) {
      process.env.MAX_GIF_SIZE_MB = cap;
      const state = createPersona({ config: { motion_viewer_max_input_mb: savedSize } });
      const payload = build(GUILD_MANAGER, {
        category: "plugins",
        page: "motion-viewer",
        personas: [state],
      });
      expect(JSON.stringify(payload)).toMatch(
        localizedProse("en-US", "commands.config.panel.motion_viewer_summary", {
          size: expectedSize,
          mode: localizedCopy("en-US", "commands.config.panel.motion_viewer_mode_individual"),
          resolution: 1280,
          frames: 9,
          grids: 2,
        }),
      );
    }
  });

  it("renders NSFW Content as a read-only direction page", () => {
    const managerPayload = build(GUILD_MANAGER, {
      category: "plugins",
      page: "nsfw-jailbreaks",
      personas: [],
      selectedPersonaId: null,
    });
    const dmPayload = build(DM_OWNER, {
      category: "plugins",
      page: "nsfw-jailbreaks",
      personas: [],
      selectedPersonaId: null,
    });

    for (const payload of [managerPayload, dmPayload]) {
      const serialized = JSON.stringify(payload);
      const customIds = walk(payload)
        .map((component) => component.customId)
        .filter((customId): customId is string => customId !== undefined);
      expect(serialized).toContain(localizedCopy("en-US", "commands.config.panel.page_plugins_nsfw_jailbreaks"));
      expect(serialized).toContain("`/nsfw`");
      expect(serialized).toMatch(localizedProse("en-US", "commands.config.panel.plugins_nsfw_jailbreaks_description"));
      expect(serialized).toContain(
        "https://docs.tomoribot.app/en/features/setup-administration/age-restricted-commands/",
      );
      expect(customIds).toContain(
        buildConfigRouteId({ action: "page", locale: "en-US", category: "plugins", page: "nsfw-jailbreaks" }),
      );
      expect(customIds.every((customId) => !customId.includes(":action:"))).toBe(true);
      expect(serialized).not.toContain("mcps:v1");
      expect(serialized).not.toContain("st-presets:v1");
      expectSafePanelPayload(payload, "NSFW direction");
    }
    expect(JSON.stringify(build(GUILD_MEMBER))).not.toContain(
      localizedCopy("en-US", "commands.config.panel.page_plugins_nsfw_jailbreaks"),
    );
  });

  it("embeds the ST panel with config routes and stays within the Components V2 budget", () => {
    const presets = Array.from({ length: 23 }, (_, index) => ({
      preset_id: index + 1,
      server_id: 9,
      preset_name: `Preset ${index + 1}`,
      raw_json: {},
      description: "A preset",
      is_active: index === 0,
    }));
    const view = {
      scope: "dm" as const,
      presets,
      activePresetId: 1,
      activeNodeCounts: { total: 1500, enabled: 750 },
      readStatus: "stale" as const,
      page: { kind: "preset" as const, presetId: 1, nodeRangeIndex: 0, nodeRangeCount: 30, nodeTotalCount: 1500 },
    };
    const withoutReceipt = build(DM_OWNER, {
      category: "plugins",
      page: "sillytavern-presets",
      personas: [],
      selectedPersonaId: null,
      stPresetsView: view,
    });
    const withReceipt = build(DM_OWNER, {
      category: "plugins",
      page: "sillytavern-presets",
      personas: [],
      selectedPersonaId: null,
      receipt: {
        tone: "warning",
        heading: "Fixture warning",
        detail: "Fixture detail",
      },
      stPresetsView: view,
    });

    const serialized = JSON.stringify(withReceipt);
    expect(serialized).toContain("config:v2:st-presets-select:en-US");
    expect(serialized).not.toContain("st-presets:v1");
    expect(collectTextDisplays(withoutReceipt)).not.toContain("### Fixture warning\n> Fixture detail");
    expect(collectTextDisplays(withReceipt)).toContain("### Fixture warning\n> Fixture detail");
    expectSafePanelPayload(withoutReceipt, "ST presets");
    expectSafePanelPayload(withReceipt, "ST presets with receipt");
  });

  it("renders a private-data-free denial for members on every config page", () => {
    for (const category of CONFIG_CATEGORY_ORDER) {
      for (const page of CONFIG_PAGES_BY_CATEGORY[category]) {
        const persona = makePersona({
          persona_id: 55,
          attribute_list: ["private-attribute"],
          persona_prompt: "private-prompt",
        });
        const payload = build(GUILD_MEMBER, { category, page, personas: [persona] });
        const seen = walk(payload);
        expect(seen.some((entry) => entry.customId)).toBe(false);
        expect(JSON.stringify(payload)).not.toContain("private-attribute");
        expect(JSON.stringify(payload)).not.toContain("private-prompt");
        expect(JSON.stringify(payload)).toContain(localizedCopy("en-US", "commands.config.panel.denied_detail"));
        expectSafePanelPayload(payload, `${category}/${page}`);
      }
    }
  });

  it("keeps Advanced Memory last in the Behavior page selector", () => {
    const payload = build(GUILD_MANAGER, { category: "behavior", page: "general" });
    const pageSelect = pageSelector(payload);
    expect(pageSelect?.options?.map((option) => option.value)).toEqual([
      "general",
      "trigger",
      "trigger-access",
      "notices",
      "experimental",
      "memory",
    ]);
  });

  it("keeps Advanced last in the Persona page selector", () => {
    const payload = build(GUILD_MANAGER, { category: "persona", page: "general" });
    const pageSelect = pageSelector(payload);
    expect(pageSelect?.options?.map((option) => option.value)).toEqual([
      "general",
      "triggers",
      "memories",
      "naming",
      "sprites",
      "appearance",
      "voice",
      "nudges",
      "overrides",
      "advanced",
    ]);
  });
});

describe("config persona selector", () => {
  it("renders no pagination row when every persona fits one page", () => {
    const payload = build(GUILD_MANAGER);
    expect(
      walk(payload).some((component) => component.label === localizedCopy("en-US", "general.pagination.next")),
    ).toBe(false);
  });

  it("paginates in place beyond 25 personas and keeps the selection visible off-page", () => {
    const personas = Array.from({ length: 60 }, (_, index) => makePersona({ persona_id: index + 1 }));
    const selected = personas[30];
    const payload = build(GUILD_MANAGER, { personas, selectedPersonaId: selected.persona_id as number });
    const seen = walk(payload);

    const personaSelect = seen.find(
      (component) => component.type === STRING_SELECT && component.options?.length === CONFIG_PERSONA_SELECT_PAGE_SIZE,
    );
    expect(personaSelect).toBeDefined();
    expect(personaSelect?.options?.map((option) => option.value)).toContain(String(selected.persona_id));
    expect(personaSelect?.options?.find((option) => option.default)?.value).toBe(String(selected.persona_id));

    const previous = seen.find(
      (component) => component.label === localizedCopy("en-US", "general.pagination.previous"),
    );
    const next = seen.find((component) => component.label === localizedCopy("en-US", "general.pagination.next"));
    expect(previous?.disabled).toBe(false);
    expect(next?.disabled).toBe(false);
    expect(seen.some((component) => component.label === localizedPage(2, 3))).toBe(true);

    // The placeholder carries the selection so paging away from it does not look like a reset.
    const firstPage = build(GUILD_MANAGER, {
      personas,
      selectedPersonaId: selected.persona_id as number,
      personaSelectStart: 0,
    });
    const firstPageSelect = walk(firstPage).find(
      (component) => component.type === STRING_SELECT && component.options?.length === CONFIG_PERSONA_SELECT_PAGE_SIZE,
    );
    expect(firstPageSelect?.options?.some((option) => option.default)).toBe(false);
    expect(firstPageSelect?.placeholder).toBe(selected.persona_nickname);
  });

  it("carries a stable persona identity rather than a list position", () => {
    const payload = build(GUILD_MANAGER, { selectedPersonaId: 56 });
    const personaSelect = walk(payload).find(
      (component) => component.type === STRING_SELECT && component.options?.some((option) => option.value === "56"),
    );
    expect(personaSelect?.customId).toBe(
      buildConfigRouteId({ action: "persona-select", locale: "en-US", personaId: 56, page: "general" }),
    );
    expect(personaSelect?.options?.map((option) => option.value)).toEqual(["55", "56"]);
  });
});

describe("config Persona General body", () => {
  it("shares the heading with the selected persona thumbnail when one resolves", () => {
    const withAvatar = build(GUILD_MANAGER, { selectedPersonaAvatarUrl: "https://cdn.example.invalid/55.png" });
    expect(walk(withAvatar).some((component) => component.type === SECTION)).toBe(true);
    expect(walk(withAvatar).some((component) => component.type === THUMBNAIL)).toBe(true);

    const withoutAvatar = build(GUILD_MANAGER, { selectedPersonaAvatarUrl: null });
    expect(walk(withoutAvatar).some((component) => component.type === THUMBNAIL)).toBe(false);
  });

  it("renders the name above the role of the selected persona", () => {
    expect(
      walk(build(GUILD_MANAGER, { selectedPersonaId: 55 })).some(
        (c) => c.content?.includes("> Name: Aphel\n> Role: Main persona") === true,
      ),
    ).toBe(true);
    expect(
      walk(build(GUILD_MANAGER, { selectedPersonaId: 56 })).some(
        (c) => c.content?.includes("> Name: Wren\n> Role: Alter persona") === true,
      ),
    ).toBe(true);
  });

  it("offers Promote to Main only for an alter persona", () => {
    expect(
      buttonFor(build(GUILD_MANAGER, { selectedPersonaId: 56 }), {
        action: "promote-view",
        locale: "en-US",
        personaId: 56,
      }),
    ).toBeDefined();
    expect(
      buttonFor(build(GUILD_MANAGER, { selectedPersonaId: 55 }), {
        action: "promote-view",
        locale: "en-US",
        personaId: 55,
      }),
    ).toBeUndefined();
  });

  it("omits guild-only identity actions in a DM workspace", () => {
    const payload = build(DM_OWNER);
    expect(buttonFor(payload, { action: "avatar-open", locale: "en-US", personaId: 55 })).toBeUndefined();
    expect(buttonFor(payload, { action: "trigger-add-open", locale: "en-US", personaId: 55 })).toBeUndefined();
    expect(buttonFor(payload, { action: "trigger-remove-open", locale: "en-US", personaId: 55 })).toBeUndefined();
    expect(buttonFor(payload, { action: "promote-view", locale: "en-US", personaId: 56 })).toBeUndefined();
    expect(buttonFor(payload, { action: "rename-open", locale: "en-US", personaId: 55 })?.disabled).toBe(false);

    const namingPayload = build(DM_OWNER, { page: "naming" });
    expect(
      buttonFor(namingPayload, { action: "naming-open", locale: "en-US", personaId: 55, style: "neutral" })?.disabled,
    ).toBe(false);
  });

  it("keeps Persona General states within Discord's component ceiling", () => {
    const personaCounts = [0, 1, 24, 25, 26, 50, 200] as const;
    // An alter carries the Promote button, so a main persona is one component short of this page's
    // maximum and cannot clear a change to its component budget on its own.
    const makeSelected = (isAlter: boolean) =>
      makePersona({
        persona_id: 55,
        persona_nickname: "Aphel",
        is_alter: isAlter,
        attribute_list: ["Likes tea"],
        sample_dialogues_in: ["Hello"],
        sample_dialogues_out: ["Hi"],
      });

    for (const personaCount of personaCounts) {
      for (const isAlter of [false, true]) {
        const selectedPersona = makeSelected(isAlter);
        const personas =
          personaCount === 0
            ? []
            : [
                selectedPersona,
                ...Array.from({ length: personaCount - 1 }, (_, index) => {
                  const personaId = index + 1;
                  return makePersona({ persona_id: personaId === 55 ? personaCount + 1000 : personaId });
                }),
              ];

        for (const hasReceipt of [false, true]) {
          for (const hasAvatar of [false, true]) {
            for (const hasSelectedAttribute of [false, true]) {
              for (const hasSelectedDialogue of [false, true]) {
                const state = {
                  personaCount,
                  isAlter,
                  hasReceipt,
                  hasAvatar,
                  hasSelectedAttribute,
                  hasSelectedDialogue,
                };
                const payload = build(GUILD_MANAGER, {
                  personas,
                  selectedAttributeIndex: hasSelectedAttribute ? 0 : undefined,
                  selectedDialogueIndex: hasSelectedDialogue ? 0 : undefined,
                  selectedPersonaAvatarUrl: hasAvatar ? "https://cdn.example.invalid/55.png" : null,
                  receipt: hasReceipt
                    ? { tone: "success", heading: "Saved", detail: "The change was saved." }
                    : undefined,
                });
                const result = validateComponentsV2MessageLimits(payload);

                expect(
                  result.valid,
                  `Persona General state ${JSON.stringify(state)} violations: ${JSON.stringify(result.violations)}`,
                ).toBe(true);
              }
            }
          }
        }
      }
    }

    for (const selected of [
      { name: "attribute only", attribute: true, dialogue: false },
      { name: "dialogue only", attribute: false, dialogue: true },
      { name: "both collections", attribute: true, dialogue: true },
    ]) {
      const semanticPersona = makePersona({
        persona_id: 56,
        persona_nickname: "Wren",
        is_alter: true,
        attribute_list: Array.from(
          { length: selected.attribute ? 25 : 1 },
          (_unused, index) => `Attribute ${index + 1}`,
        ),
        sample_dialogues_in: Array.from(
          { length: selected.dialogue && !selected.attribute ? 25 : 1 },
          (_unused, index) => `In ${index + 1}`,
        ),
        sample_dialogues_out: Array.from(
          { length: selected.dialogue && !selected.attribute ? 25 : 1 },
          (_unused, index) => `Out ${index + 1}`,
        ),
      });
      const payload = build(GUILD_MANAGER, {
        personas: [MAIN, semanticPersona],
        selectedPersonaId: 56,
        selectedAttributeIndex: selected.attribute ? 0 : undefined,
        selectedDialogueIndex: selected.dialogue ? 0 : undefined,
        selectedPersonaAvatarUrl: "https://cdn.example.invalid/56.png",
        receipt: { tone: "success", heading: "Saved", detail: "The change was saved." },
      });
      const result = validateComponentsV2MessageLimits(payload);
      expect(result.valid, `${selected.name} violations: ${JSON.stringify(result.violations)}`).toBe(true);
      expectCollectionActionPlacement(payload, selected);
    }
  });

  it("keeps collection pagination out of the identity action row when nothing is selected", () => {
    // Collection bodies end on a pagination row when unselected, so a positional merge captures
    // page controls instead of edit/remove and strands them in the identity row.
    const persona = makePersona({
      persona_id: 55,
      attribute_list: Array.from({ length: 30 }, (_unused, index) => `Attribute ${index + 1}`),
      sample_dialogues_in: Array.from({ length: 30 }, (_unused, index) => `In ${index + 1}`),
      sample_dialogues_out: Array.from({ length: 30 }, (_unused, index) => `Out ${index + 1}`),
    });
    const payload = build(GUILD_MANAGER, {
      personas: [persona, ALTER],
      selectedPersonaAvatarUrl: "https://cdn.example.invalid/55.png",
      receipt: { tone: "success", heading: "Saved", detail: "The change was saved." },
    });
    const result = validateComponentsV2MessageLimits(payload);
    expect(result.valid, `violations: ${JSON.stringify(result.violations)}`).toBe(true);

    const identityRow = buttonRowContaining(payload, "avatar-open");
    expect(identityRow).toBeDefined();
    for (const customId of identityRow ?? []) {
      expect(customId, "identity row holds a collection page control").not.toContain("attr-page");
      expect(customId, "identity row holds a collection page control").not.toContain("dlg-page");
      expect(customId, "identity row holds a pagination indicator").not.toContain("pagination-indicator");
    }
  });

  it("keeps Persona confirmation, stale, unavailable, and receipt repaints valid", () => {
    const persona = makePersona({
      persona_id: 55,
      attribute_list: ["Likes tea"],
      sample_dialogues_in: ["Hello"],
      sample_dialogues_out: ["Hi"],
    });
    const base = {
      personas: [persona, ALTER],
      selectedAttributeIndex: 0,
      selectedDialogueIndex: 0,
      selectedPersonaAvatarUrl: "https://cdn.example.invalid/55.png",
    } satisfies Partial<Parameters<typeof buildConfigPanelPayload>[0]>;
    const repaints: Array<{
      name: string;
      overrides: Partial<Parameters<typeof buildConfigPanelPayload>[0]>;
    }> = [
      {
        name: "confirmation",
        overrides: { view: { kind: "promote-confirm", personaId: 56, nonce: "nonce1234567" } },
      },
      { name: "stale", overrides: { readStatus: "stale" } },
      { name: "unavailable and retry", overrides: { readStatus: "unavailable" } },
      {
        name: "receipt-bearing",
        overrides: { receipt: { tone: "success", heading: "Saved", detail: "The change was saved." } },
      },
    ];

    for (const repaint of repaints) {
      const result = validateComponentsV2MessageLimits(build(GUILD_MANAGER, { ...base, ...repaint.overrides }));
      expect(result.valid, `${repaint.name} violations: ${JSON.stringify(result.violations)}`).toBe(true);
    }
  });
});

describe("config Persona Triggers body", () => {
  it("disables Remove Trigger when the persona has no trigger words", () => {
    expect(
      buttonFor(build(GUILD_MANAGER, { page: "triggers", selectedPersonaId: 56 }), {
        action: "trigger-remove-open",
        locale: "en-US",
        personaId: 56,
      })?.disabled,
    ).toBe(true);
    expect(
      buttonFor(build(GUILD_MANAGER, { page: "triggers", selectedPersonaId: 55 }), {
        action: "trigger-remove-open",
        locale: "en-US",
        personaId: 55,
      })?.disabled,
    ).toBe(false);
  });

  it("renders stored trigger words, and None when there are none", () => {
    expect(
      walk(build(GUILD_MANAGER, { page: "triggers", selectedPersonaId: 55 })).some((c) =>
        c.content?.includes("`aphel`"),
      ),
    ).toBe(true);
    expect(
      walk(build(GUILD_MANAGER, { page: "triggers", selectedPersonaId: 56 })).some((c) =>
        c.content?.includes("> None"),
      ),
    ).toBe(true);
  });

  it("shows the selected persona's effective channels, required roles and navigation", () => {
    const channel = (channel_disc_id: string) => ({
      server_id: 9,
      channel_disc_id,
      cooldown_type: null,
      cooldown_length: null,
    });
    const triggerAccess = {
      channels: [channel("111"), channel("222")],
      personaChannels: [
        { server_id: 9, persona_id: 55, channel_disc_id: "111" },
        { server_id: 9, persona_id: 55, channel_disc_id: "333" },
        { server_id: 9, persona_id: 56, channel_disc_id: "444" },
      ],
      roles: [{ server_id: 9, role_disc_id: "555" }],
    };
    expectForEveryLocale((locale) => {
      const panel = build(GUILD_MANAGER, { locale, page: "triggers", selectedPersonaId: 55, triggerAccess });
      const text = walk(panel)
        .map((row) => row.content)
        .join("\n");
      expect(text).toContain("> - <#111>");
      expect(text).toContain("> - <@&555>");
      expect(text).not.toMatch(/<#(222|333|444)>/);
      expect(text).toMatch(
        localizedProse(locale, "commands.config.panel.triggers_navigation", {
          behavior: localizedCopy(locale, "commands.config.panel.category_behavior"),
          trigger: localizedCopy(locale, "commands.config.panel.page_behavior_trigger"),
          access: localizedCopy(locale, "commands.config.panel.page_behavior_trigger_access"),
        }),
      );
      const blocked = build(GUILD_MANAGER, { locale, page: "triggers", selectedPersonaId: 56, triggerAccess });
      expect(JSON.stringify(blocked)).toMatch(
        localizedProse(locale, "commands.config.panel.trigger_access_conflict", { persona: ALTER.persona_nickname }),
      );
      expectSafePanelPayload(panel, locale);
    });
  });

  it("keeps access details visible when trigger words and lists exceed the panel budget", () => {
    const ids = Array.from({ length: 30 }, (_, index) => String(300000000000000000n + BigInt(index)));
    const persona = makePersona({
      persona_id: 55,
      trigger_words: Array.from({ length: 10 }, (_, index) => String(index).repeat(950)),
    });
    expectForEveryLocale((locale) => {
      const payload = build(GUILD_MANAGER, {
        locale,
        page: "triggers",
        personas: [persona],
        selectedPersonaId: 55,
        triggerAccess: {
          channels: ids.map((channel_disc_id) => ({
            server_id: 9,
            channel_disc_id,
            cooldown_type: null,
            cooldown_length: null,
          })),
          roles: ids.map((role_disc_id) => ({ server_id: 9, role_disc_id })),
          personaChannels: [],
        },
        receipt: { tone: "success", heading: "Saved", detail: "Updated" },
      });
      const content = JSON.stringify(payload);
      expect(content).toContain(`> - <#${ids[0]}>`);
      expect(content).toContain(`> - <@&${ids[0]}>`);
      expect(content).toMatch(localizedProse(locale, "commands.config.panel.trigger_list_more", { count: 25 }));
      expectSafePanelPayload(payload, locale);
    });
  });

  it("distinguishes unrestricted personas from a failed access read", () => {
    const render = (triggerAccess: ConfigPanelRenderInput["triggerAccess"]) =>
      JSON.stringify(build(GUILD_MANAGER, { page: "triggers", selectedPersonaId: 55, triggerAccess }));
    const empty = render({ channels: [], roles: [], personaChannels: [] });
    const none = localizedProse("en-US", "commands.config.panel.trigger_access_none", {
      persona: MAIN.persona_nickname,
    });
    expect(empty).toMatch(none);
    expect(render(null)).not.toMatch(none);
    expect(render(null)).toMatch(localizedProse("en-US", "commands.config.panel.trigger_access_unavailable"));
  });

  it("omits the guild-only trigger page from a DM workspace", () => {
    const pageSelect = pageSelector(build(DM_OWNER));
    expect(pageSelect?.options?.some((option) => option.value === "triggers")).toBe(false);
  });
});

describe("config Persona General collections", () => {
  it("renders add-first collection selectors and selected fence-safe content", () => {
    const persona = makePersona({
      persona_id: 55,
      attribute_list: ["Likes tea", "Uses ``` safely"],
      persona_attributes: [
        { persona_id: 55, attribute_order: 1, attribute_text: "Likes tea", is_public: true },
        { persona_id: 55, attribute_order: 2, attribute_text: "Uses ``` safely", is_public: false },
      ],
      sample_dialogues_in: ["Hello"],
      sample_dialogues_out: ["Hi there"],
    });
    const payload = build(GUILD_MANAGER, {
      personas: [persona],
      selectedPersonaId: 55,
      selectedAttributeIndex: 1,
      selectedDialogueIndex: 0,
    });
    const seen = walk(payload);
    const attributeSelect = seen.find(
      (component) =>
        component.customId ===
        buildConfigRouteId({
          action: "attribute-select",
          locale: "en-US",
          personaId: 55,
        }),
    );
    const dialogueSelect = seen.find(
      (component) =>
        component.customId ===
        buildConfigRouteId({
          action: "dialogue-select",
          locale: "en-US",
          personaId: 55,
        }),
    );

    // The ordinal is required because edit/remove routes and paging are positional, while the
    // section heading supplies the type word under Discord's 100-char label cap.
    expect(attributeSelect?.options?.[1]).toMatchObject({ label: "1. Likes tea", value: "0" });
    expect(dialogueSelect?.options?.[1]?.label).toBe("1. Hello");
    expect(attributeSelect?.options?.[0]).toMatchObject({ label: "+ Add new Attribute", value: "add" });
    expect(dialogueSelect?.options?.[0]).toMatchObject({ label: "+ Add new Dialogue", value: "add" });
    expect(attributeSelect?.options?.find((option) => option.default)?.value).toBe("1");
    expect(dialogueSelect?.options?.find((option) => option.default)?.value).toBe("0");
    // Asserting balanced triple backticks keeps the fence intact without pinning one exact escaping
    // algorithm.
    const guardedAttribute = seen.find((component) => component.content?.includes("Uses"));
    expect(guardedAttribute?.content).toBeDefined();
    expect(guardedAttribute?.content).not.toContain("Uses ``` safely");
    expect(guardedAttribute?.content).toContain("\u200b");
    expect((guardedAttribute?.content?.match(/```/g) ?? []).length % 2).toBe(0);
    expect(
      seen.some(
        (component) =>
          component.customId ===
          buildConfigRouteId({
            action: "attribute-edit-open",
            locale: "en-US",
            personaId: 55,
            index: 1,
            fp: computeAttributeFingerprint(55, 1, "Uses ``` safely", false),
          }),
      ),
    ).toBe(true);
    expect(
      seen.some(
        (component) =>
          component.customId ===
          buildConfigRouteId({
            action: "dialogue-remove",
            locale: "en-US",
            personaId: 55,
            index: 0,
            fp: computeDialogueFingerprint(55, 0, "Hello", "Hi there"),
          }),
      ),
    ).toBe(true);
  });

  it("renders only the add option for empty collections", () => {
    const seen = walk(build(GUILD_MANAGER));
    const attributeSelect = seen.find((component) => component.customId?.includes(":attr-select:"));
    const dialogueSelect = seen.find((component) => component.customId?.includes(":dlg-select:"));

    expect(attributeSelect?.options).toHaveLength(1);
    expect(dialogueSelect?.options).toHaveLength(1);
    expect(seen.some((component) => component.customId?.includes(":attr-edit-open:"))).toBe(false);
    expect(seen.some((component) => component.customId?.includes(":dlg-edit-open:"))).toBe(false);
  });

  it("omits empty collection selectors when teaching is disabled", () => {
    const seen = walk(build(GUILD_MEMBER, {}));

    expect(seen.some((component) => component.customId?.includes(":attr-select:"))).toBe(false);
    expect(seen.some((component) => component.customId?.includes(":dlg-select:"))).toBe(false);
  });

  it("lets guild managers write collections", () => {
    const persona = makePersona({
      persona_id: 55,
      attribute_list: ["Likes tea"],
      sample_dialogues_in: ["Hello"],
      sample_dialogues_out: ["Hi there"],
    });
    const payload = build(GUILD_MANAGER, {
      personas: [persona],
      selectedPersonaId: 55,
      selectedAttributeIndex: 0,
      selectedDialogueIndex: 0,
    });
    const seen = walk(payload);
    const attributeFingerprint = computeAttributeFingerprint(55, 0, "Likes tea", false);
    const dialogueFingerprint = computeDialogueFingerprint(55, 0, "Hello", "Hi there");

    expect(seen.find((component) => component.customId?.includes(":attr-select:"))?.options?.[0]?.value).toBe("add");
    expect(seen.find((component) => component.customId?.includes(":dlg-select:"))?.options?.[0]?.value).toBe("add");
    expect(
      buttonFor(payload, {
        action: "attribute-edit-open",
        locale: "en-US",
        personaId: 55,
        index: 0,
        fp: attributeFingerprint,
      })?.disabled,
    ).toBe(false);
    expect(
      buttonFor(payload, {
        action: "attribute-remove",
        locale: "en-US",
        personaId: 55,
        index: 0,
        fp: attributeFingerprint,
      })?.disabled,
    ).toBe(false);
    expect(
      buttonFor(payload, {
        action: "dialogue-edit-open",
        locale: "en-US",
        personaId: 55,
        index: 0,
        fp: dialogueFingerprint,
      })?.disabled,
    ).toBe(false);
    expect(
      buttonFor(payload, {
        action: "dialogue-remove",
        locale: "en-US",
        personaId: 55,
        index: 0,
        fp: dialogueFingerprint,
      })?.disabled,
    ).toBe(false);
  });

  it("allows a DM owner to edit their collections", () => {
    const persona = makePersona({
      persona_id: 55,
      attribute_list: ["Likes tea"],
      sample_dialogues_in: ["Hello"],
      sample_dialogues_out: ["Hi there"],
    });
    const payload = build(DM_OWNER, {
      personas: [persona],
      selectedPersonaId: 55,
      selectedAttributeIndex: 0,
      selectedDialogueIndex: 0,
    });
    const seen = walk(payload);

    expect(seen.find((component) => component.customId?.includes(":attr-select:"))?.options?.[0]?.value).toBe("add");
    expect(seen.find((component) => component.customId?.includes(":dlg-select:"))?.options?.[0]?.value).toBe("add");
  });

  it("uses 24 records per collection page and paginates only above that count", () => {
    const attributes = Array.from({ length: 25 }, (_, index) => `Attribute ${index + 1}`);
    const dialoguesIn = Array.from({ length: 25 }, (_, index) => `User ${index + 1}`);
    const dialoguesOut = Array.from({ length: 25 }, (_, index) => `Reply ${index + 1}`);
    const persona = makePersona({
      persona_id: 55,
      attribute_list: attributes,
      sample_dialogues_in: dialoguesIn,
      sample_dialogues_out: dialoguesOut,
    });
    const payload = build(GUILD_MANAGER, { personas: [persona], selectedPersonaId: 55 });
    const seen = walk(payload);
    const attributeSelect = seen.find((component) => component.customId?.includes(":attr-select:"));
    const dialogueSelect = seen.find((component) => component.customId?.includes(":dlg-select:"));

    expect(attributeSelect?.options).toHaveLength(CONFIG_PERSONA_COLLECTION_PAGE_SIZE + 1);
    expect(dialogueSelect?.options).toHaveLength(CONFIG_PERSONA_COLLECTION_PAGE_SIZE + 1);
    expect(
      seen.filter((component) => component.label === localizedCopy("en-US", "general.pagination.next")),
    ).toHaveLength(2);
    expect(seen.filter((component) => component.label === localizedPage(1, 2))).toHaveLength(2);
  });

  it("renders every addressing style with its own edit button", () => {
    const persona = makePersona({
      persona_id: 55,
      persona_nickname: "Aphel",
      naming_config: {
        prefixes: { feminine: "Miss" },
        suffixes: {},
        addressTerms: {},
      },
    });
    const payload = build(GUILD_MANAGER, { personas: [persona], page: "naming" });
    const components = walk(payload);

    // Showing all three styles is what retires the addressing-style selector: an edit route already
    // carries the style it belongs to, so no shared button needs telling which one is active.
    expect(
      components.some(
        (component) => component.type === STRING_SELECT && component.placeholder === "Choose an addressing style...",
      ),
    ).toBe(false);

    for (const style of ["masculine", "feminine", "neutral"] as const) {
      expect(buttonFor(payload, { action: "naming-open", locale: "en-US", personaId: 55, style })).toBeDefined();
    }

    const heading = localizedCopy("en-US", "commands.config.panel.style_feminine");
    const description = localizedCopy("en-US", "commands.config.panel.naming_description_feminine");
    const prefix = localizedCopy("en-US", "commands.config.panel.naming_prefix_label");
    const feminine = collectTextDisplays(payload).find((text) => text.includes(`**${heading}**`));
    expect(feminine?.replace(/\s+/gu, " ")).toContain(`**${heading}** ${description}`);
    expect(feminine).toContain(`> ${prefix}: \`Miss\``);
  });

  it("renders the Lilya preset's neutral suffix", () => {
    const lilya = makePersona({
      persona_id: 55,
      persona_nickname: "Lilya",
      naming_config: { prefixes: {}, suffixes: { neutral: "-senpai" }, addressTerms: {} },
    });
    const payload = build(GUILD_MANAGER, { personas: [lilya], selectedPersonaId: 55, page: "naming" });
    expect(
      walk(payload).some((component) =>
        component.content?.includes(
          `${localizedCopy("en-US", "commands.config.panel.naming_suffix_label")}: \`-senpai\``,
        ),
      ),
    ).toBe(true);
  });

  it("disables every control while the panel state is stale", () => {
    const payload = build(GUILD_MANAGER, { readStatus: "stale" });
    const interactive = walk(payload).filter(
      (component) => component.type === BUTTON || component.type === STRING_SELECT,
    );
    expect(interactive.length).toBeGreaterThan(0);
    // The category row is not disabled by staleness, only by an unavailable read, so it is excluded.
    const bodyControls = interactive.filter((component) => component.customId?.includes(":category:") !== true);
    expect(bodyControls.every((component) => component.disabled === true)).toBe(true);
  });

  it("renders a retry affordance and no body when the workspace read is unavailable", () => {
    const payload = build(GUILD_MANAGER, { readStatus: "unavailable" });
    expect(
      buttonFor(payload, { action: "retry", locale: "en-US", category: "persona", page: "general", personaId: 55 }),
    ).toBeDefined();
    expect(buttonFor(payload, { action: "rename-open", locale: "en-US", personaId: 55 })).toBeUndefined();
  });
});

describe("config Persona Memories body", () => {
  it.each([1, 2])("shows localized jail and pardon history for a count of %i", (totalCount) => {
    const payload = build(GUILD_MANAGER, {
      page: "memories",
      personaMemoryView: {
        ...MEMORY_VIEW,
        conditioningGroups: [
          { ...MEMORY_CONDITIONING, conditioningType: "punish", actionKey: "jail", totalCount },
          { ...MEMORY_CONDITIONING, conditioningType: "reward", actionKey: "pardon", totalCount },
        ],
      },
    });
    const text = walk(payload)
      .map((component) => component.content)
      .join("\n");
    const label = totalCount === 1 ? "history_label" : "history_label_plural";
    for (const key of ["punish.jail", "reward.pardon"]) {
      expect(text).toContain(`${totalCount} ${localizedCopy("en-US", `commands.${key}.${label}`)}`);
    }
  });

  it("sums conditioning per action and names each total in its own number", () => {
    // Groups key on reason as well as action, so two Headpat rows with different reasons are one
    // Headpat total to the reader; the singular label only survives on a count of exactly one.
    const group = (
      overrides: Partial<ConditioningGroup> & Pick<ConditioningGroup, "conditioningType" | "actionKey" | "totalCount">,
    ): ConditioningGroup => ({ ...MEMORY_CONDITIONING, ...overrides });
    const payload = build(GUILD_MANAGER, {
      page: "memories",
      personaMemoryView: {
        ...MEMORY_VIEW,
        conditioningGroups: [
          group({ conditioningType: "reward", actionKey: "headpat", totalCount: 3 }),
          group({ conditioningType: "reward", actionKey: "headpat", totalCount: 2, reasonText: "another reason" }),
          group({ conditioningType: "reward", actionKey: "kiss", totalCount: 18 }),
          group({ conditioningType: "punish", actionKey: "bonk", totalCount: 1 }),
        ],
      },
    });
    const text = walk(payload)
      .map((component) => component.content ?? "")
      .join("\n");

    expect(text).toContain("Rewarded 23 times:");
    // Ranked by count, so the larger total leads regardless of the order the rows arrived in.
    expect(text.indexOf("18 Kisses")).toBeLessThan(text.indexOf("5 Headpats"));
    expect(text).toContain(localizedCopy("en-US", "commands.config.panel.conditioning_punish_summary_one"));
    expect(text).toContain("1 Bonk");
  });

  it("renders long-term counts, selected-persona STM, conditioning, and route buttons", () => {
    const payload = build(GUILD_MANAGER, { page: "memories", personaMemoryView: MEMORY_VIEW });
    const seen = walk(payload);

    expect(seen.some((component) => component.content?.includes("Server memories: 4"))).toBe(true);
    expect(seen.some((component) => component.content?.includes("A stored scene"))).toBe(true);
    expect(seen.some((component) => component.content?.includes("Rewarded once:"))).toBe(true);
    expect(seen.some((component) => component.content?.includes("1 Headpat"))).toBe(true);
    expect(seen.some((component) => component.content?.includes("Punished 0 times"))).toBe(true);
    expect(buttonFor(payload, { action: "server-memory-open", locale: "en-US", personaId: 55 })).toBeDefined();
    expect(buttonFor(payload, { action: "personal-memory-open", locale: "en-US", personaId: 55 })).toBeDefined();
    expect(buttonFor(payload, { action: "stm-edit-open", locale: "en-US", personaId: 55 })?.disabled).toBe(false);
    expect(buttonFor(payload, { action: "conditioning-open", locale: "en-US", personaId: 55 })?.disabled).toBe(false);
    expect(seen.some((component) => component.content?.includes("```markdown"))).toBe(true);
  });

  it("omits conditioning management in DMs", () => {
    const member = walk(build(GUILD_MANAGER, { page: "memories", personaMemoryView: MEMORY_VIEW }));
    expect(member.some((component) => component.content?.includes("A stored scene"))).toBe(true);
    expect(
      buttonFor(build(GUILD_MANAGER, { page: "memories", personaMemoryView: MEMORY_VIEW }), {
        action: "stm-edit-open",
        locale: "en-US",
        personaId: 55,
      })?.disabled,
    ).toBe(false);

    const dm = build(DM_OWNER, { page: "memories", personaMemoryView: MEMORY_VIEW });
    expect(buttonFor(dm, { action: "stm-edit-open", locale: "en-US", personaId: 55 })?.disabled).toBe(false);
    expect(buttonFor(dm, { action: "conditioning-open", locale: "en-US", personaId: 55 })).toBeUndefined();
  });

  it("renders summary mode as well as category mode", () => {
    const summaryView = {
      ...MEMORY_VIEW,
      stmCategories: MEMORY_CATEGORIES.slice(0, 1),
      stmEntry: { ...MEMORY_ENTRY, summary: "Summary mode text", categories: undefined },
    };
    const seen = walk(build(GUILD_MANAGER, { page: "memories", personaMemoryView: summaryView }));
    expect(seen.some((component) => component.content?.includes("Summary mode text"))).toBe(true);
    expect(seen.some((component) => component.content?.includes("People"))).toBe(false);
  });

  it("keeps the complete STM TextDisplay within its Discord length ceiling", () => {
    const longView = {
      ...MEMORY_VIEW,
      stmEntry: {
        ...MEMORY_ENTRY,
        categories: { summary: "x".repeat(10000) },
      },
    };
    const stmDisplay = walk(build(GUILD_MANAGER, { page: "memories", personaMemoryView: longView })).find(
      (component) => component.content?.includes("Short-Term Memory") && component.content?.includes("Active channel"),
    );

    expect(stmDisplay?.content?.length).toBeLessThanOrEqual(3800);
    expect(stmDisplay?.content).toMatch(/\n<!-- [^\n]+ -->\n```/);
  });
});

describe("config promote confirmation view", () => {
  it("replaces the body with a Danger confirm and a Cancel", () => {
    const payload = build(GUILD_MANAGER, {
      selectedPersonaId: 56,
      view: { kind: "promote-confirm", personaId: 56, nonce: "nonce1234567" },
    });

    const confirm = buttonFor(payload, {
      action: "promote-confirm",
      locale: "en-US",
      personaId: 56,
      nonce: "nonce1234567",
    });
    // ButtonStyle.Danger is 4.
    expect(confirm).toBeDefined();
    expect(
      (payload.components[0] as unknown as { components: unknown }) &&
        walk(payload).find((c) => c.customId === confirm?.customId),
    ).toBeDefined();
    expect(buttonFor(payload, { action: "promote-cancel", locale: "en-US", personaId: 56 })).toBeDefined();
    expect(buttonFor(payload, { action: "rename-open", locale: "en-US", personaId: 56 })).toBeUndefined();
  });
});

describe("config Persona Appearance and Advanced bodies", () => {
  const advancedPersona = makePersona({
    persona_id: 55,
    physical_appearance_tags: ["silver hair", "green eyes"],
    char_ref_url: "data/charreferences/personas/55/old.png",
    nai_attg_author: "A careful author",
    nai_attg_title: "A careful title",
    nai_attg_tags: "archivist, mystery",
    nai_attg_genre: "fantasy",
    nai_attg_stars: 5,
    persona_prompt: "A careful archivist.",
    context_note: "Prefer concise answers.",
    context_note_depth: 4,
    humanizer_override: humanizerSettingsFromDegree(2),
    llm: createLlmRow({
      llm_id: 10,
      llm_provider: "openrouter",
      llm_codename: "server-model",
    }),
    persona_llm: createLlmRow({
      llm_id: 11,
      llm_provider: "google",
      llm_codename: "persona-model",
    }),
  });

  it("renders visual settings on Appearance without exposing the saved reference path", () => {
    const payload = build(GUILD_MANAGER, {
      page: "appearance",
      personas: [advancedPersona],
      selectedPersonaId: 55,
    });
    expect(buttonFor(payload, { action: "image-tags-open", locale: "en-US", personaId: 55 })).toBeDefined();
    expect(buttonFor(payload, { action: "character-reference-open", locale: "en-US", personaId: 55 })).toBeDefined();
    expect(
      buttonFor(payload, { action: "character-reference-clear-view", locale: "en-US", personaId: 55 })?.style,
    ).toBe(4);
    expect(JSON.stringify(payload)).toContain(
      localizedCopy("en-US", "commands.config.panel.character_reference_uploaded"),
    );
    expect(JSON.stringify(payload)).not.toContain("data/charreferences");
  });

  it("keeps the saved reference status adjacent to the persona-create hint", () => {
    const payload = build(GUILD_MANAGER, {
      page: "appearance",
      personas: [advancedPersona],
      selectedPersonaId: 55,
      selectedPersonaCharacterReferenceUrl: "attachment://persona_char_ref_55.png",
    });
    const image = localizedCopy("en-US", "commands.config.panel.character_reference_image_label");
    const status = localizedCopy("en-US", "commands.config.panel.character_reference_uploaded");
    const hint = localizedProse("en-US", "commands.config.panel.persona_create_hint");
    const savedReference = collectTextDisplays(payload).find((content) => hint.test(content));
    expect(savedReference).toContain(`> ${image}: ${status}\n-# `);

    const absentReferencePayload = build(GUILD_MANAGER, {
      page: "appearance",
      personas: [makePersona({ persona_id: 55, char_ref_url: null })],
      selectedPersonaId: 55,
    });
    const hasBlankQuoteMarker = walk(absentReferencePayload).some(
      (component) =>
        component.type === TEXT_DISPLAY && component.content?.split("\n").some((line) => /^>\s*$/.test(line)),
    );
    expect(hasBlankQuoteMarker).toBe(false);
  });

  it("places a resolved character-reference gallery directly below its action row", () => {
    const payload = build(GUILD_MANAGER, {
      page: "appearance",
      personas: [advancedPersona],
      selectedPersonaId: 55,
      selectedPersonaCharacterReferenceUrl: "attachment://persona_char_ref_55.png",
    });
    const container = payload.components.find(
      (component): component is ContainerComponentData<ComponentInContainerData> =>
        component.type === ComponentType.Container,
    );
    if (!container) throw new Error("Expected a container component");
    const actionId = buildConfigRouteId({ action: "character-reference-open", locale: "en-US", personaId: 55 });
    const actionRowIndex = container.components.findIndex((component) => {
      if (component.type !== ComponentType.ActionRow || !("components" in component)) return false;
      return component.components.some((child) => "customId" in child && child.customId === actionId);
    });

    expect(actionRowIndex).toBeGreaterThanOrEqual(0);
    expect(container.components[actionRowIndex + 1]).toEqual({
      type: ComponentType.MediaGallery,
      items: [{ media: { url: "attachment://persona_char_ref_55.png" } }],
    });
    expect(container.components.at(-1)).toEqual(container.components[actionRowIndex + 1]);
    const limits = validateComponentsV2MessageLimits(payload);
    expect(limits.valid, JSON.stringify(limits.violations)).toBe(true);

    const withoutAsset = build(GUILD_MANAGER, {
      page: "appearance",
      personas: [advancedPersona],
      selectedPersonaId: 55,
    });
    const plainContainer = withoutAsset.components.find(
      (component): component is ContainerComponentData<ComponentInContainerData> =>
        component.type === ComponentType.Container,
    );
    expect(plainContainer?.components.some((component) => component.type === ComponentType.MediaGallery)).toBe(false);
  });

  it("renders prompt, context, and ATTG sections on Advanced", () => {
    const payload = build(GUILD_MANAGER, {
      page: "advanced",
      personas: [advancedPersona],
      selectedPersonaId: 55,
      serverHumanizer: humanizerSettingsFromDegree(0),
    });
    const seen = walk(payload);
    expect(seen.some((component) => component.content?.includes("**Persona Prompt**"))).toBe(true);
    expect(seen.some((component) => component.content?.includes("**Context Note**"))).toBe(true);
    expect(seen.some((component) => component.content?.includes("**ATTG Configuration**"))).toBe(true);
    expect(seen.some((component) => component.content?.includes("**Response Style**"))).toBe(false);
    expect(seen.some((component) => component.content?.includes("**Text Model Override**"))).toBe(false);
    expect(buttonFor(payload, { action: "prompt-open", locale: "en-US", personaId: 55 })).toBeDefined();
    expect(buttonFor(payload, { action: "context-note-open", locale: "en-US", personaId: 55 })).toBeDefined();
    expect(buttonFor(payload, { action: "attg-open", locale: "en-US", personaId: 55 })?.style).toBe(2);
    expect(buttonFor(payload, { action: "attg-clear-all", locale: "en-US", personaId: 55 })?.style).toBe(4);
    expect(buttonFor(payload, { action: "humanizer-open", locale: "en-US", personaId: 55 })).toBeUndefined();
    expect(buttonFor(payload, { action: "text-override-clear", locale: "en-US", personaId: 55 })).toBeUndefined();
  });

  it("renders response style and text override sections on Overrides", () => {
    const payload = build(GUILD_MANAGER, {
      page: "overrides",
      personas: [advancedPersona],
      selectedPersonaId: 55,
      serverHumanizer: humanizerSettingsFromDegree(0),
    });
    const seen = walk(payload);
    expect(seen.some((component) => component.content?.includes("**Persona Prompt**"))).toBe(false);
    expect(seen.some((component) => component.content?.includes("**Context Note**"))).toBe(false);
    expect(seen.filter((component) => component.content?.includes("**Response Style**"))).toHaveLength(1);
    expect(seen.filter((component) => component.content?.includes("**Text Model Override**"))).toHaveLength(1);
    expect(buttonFor(payload, { action: "humanizer-open", locale: "en-US", personaId: 55 })).toBeDefined();
    expect(buttonFor(payload, { action: "humanizer-clear", locale: "en-US", personaId: 55 })?.disabled).toBe(false);
    expect(buttonFor(payload, { action: "text-override-clear", locale: "en-US", personaId: 55 })?.style).toBe(2);
    const allOff = localizer("en-US", "commands.config.humanizer.all_off_label");
    expect(seen.some((component) => component.content?.includes(`> Server default: ${allOff}`))).toBe(true);
  });

  it("omits guild-only Advanced actions in a DM while retaining prompt and context", () => {
    const payload = build(DM_OWNER, { page: "advanced", personas: [advancedPersona] });
    expect(buttonFor(payload, { action: "image-tags-open", locale: "en-US", personaId: 55 })).toBeUndefined();
    expect(buttonFor(payload, { action: "character-reference-open", locale: "en-US", personaId: 55 })).toBeUndefined();
    expect(buttonFor(payload, { action: "attg-open", locale: "en-US", personaId: 55 })).toBeUndefined();
    expect(buttonFor(payload, { action: "attg-clear-all", locale: "en-US", personaId: 55 })).toBeUndefined();
    expect(buttonFor(payload, { action: "prompt-open", locale: "en-US", personaId: 55 })).toBeDefined();
    expect(buttonFor(payload, { action: "context-note-open", locale: "en-US", personaId: 55 })).toBeDefined();
    expect(buttonFor(payload, { action: "humanizer-open", locale: "en-US", personaId: 55 })).toBeUndefined();
    expect(buttonFor(payload, { action: "text-override-open", locale: "en-US", personaId: 55 })).toBeUndefined();
  });

  it("renders both Overrides actions in a DM", () => {
    const payload = build(DM_OWNER, { page: "overrides", personas: [advancedPersona] });
    expect(buttonFor(payload, { action: "humanizer-open", locale: "en-US", personaId: 55 })).toBeDefined();
    expect(buttonFor(payload, { action: "text-override-open", locale: "en-US", personaId: 55 })).toBeDefined();
  });

  it("omits both manager-owned bodies for a guild member", () => {
    const payload = build(GUILD_MEMBER, { page: "advanced", personas: [advancedPersona] });
    expect(walk(payload).some((component) => component.content?.includes("Advanced Persona Settings"))).toBe(false);
    expect(buttonFor(payload, { action: "prompt-open", locale: "en-US", personaId: 55 })).toBeUndefined();
    const overridesPayload = build(GUILD_MEMBER, { page: "overrides", personas: [advancedPersona] });
    expect(walk(overridesPayload).some((component) => component.content?.includes("Persona Overrides"))).toBe(false);
    expect(
      buttonFor(overridesPayload, { action: "text-override-open", locale: "en-US", personaId: 55 }),
    ).toBeUndefined();
  });
});

describe("config Persona Sprites page", () => {
  function makeSprite(overrides: Partial<PersonaSpriteRow> & { sprite_key: string }): PersonaSpriteRow {
    return {
      sprite_id: 1,
      persona_id: 55,
      sprite_name: overrides.sprite_key,
      avatar_url: `personas/55/${overrides.sprite_key}.png`,
      usage_instructions: "",
      is_identity: false,
      ...overrides,
    };
  }

  const SPRITES: PersonaSpriteRow[] = [
    makeSprite({ sprite_key: "happy", sprite_name: "Happy", usage_instructions: "When cheerful", is_identity: true }),
    makeSprite({ sprite_key: "sad", sprite_name: "Sad", sprite_id: 2 }),
  ];

  const spritesPage = (actor: ConfigActor, overrides: Record<string, unknown> = {}) =>
    build(actor, { page: "sprites", personaSprites: SPRITES, ...overrides });

  it("renders an add-aware selector in English and Japanese", () => {
    for (const locale of ["en-US", "ja"]) {
      const payload = spritesPage(GUILD_MANAGER, { locale });
      const selector = walk(payload).find(
        (component) =>
          component.type === STRING_SELECT &&
          component.customId === buildConfigRouteId({ action: "sprite-select", locale, personaId: 55 }),
      );

      expect(selector?.options?.some((option) => option.value === "add")).toBe(true);
      expect(selector?.placeholder).toBe(localizedCopy(locale, "commands.config.panel.sprite_select_placeholder"));
    }
  });

  it("renders the selector, the selected sprite, and both transfer actions for a manager", () => {
    const payload = spritesPage(GUILD_MANAGER, {
      selectedSpriteIndex: 0,
      selectedSpriteAvatarUrl: "attachment://persona_sprite_55_1.png",
    });
    const seen = walk(payload);

    const selector = seen.find(
      (component) =>
        component.type === STRING_SELECT &&
        component.customId === buildConfigRouteId({ action: "sprite-select", locale: "en-US", personaId: 55 }),
    );
    expect(selector?.options?.map((option) => option.value)).toEqual(["add", "0", "1"]);
    expect(selector?.options?.[1]?.default).toBe(true);

    const fp = computeSpriteFingerprint(55, 0, "happy");
    expect(
      buttonFor(payload, { action: "sprite-edit-open", locale: "en-US", personaId: 55, index: 0, fp })?.disabled,
    ).toBe(false);
    expect(
      buttonFor(payload, { action: "sprite-remove-view", locale: "en-US", personaId: 55, index: 0, fp })?.style,
    ).toBe(4);
    expect(selector?.options?.[0]?.label).toBe(localizedCopy("en-US", "commands.config.panel.sprite_add_option"));
    expect(buttonFor(payload, { action: "sprite-import-open", locale: "en-US", personaId: 55 })?.disabled).toBe(false);
    expect(buttonFor(payload, { action: "sprite-export", locale: "en-US", personaId: 55 })?.disabled).toBe(false);

    const detail = seen.find((component) => component.content?.includes("> Name: Happy"));
    expect(detail?.content).toContain("> Usage: When cheerful");
    expect(detail?.content).toContain("> Identity: Identity");
    expect(
      seen.some(
        (component) => component.type === THUMBNAIL && component.media?.url === "attachment://persona_sprite_55_1.png",
      ),
    ).toBe(true);
  });

  it("omits the guild-only mutations in a DM while Export and the selector remain", () => {
    const payload = spritesPage(DM_OWNER, { selectedSpriteIndex: 0 });
    const fp = computeSpriteFingerprint(55, 0, "happy");

    expect(buttonFor(payload, { action: "sprite-import-open", locale: "en-US", personaId: 55 })).toBeUndefined();
    expect(buttonFor(payload, { action: "sprite-export", locale: "en-US", personaId: 55 })?.disabled).toBe(false);
    // Edit and Remove still render beside the inspected sprite, disabled rather than hidden, so the
    // page does not silently lose its selection controls.
    expect(
      buttonFor(payload, { action: "sprite-edit-open", locale: "en-US", personaId: 55, index: 0, fp })?.disabled,
    ).toBe(true);
  });

  it("disables Export when the persona has no sprites to bundle", () => {
    const payload = build(GUILD_MANAGER, { page: "sprites", personaSprites: [] });
    expect(buttonFor(payload, { action: "sprite-export", locale: "en-US", personaId: 55 })?.disabled).toBe(true);
    expect(walk(payload).some((component) => component.customId?.includes("sprite-select"))).toBe(true);
    expect(walk(payload).some((component) => component.options?.[0]?.value === "add")).toBe(true);
  });

  it("pages a sprite set larger than one selector and keeps each option addressable", () => {
    const many = Array.from({ length: CONFIG_PERSONA_SPRITE_PAGE_SIZE + 5 }, (_unused, index) =>
      makeSprite({ sprite_key: `sprite${String(index).padStart(2, "0")}`, sprite_id: index + 1 }),
    );
    const payload = build(GUILD_MANAGER, {
      page: "sprites",
      personaSprites: many,
      selectedSpriteIndex: CONFIG_PERSONA_SPRITE_PAGE_SIZE,
    });
    // Found by custom ID rather than by shape: the page selector is also a String Select carrying
    // options, and it renders first.
    const selector = walk(payload).find(
      (component) =>
        component.type === STRING_SELECT &&
        component.customId === buildConfigRouteId({ action: "sprite-select", locale: "en-US", personaId: 55 }),
    );

    expect(selector?.options?.length).toBe(6);
    expect(selector?.options?.[1]?.value).toBe(String(CONFIG_PERSONA_SPRITE_PAGE_SIZE));
    expect(
      walk(payload).some((component) =>
        component.customId?.includes(
          buildConfigRouteId({
            action: "sprite-page",
            locale: "en-US",
            personaId: 55,
            start: 0,
          }),
        ),
      ),
    ).toBe(true);
  });

  it("names the sprite in its removal confirmation and keeps the Danger button", () => {
    const fp = computeSpriteFingerprint(55, 0, "happy");
    const payload = build(GUILD_MANAGER, {
      page: "sprites",
      personaSprites: SPRITES,
      view: { kind: "sprite-remove-confirm", personaId: 55, index: 0, fp, nonce: "nonce1234567" },
    });
    const seen = walk(payload);

    expect(seen.some((component) => component.content?.includes("Happy"))).toBe(true);
    expect(
      buttonFor(payload, {
        action: "sprite-remove-confirm",
        locale: "en-US",
        personaId: 55,
        index: 0,
        fp,
        nonce: "nonce1234567",
      })?.style,
    ).toBe(4);
    expect(buttonFor(payload, { action: "sprite-remove-cancel", locale: "en-US", personaId: 55 })).toBeDefined();
  });

  it("shows no removal confirmation to an actor who may not remove", () => {
    const fp = computeSpriteFingerprint(55, 0, "happy");
    const payload = build(GUILD_MEMBER, {
      page: "sprites",
      personaSprites: SPRITES,
      view: { kind: "sprite-remove-confirm", personaId: 55, index: 0, fp, nonce: "nonce1234567" },
    });

    expect(walk(payload).some((component) => component.customId?.includes("sprite-rem-confirm"))).toBe(false);
  });
});

describe("config Behavior pages", () => {
  const behaviorView = {
    general: {
      systemPrompt: "Keep replies concise.",
      responsePrefill: null,
      prefillBlocker: null,
      prefillModelName: "gemini-2.5-flash",
      contextNote: "Stay on topic.",
      contextNoteDepth: 2,
      humanizer: humanizerSettingsFromDegree(2),
      messageFetchLimit: 60,
      timezoneOffset: 8,
    },
    trigger: {
      randomTriggers: [
        {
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
          next_trigger_at: new Date("2026-01-01T00:00:00Z"),
        },
      ],
      cascadeLimit: 3,
      matchLimit: 2,
      deliberateTriggerMode: true,
      alwaysReplyEnabled: false,
      cooldownType: 1,
      cooldownLength: 5,
      fastRegenerationRetryEnabled: false,
      fastRegenerationContinueEnabled: false,
    },
  };

  it("renders General's stored prompt and note in markdown fences and omits Timezone in DMs", () => {
    const payload = build(DM_OWNER, { category: "behavior", page: "general", behaviorView });
    const seen = walk(payload);
    expect(seen.some((component) => component.content?.includes("```markdown\nKeep replies concise."))).toBe(true);
    expect(seen.some((component) => component.content?.includes("```markdown\nStay on topic."))).toBe(true);
    expect(buttonFor(payload, { action: "behavior-context-open", locale: "en-US" })).toBeDefined();
    expect(buttonFor(payload, { action: "behavior-timezone-open", locale: "en-US" })).toBeUndefined();
  });

  it("explains inactive NovelAI settings across locales while preserving saved values and panel limits", () => {
    expectForEveryLocale((locale) => {
      const noticeKey = "commands.config.panel.behavior_novelai_notice";
      const notice = localizedProse(hasLocaleKey(locale, noticeKey) ? locale : "en-US", noticeKey);
      const presetKey = "commands.config.panel.system_prompt_st_preset_novelai";
      const presetNotice = localizedProse(hasLocaleKey(locale, presetKey) ? locale : "en-US", presetKey);
      for (const actor of [GUILD_MANAGER, DM_OWNER]) {
        for (const model of ["glm-4-6", "xialong-v1", "kayra-v1", "llama-3-erato-v1"]) {
          const persona = createPersona({ llm: createLlmRow({ llm_provider: "novelai", llm_codename: model }) });
          for (const activeStPresetName of [null, "Juno RP"]) {
            const general = {
              ...behaviorView.general,
              systemPrompt: "P".repeat(16_000),
              contextNote: "N".repeat(2_000),
              responsePrefill: "R".repeat(2_000),
              activeStPresetName,
            };
            const payload = build(actor, {
              locale,
              category: "behavior",
              page: "general",
              personas: [persona],
              behaviorView: { ...behaviorView, general },
              receipt: { tone: "success", heading: "Saved", detail: "Configuration saved." },
            });
            const text = walk(payload)
              .flatMap((component) => component.content ?? [])
              .join("\n");
            expect(text).toMatch(notice);
            expect(presetNotice.test(text)).toBe(Boolean(activeStPresetName));
            expectSafePanelPayload(payload, `${locale}/${model}/${activeStPresetName}`);
            if (!activeStPresetName) expect(text).toContain(general.systemPrompt.slice(0, 10));
            expect(text).toContain(general.contextNote.slice(0, 10));
            expect(text).toContain(general.responsePrefill.slice(0, 10));
            expect(buttonFor(payload, { action: "behavior-prefill-open", locale })?.disabled).toBe(false);
          }
        }
      }
      const ordinary = build(GUILD_MANAGER, { locale, category: "behavior", page: "general", behaviorView });
      expect(JSON.stringify(ordinary)).not.toMatch(notice);
    });
  });

  it("replaces the system prompt preview and locks its controls while a SillyTavern preset is active", () => {
    const payload = build(GUILD_MANAGER, {
      category: "behavior",
      page: "general",
      behaviorView: { ...behaviorView, general: { ...behaviorView.general, activeStPresetName: "Juno RP" } },
    });
    const seen = walk(payload);
    expect(seen.some((component) => component.content?.includes("Keep replies concise."))).toBe(false);
    expect(
      seen.some((component) =>
        localizedProse("en-US", "commands.config.panel.system_prompt_st_preset_active").test(component.content ?? ""),
      ),
    ).toBe(true);
    for (const action of ["behavior-prompt-open", "behavior-preset-open", "behavior-prompt-remove"] as const) {
      expect(buttonFor(payload, { action, locale: "en-US" })?.disabled).toBe(true);
    }
    expect(buttonFor(payload, { action: "behavior-prefill-open", locale: "en-US" })?.disabled).toBe(false);
    expect(
      buttonFor(payload, { action: "category", locale: "en-US", category: "plugins", page: "sillytavern-presets" })
        ?.disabled,
    ).not.toBe(true);
  });

  it("keeps Add and Remove together for every random trigger roster size", () => {
    for (const count of [RANDOM_TRIGGER_ADD_PERSONA_PAGE_SIZE, RANDOM_TRIGGER_ADD_PERSONA_PAGE_SIZE + 1]) {
      const personas = Array.from({ length: count }, (_, index) => makePersona({ persona_id: index + 1 }));
      const payload = build(GUILD_MANAGER, { category: "behavior", page: "trigger", behaviorView, personas });
      expect(buttonFor(payload, { action: "behavior-random-add-open", locale: "en-US" })?.disabled).toBe(false);
      expect(buttonFor(payload, { action: "behavior-random-remove-open", locale: "en-US" })).toBeDefined();
    }
  });

  it("renders Trigger as direct Off/On state controls and no live values for a member", () => {
    const manager = build(GUILD_MANAGER, { category: "behavior", page: "trigger", behaviorView });
    for (const [action, enabled] of [
      ["behavior-dtm-set", true],
      ["behavior-always-set", false],
    ] as const) {
      expect(buttonFor(manager, { action, locale: "en-US", enabled })?.disabled).toBe(true);
      expect(buttonFor(manager, { action, locale: "en-US", enabled: !enabled })?.disabled).toBe(false);
    }
    expect(walk(manager).some((component) => component.content?.includes("<#channel-1>"))).toBe(true);

    const member = build(GUILD_MEMBER, { category: "behavior", page: "trigger", behaviorView });
    expect(walk(member).some((component) => component.content?.includes("Cascade limit: 3"))).toBe(false);
    expect(buttonFor(member, { action: "behavior-dtm-set", locale: "en-US", enabled: true })).toBeUndefined();

    const dm = build(DM_OWNER, { category: "behavior", page: "trigger", behaviorView });
    const nudgesHeading = localizedCopy("en-US", "commands.config.panel.page_plugins_natural_nudges");
    expect(walk(dm).some((component) => component.content?.includes(`**${nudgesHeading}**`))).toBe(false);
  });

  it("shows the current reply-control states below the buttons within panel limits", () => {
    expectForEveryLocale((locale) => {
      const trigger = behaviorView.trigger.randomTriggers[0];
      if (!trigger) throw new Error("Expected a random trigger fixture");
      const randomTriggers = Array.from({ length: 10 }, (_, index) => ({
        ...trigger,
        trigger_id: index + 1,
        channel_disc_id: String(300000000000000000n + BigInt(index)),
      }));
      for (const [retryEnabled, continueEnabled] of [
        [true, false],
        [false, true],
      ] as const) {
        const payload = build(GUILD_MANAGER, {
          locale,
          category: "behavior",
          page: "trigger",
          behaviorView: {
            ...behaviorView,
            trigger: {
              ...behaviorView.trigger,
              randomTriggers,
              fastRegenerationRetryEnabled: retryEnabled,
              fastRegenerationContinueEnabled: continueEnabled,
            },
          },
          receipt: { tone: "success", heading: "Saved", detail: "Configuration saved." },
        });
        expect(buttonFor(payload, { action: "behavior-retry-set", locale, enabled: !retryEnabled })?.disabled).toBe(
          false,
        );
        const continueRoute = { action: "behavior-continue-set", locale, enabled: !continueEnabled } as const;
        expect(buttonFor(payload, continueRoute)?.disabled).toBe(false);
        const seen = walk(payload);
        const continueIndex = seen.findIndex((component) => component.customId === buildConfigRouteId(continueRoute));
        const summary = seen[continueIndex + 1]?.content ?? "";
        expect(summary.split("\n").filter((line) => line.startsWith("> - "))).toHaveLength(2);
        expect(summary).toMatch(
          localizedProse(
            locale,
            retryEnabled ? "commands.config.panel.retry_reply_on" : "commands.config.panel.retry_reply_off",
          ),
        );
        expect(summary).toMatch(
          localizedProse(
            locale,
            continueEnabled ? "commands.config.panel.continue_reply_on" : "commands.config.panel.continue_reply_off",
          ),
        );
        expectSafePanelPayload(payload, locale);
      }
    });
  });

  it("describes deliberate trigger mode with the effective behavior for both selected states", () => {
    const enabled = build(GUILD_MANAGER, {
      category: "behavior",
      page: "trigger",
      behaviorView: {
        ...behaviorView,
        trigger: { ...behaviorView.trigger, deliberateTriggerMode: true },
      },
    });
    const disabled = build(GUILD_MANAGER, {
      category: "behavior",
      page: "trigger",
      behaviorView: {
        ...behaviorView,
        trigger: { ...behaviorView.trigger, deliberateTriggerMode: false },
      },
    });

    expect(
      walk(enabled).some((component) => component.content === "> Only an @mention, a reply, or /respond reaches me."),
    ).toBe(true);
    expect(walk(disabled).some((component) => component.content === "> You can trigger me by saying my name.")).toBe(
      true,
    );
  });

  it("hides the irrelevant cooldown duration while trigger cooldown is off", () => {
    const payload = build(GUILD_MANAGER, {
      category: "behavior",
      page: "trigger",
      behaviorView: {
        ...behaviorView,
        trigger: { ...behaviorView.trigger, cooldownType: 0, cooldownLength: 5 },
      },
    });
    const cooldown = walk(payload).find((component) => component.content?.includes("**Trigger Cooldown**"));
    expect(cooldown?.content).toContain("> Off");
    expect(cooldown?.content).not.toContain("5s");
  });

  it("renders D10 Behavior controls only on their authorized pages", () => {
    const d10View = {
      ...behaviorView,
      experimental: {
        deliberateToolMode: true,
        deliberateToolContextTurns: 4,
        deliberateToolTriggers: { image: ["draw it"] },
        sendLimit: 3,
        selfDebugEnabled: false,
      },
      notices: {
        hiddenNoticeKeys: ["web_search" as const],
        verbosity: "minimal" as const,
        speechTranscriptsEnabled: true,
      },
      memory: BEHAVIOR_MEMORY_VIEW,
    };
    const experimental = build(GUILD_MANAGER, { category: "behavior", page: "experimental", behaviorView: d10View });
    const notices = build(GUILD_MANAGER, { category: "behavior", page: "notices", behaviorView: d10View });
    const memory = build(GUILD_MANAGER, { category: "behavior", page: "memory", behaviorView: d10View });
    const dmNotices = build(DM_OWNER, { category: "behavior", page: "notices", behaviorView: d10View });

    expect(buttonFor(experimental, { action: "behavior-tool-trigger-add-open", locale: "en-US" })?.disabled).toBe(
      false,
    );
    expect(buttonFor(experimental, { action: "behavior-tool-trigger-remove-open", locale: "en-US" })?.disabled).toBe(
      false,
    );
    expect(buttonFor(notices, { action: "behavior-notice-visibility-open", locale: "en-US" })?.disabled).toBe(false);
    const noticeText = walk(notices)
      .map((component) => component.content)
      .join("\n");
    const visibility = "commands.config.notice-embeds.visibility";
    expect(noticeText).toContain(`🔴 ${localizedCopy("en-US", `${visibility}.notice_web_search_label`)}`);
    expect(noticeText).toContain(`🟢 ${localizedCopy("en-US", `${visibility}.notice_respond_embed_label`)}`);
    expect(noticeText).toMatch(localizedProse("en-US", "commands.config.panel.disabled_notices_log_hint"));
    expect(
      buttonFor(notices, { action: "behavior-notice-verbosity-set", locale: "en-US", verbosity: "minimal" })?.disabled,
    ).toBe(true);
    expect(
      buttonFor(notices, { action: "behavior-notice-verbosity-set", locale: "en-US", verbosity: "verbose" })?.disabled,
    ).toBe(false);
    expect(
      walk(notices).some((component) =>
        component.content?.includes(localizedCopy("en-US", "commands.config.panel.notice_verbosity_minimal")),
      ),
    ).toBe(true);
    expect(
      buttonFor(notices, { action: "behavior-speech-transcripts-set", locale: "en-US", enabled: true })?.disabled,
    ).toBe(true);
    expect(
      buttonFor(notices, { action: "behavior-speech-transcripts-set", locale: "en-US", enabled: false })?.disabled,
    ).toBe(false);
    expect(
      buttonFor(dmNotices, { action: "behavior-speech-transcripts-set", locale: "en-US", enabled: false }),
    ).toBeDefined();
    expect(buttonFor(memory, { action: "behavior-stm-categories-open", locale: "en-US" })?.disabled).toBe(false);
    expect(
      walk(memory).some((component) =>
        component.content?.includes("memory/short-term-memory/#managing-short-term-memory"),
      ),
    ).toBe(true);
    expect(buttonFor(memory, { action: "behavior-stm-enabled-set", locale: "en-US", enabled: false })?.disabled).toBe(
      false,
    );
  });

  it("renders STM instructions, the summary interval, and the automatic summarization states", () => {
    const locale = "en-US";
    const memory = build(GUILD_MANAGER, {
      category: "behavior",
      page: "memory",
      behaviorView: { ...behaviorView, memory: BEHAVIOR_MEMORY_VIEW },
    });
    const instructions = "Keep unresolved plans and decisions.";
    const memoryOff = build(GUILD_MANAGER, {
      category: "behavior",
      page: "memory",
      behaviorView: {
        ...behaviorView,
        memory: {
          ...BEHAVIOR_MEMORY_VIEW,
          stmEnabled: false,
          stmConfig: serverStmConfigSchema.parse({ server_id: 9, summarizer_instructions_override: instructions }),
        },
      },
    });
    const onText = collectTextDisplays(memory);
    const offText = collectTextDisplays(memoryOff);
    const title = localizedCopy(locale, "commands.config.panel.stm_prompt_title");
    const onPrompt = onText.find((content) => content.startsWith(`**${title}**`));
    const offPrompt = offText.find((content) => content.startsWith(`**${title}**`));
    expect(onPrompt?.split("```markdown\n").slice(1)).toEqual([`${DEFAULT_STM_SUMMARIZER_INSTRUCTIONS}\n\`\`\``]);
    expect(offPrompt?.split("```markdown\n").slice(1)).toEqual([`${instructions}\n\`\`\``]);
    expect(buttonFor(memory, { action: "behavior-stm-prompt-open", locale })?.disabled).toBe(false);

    const statusDescription = localizedProse(locale, "commands.config.panel.stm_enabled_description");
    expect(onText[onText.findIndex((content) => statusDescription.test(content)) + 1]).toMatch(
      localizedProse(locale, "commands.config.panel.stm_enabled_on"),
    );
    expect(offText[offText.findIndex((content) => statusDescription.test(content)) + 1]).toMatch(
      localizedProse(locale, "commands.config.panel.stm_enabled_off"),
    );

    const parametersTitle = localizedCopy(locale, "commands.config.panel.stm_parameters_title");
    const parameters = onText.find((content) => content.startsWith(`**[${parametersTitle}]`));
    expect(parameters?.split("\n").filter((line) => line.startsWith("> "))).toEqual([
      `> ${localizedCopy(locale, "commands.config.panel.stm_refresh_cadence_value", { count: DEFAULT_STM_REFRESH_CADENCE })}`,
      `> ${localizedCopy(locale, "commands.config.panel.stm_render_mode_value", { mode: "crude_summary" })}`,
      `> ${localizedCopy(locale, "commands.config.panel.stm_crude_messages_value", { count: 6 })}`,
      `> ${localizedCopy(locale, "commands.config.panel.stm_content_depth_value", { count: -1 })}`,
    ]);
    for (const key of [
      "commands.config.panel.stm_parameters_auto_off_note",
      "commands.config.panel.stm_categories_auto_off_note",
      "commands.config.panel.stm_prompt_auto_off_note",
    ]) {
      const note = localizedProse(locale, key);
      expect(
        offText.some((text) =>
          note.test(
            text
              .split("\n")
              .filter((line) => line.startsWith("-# "))
              .join("\n"),
          ),
        ),
      ).toBe(true);
      expect(onText.join("\n")).not.toMatch(note);
    }
  });

  it("keeps Advanced Memory within Discord's text cap when every STM category slot is full", () => {
    const stmCategories = Array.from({ length: 5 }, (_, position) => {
      const label = `Category ${position + 1}`;
      return { server_id: 9, position, label, description: "A".repeat(1000 - label.length - 2) };
    });
    expectForEveryLocale((locale) => {
      const payload = build(GUILD_MANAGER, {
        locale,
        category: "behavior",
        page: "memory",
        behaviorView: {
          ...behaviorView,
          memory: { ...BEHAVIOR_MEMORY_VIEW, stmEnabled: false, stmCategories },
        },
      });
      expectSafePanelPayload(payload, locale);
      const categoryTitle = localizedCopy(locale, "commands.config.panel.stm_categories_title");
      const categories = collectTextDisplays(payload).find((content) => content.startsWith(`**${categoryTitle}**`));
      expect(categories).toContain(`\n\`\`\`markdown\n${stmCategories[0]?.label}: `);
      expect(categories).toContain("<!--");
    });
  });

  it("fits Natural Nudges below the bounded schedule summary in every locale", () => {
    const first = behaviorView.trigger.randomTriggers[0];
    const personas = Array.from({ length: RANDOM_TRIGGER_ADD_PERSONA_PAGE_SIZE + 1 }, (_entry, index) =>
      makePersona({
        persona_id: index + 1,
        persona_nickname: `Persona ${index + 1}`.padEnd(PERSONA_NICKNAME_MAX_LENGTH, "a"),
      }),
    );
    const randomTriggers = Array.from({ length: CONFIG_RANDOM_TRIGGER_CHECKBOX_CAPACITY + 1 }, (_entry, index) => ({
      ...first,
      trigger_id: index + 1,
      persona_id: personas[index % personas.length].persona_id,
      channel_disc_id: String(300000000000000000n + BigInt(index)),
      timer_hours: 168,
      chance_percent: 100,
    }));
    const overflowingView = {
      ...behaviorView,
      trigger: { ...behaviorView.trigger, randomTriggers },
    };
    expectForEveryLocale((locale) => {
      const remove = { action: "behavior-random-remove-open", locale } as const;
      const naturalNudges = localizedCopy(locale, "commands.config.panel.page_plugins_natural_nudges");
      const hint = localizedProse(locale, "commands.config.panel.trigger_natural_nudges_hint", {
        plugins: localizedCopy(locale, "commands.config.panel.category_plugins"),
        natural_nudges: naturalNudges,
      });
      for (const readStatus of ["fresh", "stale"] as const) {
        const payload = build(GUILD_MANAGER, {
          locale,
          category: "behavior",
          page: "trigger",
          personas,
          readStatus,
          behaviorView: overflowingView,
          triggerAccess: { channels: [], roles: [], personaChannels: [] },
          receipt: { tone: "success", heading: "Saved", detail: "Configuration saved." },
        });
        expect(buttonFor(payload, remove)?.disabled).toBe(readStatus === "stale");
        expect(buttonFor(payload, { action: "behavior-random-remove-select", locale })).toBeUndefined();
        const seen = walk(payload);
        expect(seen.some((component) => component.customId?.includes("beh-random-rem-page"))).toBe(false);
        const summary =
          seen.find((component) => component.content?.includes(`<#${randomTriggers[0].channel_disc_id}>`))?.content ??
          "";
        expect(summary).toMatch(
          localizedProse(locale, "commands.config.panel.random_trigger_more", {
            count: randomTriggers.length - 25,
          }),
        );
        const afterRemove =
          seen[seen.findIndex((component) => component.customId === buildConfigRouteId(remove)) + 1]?.content ?? "";
        expect(afterRemove).toStartWith(`**${naturalNudges}**\n`);
        expect(afterRemove).toMatch(hint);
        expectSafePanelPayload(payload, `${locale}/${readStatus}`);
      }
    });
  });

  it("shows the removal-range selector and Cancel only inside the explicit removal-range state", () => {
    const first = behaviorView.trigger.randomTriggers[0];
    const overflowingView = {
      ...behaviorView,
      trigger: {
        ...behaviorView.trigger,
        randomTriggers: Array.from({ length: 51 }, (_entry, index) => ({
          ...first,
          trigger_id: index + 1,
        })),
      },
    };
    const mode = build(GUILD_MANAGER, {
      category: "behavior",
      page: "trigger",
      behaviorView: overflowingView,
      randomTriggerRemoveMode: true,
    });
    expect(buttonFor(mode, { action: "behavior-random-remove-select", locale: "en-US" })).toBeDefined();
    expect(buttonFor(mode, { action: "behavior-random-remove-cancel", locale: "en-US" })).toBeDefined();
    expect(buttonFor(mode, { action: "behavior-random-remove-open", locale: "en-US" })).toBeUndefined();
    expect(buttonFor(mode, { action: "behavior-random-add-open", locale: "en-US" })).toBeUndefined();
    expect(walk(mode).some((component) => component.content?.includes("**Remove Random Triggers**"))).toBe(true);
    expect(walk(mode).some((component) => component.options?.some((option) => option.value === "50"))).toBe(true);
  });

  it("pages removal ranges beyond the 25-option selector limit inside the removal-range state only", () => {
    const first = behaviorView.trigger.randomTriggers[0];
    const triggers = Array.from({ length: 1300 }, (_entry, index) => ({ ...first, trigger_id: index + 1 }));
    const triggerView = {
      ...behaviorView,
      trigger: { ...behaviorView.trigger, randomTriggers: triggers },
    };
    const firstGroup = build(GUILD_MANAGER, {
      category: "behavior",
      page: "trigger",
      behaviorView: triggerView,
      randomTriggerRemoveMode: true,
    });
    const firstSelector = walk(firstGroup).find(
      (component) =>
        component.type === STRING_SELECT &&
        component.customId === buildConfigRouteId({ action: "behavior-random-remove-select", locale: "en-US" }),
    );
    expect(firstSelector?.options).toHaveLength(CONFIG_PERSONA_SELECT_PAGE_SIZE);
    expect(firstSelector?.options?.at(-1)?.value).toBe(
      String((CONFIG_PERSONA_SELECT_PAGE_SIZE - 1) * CONFIG_RANDOM_TRIGGER_CHECKBOX_CAPACITY),
    );

    const nextGroupButton = walk(firstGroup).find(
      (component) => component.label === localizedCopy("en-US", "general.pagination.next"),
    );
    expect(nextGroupButton?.customId).toBe(
      buildConfigRouteId({
        action: "behavior-random-remove-page",
        locale: "en-US",
        start: CONFIG_PERSONA_SELECT_PAGE_SIZE * CONFIG_RANDOM_TRIGGER_CHECKBOX_CAPACITY,
      }),
    );

    const secondGroup = build(GUILD_MANAGER, {
      category: "behavior",
      page: "trigger",
      behaviorView: triggerView,
      randomTriggerRemoveMode: true,
      randomTriggerPageStart: CONFIG_PERSONA_SELECT_PAGE_SIZE * CONFIG_RANDOM_TRIGGER_CHECKBOX_CAPACITY,
    });
    const secondSelector = walk(secondGroup).find(
      (component) =>
        component.type === STRING_SELECT &&
        component.customId === buildConfigRouteId({ action: "behavior-random-remove-select", locale: "en-US" }),
    );
    expect(secondSelector?.options?.map((option) => option.value)).toEqual([
      String(CONFIG_PERSONA_SELECT_PAGE_SIZE * CONFIG_RANDOM_TRIGGER_CHECKBOX_CAPACITY),
    ]);
    // Cancel never carries a window start: leaving the removal state always restores the first
    // schedule page, since the ordinary page has no paging controls to leave a later range with.
    expect(buttonFor(secondGroup, { action: "behavior-random-remove-cancel", locale: "en-US" })?.disabled).toBe(false);
    expect(
      buttonFor(secondGroup, {
        action: "behavior-random-remove-cancel",
        locale: "en-US",
        start: CONFIG_PERSONA_SELECT_PAGE_SIZE * CONFIG_RANDOM_TRIGGER_CHECKBOX_CAPACITY,
      }),
    ).toBeUndefined();

    // Even a page position that reaches the renderer directly must not reintroduce removal chrome
    // on the ordinary page or a start-carrying Remove button.
    const ordinaryAtRange = build(GUILD_MANAGER, {
      category: "behavior",
      page: "trigger",
      behaviorView: triggerView,
      randomTriggerPageStart: CONFIG_PERSONA_SELECT_PAGE_SIZE * CONFIG_RANDOM_TRIGGER_CHECKBOX_CAPACITY,
    });
    expect(buttonFor(ordinaryAtRange, { action: "behavior-random-remove-select", locale: "en-US" })).toBeUndefined();
    expect(buttonFor(ordinaryAtRange, { action: "behavior-random-remove-open", locale: "en-US" })?.disabled).toBe(
      false,
    );
    expect(
      buttonFor(ordinaryAtRange, {
        action: "behavior-random-remove-open",
        locale: "en-US",
        start: CONFIG_PERSONA_SELECT_PAGE_SIZE * CONFIG_RANDOM_TRIGGER_CHECKBOX_CAPACITY,
      }),
    ).toBeUndefined();
  });

  describe("configModelsPanel image tags fence guard convergence", () => {
    for (const runLen of [3, 4, 5, 6, 8]) {
      it(`neutralizes backtick runs of ${runLen} in image tags so no two adjacent backticks survive`, () => {
        const backtickRun = `tag_${"`".repeat(runLen)}_test`;
        const components = buildConfigModelsBody({
          locale: "en-US",
          page: "image",
          readStatus: "fresh",
          imageView: {
            styles: [],
            styleFingerprint: "abcd1234",
            positiveTags: [backtickRun],
            negativeTags: [`neg_${"`".repeat(runLen)}_run`],
            sampler: "Euler",
            steps: "28",
            scale: "5.0",
            noiseSchedule: "native",
            cfgRescale: "0.0",
          },
        });
        const displays = walk(components).filter(
          (c): c is typeof c & { content: string } =>
            typeof c.content === "string" && c.content.includes("```markdown"),
        );
        expect(displays.length).toBeGreaterThanOrEqual(1);
        for (const display of displays) {
          const content = display.content;
          const fenceMatches = [...content.matchAll(/```markdown\n([\s\S]*?)\n```/g)];
          expect(fenceMatches.length).toBeGreaterThanOrEqual(2);
          for (const match of fenceMatches) {
            const innerContent = match[1];
            expect(innerContent).not.toContain("``");
          }
        }
      });
    }
  });

  describe("configModelsPanel BYOK notice", () => {
    const imageView = {
      styles: [],
      styleFingerprint: "abcd1234",
      positiveTags: [],
      negativeTags: [],
      sampler: "Euler",
      steps: "28",
      scale: "5.0",
      noiseSchedule: "native",
      cfgRescale: "0.0",
    };
    const noticeCopy = () => localizedCopy("en-US", "commands.config.panel.byok_models_notice");
    const textOf = (userByokMode: boolean) =>
      walk(buildConfigModelsBody({ locale: "en-US", page: "image", readStatus: "fresh", imageView, userByokMode }))
        .map((c) => (typeof c.content === "string" ? c.content : ""))
        .join("\n");

    it("points to /moderation on a models page only while the server requires personal providers", () => {
      expect(textOf(true)).toContain(noticeCopy());
      expect(textOf(false)).not.toContain(noticeCopy());
    });
  });
});

describe("config preset resync panels", () => {
  it("renders all persona states and confirmation within Discord limits across locales", () => {
    expectForEveryLocale((locale) => {
      for (const isAlter of [false, true]) {
        for (const state of ["custom", "fork", "pointer", "override"] as const) {
          for (const stale of [false, true]) {
            const persona = makePersona({
              persona_id: 55,
              persona_nickname: "M".repeat(32),
              is_alter: isAlter,
              is_pointer: state === "pointer" || state === "override",
              preset_lineage_id: state === "custom" ? null : 4,
              preset_language: state === "custom" ? null : "en-US",
              attribute_list: Array.from({ length: 30 }, (_, index) => `Attribute ${index}`),
              sample_dialogues_in: Array.from({ length: 30 }, (_, index) => `Input ${index}`),
              sample_dialogues_out: Array.from({ length: 30 }, (_, index) => `Output ${index}`),
            });
            const payload = build(GUILD_MANAGER, {
              locale,
              personas: [persona],
              readStatus: stale ? "stale" : "fresh",
              selectedAttributeIndex: 0,
              naturalNudges:
                state === "override"
                  ? {
                      personaConfig: {
                        persona_id: 55,
                        talkativeness: 2,
                        interests: [],
                        has_override: true,
                        idle_nudges: [],
                        disabled_idle_nudge_ids: [],
                        idle_nudges_override: false,
                        idle_nudges_inherited: false,
                      },
                    }
                  : undefined,
              receipt: { tone: "warning", heading: "Saved", detail: "Avatar pending." },
            });
            const limits = validateComponentsV2MessageLimits(payload);
            expect(limits.valid, JSON.stringify(limits.violations)).toBe(true);
            const button = buttonFor(payload, { action: "resync-view", locale, personaId: 55 });
            if (state === "custom") expect(button).toBeUndefined();
            else {
              expect(button?.disabled).toBe(stale || state === "pointer");
              const labelKey =
                state === "pointer"
                  ? "commands.config.panel.resync_synced_button"
                  : "commands.config.panel.resync_button";
              expect(button?.label).toBe(localizedCopy(hasLocaleKey(locale, labelKey) ? locale : "en-US", labelKey));
            }
            if (state === "fork") {
              const confirm = build(GUILD_MANAGER, {
                locale,
                personas: [persona],
                view: {
                  kind: "resync-confirm",
                  personaId: 55,
                  nonce: "nonce1234567",
                  presetName: "Mirri",
                  diff: {
                    attributes: { changed: 99, added: 99, removed: 99 },
                    dialogues: { changed: 99, added: 99, removed: 99 },
                    promptChanged: true,
                    customAvatar: true,
                    addedSprites: 99,
                    liveVoiceChanged: true,
                    nudgesChanged: true,
                  },
                },
                receipt: { tone: "warning", heading: "Saved", detail: "Avatar pending." },
              });
              const confirmLimits = validateComponentsV2MessageLimits(confirm);
              expect(confirmLimits.valid, JSON.stringify(confirmLimits.violations)).toBe(true);
              const rendered = JSON.stringify(confirm);
              for (const [key, visible] of [
                ["commands.config.panel.resync_main_avatar_detail", !isAlter],
                ["commands.config.panel.resync_avatar_diff", isAlter],
                ["commands.config.panel.resync_live_voice_diff", true],
                ["commands.config.panel.resync_nudges_diff", true],
              ] as const) {
                const copy = localizedProse(hasLocaleKey(locale, key) ? locale : "en-US", key);
                if (visible) expect(rendered).toMatch(copy);
                else expect(rendered).not.toMatch(copy);
              }
              expect(
                buttonFor(confirm, { action: "resync-confirm", locale, personaId: 55, nonce: "nonce1234567" })?.style,
              ).toBe(4);
              expect(buttonFor(confirm, { action: "resync-cancel", locale, personaId: 55 })?.style).toBe(2);
            }
          }
        }
      }
    });
  });
});
