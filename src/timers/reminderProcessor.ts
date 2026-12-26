import {
  type Channel,
  type Client,
  DiscordAPIError,
  type Message,
  RESTJSONErrorCodes,
  type TextBasedChannel,
  type TextChannel,
} from "discord.js";
import { log, ColorCode } from "../utils/misc/logger";
import { serverScheduleRepository } from "@/utils/db/repositories";
import { clusterHolderId } from "@/utils/cluster/shardLeases";
import type { ShardTopology } from "@/utils/discord/shardOwnership";
import {
  assertScheduledWorkActive,
  canRunScheduledWork,
  canSettleScheduledWork,
  type ScheduledWorkContext,
} from "@/timers/scheduledWorkContext";

import type { ReminderRow } from "../types/db/schema";
import { buildReminderData, tryVoiceReminder } from "@/utils/voice/voiceReminders";
import { tomoriChat } from "../events/messageCreate/tomoriChat";
import { createStandardEmbed, truncateForEmbedDescription } from "../utils/discord/embedHelper";
import { getCachedAllPersonas } from "../utils/cache/tomoriStateCache";
import { isPersonaJailed } from "@/utils/persona/personaAccess";
import { getCachedBlacklistStatus, getCachedUserRow } from "../utils/cache/userCache";
import { ensureDiscordUserMention, sendPersonaMention } from "../utils/discord/mentionHelper";
import { classifyDiscordDeliveryFailure } from "@/utils/discord/webhook/deliveryOutcome";
import { sendChannelMessageOnce } from "@/utils/discord/webhook/singleAttemptMessage";
import { seedTurnAnchor } from "@/utils/discord/turnAnchor";
import { isMissingChannelAccessError } from "@/utils/discord/resolveSendableChannel";
import { isBridgeUserId } from "../utils/bridges";
import { sendMatrixReminderMention } from "../utils/bridges/matrix";
import type { GenerationTurnResult, QueuedMessageDiscardReason } from "@/utils/chat/types";
import { runWithErrorContext } from "@/utils/misc/errorContextStore";
import { neutralizeFenceRuns } from "@/utils/text/discordTextLimits";
import { localizer } from "@/utils/text/localizer";
import { isCredentialRejection } from "@/utils/provider/providerErrorClassification";
import { getTextQuotaRefusalReason } from "@/utils/chat/textQuotaState";
import {
  getNextReminderOccurrence,
  alignReminderToDailyWindow,
  getReminderDailyWindow,
  getReminderRepeatLimit,
  getReminderRepetition,
  type ReminderOccurrence,
  type ReminderRepetition,
} from "@/utils/text/processors/reminderRepetition";

const REMINDER_DELIVERY_RETRY_DELAY_MS = 60_000;

// Without a retry cap, a failure that writes to the channel changes the last message each retry reads back as input,
// creating an unbounded loop.
const REMINDER_DELIVERY_MAX_RETRIES = 5;

// After 3 consecutive failures, drop to one generation attempt per occurrence because retries waste calls while the
// plain fallback still delivers.
const REMINDER_DEGRADED_AFTER_FAILED_OCCURRENCES = 3;

// Shortest failure streak that can remove a reminder, so a brief outage cannot delete an hourly one.
const REMINDER_REMOVAL_MIN_STREAK_HOURS = 24;

// Conservative 28-day month because the removal streak only needs a monthly lower bound.
const HOURS_PER_SHORTEST_MONTH = 28 * 24;

const FALLBACK_FOOTER_KEYS = {
  generation: {
    retained: "reminders.triggered_footer_recurring_retained",
    completed: "reminders.triggered_footer_recurring_completed",
    removed: "reminders.triggered_footer_recurring_removed",
    oneTime: "reminders.triggered_footer_one_time",
  },
  quota: {
    retained: "reminders.quota_footer_recurring_retained",
    completed: "reminders.quota_footer_recurring_completed",
    removed: "reminders.quota_footer_recurring_removed",
    oneTime: "reminders.quota_footer_one_time",
  },
} as const;

type FallbackCause = keyof typeof FALLBACK_FOOTER_KEYS;

const FALLBACK_COPY = {
  generation: {
    reminder: ["reminders.reminder_triggered_title", "reminders.triggered_description"],
    task: ["reminders.task_triggered_title", "reminders.triggered_description"],
  },
  quota: {
    reminder: ["reminders.reminder_quota_title", "reminders.reminder_quota_description"],
    task: ["reminders.task_quota_title", "reminders.task_quota_description"],
  },
  jail: {
    reminder: ["reminders.reminder_jail_title", "reminders.reminder_jail_description"],
    task: ["reminders.task_jail_title", "reminders.task_jail_description"],
  },
} as const;

function isDeadRecurringReminder(failedOccurrences: number, repetition: NonNullable<ReminderRepetition>): boolean {
  const intervalHours =
    repetition.interval * { minutes: 1 / 60, hours: 1, months: HOURS_PER_SHORTEST_MONTH }[repetition.unit];
  return (
    failedOccurrences >= REMINDER_DEGRADED_AFTER_FAILED_OCCURRENCES &&
    failedOccurrences * intervalHours >= REMINDER_REMOVAL_MIN_STREAK_HOURS
  );
}

function getNextRecurringOccurrence(
  reminder: ReminderRow,
  repetition: NonNullable<ReminderRepetition>,
  delivered: boolean,
): (ReminderOccurrence & { consumeRepeatCount?: boolean }) | null {
  const limit = getReminderRepeatLimit(reminder);
  if (limit && "remaining" in limit && limit.remaining <= (delivered ? 1 : 0)) return null;

  const occurrence = getNextReminderOccurrence(
    reminder.reminder_time,
    repetition,
    reminder.repetition_anchor_day,
    reminder.server_timezone_offset ?? 0,
  );
  const time = alignReminderToDailyWindow(occurrence.time, getReminderDailyWindow(reminder));
  if (limit && "until" in limit && time > limit.until) return null;
  return limit && "remaining" in limit && delivered
    ? { ...occurrence, time, consumeRepeatCount: true }
    : { ...occurrence, time };
}

function isReminderDeliverySuccessful(result: GenerationTurnResult): boolean {
  return result.status === "completed";
}

function buildFallbackDescription(
  locale: string,
  reminder: ReminderRow,
  headerKey = "reminders.triggered_description",
  headerVariables: Record<string, string | number> = {},
): string {
  const header = localizer(locale, headerKey, {
    reminder_id: reminder.reminder_id ?? "?",
    ...headerVariables,
  });
  const fenceStart = "```text\n";
  const fenceEnd = "\n```";
  const sanitizedPurpose = neutralizeFenceRuns(reminder.reminder_purpose);
  const purpose = truncateForEmbedDescription(
    sanitizedPurpose,
    header.length + fenceStart.length + fenceEnd.length + 1,
  );
  return `${header}\n${fenceStart}${purpose}${fenceEnd}`;
}

export class ReminderProcessor {
  private readonly client: Client;
  private readonly activeReminderIds = new Set<number>();

  constructor(
    client: Client,
    private readonly topology?: ShardTopology,
    private readonly ownerId = clusterHolderId,
  ) {
    this.client = client;
  }

  public async loadDueReminders(work?: ScheduledWorkContext): Promise<ReminderRow[]> {
    if (!canRunScheduledWork(work)) return [];
    try {
      const dueReminders = (await serverScheduleRepository.getDueReminders(this.topology, this.ownerId)) ?? [];
      if (dueReminders.length > 0) log.info(`Processing ${dueReminders.length} due reminder(s)`);
      return dueReminders;
    } catch (error) {
      if (canRunScheduledWork(work)) log.error("Error checking for due reminders:", error);
      return [];
    }
  }

  public async executeReminder(reminder: ReminderRow, work?: ScheduledWorkContext): Promise<void> {
    return runWithErrorContext(
      {
        source: "reminder",
        sourceDetail: reminder.reminder_id != null ? String(reminder.reminder_id) : undefined,
        serverId: reminder.server_id,
        personaId: reminder.persona_id,
        userDiscId: reminder.user_discord_id,
        channelDiscId: reminder.channel_disc_id,
      },
      () => this.executeReminderInContext(reminder, work),
    );
  }

  private async executeReminderInContext(reminder: ReminderRow, work?: ScheduledWorkContext): Promise<void> {
    if (reminder.voice_check_up_id !== undefined) {
      await this.executeVoiceCheckUp(reminder, reminder.voice_check_up_id, work);
      return;
    }
    try {
      assertScheduledWorkActive(work);
      if (reminder.reminder_id && this.activeReminderIds.has(reminder.reminder_id)) {
        log.info(`Reminder ${reminder.reminder_id} is already queued or executing; skipping duplicate delivery.`);
        return;
      }

      if (getReminderRepetition(reminder) && reminder.reminder_id) {
        const now = new Date(Date.now());
        const limit = getReminderRepeatLimit(reminder);
        const nextWindowTime = alignReminderToDailyWindow(now, getReminderDailyWindow(reminder));
        if (limit && ("remaining" in limit ? limit.remaining <= 0 : nextWindowTime > limit.until)) {
          await serverScheduleRepository.deleteReminderById(reminder.reminder_id);
          return;
        }
        if (nextWindowTime > now) {
          await serverScheduleRepository.rescheduleReminder(
            reminder.reminder_id,
            { time: nextWindowTime, anchorDay: null },
            reminder.failed_occurrence_count ?? 0,
          );
          return;
        }
      }

      if (await this.isCreatorBlacklisted(reminder)) {
        assertScheduledWorkActive(work);
        log.info(`Reminder ${reminder.reminder_id} skipped because its creator is blacklisted in this server.`);
        await this.skipOccurrenceSilently(reminder);
        return;
      }
      assertScheduledWorkActive(work);

      log.info(
        `Executing reminder ${reminder.reminder_id} for user ${reminder.user_nickname} (${reminder.user_discord_id})`,
      );

      const quotaKey = `reminder:${reminder.reminder_id}:${reminder.reminder_time.getTime()}`;
      if (reminder.server_disc_id && !reminder.server_is_dm_channel) {
        const personas = await getCachedAllPersonas(reminder.server_disc_id);
        const persona = personas.find((p) => p.persona_id === reminder.persona_id) ?? personas.find((p) => !p.is_alter);
        assertScheduledWorkActive(work);
        if (persona && isPersonaJailed(persona)) {
          const nonce = `jr:${reminder.reminder_id}:${reminder.reminder_time.getTime().toString(36)}`;
          if (await this.sendFallbackReminderEmbed(reminder, undefined, work, "jail", nonce)) {
            await this.settleDeliveredOccurrence(reminder, work);
          } else {
            await this.deferReminderRetry(reminder, "jail_embed", true, work);
          }
          return;
        }
      }
      const spokenSettled = Promise.withResolvers<boolean>();
      const reminderId = reminder.reminder_id;
      try {
        const heard = await tryVoiceReminder(
          reminder,
          quotaKey,
          async (fallback) => {
            if (reminderId !== undefined && (await spokenSettled.promise)) {
              await serverScheduleRepository.finishSpokenReminderCheckUp(
                reminderId,
                reminder.reminder_time,
                this.ownerId,
                fallback,
              );
            }
          },
          work?.signal,
        );
        if (heard) {
          if (reminderId === undefined || reminder.self_reminder) {
            await this.settleDeliveredOccurrence(reminder, work);
          } else {
            const repetition = getReminderRepetition(reminder);
            const next = repetition ? getNextRecurringOccurrence(reminder, repetition, true) : null;
            spokenSettled.resolve(
              await serverScheduleRepository.settleSpokenReminder(
                reminderId,
                reminder.reminder_time,
                next,
                this.ownerId,
              ),
            );
          }
          return;
        }
      } finally {
        spokenSettled.resolve(false);
      }

      await this.deliverReminderInText(reminder, quotaKey, work);
    } catch (error) {
      if (!canRunScheduledWork(work)) {
        this.releaseReminderDelivery(reminder);
        return;
      }
      log.error(`Error executing reminder ${reminder.reminder_id}:`, error);
      await this.handleReminderExecutionFailure(
        reminder,
        error instanceof Error ? error.message : "Unknown error",
        work,
      );
      this.releaseReminderDelivery(reminder);
    }
  }

  private async isCreatorBlacklisted(reminder: ReminderRow): Promise<boolean> {
    return Boolean(
      reminder.created_by_user_disc_id &&
        reminder.server_disc_id &&
        !reminder.server_is_dm_channel &&
        (await getCachedBlacklistStatus(reminder.server_disc_id, reminder.created_by_user_disc_id)),
    );
  }

  private async executeVoiceCheckUp(reminder: ReminderRow, id: string, work?: ScheduledWorkContext): Promise<void> {
    try {
      assertScheduledWorkActive(work);
      const attempt = await serverScheduleRepository.claimVoiceReminderCheckUp(
        id,
        this.ownerId,
        REMINDER_DELIVERY_RETRY_DELAY_MS,
      );
      if (attempt === undefined) return;
      assertScheduledWorkActive(work);
      const discard = attempt > REMINDER_DELIVERY_MAX_RETRIES || (await this.isCreatorBlacklisted(reminder));
      if (discard || (await this.sendFallbackReminderEmbed(reminder, undefined, work, "generation", `vrc:${id}`))) {
        // A confirmed Discord delivery can clear its claim after ownership loss because a successor would repeat it.
        await serverScheduleRepository.completeVoiceReminderCheckUp(id, attempt);
      }
    } catch (error) {
      if (canRunScheduledWork(work)) log.warn(`Error delivering voice reminder check-up ${id}`, error);
    }
  }

  private async deliverReminderInText(
    reminder: ReminderRow,
    textQuotaTriggerKey: string,
    work?: ScheduledWorkContext,
  ): Promise<void> {
    assertScheduledWorkActive(work);
    const creatorDiscId = reminder.created_by_user_disc_id ?? undefined;
    const fail = async (reason: string, attemptFallback = true) => {
      await this.handleReminderExecutionFailure(reminder, reason, work, attemptFallback);
    };
    let channel: Channel | null;
    try {
      channel = await this.client.channels.fetch(reminder.channel_disc_id);
    } catch (error) {
      const missingAccess = isMissingChannelAccessError(error);
      if (!missingAccess && (!(error instanceof DiscordAPIError) || error.code !== RESTJSONErrorCodes.UnknownChannel))
        throw error;
      assertScheduledWorkActive(work);
      await fail(
        missingAccess ? "Discord denied access to the reminder channel" : "Discord reported an unknown channel",
        false,
      );
      return;
    }
    assertScheduledWorkActive(work);

    if (!channel) {
      log.error(`Channel ${reminder.channel_disc_id} not found for reminder ${reminder.reminder_id}`);
      await fail(`Channel not found: ${reminder.channel_disc_id}`);
      return;
    }

    if (!channel.isTextBased()) {
      log.error(`Channel ${reminder.channel_disc_id} is not text-based for reminder ${reminder.reminder_id}`);
      await fail("Channel is not text-based");
      return;
    }

    let lastMessage: Message | undefined;
    try {
      const messages = await channel.messages.fetch({ limit: 1 });
      lastMessage = messages.first();
    } catch (fetchError) {
      assertScheduledWorkActive(work);
      log.error(
        `Failed to fetch last message from channel ${reminder.channel_disc_id} for reminder ${reminder.reminder_id}:`,
        fetchError,
      );
    }
    assertScheduledWorkActive(work);

    if (!lastMessage && channel.isSendable()) {
      lastMessage =
        (await seedTurnAnchor(channel, `reminder ${reminder.reminder_id}`, () => canRunScheduledWork(work))) ??
        undefined;
    }
    assertScheduledWorkActive(work);

    if (!lastMessage) {
      log.warn(
        `No messages found in channel ${reminder.channel_disc_id} for reminder ${reminder.reminder_id}, sending error embed instead`,
      );
      await fail("No messages found in channel for context");
      return;
    }

    const reminderData = buildReminderData(reminder);
    const lateness = reminderData.reminder_lateness;

    log.info(`About to call tomoriChat for reminder ${reminder.reminder_id}:`);
    log.info(`- Last message author: ${lastMessage.author.username} (bot: ${lastMessage.author.bot})`);
    log.info(`- Last message ID: ${lastMessage.id}`);
    log.info(`- Reminder recipient ID: ${reminder.user_discord_id}`);
    log.info(`- Reminder purpose: "${reminder.reminder_purpose}"`);
    log.info(`- Lateness: ${lateness || "none"}`);

    const reminderStartTime = Date.now();
    const isSelfReminder = reminder.self_reminder === true;
    this.markReminderDeliveryActive(reminder);
    const deliveryTracker = this.createReminderDeliveryTracker({
      reminder,
      channel,
      afterMessageId: lastMessage.id,
      reminderStartTime,
      isSelfReminder,
      textQuotaTriggerKey,
      work,
    });

    const disposition = await tomoriChat({
      client: this.client,
      message: lastMessage,
      isFromQueue: false,
      isManuallyTriggered: true,
      forceReason: false,
      reminderRecipientID: reminder.user_discord_id,
      reminderData,
      borrowsTriggerMessage: true,
      suppressSelfReply: true,
      selectedPersonaId: reminder.persona_id ?? undefined,
      isPersonaJob: false,
      isUserImpersonation: false,
      textQuotaSource: "system",
      textQuotaUserDiscId: creatorDiscId,
      textQuotaTriggerKey,
      shouldSurfaceUserErrors: false,
      systemTriggerIdentity:
        reminder.server_is_dm_channel && reminder.server_disc_id
          ? {
              serverDiscId: reminder.server_disc_id,
              userDiscId: reminder.server_disc_id,
            }
          : undefined,
      manualStreamingContextOverrides: isSelfReminder ? undefined : { disableReminderTool: true },
      onGenerationResult: deliveryTracker.handleGenerationResult,
      onQueueDiscard: deliveryTracker.handleQueueDiscard,
    });

    log.info(`tomoriChat call completed for reminder ${reminder.reminder_id} (disposition: ${disposition})`);

    if (disposition !== "run" && disposition !== "queued") {
      log.warn(`Reminder ${reminder.reminder_id} not executed (disposition: ${disposition}).`);
      await deliveryTracker.deferRetry(`admission_${disposition}`);
      return;
    }

    if (disposition === "run" && !deliveryTracker.isSettled()) {
      await deliveryTracker.deferRetry("no_generation_result");
    } else if (disposition === "queued") {
      log.info(`Reminder ${reminder.reminder_id} queued; DB row remains pending until queued delivery completes.`);
    }
  }

  private createReminderDeliveryTracker(args: {
    reminder: ReminderRow;
    channel: TextBasedChannel;
    afterMessageId: string;
    reminderStartTime: number;
    isSelfReminder: boolean;
    textQuotaTriggerKey: string;
    work?: ScheduledWorkContext;
  }): {
    isSettled: () => boolean;
    handleGenerationResult: (result: GenerationTurnResult) => Promise<void>;
    handleQueueDiscard: (reason: QueuedMessageDiscardReason) => Promise<void>;
    deferRetry: (reason: string) => Promise<void>;
  } {
    let settled = false;

    const settle = async (operation: () => Promise<void>, delivered = false): Promise<void> => {
      if (settled) {
        return;
      }
      settled = true;

      try {
        if (!(delivered ? canSettleScheduledWork(args.work) : canRunScheduledWork(args.work))) return;
        await operation();
      } catch (error) {
        if (delivered ? canSettleScheduledWork(args.work) : canRunScheduledWork(args.work)) throw error;
      } finally {
        this.releaseReminderDelivery(args.reminder);
      }
    };

    const deferRetry = async (reason: string, retryable = true): Promise<void> => {
      await settle(async () => {
        await this.deferReminderRetry(args.reminder, reason, retryable, args.work);
      });
    };

    return {
      isSettled: () => settled,
      handleGenerationResult: async (result) => {
        if (isReminderDeliverySuccessful(result)) {
          await settle(async () => {
            await this.completeReminderDelivery(args);
          }, true);
          return;
        }

        if (getTextQuotaRefusalReason(args.textQuotaTriggerKey) === "exceeded") {
          await settle(async () => {
            await this.handleReminderExecutionFailure(
              args.reminder,
              "Creator's text quota is used up",
              args.work,
              true,
              "quota",
            );
          });
          return;
        }

        const credentialRejected = isCredentialRejection(result.streamResults.at(-1)?.data);
        await deferRetry(
          credentialRejected ? "generation_credential_rejected" : `generation_${result.status}`,
          !credentialRejected,
        );
      },
      handleQueueDiscard: async (reason) => {
        await deferRetry(`queue_${reason}`);
      },
      deferRetry,
    };
  }

  private async completeReminderDelivery(args: {
    reminder: ReminderRow;
    channel: TextBasedChannel;
    afterMessageId: string;
    reminderStartTime: number;
    isSelfReminder: boolean;
    work?: ScheduledWorkContext;
  }): Promise<void> {
    const { reminder, channel, afterMessageId, reminderStartTime, isSelfReminder, work } = args;
    if (!canSettleScheduledWork(work)) return;

    try {
      if (canRunScheduledWork(work) && !isSelfReminder && isBridgeUserId(reminder.user_discord_id)) {
        await sendMatrixReminderMention(
          channel,
          reminder,
          afterMessageId,
          reminderStartTime,
          this.client.user?.id ?? "",
          () => !canRunScheduledWork(work),
        );
      } else if (canRunScheduledWork(work) && !isSelfReminder) {
        await this.ensureReminderRecipientMention(channel, reminder, afterMessageId, reminderStartTime, work);
      }
    } catch (error) {
      if (canRunScheduledWork(work) || !canSettleScheduledWork(work)) throw error;
      log.warn(`Reminder ${reminder.reminder_id}: mention check interrupted during drain`, error);
    }
    await this.settleDeliveredOccurrence(reminder, work);
  }

  private async settleDeliveredOccurrence(reminder: ReminderRow, work?: ScheduledWorkContext): Promise<void> {
    if (!canSettleScheduledWork(work)) return;
    const repetition = getReminderRepetition(reminder);
    const nextOccurrence = repetition ? getNextRecurringOccurrence(reminder, repetition, true) : null;
    if (nextOccurrence && reminder.reminder_id) {
      const rescheduled = await serverScheduleRepository.rescheduleReminder(reminder.reminder_id, nextOccurrence);
      if (!canSettleScheduledWork(work)) return;

      if (rescheduled) {
        reminder.delivery_retry_count = 0;
        reminder.failed_occurrence_count = 0;
        reminder.next_attempt_at = null;
        log.success(
          `Reminder ${reminder.reminder_id} executed and rescheduled for ${nextOccurrence.time.toISOString()}`,
        );
      } else {
        log.error(`Failed to reschedule recurring reminder ${reminder.reminder_id}; deleting to prevent duplicates`);
        await serverScheduleRepository.deleteReminderById(reminder.reminder_id);
      }
    } else if (reminder.reminder_id) {
      await serverScheduleRepository.deleteReminderById(reminder.reminder_id);
      log.success(`Reminder ${reminder.reminder_id} executed and deleted successfully`);
    } else {
      log.error("Cannot delete reminder: reminder_id is undefined");
    }
  }

  private async deferReminderRetry(
    reminder: ReminderRow,
    reason: string,
    retryable = true,
    work?: ScheduledWorkContext,
  ): Promise<void> {
    assertScheduledWorkActive(work);
    if (!reminder.reminder_id) {
      log.error(`Cannot defer reminder retry for missing reminder_id (reason: ${reason})`);
      return;
    }

    const attempts = (reminder.delivery_retry_count ?? 0) + 1;
    const isDegraded = (reminder.failed_occurrence_count ?? 0) >= REMINDER_DEGRADED_AFTER_FAILED_OCCURRENCES;
    const maxRetries = isDegraded || !retryable ? 0 : REMINDER_DELIVERY_MAX_RETRIES;
    if (attempts > maxRetries) {
      if (reason === "jail_embed") {
        await this.handleReminderExecutionFailure(reminder, reason, work, false);
        return;
      }
      if (!retryable) {
        log.warn(
          `Reminder ${reminder.reminder_id} was refused by its provider's credentials (last reason: ${reason}); skipping retries and falling back to a plain reminder embed.`,
        );
      } else if (isDegraded) {
        log.warn(
          `Reminder ${reminder.reminder_id} has failed ${reminder.failed_occurrence_count} occurrences in a row (last reason: ${reason}); skipping retries and falling back to a plain reminder embed.`,
        );
      } else {
        log.warn(
          `Reminder ${reminder.reminder_id} exhausted ${REMINDER_DELIVERY_MAX_RETRIES} delivery retries (last reason: ${reason}); falling back to a plain reminder embed.`,
        );
      }
      await this.handleReminderExecutionFailure(reminder, `retry_limit_exhausted:${reason}`, work);
      return;
    }

    const retryTime = new Date(Date.now() + REMINDER_DELIVERY_RETRY_DELAY_MS);
    const rescheduled = await serverScheduleRepository.scheduleReminderRetry(reminder.reminder_id, retryTime, attempts);
    if (rescheduled) {
      reminder.delivery_retry_count = rescheduled.delivery_retry_count;
      reminder.next_attempt_at = rescheduled.next_attempt_at;
      log.warn(
        `Reminder ${reminder.reminder_id} delivery was not acknowledged (${reason}); retry ${attempts}/${REMINDER_DELIVERY_MAX_RETRIES} at ${retryTime.toISOString()}.`,
      );
    } else {
      log.error(`Failed to defer reminder ${reminder.reminder_id} after unacknowledged delivery (${reason}).`);
    }
  }

  private async skipOccurrenceSilently(reminder: ReminderRow): Promise<void> {
    if (!reminder.reminder_id) return;
    const repetition = getReminderRepetition(reminder);
    const nextOccurrence = repetition ? getNextRecurringOccurrence(reminder, repetition, false) : null;
    if (nextOccurrence) {
      await serverScheduleRepository.rescheduleReminder(
        reminder.reminder_id,
        nextOccurrence,
        reminder.failed_occurrence_count ?? 0,
      );
    } else {
      await serverScheduleRepository.deleteReminderById(reminder.reminder_id);
    }
  }

  private markReminderDeliveryActive(reminder: ReminderRow): void {
    if (reminder.reminder_id) {
      this.activeReminderIds.add(reminder.reminder_id);
    }
  }

  private releaseReminderDelivery(reminder: ReminderRow): void {
    if (reminder.reminder_id) {
      this.activeReminderIds.delete(reminder.reminder_id);
    }
  }

  private async ensureReminderRecipientMention(
    channel: TextBasedChannel,
    reminder: ReminderRow,
    afterMessageId: string,
    reminderStartTime: number,
    work?: ScheduledWorkContext,
  ): Promise<void> {
    if (isBridgeUserId(reminder.user_discord_id)) return;

    await ensureDiscordUserMention({
      client: this.client,
      channel,
      targetUserId: reminder.user_discord_id,
      afterMessageId,
      triggerStartTime: reminderStartTime,
      contextLabel: `reminder ${reminder.reminder_id}`,
      isExecutionCancelled: () => !canRunScheduledWork(work),
      fallbackSender: (content) => this.trySendPersonaFallbackMention(channel, reminder, content, work),
    });
  }

  private async trySendPersonaFallbackMention(
    channel: TextBasedChannel,
    reminder: ReminderRow,
    content: string,
    work?: ScheduledWorkContext,
  ): Promise<boolean> {
    if (!reminder.persona_id || !("guild" in channel) || !channel.guild) return false;
    const persona = (await getCachedAllPersonas(channel.guild.id)).find((p) => p.persona_id === reminder.persona_id);
    assertScheduledWorkActive(work);
    return persona
      ? sendPersonaMention(channel, persona, reminder.user_discord_id, content, {
          abortSignal: work?.signal,
          isExecutionCancelled: () => !canRunScheduledWork(work),
        })
      : false;
  }

  // User preference beats guild locale because a reminder addresses one person, and bridge users fall through since
  // they have no local user row.
  private async resolveReminderLocale(reminder: ReminderRow, channel: TextBasedChannel): Promise<string> {
    if (!isBridgeUserId(reminder.user_discord_id)) {
      const userRow = await getCachedUserRow(reminder.user_discord_id).catch(() => null);
      if (userRow?.language_pref) {
        return userRow.language_pref;
      }
    }

    return "guild" in channel ? channel.guild.preferredLocale : "en-US";
  }

  private async handleReminderExecutionFailure(
    reminder: ReminderRow,
    errorReason: string,
    work?: ScheduledWorkContext,
    attemptFallback = true,
    cause: FallbackCause = "generation",
  ): Promise<void> {
    try {
      assertScheduledWorkActive(work);
      const repetition = getReminderRepetition(reminder);
      const isRecurring = repetition !== null;
      const nextIfDelivered = repetition ? getNextRecurringOccurrence(reminder, repetition, true) : null;
      const retainsSchedule = nextIfDelivered !== null && Boolean(reminder.reminder_id);
      let recurringScheduleRetained = false;
      const footerKeys = FALLBACK_FOOTER_KEYS[cause];

      // Sent before the schedule write because removing a dead reminder depends on whether this reached the channel.
      const fallbackDelivered =
        attemptFallback &&
        (await this.sendFallbackReminderEmbed(
          reminder,
          retainsSchedule
            ? footerKeys.retained
            : isRecurring
              ? reminder.reminder_id
                ? footerKeys.completed
                : footerKeys.removed
              : footerKeys.oneTime,
          work,
          cause,
        ));
      assertScheduledWorkActive(work);
      const failedOccurrences =
        (reminder.failed_occurrence_count ?? 0) + (cause === "quota" && fallbackDelivered ? 0 : 1);

      const nextOccurrence = repetition && getNextRecurringOccurrence(reminder, repetition, fallbackDelivered);
      if (reminder.reminder_id) {
        if (
          nextOccurrence &&
          repetition !== null &&
          !fallbackDelivered &&
          isDeadRecurringReminder(failedOccurrences, repetition)
        ) {
          await serverScheduleRepository.deleteReminderById(reminder.reminder_id);
          log.warn(
            `Reminder ${reminder.reminder_id} removed after ${failedOccurrences} consecutive occurrences reached nobody`,
          );
          await this.notifyDeadReminderRemoved(reminder, failedOccurrences, work);
        } else if (nextOccurrence) {
          recurringScheduleRetained = Boolean(
            await serverScheduleRepository.rescheduleReminder(reminder.reminder_id, nextOccurrence, failedOccurrences),
          );
          assertScheduledWorkActive(work);
          if (recurringScheduleRetained) {
            reminder.delivery_retry_count = 0;
            reminder.failed_occurrence_count = failedOccurrences;
            reminder.next_attempt_at = null;
            log.success(
              `Reminder ${reminder.reminder_id} retry budget exhausted and recurring cadence retained at ${nextOccurrence.time.toISOString()}`,
            );
          } else {
            log.error(`Failed to retain recurring reminder ${reminder.reminder_id}; deleting to prevent retry loops`);
            await serverScheduleRepository.deleteReminderById(reminder.reminder_id);
          }
        } else {
          await serverScheduleRepository.deleteReminderById(reminder.reminder_id);
        }
      }

      log.warn(
        recurringScheduleRetained
          ? `Reminder ${reminder.reminder_id} occurrence failed but its recurring schedule was retained: ${errorReason}`
          : `Reminder ${reminder.reminder_id} deleted due to execution failure: ${errorReason}`,
      );
    } catch (error) {
      if (canRunScheduledWork(work))
        log.error(`Error handling reminder execution failure for reminder ${reminder.reminder_id}:`, error);
    }
  }

  private async sendFallbackReminderEmbed(
    reminder: ReminderRow,
    footerKey: string | undefined,
    work?: ScheduledWorkContext,
    cause: keyof typeof FALLBACK_COPY = "generation",
    nonce?: string,
  ): Promise<boolean> {
    let jailPostStarted = false;
    try {
      assertScheduledWorkActive(work);
      const channel = await this.client.channels.fetch(reminder.channel_disc_id);
      assertScheduledWorkActive(work);
      if (!channel?.isTextBased() || !("send" in channel)) {
        return false;
      }

      const isSelfReminder = reminder.self_reminder === true;
      const [titleKey, descriptionKey] = FALLBACK_COPY[cause][isSelfReminder ? "task" : "reminder"];
      const locale = await this.resolveReminderLocale(reminder, channel);
      assertScheduledWorkActive(work);
      const embed = createStandardEmbed(locale, {
        color: cause === "jail" && !isSelfReminder ? ColorCode.INFO : ColorCode.WARN,
        titleKey,
        description: buildFallbackDescription(locale, reminder, descriptionKey),
        footerKey,
      });

      const mentionUserId = isSelfReminder
        ? cause !== "generation"
          ? (reminder.created_by_user_disc_id ?? undefined)
          : undefined
        : isBridgeUserId(reminder.user_discord_id)
          ? undefined
          : reminder.user_discord_id;

      const payload = {
        ...(mentionUserId ? { content: `<@${mentionUserId}>` } : {}),
        embeds: [embed],
        ...(mentionUserId
          ? {
              allowedMentions: {
                users: [mentionUserId],
                roles: [],
                parse: [] as const,
              },
            }
          : {}),
      };
      if (nonce) {
        if (channel.isDMBased() || !channel.isSendable()) return false;
        await sendChannelMessageOnce(channel, { ...payload, nonce, enforceNonce: true }, () => {
          jailPostStarted = false;
          assertScheduledWorkActive(work);
          jailPostStarted = cause === "jail";
        });
      } else {
        await (channel as TextChannel).send(payload);
      }
      return true;
    } catch (fallbackError) {
      if (jailPostStarted && classifyDiscordDeliveryFailure(fallbackError) === "unconfirmed") {
        log.warn(
          `Jail notice for reminder ${reminder.reminder_id} unconfirmed. Skipping retries to avoid a duplicate.`,
          fallbackError,
        );
        return true;
      }
      assertScheduledWorkActive(work);
      const failure = `Failed to send fallback reminder info embed for reminder ${reminder.reminder_id}:`;
      if (
        fallbackError instanceof DiscordAPIError &&
        (fallbackError.code === RESTJSONErrorCodes.UnknownChannel ||
          fallbackError.code === RESTJSONErrorCodes.MissingAccess ||
          fallbackError.code === RESTJSONErrorCodes.MissingPermissions)
      ) {
        log.warn(failure, fallbackError);
      } else {
        await log.error(failure, fallbackError);
      }
      return false;
    }
  }

  // DM delivery is required because a dead reminder's channel is unreachable.
  private async notifyDeadReminderRemoved(
    reminder: ReminderRow,
    failedOccurrences: number,
    work?: ScheduledWorkContext,
  ): Promise<void> {
    // A self-task targets the bot's own user ID, and Discord refuses a bot's DM to itself.
    if (reminder.self_reminder === true || isBridgeUserId(reminder.user_discord_id)) return;

    try {
      assertScheduledWorkActive(work);
      const user = await this.client.users.fetch(reminder.user_discord_id);
      const userRow = await getCachedUserRow(reminder.user_discord_id).catch(() => null);
      assertScheduledWorkActive(work);
      const locale = userRow?.language_pref ?? "en-US";
      const embed = createStandardEmbed(locale, {
        color: ColorCode.WARN,
        titleKey: "reminders.removed_after_failures_title",
        description: buildFallbackDescription(locale, reminder, "reminders.removed_after_failures_description", {
          failed_occurrences: failedOccurrences,
        }),
      });
      await user.send({ embeds: [embed] });
    } catch (error) {
      if (canRunScheduledWork(work))
        log.warn(`Could not DM the recipient of removed reminder ${reminder.reminder_id}:`, error);
    }
  }
}
