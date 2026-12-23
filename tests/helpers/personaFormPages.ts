import { expect } from "bun:test";
import type { TomoriState } from "@/types/db/schema";
import type { RawModalPayload } from "@/utils/discord/ui/configModals";
import type { ComponentsV2MessagePayload } from "@/utils/discord/ui/componentsV2Limits";
import { paginatePersonas, personaPageLabel } from "@/utils/persona/personaPages";
import { createPersona } from "./fixtures";
import { collectCaseFailures, localizedCopy, localizedProse, RUNTIME_LOCALES } from "./localeCases";
import { collectTextDisplays, expectSafePanelPayload } from "./panelLimits";
import { assertWithinDiscordLimits } from "./rawModalLimits";
import { createRouteInteraction, type RouteInteraction } from "./routeInteraction";

export function formPersonas(count: number) {
  return Array.from({ length: count }, (_, index) => {
    const id = index + 1;
    return createPersona({
      server_id: 9,
      persona_id: id,
      persona_lineage_id: id,
      is_alter: id !== 1,
      persona_nickname: `${id <= 20 ? "A" : "C"}${count - index}`.padEnd(32, "x"),
    });
  });
}

export function formButtons(payload: unknown) {
  const buttons: { customId: string; label: string; disabled: boolean }[] = [];
  function visit(node: unknown) {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!node || typeof node !== "object") return;
    if ("components" in node) visit(node.components);
    if ("customId" in node && typeof node.customId === "string" && "label" in node) {
      buttons.push({
        customId: node.customId,
        label: String(node.label),
        disabled: "disabled" in node && !!node.disabled,
      });
    }
  }
  visit(payload);
  return buttons;
}

export function formButton(payload: unknown, label: string) {
  const button = formButtons(payload).find((button) => button.label === label);
  if (!button) throw new Error(`Missing button ${label}`);
  return button;
}

interface FormScenario {
  openId: string;
  capacity: number;
  setPersonas: (personas: TomoriState[]) => void;
  dispatch: (interaction: RouteInteraction) => Promise<void>;
  modals: RawModalPayload[];
}

function values(modal: RawModalPayload) {
  assertWithinDiscordLimits(modal, modal.custom_id);
  const select = modal.components.find((row) => row.component?.type === 3);
  if (!select?.component?.options) throw new Error("Missing persona choices");
  return select.component.options.map((option) => option.value);
}

export async function checkFormPages(scenario: FormScenario, count: number) {
  const { openId, capacity, setPersonas, dispatch, modals } = scenario;
  const personas = formPersonas(count);
  setPersonas(personas);
  const expectedValues = (rows: TomoriState[]) => [
    ...(capacity === 24 ? ["random"] : []),
    ...rows.map((row) => String(row.persona_id)),
  ];
  const open = createRouteInteraction({ customId: openId });
  await dispatch(open);
  if (count <= capacity) {
    expect(open.deferred).toBe(false);
    expect(values(modals[0])).toEqual(expectedValues(personas));
    return;
  }

  expect(modals).toHaveLength(0);
  if (count === 1000) {
    const cases = collectCaseFailures();
    for (const locale of RUNTIME_LOCALES) {
      const interaction = createRouteInteraction({ customId: openId.replace("en-US", locale) });
      await dispatch(interaction);
      cases.check(locale, () => {
        const payload = interaction.edits[0] as ComponentsV2MessagePayload;
        expectSafePanelPayload(payload, locale);
        expect(
          formButtons(payload).some((button) => button.label === localizedCopy(locale, "general.pagination.next")),
        ).toBe(true);
      });
    }
    cases.expectNoFailures();
  }
  const pages = paginatePersonas(personas, "en-US", capacity);
  let current = open;
  const seen: string[] = [];
  for (let start = 0; start < pages.length; start += 10) {
    expect(current.calls[0]?.method).toBe("deferUpdate");
    const payload = current.edits[0] as ComponentsV2MessagePayload;
    expectSafePanelPayload(payload, openId);
    const buttons = formButtons(payload);
    const batch = pages.slice(start, start + 10);
    const labels = batch.map((page) => personaPageLabel(page, "en-US"));
    const choices = buttons.filter((button) => labels.includes(button.label));
    expect(choices.map((choice) => choice.label)).toEqual(labels);
    for (const [offset, choice] of choices.entries()) {
      expect(choice.disabled).toBe(false);
      const pick = createRouteInteraction({ customId: choice.customId });
      await dispatch(pick);
      expect(pick.deferred).toBe(false);
      expect(pick.edits).toHaveLength(0);
      expect(modals).toHaveLength(start + offset + 1);
      const selected = values(modals[start + offset]);
      expect(selected).toEqual(expectedValues(batch[offset].personas));
      seen.push(...selected.filter((value) => value !== "random"));
    }
    if (pages.length <= 10) break;
    const next = formButton(payload, localizedCopy("en-US", "general.pagination.next"));
    const previous = formButton(payload, localizedCopy("en-US", "general.pagination.previous"));
    expect(previous.disabled).toBe(start === 0);
    expect(next.disabled).toBe(start + 10 >= pages.length);
    if (start === 10) {
      const back = createRouteInteraction({ customId: previous.customId });
      await dispatch(back);
      expect(formButtons(back.edits[0])).toEqual(formButtons(open.edits[0]));
    }
    if (next.disabled) break;
    current = createRouteInteraction({ customId: next.customId });
    await dispatch(current);
  }
  expect(seen.sort()).toEqual(personas.map((row) => String(row.persona_id)).sort());
}

export async function checkPageChanges({ openId, capacity, setPersonas, dispatch, modals }: FormScenario) {
  const original = formPersonas(40);
  const added = [
    ...original,
    createPersona({ server_id: 9, persona_id: 41, is_alter: true, persona_nickname: "Zora" }),
  ];
  const renamed = added.map((row) => (row.persona_id === 41 ? { ...row, persona_nickname: "Yuri" } : row));
  const press = async (customId: string) => {
    const interaction = createRouteInteraction({ customId });
    await dispatch(interaction);
    return interaction;
  };
  for (const [before, after, label] of [
    [original, added, "C-Z"],
    [added, renamed, "C-Y"],
    [added, original, "C"],
  ] as const) {
    setPersonas(before);
    const picker = await press(openId);
    const choices = formButtons(picker.edits[0]).filter((button) => ["A", "C", "C-Z"].includes(button.label));
    expect(choices).toHaveLength(2);
    setPersonas(after);
    modals.length = 0;
    await press(choices[0].customId);
    await press(choices[0].customId);
    expect(modals).toHaveLength(2);
    expect(values(modals[0])).toEqual(values(modals[1]));
    const stale = await press(choices[1].customId);
    expect(modals).toHaveLength(2);
    const content = collectTextDisplays(stale.edits[0]).join("\n");
    expect(content).toMatch(localizedProse("en-US", "commands.config.panel.stale_heading"));
    expect(content).toMatch(localizedProse("en-US", "commands.config.panel.stale_detail"));
    await press(formButton(stale.edits[0], label).customId);
    expect(modals).toHaveLength(3);
    expect(values(modals[2])).toContain("40");
  }
  const large = formPersonas(60);
  setPersonas(large);
  const last = paginatePersonas(large, "en-US", capacity).at(-1);
  if (!last) throw new Error("Missing last page");
  const previous = await press(openId);
  const removed = formButton(previous.edits[0], personaPageLabel(last, "en-US"));
  setPersonas(original);
  modals.length = 0;
  const refreshed = await press(removed.customId);
  expect(modals).toHaveLength(0);
  expect(collectTextDisplays(refreshed.edits[0]).join("\n")).toMatch(
    localizedProse("en-US", "commands.config.panel.stale_heading"),
  );
  const picker = await press(openId);
  const current = formButton(picker.edits[0], "C");
  setPersonas(original.slice(0, 39));
  modals.length = 0;
  await press(current.customId);
  expect(values(modals[0])).not.toContain("40");
  setPersonas(original.slice(0, 20));
  const stale = await press(current.customId);
  expect(modals).toHaveLength(1);
  expect(collectTextDisplays(stale.edits[0]).join("\n")).toMatch(
    localizedProse("en-US", "commands.config.panel.stale_heading"),
  );
  expect(formButtons(stale.edits[0]).some((button) => button.customId === openId)).toBe(true);
}
