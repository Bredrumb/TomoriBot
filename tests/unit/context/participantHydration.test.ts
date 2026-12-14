import type { RecallCandidate } from "@/utils/text/context/memoryRecall";
import { describe, expect, it, mock, spyOn } from "bun:test";
import { Collection, type Client, type GuildMember, type User } from "discord.js";
import {
  PrivacyLevel,
  type AssembledServerConfig,
  type LlmRow,
  type PersonalMemoryRow,
  type ReminderRow,
  type TomoriState,
  type UserRow,
} from "@/types/db/schema";
import type { RequestSnapshot } from "@/types/misc/context";
import type { MessageProxyIdentityContext } from "@/utils/messageProxy/types";
import { getProxyServicePresentation } from "@/utils/messageProxy/registry";
import type { MessageProxyConversationUser } from "@/utils/text/context/types";
import {
  createParticipantExposurePolicy,
  hydrateParticipantProfiles,
  type ActivePersonaScope,
  type ParticipantHydrationDependencies,
  type ParticipantHydrationParams,
} from "@/utils/text/participants/hydration";
import { aliasesForPurpose } from "@/utils/text/participants/aliases";
import { createBotKey, createDiscordUserKey, type ParticipantSeed } from "@/utils/text/participants/identity";
import { renderParticipantPrompt } from "@/utils/text/participants/renderer";
import type { PersonaNamingConfig } from "@/types/personaNaming";

import { getCachedUserRow, clearUserCache } from "@/utils/cache/userCache";
import { userRepository } from "@/utils/db/repositories/UserRepository";
import * as dbClient from "@/utils/db/client";
import { createLlmRow, createUserRow as createSharedUserRow } from "../../helpers/fixtures";
import { convertMentions } from "@/utils/text/context/mentionNormalizer";

const GUILD_ID = "100000000000000001";
const CHANNEL_ID = "200000000000000001";
const BOT_ID = "300000000000000001";
const USER_ID = "400000000000000001";

interface ReminderRead {
  discordId: string;
  personaId?: number;
  includeUnassignedForMainPersona?: boolean;
}

interface HydrationFixture {
  params: ParticipantHydrationParams;
  dependencies: ParticipantHydrationDependencies;
  reminderReads: ReminderRead[];
  memoryLineages: number[];
  privacyReads: string[];
  blacklistReads: string[];
  presenceMembers: Array<GuildMember | undefined>;
  memberLoads: string[];
  fallbackUserLoads: string[];
  presenceLoads: string[];
}

function createUserRow(overrides: Partial<UserRow> = {}): UserRow {
  return {
    user_id: 41,
    user_disc_id: USER_ID,
    user_nickname: "Alice Saved",
    language_pref: "en-US",
    registration_locale: "en-US",
    privacy_level: PrivacyLevel.MINIMAL,
    personal_memories: [],
    physical_appearance_tags: ["auburn hair", "green eyes"],
    message_proxy_service: null,
    message_proxy_instance_id: null,
    char_ref_url: null,
    impersonation_prompt: null,
    shortterm_cache_crossserver_opt_in: false,
    personal_dtm: "follow",
    personal_deliberate_tool_mode: "follow",
    personal_server_fallback_enabled: true,
    natural_nudge_opt_out: false,
    timezone_offset: 8,
    ...overrides,
  };
}

function createMember(): GuildMember {
  const roles = new Collection<string, { id: string; name: string; position: number }>();
  roles.set(GUILD_ID, { id: GUILD_ID, name: "@everyone", position: 0 });
  roles.set("600000000000000001", {
    id: "600000000000000001",
    name: "Archivist",
    position: 2,
  });
  return {
    id: USER_ID,
    displayName: "Alice Guild",
    nickname: "Alice Guild",
    roles: { cache: roles },
    user: {
      id: USER_ID,
      bot: false,
      globalName: "Alice Global",
      username: "alice_username",
    },
  } as unknown as GuildMember;
}

function createReminder(id: number, selfReminder: boolean): ReminderRow {
  return {
    reminder_id: id,
    server_id: 1,
    channel_disc_id: CHANNEL_ID,
    user_discord_id: selfReminder ? BOT_ID : USER_ID,
    user_nickname: selfReminder ? "Tomori" : "Alice",
    reminder_purpose: selfReminder ? "Review field notes" : "Bring the atlas",
    reminder_time: new Date("2026-08-02T01:00:00.000Z"),
    repetition_interval_hours: null,
    self_reminder: selfReminder,
    delivery_retry_count: 0,
    failed_occurrence_count: 0,
    created_by_user_id: 41,
    persona_id: 7,
  };
}

function createHumanSeed(): ParticipantSeed {
  return {
    key: createDiscordUserKey(USER_ID),
    reasons: new Set(["visible_author"]),
    aliases: [],
    capabilities: new Set(["mentionable"]),
    firstSeenOrder: 0,
  };
}

function createBotSeed(): ParticipantSeed {
  return {
    key: createBotKey(BOT_ID),
    reasons: new Set(["active_identity"]),
    aliases: [],
    capabilities: new Set(),
    firstSeenOrder: 1,
  };
}

function createFixture(
  options: {
    scope?: Partial<ActivePersonaScope>;
    userRow?: UserRow | null;
    member?: GuildMember | null;
    fallbackUser?: User | null;
    participantSeeds?: ParticipantSeed[];
    snapshot?: RequestSnapshot;
    messageProxyContext?: MessageProxyIdentityContext | null;
    messageProxyUsers?: ReadonlyMap<string, MessageProxyConversationUser>;
    privacyByDiscordId?: Record<string, PrivacyLevel>;
    blacklistedDiscordIds?: readonly string[];
    namingConfig?: PersonaNamingConfig;
    config?: Partial<AssembledServerConfig>;
    llm?: Partial<LlmRow>;
  } = {},
): HydrationFixture {
  const userRow = options.userRow === undefined ? createUserRow() : options.userRow;
  const member = options.member === undefined ? createMember() : options.member;
  const reminderReads: ReminderRead[] = [];
  const memoryLineages: number[] = [];
  const privacyReads: string[] = [];
  const blacklistReads: string[] = [];
  const presenceMembers: Array<GuildMember | undefined> = [];
  const memberLoads: string[] = [];
  const fallbackUserLoads: string[] = [];
  const presenceLoads: string[] = [];
  const guild = {
    id: GUILD_ID,
    preferredLocale: "en-US",
    members: { cache: new Collection<string, GuildMember>() },
  };
  const client = {
    user: { id: BOT_ID },
    guilds: { cache: new Map([[GUILD_ID, guild]]) },
    users: { cache: new Collection<string, User>(), fetch: async () => options.fallbackUser ?? null },
    options: { intents: { has: () => true } },
  } as unknown as Client;
  const activePersonaScope: ActivePersonaScope = {
    personaId: 7,
    lineageId: 70,
    isMainPersona: true,
    isUserImpersonation: false,
    ...options.scope,
  };
  const config = {
    personal_memories_enabled: true,
    channel_memory_enabled: true,
    task_management_enabled: true,
    timezone_offset: 8,
    ...options.config,
  } as AssembledServerConfig;
  const params: ParticipantHydrationParams = {
    client,
    guildId: GUILD_ID,
    channelName: "general",
    botName: "Tomori",
    participantSeeds: options.participantSeeds ?? [createHumanSeed(), createBotSeed()],
    activePersonaScope,
    tomoriState: {
      persona_id: activePersonaScope.personaId,
      persona_lineage_id: activePersonaScope.lineageId,
      is_alter: !activePersonaScope.isMainPersona,
      physical_appearance_tags: ["black hair"],
      naming_config: options.namingConfig,
      llm: createLlmRow(options.llm),
    } as unknown as TomoriState,
    tomoriConfig: config,
    isDMChannel: false,
    impersonatedIdentityName: null,
    toolPromptMacroResolver: { expand: async (text) => text },
    conversationCorpus: "maps",
    snapshot: options.snapshot,
    convertMentions: async (text) => text,
    ...(options.messageProxyUsers && { messageProxyUsers: options.messageProxyUsers }),
  };
  const dependencies: ParticipantHydrationDependencies = {
    isMessageProxyIdentity: (discordId) => discordId.startsWith("pk:"),
    getMessageProxyPresentation: getProxyServicePresentation,
    loadUserRow: async () => userRow,
    registerUser: async () => null,
    isBlacklisted: async (_guildId, discordId) => {
      blacklistReads.push(discordId);
      return options.blacklistedDiscordIds?.includes(discordId) ?? false;
    },
    getPrivacyLevel: async (discordId) => {
      privacyReads.push(discordId);
      return options.privacyByDiscordId?.[discordId] ?? userRow?.privacy_level ?? PrivacyLevel.MINIMAL;
    },
    loadPersonalMemories: async (userId, lineageId) => {
      memoryLineages.push(lineageId);
      return [
        {
          personal_memory_id: lineageId,
          decay_days: 0,
          decay_counted_on: null,
          reinforced_on: null,
          manually_written: false,
          user_id: userId,
          persona_lineage_id: lineageId,
          content: `Lineage ${lineageId} remembers maps.`,
          tags: ["#general", "maps"],
        } satisfies PersonalMemoryRow,
      ];
    },
    loadReminders: async (discordId, _guildId, personaId, includeUnassignedForMainPersona) => {
      reminderReads.push({ discordId, personaId, includeUnassignedForMainPersona });
      return discordId === BOT_ID ? [createReminder(93, true)] : [createReminder(92, false)];
    },
    loadMember: async (_client, _guildId, discordId) => {
      memberLoads.push(discordId);
      return member;
    },
    loadFallbackUser: async (_client, discordId) => {
      fallbackUserLoads.push(discordId);
      return options.fallbackUser ?? null;
    },
    loadPresence: async (_client, discordId, _guildId, preloadedMember) => {
      presenceLoads.push(discordId);
      presenceMembers.push(preloadedMember);
      return "Online";
    },
    loadMessageProxyIdentityContext: async () => options.messageProxyContext ?? null,
    loadNamingPreferences: async () => new Map(),
  };
  return {
    params,
    dependencies,
    reminderReads,
    memoryLineages,
    privacyReads,
    blacklistReads,
    presenceMembers,
    memberLoads,
    fallbackUserLoads,
    presenceLoads,
  };
}

describe("participant exposure policy", () => {
  const impersonationStates = ["none", "target", "other"] as const;

  for (const privacyLevel of [PrivacyLevel.MINIMAL, PrivacyLevel.PARTIAL, PrivacyLevel.FULL]) {
    for (const personalizationEnabled of [false, true]) {
      for (const blacklisted of [false, true]) {
        for (const hasServerNickname of [false, true]) {
          for (const impersonationState of impersonationStates) {
            it(`covers privacy=${privacyLevel}, personalization=${personalizationEnabled}, blacklist=${blacklisted}, nickname=${hasServerNickname}, impersonation=${impersonationState}`, () => {
              const isUserImpersonation = impersonationState !== "none";
              const isImpersonatedUser = impersonationState === "target";
              const policy = createParticipantExposurePolicy({
                privacyLevel,
                blacklisted,
                personalizationEnabled,
                hasServerNickname,
                isUserImpersonation,
                isImpersonatedUser,
              });
              const personalized = personalizationEnabled && !blacklisted;
              const canUseSavedNickname = personalized;

              expect(policy).toEqual({
                canUseSavedNickname,
                exposeSavedNicknameAlias: personalized && (!hasServerNickname || canUseSavedNickname),
                exposePresence: privacyLevel === PrivacyLevel.MINIMAL,
                exposeRoles: privacyLevel === PrivacyLevel.MINIMAL,
                exposePhysicalAppearance: !isUserImpersonation,
                exposeTimezone: !isUserImpersonation,
                exposeIdentity: personalized && privacyLevel === PrivacyLevel.MINIMAL,
                exposePersonalMemories:
                  (!isUserImpersonation || isImpersonatedUser) && personalized && privacyLevel === PrivacyLevel.MINIMAL,
              });
            });
          }
        }
      }
    }
  }
});

describe("participant hydration", () => {
  it("loads personal memories from the required active-persona lineage", async () => {
    const main = createFixture({ scope: { lineageId: 70 } });
    const alter = createFixture({ scope: { personaId: 8, lineageId: 80, isMainPersona: false } });

    const mainResult = await hydrateParticipantProfiles(main.params, main.dependencies);
    const alterResult = await hydrateParticipantProfiles(alter.params, alter.dependencies);
    const mainMemory = mainResult.profiles[0]?.fields.find((candidate) => candidate.kind === "personal_memories");
    const alterMemory = alterResult.profiles[0]?.fields.find((candidate) => candidate.kind === "personal_memories");

    expect(main.memoryLineages).toEqual([70]);
    expect(alter.memoryLineages).toEqual([80]);
    expect(mainMemory?.lines.join("\n")).toContain("Lineage 70 remembers maps.");
    expect(alterMemory?.lines.join("\n")).toContain("Lineage 80 remembers maps.");
  });

  it("keeps main and alter human reminder filters exact", async () => {
    const main = createFixture();
    const alter = createFixture({ scope: { personaId: 8, lineageId: 80, isMainPersona: false } });

    await hydrateParticipantProfiles(main.params, main.dependencies);
    await hydrateParticipantProfiles(alter.params, alter.dependencies);

    expect(main.reminderReads[0]).toEqual({
      discordId: USER_ID,
      personaId: 7,
      includeUnassignedForMainPersona: true,
    });
    expect(alter.reminderReads[0]).toEqual({
      discordId: USER_ID,
      personaId: 8,
      includeUnassignedForMainPersona: false,
    });
  });

  it("loads persona self-tasks without human participants and suppresses them for impersonation", async () => {
    const normal = createFixture({ participantSeeds: [createBotSeed()] });
    const impersonated = createFixture({
      participantSeeds: [createBotSeed()],
      scope: { isUserImpersonation: true, impersonatedUserId: USER_ID },
    });

    const normalResult = await hydrateParticipantProfiles(normal.params, normal.dependencies);
    const impersonatedResult = await hydrateParticipantProfiles(impersonated.params, impersonated.dependencies);

    expect(normalResult.personaTaskLines.join("\n")).toContain("Review field notes");
    expect(normal.reminderReads).toEqual([{ discordId: BOT_ID, personaId: 7 }]);
    expect(impersonatedResult.personaTaskLines).toEqual([]);
    expect(impersonated.reminderReads).toEqual([]);
  });

  it("points schedule lists to the slash commands with the reason the model cannot call manage_task", async () => {
    const cases = [
      { name: "tools available", config: {}, llm: {}, slashCommandOnly: false },
      { name: "task management off", config: { task_management_enabled: false }, llm: {}, slashCommandOnly: true },
      { name: "model without tools", config: {}, llm: { has_tools: false }, slashCommandOnly: true },
      {
        name: "both unavailable",
        config: { task_management_enabled: false },
        llm: { has_tools: false },
        slashCommandOnly: true,
      },
    ];
    const failures: string[] = [];
    const humanHeaders = new Map<string, string | undefined>();

    for (const testCase of cases) {
      const fixture = createFixture({ config: testCase.config, llm: testCase.llm });
      const result = await hydrateParticipantProfiles(fixture.params, fixture.dependencies);
      const headers = {
        human: result.profiles[0]?.fields.find((candidate) => candidate.kind === "human_reminders")?.lines[0],
        persona: result.personaTaskLines[0],
      };
      humanHeaders.set(testCase.name, headers.human);
      for (const [list, header] of Object.entries(headers)) {
        const namesCommands = header?.includes("/scheduled-task edit") && header.includes("/scheduled-task remove");
        if (header === undefined || namesCommands !== testCase.slashCommandOnly) {
          failures.push(`${testCase.name} (${list}): ${header}`);
        }
      }
    }

    expect(failures).toEqual([]);
    expect(humanHeaders.get("task management off")).not.toBe(humanHeaders.get("model without tools"));
    expect(humanHeaders.get("both unavailable")).toBe(humanHeaders.get("task management off"));
  });

  it("retains the participant when optional presence hydration fails", async () => {
    const fixture = createFixture();
    fixture.dependencies.loadPresence = async () => {
      throw new Error("presence unavailable");
    };

    const result = await hydrateParticipantProfiles(fixture.params, fixture.dependencies);
    const presence = result.profiles[0]?.fields.find((candidate) => candidate.kind === "presence");

    expect(result.profiles[0]?.displayName).toBe("Alice Saved");
    expect(presence).toMatchObject({
      visibility: { visible: false, reason: "optional_failure" },
      lines: [],
    });
  });

  it("skips a participant after critical identity lookup and registration fail", async () => {
    const fixture = createFixture({ userRow: null, member: createMember(), participantSeeds: [createHumanSeed()] });
    let registrations = 0;
    fixture.dependencies.registerUser = async () => {
      registrations += 1;
      return null;
    };

    const result = await hydrateParticipantProfiles(fixture.params, fixture.dependencies);

    expect(registrations).toBe(1);
    expect(result.profiles).toEqual([]);
  });

  it("never registers an identity discovered only by reference", async () => {
    const fixture = createFixture({ userRow: null, member: createMember(), participantSeeds: [createHumanSeed()] });
    fixture.params.referencedUserIds = new Set([USER_ID]);
    let registrations = 0;
    fixture.dependencies.registerUser = async () => {
      registrations += 1;
      return createUserRow();
    };

    const result = await hydrateParticipantProfiles(fixture.params, fixture.dependencies);

    expect(registrations).toBe(0);
    expect(result.profiles).toEqual([]);
  });

  it("uses fallback user identity when optional member data is unavailable", async () => {
    const fallbackUser = {
      id: USER_ID,
      globalName: "Alice Global",
      username: "alice_username",
    } as User;
    const fixture = createFixture({ member: null, fallbackUser });

    const result = await hydrateParticipantProfiles(fixture.params, fixture.dependencies);

    expect(result.profiles[0]).toMatchObject({
      displayName: "Alice Saved",
      primaryAlias: "Alice Global",
      resolvableTargetId: USER_ID,
    });
  });

  it("names an unsaved-nickname user from their Discord account when no member exists", async () => {
    const fallbackUser = {
      id: USER_ID,
      globalName: "Alice Global",
      username: "alice_username",
    } as User;
    const fixture = createFixture({ member: null, fallbackUser, userRow: createUserRow({ user_nickname: null }) });

    const result = await hydrateParticipantProfiles(fixture.params, fixture.dependencies);

    expect(result.profiles[0]?.displayName).toBe("Alice Global");
  });

  it("follows the live Discord display name while the saved nickname is unset", async () => {
    const fixture = createFixture({ userRow: createUserRow({ user_nickname: null }) });

    const result = await hydrateParticipantProfiles(fixture.params, fixture.dependencies);

    expect(result.profiles[0]).toMatchObject({
      displayName: "Alice Guild",
      primaryAlias: "Alice Guild",
      resolvableTargetId: USER_ID,
    });
  });

  it("uses triggerer snapshot policy and member fast paths", async () => {
    const preloadedMember = createMember();
    const fixture = createFixture({
      snapshot: {
        triggererUserRow: createUserRow(),
        triggererPrivacyLevel: PrivacyLevel.MINIMAL,
        isTriggererBlacklisted: false,
        preloadedMember,
      },
    });
    fixture.dependencies.getPrivacyLevel = async () => {
      throw new Error("snapshot privacy fast path was missed");
    };
    fixture.dependencies.isBlacklisted = async () => {
      throw new Error("snapshot blacklist fast path was missed");
    };

    await hydrateParticipantProfiles(fixture.params, fixture.dependencies);

    expect(fixture.privacyReads).toEqual([]);
    expect(fixture.blacklistReads).toEqual([]);
    expect(fixture.presenceMembers).toEqual([preloadedMember]);
  });

  it("returns stable owned fields with explicit visibility decisions", async () => {
    const fixture = createFixture();

    const result = await hydrateParticipantProfiles(fixture.params, fixture.dependencies);
    const human = result.profiles[0];

    expect(human?.fields.map((candidate) => candidate.kind)).toEqual([
      "physical_appearance",
      "naming",
      "identity",
      "timezone",
      "local_time",
      "presence",
      "roles",
      "personal_memories",
      "human_reminders",
    ]);
    expect(human?.fields.map((candidate) => candidate.order)).toEqual([10, 12, 15, 20, 21, 30, 40, 50, 60]);
    expect(human?.fields.every((candidate) => candidate.owner === human.key)).toBe(true);
    expect(human?.fields.every((candidate) => typeof candidate.visibility.visible === "boolean")).toBe(true);
  });

  it("names each affix separately from the nickname when an affix resolves", async () => {
    const fixture = createFixture({
      userRow: createUserRow({ suffix_override: "-san" }),
      namingConfig: { prefixes: { neutral: "Master" }, suffixes: {}, addressTerms: {} },
    });

    const result = await hydrateParticipantProfiles(fixture.params, fixture.dependencies);
    const naming = result.profiles[0]?.fields.find((candidate) => candidate.kind === "naming");

    expect(naming?.visibility).toMatchObject({ visible: true });
    expect(naming?.lines[0]).toBe(
      '- Tomori calls Alice Saved "Master Alice Saved-san" (prefix "Master", suffix "-san")',
    );
  });

  it("exposes the composed name and the effective nickname as tool targets", async () => {
    const fixture = createFixture({
      userRow: createUserRow({ suffix_override: "-san" }),
      namingConfig: { prefixes: { neutral: "Master" }, suffixes: {}, addressTerms: {} },
    });

    const result = await hydrateParticipantProfiles(fixture.params, fixture.dependencies);
    const toolTargets = aliasesForPurpose(result.profiles[0]?.aliases ?? [], "tool_target").map((alias) => alias.value);

    expect(toolTargets).toContain("Master Alice Saved-san");
    expect(toolTargets).toContain("Alice Saved");
  });

  it("omits the naming line entirely when no affix resolves", async () => {
    const fixture = createFixture();

    const result = await hydrateParticipantProfiles(fixture.params, fixture.dependencies);
    const naming = result.profiles[0]?.fields.find((candidate) => candidate.kind === "naming");

    expect(naming?.visibility.visible).toBe(false);
    expect(naming?.lines).toEqual([]);
  });

  it("emits only configured identity fields at minimal privacy", async () => {
    const fixture = createFixture({
      userRow: createUserRow({
        gender_identity: "nonbinary",
        pronouns: "they/them",
      }),
    });

    const result = await hydrateParticipantProfiles(fixture.params, fixture.dependencies);
    const identity = result.profiles[0]?.fields.find((candidate) => candidate.kind === "identity");

    expect(identity).toMatchObject({ visibility: { visible: true, reason: "visible" } });
    expect(identity?.lines).toEqual([
      "- Alice Saved's Gender Identity: nonbinary",
      "- Alice Saved's Pronouns: they/them",
    ]);
    expect(identity?.lines.join("\n")).not.toMatch(/unknown|unspecified|orientation/iu);
  });

  it("omits raw identity fields when privacy is restrictive", async () => {
    const fixture = createFixture({
      userRow: createUserRow({
        privacy_level: PrivacyLevel.PARTIAL,
        gender_identity: "nonbinary",
        pronouns: "they/them",
      }),
    });

    const result = await hydrateParticipantProfiles(fixture.params, fixture.dependencies);
    const identity = result.profiles[0]?.fields.find((candidate) => candidate.kind === "identity");

    expect(identity).toMatchObject({ visibility: { visible: false, reason: "privacy" }, lines: [] });
  });

  it("attaches public persona fields to their stable persona owner", async () => {
    const personaSeed: ParticipantSeed = {
      key: { kind: "persona", personaId: 8 },
      reasons: new Set(["historical_persona"]),
      aliases: [],
      capabilities: new Set(),
      firstSeenOrder: 0,
      sourceDisplayName: "Ren",
    };
    const fixture = createFixture({ participantSeeds: [personaSeed] });
    fixture.params.publicPersonaProfiles = [
      {
        personaId: 8,
        personaName: "Ren",
        attributes: ["Ren keeps a public notebook."],
        imageAppearanceTags: ["silver hair"],
      },
    ];

    const result = await hydrateParticipantProfiles(fixture.params, fixture.dependencies);
    const profile = result.profiles[0];

    expect(profile?.key).toEqual({ kind: "persona", personaId: 8 });
    expect(profile?.fields.map((candidate) => [candidate.kind, candidate.order])).toEqual([
      ["physical_appearance", 10],
      ["persona_public_attributes", 70],
    ]);
    expect(profile?.fields.every((candidate) => candidate.owner === profile.key)).toBe(true);
  });

  it("collects only visible personal memories after tag filtering and withholds dormant entries", async () => {
    const fixture = createFixture();
    const baseline = await hydrateParticipantProfiles(fixture.params, fixture.dependencies);
    const baselineField = baseline.profiles[0]?.fields.find((candidate) => candidate.kind === "personal_memories");
    const load = fixture.dependencies.loadPersonalMemories;
    fixture.dependencies.loadPersonalMemories = async (userId, lineageId) => {
      const [active] = await load(userId, lineageId);
      return [
        active,
        { ...active, personal_memory_id: 71, decay_days: 14 },
        { ...active, personal_memory_id: 72, decay_days: 14, tags: ["#off-topic"] },
      ];
    };
    const candidates: RecallCandidate[] = [];
    fixture.params.memoryRecall = {
      include: async (memory) => {
        candidates.push(memory);
        return memory.decayDays < 14;
      },
    };
    const result = await hydrateParticipantProfiles(fixture.params, fixture.dependencies);
    const memoryField = result.profiles[0]?.fields.find((candidate) => candidate.kind === "personal_memories");
    expect(memoryField).toEqual(baselineField);
    expect(candidates.map((memory) => memory.id)).toEqual([70, 71]);
    expect(candidates[1].line).toContain(result.profiles[0]?.displayName ?? "missing participant");
    candidates.length = 0;
    fixture.params.tomoriConfig.personal_memories_enabled = false;
    await hydrateParticipantProfiles(fixture.params, fixture.dependencies);
    expect(candidates).toEqual([]);
  });

  it("resolves user references in personal-memory prompt text and recall candidates", async () => {
    const loadUser = spyOn(userRepository, "loadByDiscordId").mockResolvedValue(null);
    const loadPrivacy = spyOn(userRepository, "getPrivacyLevel").mockResolvedValue(PrivacyLevel.MINIMAL);
    try {
      const user = createMember().user;
      const fixture = createFixture();
      fixture.params.convertMentions = convertMentions;
      fixture.params.client.users.cache.set(USER_ID, user);
      const loadMemories = fixture.dependencies.loadPersonalMemories;
      fixture.dependencies.loadPersonalMemories = async (userId, lineageId) => {
        const [memory] = await loadMemories(userId, lineageId);
        return [{ ...memory, content: `{@${USER_ID}} collects maps.` }];
      };
      const candidates: RecallCandidate[] = [];
      fixture.params.memoryRecall = {
        include: async (candidate) => {
          candidates.push(candidate);
          return true;
        },
      };
      const result = await hydrateParticipantProfiles(fixture.params, fixture.dependencies);
      const entry = result.profiles[0]?.fields.find((field) => field.kind === "personal_memories")?.memoryEntries?.[0];
      expect(entry?.text).toBe(`${user.username} collects maps.`);
      expect(candidates[0]?.line).toContain(entry?.text ?? "");
    } finally {
      loadUser.mockRestore();
      loadPrivacy.mockRestore();
      clearUserCache();
    }
  });

  it("preserves channel and content tag filtering", async () => {
    const fixture = createFixture();
    fixture.dependencies.loadPersonalMemories = async (userId, lineageId) => [
      {
        personal_memory_id: 1,
        decay_days: 0,
        decay_counted_on: null,
        reinforced_on: null,
        manually_written: false,
        user_id: userId,
        persona_lineage_id: lineageId,
        content: "Matching memory",
        tags: ["#general", "maps"],
      },
      {
        personal_memory_id: 2,
        decay_days: 0,
        decay_counted_on: null,
        reinforced_on: null,
        manually_written: false,
        user_id: userId,
        persona_lineage_id: lineageId,
        content: "Wrong channel",
        tags: ["#off-topic", "maps"],
      },
      {
        personal_memory_id: 3,
        decay_days: 0,
        decay_counted_on: null,
        reinforced_on: null,
        manually_written: false,
        user_id: userId,
        persona_lineage_id: lineageId,
        content: "Wrong content tag",
        tags: ["#general", "recipes"],
      },
    ];

    const result = await hydrateParticipantProfiles(fixture.params, fixture.dependencies);
    const memoryLines = result.profiles[0]?.fields
      .find((candidate) => candidate.kind === "personal_memories")
      ?.lines.join("\n");

    expect(memoryLines).toContain("Matching memory");
    expect(memoryLines).not.toContain("Wrong channel");
    expect(memoryLines).not.toContain("Wrong content tag");
  });
});

const PK_USER_ID = "pk:2f1c9d4e-6b7a-4c31-8d02-5e9f7a1b3c4d";
const PK_HOST_ID = "500000000000000001";

function createPluralKitContext(overrides: Partial<MessageProxyIdentityContext> = {}): MessageProxyIdentityContext {
  return {
    serviceId: "pluralkit",
    instanceId: "pluralkit:official",
    userDiscId: PK_USER_ID,
    externalIdentityId: 12,
    externalKey: "2f1c9d4e-6b7a-4c31-8d02-5e9f7a1b3c4d",
    identityShortId: "ghijkl",
    displayName: "Mirri",
    namespaceId: 3,
    namespaceKey: "8a7b6c5d-4e3f-4a2b-9c1d-0e9f8a7b6c5d",
    namespaceShortId: "abcdef",
    namespaceDisplayName: "Lighthouse",
    namespaceTag: "[LH]",
    namespaceDescription: null,
    hostUserDiscIds: [PK_HOST_ID],
    ...overrides,
  };
}

function createPluralKitSeed(): ParticipantSeed {
  return {
    key: createDiscordUserKey(PK_USER_ID),
    reasons: new Set(["visible_author"]),
    aliases: [],
    capabilities: new Set(["mentionable"]),
    firstSeenOrder: 0,
  };
}

function createPluralKitFixture(options: Parameters<typeof createFixture>[0] = {}): ReturnType<typeof createFixture> {
  return createFixture({
    participantSeeds: [createPluralKitSeed()],
    userRow: createUserRow({ user_id: 88, user_disc_id: PK_USER_ID, user_nickname: "Saved Mirri" }),
    messageProxyContext: createPluralKitContext(),
    ...options,
  });
}

describe("pluralkit member hydration", () => {
  it("never resolves a pk: identity against Discord", async () => {
    const fixture = createPluralKitFixture();

    const result = await hydrateParticipantProfiles(fixture.params, fixture.dependencies);

    expect(result.profiles).toHaveLength(1);
    expect(fixture.memberLoads).not.toContain(PK_USER_ID);
    expect(fixture.fallbackUserLoads).not.toContain(PK_USER_ID);
    expect(fixture.presenceLoads).not.toContain(PK_USER_ID);
  });

  it("states membership only, leaving the shared account to the system note", async () => {
    const fixture = createPluralKitFixture();

    const result = await hydrateParticipantProfiles(fixture.params, fixture.dependencies);
    const identityLines = result.profiles[0]?.fields
      .find((candidate) => candidate.kind === "message_proxy_identity")
      ?.lines.join("\n");

    expect(identityLines).toBe('- Member of the "Lighthouse" plural system; its members share one presence here');
    expect(identityLines).not.toMatch(/owned by|run by|belongs to/iu);
  });

  it("prefers the proxying host over the system's other linked accounts", async () => {
    const proxyingHost = "500000000000000009";
    const fixture = createPluralKitFixture({
      messageProxyContext: createPluralKitContext({ hostUserDiscIds: [PK_HOST_ID] }),
      messageProxyUsers: new Map<string, MessageProxyConversationUser>([
        [PK_USER_ID, { serviceId: "pluralkit", displayName: "Mirri", senderDiscId: proxyingHost }],
      ]),
    });

    await hydrateParticipantProfiles(fixture.params, fixture.dependencies);

    // Host labels are resolved in host order, so the member-load order is what
    // fixes which account the system note names first.
    expect(fixture.memberLoads.indexOf(proxyingHost)).toBeLessThan(fixture.memberLoads.indexOf(PK_HOST_ID));
    expect(fixture.privacyReads).toContain(proxyingHost);
  });

  it("collects one system note per system, not per member", async () => {
    const siblingUserId = "pk:3a2b1c0d-9e8f-4a7b-8c6d-5e4f3a2b1c0d";
    const fixture = createPluralKitFixture({
      participantSeeds: [
        createPluralKitSeed(),
        { ...createPluralKitSeed(), key: createDiscordUserKey(siblingUserId), firstSeenOrder: 1 },
      ],
      messageProxyContext: createPluralKitContext({ namespaceDescription: "We are five.\n\nAsk before  DMing." }),
    });

    const result = await hydrateParticipantProfiles(fixture.params, fixture.dependencies);

    expect(result.profiles).toHaveLength(2);
    expect(result.messageProxyNamespaces).toEqual([
      {
        serviceId: "pluralkit",
        namespaceKey: "8a7b6c5d-4e3f-4a2b-9c1d-0e9f8a7b6c5d",
        sectionHeading: "Some of the people above are members of plural systems:",
        entry:
          '- The "Lighthouse" plural system (shared account: Alice Guild, @alice_username): We are five. Ask before DMing.',
      },
    ]);
    expect(fixture.memberLoads.filter((discordId) => discordId === PK_HOST_ID)).toHaveLength(1);
  });

  it("collects a system note without a description, so the shared account still renders", async () => {
    const blank = createPluralKitFixture({
      messageProxyContext: createPluralKitContext({ namespaceDescription: "   " }),
    });
    const absent = createPluralKitFixture();

    for (const fixture of [blank, absent]) {
      expect((await hydrateParticipantProfiles(fixture.params, fixture.dependencies)).messageProxyNamespaces).toEqual([
        {
          serviceId: "pluralkit",
          namespaceKey: "8a7b6c5d-4e3f-4a2b-9c1d-0e9f8a7b6c5d",
          sectionHeading: "Some of the people above are members of plural systems:",
          entry: '- The "Lighthouse" plural system (shared account: Alice Guild, @alice_username)',
        },
      ]);
    }
  });

  it("renders no presence line, since a member has none of its own", async () => {
    const fixture = createPluralKitFixture();

    const result = await hydrateParticipantProfiles(fixture.params, fixture.dependencies);
    const presenceLines = result.profiles[0]?.fields.find((candidate) => candidate.kind === "presence")?.lines;

    expect(presenceLines).toEqual([]);
    expect(fixture.presenceLoads).toHaveLength(0);
  });

  it("attributes memories to the member, not the shared account", async () => {
    const fixture = createPluralKitFixture({
      messageProxyUsers: new Map<string, MessageProxyConversationUser>([
        [PK_USER_ID, { serviceId: "pluralkit", displayName: "Mirri", senderDiscId: PK_HOST_ID }],
      ]),
    });

    const result = await hydrateParticipantProfiles(fixture.params, fixture.dependencies);
    const memoryLines = result.profiles[0]?.fields
      .find((candidate) => candidate.kind === "personal_memories")
      ?.lines.join("\n");

    expect(result.profiles[0]?.displayName).toBe("Saved Mirri");
    expect(memoryLines).toContain("- Memories about Saved Mirri:");
  });

  it("uses the service name again after an identity nickname is cleared", async () => {
    const fixture = createPluralKitFixture({
      userRow: createUserRow({ user_id: 88, user_disc_id: PK_USER_ID, user_nickname: null }),
      messageProxyUsers: new Map<string, MessageProxyConversationUser>([
        [PK_USER_ID, { serviceId: "pluralkit", displayName: "Mirri", senderDiscId: PK_HOST_ID }],
      ]),
    });

    const result = await hydrateParticipantProfiles(fixture.params, fixture.dependencies);
    expect(result.profiles[0]?.displayName).toBe("Mirri");
  });

  it("is never mentionable even though the seed carries the capability", async () => {
    const fixture = createPluralKitFixture();

    const result = await hydrateParticipantProfiles(fixture.params, fixture.dependencies);

    expect(result.profiles[0]?.mentionable).toBe(false);
  });

  it("inherits the host account's full-privacy opt-out", async () => {
    const fixture = createPluralKitFixture({
      privacyByDiscordId: { [PK_HOST_ID]: PrivacyLevel.FULL },
    });

    const result = await hydrateParticipantProfiles(fixture.params, fixture.dependencies);
    const memories = result.profiles[0]?.fields.find((candidate) => candidate.kind === "personal_memories");

    expect(memories?.visibility.visible).toBe(false);
    expect(memories?.visibility.reason).toBe("privacy");
  });

  it("inherits the host account's blacklist", async () => {
    const fixture = createPluralKitFixture({ blacklistedDiscordIds: [PK_HOST_ID] });

    const result = await hydrateParticipantProfiles(fixture.params, fixture.dependencies);
    const memories = result.profiles[0]?.fields.find((candidate) => candidate.kind === "personal_memories");

    expect(memories?.visibility.visible).toBe(false);
    expect(memories?.visibility.reason).toBe("blacklist");
  });
});

describe("service-owned message-proxy presentation", () => {
  it("renders a non-PluralKit identity without service vocabulary in shared consumers", async () => {
    const identityUserId = "fx:profile-one";
    const fixture = createFixture({
      participantSeeds: [
        {
          key: createDiscordUserKey(identityUserId),
          reasons: new Set(["visible_author"]),
          aliases: [],
          capabilities: new Set(["mentionable"]),
          firstSeenOrder: 0,
        },
      ],
      userRow: createUserRow({ user_id: 99, user_disc_id: identityUserId, user_nickname: "Saved Profile" }),
      messageProxyContext: {
        serviceId: "fixture_service",
        instanceId: "fixture_service:official",
        userDiscId: identityUserId,
        externalIdentityId: 21,
        externalKey: "profile-one",
        identityShortId: "one",
        displayName: "Mirri",
        namespaceId: 22,
        namespaceKey: "account-one",
        namespaceShortId: "acct",
        namespaceDisplayName: "Lighthouse Account",
        namespaceTag: null,
        namespaceDescription: "Shared public notes.",
        hostUserDiscIds: [],
      },
      messageProxyUsers: new Map([
        [identityUserId, { serviceId: "fixture_service", displayName: "Mirri", senderDiscId: USER_ID }],
      ]),
    });
    fixture.dependencies.isMessageProxyIdentity = (discordId) => discordId.startsWith("fx:");
    fixture.dependencies.getMessageProxyPresentation = () => ({
      identityMembershipLine: (context) => `- Profile on ${context.namespaceDisplayName ?? "an account"}`,
      namespacePresentation: (context, accountLabels) => ({
        sectionHeading: "Verified relay profiles:",
        entry: `- ${context.namespaceDisplayName ?? "Unnamed profile"}${
          accountLabels.length > 0 ? ` (relay source: ${accountLabels.join("; ")})` : ""
        }${context.namespaceDescription ? `: ${context.namespaceDescription}` : ""}`,
      }),
    });

    const result = await hydrateParticipantProfiles(fixture.params, fixture.dependencies);
    const rendered = renderParticipantPrompt({
      profiles: result.profiles,
      personaTaskLines: result.personaTaskLines,
      messageProxyNamespaces: result.messageProxyNamespaces,
      isUserImpersonation: false,
      botName: "Tomori",
      isDMChannel: false,
      channelName: "general",
      channelId: CHANNEL_ID,
      currentTime: "Aug 2, 2026, 02:00 PM",
      timezoneLabel: "UTC+8",
      timeOfDayPhrase: "afternoon",
    }).text;

    expect(rendered).toContain("Profile on Lighthouse Account");
    expect(rendered).toContain("Verified relay profiles:");
    expect(rendered).toContain("relay source:");
    expect(rendered).not.toMatch(/shared account|\bmember\b|plural system/iu);
    expect(fixture.memberLoads).not.toContain(identityUserId);
  });
});

describe("bounded participant hydration", () => {
  it("keeps both hydration phases within four seeds and renders in seed order", async () => {
    const ids = Array.from({ length: 6 }, (_, index) => `40000000000000001${index}`);
    const seeds = ids.map((id, index) => ({
      ...createHumanSeed(),
      key: createDiscordUserKey(id),
      firstSeenOrder: index,
    }));
    const fixture = createFixture({ participantSeeds: [...seeds, createBotSeed()] });
    const rowGates = ids.map(() => Promise.withResolvers<UserRow | null>());
    const memoryGates = ids.map(() => Promise.withResolvers<PersonalMemoryRow[]>());
    const rowStarts = ids.map(() => Promise.withResolvers<void>());
    const memoryStarts = ids.map(() => Promise.withResolvers<void>());
    const completed: number[] = [];
    let rowsInFlight = 0;
    let memoriesInFlight = 0;
    let maxRows = 0;
    let maxMemories = 0;
    const result = hydrateParticipantProfiles(fixture.params, {
      ...fixture.dependencies,
      loadUserRow: async (id) => {
        const index = ids.indexOf(id);
        maxRows = Math.max(maxRows, ++rowsInFlight);
        rowStarts[index].resolve();
        const row = await rowGates[index].promise;
        rowsInFlight--;
        return row;
      },
      loadPersonalMemories: async (userId) => {
        const index = userId - 100;
        maxMemories = Math.max(maxMemories, ++memoriesInFlight);
        memoryStarts[index].resolve();
        const memories = await memoryGates[index].promise;
        completed.push(index);
        memoriesInFlight--;
        return memories;
      },
    });
    await Promise.all(rowStarts.slice(0, 4).map((gate) => gate.promise));
    for (const index of [3, 4, 5, 2, 1, 0]) {
      await rowStarts[index].promise;
      rowGates[index].resolve(
        createSharedUserRow({ user_id: 100 + index, user_disc_id: ids[index], user_nickname: `Member ${index}` }),
      );
    }
    await Promise.all(memoryStarts.slice(0, 4).map((gate) => gate.promise));
    for (const index of [3, 4, 5, 2, 1, 0]) {
      await memoryStarts[index].promise;
      memoryGates[index].resolve([]);
    }
    const hydrated = await result;
    expect(maxRows).toBe(4);
    expect(maxMemories).toBe(4);
    expect(completed).toEqual([3, 4, 5, 2, 1, 0]);
    expect(hydrated.profiles.map((profile) => profile.key)).toEqual([
      ...seeds.map((seed) => seed.key),
      createBotSeed().key,
    ]);
    expect(hydrated.profiles.slice(0, 6).map((profile) => profile.displayName)).toEqual(
      ids.map((_, index) => `Member ${index}`),
    );
  });
});

it("registers a missing participant and invalidates the cached missing row", async () => {
  clearUserCache();
  const fixture = createFixture();
  const row = createSharedUserRow({ user_disc_id: USER_ID, user_nickname: null });
  let registered = false;
  const load = spyOn(userRepository, "loadByDiscordId").mockImplementation(async () => (registered ? row : null));
  const privacy = spyOn(userRepository, "getPrivacyLevel").mockResolvedValue(PrivacyLevel.MINIMAL);
  const blacklist = spyOn(userRepository, "isBlacklisted").mockResolvedValue(false);
  const tx = (async () => [{ user_id: row.user_id }]) as unknown as typeof dbClient.sql;
  const sqlSpy = spyOn(dbClient, "sql");
  const begin = mock(async (callback: (transaction: typeof dbClient.sql) => Promise<unknown>) => {
    registered = true;
    return callback(tx);
  });
  Object.assign(sqlSpy, { begin });
  const {
    loadUserRow: _load,
    registerUser: _register,
    isBlacklisted: _blacklist,
    getPrivacyLevel: _privacy,
    ...overrides
  } = fixture.dependencies;
  try {
    expect(await getCachedUserRow(USER_ID)).toBeNull();
    const result = await hydrateParticipantProfiles(fixture.params, overrides);
    expect(begin).toHaveBeenCalled();
    expect(registered).toBe(true);
    expect(
      result.profiles.some((profile) => profile.key.kind === "discord_user" && profile.key.discordId === USER_ID),
    ).toBe(true);
    expect(result.diagnostics.externalCalls.registrations).toBe(1);
    expect(await getCachedUserRow(USER_ID)).toEqual(row);
  } finally {
    for (const spy of [sqlSpy, blacklist, privacy, load]) spy.mockRestore();
    clearUserCache();
  }
});
