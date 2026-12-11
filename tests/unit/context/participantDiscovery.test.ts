import { describe, expect, it, spyOn } from "bun:test";
import { Status, type Client, type GatewayDispatchPayload } from "discord.js";
import forgetChangedParticipantMember from "@/events/raw/forgetParticipantMemberIdentity";
import { PrivacyLevel, type TomoriState, type UserRow } from "@/types/db/schema";
import {
  isEligibleContextReferenceUserV1,
  type ContextReferenceCandidate,
} from "@/utils/db/repositories/UserRepository";
import {
  createDiscordParticipantMemberDirectory,
  forgetParticipantMemberMiss,
} from "@/utils/text/participants/candidateSources";
import {
  buildParticipantDiscoveryPlan,
  discoverHistoricalSyntheticCandidates,
  discoverPersonaReferenceCandidates,
  discoverVisibleAuthorCandidates,
  parsePersonaId,
} from "@/utils/text/participants/discoveryPlan";
import { composeParticipantDiscoveryPlan } from "@/utils/text/participants/sources";
import { buildDiscordUserAliases } from "@/utils/text/participants/aliases";
import { createDiscordUserKey, serializeParticipantKey } from "@/utils/text/participants/identity";
import { resolveContextReferences } from "@/utils/text/contextReferences";
import type { SimplifiedMessageForContext } from "@/utils/text/context/types";
import { log } from "@/utils/misc/logger";

const ELIGIBLE_EVIDENCE = {
  hasServerActivity: true,
  hasPersonalMemories: false,
  hasPendingTasks: false,
};

const INELIGIBLE_EVIDENCE = {
  hasServerActivity: false,
  hasPersonalMemories: false,
  hasPendingTasks: false,
};

describe("persona participant key parsing", () => {
  it("accepts canonical and legacy numeric persona keys without accepting partial IDs", () => {
    expect(parsePersonaId("persona:9")).toBe(9);
    expect(parsePersonaId("9")).toBe(9);
    expect(parsePersonaId("persona:9-extra")).toBeNull();
    expect(parsePersonaId("persona:")).toBeNull();
    expect(parsePersonaId("-9")).toBeNull();
    expect(parsePersonaId("9007199254740992")).toBeNull();
  });
});

function userRow(discordId: string, nickname: string): UserRow {
  return {
    user_id: Number.parseInt(discordId, 10),
    user_disc_id: discordId,
    user_nickname: nickname,
    language_pref: "en-US",
    registration_locale: "en-US",
    privacy_level: PrivacyLevel.MINIMAL,
    personal_memories: [],
    physical_appearance_tags: [],
    char_ref_url: null,
    impersonation_prompt: null,
    shortterm_cache_crossserver_opt_in: false,
    personal_dtm: "follow",
    personal_deliberate_tool_mode: "follow",
    personal_server_fallback_enabled: true,
    natural_nudge_opt_out: false,
    timezone_offset: null,
    message_proxy_service: null,
    message_proxy_instance_id: null,
  };
}

function persona(personaId: number, nickname: string, triggerWords: string[]): TomoriState {
  return {
    persona_id: personaId,
    persona_nickname: nickname,
    trigger_words: triggerWords,
    persona_attributes: [],
    physical_appearance_tags: [],
  } as unknown as TomoriState;
}

function message(content: string, id = "history-1"): SimplifiedMessageForContext {
  return {
    id,
    authorId: "author",
    authorName: "Author",
    authorType: "user",
    content,
    imageAttachments: [],
    videoAttachments: [],
  };
}

function referenceMember(discordId: string, displayName: string, bot = false) {
  return {
    discordId,
    bot,
    displayName,
    nickname: displayName,
    globalName: displayName,
    username: `${displayName.toLowerCase()}_user`,
  };
}

describe("participant discovery plan", () => {
  it("rejects malformed or conflicting transport identities at the source boundary", async () => {
    const referencePlan = buildParticipantDiscoveryPlan({ candidates: [] });
    expect(() =>
      discoverVisibleAuthorCandidates({
        participantIds: ["999"],
        clientUserId: "999",
        syntheticUsers: new Map([["999", { displayName: "Impossible", type: "webhook" }]]),
      }),
    ).toThrow("cannot be both the active bot and a synthetic user");
    expect(() =>
      discoverVisibleAuthorCandidates({
        participantIds: ["broken"],
        syntheticUsers: new Map([["broken", { displayName: "Broken", type: "persona" }]]),
      }),
    ).toThrow("does not contain a valid persona ID");
    await expect(
      composeParticipantDiscoveryPlan({
        visibleInput: {
          participantIds: [],
          syntheticUsers: new Map([["same", { displayName: "Webhook", type: "webhook" }]]),
          matrixUsers: new Map([["same", "Matrix"]]),
        },
        personas: [],
        referencePlan,
      }),
    ).rejects.toThrow("cannot be both a synthetic webhook and a Matrix user");
  });

  it("keys a stable proxy identity as a Discord-shaped user even when a webhook entry exists", () => {
    const messageProxyUserId = "pk:11111111-2222-4333-8444-555555555555";
    const syntheticUsers = new Map([[messageProxyUserId, { displayName: "Hiro", type: "webhook" as const }]]);

    const visible = discoverVisibleAuthorCandidates({ participantIds: [messageProxyUserId], syntheticUsers });
    expect(visible).toHaveLength(1);
    expect(visible[0]?.key).toEqual(createDiscordUserKey(messageProxyUserId));

    expect(discoverHistoricalSyntheticCandidates(syntheticUsers)).toHaveLength(0);
  });

  it("is pure, merges multiple reasons, and retains active-turn-independent aliases and evidence", async () => {
    const ren = persona(2, "Ren", ["lilya", "ren"]);
    const referencePlan = buildParticipantDiscoveryPlan({
      candidates: [
        {
          key: createDiscordUserKey("200"),
          reasons: new Set(["real_mention", "unique_text_alias"]),
          aliases: buildDiscordUserAliases({
            owner: createDiscordUserKey("200"),
            userRow: { user_nickname: "Bob" },
            identity: { displayName: "Bob", nickname: null, globalName: "Bob", username: "bob" },
            exposeSavedNickname: false,
          }),
          capabilities: new Set(["mentionable"]),
          sourceDisplayName: "Bob",
          evidenceSources: ["real_mention", "unique_text_alias"],
        },
        ...discoverPersonaReferenceCandidates(
          [ren],
          new Map([[2, new Set(["historical_persona", "co_responder", "persona_trigger_reference"] as const)]]),
        ),
      ],
    });

    const { plan } = await composeParticipantDiscoveryPlan({
      visibleInput: {
        participantIds: ["100", "999", "persona:2"],
        clientUserId: "999",
        activePersonaId: 1,
        activePersonaIsAlter: false,
        syntheticUsers: new Map([["persona:2", { displayName: "Ren", type: "persona" }]]),
        matrixUsers: new Map([["@mika:example.org", "Mika Matrix"]]),
      },
      personas: [persona(1, "Tomori", ["tomori"]), ren],
      referencePlan,
    });

    expect(plan.seeds.map((seed) => serializeParticipantKey(seed.key))).toEqual([
      "discord_user:100",
      "bot:999",
      "persona:2",
      "discord_user:200",
      "matrix_user:@mika:example.org",
    ]);
    const renSeed = plan.seeds.find((seed) => serializeParticipantKey(seed.key) === "persona:2");
    expect(renSeed?.reasons).toEqual(new Set(["historical_persona", "co_responder", "persona_trigger_reference"]));
    expect(renSeed?.aliases.some((alias) => alias.source === "persona_trigger" && alias.value === "lilya")).toBe(true);
    expect(
      plan.evidence
        .filter((item) => serializeParticipantKey(item.key) === "discord_user:200")
        .map((item) => item.source),
    ).toEqual(["real_mention", "unique_text_alias"]);
  });

  it("produces equivalent live and snapshot plans from equivalent sanitized sources", async () => {
    const personas = [persona(1, "Tomori", ["tomori"]), persona(2, "Ren", ["ren"])];
    const referencePlan = buildParticipantDiscoveryPlan({ candidates: [] });
    const input = {
      participantIds: ["100", "999"],
      clientUserId: "999",
      activePersonaId: 1,
      activePersonaIsAlter: false,
      syntheticUsers: new Map<string, { displayName: string; type: "persona" | "webhook" }>(),
      matrixUsers: new Map([["@mika:example.org", "Mika Matrix"]]),
    };
    const normalize = (plan: Awaited<ReturnType<typeof composeParticipantDiscoveryPlan>>["plan"]) => ({
      seeds: plan.seeds.map((seed) => ({
        key: serializeParticipantKey(seed.key),
        reasons: [...seed.reasons],
        aliases: seed.aliases.map((alias) => [alias.source, alias.normalized]),
        firstSeenOrder: seed.firstSeenOrder,
      })),
      evidence: plan.evidence.map((item) => [serializeParticipantKey(item.key), item.source, item.firstSeenOrder]),
    });

    const livePlan = (await composeParticipantDiscoveryPlan({ visibleInput: input, personas, referencePlan })).plan;
    const snapshotPlan = (
      await composeParticipantDiscoveryPlan({
        visibleInput: {
          ...input,
          participantIds: [...input.participantIds],
          syntheticUsers: new Map(input.syntheticUsers),
          matrixUsers: new Map(input.matrixUsers),
        },
        personas: [...personas],
        referencePlan,
      })
    ).plan;
    expect(normalize(snapshotPlan)).toEqual(normalize(livePlan));
  });
});

describe("participant candidate sources", () => {
  it("resolves uncached members through gateway batches of 100 without REST or a full member-list fetch", async () => {
    const guildId = "member-batch-guild";
    const gatewayBatches: string[][] = [];
    let restFetches = 0;
    let fullFetches = 0;
    const cachedMember = {
      id: "100",
      displayName: "Cached",
      nickname: "Cached",
      user: { bot: false, globalName: "Cached", username: "cached" },
    };
    const uncachedMember = {
      id: "200",
      displayName: "Uncached",
      nickname: null,
      user: { bot: false, globalName: "Uncached", username: "uncached" },
    };
    const absentIds = Array.from({ length: 149 }, (_, index) => `absent-${index}`);
    const guild = {
      shard: { status: Status.Ready },
      members: {
        cache: new Map([["100", cachedMember]]),
        fetch: async (target?: string | { user: string[] }) => {
          if (target === undefined) {
            fullFetches += 1;
            return null;
          }
          if (typeof target === "string") {
            restFetches += 1;
            return null;
          }
          gatewayBatches.push(target.user);
          return new Map(target.user.filter((id) => id === "200").map((id) => [id, uncachedMember] as const));
        },
      },
    };
    const client = { guilds: { cache: new Map([[guildId, guild]]) } } as unknown as Client;
    const directory = createDiscordParticipantMemberDirectory(client, guildId);

    const resolved = await directory?.resolveMembers(["100", "200", ...absentIds]);

    expect(directory?.cachedMemberIds()).toEqual(["100"]);
    expect(resolved?.get("100")).toMatchObject({ discordId: "100", displayName: "Cached" });
    expect(resolved?.get("200")).toMatchObject({ discordId: "200", displayName: "Uncached" });
    expect(absentIds.filter((id) => resolved?.get(id) !== null)).toEqual([]);
    expect(gatewayBatches.map((batch) => batch.length)).toEqual([100, 50]);
    expect(restFetches).toBe(0);
    expect(fullFetches).toBe(0);
    expect(directory?.isKnownNonMember("absent-0")).toBe(true);
    expect(directory?.isKnownNonMember("200")).toBe(false);
  });

  it("keeps one gateway batch in flight so serial replies cannot push later batches past the timeout", async () => {
    const guildId = "member-serial-guild";
    let inFlight = 0;
    let maxInFlight = 0;
    const guild = {
      shard: { status: Status.Ready },
      members: {
        cache: new Map(),
        fetch: async () => {
          inFlight += 1;
          maxInFlight = Math.max(maxInFlight, inFlight);
          await Promise.resolve();
          inFlight -= 1;
          return new Map();
        },
      },
    };
    const client = { guilds: { cache: new Map([[guildId, guild]]) } } as unknown as Client;
    const directory = createDiscordParticipantMemberDirectory(client, guildId);

    await directory?.resolveMembers(Array.from({ length: 250 }, (_, index) => `serial-${index}`));

    expect(maxInFlight).toBe(1);
  });

  it("stops re-fetching users a gateway lookup reports absent until they rejoin", async () => {
    const guildId = "member-miss-guild";
    const lookups = new Map<string, number>();
    const presentMember = {
      id: "present",
      displayName: "Present",
      nickname: null,
      user: { bot: false, globalName: null, username: "present" },
    };
    const guild = {
      shard: { status: Status.Ready },
      members: {
        cache: new Map(),
        fetch: async ({ user }: { user: string[] }) => {
          for (const id of user) lookups.set(id, (lookups.get(id) ?? 0) + 1);
          return new Map(user.filter((id) => id === "present").map((id) => [id, presentMember] as const));
        },
      },
    };
    const client = { guilds: { cache: new Map([[guildId, guild]]) } } as unknown as Client;
    const resolveTurn = () =>
      resolveContextReferences({
        client,
        guildId,
        simplifiedMessageHistory: [message("Departed and Present were here.", "visible")],
        personas: [],
        existingParticipantIds: new Set(),
        candidateSource: {
          loadCandidates: async () => [
            { userRow: userRow("departed", "Departed"), evidence: ELIGIBLE_EVIDENCE },
            { userRow: userRow("present", "Present"), evidence: ELIGIBLE_EVIDENCE },
          ],
        },
        messageProxyIdentitySource: { loadIdentities: async () => [] },
      });

    await resolveTurn();
    await resolveTurn();
    expect(Object.fromEntries(lookups)).toEqual({ departed: 1, present: 1 });

    forgetParticipantMemberMiss(guildId, "departed");
    await resolveTurn();
    expect(Object.fromEntries(lookups)).toEqual({ departed: 2, present: 1 });
  });

  it("falls back to REST when a gateway lookup fails and remembers only Unknown Member answers", async () => {
    const guildId = "member-fallback-guild";
    const restCalls = new Map<string, number>();
    const guild = {
      shard: { status: Status.Ready },
      members: {
        cache: new Map(),
        fetch: async (target: string | { user: string[] }) => {
          if (typeof target !== "string") throw new Error("GuildMembersTimeout");
          restCalls.set(target, (restCalls.get(target) ?? 0) + 1);
          throw target === "departed" ? { code: 10007 } : { code: 0, status: 503 };
        },
      },
    };
    const client = { guilds: { cache: new Map([[guildId, guild]]) } } as unknown as Client;
    const directory = createDiscordParticipantMemberDirectory(client, guildId);
    const warn = spyOn(log, "warn").mockImplementation(() => {});
    try {
      expect(await directory?.resolveMembers(["departed", "flaky"])).toEqual(
        new Map([
          ["departed", null],
          ["flaky", null],
        ]),
      );
      expect(Object.fromEntries(restCalls)).toEqual({ departed: 1, flaky: 1 });
      expect(directory?.isKnownNonMember("departed")).toBe(true);
      expect(directory?.isKnownNonMember("flaky")).toBe(false);
    } finally {
      warn.mockRestore();
    }
  });

  it("uses REST without a gateway request while the shard is resuming", async () => {
    const guildId = "member-resume-guild";
    const requests: (string | string[])[] = [];
    const member = {
      id: "200",
      displayName: "Resumed",
      nickname: null,
      user: { bot: false, globalName: null, username: "resumed" },
    };
    const guild = {
      shard: { status: Status.Resuming },
      members: {
        cache: new Map(),
        fetch: async (target: string | { user: string[] }) => {
          requests.push(typeof target === "string" ? target : target.user);
          return member;
        },
      },
    };
    const client = { guilds: { cache: new Map([[guildId, guild]]) } } as unknown as Client;
    const directory = createDiscordParticipantMemberDirectory(client, guildId);

    const resolved = await directory?.resolveMembers(["200"]);

    expect(resolved?.get("200")).toMatchObject({ discordId: "200", displayName: "Resumed" });
    expect(requests).toEqual(["200"]);
  });

  it("keeps members cached at lookup start when the member sweep evicts them mid-batch", async () => {
    const guildId = "member-sweep-guild";
    const cachedMember = {
      id: "100",
      displayName: "Cached",
      nickname: null,
      user: { bot: false, globalName: null, username: "cached" },
    };
    const cache = new Map([["100", cachedMember]]);
    const guild = {
      shard: { status: Status.Ready },
      members: {
        cache,
        fetch: async () => {
          cache.clear();
          return new Map();
        },
      },
    };
    const client = { guilds: { cache: new Map([[guildId, guild]]) } } as unknown as Client;
    const directory = createDiscordParticipantMemberDirectory(client, guildId);

    const resolved = await directory?.resolveMembers(["100", "200"]);

    expect(resolved?.get("100")).toMatchObject({ discordId: "100", displayName: "Cached" });
    expect(resolved?.get("200")).toBeNull();
  });

  it("answers swept members from the identity memo until a member packet or the TTL clears them", async () => {
    const guildId = "member-identity-guild";
    const member = (id: string, displayName: string) => ({
      id,
      displayName,
      nickname: null,
      user: { bot: false, globalName: null, username: `${id}_user` },
    });
    const cache = new Map([["cached", member("cached", "Cached")]]);
    const gatewayBatches: string[][] = [];
    const guild = {
      shard: { status: Status.Ready },
      members: {
        cache,
        fetch: async ({ user }: { user: string[] }) => {
          gatewayBatches.push(user);
          return new Map(user.map((id) => [id, member(id, `Fetched ${id}`)] as const));
        },
      },
    };
    const client = { guilds: { cache: new Map([[guildId, guild]]) } } as unknown as Client;
    const directory = createDiscordParticipantMemberDirectory(client, guildId);
    const ids = ["cached", "fetched"];
    const memberPacket = (t: "GUILD_MEMBER_REMOVE" | "GUILD_MEMBER_UPDATE", id: string) =>
      ({ t, d: { guild_id: guildId, user: { id } } }) as unknown as GatewayDispatchPayload;
    const dayLater = Date.now() + 24 * 60 * 60 * 1000 + 1;
    const clock = spyOn(Date, "now");
    try {
      await directory?.resolveMembers(ids);
      cache.clear();
      const swept = await directory?.resolveMembers(ids);
      expect(gatewayBatches).toEqual([["fetched"]]);
      expect(swept?.get("cached")).toMatchObject({ discordId: "cached", displayName: "Cached" });
      expect(ids.every((id) => directory?.isKnownMember(id))).toBe(true);

      await forgetChangedParticipantMember(client, memberPacket("GUILD_MEMBER_REMOVE", "cached"));
      await forgetChangedParticipantMember(client, memberPacket("GUILD_MEMBER_UPDATE", "fetched"));
      await directory?.resolveMembers(ids);
      expect(gatewayBatches).toEqual([["fetched"], ids]);

      clock.mockReturnValue(dayLater);
      await directory?.resolveMembers(ids);
      expect(gatewayBatches).toEqual([["fetched"], ids, ids]);
    } finally {
      clock.mockRestore();
    }
  });

  it("forgets a guild's remembered members and absences when the bot loses the guild", async () => {
    const lookups: string[][] = [];
    const directoryFor = (guildId: string) => {
      const guild = {
        shard: { status: Status.Ready },
        members: {
          cache: new Map(),
          fetch: async ({ user }: { user: string[] }) => {
            lookups.push(user);
            return new Map(
              user
                .filter((id) => id === "stayed")
                .map(
                  (id) =>
                    [
                      id,
                      {
                        id,
                        displayName: "Stayed",
                        nickname: null,
                        user: { bot: false, globalName: null, username: id },
                      },
                    ] as const,
                ),
            );
          },
        },
      };
      const client = { guilds: { cache: new Map([[guildId, guild]]) } } as unknown as Client;
      return createDiscordParticipantMemberDirectory(client, guildId);
    };
    const lost = directoryFor("member-delete-guild");
    const sibling = directoryFor("member-delete-guild2");
    await lost?.resolveMembers(["stayed", "left"]);
    await sibling?.resolveMembers(["stayed"]);

    await forgetChangedParticipantMember(
      {} as Client,
      {
        t: "GUILD_DELETE",
        d: { id: "member-delete-guild", unavailable: false },
      } as unknown as GatewayDispatchPayload,
    );

    expect(lost?.isKnownMember("stayed")).toBe(false);
    expect(lost?.isKnownNonMember("left")).toBe(false);
    expect(sibling?.isKnownMember("stayed")).toBe(true);
    expect(lookups).toEqual([["stayed", "left"], ["stayed"]]);
  });

  it("does not let a presence-only partial member replace or stand in for a remembered identity", async () => {
    const guildId = "member-partial-guild";
    const complete = {
      id: "nicked",
      displayName: "Server Nick",
      nickname: "Server Nick" as string | null,
      partial: false,
      user: { bot: false, globalName: "Global", username: "nicked_user" },
    };
    const partial = { ...complete, displayName: "Global", nickname: null, partial: true };
    const cache = new Map([["nicked", complete]]);
    const gatewayBatches: string[][] = [];
    const guild = {
      shard: { status: Status.Ready },
      members: {
        cache,
        fetch: async ({ user }: { user: string[] }) => {
          gatewayBatches.push(user);
          return new Map(user.map((id) => [id, { ...complete, id }] as const));
        },
      },
    };
    const client = { guilds: { cache: new Map([[guildId, guild]]) } } as unknown as Client;
    const directory = createDiscordParticipantMemberDirectory(client, guildId);

    await directory?.resolveMembers(["nicked"]);
    cache.set("nicked", partial);
    cache.set("stranger", { ...partial, id: "stranger" });
    const resolved = await directory?.resolveMembers(["nicked", "stranger"]);

    expect(resolved?.get("nicked")).toMatchObject({ nickname: "Server Nick", displayName: "Server Nick" });
    expect(gatewayBatches).toEqual([["stranger"]]);
  });

  it("clears a remembered absence once the member is seen, even without a guildMemberAdd event", async () => {
    const guildId = "member-rejoin-guild";
    const cache = new Map<string, unknown>();
    const guild = { shard: { status: Status.Ready }, members: { cache, fetch: async () => new Map() } };
    const client = { guilds: { cache: new Map([[guildId, guild]]) } } as unknown as Client;
    const directory = createDiscordParticipantMemberDirectory(client, guildId);

    await directory?.resolveMembers(["rejoined"]);
    expect(directory?.isKnownNonMember("rejoined")).toBe(true);
    cache.set("rejoined", {
      id: "rejoined",
      displayName: "Rejoined",
      nickname: null,
      user: { bot: false, globalName: null, username: "rejoined" },
    });
    await directory?.resolveMembers(["rejoined"]);
    cache.clear();

    expect(directory?.isKnownNonMember("rejoined")).toBe(false);
    expect((await directory?.resolveMembers(["rejoined"]))?.get("rejoined")).toMatchObject({ discordId: "rejoined" });
  });

  it("scopes proxy identities to hosts resolved outside the member cache", async () => {
    const hostQueries: string[][] = [];
    await resolveContextReferences({
      client: {} as Client,
      guildId: "proxy-host-guild",
      simplifiedMessageHistory: [message("Mirri said hello.")],
      personas: [],
      existingParticipantIds: new Set(),
      candidateSource: {
        loadCandidates: async () => [{ userRow: userRow("host", "Host"), evidence: ELIGIBLE_EVIDENCE }],
      },
      memberDirectory: {
        cachedMemberIds: () => [],
        isKnownMember: () => true,
        isKnownNonMember: () => false,
        resolveMembers: async (discordIds) =>
          new Map(discordIds.map((discordId) => [discordId, referenceMember(discordId, "Host")])),
      },
      messageProxyIdentitySource: {
        loadIdentities: async ({ hostUserDiscIds }) => {
          hostQueries.push([...hostUserDiscIds]);
          return [];
        },
      },
    });

    expect(hostQueries).toEqual([["host"]]);
  });

  it("returns aggregate rejection reasons while deduplicating membership verification", async () => {
    const candidates: ContextReferenceCandidate[] = [
      { userRow: userRow("100", "Alice"), evidence: ELIGIBLE_EVIDENCE },
      { userRow: userRow("100", "Alice"), evidence: ELIGIBLE_EVIDENCE },
      { userRow: userRow("200", "Bot"), evidence: ELIGIBLE_EVIDENCE },
      { userRow: userRow("300", "Absent"), evidence: ELIGIBLE_EVIDENCE },
      { userRow: userRow("400", "Default"), evidence: INELIGIBLE_EVIDENCE },
      { userRow: userRow("500", "Apple"), evidence: ELIGIBLE_EVIDENCE },
      { userRow: userRow("600", "apple"), evidence: ELIGIBLE_EVIDENCE },
      { userRow: userRow("700", "Bob"), evidence: ELIGIBLE_EVIDENCE },
    ];
    let candidateQueries = 0;
    const memberLookups = new Map<string, number>();
    const members = new Map([
      ["100", referenceMember("100", "Alice")],
      ["200", referenceMember("200", "Bot", true)],
      ["500", referenceMember("500", "Apple")],
      ["600", referenceMember("600", "apple")],
      ["700", referenceMember("700", "Bob")],
    ]);
    const resolved = await resolveContextReferences({
      client: {} as Client,
      guildId: "guild",
      simplifiedMessageHistory: [
        message("Alice and Apple should ask Bob <@700>.", "visible"),
        message("Blocked user Apple is excluded.", "synthetic-user-block-hidden"),
      ],
      personas: [],
      existingParticipantIds: new Set(["100"]),
      candidateSource: {
        loadCandidates: async () => {
          candidateQueries += 1;
          return candidates;
        },
      },
      memberDirectory: {
        cachedMemberIds: () => ["100", "200", "300", "400", "500", "600", "700"],
        isKnownMember: () => false,
        isKnownNonMember: () => false,
        resolveMembers: async (discordIds) => {
          for (const discordId of discordIds) memberLookups.set(discordId, (memberLookups.get(discordId) ?? 0) + 1);
          return new Map(discordIds.map((discordId) => [discordId, members.get(discordId) ?? null]));
        },
      },
    });

    expect(resolved.referencedUserIds).toEqual(new Set(["700"]));
    expect(resolved.referencedUserReasons.get("700")).toEqual(new Set(["unique_text_alias", "real_mention"]));
    expect(new Map(resolved.discoveryPlan.rejections.map((rejection) => [rejection.reason, rejection.count]))).toEqual(
      new Map([
        ["blocked_source", 1],
        ["ineligible_state", 1],
        ["bot", 1],
        ["non_member", 1],
        ["ambiguous_alias", 1],
        ["existing_participant", 1],
      ]),
    );
    expect(candidateQueries).toBe(1);
    expect(memberLookups.get("100")).toBe(1);
    expect(memberLookups.has("400")).toBe(false);
  });

  it("reports a missing guild without consulting a candidate source", async () => {
    let candidateQueries = 0;
    const resolved = await resolveContextReferences({
      client: {} as Client,
      guildId: "missing",
      simplifiedMessageHistory: [message("Ask Alice.")],
      personas: [],
      existingParticipantIds: new Set(),
      candidateSource: {
        loadCandidates: async () => {
          candidateQueries += 1;
          return [];
        },
      },
      memberDirectory: null,
    });

    expect(resolved.discoveryPlan.rejections).toEqual([{ reason: "missing_guild", count: 1 }]);
    expect(candidateQueries).toBe(0);
  });
});

describe("context reference eligibility policy v1", () => {
  it("rejects default-only rows and accepts rows with activity evidence", () => {
    expect(isEligibleContextReferenceUserV1(userRow("100", "Default"), INELIGIBLE_EVIDENCE)).toBe(false);
    expect(isEligibleContextReferenceUserV1(userRow("100", "Active"), ELIGIBLE_EVIDENCE)).toBe(true);
  });
});
