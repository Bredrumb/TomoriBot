import type { ReminderRow } from "@/types/db/schema";
import { getCachedMainPersona } from "@/utils/cache/tomoriStateCache";
import { getTextQuotaRefusalReason } from "@/utils/chat/textQuotaState";
import type { ChatReminderData } from "@/utils/chat/types";
import { log } from "@/utils/misc/logger";
import { calculateLateness } from "@/utils/text/processors/timeUtils";
import { getVoiceSession, isVoiceRoomReady, type VoiceSession } from "@/utils/voice/voiceSession";

export const VOICE_REMINDER_DELIVERY_TIMEOUT_MS = 30_000;
const REMINDER_CHECK_UP_DELAYS_MS = [10_000, 30_000, ...[1, 3, 5, 10, 20, 40].map((minutes) => minutes * 60_000)];

interface VoiceReminderCheckUp {
  firstSpokenAt: number;
  earlierAttempts: number;
}

export interface VoiceReminderRequest {
  reminder: ReminderRow;
  speakerIds: string[];
  quotaKey: string;
  checkUp?: VoiceReminderCheckUp;
  signal: AbortSignal;
}

interface CheckUpSeries extends VoiceReminderCheckUp {
  reminder: ReminderRow;
  quotaKey: string;
  onEnd: (fallback: boolean) => Promise<void>;
  controller: AbortController;
  timer?: ReturnType<typeof setTimeout>;
}

export function buildReminderData(
  reminder: ReminderRow,
  checkUp?: ChatReminderData["voice_check_up"],
): ChatReminderData {
  return {
    reminder_purpose: reminder.reminder_purpose,
    reminder_lateness: checkUp ? null : calculateLateness(reminder.reminder_time, new Date()),
    self_reminder: reminder.self_reminder === true,
    created_by_user_id: reminder.created_by_user_id,
    ...(checkUp && { voice_check_up: checkUp }),
  };
}

export async function tryVoiceReminder(
  reminder: ReminderRow,
  quotaKey: string,
  onEnd: (fallback: boolean) => Promise<void>,
  signal?: AbortSignal,
): Promise<boolean> {
  const session = reminder.server_disc_id && getVoiceSession(reminder.server_disc_id);
  if (!session) return false;
  return session.reminders.deliver(session, reminder, quotaKey, onEnd, signal);
}

export class VoiceSessionReminders {
  readonly createdIds = new Set<number>();
  private readonly checkUps = new Map<number, CheckUpSeries>();

  async deliver(
    session: VoiceSession,
    reminder: ReminderRow,
    quotaKey: string,
    onEnd: (fallback: boolean) => Promise<void>,
    signal?: AbortSignal,
  ): Promise<boolean> {
    const id = reminder.reminder_id;
    if (id === undefined || !this.createdIds.has(id)) return false;
    const prior = this.checkUps.get(id);
    if (prior) this.finish(session, id, prior, "abandoned");

    const diagnostics = session.room.diagnostics;
    const outcome = await this.attempt(session, reminder, quotaKey, signal);
    if (outcome !== "heard") {
      diagnostics?.recordReminder("fallback", outcome);
      return false;
    }

    diagnostics?.recordReminder("spoken");
    if (!reminder.self_reminder) {
      const series = {
        reminder,
        quotaKey,
        onEnd,
        controller: new AbortController(),
        firstSpokenAt: performance.now(),
        earlierAttempts: 1,
      };
      this.checkUps.set(id, series);
      if (session.destroyed || (isVoiceRoomReady(session) && !this.recipientInRoom(session, reminder))) {
        this.finish(session, id, series, "abandoned", session.destroyed ? "session_ended" : "recipient_left");
      } else {
        this.schedule(session, id, series, 0);
      }
    }
    return true;
  }

  answered(session: VoiceSession, userId: string): void {
    for (const [id, series] of this.checkUps) {
      if (series.reminder.user_discord_id === userId) this.finish(session, id, series, "answered");
    }
  }

  recipientLeft(session: VoiceSession, userId: string): void {
    for (const [id, series] of this.checkUps) {
      if (series.reminder.user_discord_id === userId) this.finish(session, id, series, "abandoned", "recipient_left");
    }
  }

  end(session: VoiceSession): void {
    for (const [id, series] of this.checkUps) this.finish(session, id, series, "abandoned", "session_ended");
    this.createdIds.clear();
  }

  private recipientInRoom(session: VoiceSession, reminder: ReminderRow): boolean {
    return (
      session.client.guilds.cache.get(session.guildId)?.voiceStates.cache.get(reminder.user_discord_id)?.channelId ===
      session.room.channelId
    );
  }

  private async attempt(
    session: VoiceSession,
    reminder: ReminderRow,
    quotaKey: string,
    signal?: AbortSignal,
    checkUp?: VoiceReminderCheckUp,
  ) {
    const controller = new AbortController();
    const requestSignal = AbortSignal.any([controller.signal, ...(signal ? [signal] : [])]);
    if (requestSignal.aborted) return "cancelled";
    const interrupted = Promise.withResolvers<"timeout" | "cancelled">();
    const onAbort = () => interrupted.resolve("cancelled");
    requestSignal.addEventListener("abort", onAbort, { once: true });
    const timeout = setTimeout(() => {
      interrupted.resolve("timeout");
      controller.abort();
    }, VOICE_REMINDER_DELIVERY_TIMEOUT_MS);
    try {
      const speak = async () => {
        if (!isVoiceRoomReady(session) || !session.onReminder) return "room_unavailable";
        const main = await getCachedMainPersona(session.guildId);
        if (requestSignal.aborted) return "cancelled";
        if (!main || main.persona_id !== reminder.persona_id) return "persona_changed";

        const guild = session.client.guilds.cache.get(session.guildId);
        const voiceStates = guild?.voiceStates.cache;
        let speakerIds: string[];
        if (reminder.self_reminder) {
          speakerIds = Array.from(
            voiceStates
              ?.filter(
                (state, id) =>
                  state.channelId === session.room.channelId &&
                  !state.deaf &&
                  id !== session.client.user?.id &&
                  guild?.members.cache.get(id)?.user.bot !== true,
              )
              .keys() ?? [],
          );
          if (!speakerIds.length) return "room_empty";
        } else {
          if (!this.recipientInRoom(session, reminder)) return "recipient_left";
          if (voiceStates?.get(reminder.user_discord_id)?.deaf) return "recipient_deafened";
          speakerIds = [reminder.user_discord_id];
        }

        const replyHeard = await session.onReminder({
          reminder,
          speakerIds,
          quotaKey,
          checkUp,
          signal: requestSignal,
        });
        if (replyHeard?.trim()) return "heard";
        return getTextQuotaRefusalReason(quotaKey) ? "quota" : replyHeard === undefined ? "refused" : "unheard";
      };
      return await Promise.race([speak(), interrupted.promise]);
    } catch (error) {
      log.warn("Voice reminder playback failed", error, { metadata: { guildId: session.guildId } });
      return "error";
    } finally {
      clearTimeout(timeout);
      requestSignal.removeEventListener("abort", onAbort);
    }
  }

  private schedule(session: VoiceSession, id: number, series: CheckUpSeries, index: number): void {
    const delay = REMINDER_CHECK_UP_DELAYS_MS[index];
    if (delay === undefined) {
      this.finish(session, id, series, "abandoned");
      return;
    }

    series.timer = setTimeout(async () => {
      const outcome = await this.attempt(
        session,
        series.reminder,
        `${series.quotaKey}:check-up:${index + 1}`,
        series.controller.signal,
        { firstSpokenAt: series.firstSpokenAt, earlierAttempts: series.earlierAttempts },
      );
      if (this.checkUps.get(id) !== series) return;
      if (outcome === "recipient_left") {
        this.finish(session, id, series, "abandoned", outcome);
        return;
      }
      if (outcome === "heard") {
        session.room.diagnostics?.recordReminder("checkUp");
        series.earlierAttempts++;
      }
      this.schedule(session, id, series, index + 1);
    }, delay);
  }

  private finish(
    session: VoiceSession,
    id: number,
    series: CheckUpSeries,
    outcome: "answered" | "abandoned",
    textReason?: "recipient_left" | "session_ended",
  ): void {
    this.checkUps.delete(id);
    clearTimeout(series.timer);
    series.controller.abort();
    session.room.diagnostics?.recordReminder(outcome);
    if (textReason) session.room.diagnostics?.recordReminder("fallback", textReason);
    void series.onEnd(Boolean(textReason)).catch((error: unknown) => {
      log.warn("Failed to finish voice reminder check-ups", error, { metadata: { guildId: session.guildId } });
    });
  }
}
