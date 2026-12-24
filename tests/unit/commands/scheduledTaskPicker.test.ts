import { afterEach, beforeAll, beforeEach, describe, expect, it, spyOn } from "bun:test";
import type { Client } from "discord.js";
import { execute as edit } from "@/commands/scheduled-task/edit";
import { execute as remove } from "@/commands/scheduled-task/remove";
import { reminderSchema } from "@/types/db/schema";
import * as stateCache from "@/utils/cache/tomoriStateCache";
import { serverScheduleRepository, type ReminderSelectionRow } from "@/utils/db/repositories";
import { initializeLocalizer } from "@/utils/text/localizer";
import { formatTimeWithOffset } from "@/utils/text/timezoneHelper";
import { createPersona, createUserRow } from "../../helpers/fixtures";
import { localizedCopy } from "../../helpers/localeCases";
import { createModalPicker } from "../../helpers/modalPicker";
import { collectTextDisplays } from "../../helpers/panelLimits";
import { createRouteInteraction } from "../../helpers/routeInteraction";

const client = { user: { id: "fixture-bot" } } as Client;
const user = createUserRow();
function tasks(count: number, stepMinutes = 1440): ReminderSelectionRow[] {
  return Array.from({ length: count }, (_, i) => ({
    reminder_id: 1000 + i,
    reminder_purpose: `Task ${i + 1}`,
    reminder_time: new Date(Date.UTC(2040, 11, 24, 22, stepMinutes * i)),
    repetition_interval_hours: null,
    repetition_interval_months: null,
    self_reminder: true,
    channel_disc_id: "fixture-channel",
    created_by_user_id: user.user_id ?? null,
    created_by_nickname: user.user_nickname,
    user_discord_id: "fixture-bot",
    user_nickname: "Mira",
    persona_nickname: null,
  }));
}
let picker: ReturnType<typeof createModalPicker>;
const restores: { mockRestore(): void }[] = [];
let rows: ReminderSelectionRow[];
let offset = 0;
beforeAll(initializeLocalizer);
beforeEach(() => {
  picker = createModalPicker();
  offset = 0;
  restores.push(
    spyOn(stateCache, "getCachedTomoriState").mockImplementation(async () =>
      createPersona({ config: { timezone_offset: offset } }),
    ),
    spyOn(serverScheduleRepository, "loadReminderSelections").mockImplementation(async () => rows),
    spyOn(serverScheduleRepository, "deleteReminderById").mockResolvedValue(true),
    spyOn(serverScheduleRepository, "updateReminder").mockImplementation(async (input) =>
      reminderSchema.parse({ ...rows.find((row) => row.reminder_id === input.reminder_id), ...input }),
    ),
  );
});
afterEach(() => {
  picker.restore();
  for (const spy of restores.splice(0)) spy.mockRestore();
});

for (const [action, execute] of [
  ["edit", edit],
  ["remove", remove],
] as const) {
  describe(`scheduled task ${action}`, () => {
    it.each([25, 26, 100])("opens the right form and writes the last of %i tasks", async (count) => {
      rows = tasks(count);
      const command = execute(client, picker.interaction, user, "en-US");
      await picker.tick();
      if (count > 25) {
        expect(picker.forms).toHaveLength(0);
        expect(collectTextDisplays(picker.current())).toEqual([
          `### ${localizedCopy("en-US", `commands.scheduled-task.${action}.picker_question`)}`,
        ]);
        expect(picker.buttons()).toHaveLength(Math.ceil(count / 25) + 1);
        await picker.press(`range_${Math.floor((count - 1) / 25)}`);
      } else expect(picker.current()).toBeUndefined();
      const options = picker.forms[0].components[0].component?.options;
      expect(options?.map((o) => o.label)).toEqual(
        rows.slice(Math.floor((count - 1) / 25) * 25).map((row) => row.reminder_purpose),
      );
      const submission = picker.submit(0, options?.at(-1)?.value);
      if (action === "edit") {
        const button = createRouteInteraction({
          customId: `scheduled_task_edit_confirm_${submission.id}`,
          overrides: { user: submission.user },
        });
        Object.assign(button, {
          client: picker.interaction.client,
          awaitModalSubmit: picker.interaction.awaitModalSubmit,
        });
        Object.assign(submission, { fetchReply: async () => ({ awaitMessageComponent: async () => button }) });
        await picker.tick();
        expect(submission.calls[0].method).toBe("reply");
        expect(picker.forms[1].components[0].component?.value).toBe(`Task ${count}`);
        picker.submit(1, undefined, {
          reminder_purpose_input: "Observe Mars",
          reminder_time_input: "22:00",
          reminder_interval_input: "0",
        });
      }
      await command;
      await picker.tick();
      expect(picker.buttons()).toHaveLength(0);
      if (action === "edit") {
        expect(serverScheduleRepository.updateReminder).toHaveBeenCalledWith(
          expect.objectContaining({ reminder_id: 999 + count, reminder_purpose: "Observe Mars" }),
        );
        const receipt = collectTextDisplays(picker.current()).join("\n");
        expect(receipt).toContain(localizedCopy("en-US", "commands.scheduled-task.edit.success_title"));
        expect(receipt).toContain("Observe Mars");
        if (count > 25) expect(picker.webhook.deleteMessage).toHaveBeenCalledTimes(1);
      } else {
        expect(submission.calls[0].method).toBe(count > 25 ? "deferUpdate" : "deferReply");
        expect(serverScheduleRepository.deleteReminderById).toHaveBeenCalledWith(999 + count);
        expect(picker.webhook.deleteMessage).not.toHaveBeenCalled();
        expect(collectTextDisplays(picker.current()).join("\n")).toContain(
          localizedCopy("en-US", "commands.scheduled-task.remove.success_description", {
            reminder_purpose: `Task ${count}`,
          }),
        );
      }
    });
  });
}
it.each(["cancelled", "timeout"])("keeps the picker notice after removal is %s", async (outcome) => {
  rows = tasks(26);
  const command = remove(client, picker.interaction, user, "en-US");
  await picker.tick();
  if (outcome === "cancelled") await picker.press("cancel");
  else picker.expire();
  await command;
  expect(collectTextDisplays(picker.current())).toEqual([localizedCopy("en-US", `general.pagination.${outcome}`)]);
  expect(picker.buttons()).toHaveLength(0);
  expect(serverScheduleRepository.deleteReminderById).not.toHaveBeenCalled();
});

it.each(["en-US", "ja"])("labels each end of a split day in the server timezone in %s", async (locale) => {
  offset = 8;
  rows = tasks(51, 5);
  const command = remove(client, picker.interaction, user, locale);
  await picker.tick();
  const time = (index: number) =>
    formatTimeWithOffset(rows[index].reminder_time, offset, { month: "short", year: undefined }, locale);
  expect(
    picker
      .buttons()
      .slice(0, -1)
      .map((b) => b.label),
  ).toEqual([
    time(24),
    localizedCopy("en-US", "general.pagination.range", {
      first: time(25),
      last: formatTimeWithOffset(
        rows[49].reminder_time,
        offset,
        { year: undefined, month: undefined, day: undefined },
        locale,
      ),
    }),
    time(50),
  ]);
  picker.expire();
  await command;
});
it.each(["en-US", "ja"])("uses the first and last local dates and shows a single date once in %s", async (locale) => {
  rows = tasks(26);
  offset = 8;
  const command = edit(client, picker.interaction, user, locale);
  await picker.tick();
  const date = (day: number) =>
    new Date(Date.UTC(2040, 11, day)).toLocaleDateString(locale, { month: "short", day: "numeric", timeZone: "UTC" });
  expect(
    picker
      .buttons()
      .slice(0, -1)
      .map((b) => b.label),
  ).toEqual([localizedCopy("en-US", "general.pagination.range", { first: date(25), last: date(49) }), date(50)]);
  picker.expire();
  await command;
});

it("acknowledges a late removal before a pending timeout edit can overwrite its result", async () => {
  rows = tasks(26);
  const editFinished = Promise.withResolvers<void>();
  picker.webhook.editMessage.mockImplementation(() => editFinished.promise);
  const command = remove(client, picker.interaction, user, "en-US");
  await picker.tick();
  await picker.press("range_1");
  picker.expire();
  const submission = picker.submit(0, "25");
  await picker.tick();
  expect(picker.webhook.editMessage).toHaveBeenCalledTimes(1);
  expect(submission.calls.map((call) => call.method)).toEqual(["deferUpdate"]);
  editFinished.resolve();
  await command;
  expect(submission.calls.map((call) => call.method)).toEqual(["deferUpdate", "editReply"]);
  expect(picker.buttons()).toHaveLength(0);
  expect(collectTextDisplays(picker.current()).join("\n")).toContain(rows[25].reminder_purpose);
});
