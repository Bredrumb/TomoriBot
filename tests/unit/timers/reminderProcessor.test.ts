import { DiscordAPIError, type MessageCreateOptions, RESTJSONErrorCodes } from "discord.js";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, mock, spyOn } from "bun:test";

// Static imports evaluate before `mock.module`, so spreading them keeps full surfaces across unrelated files in
// process-global `bun test` runs.
import * as realMatrix from "@/utils/bridges/matrix";
import * as realTomoriStateCache from "@/utils/cache/tomoriStateCache";
import * as realUserCache from "@/utils/cache/userCache";
import * as realRepositories from "@/utils/db/repositories";
import * as realMentionHelper from "@/utils/discord/mentionHelper";
import * as singleAttempt from "@/utils/discord/webhook/singleAttemptMessage";
import * as realWebhookManager from "@/utils/discord/webhookManager";
import * as realTomoriChat from "@/events/messageCreate/tomoriChat";
import * as realLogger from "@/utils/misc/logger";
import type { ChatIncoming, QueuedMessageDiscardHandler } from "@/utils/chat/types";
import type { ScheduledWorkContext } from "@/timers/scheduledWorkContext";
import { markTextQuotaRefused, type TextQuotaRefusalReason } from "@/utils/chat/textQuotaState";
import { initializeLocalizer } from "@/utils/text/localizer";
import { localizedCopy } from "../../helpers/localeCases";
import { createPersona } from "../../helpers/fixtures";
import * as voiceReminders from "@/utils/voice/voiceReminders";
import type { ReminderOccurrence } from "@/utils/text/processors/reminderRepetition";
import { createScopedModuleMocker, overrideMembers } from "../../helpers/mockSurface";

const getDueRemindersMock = mock<typeof realRepositories.serverScheduleRepository.getDueReminders>(async () => []);
const rescheduleReminderMock = mock(
  async (_reminderId: number, nextOccurrence: ReminderOccurrence, _failedOccurrenceCount?: number) => ({
    reminder_id: _reminderId,
    reminder_time: nextOccurrence.time,
  }),
);
const scheduleReminderRetryMock = mock(
  async (_reminderId: number, nextAttemptAt: Date, deliveryRetryCount: number) => ({
    reminder_id: _reminderId,
    next_attempt_at: nextAttemptAt,
    delivery_retry_count: deliveryRetryCount,
  }),
);
const deleteReminderByIdMock = mock(async () => true);
const tomoriChatMock = mock<typeof realTomoriChat.tomoriChat>(async () => "run");
const ensureDiscordUserMentionMock = mock(async () => {});
const blacklistedCreators = new Set<string>();
const cachedPersonas = mock<typeof realTomoriStateCache.getCachedAllPersonas>(async () => []);

const scopedMock = createScopedModuleMocker(mock, {
  "@/utils/db/repositories": realRepositories,
  "@/events/messageCreate/tomoriChat": realTomoriChat,
  "@/utils/discord/mentionHelper": realMentionHelper,
  "@/utils/cache/tomoriStateCache": realTomoriStateCache,
  "@/utils/cache/userCache": realUserCache,
  "@/utils/discord/webhookManager": realWebhookManager,
  "@/utils/bridges/matrix": realMatrix,
});

scopedMock.module("@/utils/db/repositories", () => ({
  ...realRepositories,
  // Repositories are class instances, so delegate through the prototype to keep
  // the methods this file does not stub available to later test files.
  serverScheduleRepository: overrideMembers(realRepositories.serverScheduleRepository, {
    getDueReminders: getDueRemindersMock,
    rescheduleReminder: rescheduleReminderMock,
    scheduleReminderRetry: scheduleReminderRetryMock,
    deleteReminderById: deleteReminderByIdMock,
  }),
}));

scopedMock.module("@/events/messageCreate/tomoriChat", () => ({
  ...realTomoriChat,
  tomoriChat: tomoriChatMock,
}));

scopedMock.module("@/utils/discord/mentionHelper", () => ({
  ...realMentionHelper,
  ensureDiscordUserMention: ensureDiscordUserMentionMock,
}));

scopedMock.module("@/utils/cache/tomoriStateCache", () => ({
  ...realTomoriStateCache,
  getCachedAllPersonas: cachedPersonas,
}));

scopedMock.module("@/utils/cache/userCache", () => ({
  ...realUserCache,
  getCachedBlacklistStatus: async (_serverDiscId: string, userDiscId: string) => blacklistedCreators.has(userDiscId),
}));

scopedMock.module("@/utils/discord/webhookManager", () => ({
  ...realWebhookManager,
  getOrCreateWebhook: mock(async () => ({ webhook: null })),
  resolvePersonaWebhookIdentity: mock(async () => ({})),
  sendWebhookMessageWithIdentity: mock(async () => {}),
}));

scopedMock.module("@/utils/bridges/matrix", () => ({
  ...realMatrix,
  sendMatrixReminderMention: mock(async () => {}),
}));

let ReminderProcessor: typeof import("@/timers/reminderProcessor").ReminderProcessor;

async function runDueReminders(processor: InstanceType<typeof ReminderProcessor>, work?: ScheduledWorkContext) {
  for (const reminder of await processor.loadDueReminders(work)) await processor.executeReminder(reminder, work);
}

// Log silencing uses spyOn on the live singleton rather than mock.module because mock.module persists across files
// and breaks later spyOn calls.
const silencedLogMethods = ["error", "info", "success", "warn"] as const;
const logSpies = silencedLogMethods.map((method) => spyOn(realLogger.log, method));

beforeAll(async () => {
  // `error` is the only async member, so its replacement has to stay thenable for callers that
  // chain `.catch()` on the returned promise.
  for (const spy of logSpies) spy.mockImplementation((() => undefined) as never);
  logSpies[0].mockImplementation((async () => undefined) as never);

  ({ ReminderProcessor } = await import("@/timers/reminderProcessor"));
});

afterAll(() => {
  for (const spy of logSpies) spy.mockRestore();
});

function makeReminder(overrides: Record<string, unknown> = {}) {
  return {
    reminder_id: 42,
    server_id: 1,
    channel_disc_id: "channel_001",
    user_discord_id: "user_001",
    user_nickname: "User",
    reminder_purpose: "Take meds",
    reminder_time: new Date(Date.now() - 1_000),
    next_attempt_at: null,
    delivery_retry_count: 0,
    failed_occurrence_count: 0,
    repetition_interval_hours: null,
    self_reminder: false,
    created_by_user_id: 1,
    persona_id: null,
    created_at: new Date(),
    updated_at: new Date(),
    ...overrides,
  };
}

function makeClient() {
  const message = {
    id: "message_001",
    author: {
      username: "User",
      bot: false,
    },
  };
  const channel = {
    id: "channel_001",
    isTextBased: () => true,
    isDMBased: () => false,
    isSendable: () => true,
    send: mock(async (_payload?: MessageCreateOptions) => ({ id: "fallback_001" })),
    messages: {
      fetch: mock(async () => ({
        first: () => message,
      })),
    },
  };

  const dmUser = { send: mock(async (_payload?: unknown) => ({ id: "dm_001" })) };

  return {
    user: {
      id: "bot_001",
    },
    channels: {
      fetch: mock(async () => channel),
    },
    users: {
      fetch: mock(async () => dmUser),
    },
    dmUser,
  };
}

describe("ReminderProcessor delivery acknowledgement", () => {
  beforeEach(() => {
    getDueRemindersMock.mockImplementation(async () => []);
    rescheduleReminderMock.mockImplementation(async (_reminderId: number, nextOccurrence: ReminderOccurrence) => ({
      reminder_id: _reminderId,
      reminder_time: nextOccurrence.time,
    }));
    scheduleReminderRetryMock.mockImplementation(
      async (_reminderId: number, nextAttemptAt: Date, deliveryRetryCount: number) => ({
        reminder_id: _reminderId,
        next_attempt_at: nextAttemptAt,
        delivery_retry_count: deliveryRetryCount,
      }),
    );
    deleteReminderByIdMock.mockImplementation(async () => true);
    tomoriChatMock.mockImplementation(async () => "run");
    ensureDiscordUserMentionMock.mockClear();
  });

  afterEach(() => {
    getDueRemindersMock.mockClear();
    rescheduleReminderMock.mockClear();
    scheduleReminderRetryMock.mockClear();
    deleteReminderByIdMock.mockClear();
    tomoriChatMock.mockClear();
  });

  it("reschedules instead of deleting when /kill stops reminder generation", async () => {
    const reminder = makeReminder();
    getDueRemindersMock.mockImplementation(async () => [reminder]);
    tomoriChatMock.mockImplementation(async (input) => {
      await input.onGenerationResult?.({
        status: "stopped_by_user",
        streamResults: [],
        personaResponses: [],
      });
      return "run";
    });

    const before = Date.now();
    await runDueReminders(new ReminderProcessor(makeClient() as never));

    expect(deleteReminderByIdMock).not.toHaveBeenCalled();
    expect(scheduleReminderRetryMock).toHaveBeenCalledTimes(1);
    expect(scheduleReminderRetryMock.mock.calls[0]?.[0]).toBe(reminder.reminder_id);
    expect(scheduleReminderRetryMock.mock.calls[0]?.[1].getTime()).toBeGreaterThanOrEqual(before + 1_000);
    expect(reminder.reminder_time.getTime()).toBeLessThan(before);
    expect(tomoriChatMock.mock.calls[0]?.[0].shouldSurfaceUserErrors).toBeFalse();
  });

  it("deletes a one-time reminder after acknowledged generation", async () => {
    const reminder = makeReminder();
    getDueRemindersMock.mockImplementation(async () => [reminder]);
    tomoriChatMock.mockImplementation(async (input) => {
      await input.onGenerationResult?.({
        status: "completed",
        streamResults: [],
        personaResponses: [{ personaName: "Tomori", text: "Reminder!", personaId: 1 }],
      });
      return "run";
    });

    await runDueReminders(new ReminderProcessor(makeClient() as never));

    expect(rescheduleReminderMock).not.toHaveBeenCalled();
    expect(scheduleReminderRetryMock).not.toHaveBeenCalled();
    expect(deleteReminderByIdMock).toHaveBeenCalledWith(reminder.reminder_id);
  });

  it("expires a recurring task whose cutoff elapsed before the worker got to it", async () => {
    const reminder = makeReminder({
      repetition_interval_minutes: 5,
      reminder_time: new Date(Date.now() - 60_000),
      repeat_until_time: new Date(Date.now() - 30_000),
    });
    getDueRemindersMock.mockImplementation(async () => [reminder]);

    await runDueReminders(new ReminderProcessor(makeClient() as never));

    expect(deleteReminderByIdMock).toHaveBeenCalledWith(reminder.reminder_id);
    expect(tomoriChatMock).not.toHaveBeenCalled();
  });

  it("moves a due task to the opening of a closed daily window without consuming its remaining count", async () => {
    const clock = spyOn(Date, "now").mockReturnValue(Date.parse("2026-09-12T16:00:00Z"));
    try {
      const reminder = makeReminder({
        repetition_interval_minutes: 15,
        repeat_remaining_count: 3,
        daily_window_start_minutes: 9 * 60,
        daily_window_end_minutes: 17 * 60,
        daily_window_timezone_offset: 5.5,
      });
      getDueRemindersMock.mockImplementation(async () => [reminder]);

      await runDueReminders(new ReminderProcessor(makeClient() as never));

      expect(tomoriChatMock).not.toHaveBeenCalled();
      expect(deleteReminderByIdMock).not.toHaveBeenCalled();
      expect(rescheduleReminderMock.mock.calls[0]?.[1]).toEqual({
        time: new Date("2026-09-13T03:30:00Z"),
        anchorDay: null,
      });
    } finally {
      clock.mockRestore();
    }
  });

  it("counts successful deliveries and deletes a finite schedule after its last one", async () => {
    const continuing = makeReminder({ repetition_interval_minutes: 15, repeat_remaining_count: 2 });
    const finishing = makeReminder({ reminder_id: 43, repetition_interval_minutes: 15, repeat_remaining_count: 1 });
    getDueRemindersMock.mockImplementation(async () => [continuing, finishing]);
    tomoriChatMock.mockImplementation(async (input) => {
      await input.onGenerationResult?.({ status: "completed", streamResults: [], personaResponses: [] });
      return "run";
    });

    await runDueReminders(new ReminderProcessor(makeClient() as never));

    expect(rescheduleReminderMock.mock.calls[0]?.[1]).toMatchObject({ consumeRepeatCount: true });
    expect(deleteReminderByIdMock).toHaveBeenCalledWith(finishing.reminder_id);
    expect(deleteReminderByIdMock).not.toHaveBeenCalledWith(continuing.reminder_id);
  });

  it("settles delivered reminders during drain but never after owner epoch loss", async () => {
    for (const lostOwner of [false, true]) {
      const reminder = makeReminder({ repetition_interval_hours: lostOwner ? null : 24 });
      const scheduler = new AbortController();
      const owner = new AbortController();
      getDueRemindersMock.mockImplementation(async () => [reminder]);
      tomoriChatMock.mockImplementation(async (input) => {
        scheduler.abort();
        if (lostOwner) owner.abort();
        await input.onGenerationResult?.({
          status: "completed",
          streamResults: [],
          personaResponses: [{ personaName: "Tomori", text: "Reminder!", personaId: 1 }],
        });
        return "run";
      });
      await runDueReminders(new ReminderProcessor(makeClient() as never), {
        signal: scheduler.signal,
        ownerSignal: owner.signal,
        hasOwnership: () => true,
      });
      expect(rescheduleReminderMock).toHaveBeenCalledTimes(1);
      expect(deleteReminderByIdMock).not.toHaveBeenCalled();
      expect(ensureDiscordUserMentionMock).not.toHaveBeenCalled();
    }
  });

  it("keeps queued reminders leased and retries them when the queue is cleared", async () => {
    const reminder = makeReminder();
    let onQueueDiscard: QueuedMessageDiscardHandler | undefined;
    getDueRemindersMock.mockImplementation(async () => [reminder]);
    tomoriChatMock.mockImplementation(async (input) => {
      onQueueDiscard = input.onQueueDiscard;
      return "queued";
    });
    const processor = new ReminderProcessor(makeClient() as never);

    await runDueReminders(processor);
    await runDueReminders(processor);

    expect(tomoriChatMock).toHaveBeenCalledTimes(1);
    expect(deleteReminderByIdMock).not.toHaveBeenCalled();
    expect(scheduleReminderRetryMock).not.toHaveBeenCalled();

    await onQueueDiscard?.("channel_queue_cleared");

    expect(scheduleReminderRetryMock).toHaveBeenCalledTimes(1);
    expect(deleteReminderByIdMock).not.toHaveBeenCalled();
  });

  it("routes automated DM turns through the reminder's stored private-server identity", async () => {
    const reminder = makeReminder({
      server_disc_id: "human_001",
      server_is_dm_channel: true,
    });
    getDueRemindersMock.mockImplementation(async () => [reminder]);

    await runDueReminders(new ReminderProcessor(makeClient() as never));

    expect(tomoriChatMock.mock.calls[0]?.[0].systemTriggerIdentity).toEqual({
      serverDiscId: "human_001",
      userDiscId: "human_001",
    });
  });

  it("treats the latest channel message as a bystander anchor and credits the reminder's creator", async () => {
    getDueRemindersMock.mockImplementation(async () => [makeReminder({ created_by_user_id: 7 })]);

    await runDueReminders(new ReminderProcessor(makeClient() as never));

    const input = tomoriChatMock.mock.calls[0]?.[0];
    expect(input?.borrowsTriggerMessage).toBeTrue();
    expect(input?.reminderData?.created_by_user_id).toBe(7);
  });
});

describe("ReminderProcessor delivery retry cap", () => {
  beforeEach(() => {
    getDueRemindersMock.mockImplementation(async () => []);
    rescheduleReminderMock.mockImplementation(async (_reminderId: number, nextOccurrence: ReminderOccurrence) => ({
      reminder_id: _reminderId,
      reminder_time: nextOccurrence.time,
    }));
    scheduleReminderRetryMock.mockImplementation(
      async (_reminderId: number, nextAttemptAt: Date, deliveryRetryCount: number) => ({
        reminder_id: _reminderId,
        next_attempt_at: nextAttemptAt,
        delivery_retry_count: deliveryRetryCount,
      }),
    );
    deleteReminderByIdMock.mockImplementation(async () => true);
    ensureDiscordUserMentionMock.mockClear();
  });

  afterEach(() => {
    getDueRemindersMock.mockClear();
    rescheduleReminderMock.mockClear();
    scheduleReminderRetryMock.mockClear();
    deleteReminderByIdMock.mockClear();
    tomoriChatMock.mockClear();
  });

  function alwaysFailDelivery() {
    tomoriChatMock.mockImplementation(async (input) => {
      await input.onGenerationResult?.({
        status: "stopped_by_user",
        streamResults: [],
        personaResponses: [],
      });
      return "run";
    });
  }

  function alwaysSucceedDelivery() {
    tomoriChatMock.mockImplementation(async (input) => {
      await input.onGenerationResult?.({
        status: "completed",
        streamResults: [],
        personaResponses: [{ personaName: "Tomori", text: "Reminder!", personaId: 1 }],
      });
      return "run";
    });
  }

  it("stops retrying after the cap and falls back to a plain embed", async () => {
    const reminder = makeReminder();
    getDueRemindersMock.mockImplementation(async () => [reminder]);
    alwaysFailDelivery();

    const client = makeClient();
    const channel = await client.channels.fetch();
    const processor = new ReminderProcessor(client as never);

    for (let attempt = 0; attempt < 5; attempt++) {
      await runDueReminders(processor);
    }

    expect(scheduleReminderRetryMock).toHaveBeenCalledTimes(5);
    expect(deleteReminderByIdMock).not.toHaveBeenCalled();
    expect(channel.send).not.toHaveBeenCalled();

    await runDueReminders(processor);

    expect(scheduleReminderRetryMock).toHaveBeenCalledTimes(5);
    expect(deleteReminderByIdMock).toHaveBeenCalledWith(reminder.reminder_id);
    expect(channel.send).toHaveBeenCalledTimes(1);

    const fallbackPayload = channel.send.mock.calls[0]?.[0] as
      | { content?: string; embeds?: Array<{ toJSON(): { description?: string } }> }
      | undefined;
    expect(fallbackPayload?.content).toBe("<@user_001>");
    const fallbackDescription = fallbackPayload?.embeds?.[0]?.toJSON().description;
    expect(fallbackDescription).toContain("Take meds");
    expect(fallbackDescription).toContain("```text");
  });

  it("keeps a failed recurring reminder on its original cadence after the retry cap", async () => {
    const canonicalTime = new Date(Date.now() - 90 * 60 * 1_000);
    const reminder = makeReminder({
      reminder_time: canonicalTime,
      repetition_interval_hours: 1,
    });
    getDueRemindersMock.mockImplementation(async () => [reminder]);
    alwaysFailDelivery();

    const client = makeClient();
    const channel = await client.channels.fetch();
    const processor = new ReminderProcessor(client as never);
    for (let attempt = 0; attempt <= 5; attempt++) {
      await runDueReminders(processor);
    }

    expect(scheduleReminderRetryMock).toHaveBeenCalledTimes(5);
    expect(rescheduleReminderMock).toHaveBeenCalledTimes(1);
    expect(deleteReminderByIdMock).not.toHaveBeenCalled();
    const nextOccurrence = rescheduleReminderMock.mock.calls[0]?.[1].time;
    expect(nextOccurrence?.getTime()).toBeGreaterThan(Date.now());
    expect(((nextOccurrence?.getTime() ?? 0) - canonicalTime.getTime()) % (60 * 60 * 1_000)).toBe(0);

    const fallbackPayload = channel.send.mock.calls[0]?.[0] as
      | { embeds?: Array<{ toJSON(): { footer?: { text?: string } } }> }
      | undefined;
    const footerText = fallbackPayload?.embeds?.[0]?.toJSON().footer?.text;
    expect(
      footerText?.startsWith("reminders.triggered_footer_recurring_retained") ||
        footerText?.includes("original cadence"),
    ).toBeTrue();
    expect(footerText).not.toContain("[tomori:v1:");
  });

  it("does not mention a user when a self-task falls back", async () => {
    const reminder = makeReminder({ self_reminder: true });
    getDueRemindersMock.mockImplementation(async () => [reminder]);
    alwaysFailDelivery();

    const client = makeClient();
    const channel = await client.channels.fetch();
    const processor = new ReminderProcessor(client as never);
    for (let attempt = 0; attempt <= 5; attempt++) {
      await runDueReminders(processor);
    }

    const fallbackPayload = channel.send.mock.calls[0]?.[0] as { content?: string } | undefined;
    expect(fallbackPayload?.content).toBeUndefined();
  });

  it("resets the retry budget once a delivery is acknowledged", async () => {
    // Recurring so an acknowledged delivery reschedules rather than deleting, which
    // keeps deleteReminderById unambiguous evidence that the cap fired.
    const reminder = makeReminder({ repetition_interval_hours: 24 });
    getDueRemindersMock.mockImplementation(async () => [reminder]);
    const processor = new ReminderProcessor(makeClient() as never);

    alwaysFailDelivery();
    for (let attempt = 0; attempt < 3; attempt++) {
      await runDueReminders(processor);
    }

    alwaysSucceedDelivery();
    await runDueReminders(processor);

    alwaysFailDelivery();
    for (let attempt = 0; attempt < 3; attempt++) {
      await runDueReminders(processor);
    }

    // Six failures total: without the reset the cap would have fired on the last one.
    expect(deleteReminderByIdMock).not.toHaveBeenCalled();
  });

  it("skips retries once a recurring reminder has failed three occurrences in a row", async () => {
    const reminder = makeReminder({ repetition_interval_hours: 24, failed_occurrence_count: 3 });
    getDueRemindersMock.mockImplementation(async () => [reminder]);
    alwaysFailDelivery();

    const client = makeClient();
    const channel = await client.channels.fetch();
    await runDueReminders(new ReminderProcessor(client as never));

    expect(scheduleReminderRetryMock).not.toHaveBeenCalled();
    expect(channel.send).toHaveBeenCalledTimes(1);
    expect(deleteReminderByIdMock).not.toHaveBeenCalled();
    expect(rescheduleReminderMock.mock.calls[0]?.[2]).toBe(4);
  });

  it("removes a dead recurring reminder whose fallback cannot reach its channel and tells the recipient", async () => {
    const reminder = makeReminder({ repetition_interval_hours: 24, failed_occurrence_count: 3 });
    getDueRemindersMock.mockImplementation(async () => [reminder]);
    alwaysFailDelivery();

    const client = makeClient();
    const channel = await client.channels.fetch();
    channel.send.mockImplementation(async () => {
      throw new Error("Missing Permissions");
    });
    await runDueReminders(new ReminderProcessor(client as never));

    expect(deleteReminderByIdMock).toHaveBeenCalledWith(reminder.reminder_id);
    expect(rescheduleReminderMock).not.toHaveBeenCalled();
    expect(client.dmUser.send).toHaveBeenCalledTimes(1);
  });

  it("falls back on the first attempt when the provider refuses the key, but retries a transient failure", async () => {
    for (const [providerError, retries] of [
      [{ type: "api_error", code: "403", message: "PERMISSION_DENIED", retryable: false }, 0],
      [{ type: "provider_overloaded", code: "503", message: "Service unavailable", retryable: true }, 1],
    ] as const) {
      scheduleReminderRetryMock.mockClear();
      rescheduleReminderMock.mockClear();
      const reminder = makeReminder({ repetition_interval_hours: 24 });
      getDueRemindersMock.mockImplementation(async () => [reminder]);
      tomoriChatMock.mockImplementation(async (input) => {
        await input.onGenerationResult?.({
          status: "error",
          streamResults: [{ status: "error", data: providerError }],
          personaResponses: [],
        });
        return "run";
      });
      const client = makeClient();
      const channel = await client.channels.fetch();
      await runDueReminders(new ReminderProcessor(client as never));

      expect(scheduleReminderRetryMock).toHaveBeenCalledTimes(retries);
      expect(channel.send).toHaveBeenCalledTimes(1 - retries);
      expect(rescheduleReminderMock).toHaveBeenCalledTimes(1 - retries);
    }
  });

  it("files an exhausted retry budget and a channel that denies the fallback as warnings, not incidents", async () => {
    const [errorLog, , , warnLog] = logSpies;
    const logged = (spy: typeof errorLog, prefix: string) =>
      spy.mock.calls.filter(([message]) => String(message).startsWith(prefix)).length;
    for (const [fallbackError, fallbackErrorLogs] of [
      [new DiscordAPIError({ code: 50013, message: "Missing Permissions" }, 50013, 403, "POST", "/", {}), 0],
      [new DiscordAPIError({ code: 10003, message: "Unknown Channel" }, 10003, 404, "POST", "/", {}), 0],
      [new Error("socket hang up"), 1],
    ] as const) {
      errorLog.mockClear();
      warnLog.mockClear();
      const reminder = makeReminder({ repetition_interval_hours: 24, delivery_retry_count: 5 });
      getDueRemindersMock.mockImplementation(async () => [reminder]);
      alwaysFailDelivery();
      const client = makeClient();
      const channel = await client.channels.fetch();
      channel.send.mockImplementation(async () => {
        throw fallbackError;
      });
      await runDueReminders(new ReminderProcessor(client as never));

      expect(logged(errorLog, "Reminder 42 exhausted")).toBe(0);
      expect(logged(warnLog, "Reminder 42 exhausted")).toBe(1);
      expect(logged(errorLog, "Failed to send fallback reminder")).toBe(fallbackErrorLogs);
      expect(logged(warnLog, "Failed to send fallback reminder")).toBe(1 - fallbackErrorLogs);
    }
  });

  it("does not DM the bot itself when removing a dead recurring self-task", async () => {
    const reminder = makeReminder({ repetition_interval_hours: 24, failed_occurrence_count: 3, self_reminder: true });
    getDueRemindersMock.mockImplementation(async () => [reminder]);
    alwaysFailDelivery();

    const client = makeClient();
    const channel = await client.channels.fetch();
    channel.send.mockImplementation(async () => {
      throw new Error("Missing Permissions");
    });
    await runDueReminders(new ReminderProcessor(client as never));

    expect(deleteReminderByIdMock).toHaveBeenCalledWith(reminder.reminder_id);
    expect(client.users.fetch).not.toHaveBeenCalled();
  });

  it("counts a lost channel toward the streak instead of deleting a recurring reminder on its first failure", async () => {
    const reminder = makeReminder({ repetition_interval_hours: 24 });
    getDueRemindersMock.mockImplementation(async () => [reminder]);

    const client = makeClient();
    client.channels.fetch.mockImplementation(async () => {
      throw new Error("Missing Access");
    });
    await runDueReminders(new ReminderProcessor(client as never));

    expect(deleteReminderByIdMock).not.toHaveBeenCalled();
    expect(rescheduleReminderMock.mock.calls[0]?.[2]).toBe(1);
  });

  it.each([
    [RESTJSONErrorCodes.UnknownChannel, "Unknown Channel", 404],
    [RESTJSONErrorCodes.MissingAccess, "Missing Access", 403],
  ] as const)("settles an unreachable channel (Discord code %s) after one fetch", async (code, message, status) => {
    const reminder = makeReminder({ repetition_interval_hours: 1 });
    getDueRemindersMock.mockImplementation(async () => [reminder]);
    const [errorLog] = logSpies;
    errorLog.mockClear();
    const client = makeClient();
    client.channels.fetch.mockRejectedValue(new DiscordAPIError({ code, message }, code, status, "GET", "/", {}));

    await runDueReminders(new ReminderProcessor(client as never));

    expect(client.channels.fetch).toHaveBeenCalledTimes(1);
    expect(errorLog).not.toHaveBeenCalled();
    expect(tomoriChatMock).not.toHaveBeenCalled();
    expect(deleteReminderByIdMock).not.toHaveBeenCalled();
    expect(rescheduleReminderMock.mock.calls[0]?.[2]).toBe(1);
  });

  it("keeps an hourly reminder with an unreachable channel until its failure streak spans a day", async () => {
    const reminder = makeReminder({ repetition_interval_hours: 1, failed_occurrence_count: 3 });
    getDueRemindersMock.mockImplementation(async () => [reminder]);
    alwaysFailDelivery();

    const client = makeClient();
    const channel = await client.channels.fetch();
    channel.send.mockImplementation(async () => {
      throw new Error("Missing Permissions");
    });
    await runDueReminders(new ReminderProcessor(client as never));

    expect(deleteReminderByIdMock).not.toHaveBeenCalled();
    expect(rescheduleReminderMock.mock.calls[0]?.[2]).toBe(4);
  });

  it("clears the failure streak once an occurrence is delivered", async () => {
    const reminder = makeReminder({ repetition_interval_hours: 24, failed_occurrence_count: 3 });
    getDueRemindersMock.mockImplementation(async () => [reminder]);
    alwaysSucceedDelivery();

    await runDueReminders(new ReminderProcessor(makeClient() as never));

    expect(rescheduleReminderMock.mock.calls[0]?.[2] ?? 0).toBe(0);
    expect(reminder.failed_occurrence_count).toBe(0);
  });

  it("neutralizes backtick runs (3, 4, 5, 6, 8) in fallback description so no two adjacent backticks survive", async () => {
    for (const runLen of [3, 4, 5, 6, 8]) {
      const purpose = `prefix ${"`".repeat(runLen)} middle ${"`".repeat(runLen)} suffix`;
      const reminder = makeReminder({ reminder_purpose: purpose });
      getDueRemindersMock.mockImplementation(async () => [reminder]);
      alwaysFailDelivery();

      const client = makeClient();
      const channel = await client.channels.fetch();
      const processor = new ReminderProcessor(client as never);
      for (let attempt = 0; attempt <= 5; attempt++) {
        await runDueReminders(processor);
      }

      const fallbackPayload = channel.send.mock.calls[0]?.[0] as
        | { embeds?: Array<{ toJSON(): { description?: string } }> }
        | undefined;
      const description = fallbackPayload?.embeds?.[0]?.toJSON().description ?? "";
      const fenceStart = description.indexOf("```text\n");
      const fenceEnd = description.lastIndexOf("\n```");
      expect(fenceStart).toBeGreaterThanOrEqual(0);
      expect(fenceEnd).toBeGreaterThan(fenceStart);
      const innerContent = description.slice(fenceStart + "```text\n".length, fenceEnd);
      expect(innerContent).not.toContain("``");
    }
  });
});

describe("ReminderProcessor scheduled task text quota", () => {
  beforeAll(initializeLocalizer);
  const sendOnce = spyOn(singleAttempt, "sendChannelMessageOnce").mockImplementation(
    async (channel, payload, beforePost) => {
      await beforePost();
      return channel.send(payload);
    },
  );
  afterAll(() => sendOnce.mockRestore());

  afterEach(() => {
    blacklistedCreators.clear();
    getDueRemindersMock.mockImplementation(async () => []);
    tomoriChatMock.mockImplementation(async () => "run");
    tomoriChatMock.mockClear();
    deleteReminderByIdMock.mockClear();
    rescheduleReminderMock.mockClear();
    scheduleReminderRetryMock.mockClear();
  });

  function refuseQuota(reason: TextQuotaRefusalReason) {
    tomoriChatMock.mockImplementation(async (input) => {
      if (input.textQuotaTriggerKey) markTextQuotaRefused(input.textQuotaTriggerKey, reason);
      await input.onGenerationResult?.({ status: "skipped", streamResults: [], personaResponses: [] });
      return "run";
    });
  }

  function sentNotice(channel: { send: { mock: { calls: unknown[][] } } }) {
    const payload = channel.send.mock.calls[0]?.[0] as
      | { content?: string; embeds?: Array<{ toJSON(): { title?: string } }> }
      | undefined;
    return { content: payload?.content, title: payload?.embeds?.[0]?.toJSON().title ?? "" };
  }

  it.each([
    { selfReminder: true, lostAck: false },
    { selfReminder: false, lostAck: false },
    { selfReminder: true, lostAck: true },
    { selfReminder: false, lostAck: true },
  ])("settles a jail notice once without voice or AI (self-task $selfReminder, lost acknowledgement $lostAck)", async ({
    selfReminder,
    lostAck,
  }) => {
    const client = makeClient();
    const channel = await client.channels.fetch();
    if (lostAck) channel.send.mockRejectedValueOnce(new Error("socket hang up"));
    const voice = spyOn(voiceReminders, "tryVoiceReminder").mockResolvedValue(false);
    const persona = createPersona({ jailed_until: new Date(Date.now() + 3_600_000) });
    cachedPersonas.mockResolvedValueOnce([persona]);
    const reminder = makeReminder({
      persona_id: persona.persona_id,
      server_disc_id: "guild_001",
      self_reminder: selfReminder,
      created_by_user_disc_id: "member_007",
      repetition_interval_hours: selfReminder ? null : 1,
      failed_occurrence_count: 2,
    });
    try {
      await new ReminderProcessor(client as never).executeReminder(reminder);
      expect(voice).not.toHaveBeenCalled();
      expect(tomoriChatMock).not.toHaveBeenCalled();
      expect(scheduleReminderRetryMock).not.toHaveBeenCalled();
      expect(channel.send).toHaveBeenCalledTimes(1);
      expect(channel.send.mock.calls[0][0]).toMatchObject({ nonce: expect.any(String), enforceNonce: true });
      expect(sentNotice(channel).content).toBe(selfReminder ? "<@member_007>" : "<@user_001>");
      expect(sentNotice(channel).title).toContain(
        localizedCopy("en-US", selfReminder ? "reminders.task_jail_title" : "reminders.reminder_jail_title"),
      );
      expect(JSON.stringify(channel.send.mock.calls[0][0])).toContain(reminder.reminder_purpose);
      if (selfReminder) {
        expect(deleteReminderByIdMock).toHaveBeenCalledWith(reminder.reminder_id);
      } else {
        expect(rescheduleReminderMock.mock.calls[0][1].time.getTime()).toBe(
          reminder.reminder_time.getTime() + 3_600_000,
        );
        expect(reminder.failed_occurrence_count).toBe(0);
      }
    } finally {
      voice.mockRestore();
    }
  });

  it.each([
    false,
    true,
  ])("settles an unconfirmed jail notice during drain only while owned (owner lost %p)", async (lostOwner) => {
    const client = makeClient();
    const channel = await client.channels.fetch();
    const scheduler = new AbortController();
    const owner = new AbortController();
    channel.send.mockImplementationOnce(async () => {
      scheduler.abort();
      if (lostOwner) owner.abort();
      throw new Error("socket hang up");
    });
    cachedPersonas.mockResolvedValueOnce([createPersona({ jailed_until: new Date(Date.now() + 3_600_000) })]);
    await new ReminderProcessor(client as never).executeReminder(makeReminder({ server_disc_id: "guild_001" }), {
      signal: scheduler.signal,
      ownerSignal: owner.signal,
      hasOwnership: () => true,
    });
    expect(channel.send).toHaveBeenCalledTimes(1);
    expect(scheduleReminderRetryMock).not.toHaveBeenCalled();
    expect(deleteReminderByIdMock).toHaveBeenCalledTimes(lostOwner ? 0 : 1);
  });

  it("leaves the jail notice due if shutdown interrupts a rate-limit wait", async () => {
    const client = makeClient();
    const scheduler = new AbortController();
    sendOnce.mockImplementationOnce(async (channel, payload, beforePost) => {
      await beforePost();
      scheduler.abort();
      await beforePost();
      return channel.send(payload);
    });
    cachedPersonas.mockResolvedValueOnce([createPersona({ jailed_until: new Date(Date.now() + 3_600_000) })]);
    await new ReminderProcessor(client as never).executeReminder(makeReminder({ server_disc_id: "guild_001" }), {
      signal: scheduler.signal,
      ownerSignal: new AbortController().signal,
      hasOwnership: () => true,
    });
    expect((await client.channels.fetch()).send).not.toHaveBeenCalled();
    expect(deleteReminderByIdMock).not.toHaveBeenCalled();
    expect(rescheduleReminderMock).not.toHaveBeenCalled();
    expect(scheduleReminderRetryMock).not.toHaveBeenCalled();
  });

  it("reuses the jail notice nonce after a definite refusal and changes it for the next occurrence", async () => {
    const client = makeClient();
    const channel = await client.channels.fetch();
    channel.send.mockRejectedValueOnce(
      new DiscordAPIError({ code: 50013, message: "Missing Permissions" }, 50013, 403, "POST", "/", {}),
    );
    const persona = createPersona({ jailed_until: new Date(Date.now() + 3_600_000) });
    const reminder = makeReminder({ server_disc_id: "guild_001", repetition_interval_hours: 1 });
    const processor = new ReminderProcessor(client as never);
    cachedPersonas.mockResolvedValueOnce([persona]);
    await processor.executeReminder(reminder);
    expect(scheduleReminderRetryMock).toHaveBeenCalledTimes(1);
    expect(rescheduleReminderMock).not.toHaveBeenCalled();
    expect(deleteReminderByIdMock).not.toHaveBeenCalled();
    cachedPersonas.mockResolvedValueOnce([persona]);
    await processor.executeReminder(reminder);
    cachedPersonas.mockResolvedValueOnce([persona]);
    await processor.executeReminder({ ...reminder, reminder_time: rescheduleReminderMock.mock.calls[0][1].time });
    expect(channel.send).toHaveBeenCalledTimes(3);
    const [first, retry, next] = channel.send.mock.calls.map(([payload]) => payload?.nonce);
    expect(retry).toBe(first);
    expect(next).not.toBe(first);
    expect(tomoriChatMock).not.toHaveBeenCalled();
  });

  it("retries a jail notice after a channel lookup fails before dispatch", async () => {
    const client = makeClient();
    client.channels.fetch.mockRejectedValueOnce(new Error("socket hang up"));
    cachedPersonas.mockResolvedValueOnce([createPersona({ jailed_until: new Date(Date.now() + 3_600_000) })]);
    await new ReminderProcessor(client as never).executeReminder(makeReminder({ server_disc_id: "guild_001" }));
    expect(scheduleReminderRetryMock).toHaveBeenCalledTimes(1);
    expect(deleteReminderByIdMock).not.toHaveBeenCalled();
    expect(tomoriChatMock).not.toHaveBeenCalled();
  });

  it("posts the no-AI notice at once when the creator's quota is used up, pinging the creator for a task", async () => {
    refuseQuota("exceeded");
    for (const { selfReminder, mention, titleKey } of [
      { selfReminder: true, mention: "<@member_007>", titleKey: "reminders.task_quota_title" },
      { selfReminder: false, mention: "<@user_001>", titleKey: "reminders.reminder_quota_title" },
    ]) {
      getDueRemindersMock.mockImplementation(async () => [
        makeReminder({
          server_disc_id: "guild_001",
          self_reminder: selfReminder,
          created_by_user_id: 7,
          created_by_user_disc_id: "member_007",
          reminder_time: new Date(Date.now() - (selfReminder ? 1_000 : 2_000)),
        }),
      ]);
      const client = makeClient();
      const channel = await client.channels.fetch();

      await runDueReminders(new ReminderProcessor(client as never));

      expect(scheduleReminderRetryMock).not.toHaveBeenCalled();
      expect(sentNotice(channel).content).toBe(mention);
      expect(sentNotice(channel).title).toContain(localizedCopy("en-US", titleKey));
    }
  });

  it("keeps a recurring schedule's failure count when the quota notice posts", async () => {
    refuseQuota("exceeded");
    getDueRemindersMock.mockImplementation(async () => [
      makeReminder({
        server_disc_id: "guild_001",
        repetition_interval_hours: 1,
        failed_occurrence_count: 2,
        created_by_user_id: 7,
        created_by_user_disc_id: "member_007",
      }),
    ]);

    await runDueReminders(new ReminderProcessor(makeClient() as never));

    expect(rescheduleReminderMock.mock.calls.map(([id, , failed]) => [id, failed])).toEqual([[42, 2]]);
  });

  it("keeps retrying when the quota counters are unavailable", async () => {
    refuseQuota("unavailable");
    getDueRemindersMock.mockImplementation(async () => [
      makeReminder({ server_disc_id: "guild_001", created_by_user_id: 7, created_by_user_disc_id: "member_007" }),
    ]);
    const client = makeClient();
    const channel = await client.channels.fetch();

    await runDueReminders(new ReminderProcessor(client as never));

    expect(scheduleReminderRetryMock).toHaveBeenCalledTimes(1);
    expect(channel.send).not.toHaveBeenCalled();
  });

  it("charges each member-created occurrence to its creator and leaves creator-less tasks exempt", async () => {
    const { shouldApplyServerTextQuota } = await import("@/utils/chat/admissionGuards");
    getDueRemindersMock.mockImplementation(async () => [
      makeReminder({
        server_disc_id: "guild_001",
        self_reminder: true,
        repetition_interval_minutes: 1,
        created_by_user_id: 7,
        created_by_user_disc_id: "member_007",
      }),
      makeReminder({ reminder_id: 43, server_disc_id: "guild_001", created_by_user_id: null }),
    ]);

    await runDueReminders(new ReminderProcessor(makeClient() as never));

    const [memberTask, relayTask] = tomoriChatMock.mock.calls.map(([input]) => input as ChatIncoming);
    expect(memberTask?.textQuotaUserDiscId).toBe("member_007");
    expect(memberTask && shouldApplyServerTextQuota(memberTask, false)).toBe(true);
    expect(relayTask && shouldApplyServerTextQuota(relayTask, false)).toBe(false);
  });

  it("pauses a blacklisted creator's schedules silently without counting a failure", async () => {
    blacklistedCreators.add("member_007");
    const creator = { server_disc_id: "guild_001", created_by_user_id: 7, created_by_user_disc_id: "member_007" };
    getDueRemindersMock.mockImplementation(async () => [
      makeReminder({ ...creator, failed_occurrence_count: 1, repetition_interval_hours: 1 }),
      makeReminder({ ...creator, reminder_id: 43 }),
    ]);
    const client = makeClient();
    const channel = await client.channels.fetch();

    await runDueReminders(new ReminderProcessor(client as never));

    expect(tomoriChatMock).not.toHaveBeenCalled();
    expect(channel.send).not.toHaveBeenCalled();
    expect(rescheduleReminderMock.mock.calls.map(([id, , failed]) => [id, failed])).toEqual([[42, 1]]);
    expect(deleteReminderByIdMock).toHaveBeenCalledTimes(1);
    expect(deleteReminderByIdMock).toHaveBeenCalledWith(43);
  });
});
