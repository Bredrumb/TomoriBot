import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test";
import type { Client, Message } from "discord.js";
import { ReminderProcessor } from "@/timers/reminderProcessor";
import { serverScheduleRepository } from "@/utils/db/repositories/ServerScheduleRepository";
import * as singleAttemptMessage from "@/utils/discord/webhook/singleAttemptMessage";
import { splitSqlStatements } from "@/utils/db/sqlSplitter";
import { initializeLocalizer } from "@/utils/text/localizer";
import { cleanupFixtures, FIXTURE_IDS, insertFixtures, type FixtureRefs } from "./setup/fixtures";
import { DB_TESTS_AVAILABLE, setupTestDb, testSql } from "./setup/testDb";

describe.skipIf(!DB_TESTS_AVAILABLE)("reminder repetition", () => {
  let refs: FixtureRefs;

  beforeAll(async () => {
    await initializeLocalizer();
    await setupTestDb();
    refs = await insertFixtures(testSql);
    await testSql`
      INSERT INTO server_chat_configs (server_id, timezone_offset) VALUES (${refs.serverId}, 9)
      ON CONFLICT (server_id) DO UPDATE SET timezone_offset = EXCLUDED.timezone_offset
    `;
  });

  afterAll(async () => {
    await testSql`DELETE FROM reminders WHERE server_id = ${refs.serverId}`;
    await cleanupFixtures(testSql);
  });

  it("keeps a finite minute schedule when edited and decrements its count when a delivery advances it", async () => {
    const reminderTime = new Date("2099-01-02T03:30:00Z");
    const created = await serverScheduleRepository.addReminder({
      server_id: refs.serverId,
      channel_disc_id: "100000000000000001",
      user_discord_id: "200000000000000001",
      user_nickname: "Juno",
      reminder_purpose: "Check the queue.",
      reminder_time: reminderTime,
      repetition: { unit: "minutes", interval: 15 },
      recurrenceOptions: { limit: { remaining: 3 }, window: { start: 540, end: 1020, timezoneOffset: 5.5 } },
      created_by_user_id: null,
    });
    expect(created).toMatchObject({
      repetition_interval_minutes: 15,
      repetition_interval_hours: null,
      repetition_interval_months: null,
      repeat_remaining_count: 3,
      daily_window_timezone_offset: 5.5,
    });
    const reminderId = created?.reminder_id as number;
    const advanced = await serverScheduleRepository.rescheduleReminder(reminderId, {
      time: new Date("2099-01-02T03:45:00Z"),
      anchorDay: null,
      consumeRepeatCount: true,
    });
    expect(advanced?.repeat_remaining_count).toBe(2);

    const unchanged = await serverScheduleRepository.updateReminder({
      reminder_id: reminderId,
      server_id: refs.serverId,
      reminder_purpose: "Recheck the queue.",
      reminder_time: reminderTime,
      repetition: { unit: "minutes", interval: 15 },
      self_reminder: false,
      user_discord_id: "200000000000000001",
      user_nickname: "Juno",
    });
    expect(unchanged).toMatchObject({ repeat_remaining_count: 2, daily_window_start_minutes: 540 });
  });

  it("carries the server offset and creator to the scheduler and keeps the anchor while edits stay on the same local day", async () => {
    const created = await serverScheduleRepository.addReminder({
      server_id: refs.serverId,
      channel_disc_id: "100000000000000001",
      user_discord_id: "200000000000000001",
      user_nickname: "Juno",
      reminder_purpose: "Pay rent.",
      reminder_time: new Date(Date.now() - 1_000),
      repetition: { unit: "months", interval: 1 },
      created_by_user_id: refs.userId,
    });
    const reminderId = created?.reminder_id as number;
    expect(created).toMatchObject({ repetition_interval_months: 1, repetition_interval_hours: null });

    const due = (await serverScheduleRepository.getDueReminders())?.find((row) => row.reminder_id === reminderId);
    expect(due?.server_timezone_offset).toBe(9);
    expect(due?.created_by_user_disc_id).toBe(FIXTURE_IDS.userDiscId);

    // Relative-time reminders store seconds; at UTC+9 this is Feb 28 09:00:37 on the server's calendar.
    const clampedOccurrence = new Date("2099-02-28T00:00:37.123Z");
    const rescheduled = await serverScheduleRepository.rescheduleReminder(reminderId, {
      time: clampedOccurrence,
      anchorDay: 31,
    });
    expect(rescheduled?.repetition_anchor_day).toBe(31);

    const edit = (reminderTime: Date) =>
      serverScheduleRepository.updateReminder({
        reminder_id: reminderId,
        server_id: refs.serverId,
        reminder_purpose: "Pay rent and utilities.",
        reminder_time: reminderTime,
        repetition: { unit: "months", interval: 1 },
        self_reminder: false,
        user_discord_id: "200000000000000001",
        user_nickname: "Juno",
      });

    expect((await edit(new Date("2099-02-28T00:00:00Z")))?.repetition_anchor_day).toBe(31);
    expect((await edit(new Date("2099-02-28T05:00:00Z")))?.repetition_anchor_day).toBe(31);
    // Still Feb 28 in UTC, but Mar 1 01:00 at UTC+9, so the series moved to a new day.
    expect((await edit(new Date("2099-02-28T16:00:00Z")))?.repetition_anchor_day).toBeNull();
  });

  it("lets a successor deliver an unanswered spoken occurrence exactly once", async () => {
    const priorOwner = randomUUID();
    const currentOwner = randomUUID();
    const created = await serverScheduleRepository.addReminder({
      server_id: refs.serverId,
      channel_disc_id: "100000000000000001",
      user_discord_id: "200000000000000001",
      user_nickname: "Juno",
      reminder_purpose: "Water the fern.",
      reminder_time: new Date(Date.now() - 1_000),
      created_by_user_id: null,
    });
    if (!created?.reminder_id) throw new Error("Expected a persisted reminder");

    const currentController = new AbortController();
    const currentWork = {
      signal: currentController.signal,
      hasOwnership: () => !currentController.signal.aborted,
    };
    using sent = spyOn(singleAttemptMessage, "sendChannelMessageOnce").mockImplementation(
      async (_channel, _payload, beforePost) => {
        await beforePost();
        currentController.abort();
        return { id: "300000000000000001" } as Message;
      },
    );
    const client = {
      channels: {
        fetch: async () => ({
          isTextBased: () => true,
          isDMBased: () => false,
          isSendable: () => true,
          send: () => {},
        }),
      },
    } as unknown as Client;
    const prior = new ReminderProcessor(client, undefined, priorOwner);
    const current = new ReminderProcessor(client, undefined, currentOwner);
    const controller = new AbortController();
    const work = { signal: controller.signal, hasOwnership: () => !controller.signal.aborted };
    const { reminder_id: id, reminder_time: time } = created;

    expect(await serverScheduleRepository.settleSpokenReminder(id, time, null, priorOwner)).toBe(true);
    expect(await serverScheduleRepository.getReminderById(id)).toBeNull();
    expect((await prior.loadDueReminders(work)).some((row) => row.reminder_id === id)).toBe(false);
    controller.abort();
    const checkUp = (await current.loadDueReminders()).find((row) => row.reminder_id === id);
    if (!checkUp?.voice_check_up_id) throw new Error("Expected an outstanding check-up for the new owner");

    await prior.executeReminder(checkUp, work);
    expect(sent).not.toHaveBeenCalled();
    await Promise.all([current.executeReminder(checkUp, currentWork), current.executeReminder(checkUp, currentWork)]);
    expect(sent).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ content: "<@200000000000000001>", enforceNonce: true, nonce: expect.any(String) }),
      expect.any(Function),
    );
    expect(sent).toHaveBeenCalledTimes(1);
    expect(currentController.signal.aborted).toBe(true);
    expect((await current.loadDueReminders()).some((row) => row.reminder_id === id)).toBe(false);
    await current.executeReminder(checkUp);
    expect(sent).toHaveBeenCalledTimes(1);
  });

  it("preserves the next occurrence while a stale text check-up claim is recovered", async () => {
    const priorOwner = randomUUID();
    const currentOwner = randomUUID();
    const created = await serverScheduleRepository.addReminder({
      server_id: refs.serverId,
      channel_disc_id: "100000000000000001",
      user_discord_id: "200000000000000001",
      user_nickname: "Juno",
      reminder_purpose: "Water the fern.",
      reminder_time: new Date(Date.now() - 1_000),
      repetition: { unit: "minutes", interval: 15 },
      recurrenceOptions: { limit: { remaining: 2 } },
      created_by_user_id: null,
    });
    if (!created?.reminder_id) throw new Error("Expected a persisted reminder");
    const { reminder_id: id, reminder_time: time } = created;
    const nextTime = new Date(time.getTime() + 15 * 60_000);
    expect(
      await serverScheduleRepository.settleSpokenReminder(
        id,
        time,
        { time: nextTime, anchorDay: null, consumeRepeatCount: true },
        priorOwner,
      ),
    ).toBe(true);
    expect(await serverScheduleRepository.getReminderById(id)).toMatchObject({
      reminder_time: nextTime,
      repeat_remaining_count: 1,
    });

    await serverScheduleRepository.finishSpokenReminderCheckUp(id, time, priorOwner, true);
    const due = (await serverScheduleRepository.getDueReminders(undefined, priorOwner))?.find(
      (row) => row.reminder_id === id,
    );
    if (!due?.voice_check_up_id) throw new Error("Expected the check-up to be ready for text delivery");
    const checkUpId = due.voice_check_up_id;
    const claim = await serverScheduleRepository.claimVoiceReminderCheckUp(checkUpId, priorOwner, 60_000);
    expect(claim).toBeDefined();
    expect(await serverScheduleRepository.claimVoiceReminderCheckUp(checkUpId, currentOwner, 60_000)).toBeUndefined();
    await testSql`
      UPDATE voice_reminder_check_ups SET next_attempt_at = CURRENT_TIMESTAMP WHERE check_up_id = ${checkUpId}
    `;
    const recovered = await serverScheduleRepository.claimVoiceReminderCheckUp(checkUpId, currentOwner, 60_000);
    if (claim === undefined || recovered === undefined) throw new Error("Expected both attempts to acquire the row");
    expect(recovered).toBeGreaterThan(claim);
    await serverScheduleRepository.completeVoiceReminderCheckUp(checkUpId, claim);
    const [stillClaimed] = await testSql`
      SELECT delivery_retry_count FROM voice_reminder_check_ups WHERE check_up_id = ${checkUpId}
    `;
    expect(stillClaimed?.delivery_retry_count).toBe(recovered);
    await serverScheduleRepository.completeVoiceReminderCheckUp(checkUpId, recovered);
    expect(await serverScheduleRepository.getReminderById(id)).toMatchObject({ reminder_time: nextTime });
  });

  it("returns pending check-ups to the one-time reminder queue on rollback", async () => {
    const migration = "../../../src/db/migrations/153_voice_reminder_check_ups";
    const up = splitSqlStatements(await Bun.file(new URL(`${migration}.sql`, import.meta.url)).text());
    const down = splitSqlStatements(await Bun.file(new URL(`${migration}.down.sql`, import.meta.url)).text());
    const dueAt = new Date(Date.now() - 60_000);
    const retryAt = new Date(Date.now() + 30_000);
    const recurringAt = new Date(Date.now() + 600_000);

    await testSql.begin(async (tx) => {
      await tx`CREATE SCHEMA voice_reminder_rollback`;
      await tx`SET LOCAL search_path = voice_reminder_rollback`;
      await tx`CREATE TABLE servers (server_id INT PRIMARY KEY)`;
      await tx`CREATE TABLE users (user_id INT PRIMARY KEY)`;
      await tx`
        CREATE TABLE reminders (
          reminder_id INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
          server_id INT REFERENCES servers (server_id),
          channel_disc_id TEXT,
          user_discord_id TEXT,
          user_nickname TEXT,
          reminder_purpose TEXT,
          reminder_time TIMESTAMPTZ,
          next_attempt_at TIMESTAMPTZ,
          created_by_user_id INT REFERENCES users (user_id),
          repetition_interval_minutes INT
        )
      `;
      await tx`INSERT INTO servers VALUES (1)`;
      await tx`INSERT INTO users VALUES (1)`;
      const [recurring] = await tx<{ reminder_id: number }[]>`
        INSERT INTO reminders (
          server_id, channel_disc_id, user_discord_id, user_nickname, reminder_purpose, reminder_time,
          created_by_user_id, repetition_interval_minutes
        )
        VALUES (1, '100000000000000001', '200000000000000001', 'Juno', 'Water the fern.', ${recurringAt}, 1, 10)
        RETURNING reminder_id
      `;
      if (!recurring) throw new Error("Expected a recurring reminder");
      for (const statement of up) await tx.unsafe(statement);
      await tx`
        INSERT INTO voice_reminder_check_ups (
          reminder_id, reminder_time, server_id, owner_id, channel_disc_id, user_discord_id, user_nickname,
          reminder_purpose, created_by_user_id, next_attempt_at
        )
        VALUES (
          ${recurring.reminder_id}, ${dueAt}, 1, ${randomUUID()}, '100000000000000001', '200000000000000001',
          'Juno', 'Water the fern.', 1, ${retryAt}
        )
      `;
      for (const statement of [...down, ...down]) await tx.unsafe(statement);
      const [checkUpTable] = await tx`SELECT to_regclass('voice_reminder_check_ups') AS relation`;
      expect(checkUpTable?.relation).toBeNull();
      const reminders = await tx`
        SELECT reminder_id, reminder_time, next_attempt_at, created_by_user_id, repetition_interval_minutes
        FROM reminders ORDER BY reminder_time
      `;
      expect(reminders).toHaveLength(2);
      expect(reminders[0]).toMatchObject({
        reminder_time: dueAt,
        next_attempt_at: retryAt,
        created_by_user_id: 1,
        repetition_interval_minutes: null,
      });
      expect(reminders[1]).toMatchObject({
        reminder_id: recurring.reminder_id,
        reminder_time: recurringAt,
        repetition_interval_minutes: 10,
      });
      for (const statement of up) await tx.unsafe(statement);
      expect(await tx`SELECT check_up_id FROM voice_reminder_check_ups`).toHaveLength(0);
      await tx`DROP SCHEMA voice_reminder_rollback CASCADE`;
    });
  });
});
