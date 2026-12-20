import { beforeAll, expect, it, mock } from "bun:test";
import { ButtonStyle, ComponentType, MessageFlags, type ChatInputCommandInteraction, type Client } from "discord.js";
import { SERVER_SKILL_LENGTHS, SERVER_SKILL_LIMIT, type ServerSkill, type ServerSkillInput } from "@/types/serverSkill";
import { skillRepository } from "@/utils/db/repositories/SkillRepository";
import { parseInteractionRoute, type GlobalRoutableInteraction } from "@/utils/discord/interactions/routeRegistry";
import { createSkillsInteractionRoute, executeSkillsManageCommand } from "@/utils/discord/interactions/skillsRoutes";
import { parseSkillsPanelRoute, skillFieldId } from "@/utils/discord/skillsPanelCatalog";
import {
  buildSkillEditor,
  buildSkillsPanelPayload,
  buildSkillsUnavailablePayload,
} from "@/utils/discord/ui/skillsPanel";
import { initializeLocalizer } from "@/utils/text/localizer";
import { makeFakeInteraction } from "../../helpers/fakeInteraction";
import { createPersona, createUserRow } from "../../helpers/fixtures";
import { expectForEveryLocale, localizedCopy, localizedProse } from "../../helpers/localeCases";
import { collectTextDisplays, expectSafePanelPayload } from "../../helpers/panelLimits";
import { assertWithinDiscordLimits } from "../../helpers/rawModalLimits";
import { createRouteInteraction, type RouteInteractionOptions } from "../../helpers/routeInteraction";

beforeAll(initializeLocalizer);

const state = createPersona();
const locale = "en-US";
const actorId = createRouteInteraction().user.id;
const client = {} as Client;
const manual = { name: "Translator", purpose: "", prompt: "Translate {input}" };
const skills = Array.from({ length: SERVER_SKILL_LIMIT }, (_, index) => ({
  skill_id: 10 + index,
  name: `Skill ${index}`,
  purpose: `When asked for ${index}`,
  prompt: `Discuss ${index} with {input}`,
}));

function panel(rows: ServerSkill[]) {
  return buildSkillsPanelPayload({ locale, serverId: state.server_id, actorId, skills: rows });
}

interface Control {
  customId: string;
  label?: string;
  style?: ButtonStyle;
  disabled?: boolean;
  options?: { value: string; label: string; default?: boolean }[];
}

function control(payload: unknown, action: string): Control {
  const message = payload as { components: { components: { components?: Control[] }[] }[] };
  const controls = message.components[0].components.flatMap((row) => row.components ?? []);
  const found = controls.find((item) => !item.disabled && parseInteractionRoute(item.customId)?.segments[0] === action);
  if (!found) throw new Error(`Missing ${action} control`);
  return found;
}

function harness(rows = skills.slice(0, 2)) {
  const list = mock(async () => rows);
  const add = mock(async (_serverId: number, skill: ServerSkillInput) => {
    rows = [...rows, { ...skill, skill_id: 100 }];
    return "success" as const;
  });
  const edit = mock(async (_serverId: number, original: ServerSkill, skill: ServerSkillInput) => {
    rows = rows.map((row) => (row === original ? { ...original, ...skill } : row));
    return "success" as const;
  });
  const remove = mock(async (_serverId: number, removed: readonly ServerSkill[]) => {
    rows = rows.filter((row) => !removed.includes(row));
    return "success" as const;
  });
  const getState = mock(async () => state);
  const showModal = mock(async (_interaction: unknown, _modal: ReturnType<typeof buildSkillEditor>) => {});
  const recordAction = mock(async () => {});
  const route = createSkillsInteractionRoute({
    getState,
    repository: { ...skillRepository, list, add, edit, remove },
    showModal,
    recordAction,
  });
  async function click(customId: string, options: RouteInteractionOptions = {}) {
    const parsed = parseInteractionRoute(customId);
    if (!parsed) throw new Error("Invalid interaction ID");
    const interaction = createRouteInteraction({ ...options, customId });
    await route.execute(client, interaction as unknown as GlobalRoutableInteraction, parsed);
    return interaction;
  }
  function submit(skill: ServerSkillInput, isManager = true) {
    const modal = showModal.mock.calls.at(-1)?.[1];
    const parsed = modal && parseInteractionRoute(modal.custom_id);
    const save = parsed && parseSkillsPanelRoute(parsed);
    if (!modal || save?.action !== "save") throw new Error("Missing skill editor");
    const fields = Object.fromEntries(
      (["name", "purpose", "prompt"] as const).map((name) => [skillFieldId(save.nonce, name), skill[name]]),
    );
    return click(modal.custom_id, { kind: "modal", isManager, fields });
  }
  return { click, submit, getState, list, add, edit, remove, showModal, recordAction, initial: panel(rows) };
}

it("defers privately and denies management outside the server or without Manage Server", async () => {
  for (const guildId of [null, "guild-1"]) {
    const { interaction, calls } = makeFakeInteraction({ guildId, memberPermissions: { has: () => guildId === null } });
    await executeSkillsManageCommand(
      client,
      interaction as unknown as ChatInputCommandInteraction,
      createUserRow(),
      locale,
    );
    expect(calls[0]).toMatchObject({ method: "deferReply", args: [{ flags: MessageFlags.Ephemeral }] });
    expect(collectTextDisplays(calls).join(" ")).toMatch(
      localizedProse(locale, "general.errors.permission_denied_title"),
    );
  }
});

it("fits all supported locales at the select boundaries, including long stored prompts and confirmations", () => {
  expectForEveryLocale((language) => {
    const longest = {
      skill_id: 2147483647,
      name: "`".repeat(SERVER_SKILL_LENGTHS.name),
      purpose: "_".repeat(SERVER_SKILL_LENGTHS.purpose),
      prompt: "`".repeat(SERVER_SKILL_LENGTHS.prompt),
    };
    for (const count of [0, 1, 24, 25, 49, SERVER_SKILL_LIMIT]) {
      const rows = count ? [...skills.slice(0, count - 1), longest] : [];
      const input = {
        locale: language,
        serverId: state.server_id,
        actorId,
        skills: rows,
        selectedId: rows.at(-1)?.skill_id,
      };
      const payload = buildSkillsPanelPayload({
        ...input,
        receipt: count
          ? {
              tone: "success",
              heading: localizedCopy(language, "commands.skills.saved_title"),
              detail: localizedCopy(language, "commands.skills.saved_description", {
                name: longest.name.replaceAll("`", "ˋ"),
              }),
            }
          : undefined,
      });
      expectSafePanelPayload(payload, `${language}-${count}`);
      const options = control(payload, "select").options ?? [];
      expect(options.some(({ value }) => value === "add")).toBe(count < SERVER_SKILL_LIMIT);
      if (count < SERVER_SKILL_LIMIT)
        expect(options[0].label).toBe(localizedCopy(language, "commands.skills.manage.add"));
      if (count) {
        expect(options.find((item) => item.default)?.value).toBe(String(longest.skill_id));
        const confirmation = buildSkillsPanelPayload({ ...input, confirm: true });
        expectSafePanelPayload(confirmation, `${language}-${count}-confirm`);
        expect(control(confirmation, "confirm").style).toBe(ButtonStyle.Danger);
      }
    }
    for (const original of [undefined, longest]) {
      assertWithinDiscordLimits(buildSkillEditor(language, "abcdef123456", "abcdef123456", original), language);
    }
    expectSafePanelPayload(buildSkillsUnavailablePayload(language), language);
  });
});

it("opens Add directly from the empty menu and shows the new manual skill with its literal template", async () => {
  const h = harness([]);
  const opened = await h.click(control(h.initial, "select").customId, { kind: "string-select", values: ["add"] });
  expect(opened.deferred).toBe(false);
  const modal = h.showModal.mock.calls[0][1];
  expect(modal.components).toContainEqual({
    type: ComponentType.TextDisplay,
    content: localizedCopy(locale, "commands.skills.hint"),
  });
  expect(
    modal.components.find(({ label }) => label === localizedCopy(locale, "commands.skills.purpose"))?.component
      ?.required,
  ).toBe(false);
  const saved = await h.submit(manual);
  expect(saved.calls[0].method).toBe("deferUpdate");
  expect(h.add).toHaveBeenCalledWith(state.server_id, manual);
  const text = collectTextDisplays(saved.edits).join("\n");
  expect(text).toMatch(localizedProse(locale, "commands.skills.manage.manual"));
  expect(text).toContain(`\`\`\`markdown\n${manual.prompt}\n\`\`\``);
  expect(control(saved.edits[0], "select").options?.find((item) => item.default)?.label).toBe(manual.name);
});

it("keeps the preview while paging, then edits only the chosen skill and reloads the saved prompt", async () => {
  const h = harness(skills.slice(0, 25));
  const next = await h.click(control(h.initial, "view").customId);
  expect(collectTextDisplays(next.edits).join(" ")).toContain(skills[0].prompt);
  const last = skills[24];
  const select = control(next.edits[0], "select");
  const picked = await h.click(select.customId, { kind: "string-select", values: [String(last.skill_id)] });
  expect(collectTextDisplays(picked.edits).join(" ")).toContain(last.prompt);
  expect(h.recordAction).not.toHaveBeenCalled();
  await h.click(control(picked.edits[0], "edit").customId);
  expect(h.showModal.mock.calls[0][1].components.map((item) => item.component?.value)).toContain(last.prompt);
  const saved = await h.submit(manual);
  expect(h.edit).toHaveBeenCalledWith(state.server_id, last, manual);
  expect(collectTextDisplays(saved.edits).join(" ")).toContain(manual.prompt);
  expect(h.recordAction).toHaveBeenCalledTimes(1);
});

it("rechecks permission at editor open, save and confirmation and rejects edits to a changed skill", async () => {
  const h = harness();
  const edit = control(h.initial, "edit").customId;
  await h.click(edit, { isManager: false });
  expect(h.getState).not.toHaveBeenCalled();
  expect(h.showModal).not.toHaveBeenCalled();
  await h.click(edit);
  await h.submit(manual, false);
  await h.click(edit);
  h.list.mockResolvedValueOnce([{ ...skills[0], prompt: "Updated" }]);
  const stale = await h.submit(manual);
  expect(collectTextDisplays(stale.edits).join(" ")).toMatch(localizedProse(locale, "commands.skills.manage.stale"));
  expect(h.edit).not.toHaveBeenCalled();
  const confirmation = await h.click(control(h.initial, "remove").customId);
  await h.click(control(confirmation.edits[0], "confirm").customId, { isManager: false });
  expect(h.remove).not.toHaveBeenCalled();
});

it("confirms removal by name, allows cancel, and cannot remove a changed or already deleted skill", async () => {
  const h = harness();
  const remove = control(h.initial, "remove").customId;
  const prompt = (await h.click(remove)).edits[0];
  expect(collectTextDisplays(prompt).join(" ")).toMatch(
    localizedProse(locale, "commands.skills.remove.confirm_title", { name: skills[0].name }),
  );
  await h.click(control(prompt, "view").customId);
  expect(h.remove).not.toHaveBeenCalled();
  const confirm = control((await h.click(remove)).edits[0], "confirm").customId;
  h.list.mockResolvedValueOnce([{ ...skills[0], purpose: "Updated" }]);
  await h.click(confirm);
  expect(h.remove).not.toHaveBeenCalled();
  const current = control((await h.click(remove)).edits[0], "confirm").customId;
  const result = await h.click(current);
  expect(h.remove).toHaveBeenCalledWith(state.server_id, [skills[0]]);
  expect(collectTextDisplays(result.edits).join(" ")).toContain(skills[1].prompt);
  await h.click(current);
  expect(h.remove).toHaveBeenCalledTimes(1);
});

it("never recreates a removed skill from an old editor, even if its name is reused", async () => {
  const h = harness();
  await h.click(control(h.initial, "edit").customId);
  h.list.mockResolvedValueOnce([{ ...skills[0], skill_id: 101 }]);
  const result = await h.submit(manual);
  expect(collectTextDisplays(result.edits).join(" ")).toMatch(localizedProse(locale, "commands.skills.manage.stale"));
  expect(h.add).not.toHaveBeenCalled();
  expect(h.edit).not.toHaveBeenCalled();
});

it("rejects invalid changes and retains the saved preview on write failure", async () => {
  const h = harness();
  const id = control(h.initial, "edit").customId;
  await h.click(id);
  await h.submit({ ...manual, prompt: " " });
  expect(h.edit).not.toHaveBeenCalled();
  await h.click(id);
  h.edit.mockRejectedValueOnce(new Error("write failed"));
  const failed = await h.submit(manual);
  const text = collectTextDisplays(failed.edits).join(" ");
  expect(text).toContain(skills[0].prompt);
  expect(text).not.toContain(manual.prompt);
  expect(h.recordAction).not.toHaveBeenCalled();
});

it("keeps a successful receipt when a refresh fails and retries the read without repeating the write", async () => {
  const h = harness();
  await h.click(control(h.initial, "edit").customId);
  h.list.mockResolvedValueOnce(skills.slice(0, 2)).mockRejectedValueOnce(new Error("read failed"));
  const failed = await h.submit(manual);
  const text = collectTextDisplays(failed.edits).join(" ");
  expect(text).toMatch(localizedProse(locale, "commands.skills.saved_title"));
  expect(text).toMatch(localizedProse(locale, "commands.skills.manage.unavailable"));
  const retry = await h.click(control(failed.edits[0], "view").customId);
  expect(collectTextDisplays(retry.edits).join(" ")).toContain(manual.prompt);
  expect(h.edit).toHaveBeenCalledTimes(1);
});
