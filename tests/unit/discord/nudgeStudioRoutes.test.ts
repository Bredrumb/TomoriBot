import { computePersonaNudgeFingerprint } from "@/modules/natural-nudges/db/types";
import { beforeAll, describe, expect, it, mock, spyOn } from "bun:test";
import type { Client } from "discord.js";
import { DISCORD_LOCALES } from "@/constants/locales";
import { CUSTOM_IDLE_NUDGE_LIMIT } from "@/modules/natural-nudges/db/types";
import {
  buildNudgeStudioRouteId,
  nudgeStudioFieldId,
  parseNudgeStudioRoute,
  type NudgeStudioRoute,
} from "@/modules/natural-nudges/discord/studioCatalog";
import {
  idleNudgeContentFromDefinition,
  loadNudgeStudioView,
  nextAvailability,
  nudgeStudioOperations,
  type NudgeStudioView,
  type StudioWriteResult,
} from "@/modules/natural-nudges/discord/studioOperations";
import { naturalNudgeRepository } from "@/modules/natural-nudges/db/repositories";
import { defaultServerNaturalNudgeConfig, type PersonaNaturalNudgeConfig } from "@/modules/natural-nudges/db/types";
import {
  createNudgeStudioInteractionRoute,
  type NudgeStudioRouteDependencies,
} from "@/modules/natural-nudges/discord/studioRoutes";
import { BUILTIN_IDLE_NUDGES, customIdleNudgeDefinition } from "@/modules/natural-nudges/runtime/idleNudges";
import { parseInteractionRoute, type GlobalRoutableInteraction } from "@/utils/discord/interactions/routeRegistry";
import { DISCORD_CUSTOM_ID_MAX } from "@/utils/discord/ui/componentsV2Limits";
import { paginatePersonas, personaPageLabel } from "@/utils/persona/personaPages";
import { initializeLocalizer } from "@/utils/text/localizer";
import { createCustomIdleNudge, createLlmRow, createPersona } from "../../helpers/fixtures";
import { expectForEveryLocale, localizedCopy, localizedProse } from "../../helpers/localeCases";
import { collectTextDisplays } from "../../helpers/panelLimits";
import { formButton, formPersonas } from "../../helpers/personaFormPages";
import { assertWithinDiscordLimits } from "../../helpers/rawModalLimits";
import { createRouteInteraction } from "../../helpers/routeInteraction";

const NONCE = "nonce1234567";

beforeAll(async () => initializeLocalizer());

const PERSONA_KEY = "persona:2:n0";

function view(customCount = 1): NudgeStudioView {
  const custom = createCustomIdleNudge({ custom_idle_nudge_id: 7, category: "ping_user" });
  return {
    category: "ping_user",
    entries: [
      ...BUILTIN_IDLE_NUDGES.filter((definition) => definition.category === "ping_user").map((definition) => ({
        definition,
        enabled: true,
      })),
      { definition: customIdleNudgeDefinition(custom), enabled: true, custom, scope: [2] },
      {
        definition: {
          key: PERSONA_KEY,
          category: "ping_user",
          title: "Juno check-in",
          brief: "Have {persona} check on {target}.",
          agendaHint: null,
          prerequisites: [],
          recommendedTools: [],
          builtIn: false,
          ownerPersonaId: 2,
        },
        enabled: true,
      },
    ],
    customCount,
    personaNames: new Map([[2, "Juno"]]),
  };
}

function personaEntryFingerprint(): string {
  const entry = view().entries.find((entry) => entry.definition.ownerPersonaId === 2);
  if (!entry) throw new Error("Missing persona entry");
  return computePersonaNudgeFingerprint(2, idleNudgeContentFromDefinition(entry.definition));
}

function harness(overrides: Partial<NudgeStudioRouteDependencies> = {}) {
  const snapshots = new Map<string, string[]>();
  const result = { current: "success" as StudioWriteResult };
  const operations = {
    addCustomIdleNudge: mock(async () => result.current),
    updateCustomIdleNudge: mock(async () => result.current),
    updatePersonaIdleNudge: mock(async () => result.current),
    setPersonaIdleNudgeAvailability: mock(async () => result.current),
    removePersonaIdleNudges: mock(async () => result.current),
    setIdleNudgeAvailability: mock(async () => result.current),
    removeCustomIdleNudges: mock(async () => result.current),
  };
  const showModal = mock(async (...args: Parameters<NudgeStudioRouteDependencies["showModal"]>) => {
    await (args[0].showModal as (payload: unknown) => Promise<void>)(args[1]);
  });
  const recordAction = mock(async () => {});
  const studioView = { current: view() };
  const checkboxValues = new Map<string, string[]>();
  const selectValues = new Map<string, string[]>();
  const route = createNudgeStudioInteractionRoute({
    resolveScope: async () => ({
      serverId: 1,
      personas: [createPersona(), createPersona({ persona_id: 2, persona_nickname: "Juno" })],
    }),
    loadView: async () => studioView.current,
    operations,
    showModal,
    takeCheckboxValues: (_id, customId) => checkboxValues.get(customId),
    takeSelectValues: (_id, customId) => selectValues.get(customId),
    storeSnapshot: (nonce, values) => snapshots.set(nonce, [...values]),
    takeSnapshot: (nonce) => {
      const values = snapshots.get(nonce);
      snapshots.delete(nonce);
      return values;
    },
    recordAction,
    createNonce: () => NONCE,
    ...overrides,
  });
  const dispatch = async (
    target: NudgeStudioRoute | string,
    kind: "button" | "string-select" | "modal",
    options: { values?: string[]; fields?: Record<string, string>; isManager?: boolean } = {},
  ) => {
    const customId = typeof target === "string" ? target : buildNudgeStudioRouteId(target);
    const interaction = createRouteInteraction({ customId, kind, ...options });
    const parsed = parseInteractionRoute(customId);
    if (!parsed) throw new Error("Invalid fixture route");
    await route.execute({} as Client, interaction as unknown as GlobalRoutableInteraction, parsed);
    return interaction;
  };
  return { dispatch, operations, showModal, recordAction, snapshots, checkboxValues, selectValues, studioView, result };
}

const base = { locale: "en-US", category: "ping_user" } as const;

function availabilityHarness(count: number, overrides: Partial<NudgeStudioRouteDependencies> = {}) {
  const personas = formPersonas(count).map((persona) => ({ ...persona, server_id: 1 }));
  const h = harness({ resolveScope: async () => ({ serverId: 1, personas }), ...overrides });
  const open = (key = "custom:7") =>
    h.dispatch({ ...base, action: "toggle-open", page: 0 }, "string-select", { values: [key] });
  return { ...h, personas, open };
}

describe("Nudge Studio availability pages", () => {
  it("opens all 50 personas directly in their original order", async () => {
    const h = availabilityHarness(50);
    const interaction = await h.open();
    expect(interaction.calls[0]?.method).toBe("showModal");
    const modal = h.showModal.mock.calls[0][1];
    assertWithinDiscordLimits(modal, modal.custom_id);
    expect(modal.components[0].description).toBe(
      localizedCopy(base.locale, "commands.nudge-studio.toggle_group_description"),
    );
    expect(modal.components.flatMap((row) => row.component?.options?.map((option) => option.value))).toEqual(
      h.personas.map((persona) => String(persona.persona_id)),
    );
  });

  it.each([51, 200])("reaches each of %i personas once with the current defaults", async (count) => {
    const h = availabilityHarness(count);
    const open = await h.open();
    expect(open.calls[0]?.method).toBe("deferUpdate");
    expect(h.showModal).not.toHaveBeenCalled();
    const picker = open.edits[0];
    const body = collectTextDisplays(picker).join("\n");
    expect(body).toContain(createCustomIdleNudge().title);
    expect(body).toMatch(localizedProse(base.locale, "commands.nudge-studio.toggle_page_question"));
    expect(body).not.toMatch(localizedProse(base.locale, "commands.nudge-studio.custom_intro"));
    const pages = paginatePersonas(h.personas, base.locale, 50);
    const seen: string[] = [];
    for (const [index, page] of pages.entries()) {
      const button = formButton(picker, personaPageLabel(page, base.locale));
      const click = await h.dispatch(button.customId, "button");
      expect(click.calls[0]?.method).toBe("showModal");
      expect(click.edits).toHaveLength(0);
      const modal = h.showModal.mock.calls[index][1];
      assertWithinDiscordLimits(modal, button.label);
      expect(modal.components[0].description).toBe(
        localizedCopy(base.locale, "commands.nudge-studio.toggle_page_description"),
      );
      const choices = modal.components.flatMap((row) => row.component?.options ?? []);
      expect(choices).toEqual(
        page.personas.map((persona) => ({
          value: String(persona.persona_id),
          label: persona.persona_nickname,
          default: persona.persona_id === 2,
        })),
      );
      expect(h.snapshots.get(NONCE)).toEqual(choices.map((choice) => choice.value));
      seen.push(...choices.map((choice) => choice.value));
    }
    expect(seen.sort()).toEqual(h.personas.map((persona) => String(persona.persona_id)).sort());
  });

  it("reopens the same checklist and cancels back to the list without a write", async () => {
    const h = availabilityHarness(51);
    const original = await h.dispatch({ ...base, action: "view" }, "button");
    const picker = (await h.open()).edits[0];
    const second = formButton(picker, "C");
    await h.dispatch(second.customId, "button");
    await h.dispatch(second.customId, "button");
    expect(h.showModal).toHaveBeenCalledTimes(2);
    expect(h.showModal.mock.calls[1][1].components).toEqual(h.showModal.mock.calls[0][1].components);
    const cancel = formButton(picker, localizedCopy(base.locale, "general.pagination.cancel"));
    const restored = await h.dispatch(cancel.customId, "button");
    expect(restored.edits).toEqual(original.edits);
    expect(h.operations.setIdleNudgeAvailability).not.toHaveBeenCalled();
    expect(h.recordAction).not.toHaveBeenCalled();
  });

  it("navigates beyond ten ranges and opens the last page of a built-in nudge", async () => {
    const h = availabilityHarness(550);
    const picker = (await h.open("ping_user.check_in")).edits[0];
    const next = formButton(picker, localizedCopy(base.locale, "general.pagination.next"));
    const more = await h.dispatch(next.customId, "button");
    expect(h.showModal).not.toHaveBeenCalled();
    const last = paginatePersonas(h.personas, base.locale, 50).at(-1);
    if (!last) throw new Error("Missing final range");
    await h.dispatch(formButton(more.edits[0], personaPageLabel(last, base.locale)).customId, "button");
    expect(h.snapshots.get(NONCE)).toEqual(last.personas.map((persona) => String(persona.persona_id)));
  });

  it("still opens the single owner checkbox directly on a large server", async () => {
    const h = availabilityHarness(51);
    const click = await h.open(PERSONA_KEY);
    expect(click.calls[0]?.method).toBe("showModal");
    const modal = h.showModal.mock.calls[0][1];
    expect(modal.components.flatMap((row) => row.component?.options?.map((option) => option.value))).toEqual([
      "available",
    ]);
  });

  it.each([
    "removed nudge",
    "missing page",
    "changed label",
    "one form",
  ])("refuses an outdated button (%s)", async (change) => {
    const h = availabilityHarness(change === "missing page" ? 200 : 51);
    const picker = (await h.open()).edits[0];
    const pages = paginatePersonas(h.personas, base.locale, 50);
    const last = formButton(picker, personaPageLabel(pages[pages.length - 1], base.locale));
    if (change === "removed nudge")
      h.studioView.current.entries = h.studioView.current.entries.filter((entry) => !entry.custom);
    if (change === "missing page") h.personas.splice(51);
    if (change === "changed label") h.personas[50].persona_nickname = "Zora";
    if (change === "one form") h.personas.pop();
    const stale = await h.dispatch(last.customId, "button");
    expect(collectTextDisplays(stale.edits).join("\n")).toMatch(
      localizedProse(base.locale, "commands.nudge-studio.stale_detail"),
    );
    expect(h.showModal).not.toHaveBeenCalled();
    expect(h.operations.setIdleNudgeAvailability).not.toHaveBeenCalled();
    expect(h.recordAction).not.toHaveBeenCalled();
  });

  it("shows the outdated notice for a page of a retired built-in nudge", async () => {
    const h = availabilityHarness(51);
    const stale = await h.dispatch("nudge-studio:v1:tp:en-US:ping_user:old_check_in:0:1:a1b2c3d4", "button");
    expect(collectTextDisplays(stale.edits).join("\n")).toMatch(
      localizedProse(base.locale, "commands.nudge-studio.stale_detail"),
    );
    expect(h.showModal).not.toHaveBeenCalled();
    expect(h.operations.setIdleNudgeAvailability).not.toHaveBeenCalled();
  });

  it("rejects a changed range when the form is already open", async () => {
    const h = availabilityHarness(51);
    const picker = (await h.open("ping_user.check_in")).edits[0];
    await h.dispatch(formButton(picker, "C").customId, "button");
    const modal = h.showModal.mock.calls[0][1];
    h.personas[50].persona_nickname = "Zora";
    h.checkboxValues.set(nudgeStudioFieldId("checklist", NONCE), []);
    const stale = await h.dispatch(modal.custom_id, "modal");
    expect(collectTextDisplays(stale.edits).join("\n")).toMatch(
      localizedProse(base.locale, "commands.nudge-studio.stale_detail"),
    );
    expect(h.operations.setIdleNudgeAvailability).not.toHaveBeenCalled();
    expect(h.recordAction).not.toHaveBeenCalled();
  });

  const all = Array.from({ length: 51 }, (_, i) => i + 1);
  const first = all.slice(0, 20);
  const second = all.slice(20);
  it.each([
    {
      name: "checks only persona 51",
      label: "C",
      scope: [2],
      checked: [51],
      expected: { enabled: true, scope: [2, 51] },
    },
    {
      name: "clears page two and keeps page one",
      label: "C",
      scope: null,
      checked: [],
      expected: { enabled: true, scope: first },
    },
    {
      name: "includes future personas from page one",
      label: "A",
      scope: all.slice(1),
      checked: first,
      expected: { enabled: true, scope: null },
    },
    {
      name: "includes future personas from page two",
      label: "C",
      scope: all.slice(0, 50),
      checked: second,
      expected: { enabled: true, scope: null },
    },
    {
      name: "turns off the nudge when the last check clears",
      label: "C",
      scope: [51],
      checked: [],
      expected: { enabled: false },
    },
  ])("$name", async ({ label, scope, checked, expected }) => {
    const h = availabilityHarness(51, { operations: nudgeStudioOperations });
    const entry = h.studioView.current.entries.find((entry) => entry.custom);
    if (!entry?.custom) throw new Error("Missing custom nudge");
    entry.scope = scope ?? undefined;
    const key = entry.definition.key;
    const save = spyOn(naturalNudgeRepository, "saveIdleNudgeAvailability").mockResolvedValue(true);
    const spies = [
      save,
      spyOn(naturalNudgeRepository, "loadServerConfig").mockResolvedValue(defaultServerNaturalNudgeConfig(1)),
      spyOn(naturalNudgeRepository, "listCustomIdleNudges").mockResolvedValue([entry.custom]),
      spyOn(naturalNudgeRepository, "loadPersonaScopes").mockResolvedValue(new Map(scope ? [[key, scope]] : [])),
    ];
    try {
      const picker = (await h.open()).edits[0];
      await h.dispatch(formButton(picker, label).customId, "button");
      const modal = h.showModal.mock.calls[0][1];
      const selected = new Set<number>(checked);
      for (const [group, row] of modal.components.entries()) {
        const values = row.component?.options?.map((option) => option.value) ?? [];
        h.checkboxValues.set(
          nudgeStudioFieldId("checklist", NONCE, group),
          values.filter((id) => selected.has(Number(id))),
        );
      }
      const saved = await h.dispatch(modal.custom_id, "modal");
      expect(save).toHaveBeenCalledWith(1, key, 7, expected);
      expect(h.recordAction).toHaveBeenCalledTimes(1);
      const content = collectTextDisplays(saved.edits).join("\n");
      expect(content).toMatch(localizedProse(base.locale, "commands.nudge-studio.saved_heading"));
      expect(content).toMatch(localizedProse(base.locale, "commands.nudge-studio.title_ping_user"));
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });

  it("fits the largest page index and every nudge key in each Discord locale", () => {
    expectForEveryLocale((locale) => {
      for (const { category, key } of [
        ...BUILTIN_IDLE_NUDGES,
        { category: "revive_topic" as const, key: "custom:2147483647" },
      ]) {
        const target = { locale, category, key, page: 2, index: Number.MAX_SAFE_INTEGER };
        const fp = "a1b2c3d4";
        const routes: NudgeStudioRoute[] = [
          { ...target, action: "toggle-page" },
          { ...target, action: "toggle-page", fp },
          { ...target, action: "toggle-page-submit", fp, nonce: NONCE },
        ];
        for (const route of routes) {
          const id = buildNudgeStudioRouteId(route);
          expect(id.length).toBeLessThanOrEqual(DISCORD_CUSTOM_ID_MAX);
          const parsed = parseInteractionRoute(id);
          expect(parsed && parseNudgeStudioRoute(parsed)).toEqual(route);
        }
      }
    }, DISCORD_LOCALES);
  });
});

describe("Nudge Studio routes", () => {
  it("answers a member without Manage Server before opening any modal", async () => {
    const h = harness();
    const interaction = await h.dispatch({ ...base, action: "remove-open" }, "button", { isManager: false });
    expect(h.showModal).not.toHaveBeenCalled();
    expect(collectTextDisplays(interaction.replies).join("\n")).toMatch(
      localizedProse("en-US", "general.errors.permission_denied_description"),
    );
  });

  it("opens the add modal below the limit and refuses it at the limit", async () => {
    const h = harness();
    await h.dispatch({ ...base, action: "select" }, "string-select", { values: ["add"] });
    expect(h.showModal.mock.calls[0]?.[1].custom_id).toBe(
      buildNudgeStudioRouteId({ ...base, action: "add-submit", nonce: NONCE, page: 0 }),
    );

    h.studioView.current = view(CUSTOM_IDLE_NUDGE_LIMIT);
    const atLimit = await h.dispatch({ ...base, action: "select" }, "string-select", { values: ["add"] });
    expect(h.showModal).toHaveBeenCalledTimes(1);
    expect(atLimit.deferred).toBe(true);
    expect(collectTextDisplays(atLimit.edits.at(-1)).join(" ")).toMatch(
      localizedProse("en-US", "commands.nudge-studio.limit_detail"),
    );
  });

  it("opens a selected custom idle nudge as its edit modal, and repaints the panel when it vanished", async () => {
    const h = harness();
    await h.dispatch({ ...base, action: "select" }, "string-select", { values: ["custom:7"] });
    expect(h.showModal.mock.calls[0]?.[1].custom_id).toBe(
      buildNudgeStudioRouteId({ ...base, action: "edit-submit", id: 7, nonce: NONCE, page: 0 }),
    );

    const stale = await h.dispatch({ ...base, action: "select" }, "string-select", { values: ["99"] });
    expect(h.showModal).toHaveBeenCalledTimes(1);
    expect(stale.replies).toEqual([]);
    expect(collectTextDisplays(stale.edits.at(-1)).join(" ")).toMatch(
      localizedProse("en-US", "commands.nudge-studio.stale_detail"),
    );
  });

  it("opens Toggle Availability for the picked idle nudge and writes only the presented personas", async () => {
    const h = harness();
    await h.dispatch({ ...base, action: "toggle-open", page: 1 }, "string-select", { values: ["custom:7"] });
    expect(h.showModal.mock.calls[0]?.[1].custom_id).toBe(
      buildNudgeStudioRouteId({ ...base, action: "toggle-submit", key: "custom:7", page: 1, nonce: NONCE }),
    );
    expect(h.snapshots.get(NONCE)).toEqual(["1", "2"]);

    h.checkboxValues.set(nudgeStudioFieldId("checklist", NONCE, 0), ["1"]);
    await h.dispatch({ ...base, action: "toggle-submit", key: "custom:7", page: 1, nonce: NONCE }, "modal");
    expect(h.operations.setIdleNudgeAvailability).toHaveBeenCalledWith(
      1,
      "ping_user",
      "custom:7",
      [1, 2],
      [1, 2],
      new Set([1]),
    );
    expect(h.recordAction).toHaveBeenCalledTimes(1);
  });

  it("repaints instead of opening Toggle Availability for an idle nudge that vanished", async () => {
    const h = harness();
    const stale = await h.dispatch({ ...base, action: "toggle-open", page: 0 }, "string-select", {
      values: ["custom:99"],
    });
    expect(h.showModal).not.toHaveBeenCalled();
    expect(collectTextDisplays(stale.edits.at(-1)).join(" ")).toMatch(
      localizedProse("en-US", "commands.nudge-studio.stale_detail"),
    );
  });

  it("opens and submits a persona-owned edit with its owner and fingerprint, without pre-deferring", async () => {
    const h = harness();
    const entry = h.studioView.current.entries.find((candidate) => candidate.definition.ownerPersonaId === 2);
    if (!entry) throw new Error("fixture missing persona entry");
    const fp = computePersonaNudgeFingerprint(2, idleNudgeContentFromDefinition(entry.definition));
    const interaction = await h.dispatch({ ...base, action: "select", page: 2 }, "string-select", {
      values: [PERSONA_KEY],
    });

    expect(h.showModal.mock.calls[0]?.[1].custom_id).toBe(
      buildNudgeStudioRouteId({
        ...base,
        action: "persona-edit-submit",
        page: 2,
        ownerId: 2,
        idleNudgeId: "n0",
        fp,
        nonce: NONCE,
      }),
    );
    expect(interaction.calls[0]?.method).toBe("showModal");
    expect(interaction.deferred).toBe(false);

    h.selectValues.set(nudgeStudioFieldId("needs", NONCE), ["recent_memory"]);
    await h.dispatch(
      { ...base, action: "persona-edit-submit", page: 2, ownerId: 2, idleNudgeId: "n0", fp, nonce: NONCE },
      "modal",
      {
        fields: {
          [nudgeStudioFieldId("title", NONCE)]: "Gentle nudge",
          [nudgeStudioFieldId("brief", NONCE)]: "Have {persona} ask {target} about tea.",
          [nudgeStudioFieldId("agenda", NONCE)]: "",
        },
      },
    );
    expect(h.operations.updatePersonaIdleNudge).toHaveBeenCalledWith("ping_user", [1, 2], 2, "n0", fp, {
      title: "Gentle nudge",
      brief: "Have {persona} ask {target} about tea.",
      agendaHint: "",
      prerequisites: ["recent_memory"],
      recommendedTools: [],
    });
    expect(h.recordAction).toHaveBeenCalledWith({
      action: "nudge-studio.workspace.idle-nudge.edit",
      serverId: 1,
      userDiscId: "user-1",
    });
  });

  it("refuses a persona edit whose owner is no longer in scope", async () => {
    const h = harness();
    const stale = await h.dispatch({ ...base, action: "select" }, "string-select", {
      values: ["persona:99:n0"],
    });
    expect(h.showModal).not.toHaveBeenCalled();
    expect(collectTextDisplays(stale.edits.at(-1)).join(" ")).toMatch(
      localizedProse("en-US", "commands.nudge-studio.stale_detail"),
    );
  });

  it("opens a persona-owned availability checklist with only the owner", async () => {
    const h = harness();
    await h.dispatch({ ...base, action: "toggle-open", page: 0 }, "string-select", { values: [PERSONA_KEY] });
    const modal = h.showModal.mock.calls[0]?.[1];
    expect(modal.custom_id).toBe(
      buildNudgeStudioRouteId({
        ...base,
        action: "persona-toggle-submit",
        page: 0,
        ownerId: 2,
        idleNudgeId: "n0",
        nonce: NONCE,
      }),
    );
    expect(modal.components[0]?.component?.options).toHaveLength(1);

    h.checkboxValues.set(nudgeStudioFieldId("checklist", NONCE, 0), []);
    await h.dispatch(
      { ...base, action: "persona-toggle-submit", page: 0, ownerId: 2, idleNudgeId: "n0", nonce: NONCE },
      "modal",
    );
    expect(h.operations.setPersonaIdleNudgeAvailability).toHaveBeenCalledWith("ping_user", [1, 2], 2, "n0", false);
  });

  it("never sends a persona key through the all-personas availability write", async () => {
    const h = harness();
    h.checkboxValues.set(nudgeStudioFieldId("checklist", NONCE, 0), []);
    await h.dispatch({ ...base, action: "toggle-submit", key: PERSONA_KEY, page: 0, nonce: NONCE }, "modal");
    expect(h.operations.setIdleNudgeAvailability).not.toHaveBeenCalled();
  });

  it("removes only the unchecked persona entry and leaves the checked server entry", async () => {
    const h = harness();
    await h.dispatch({ ...base, action: "remove-open", page: 0 }, "button");
    expect(h.snapshots.get(NONCE)).toEqual(["c:7", `p:2:n0:${personaEntryFingerprint()}`]);

    h.checkboxValues.set(nudgeStudioFieldId("checklist", NONCE, 0), ["c:7"]);
    await h.dispatch({ ...base, action: "remove-submit", nonce: NONCE, page: 0 }, "modal");
    expect(h.operations.removePersonaIdleNudges).toHaveBeenCalledWith(
      "ping_user",
      [1, 2],
      [
        {
          ownerPersonaId: 2,
          idleNudgeId: "n0",
          fp: personaEntryFingerprint(),
        },
      ],
      new Set(),
    );
    expect(h.operations.removeCustomIdleNudges).toHaveBeenCalledWith(1, "ping_user", [], new Set([7]));
  });

  it("keeps server entries when an owner removal is stale", async () => {
    const h = harness();
    await h.dispatch({ ...base, action: "remove-open", page: 0 }, "button");
    h.operations.removePersonaIdleNudges.mockResolvedValue("stale");
    h.checkboxValues.set(nudgeStudioFieldId("checklist", NONCE), []);
    const interaction = await h.dispatch({ ...base, action: "remove-submit", nonce: NONCE, page: 0 }, "modal");
    expect(h.operations.removeCustomIdleNudges).not.toHaveBeenCalled();
    expect(h.recordAction).not.toHaveBeenCalled();
    expect(collectTextDisplays(interaction.edits.at(-1)).join(" ")).toMatch(
      localizedProse("en-US", "commands.nudge-studio.stale_detail"),
    );
  });

  it("keeps every generated persona route within Discord's custom ID limit", () => {
    const routes: NudgeStudioRoute[] = [
      {
        action: "persona-edit-submit",
        locale: "es-419",
        category: "revive_topic",
        page: 99,
        ownerId: 2_147_483_647,
        idleNudgeId: "a".repeat(24),
        fp: "abcdefgh",
        nonce: "a".repeat(12),
      },
      {
        action: "persona-toggle-submit",
        locale: "es-419",
        category: "revive_topic",
        page: 99,
        ownerId: 2_147_483_647,
        idleNudgeId: "a".repeat(24),
        nonce: "a".repeat(12),
      },
      {
        action: "toggle-submit",
        locale: "es-419",
        category: "revive_topic",
        key: `custom:${2_147_483_647}`,
        page: 99,
        nonce: "a".repeat(32),
      },
    ];
    for (const route of routes) {
      const customId = buildNudgeStudioRouteId(route);
      expect(customId.length).toBeLessThanOrEqual(100);
      const parsed = parseInteractionRoute(customId);
      expect(parsed && parseNudgeStudioRoute(parsed)).toEqual(route);
    }
  });

  it("round-trips built-in and custom keys and the page through the toggle route", () => {
    for (const key of ["custom:7", "ping_user.remind_you"]) {
      const route = { ...base, action: "toggle-submit", key, page: 1, nonce: NONCE } as const;
      const parsed = parseInteractionRoute(buildNudgeStudioRouteId(route));
      expect(parsed && parseNudgeStudioRoute(parsed)).toEqual(route);
    }
  });

  it("refuses a checklist submit whose snapshot is gone, so a repeated submit writes nothing", async () => {
    const h = harness();
    await h.dispatch({ ...base, action: "remove-open" }, "button");
    h.checkboxValues.set(nudgeStudioFieldId("checklist", NONCE, 0), []);
    await h.dispatch({ ...base, action: "remove-submit", nonce: NONCE }, "modal");
    const repeated = await h.dispatch({ ...base, action: "remove-submit", nonce: NONCE }, "modal");

    expect(h.operations.removeCustomIdleNudges).toHaveBeenCalledTimes(1);
    expect(h.operations.removeCustomIdleNudges).toHaveBeenCalledWith(1, "ping_user", [7], new Set());
    expect(h.operations.removePersonaIdleNudges).toHaveBeenCalledWith(
      "ping_user",
      [1, 2],
      [
        {
          ownerPersonaId: 2,
          idleNudgeId: "n0",
          fp: personaEntryFingerprint(),
        },
      ],
      new Set(),
    );
    expect(collectTextDisplays(repeated.edits.at(-1)).join(" ")).toMatch(
      localizedProse("en-US", "commands.nudge-studio.stale_detail"),
    );
  });

  it("writes nothing when a checklist submit carries no checkbox data at all", async () => {
    const cases = [
      async (h: ReturnType<typeof harness>) => {
        await h.dispatch({ ...base, action: "remove-open" }, "button");
        return h.dispatch({ ...base, action: "remove-submit", nonce: NONCE }, "modal");
      },
      async (h: ReturnType<typeof harness>) => {
        await h.dispatch({ ...base, action: "toggle-open", page: 0 }, "string-select", { values: ["custom:7"] });
        return h.dispatch({ ...base, action: "toggle-submit", key: "custom:7", page: 0, nonce: NONCE }, "modal");
      },
    ];
    for (const run of cases) {
      const h = harness();
      const interaction = await run(h);

      expect(h.operations.removeCustomIdleNudges).not.toHaveBeenCalled();
      expect(h.operations.setIdleNudgeAvailability).not.toHaveBeenCalled();
      expect(collectTextDisplays(interaction.edits.at(-1)).join(" ")).toMatch(
        localizedProse("en-US", "commands.nudge-studio.stale_detail"),
      );
    }
  });

  it("submits every Needs and Tools pick, and an untouched select as empty", async () => {
    const h = harness();
    h.selectValues.set(nudgeStudioFieldId("needs", NONCE), ["recent_memory", "tool:web_search"]);
    await h.dispatch({ ...base, action: "add-submit", nonce: NONCE }, "modal", {
      fields: {
        [nudgeStudioFieldId("title", NONCE)]: "Snack check",
        [nudgeStudioFieldId("brief", NONCE)]: "Have {persona} ask {target} about snacks.",
        [nudgeStudioFieldId("agenda", NONCE)]: "",
      },
    });
    expect(h.operations.addCustomIdleNudge).toHaveBeenCalledWith(1, "ping_user", {
      title: "Snack check",
      brief: "Have {persona} ask {target} about snacks.",
      agendaHint: "",
      prerequisites: ["recent_memory", "tool:web_search"],
      recommendedTools: [],
    });
  });

  it("repaints a failed write with its receipt and records no action", async () => {
    const h = harness();
    h.result.current = "invalid";
    const interaction = await h.dispatch({ ...base, action: "edit-submit", id: 7, nonce: NONCE }, "modal", {
      fields: {
        [nudgeStudioFieldId("title", NONCE)]: "",
        [nudgeStudioFieldId("brief", NONCE)]: "",
        [nudgeStudioFieldId("agenda", NONCE)]: "",
      },
    });
    expect(h.recordAction).not.toHaveBeenCalled();
    expect(collectTextDisplays(interaction.edits.at(-1)).join(" ")).toMatch(
      localizedProse("en-US", "commands.nudge-studio.invalid_detail"),
    );
  });
});

describe("Nudge Studio view loading", () => {
  it("appends persona-owned entries with owner names and owner-sourced blockers", async () => {
    const custom = createCustomIdleNudge({ custom_idle_nudge_id: 9, category: "ping_user" });
    const personaConfig: PersonaNaturalNudgeConfig = {
      persona_id: 2,
      talkativeness: 1,
      interests: [],
      idle_nudges: [
        {
          id: "n0",
          category: "ping_user",
          title: "Juno check-in",
          brief: "Have {persona} check on {target}.",
          agenda_hint: null,
          prerequisites: ["tool:web_search"],
          recommended_tools: [],
        },
        {
          id: "n1",
          category: "ping_user",
          title: "Juno second",
          brief: "Have {persona} ask a question.",
          agenda_hint: null,
          prerequisites: [],
          recommended_tools: [],
        },
      ],
      disabled_idle_nudge_ids: ["n1"],
      has_override: true,
      idle_nudges_override: true,
      idle_nudges_inherited: false,
    };
    const spies = [
      spyOn(naturalNudgeRepository, "loadServerConfig").mockResolvedValue(defaultServerNaturalNudgeConfig(1)),
      spyOn(naturalNudgeRepository, "listCustomIdleNudges").mockResolvedValue([custom]),
      spyOn(naturalNudgeRepository, "loadPersonaScopes").mockResolvedValue(new Map()),
      spyOn(naturalNudgeRepository, "loadPersonaConfigs").mockResolvedValue(new Map([[2, personaConfig]])),
    ];
    try {
      const view = await loadNudgeStudioView(1, "ping_user", [
        createPersona({
          server_id: 1,
          persona_id: 2,
          persona_nickname: "Juno",
          llm: createLlmRow({ has_tools: false }),
        }),
      ]);
      const owned = view.entries.filter((entry) => entry.definition.ownerPersonaId === 2);
      expect(owned.map((entry) => entry.definition.key)).toEqual(["persona:2:n0", "persona:2:n1"]);
      expect(owned[0]?.enabled).toBe(true);
      expect(owned[0]?.blocker).toEqual({ kind: "tool", tool: "web_search" });
      expect(owned[1]?.enabled).toBe(false);
      expect(owned[1]?.blocker).toBeUndefined();
      expect(view.personaNames.get(2)).toBe("Juno");
      expect(view.customCount).toBe(1);
      expect(view.entries.some((entry) => entry.definition.key === "custom:9")).toBe(true);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });
});

describe("persona nudge Studio operations", () => {
  const personaConfig: PersonaNaturalNudgeConfig = {
    persona_id: 2,
    talkativeness: 2,
    interests: [],
    idle_nudges: [
      {
        id: "n0",
        category: "ping_user",
        title: "Juno check-in",
        brief: "Have {persona} check on {target}.",
        agenda_hint: null,
        prerequisites: [],
        recommended_tools: [],
      },
    ],
    disabled_idle_nudge_ids: [],
    has_override: true,
    idle_nudges_override: true,
    idle_nudges_inherited: false,
  };

  it("checks live membership and the definition fingerprint before editing", async () => {
    const load = spyOn(naturalNudgeRepository, "loadPersonaConfigs").mockResolvedValue(new Map([[2, personaConfig]]));
    const update = spyOn(naturalNudgeRepository, "updatePersonaIdleNudge").mockResolvedValue("success");
    try {
      const fp = computePersonaNudgeFingerprint(2, {
        category: "ping_user",
        title: "Juno check-in",
        brief: "Have {persona} check on {target}.",
        agenda_hint: null,
        prerequisites: [],
        recommended_tools: [],
      });
      const form = {
        title: "Juno check-in",
        brief: "Have {persona} check on {target}.",
        agendaHint: "",
        prerequisites: [],
        recommendedTools: [],
      };
      await expect(nudgeStudioOperations.updatePersonaIdleNudge("ping_user", [1], 2, "n0", fp, form)).resolves.toBe(
        "stale",
      );
      expect(update).not.toHaveBeenCalled();

      await expect(
        nudgeStudioOperations.updatePersonaIdleNudge("ping_user", [1, 2], 2, "n0", "abcd1234", form),
      ).resolves.toBe("stale");
      expect(update).not.toHaveBeenCalled();

      await expect(nudgeStudioOperations.updatePersonaIdleNudge("ping_user", [1, 2], 2, "n0", fp, form)).resolves.toBe(
        "success",
      );
      expect(update).toHaveBeenCalledWith(2, "n0", expect.objectContaining({ title: "Juno check-in" }));
    } finally {
      load.mockRestore();
      update.mockRestore();
    }
  });

  it("writes availability only for a live owner and an existing entry", async () => {
    const load = spyOn(naturalNudgeRepository, "loadPersonaConfigs").mockResolvedValue(new Map([[2, personaConfig]]));
    const toggle = spyOn(naturalNudgeRepository, "setPersonaIdleNudgeAvailability").mockResolvedValue("success");
    try {
      await expect(
        nudgeStudioOperations.setPersonaIdleNudgeAvailability("ping_user", [1], 2, "n0", false),
      ).resolves.toBe("stale");
      expect(toggle).not.toHaveBeenCalled();

      await expect(
        nudgeStudioOperations.setPersonaIdleNudgeAvailability("ping_user", [1, 2], 2, "n0", false),
      ).resolves.toBe("success");
      expect(toggle).toHaveBeenCalledWith(2, "n0", false);
    } finally {
      load.mockRestore();
      toggle.mockRestore();
    }
  });

  it("refuses to remove an owner entry edited after the Studio checklist opened", async () => {
    const original = personaConfig.idle_nudges[0];
    if (!original) throw new Error("Missing owner entry");
    const fp = computePersonaNudgeFingerprint(2, original);
    const latest = { ...personaConfig, idle_nudges: [{ ...original, brief: "Updated brief." }] };
    const load = spyOn(naturalNudgeRepository, "loadPersonaConfigs").mockResolvedValue(new Map([[2, latest]]));
    const remove = spyOn(naturalNudgeRepository, "removePersonaIdleNudge").mockResolvedValue("success");
    try {
      const presented = [{ ownerPersonaId: 2, idleNudgeId: original.id, fp }];
      await expect(
        nudgeStudioOperations.removePersonaIdleNudges("ping_user", [1, 2], presented, new Set()),
      ).resolves.toBe("stale");
      expect(remove).not.toHaveBeenCalled();

      load.mockResolvedValue(new Map([[2, personaConfig]]));
      await expect(
        nudgeStudioOperations.removePersonaIdleNudges("ping_user", [1, 2], presented, new Set()),
      ).resolves.toBe("success");
      expect(remove).toHaveBeenCalledWith(2, original.id, fp);
    } finally {
      load.mockRestore();
      remove.mockRestore();
    }
  });
});

describe("Toggle Availability submit", () => {
  const live = [1, 2, 3];
  const open = { enabled: true, scope: null } as const;
  const scoped = (...scope: number[]) => ({ enabled: true, scope }) as const;
  const off = { enabled: false } as const;

  it("opens an idle nudge to everyone, future personas included, once every live persona is checked", () => {
    expect(nextAvailability(scoped(1), live, live, new Set(live))).toEqual(open);
    expect(nextAvailability(off, live, live, new Set(live))).toEqual(open);
  });

  it("turns an idle nudge off when no live persona is left checked", () => {
    expect(nextAvailability(open, live, live, new Set())).toEqual(off);
    expect(nextAvailability(scoped(9), live, [], new Set())).toEqual(off);
  });

  it("turns an idle nudge that was off back on for only the checked personas", () => {
    expect(nextAvailability(off, live, live, new Set([2]))).toEqual(scoped(2));
  });

  it("keeps an unpresented persona's access and drops deleted personas", () => {
    expect(nextAvailability(open, live, [1, 2], new Set([1]))).toEqual(scoped(1, 3));
    expect(nextAvailability(scoped(3, 9), live, [1, 2], new Set([1]))).toEqual(scoped(1, 3));
    expect(nextAvailability(off, live, [1, 2], new Set([1, 2]))).toEqual(scoped(1, 2));
  });
});
