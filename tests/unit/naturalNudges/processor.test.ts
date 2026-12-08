import { afterEach, describe, expect, it, setSystemTime, spyOn } from "bun:test";
import { ChannelType, Collection, type Client, type Message } from "discord.js";
import { naturalNudgeRepository } from "@/modules/natural-nudges/db/repositories";
import {
  defaultServerNaturalNudgeConfig,
  NATURAL_NUDGE_CATEGORIES,
  type NaturalNudgeCategory,
  type NaturalNudgeFireRow,
  type PersonaNaturalNudgeConfig,
} from "@/modules/natural-nudges/db/types";
import * as channelsModule from "@/modules/natural-nudges/runtime/channels";
import * as configCache from "@/modules/natural-nudges/runtime/configCache";
import { BUILTIN_IDLE_NUDGES, idleNudgeNeedsTarget } from "@/modules/natural-nudges/runtime/idleNudges";
import { releaseNudgeServer } from "@/modules/natural-nudges/runtime/inFlight";
import * as metersModule from "@/modules/natural-nudges/runtime/meters";
import * as modelModule from "@/modules/natural-nudges/runtime/model";
import * as partnersModule from "@/modules/natural-nudges/runtime/partners";
import { NaturalNudgeProcessor } from "@/modules/natural-nudges/runtime/processor";
import * as runnerModule from "@/modules/natural-nudges/runtime/runner";
import * as targetsModule from "@/modules/natural-nudges/runtime/targets";
import * as toolsModule from "@/modules/natural-nudges/runtime/tools";
import {
  DAY_MS,
  IDLE_NUDGE_DAILY_PLANNER_CAPS,
  MAX_PLANNER_NUDGES,
  MAX_SCANNED_CHANNELS,
  NATURAL_NUDGE_FAILURE_COOLDOWN_MS,
  PLANNER_HISTORY_MESSAGES,
  PLANNER_RECENT_TOPICS,
} from "@/modules/natural-nudges/runtime/tuning";
import * as leases from "@/utils/cluster/shardLeases";
import * as personaCache from "@/utils/cache/tomoriStateCache";
import { statRepository } from "@/utils/db/repositories";
import { whitelistRepository } from "@/utils/db/repositories/WhitelistRepository";
import { metricSampleRepository } from "@/utils/db/repositories/MetricSampleRepository";
import { log } from "@/utils/misc/logger";
import { createCustomIdleNudge, createPersona } from "../../helpers/fixtures";
import { createGuildTextChannel } from "../../helpers/discordChannels";

const SERVER_ID = 7;
const PERSONA_ID = 5;
const PARTNER_ID = 6;
const CLIENT_USER_ID = "1300000000000000009";
const CHANNEL_IDS = ["1300000000000000001", "1300000000000000002"];
const fetchRecentMessages = channelsModule.fetchRecentMessages;
const spies: Array<{ mockRestore: () => void }> = [];

afterEach(() => {
  for (const spy of spies.splice(0)) spy.mockRestore();
  releaseNudgeServer(SERVER_ID);
  setSystemTime();
});

function fixture(category: NaturalNudgeCategory = "start_topic") {
  spies.push(spyOn(leases, "isPrimaryProcess").mockReturnValue(true));
  const enabled = new Set([
    "ping_user.check_in",
    "revive_topic.pick_up_thread",
    "start_topic.show_and_tell",
    "play_scene.banter",
  ]);
  const config = {
    ...defaultServerNaturalNudgeConfig(SERVER_ID),
    channel_disc_ids: [...CHANNEL_IDS],
    disabled_builtin_idle_nudges: BUILTIN_IDLE_NUDGES.filter((nudge) => !enabled.has(nudge.key)).map(
      (nudge) => nudge.key,
    ),
  };
  const personas = [PERSONA_ID, PARTNER_ID].map((persona_id) => createPersona({ persona_id, server_id: SERVER_ID }));
  const personaConfigs = new Map<number, PersonaNaturalNudgeConfig>(
    [PERSONA_ID, PARTNER_ID].map((personaId) => [
      personaId,
      {
        persona_id: personaId,
        talkativeness: 2,
        interests: [],
        idle_nudges: [],
        disabled_idle_nudge_ids: [],
        has_override: true,
        idle_nudges_override: true,
        idle_nudges_inherited: false,
      },
    ]),
  );
  const channels: channelsModule.NudgeChannel[] = CHANNEL_IDS.map((id) => ({
    channel: Object.assign(createGuildTextChannel(id, { guildId: "fixture-guild" }), {
      name: "art-gallery",
      topic: "Artwork welcome.",
    }),
    quietSinceMs: null,
  }));
  const messages = [1, 2].map(
    (index) =>
      ({
        id: `130000000000000001${index}`,
        content: "An earlier art discussion.",
        createdTimestamp: Date.now() - 2 * 60 * 60 * 1000,
        author: { bot: false },
        webhookId: null,
        system: false,
      }) as Message,
  );
  const client = {
    user: { id: CLIENT_USER_ID },
    isReady: () => true,
    guilds: { cache: new Collection([["fixture-guild", {}]]) },
    channels: { cache: new Collection() },
  } as unknown as Client;
  const target = {
    userId: 9,
    userDiscId: "1300000000000000009",
    displayName: "Juno",
    channelIds: [...CHANNEL_IDS],
    recentMemories: [],
    activity: null,
  };
  const drawTarget = spyOn(targetsModule, "drawPingUserTarget").mockResolvedValue(target);
  const readMessages = spyOn(channelsModule, "fetchRecentMessages").mockImplementation(async (channel, limit) =>
    channel.id === CHANNEL_IDS[0] ? messages.slice(-limit) : [],
  );
  const tools = spyOn(toolsModule, "loadChannelAvailableToolNames").mockResolvedValue(new Set(["generate_image"]));
  const customs = spyOn(naturalNudgeRepository, "listCustomIdleNudges").mockResolvedValue([]);
  const scopes = spyOn(naturalNudgeRepository, "loadPersonaScopes").mockResolvedValue(new Map());
  const run = spyOn(runnerModule, "runIdleNudgeAttempt").mockResolvedValue("aborted");
  const topics = spyOn(naturalNudgeRepository, "loadRecentIdleNudgeTopics").mockResolvedValue([]);
  const openers = spyOn(naturalNudgeRepository, "loadLatestIdleOpeners").mockResolvedValue(new Map());
  const drawPartners = spyOn(partnersModule, "drawScenePartners");
  const history: { recent: NaturalNudgeFireRow[]; latestIdleNudges: NaturalNudgeFireRow[] } = {
    recent: [],
    latestIdleNudges: [],
  };
  const drawRaffle = metersModule.drawRaffle;
  const raffle = spyOn(metersModule, "drawRaffle").mockImplementation((entries, random) => {
    const wanted = entries.find(
      (entry) => typeof entry.item === "string" && entry.item === category && entry.tickets > 0,
    );
    if (!wanted) return drawRaffle(entries, random);
    const live = entries.filter((entry) => entry.tickets > 0);
    const before = live.slice(0, live.indexOf(wanted)).reduce((sum, entry) => sum + entry.tickets, 0);
    const total = live.reduce((sum, entry) => sum + entry.tickets, 0);
    return drawRaffle(entries, () => (before + wanted.tickets / 2) / total);
  });
  spies.push(
    raffle,
    drawPartners,
    drawTarget,
    readMessages,
    tools,
    customs,
    scopes,
    run,
    topics,
    openers,
    spyOn(Math, "random").mockReturnValue(0),
    spyOn(configCache, "readNaturalNudgeGate").mockResolvedValue({
      serverId: SERVER_ID,
      config,
      channelIds: new Set(CHANNEL_IDS),
      heat: 50,
    }),
    spyOn(naturalNudgeRepository, "pruneBefore").mockResolvedValue({ fires: 0, agendas: 0 }),
    spyOn(naturalNudgeRepository, "listEnabledIdleNudgeServers").mockResolvedValue([
      { server_id: SERVER_ID, server_disc_id: "fixture-guild", timezone_offset: 0 },
    ]),
    spyOn(naturalNudgeRepository, "loadFireHistory").mockResolvedValue(history),
    spyOn(naturalNudgeRepository, "loadRuntimeState").mockResolvedValue({
      server_id: SERVER_ID,
      stopped_at: null,
      idle_nudge_jitter: 1,
      consecutive_failures: 0,
    }),
    spyOn(naturalNudgeRepository, "loadPersonaConfigs").mockResolvedValue(personaConfigs),
    spyOn(naturalNudgeRepository, "loadTargetIdleNudgeFires").mockResolvedValue(new Map()),
    spyOn(statRepository, "getServerActiveHourHistogram").mockResolvedValue([]),
    spyOn(statRepository, "getServerMetricLastAt").mockResolvedValue(null),
    spyOn(metersModule, "resolveWakingHours").mockReturnValue(Array.from({ length: 24 }, () => true)),
    spyOn(modelModule, "resolvePlannerModel").mockResolvedValue({
      kind: "ready",
      llmId: 1,
      slot: "nudge-planner",
      source: "pinned",
    }),
    spyOn(personaCache, "getCachedAllPersonas").mockResolvedValue(personas),
    spyOn(channelsModule, "resolveAllowedChannels").mockResolvedValue(channels),
    spyOn(channelsModule, "buildPlannerTranscript").mockImplementation(async (messages) =>
      messages.map((message) => message.content).join("\n"),
    ),
    spyOn(whitelistRepository, "checkChannelWhitelist").mockResolvedValue({
      hasActiveWhitelist: false,
      hasActiveChannelWhitelist: false,
      isChannelWhitelisted: false,
      hasActiveRoleWhitelist: false,
      isRoleWhitelisted: false,
      hasActivePersonaWhitelist: false,
      isTriggerAllowed: true,
      hasChannelCooldownOverride: false,
    }),
    spyOn(metricSampleRepository, "recordSample").mockResolvedValue(undefined),
  );
  return {
    processor: new NaturalNudgeProcessor(client),
    config,
    personas,
    personaConfigs,
    channels,
    target,
    drawTarget,
    readMessages,
    tools,
    customs,
    scopes,
    run,
    topics,
    openers,
    drawPartners,
    history,
  };
}

describe("global nudge pruning", () => {
  it("prunes only while primary and still evaluates owned work", async () => {
    const { processor, run } = fixture("play_scene");
    let primary = false;
    spies.push(spyOn(leases, "isPrimaryProcess").mockImplementation(() => primary));
    await processor.processDueIdleNudges();
    expect(naturalNudgeRepository.pruneBefore).not.toHaveBeenCalled();
    expect(run).toHaveBeenCalled();
    primary = true;
    await processor.processDueIdleNudges();
    expect(naturalNudgeRepository.pruneBefore).toHaveBeenCalledTimes(1);
    primary = false;
    await processor.processDueIdleNudges();
    expect(naturalNudgeRepository.pruneBefore).toHaveBeenCalledTimes(1);
  });
});

describe("idle nudge shortlist", () => {
  it("loads only the drawn lead's recent topics, including for scenes", async () => {
    const { processor, run, topics } = fixture("play_scene");
    const recentTopics = ["tiny railways", "cello recital"];
    topics.mockResolvedValue(recentTopics);
    await processor.processDueIdleNudges();
    expect(run).toHaveBeenCalledTimes(1);
    const attempt = run.mock.calls[0][0];
    expect(attempt.candidates[0].partners.length).toBeGreaterThan(0);
    expect(topics).toHaveBeenCalledTimes(1);
    expect(topics).toHaveBeenCalledWith(SERVER_ID, attempt.persona.persona_id, PLANNER_RECENT_TOPICS);
    expect(attempt.recentTopics).toEqual(recentTopics);
  });

  it("reports a recent-topic read failure through the Phase A error path", async () => {
    const { processor, run, topics } = fixture();
    const failure = new Error("topic read unavailable");
    topics.mockRejectedValue(failure);
    const error = spyOn(log, "error").mockResolvedValue(undefined);
    spies.push(error);
    await processor.processDueIdleNudges();
    expect(run).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith(expect.any(String), failure, { serverId: SERVER_ID });
  });

  it("skips fire history after the planner budget is spent and resumes at the server's local midnight", async () => {
    setSystemTime(new Date("2030-06-10T10:00:00Z"));
    const { processor, config, run } = fixture();
    const history = spyOn(naturalNudgeRepository, "loadFireHistory");
    const listed = spyOn(naturalNudgeRepository, "listEnabledIdleNudgeServers").mockResolvedValue([
      { server_id: SERVER_ID, server_disc_id: "fixture-guild", timezone_offset: 8 },
    ]);
    spies.push(history, listed);
    run.mockImplementationOnce(async (attempt) => {
      const cap = IDLE_NUDGE_DAILY_PLANNER_CAPS[config.idle_nudge_frequency];
      for (let index = 0; index < cap; index++) expect(attempt.admitRequest()).toBe(true);
      expect(attempt.admitRequest()).toBe(false);
      return "aborted";
    });
    await processor.processDueIdleNudges();
    expect(run).toHaveBeenCalledTimes(1);
    history.mockClear();

    setSystemTime(new Date("2030-06-10T13:00:00Z"));
    await processor.processDueIdleNudges();
    expect(history).not.toHaveBeenCalled();
    expect(run).toHaveBeenCalledTimes(1);

    setSystemTime(new Date("2030-06-10T16:00:00Z"));
    await processor.processDueIdleNudges();
    expect(history).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("does no server evaluation or provider work while dormant, even with boosted heat", async () => {
    const { processor, config, run, readMessages } = fixture();
    config.heat_offset = 1000;
    const active = spyOn(configCache, "readNaturalNudgeGate").mockResolvedValue(null);
    const history = spyOn(naturalNudgeRepository, "loadFireHistory");
    const model = spyOn(modelModule, "resolvePlannerModel");
    await processor.processDueIdleNudges();
    await processor.processDueIdleNudges();
    expect(history).not.toHaveBeenCalled();
    expect(model).not.toHaveBeenCalled();
    expect(readMessages).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
    active.mockResolvedValue({ serverId: SERVER_ID, config, channelIds: new Set(CHANNEL_IDS), heat: 50 });
    await processor.processDueIdleNudges();
    expect(run).toHaveBeenCalledTimes(1);
  });

  const previousFire: NaturalNudgeFireRow = {
    fire_id: 1,
    server_id: SERVER_ID,
    channel_disc_id: CHANNEL_IDS[0],
    persona_id: PARTNER_ID,
    mode: "idle",
    category: "start_topic",
    idle_nudge_key: "start_topic.show_and_tell",
    target_user_id: null,
    opener_message_disc_id: "1300000000000000030",
    answered: true,
    fired_at: new Date(0),
  };

  it.each([2, 4])("excludes the previous category after %s days despite a newer Active Nudge", async (days) => {
    const { processor, history, run } = fixture("start_topic");
    const previous = { ...previousFire, fired_at: new Date(Date.now() - days * DAY_MS) };
    history.latestIdleNudges.push(previous);
    if (days < 3) history.recent.push(previous);
    history.recent.unshift({
      ...previousFire,
      fire_id: 2,
      mode: "active",
      category: null,
      idle_nudge_key: null,
      answered: null,
      fired_at: new Date(Date.now() - DAY_MS),
    });
    await processor.processDueIdleNudges();
    expect(run).toHaveBeenCalledTimes(1);
    const [attempt] = run.mock.calls[0];
    expect(attempt.persona.persona_id).toBe(PERSONA_ID);
    expect(attempt.candidates.every((candidate) => candidate.idleNudge.category !== previous.category)).toBe(true);
  });

  it("rotates types within a sole enabled category before offering the shortlist to the planner", async () => {
    const { processor, config, history, customs, run } = fixture("start_topic");
    config.category_weights = { ping_user: 0, revive_topic: 0, start_topic: 30, play_scene: 0 };
    history.latestIdleNudges.push({ ...previousFire, fired_at: new Date(Date.now() - 4 * DAY_MS) });
    customs.mockResolvedValue([createCustomIdleNudge({ server_id: SERVER_ID })]);
    await processor.processDueIdleNudges();
    expect(run).toHaveBeenCalledTimes(1);
    const [attempt] = run.mock.calls[0];
    expect(attempt.candidates.map((candidate) => candidate.idleNudge.key)).toEqual(["custom:1"]);
  });

  it("remembers the last type in a category across an intervening idle category", async () => {
    const { processor, history, customs, run } = fixture("start_topic");
    history.recent.push({ ...previousFire, fired_at: new Date(Date.now() - 2 * DAY_MS) });
    history.latestIdleNudges.push({
      ...previousFire,
      fire_id: 2,
      category: "ping_user",
      idle_nudge_key: "ping_user.check_in",
      target_user_id: 9,
      fired_at: new Date(Date.now() - DAY_MS),
    });
    customs.mockResolvedValue([createCustomIdleNudge({ server_id: SERVER_ID })]);
    await processor.processDueIdleNudges();
    expect(run).toHaveBeenCalledTimes(1);
    const [attempt] = run.mock.calls[0];
    expect(attempt.candidates.map((candidate) => candidate.idleNudge.key)).toEqual(["custom:1"]);
  });

  it("allows the sole fully eligible type to repeat when another type has no target", async () => {
    const { processor, config, history, customs, tools, drawTarget, run } = fixture("start_topic");
    config.category_weights = { ping_user: 0, revive_topic: 0, start_topic: 30, play_scene: 0 };
    history.latestIdleNudges.push({
      ...previousFire,
      idle_nudge_key: "custom:1",
      fired_at: new Date(Date.now() - DAY_MS),
    });
    tools.mockResolvedValue(new Set());
    drawTarget.mockResolvedValue(null);
    customs.mockResolvedValue([
      createCustomIdleNudge({ server_id: SERVER_ID }),
      createCustomIdleNudge({ custom_idle_nudge_id: 2, server_id: SERVER_ID, prerequisites: ["relationship_user"] }),
    ]);
    await processor.processDueIdleNudges();
    expect(run).toHaveBeenCalledTimes(1);
    const [attempt] = run.mock.calls[0];
    expect(attempt.candidates.map((candidate) => candidate.idleNudge.key)).toEqual(["custom:1"]);
  });

  it.each([
    ...NATURAL_NUDGE_CATEGORIES,
  ])("offers only %s nudges and loads only their supporting context", async (category) => {
    const { processor, run, drawTarget, drawPartners } = fixture(category);
    await processor.processDueIdleNudges();
    expect(run).toHaveBeenCalledTimes(1);
    const [attempt] = run.mock.calls[0];
    expect(attempt.persona.persona_id).toBe(PERSONA_ID);
    expect(new Set(attempt.candidates.map((candidate) => candidate.idleNudge.category))).toEqual(new Set([category]));
    for (const candidate of attempt.candidates) {
      const allowed = candidate.channelIndices.map((index) => attempt.plannerChannels[index].channel.id);
      expect(allowed.length).toBeGreaterThan(0);
      if (candidate.idleNudge.category === "revive_topic") expect(allowed).toEqual([CHANNEL_IDS[0]]);
      if (candidate.idleNudge.category === "play_scene") {
        expect(candidate.partners.map((partner) => partner.persona.persona_id)).toEqual([PARTNER_ID]);
      }
    }
    if (category === "ping_user") expect(drawTarget).toHaveBeenCalledTimes(1);
    else expect(drawTarget).not.toHaveBeenCalled();
    if (category === "play_scene") expect(drawPartners).toHaveBeenCalledTimes(1);
    else expect(drawPartners).not.toHaveBeenCalled();
  });

  it("caps the shortlist and samples without duplicate nudges", async () => {
    const { processor, customs, run } = fixture();
    customs.mockResolvedValue(
      Array.from({ length: MAX_PLANNER_NUDGES + 1 }, (_, index) =>
        createCustomIdleNudge({
          custom_idle_nudge_id: index + 1,
          server_id: SERVER_ID,
          category: "start_topic",
        }),
      ),
    );
    await processor.processDueIdleNudges();
    const [attempt] = run.mock.calls[0];
    expect(attempt.candidates).toHaveLength(MAX_PLANNER_NUDGES);
    expect(new Set(attempt.candidates.map((candidate) => candidate.idleNudge.key)).size).toBe(
      attempt.candidates.length,
    );
    expect(attempt.candidates.every((candidate) => candidate.idleNudge.category === "start_topic")).toBe(true);
  });

  it("draws one shared cast for all offered scene nudges", async () => {
    const { processor, customs, run, drawPartners } = fixture("play_scene");
    customs.mockResolvedValue([
      createCustomIdleNudge({ custom_idle_nudge_id: 1, server_id: SERVER_ID, category: "play_scene" }),
    ]);
    await processor.processDueIdleNudges();
    const [attempt] = run.mock.calls[0];
    expect(attempt.candidates.length).toBeGreaterThan(1);
    expect(drawPartners).toHaveBeenCalledTimes(1);
    for (const candidate of attempt.candidates) expect(candidate.partners).toBe(attempt.candidates[0].partners);
  });

  it("aborts the selected category when no target qualifies without trying another category", async () => {
    const { processor, drawTarget, drawPartners, run } = fixture("ping_user");
    drawTarget.mockResolvedValue(null);
    await processor.processDueIdleNudges();
    expect(drawTarget).toHaveBeenCalledTimes(1);
    expect(drawPartners).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  it("loads target context for a custom nudge that needs it within another category", async () => {
    const { processor, customs, drawTarget, run } = fixture("start_topic");
    customs.mockResolvedValue([
      createCustomIdleNudge({
        custom_idle_nudge_id: 1,
        server_id: SERVER_ID,
        category: "start_topic",
        prerequisites: ["relationship_user"],
      }),
    ]);
    await processor.processDueIdleNudges();
    expect(drawTarget).toHaveBeenCalledTimes(1);
    const [attempt] = run.mock.calls[0];
    expect(attempt.candidates.every((candidate) => candidate.idleNudge.category === "start_topic")).toBe(true);
    expect(attempt.candidates.some((candidate) => candidate.idleNudge.key === "custom:1")).toBe(true);
    expect(attempt.target).not.toBeNull();
  });

  it("requires combined prerequisites in the same channel and limits scenes to their partners' channels", async () => {
    const { processor, customs, run } = fixture("play_scene");
    customs.mockResolvedValue([
      createCustomIdleNudge({
        custom_idle_nudge_id: 1,
        server_id: SERVER_ID,
        category: "play_scene",
        prerequisites: ["hanging_conversation", "two_personas"],
      }),
    ]);
    spyOn(whitelistRepository, "checkChannelWhitelist").mockImplementation(async (_serverId, channelId) => ({
      hasActiveWhitelist: true,
      hasActiveChannelWhitelist: false,
      isChannelWhitelisted: false,
      hasActiveRoleWhitelist: false,
      isRoleWhitelisted: false,
      hasActivePersonaWhitelist: true,
      restrictedPersonaIds: [PARTNER_ID],
      whitelistedPersonaIds: channelId === CHANNEL_IDS[1] ? [PARTNER_ID] : [],
      isTriggerAllowed: true,
      hasChannelCooldownOverride: false,
    }));
    await processor.processDueIdleNudges();
    const [attempt] = run.mock.calls[0];
    expect(attempt.candidates.some((candidate) => candidate.idleNudge.key === "custom:1")).toBe(false);
    const scene = attempt.candidates.find((candidate) => candidate.idleNudge.category === "play_scene");
    expect(scene?.channelIndices.map((index) => attempt.plannerChannels[index].channel.id)).toEqual([CHANNEL_IDS[1]]);
  });

  it("excludes missing tools, targets, hanging conversations, and silenced scene partners", async () => {
    const { processor, tools, drawTarget, readMessages, personaConfigs, customs, scopes, run } = fixture();
    tools.mockResolvedValue(new Set());
    drawTarget.mockResolvedValue(null);
    readMessages.mockResolvedValue([]);
    const partnerConfig = personaConfigs.get(PARTNER_ID);
    if (!partnerConfig) throw new Error("partner config fixture missing");
    partnerConfig.talkativeness = 0;
    const valid = createCustomIdleNudge({ custom_idle_nudge_id: 1, server_id: SERVER_ID, category: "start_topic" });
    const excluded = createCustomIdleNudge({ custom_idle_nudge_id: 2, server_id: SERVER_ID, category: "start_topic" });
    customs.mockResolvedValue([valid, excluded]);
    scopes.mockResolvedValue(new Map([["custom:2", [PARTNER_ID]]]));
    await processor.processDueIdleNudges();
    const [attempt] = run.mock.calls[0];
    expect(attempt.candidates.map((candidate) => candidate.idleNudge.key)).toEqual(["custom:1"]);
    expect(attempt.target).toBeNull();
  });

  it("keeps a private channel alone when offering alternatives", async () => {
    const { processor, personas, drawTarget, run } = fixture();
    personas[0].config.private_channel_ids = [...CHANNEL_IDS];
    drawTarget.mockResolvedValue(null);
    await processor.processDueIdleNudges();
    const [attempt] = run.mock.calls[0];
    expect(attempt.plannerChannels).toHaveLength(1);
    for (const candidate of attempt.candidates) expect(candidate.channelIndices).toEqual([0]);
  });

  it("keeps channels with only individual member denials eligible for shared planning", async () => {
    const { processor, channels, drawTarget, run } = fixture();
    drawTarget.mockResolvedValue(null);
    for (const entry of channels) {
      Object.assign(
        entry.channel,
        createGuildTextChannel(entry.channel.id, { guildId: "fixture-guild", memberViewDenied: true }),
      );
    }
    await processor.processDueIdleNudges();
    expect(run).toHaveBeenCalled();
    const [attempt] = run.mock.calls[0];
    expect(attempt.plannerChannels.map((entry) => entry.channel.id)).toEqual(expect.arrayContaining(CHANNEL_IDS));
  });

  it.each([
    "all-restricted",
    "one-restricted",
    "private-thread",
    "unknown-parent",
  ])("isolates automatic privacy in planner alternatives even with STM sharing allowed (%s)", async (restriction) => {
    const { processor, channels, personas, drawTarget, run } = fixture();
    personas[0].config.stm_privacy_bypass = true;
    drawTarget.mockResolvedValue(null);
    if (restriction === "all-restricted" || restriction === "one-restricted") {
      for (const entry of restriction === "all-restricted" ? channels : channels.slice(0, 1)) {
        Object.assign(
          entry.channel,
          createGuildTextChannel(entry.channel.id, { guildId: "fixture-guild", everyoneCanView: false }),
        );
      }
    } else {
      Object.assign(channels[0].channel, {
        type: restriction === "private-thread" ? ChannelType.PrivateThread : ChannelType.PublicThread,
        isThread: () => true,
        parent: null,
      });
    }
    await processor.processDueIdleNudges();
    expect(run).toHaveBeenCalled();
    const [attempt] = run.mock.calls[0];
    expect(attempt.plannerChannels).toHaveLength(1);
    for (const candidate of attempt.candidates) expect(candidate.channelIndices).toEqual([0]);
  });

  it("limits every alternative to channels the target can view when target context is exposed", async () => {
    const { processor, target, run } = fixture("ping_user");
    target.channelIds = [CHANNEL_IDS[0]];
    await processor.processDueIdleNudges();
    const [attempt] = run.mock.calls[0];
    expect(attempt.target?.userId).toBe(target.userId);
    expect(attempt.candidates.some((candidate) => idleNudgeNeedsTarget(candidate.idleNudge))).toBe(true);
    expect(attempt.plannerChannels.map((entry) => entry.channel.id)).toEqual(target.channelIds);
    for (const candidate of attempt.candidates) expect(candidate.channelIndices).toEqual([0]);
  });
});

describe("server nudge tuning", () => {
  it("admits an idle attempt after the persisted failure cooldown expires without a successful reply", async () => {
    const stoppedAt = new Date();
    const { processor, run } = fixture();
    const clear = spyOn(naturalNudgeRepository, "clearFailures").mockResolvedValue(undefined);
    spies.push(
      clear,
      spyOn(naturalNudgeRepository, "loadRuntimeState").mockResolvedValue({
        server_id: SERVER_ID,
        stopped_at: stoppedAt,
        idle_nudge_jitter: 1,
        consecutive_failures: 3,
      }),
    );
    setSystemTime(new Date(stoppedAt.getTime() + NATURAL_NUDGE_FAILURE_COOLDOWN_MS - 1));
    await processor.processDueIdleNudges();
    expect(run).not.toHaveBeenCalled();

    setSystemTime(new Date(stoppedAt.getTime() + NATURAL_NUDGE_FAILURE_COOLDOWN_MS));
    await processor.processDueIdleNudges();
    expect(run).toHaveBeenCalledTimes(1);
    expect(clear).not.toHaveBeenCalled();
    await Bun.sleep(0);
  });

  it("skips idle nudges when the gate snapshot has only active nudges enabled", async () => {
    const { processor, config, run } = fixture();
    config.idle_nudges_enabled = false;
    const history = spyOn(naturalNudgeRepository, "loadFireHistory");
    await processor.processDueIdleNudges();
    expect(history).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  it.each([10, 120, null])("skips not-due servers until due or meter refresh (%s minutes)", async (minutes) => {
    const now = new Date();
    setSystemTime(now);
    const { processor } = fixture();
    const minuteMs = 60 * 1000;
    const dueAt = minutes === null ? null : new Date(now.getTime() + minutes * minuteMs);
    const due = spyOn(metersModule, "computeIdleNudgeDueAt").mockReturnValue(dueAt);
    spies.push(due);
    const history = spyOn(naturalNudgeRepository, "loadFireHistory");
    const runtime = spyOn(naturalNudgeRepository, "loadRuntimeState");
    const hours = spyOn(statRepository, "getServerActiveHourHistogram");
    const lastMessage = spyOn(statRepository, "getServerMetricLastAt");

    await processor.processDueIdleNudges();
    setSystemTime(new Date(now.getTime() + 5 * minuteMs));
    await processor.processDueIdleNudges();
    expect(history).toHaveBeenCalledTimes(1);
    expect(runtime).toHaveBeenCalledTimes(1);
    expect(hours).toHaveBeenCalledTimes(1);
    expect(lastMessage).toHaveBeenCalledTimes(1);

    const wakeMinutes = Math.min(minutes ?? Number.POSITIVE_INFINITY, 15);
    setSystemTime(new Date(now.getTime() + wakeMinutes * minuteMs + 1));
    await processor.processDueIdleNudges();
    expect(history).toHaveBeenCalledTimes(2);
    expect(runtime).toHaveBeenCalledTimes(2);
  });

  it("keeps reading pending fire history while throttling verdict checks", async () => {
    const now = new Date();
    setSystemTime(now);
    const { processor, history } = fixture();
    history.latestIdleNudges.push({
      fire_id: 1,
      server_id: SERVER_ID,
      channel_disc_id: CHANNEL_IDS[0],
      persona_id: PERSONA_ID,
      mode: "idle",
      category: "start_topic",
      idle_nudge_key: "start_topic.show_and_tell",
      target_user_id: null,
      opener_message_disc_id: "1300000000000000030",
      answered: null,
      fired_at: new Date(now.getTime() - DAY_MS),
    });
    const verdict = spyOn(naturalNudgeRepository, "setFireAnswered").mockResolvedValue(undefined);
    spies.push(verdict);
    const loadHistory = spyOn(naturalNudgeRepository, "loadFireHistory");
    const runtime = spyOn(naturalNudgeRepository, "loadRuntimeState");
    await processor.processDueIdleNudges();
    setSystemTime(new Date(now.getTime() + 60 * 1000));
    await processor.processDueIdleNudges();
    expect(loadHistory).toHaveBeenCalledTimes(2);
    expect(verdict).toHaveBeenCalledTimes(1);
    setSystemTime(new Date(now.getTime() + 5 * 60 * 1000));
    await processor.processDueIdleNudges();
    expect(loadHistory).toHaveBeenCalledTimes(3);
    expect(verdict).toHaveBeenCalledTimes(2);
    expect(runtime).not.toHaveBeenCalled();
  });

  it("waits a fresh lull after an aborted attempt", async () => {
    const now = new Date();
    setSystemTime(now);
    const { processor, run } = fixture();
    const history = spyOn(naturalNudgeRepository, "loadFireHistory");
    await processor.processDueIdleNudges();
    await Bun.sleep(0);
    expect(run).toHaveBeenCalledTimes(1);
    setSystemTime(new Date(now.getTime() + 30 * 60 * 1000));
    await processor.processDueIdleNudges();
    expect(history).toHaveBeenCalledTimes(1);
    setSystemTime(new Date(now.getTime() + 60 * 60 * 1000));
    await processor.processDueIdleNudges();
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("keeps a channel closed after its idle nudge until a human replies, even once the verdict window ends", async () => {
    const { processor, run, openers } = fixture();
    openers.mockResolvedValue(
      new Map([
        [CHANNEL_IDS[0], { openerMessageDiscId: "1300000000000000101", answered: false }],
        [CHANNEL_IDS[1], { openerMessageDiscId: "1300000000000000102", answered: false }],
      ]),
    );
    const replied = spyOn(channelsModule, "hasHumanReplyAfter").mockImplementation(
      async (channel) => channel.id === CHANNEL_IDS[1],
    );
    spies.push(replied);
    await processor.processDueIdleNudges();
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0][0].plannerChannels.map((channel) => channel.channel.id)).toEqual([CHANNEL_IDS[1]]);
  });

  it("offers a quiet channel after a member replies and skips one where a persona spoke last", async () => {
    const { processor, run, readMessages } = fixture();
    const personaReply = {
      id: "1300000000000000013",
      author: { id: CLIENT_USER_ID, bot: true },
      webhookId: null,
      system: false,
      createdTimestamp: Date.now() - 3 * 60 * 60 * 1000,
    } as Message;
    const memberReply = {
      ...personaReply,
      id: "1300000000000000014",
      author: { id: "1300000000000000015", bot: false },
      createdTimestamp: personaReply.createdTimestamp + 1000,
    } as Message;
    const earlierPersonaReply = { ...personaReply, id: "1300000000000000012" } as Message;
    readMessages.mockImplementation(async (channel, limit) =>
      channel.id === CHANNEL_IDS[0] ? [personaReply] : [earlierPersonaReply, memberReply].slice(-limit),
    );

    await processor.processDueIdleNudges();

    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0][0].plannerChannels.map((channel) => channel.channel.id)).toEqual([CHANNEL_IDS[1]]);
  });

  it.each([
    1,
    MAX_SCANNED_CHANNELS,
  ])("reaches an eligible persona past %i persona-ended channels", async (blockedCount) => {
    const now = new Date();
    setSystemTime(now);
    const { processor, run, readMessages, channels, config } = fixture();
    const eligible = channels[1];
    const blocked = Array.from({ length: blockedCount }, (_, index) => ({
      channel: createGuildTextChannel(String(1300000000000000100n + BigInt(index)), { guildId: "fixture-guild" }),
      quietSinceMs: null,
    }));
    channels.splice(0, channels.length, eligible, ...blocked);
    config.channel_disc_ids = channels.map(({ channel }) => channel.id);
    spyOn(configCache, "readNaturalNudgeGate").mockResolvedValue({
      serverId: SERVER_ID,
      config,
      channelIds: new Set(config.channel_disc_ids),
      heat: 50,
    });
    const whitelist = await whitelistRepository.checkChannelWhitelist("fixture-guild", eligible.channel.id);
    spyOn(whitelistRepository, "checkChannelWhitelist").mockImplementation(async (_serverId, id) => ({
      ...whitelist,
      hasActiveWhitelist: true,
      hasActivePersonaWhitelist: true,
      restrictedPersonaIds: [PERSONA_ID, PARTNER_ID],
      whitelistedPersonaIds: [id === eligible.channel.id ? PARTNER_ID : PERSONA_ID],
    }));
    readMessages.mockImplementation(async (channel) => [
      {
        id: String(BigInt(channel.id) + 1000n),
        author: {
          id: channel.id === eligible.channel.id ? "1300000000000000015" : CLIENT_USER_ID,
          bot: channel.id !== eligible.channel.id,
        },
        webhookId: null,
        system: false,
        createdTimestamp: Date.now() - 3 * 60 * 60 * 1000,
        content: "An earlier art discussion.",
      } as Message,
    ]);

    await processor.processDueIdleNudges();
    if (blockedCount === MAX_SCANNED_CHANNELS) {
      expect(readMessages).toHaveBeenCalledTimes(MAX_SCANNED_CHANNELS);
      expect(modelModule.resolvePlannerModel).not.toHaveBeenCalled();
      expect(run).not.toHaveBeenCalled();
      setSystemTime(new Date(now.getTime() + 60_000));
      await processor.processDueIdleNudges();
    }

    expect(run).toHaveBeenCalledTimes(1);
    const [attempt] = run.mock.calls[0];
    expect(attempt.persona.persona_id).toBe(PARTNER_ID);
    expect(attempt.plannerChannels.map(({ channel }) => channel.id)).toEqual([eligible.channel.id]);
    expect(readMessages).toHaveBeenCalledTimes(blockedCount + 1);
    expect(readMessages.mock.calls.every(([, limit]) => limit === PLANNER_HISTORY_MESSAGES)).toBe(true);
  });

  it("skips the planner when Discord cannot supply channel history", async () => {
    const { processor, run, readMessages, channels } = fixture();
    readMessages.mockImplementation(fetchRecentMessages);
    for (const { channel } of channels) {
      Object.assign(channel, {
        messages: {
          fetch: async () => {
            throw new Error("Discord history unavailable");
          },
        },
      });
    }

    await processor.processDueIdleNudges();

    expect(run).not.toHaveBeenCalled();
    expect(modelModule.resolvePlannerModel).not.toHaveBeenCalled();
    expect(metricSampleRepository.recordSample).toHaveBeenCalledWith(
      "natural_nudge_idle",
      expect.objectContaining({ reason: "history_unavailable" }),
    );
  });

  it.each(["shutdown", "ownership loss"])("stops scanning when %s interrupts a history read", async (stop) => {
    const { processor, readMessages, run } = fixture();
    const controller = new AbortController();
    let ownsServer = true;
    readMessages.mockImplementationOnce(async () => {
      if (stop === "shutdown") controller.abort();
      else ownsServer = false;
      return [];
    });

    await processor.processDueIdleNudges({ signal: controller.signal, hasOwnership: () => ownsServer });

    expect(readMessages).toHaveBeenCalledTimes(1);
    expect(modelModule.resolvePlannerModel).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  it("re-reads a channel's replies after its idle nudge only until one is found", async () => {
    const now = new Date();
    setSystemTime(now);
    const { processor, run, openers } = fixture();
    openers.mockResolvedValue(
      new Map([[CHANNEL_IDS[0], { openerMessageDiscId: "1300000000000000101", answered: false }]]),
    );
    const replied = spyOn(channelsModule, "hasHumanReplyAfter").mockResolvedValue(true);
    spies.push(replied);
    await processor.processDueIdleNudges();
    await Bun.sleep(0);
    setSystemTime(new Date(now.getTime() + 4 * 60 * 60 * 1000));
    await processor.processDueIdleNudges();
    expect(run).toHaveBeenCalledTimes(2);
    expect(replied).toHaveBeenCalledTimes(1);
  });

  it("skips planner model resolution when every quiet channel still waits on its last idle nudge", async () => {
    const { processor, run, openers } = fixture();
    openers.mockResolvedValue(
      new Map(
        CHANNEL_IDS.map((id, index) => [id, { openerMessageDiscId: `130000000000000010${index}`, answered: false }]),
      ),
    );
    spies.push(spyOn(channelsModule, "hasHumanReplyAfter").mockResolvedValue(false));
    await processor.processDueIdleNudges();
    expect(run).not.toHaveBeenCalled();
    expect(modelModule.resolvePlannerModel).not.toHaveBeenCalled();
  });

  it("draws only categories with positive server weights", async () => {
    const { processor, config, run } = fixture("ping_user");
    config.category_weights = { ping_user: 0, revive_topic: 0, start_topic: 100, play_scene: 0 };
    await processor.processDueIdleNudges();
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0][0].candidates.every((candidate) => candidate.idleNudge.category === "start_topic")).toBe(
      true,
    );
  });

  it("sends nothing when every category has zero weight", async () => {
    const { processor, config, run } = fixture();
    config.category_weights = { ping_user: 0, revive_topic: 0, start_topic: 0, play_scene: 0 };
    await processor.processDueIdleNudges();
    expect(run).not.toHaveBeenCalled();
  });

  it("uses refreshed gate heat without reloading cached waking-hours meters", async () => {
    const { processor, config, run } = fixture();
    const gate = spyOn(configCache, "readNaturalNudgeGate").mockResolvedValue({
      serverId: SERVER_ID,
      config,
      channelIds: new Set(CHANNEL_IDS),
      heat: 2,
    });
    const jitter = spyOn(naturalNudgeRepository, "setIdleNudgeJitter").mockResolvedValue(undefined);
    const hours = spyOn(statRepository, "getServerActiveHourHistogram");
    spies.push(jitter);
    run.mockResolvedValue("fired");
    await processor.processDueIdleNudges();
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0][0].heat).toBe(2);
    await Bun.sleep(0);
    gate.mockResolvedValue({ serverId: SERVER_ID, config, channelIds: new Set(CHANNEL_IDS), heat: 3 });
    await processor.processDueIdleNudges();
    expect(run).toHaveBeenCalledTimes(2);
    expect(run.mock.calls[1][0].heat).toBe(3);
    expect(hours).toHaveBeenCalledTimes(1);
  });
});
