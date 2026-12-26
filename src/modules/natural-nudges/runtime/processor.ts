import type { Client, Message } from "discord.js";
import { getChannelPrivacyReason } from "@/utils/discord/channelPrivacy";
import { isPrimaryProcess } from "@/utils/cluster/shardLeases";
import type { ShardTopology } from "@/utils/discord/shardOwnership";
import { canRunScheduledWork, type ScheduledWorkContext } from "@/timers/scheduledWorkContext";
import type { TomoriState } from "@/types/db/schema";
import { naturalNudgeRepository } from "@/modules/natural-nudges/db/repositories";
import type {
  EnabledIdleNudgeServer,
  NaturalNudgeFireRow,
  PersonaNaturalNudgeConfig,
  ServerNaturalNudgeConfig,
} from "@/modules/natural-nudges/db/types";
import { drawPingUserTarget, type PingUserTarget } from "@/modules/natural-nudges/runtime/targets";
import { drawScenePartners, hasScenePartner, type PartnerCandidate } from "@/modules/natural-nudges/runtime/partners";
import { NATURAL_NUDGE_CATEGORIES } from "@/modules/natural-nudges/db/types";
import {
  idleNudgeNeedsTarget,
  isIdleNudgeChannelEligible,
  isIdleNudgeEligible,
  listPersonaRunnableIdleNudges,
  type PrerequisiteFacts,
} from "@/modules/natural-nudges/runtime/idleNudges";
import {
  buildPlannerTranscript,
  fetchRecentMessages,
  hasHumanReplyAfter,
  isHangingConversation,
  isPersonaMessage,
  resolveAllowedChannels,
  resolveEffectiveChannelIds,
  type NudgeChannel,
} from "@/modules/natural-nudges/runtime/channels";
import {
  computeIdleNudgeDueAt,
  countUnansweredStreak,
  drawRaffle,
  idleNudgesPerDay,
  idleNudgeTickets,
  isWithinWakingHours,
  resolveWakingHours,
  restedShare,
  rollIdleNudgeJitter,
  rollLullHours,
  serverDayStart,
} from "@/modules/natural-nudges/runtime/meters";
import {
  AGENDA_RETENTION_MS,
  CATEGORY_REST_MS,
  DAY_MS,
  IDLE_NUDGE_DAILY_CAPS,
  IDLE_NUDGE_DAILY_PLANNER_CAPS,
  IDLE_NUDGE_REST_MS,
  FIRE_RETENTION_MS,
  HOUR_MS,
  MAX_PLANNER_CHANNELS,
  MAX_PLANNER_NUDGES,
  MAX_SCANNED_CHANNELS,
  PENDING_WINDOW_MS,
  PERSONA_REST_MS,
  PING_USER_REPEAT_REST_MS,
  PLANNER_HISTORY_MESSAGES,
  PLANNER_RECENT_TOPICS,
  PLAY_SCENE_LONG_CHANCE,
  PLAY_SCENE_LONG_TURNS,
  PLAY_SCENE_SHORT_TURNS,
  TALKATIVENESS_TICKETS,
  UNANSWERED_STOP_STREAK,
  WAKING_HOURS_WINDOW_DAYS,
} from "@/modules/natural-nudges/runtime/tuning";
import { isFailureStopped } from "@/modules/natural-nudges/runtime/failureStop";
import { NudgeRequestBudget } from "@/modules/natural-nudges/runtime/requestBudget";
import { readNaturalNudgeGate } from "@/modules/natural-nudges/runtime/configCache";
import { claimNudgeServer, isNudgeServerBusy, releaseNudgeServer } from "@/modules/natural-nudges/runtime/inFlight";
import { hasScheduledWorkLane } from "@/timers/scheduledWorkLanes";
import { type NudgeModelRef, resolvePlannerModel } from "@/modules/natural-nudges/runtime/model";
import { runIdleNudgeAttempt, type IdleNudgeAttempt } from "@/modules/natural-nudges/runtime/runner";
import type { PlannerCandidate, ScenePartner } from "@/modules/natural-nudges/runtime/planner";
import { recordIdleNudgeSample } from "@/modules/natural-nudges/runtime/telemetry";
import { loadChannelAvailableToolNames } from "@/modules/natural-nudges/runtime/tools";
import { getCachedAllPersonas } from "@/utils/cache/tomoriStateCache";
import { isPersonaJailed } from "@/utils/persona/personaAccess";
import { statRepository } from "@/utils/db/repositories";
import { whitelistRepository } from "@/utils/db/repositories/WhitelistRepository";
import { log } from "@/utils/misc/logger";
import { runWithErrorContext } from "@/utils/misc/errorContextStore";
import type { WhitelistCheckResult } from "@/types/misc/channelWhitelist";

// Waking hours shift over days, so re-reading the histogram every minute would only waste queries.
const METER_CACHE_TTL_MS = 15 * 60 * 1000;
// Pending verdicts require a Discord read, so each server is checked at most once per interval.
const VERDICT_CHECK_INTERVAL_MS = 5 * 60 * 1000;
const PRUNE_INTERVAL_MS = HOUR_MS;

type NudgePersona = TomoriState & { persona_id: number };
type IdleNudgeChannel = NudgeChannel & { history: Message[] };

interface IdleChannelScanProgress {
  inspectedChannelIds: Set<string>;
  historyUnavailable: boolean;
}

interface ServerMeters {
  expiresAt: number;
  heat: number;
  awake: boolean[];
  lastMessageSentAt: Date | null;
}

function shuffled<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index--) {
    const swap = Math.floor(random() * (index + 1));
    [copy[index], copy[swap]] = [copy[swap], copy[index]];
  }
  return copy;
}

function lastFireBy(fires: readonly NaturalNudgeFireRow[], key: (fire: NaturalNudgeFireRow) => string | null) {
  const latest = new Map<string, Date>();
  for (const fire of fires) {
    const value = key(fire);
    if (value === null) continue;
    const seen = latest.get(value);
    if (!seen || seen < fire.fired_at) latest.set(value, fire.fired_at);
  }
  return latest;
}

export class NaturalNudgeProcessor {
  private readonly client: Client;
  private readonly notBefore = new Map<number, number>();
  private readonly lullHours = new Map<number, number>();
  private readonly verdictCheckedAt = new Map<number, number>();
  private readonly meters = new Map<number, ServerMeters>();
  private readonly answeredOpenerByChannel = new Map<string, string>();
  private readonly idleChannelScans = new Map<number, IdleChannelScanProgress>();
  private readonly plannerBudget = new NudgeRequestBudget();
  private lastPruneAt = 0;

  constructor(
    client: Client,
    private readonly topology?: ShardTopology,
  ) {
    this.client = client;
  }

  public async processDueIdleNudges(work?: ScheduledWorkContext): Promise<void> {
    if (!canRunScheduledWork(work) || !this.client.isReady()) return;
    if (isPrimaryProcess()) await this.pruneIfDue();
    let servers: EnabledIdleNudgeServer[];
    try {
      servers = await naturalNudgeRepository.listEnabledIdleNudgeServers(new Date(), this.topology);
    } catch (error) {
      log.error("Natural Nudges: failed to list enabled servers", error);
      return;
    }
    if (this.idleChannelScans.size > 0) {
      const enabled = new Set(servers.map((server) => server.server_id));
      for (const serverId of this.idleChannelScans.keys()) {
        if (!enabled.has(serverId)) this.idleChannelScans.delete(serverId);
      }
    }
    for (const server of servers) {
      if (!canRunScheduledWork(work)) return;
      if (isNudgeServerBusy(server.server_id) || hasScheduledWorkLane(server.server_id)) continue;
      try {
        await runWithErrorContext({ source: "natural_nudge", serverId: server.server_id }, () =>
          this.evaluateServer(server, work),
        );
      } catch (error) {
        await log.error("Natural Nudges: idle nudge evaluation failed", error, { serverId: server.server_id });
      }
    }
  }

  private async pruneIfDue(): Promise<void> {
    const now = Date.now();
    if (now - this.lastPruneAt < PRUNE_INTERVAL_MS) return;
    this.lastPruneAt = now;
    try {
      await naturalNudgeRepository.pruneBefore(new Date(now - FIRE_RETENTION_MS), new Date(now - AGENDA_RETENTION_MS));
    } catch (error) {
      log.warn("Natural Nudges: pruning failed", error);
    }
  }

  private async loadMeters(serverId: number, timezoneOffset: number, now: Date, heat: number): Promise<ServerMeters> {
    const cached = this.meters.get(serverId);
    if (cached && cached.expiresAt > now.getTime()) return { ...cached, heat };
    const [histogram, lastMessageSentAt] = await Promise.all([
      statRepository.getServerActiveHourHistogram({
        serverId,
        from: new Date(now.getTime() - WAKING_HOURS_WINDOW_DAYS * DAY_MS),
      }),
      statRepository.getServerMetricLastAt({ serverId, metric: "message_sent" }),
    ]);
    const meters = {
      expiresAt: now.getTime() + METER_CACHE_TTL_MS,
      heat,
      awake: resolveWakingHours(histogram, timezoneOffset),
      lastMessageSentAt,
    };
    this.meters.set(serverId, meters);
    return meters;
  }

  private deferRetry(serverId: number, now: Date): void {
    const hours = rollLullHours();
    this.lullHours.set(serverId, hours);
    this.notBefore.set(serverId, now.getTime() + hours * HOUR_MS);
  }

  private async channelsWithAnsweredOpeners(serverId: number, channels: NudgeChannel[]): Promise<NudgeChannel[]> {
    const openers = await naturalNudgeRepository.loadLatestIdleOpeners(
      serverId,
      channels.map((channel) => channel.channel.id),
    );
    const replied: NudgeChannel[] = [];
    for (const channel of channels) {
      const channelId = channel.channel.id;
      const opener = openers.get(channelId);
      if (
        !opener ||
        opener.answered === true ||
        this.answeredOpenerByChannel.get(channelId) === opener.openerMessageDiscId
      ) {
        replied.push(channel);
      } else if (await hasHumanReplyAfter(channel.channel, opener.openerMessageDiscId)) {
        this.answeredOpenerByChannel.set(channelId, opener.openerMessageDiscId);
        replied.push(channel);
      }
    }
    return replied;
  }

  private async scanIdleChannels(
    serverId: number,
    channels: readonly NudgeChannel[],
    work?: ScheduledWorkContext,
  ): Promise<IdleNudgeChannel[] | "history_unavailable" | "persona_spoke" | null> {
    const progress = this.idleChannelScans.get(serverId) ?? {
      inspectedChannelIds: new Set<string>(),
      historyUnavailable: false,
    };
    const remaining = channels.filter(({ channel }) => !progress.inspectedChannelIds.has(channel.id));
    const batch = shuffled(remaining).slice(0, MAX_SCANNED_CHANNELS);
    const scanned: IdleNudgeChannel[] = [];
    const clientUserId = this.client.user?.id;
    for (const entry of batch) {
      if (!canRunScheduledWork(work)) return null;
      const cached = entry.channel.lastMessage;
      if (cached && !cached.partial && (await isPersonaMessage(cached, clientUserId))) continue;
      if (!canRunScheduledWork(work)) return null;

      const history = await fetchRecentMessages(entry.channel, PLANNER_HISTORY_MESSAGES);
      if (!canRunScheduledWork(work)) return null;
      if (!history) {
        progress.historyUnavailable = true;
        continue;
      }
      const newest = history.at(-1);
      if (newest && (await isPersonaMessage(newest, clientUserId))) continue;
      scanned.push({ ...entry, history });
    }
    if (!canRunScheduledWork(work)) return null;
    if (scanned.length === 0 && remaining.length > batch.length) {
      for (const { channel } of batch) progress.inspectedChannelIds.add(channel.id);
      this.idleChannelScans.set(serverId, progress);
      return null;
    }
    this.idleChannelScans.delete(serverId);
    if (scanned.length > 0) return scanned;
    return progress.historyUnavailable ? "history_unavailable" : "persona_spoke";
  }

  private abortInPhaseA(server: EnabledIdleNudgeServer, now: Date, reason: string, heat: number): void {
    recordIdleNudgeSample({ serverId: server.server_id, outcome: "aborted", phase: "a", reason, heat });
    this.deferRetry(server.server_id, now);
  }

  private async resolvePending(fire: NaturalNudgeFireRow, now: Date): Promise<void> {
    const checkedAt = this.verdictCheckedAt.get(fire.server_id) ?? 0;
    if (now.getTime() - checkedAt < VERDICT_CHECK_INTERVAL_MS) return;
    this.verdictCheckedAt.set(fire.server_id, now.getTime());
    const channel = this.client.channels.cache.get(fire.channel_disc_id);
    const answered =
      channel?.isTextBased() && !channel.isDMBased()
        ? await hasHumanReplyAfter(channel, fire.opener_message_disc_id)
        : false;
    if (answered) await naturalNudgeRepository.setFireAnswered(fire.fire_id, true);
    else if (now.getTime() - fire.fired_at.getTime() >= PENDING_WINDOW_MS)
      await naturalNudgeRepository.setFireAnswered(fire.fire_id, false);
  }

  private async evaluateServer(server: EnabledIdleNudgeServer, work?: ScheduledWorkContext): Promise<void> {
    const now = new Date();
    const serverId = server.server_id;
    const gate = await readNaturalNudgeGate(server.server_disc_id);
    if (!gate?.config.idle_nudges_enabled) return;
    const { config } = gate;
    if ((this.notBefore.get(serverId) ?? 0) > now.getTime()) return;

    const timezoneOffset = server.timezone_offset ?? 0;
    const dayStart = serverDayStart(now, timezoneOffset);
    if (!this.plannerBudget.hasRoom(serverId, dayStart, IDLE_NUDGE_DAILY_PLANNER_CAPS[config.idle_nudge_frequency]))
      return;

    const history = await naturalNudgeRepository.loadFireHistory(
      serverId,
      new Date(now.getTime() - IDLE_NUDGE_REST_MS),
      UNANSWERED_STOP_STREAK,
    );
    const pending = history.latestIdleNudges.find((fire) => fire.answered === null);
    if (pending) {
      await this.resolvePending(pending, now);
      return;
    }

    const runtime = await naturalNudgeRepository.loadRuntimeState(serverId);
    if (await isFailureStopped(serverId, runtime.stopped_at)) return;

    const meters = await this.loadMeters(serverId, timezoneOffset, now, gate.heat);
    const streak = countUnansweredStreak(history.latestIdleNudges, meters.lastMessageSentAt);
    if (streak >= UNANSWERED_STOP_STREAK) return;
    const perDay = idleNudgesPerDay(meters.heat, config.idle_nudge_frequency);
    const dueAt = computeIdleNudgeDueAt({
      lastIdleNudgeAt: history.latestIdleNudges[0]?.fired_at ?? null,
      perDay,
      jitter: runtime.idle_nudge_jitter,
      unansweredStreak: streak,
    });
    if (!dueAt || now < dueAt) {
      // Heat and verdicts can advance the due time, so trust it for at most one meter cache interval.
      this.notBefore.set(
        serverId,
        Math.min(dueAt?.getTime() ?? Number.POSITIVE_INFINITY, now.getTime() + METER_CACHE_TTL_MS),
      );
      return;
    }
    const firedToday = history.recent.filter((fire) => fire.mode === "idle" && fire.fired_at >= dayStart).length;
    if (firedToday >= IDLE_NUDGE_DAILY_CAPS[config.idle_nudge_frequency]) return;
    if (!isWithinWakingHours(meters.awake, now, serverId)) return;

    const personas = (await getCachedAllPersonas(server.server_disc_id)).filter(
      (persona): persona is NudgePersona => typeof persona.persona_id === "number" && !isPersonaJailed(persona),
    );
    // Skipped under user BYOK because no server key exists to pay for a turn nobody requested.
    if (personas.length === 0 || personas[0].config.user_byok_mode) return;

    let lull = this.lullHours.get(serverId);
    if (lull === undefined) {
      lull = rollLullHours();
      this.lullHours.set(serverId, lull);
    }
    const lullMs = lull * HOUR_MS;
    const channelIds = await resolveEffectiveChannelIds(serverId, config, now);
    const quiet = (await resolveAllowedChannels(this.client, channelIds)).filter(
      (channel) => channel.quietSinceMs === null || now.getTime() - channel.quietSinceMs >= lullMs,
    );
    if (!canRunScheduledWork(work)) return;
    if (quiet.length === 0) {
      this.idleChannelScans.delete(serverId);
      return;
    }
    const replied = await this.channelsWithAnsweredOpeners(serverId, quiet);
    if (!canRunScheduledWork(work)) return;
    if (replied.length === 0) {
      this.idleChannelScans.delete(serverId);
      this.abortInPhaseA(server, now, "awaiting_reply", meters.heat);
      return;
    }
    const scanned = await this.scanIdleChannels(serverId, replied, work);
    if (!scanned || !canRunScheduledWork(work)) return;
    if (typeof scanned === "string") {
      this.abortInPhaseA(server, now, scanned, meters.heat);
      return;
    }
    const plannerModel = await resolvePlannerModel(personas[0], config.llm_id);
    if (!canRunScheduledWork(work)) return;
    if (plannerModel.kind !== "ready") {
      this.abortInPhaseA(server, now, "no_model", meters.heat);
      return;
    }

    const attempt = await this.drawAttempt(
      server,
      config,
      personas,
      scanned,
      history.recent,
      history.latestIdleNudges,
      meters,
      plannerModel,
      now,
    );
    if (typeof attempt === "string") {
      this.abortInPhaseA(server, now, attempt, meters.heat);
      return;
    }

    if (!canRunScheduledWork(work) || !claimNudgeServer(serverId)) return;
    void runIdleNudgeAttempt({ ...attempt, work })
      .then((result) => {
        if (!canRunScheduledWork(work)) return;
        if (result === "fired") {
          this.lullHours.delete(serverId);
          this.notBefore.delete(serverId);
          return naturalNudgeRepository.setIdleNudgeJitter(serverId, rollIdleNudgeJitter());
        }
        this.deferRetry(serverId, new Date());
      })
      .catch(async (error) => {
        if (!canRunScheduledWork(work)) return;
        this.deferRetry(serverId, new Date());
        await log.error("Natural Nudges: idle nudge attempt failed", error, { serverId });
      })
      .finally(() => releaseNudgeServer(serverId));
  }

  // Persona selection runs before building the shortlist, so persona identity never depends on the planner's
  // preferred activity.
  private async drawAttempt(
    server: EnabledIdleNudgeServer,
    config: ServerNaturalNudgeConfig,
    personas: NudgePersona[],
    scanned: readonly IdleNudgeChannel[],
    recentFires: readonly NaturalNudgeFireRow[],
    latestIdleFires: readonly NaturalNudgeFireRow[],
    meters: ServerMeters,
    plannerModel: NudgeModelRef,
    now: Date,
  ): Promise<IdleNudgeAttempt | string> {
    const whitelists = new Map<string, WhitelistCheckResult>();
    for (const channel of scanned) {
      whitelists.set(
        channel.channel.id,
        await whitelistRepository.checkChannelWhitelist(server.server_disc_id, channel.channel.id),
      );
    }
    const channelsFor = (personaId: number) =>
      scanned.filter((channel) =>
        whitelistRepository.isPersonaAllowedByWhitelistStatus(whitelists.get(channel.channel.id), personaId),
      );

    const personaConfigs = await naturalNudgeRepository.loadPersonaConfigs(personas.map((p) => p.persona_id));
    const personaFiredAt = lastFireBy(recentFires, (fire) => String(fire.persona_id));
    const personaTickets = (candidate: NudgePersona) =>
      (TALKATIVENESS_TICKETS[personaConfigs.get(candidate.persona_id)?.talkativeness ?? 0] ?? 0) *
      restedShare(personaFiredAt.get(String(candidate.persona_id)), now, PERSONA_REST_MS);
    const persona = drawRaffle(
      personas.map((candidate) => ({
        item: candidate,
        tickets: channelsFor(candidate.persona_id).length > 0 ? personaTickets(candidate) : 0,
      })),
    );
    if (!persona) return "no_eligible_persona";
    const recentTopics = await naturalNudgeRepository.loadRecentIdleNudgeTopics(
      server.server_id,
      persona.persona_id,
      PLANNER_RECENT_TOPICS,
    );
    const personaConfig = personaConfigs.get(persona.persona_id) as PersonaNaturalNudgeConfig;

    const personaChannels = channelsFor(persona.persona_id);
    const partnerCandidates: PartnerCandidate<NudgePersona>[] = personas
      .filter((candidate) => candidate.persona_id !== persona.persona_id)
      .map((candidate) => ({
        persona: candidate,
        tickets: personaTickets(candidate),
        channelIds: new Set(channelsFor(candidate.persona_id).map((channel) => channel.channel.id)),
      }));
    const hanging = new Set(
      personaChannels.filter(({ history }) => isHangingConversation(history, now)).map(({ channel }) => channel.id),
    );
    let plannerChannels = await this.choosePlannerChannels(personaChannels, persona, server.server_disc_id, now);
    if (plannerChannels.length === 0) return "no_planner_channel";
    const [customs, scopes] = await Promise.all([
      naturalNudgeRepository.listCustomIdleNudges(server.server_id),
      naturalNudgeRepository.loadPersonaScopes(server.server_id),
    ]);
    const runnable = listPersonaRunnableIdleNudges({
      personaId: persona.persona_id,
      disabledBuiltIns: config.disabled_builtin_idle_nudges,
      customIdleNudges: customs,
      scopes,
      personaConfig,
    });
    const toolsByChannel = new Map(
      await Promise.all(
        plannerChannels.map(
          async (channel) =>
            [channel.channel.id, await loadChannelAvailableToolNames(persona, channel.channel)] as const,
        ),
      ),
    );
    const availableTools = new Set([...toolsByChannel.values()].flatMap((tools) => [...tools]));
    const channelFacts = (channelId: string): Omit<PrerequisiteFacts, "target"> => ({
      hasHangingConversation: hanging.has(channelId),
      hasScenePartner: hasScenePartner(partnerCandidates, [channelId]),
      availableTools: toolsByChannel.get(channelId) ?? new Set(),
    });
    const channelEligible = runnable.filter((idleNudge) =>
      plannerChannels.some((channel) => isIdleNudgeChannelEligible(idleNudge, channelFacts(channel.channel.id))),
    );
    const idleFires = [...recentFires, ...latestIdleFires]
      .filter((fire) => fire.mode === "idle")
      .sort((left, right) => right.fired_at.getTime() - left.fired_at.getTime());
    const eligibleCategories = NATURAL_NUDGE_CATEGORIES.filter(
      (category) =>
        config.category_weights[category] > 0 && channelEligible.some((idleNudge) => idleNudge.category === category),
    );
    const otherCategories = eligibleCategories.filter((category) => category !== idleFires[0]?.category);
    const categories = otherCategories.length > 0 ? otherCategories : eligibleCategories;
    const categoryFiredAt = lastFireBy(idleFires, (fire) => fire.category);
    const category = drawRaffle(
      categories.map((category) => ({
        item: category,
        tickets: config.category_weights[category] * restedShare(categoryFiredAt.get(category), now, CATEGORY_REST_MS),
      })),
    );
    if (!category) return "no_eligible_idle_nudge";
    const categoryNudges = channelEligible.filter((idleNudge) => idleNudge.category === category);
    let target: PingUserTarget | null = null;
    if (categoryNudges.some(idleNudgeNeedsTarget)) {
      const guild = this.client.guilds.cache.get(server.server_disc_id);
      if (!guild) return "guild_unavailable";
      target = await drawPingUserTarget({
        client: this.client,
        guild,
        serverId: server.server_id,
        persona,
        channels: plannerChannels,
        recentFires,
        now,
      });
    }
    if (target) {
      // Target context can shape any chosen nudge, so every offered channel must be visible to that member.
      const targetChannelIds = target.channelIds;
      plannerChannels = plannerChannels.filter((channel) => targetChannelIds.includes(channel.channel.id));
    }
    let idleNudges = categoryNudges
      .map((idleNudge) => ({
        idleNudge,
        channelIndices: plannerChannels.flatMap((channel, index) =>
          isIdleNudgeEligible(idleNudge, {
            ...channelFacts(channel.channel.id),
            target: target && {
              hasRecentMemories: target.recentMemories.length > 0,
              isActive: target.activity !== null,
            },
          })
            ? [index]
            : [],
        ),
      }))
      .filter((candidate) => candidate.channelIndices.length > 0);
    if (idleNudges.length === 0) return "no_eligible_idle_nudge";
    let partners: ScenePartner[] = [];
    if (category === "play_scene") {
      const scene = drawScenePartners(
        partnerCandidates,
        [...new Set(idleNudges.flatMap((candidate) => candidate.channelIndices))].map(
          (index) => plannerChannels[index].channel.id,
        ),
      );
      if (!scene) return "no_scene_partner";
      partners = scene.partners.map((partner) => ({
        persona: partner,
        interests: personaConfigs.get(partner.persona_id)?.interests ?? [],
      }));
      idleNudges = idleNudges
        .map((candidate) => ({
          ...candidate,
          channelIndices: candidate.channelIndices.filter((index) =>
            scene.channelIds.includes(plannerChannels[index].channel.id),
          ),
        }))
        .filter((candidate) => candidate.channelIndices.length > 0);
    }
    const idleNudgeFiredAt = lastFireBy(recentFires, (fire) => fire.idle_nudge_key);
    const targetFiredAt =
      target && idleNudges.some((candidate) => idleNudgeNeedsTarget(candidate.idleNudge))
        ? await naturalNudgeRepository.loadTargetIdleNudgeFires(
            server.server_id,
            persona.persona_id,
            target.userId,
            new Date(now.getTime() - PING_USER_REPEAT_REST_MS),
          )
        : new Map<string, Date>();
    const lastCategoryNudgeKey = idleFires.find((fire) => fire.category === category)?.idle_nudge_key;
    const otherIdleNudges = idleNudges.filter((candidate) => candidate.idleNudge.key !== lastCategoryNudgeKey);
    const remaining = otherIdleNudges.length > 0 ? otherIdleNudges : [...idleNudges];
    const sceneTurns = Math.random() < PLAY_SCENE_LONG_CHANCE ? PLAY_SCENE_LONG_TURNS : PLAY_SCENE_SHORT_TURNS;
    const candidates: PlannerCandidate[] = [];
    while (candidates.length < MAX_PLANNER_NUDGES && remaining.length > 0) {
      const picked = drawRaffle(
        remaining.map((candidate) => ({
          item: candidate,
          tickets: idleNudgeTickets(
            candidate.idleNudge,
            idleNudgeFiredAt.get(candidate.idleNudge.key),
            targetFiredAt.get(candidate.idleNudge.key),
            now,
          ),
        })),
      );
      if (!picked) break;
      remaining.splice(remaining.indexOf(picked), 1);
      candidates.push({
        idleNudge: picked.idleNudge,
        channelIndices: picked.channelIndices,
        partners,
        sceneTurns,
      });
    }
    if (candidates.length === 0) return "no_eligible_idle_nudge";

    return {
      client: this.client,
      serverId: server.server_id,
      serverDiscId: server.server_disc_id,
      timezoneOffset: server.timezone_offset ?? 0,
      heat: meters.heat,
      awake: meters.awake,
      persona,
      interests: personaConfig.interests,
      recentTopics,
      candidates,
      plannerModel,
      availableTools,
      admitRequest: () =>
        this.plannerBudget.take(
          server.server_id,
          serverDayStart(new Date(), server.timezone_offset ?? 0),
          IDLE_NUDGE_DAILY_PLANNER_CAPS[config.idle_nudge_frequency],
        ),
      plannerChannels,
      target: candidates.some((candidate) => idleNudgeNeedsTarget(candidate.idleNudge)) ? target : null,
    };
  }

  // Private channels are offered alone to the planner, because their history may only inform a nudge in that same
  // channel.
  private async choosePlannerChannels(
    pool: readonly IdleNudgeChannel[],
    persona: TomoriState,
    guildId: string,
    now: Date,
  ): Promise<Array<NudgeChannel & { transcript: string }>> {
    const privateIds = persona.config.private_channel_ids ?? [];
    const [first, ...rest] = shuffled(pool);
    if (!first) return [];
    const chosen = getChannelPrivacyReason(first.channel, privateIds)
      ? [first]
      : [first, ...rest.filter((channel) => !getChannelPrivacyReason(channel.channel, privateIds))].slice(
          0,
          MAX_PLANNER_CHANNELS,
        );
    return Promise.all(
      chosen.map(async ({ history, ...channel }) => ({
        ...channel,
        transcript: await buildPlannerTranscript(history, guildId, now),
      })),
    );
  }
}
