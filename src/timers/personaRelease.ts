import type { Client, Message } from "discord.js";
import { tomoriChat } from "@/events/messageCreate/tomoriChat";
import { canRunScheduledWork, type ScheduledWorkContext } from "@/timers/scheduledWorkContext";
import { getCachedAllPersonas } from "@/utils/cache/tomoriStateCache";
import { personaJailRepository, type PersonaSentence } from "@/utils/db/repositories/PersonaJailRepository";
import { resolveSendableChannel } from "@/utils/discord/resolveSendableChannel";
import { seedTurnAnchor } from "@/utils/discord/turnAnchor";
import { log } from "@/utils/misc/logger";
import { isPersonaJailed } from "@/utils/persona/personaAccess";
import { formatLocalizedDuration } from "@/utils/text/processors/formatters";

export async function releaseDuePersona(
  client: Client,
  guildId: string,
  personaId: number,
  work: ScheduledWorkContext,
) {
  if (!canRunScheduledWork(work)) return;
  const sentence = await personaJailRepository.release(guildId, personaId, "expired").catch((error) => {
    log.warn("Could not release an overdue persona", error, { personaId });
    return null;
  });
  if (sentence && canRunScheduledWork(work)) await triggerJailRelease(client, guildId, sentence, undefined, work);
}

export async function triggerJailRelease(
  client: Client,
  guildId: string,
  sentence: PersonaSentence,
  pardon?: { userId: string; message: Message },
  work?: ScheduledWorkContext,
) {
  try {
    let message = pardon?.message;
    if (message?.channelId !== sentence.channel_disc_id) {
      const { channel } = await resolveSendableChannel(client, sentence.channel_disc_id);
      if (!channel?.isSendable() || channel.isDMBased() || channel.guildId !== guildId || !canRunScheduledWork(work))
        return;
      message =
        (await channel.messages.fetch({ limit: 1 })).first() ??
        (await seedTurnAnchor(channel, "jail release", () => canRunScheduledWork(work))) ??
        undefined;
    }
    if (!message || !canRunScheduledWork(work)) return;
    const persona = (await getCachedAllPersonas(guildId)).find((p) => p.persona_id === sentence.persona_id);
    if (!persona || isPersonaJailed(persona) || !canRunScheduledWork(work)) return;

    const length = formatLocalizedDuration(sentence.release_at.getTime() - sentence.jailed_at.getTime(), "en-US");
    const served = formatLocalizedDuration(
      Math.max(1, sentence.released_at.getTime() - sentence.jailed_at.getTime()),
      "en-US",
    );
    const release = pardon
      ? `<@${pardon.userId}> pardoned you after ${served} in jail. Your sentence was ${length}.`
      : `You've been released from jail after serving ${length}.`;
    const actor = sentence.jailed_by_disc_id ? ` You were jailed by <@${sentence.jailed_by_disc_id}>.` : "";
    const reason = sentence.reason ? ` The stated reason was ${JSON.stringify(sentence.reason)}.` : "";
    await tomoriChat({
      client,
      message,
      isFromQueue: false,
      isManuallyTriggered: true,
      selectedPersonaId: sentence.persona_id,
      borrowsTriggerMessage: true,
      suppressSelfReply: true,
      textQuotaSource: "system",
      textQuotaTriggerKey: `release:${sentence.persona_id}:${sentence.jailed_at.getTime()}`,
      shouldSurfaceUserErrors: false,
      manualSystemPrompt: release + actor + reason,
    });
  } catch (error) {
    if (canRunScheduledWork(work))
      log.warn("Could not trigger a released persona", error, { personaId: sentence.persona_id });
  }
}
