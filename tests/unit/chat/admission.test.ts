import { stubAllShardOwnership } from "../../helpers/shardOwnership";
stubAllShardOwnership();
import { afterEach, beforeEach, afterAll, describe, expect, it, mock, spyOn } from "bun:test";
import { tomoriChat } from "@/events/messageCreate/tomoriChat";
import * as guards from "@/utils/chat/admissionGuards";
import * as shutdownState from "@/utils/misc/shutdownState";
import type { EmbedBuilder, Message } from "discord.js";
import { ChannelType, DMChannel, Locale } from "discord.js";
import { PrivacyLevel } from "@/types/db/schema";
import * as audioTranscription from "@/utils/audio/audioAttachmentTranscription";
import * as tomoriStateCache from "@/utils/cache/tomoriStateCache";
import { invalidateUserCache } from "@/utils/cache/userCache";
import {
  evaluateChatAdmission,
  evaluateMessageProxyOriginalSpeedbump,
  handleChatDisposition,
  normalizeChatInvocation,
  resolveAdmissionChannelScope,
  resolveReferencedMessage,
  shouldBlockReplyToOtherBot,
} from "@/utils/chat/admission";
import {
  acquireChannelLockForTurn,
  channelLocks,
  getOrCreateChannelLockEntry,
  interruptNudgeScene,
  queuePersonaJobsAtFront,
  queueScenePersonaJobsAtFront,
  isNudgeOutputActive,
  releaseChannelLockAndReplayQueue,
  runWithChannelLock,
  setActiveChannelTurnState,
  type QueuedMessage,
} from "@/utils/chat/channelQueue";
import * as planner from "@/utils/chat/turnPlanner";
import { personaRepository } from "@/utils/db/repositories";
import { messageProxyRepository } from "@/utils/db/repositories/MessageProxyRepository";
import { messageProxyInstanceRepository } from "@/utils/db/repositories/MessageProxyInstanceRepository";
import { StreamOrchestrator } from "@/utils/discord/streamOrchestrator";
import { stripStatusCircle } from "@/utils/discord/ui/statusTitle";
import { initializeLocalizer } from "@/utils/text/localizer";
import { getSelfReplyChainState } from "@/utils/chat/selfReplyState";
import { clearPluralKitApiStateForTests } from "@/utils/messageProxy/services/pluralkit/api";
import { clearMessageProxyGuildPresenceStateForTests } from "@/utils/messageProxy/guildPresence";
import { userRepository } from "@/utils/db/repositories/UserRepository";
import { serverRepository } from "@/utils/db/repositories/ServerRepository";
import { clearWebhookIdentityCache } from "@/utils/chat/webhookIdentity";
import { log } from "@/utils/misc/logger";
import * as embedHelper from "@/utils/discord/embedHelper";
import {
  clearMessageProxyExpectationStateForTests,
  createMessageProxyExpectation,
  findMatchingMessageProxyExpectation,
  getMessageProxyMessageRecord,
  hasLiveMessageProxyExpectations,
  markMessageProxyExpectationProxied,
  markMessageProxyOriginalDeleted,
  rememberMessageProxyMessage,
} from "@/utils/messageProxy/proxyExpectation";
import {
  clearMessageProxyRouteMetricsForTests,
  getMessageProxyRouteMetricsSnapshot,
} from "@/utils/messageProxy/router";
import type { ChatIncoming, RunnableChatAdmission } from "@/utils/chat/types";
import { stallUntilAborted, stubGlobalFetch } from "../../helpers/fetchStub";
import { createPersona, createUserRow } from "../../helpers/fixtures";
import { collectCaseFailures, localizedCopy } from "../../helpers/localeCases";

const originalFetch = globalThis.fetch;
const originalLookupTimeoutMs = process.env.MESSAGE_PROXY_LOOKUP_TIMEOUT_MS;
const originalProxyWaitMs = process.env.MESSAGE_PROXY_WAIT_MS;

// Both mutations are process-wide, and Bun does not reset them between the files
// sharing this lane, so the restore has to live in a hook.
afterAll(() => {
  globalThis.fetch = originalFetch;
  if (originalLookupTimeoutMs === undefined) delete process.env.MESSAGE_PROXY_LOOKUP_TIMEOUT_MS;
  else process.env.MESSAGE_PROXY_LOOKUP_TIMEOUT_MS = originalLookupTimeoutMs;
  if (originalProxyWaitMs === undefined) delete process.env.MESSAGE_PROXY_WAIT_MS;
  else process.env.MESSAGE_PROXY_WAIT_MS = originalProxyWaitMs;
});

// Object.create skips the discord.js constructor (which demands a live client and a full
// API payload) while still satisfying the `instanceof DMChannel` branch under test.
function makeDmIncoming(args: { authorDiscId: string; recipientDiscId: string }): ChatIncoming {
  const channel = Object.assign(Object.create(DMChannel.prototype), {
    id: "dm-channel",
    type: 1,
    recipientId: args.recipientDiscId,
  });

  return {
    client: { user: { id: "tomori-bot" } },
    message: { channel, guild: null, author: { id: args.authorDiscId } },
    isManuallyTriggered: true,
  } as unknown as ChatIncoming;
}

function makeReplyIncoming(cachedReference: Message | undefined, fetchedReference: Message) {
  const fetch = mock(async () => fetchedReference);
  const incoming = {
    client: {
      user: { id: "tomori" },
    },
    message: {
      content: "ordinary reply",
      reference: { messageId: "referenced-message" },
      channel: {
        messages: {
          cache: {
            get: () => cachedReference,
          },
          fetch,
        },
      },
      mentions: {
        users: {
          has: () => false,
        },
      },
    },
    isManuallyTriggered: false,
  } as unknown as ChatIncoming;

  return { fetch, incoming };
}

describe("pre-setup chat notices", () => {
  it("localizes setup and updating notices without registering a user", async () => {
    await initializeLocalizer();
    const authorId = "300000000000000071";
    const invokerId = "300000000000000072";
    const channelId = "300000000000000073";
    const guildId = "300000000000000074";
    const messageId = "300000000000000075";
    const client = { user: { id: "300000000000000076" } } as ChatIncoming["client"];
    const send = mock(async (_payload: { embeds: EmbedBuilder[] }) => ({ id: "300000000000000077", channelId }));
    const loadUser = spyOn(userRepository, "loadByDiscordId");
    const register = spyOn(userRepository, "register").mockResolvedValue(null);
    const dbError = spyOn(tomoriStateCache, "getLastDbError");
    const stubs = [
      loadUser,
      register,
      dbError,
      spyOn(personaRepository, "loadAllForServer").mockResolvedValue([]),
      spyOn(userRepository, "getPrivacyLevel").mockResolvedValue(PrivacyLevel.MINIMAL),
      spyOn(userRepository, "isBlacklisted").mockResolvedValue(false),
    ];
    const cases = [
      { label: "guild locale", guildLocale: Locale.Japanese, expected: Locale.Japanese },
      { label: "saved preference", preference: Locale.PortugueseBR, expected: Locale.PortugueseBR },
      { label: "invoker locale", invokerLocale: Locale.Japanese, expected: Locale.Japanese },
      {
        label: "invoker preference takes precedence",
        preference: Locale.PortugueseBR,
        invokerLocale: Locale.Japanese,
        expected: Locale.PortugueseBR,
      },
      { label: "database unavailable", guildLocale: Locale.Japanese, updating: true, expected: Locale.Japanese },
    ];
    const failures = collectCaseFailures();

    try {
      for (const { label, preference, invokerLocale, guildLocale = Locale.EnglishUS, updating, expected } of cases) {
        invalidateUserCache(authorId);
        invalidateUserCache(invokerId);
        send.mockClear();
        register.mockClear();
        dbError.mockReturnValue(updating ? { message: "fixture-unavailable", timestamp: Date.now() } : null);
        loadUser.mockImplementation(async (id) => {
          const language = invokerLocale && id === authorId ? Locale.Vietnamese : preference;
          return language ? createUserRow({ user_disc_id: id, language_pref: language }) : null;
        });
        const message = {
          id: messageId,
          channelId,
          guildId,
          channel: { id: channelId, type: ChannelType.PublicThread, send },
          guild: { id: guildId, preferredLocale: guildLocale },
          client,
          author: { id: authorId, username: "Juno", bot: false },
          content: `<@${client.user?.id}>`,
          mentions: { users: new Map([[client.user?.id, client.user]]) },
          attachments: new Map(),
        } as unknown as Message;
        const incoming = normalizeChatInvocation({
          client,
          message,
          isFromQueue: false,
          isManuallyTriggered: Boolean(invokerLocale),
          manualTriggerInvoker: invokerLocale
            ? { userDiscId: invokerId, username: "Mirri", locale: invokerLocale }
            : undefined,
        });
        const admission = await evaluateChatAdmission(incoming);
        if (admission.disposition !== "run") {
          failures.check(label, () => expect(admission).toMatchObject({ disposition: "run" }));
          continue;
        }
        const plan = await planner.planChatTurns({
          admission,
          channelId,
          lockedAt: Date.now(),
          queueDepth: 0,
          skipLock: false,
        });
        const embed = send.mock.calls[0]?.[0].embeds[0]?.toJSON();
        const key = updating ? "general.errors.tomori_updating" : "general.errors.tomori_not_setup";
        failures.check(label, () => {
          expect(plan.turns).toHaveLength(0);
          expect(register).not.toHaveBeenCalled();
          expect(send).toHaveBeenCalledTimes(1);
          expect(stripStatusCircle(embed?.title ?? "")).toBe(localizedCopy(expected, `${key}_title`));
          expect(embed?.description).toBe(localizedCopy(expected, `${key}_description`));
        });
      }
      failures.expectNoFailures();
    } finally {
      invalidateUserCache(authorId);
      invalidateUserCache(invokerId);
      channelLocks.delete(channelId);
      for (const stub of stubs) stub.mockRestore();
    }
  });
});

describe("resolveReferencedMessage", () => {
  it("fetches a reply target the message cache no longer holds", async () => {
    const tomoriReply = {
      partial: false,
      author: { id: "tomori", bot: true },
      webhookId: null,
    } as Message;
    const { fetch, incoming } = makeReplyIncoming(undefined, tomoriReply);

    const referencedMessage = await resolveReferencedMessage(incoming.message);

    expect(fetch).toHaveBeenCalledWith("referenced-message");
    expect(referencedMessage).toBe(tomoriReply);
  });

  it("hydrates an authorless partial reply target", async () => {
    const partialReference = {
      partial: true,
      author: null,
    } as unknown as Message;
    const fetchedReference = {
      partial: false,
      author: { id: "another-bot", bot: true },
      webhookId: null,
    } as Message;
    const { fetch, incoming } = makeReplyIncoming(partialReference, fetchedReference);

    const referencedMessage = await resolveReferencedMessage(incoming.message);

    expect(fetch).toHaveBeenCalledWith("referenced-message");
    expect(referencedMessage).toBe(fetchedReference);
  });
});

describe("shouldBlockReplyToOtherBot", () => {
  it("blocks an ordinary reply to another bot", async () => {
    const otherBotReference = {
      partial: false,
      author: { id: "another-bot", bot: true },
      webhookId: null,
    } as Message;
    const { incoming } = makeReplyIncoming(otherBotReference, otherBotReference);

    const reason = await shouldBlockReplyToOtherBot({
      incoming,
      earlyAllPersonas: [],
      isBotAuthor: false,
      referencedMessage: otherBotReference,
    });

    expect(reason).toBe("reply_to_other_bot");
  });

  it("allows an unresolved authorless reply target without throwing", async () => {
    const authorlessReference = {
      partial: true,
      author: null,
      webhookId: null,
    } as unknown as Message;
    const { incoming } = makeReplyIncoming(authorlessReference, authorlessReference);

    const reason = await shouldBlockReplyToOtherBot({
      incoming,
      earlyAllPersonas: [],
      isBotAuthor: false,
      referencedMessage: authorlessReference,
    });

    expect(reason).toBeNull();
  });

  it("does not treat a base trigger word wrapped in a diacritic-adjacent word as direct address", async () => {
    // Boundary semantics live in tests/unit/text/regexUtils.test.ts; this pins that a
    // base trigger word buried in an unrelated word does not read as being addressed.
    const wordContainingTrigger = "prätomo";
    const otherBotReference = {
      partial: false,
      author: { id: "another-bot", bot: true },
      webhookId: null,
    } as Message;
    const { incoming } = makeReplyIncoming(otherBotReference, otherBotReference);
    incoming.message.content = `this message only contains the unrelated word ${wordContainingTrigger}`;

    const reason = await shouldBlockReplyToOtherBot({
      incoming,
      earlyAllPersonas: [],
      isBotAuthor: false,
      referencedMessage: otherBotReference,
    });

    expect(reason).toBe("reply_to_other_bot");
  });
});

describe("resolveAdmissionChannelScope DM server key", () => {
  it("keys a DM to its recipient even when the trigger message was authored by the bot", async () => {
    // Reminder and boomerang turns pass the channel's last message as their trigger, so a
    // bot-authored trigger must not resolve the DM to the bot's own (unconfigured) id.
    const incoming = makeDmIncoming({ authorDiscId: "tomori-bot", recipientDiscId: "human-user" });

    const scope = await resolveAdmissionChannelScope(incoming, "tomori-bot");

    expect(scope?.serverDiscId).toBe("human-user");
    expect(scope?.isDMChannel).toBe(true);
  });

  it("keys a DM to its recipient for ordinary user-authored messages", async () => {
    const incoming = makeDmIncoming({ authorDiscId: "human-user", recipientDiscId: "human-user" });

    const scope = await resolveAdmissionChannelScope(incoming, "human-user");

    expect(scope?.serverDiscId).toBe("human-user");
  });

  it("falls back to the resolved user when the channel has no recipient id", async () => {
    const incoming = makeDmIncoming({ authorDiscId: "human-user", recipientDiscId: "human-user" });
    (incoming.message.channel as unknown as { recipientId: string | null }).recipientId = null;

    const scope = await resolveAdmissionChannelScope(incoming, "human-user");

    expect(scope?.serverDiscId).toBe("human-user");
  });

  it("prefers an explicit system-trigger identity when cached DM metadata is wrong", async () => {
    const incoming = makeDmIncoming({ authorDiscId: "tomori-bot", recipientDiscId: "tomori-bot" });
    incoming.systemTriggerIdentity = {
      serverDiscId: "human-user",
      userDiscId: "human-user",
    };

    const scope = await resolveAdmissionChannelScope(incoming, incoming.systemTriggerIdentity.userDiscId);

    expect(scope?.serverDiscId).toBe("human-user");
  });
});

describe("evaluateChatAdmission unavailable channel", () => {
  it("ignores a retried message whose channel no longer resolves", async () => {
    const incoming = {
      client: { user: { id: "tomori-bot" } },
      message: { channel: null, guild: null, author: { id: "user-1", bot: false }, content: "hello" },
      isManuallyTriggered: true,
      retryCount: 1,
    } as unknown as ChatIncoming;

    const admission = await evaluateChatAdmission(incoming);

    expect(admission.disposition).toBe("ignore");
  });
});

describe("evaluateChatAdmission server blacklist", () => {
  it("blocks a blacklisted member before audio transcription can run", async () => {
    const memberId = "100000000000000021";
    invalidateUserCache(memberId);
    const rowSpy = spyOn(userRepository, "loadByDiscordId").mockResolvedValue(null);
    const privacySpy = spyOn(userRepository, "getPrivacyLevel").mockResolvedValue(PrivacyLevel.MINIMAL);
    const blacklistSpy = spyOn(userRepository, "isBlacklisted").mockResolvedValue(true);
    const transcribeSpy = spyOn(audioTranscription, "transcribeMessageAudioAttachment");

    try {
      const incoming = {
        client: { user: { id: "tomori" } },
        message: {
          id: "voice-message",
          content: "",
          webhookId: null,
          interaction: null,
          reference: null,
          author: { id: memberId, bot: false, username: "member" },
          guild: { id: "300000000000000031" },
          channel: { id: "thread-1", type: ChannelType.PublicThread },
        },
        isManuallyTriggered: false,
      } as unknown as ChatIncoming;

      const admission = await evaluateChatAdmission(incoming);

      expect(admission.disposition).toBe("blocked");
      expect(admission.disposition === "run" ? null : admission.reason).toBe("server_blacklisted_user");
      expect(blacklistSpy).toHaveBeenCalledWith("300000000000000031", memberId);
      expect(transcribeSpy).not.toHaveBeenCalled();
    } finally {
      for (const spy of [rowSpy, privacySpy, blacklistSpy, transcribeSpy]) spy.mockRestore();
      invalidateUserCache(memberId);
    }
  });

  it("does not let a blacklisted bystander block a turn that borrows their message", async () => {
    const memberId = "100000000000000022";
    invalidateUserCache(memberId);
    const rowSpy = spyOn(userRepository, "loadByDiscordId").mockResolvedValue(null);
    const privacySpy = spyOn(userRepository, "getPrivacyLevel").mockResolvedValue(PrivacyLevel.MINIMAL);
    const blacklistSpy = spyOn(userRepository, "isBlacklisted").mockResolvedValue(true);

    try {
      const incoming = {
        client: { user: { id: "tomori" } },
        message: {
          id: "borrowed-anchor",
          content: "night all",
          mentions: { users: new Map(), roles: new Map(), everyone: false },
          webhookId: null,
          interaction: null,
          reference: null,
          author: { id: memberId, bot: false, username: "member" },
          guild: { id: "300000000000000032" },
          channel: { id: "channel-1", type: ChannelType.GuildText },
        },
        isManuallyTriggered: true,
        borrowsTriggerMessage: true,
      } as unknown as ChatIncoming;

      const admission = await evaluateChatAdmission(incoming);

      expect(admission.disposition === "run" ? null : admission.reason).not.toBe("server_blacklisted_user");
      expect(blacklistSpy).not.toHaveBeenCalled();
    } finally {
      for (const spy of [rowSpy, privacySpy, blacklistSpy]) spy.mockRestore();
      invalidateUserCache(memberId);
    }
  });
});

describe("evaluateChatAdmission Natural Nudges scene interrupt", () => {
  it("drops only nudge scene turns, and only for a member's own message, even one the gates then block", async () => {
    const memberId = "100000000000000023";
    const channelId = "scene-channel";
    invalidateUserCache(memberId);
    const rowSpy = spyOn(userRepository, "loadByDiscordId").mockResolvedValue(null);
    const privacySpy = spyOn(userRepository, "getPrivacyLevel").mockResolvedValue(PrivacyLevel.MINIMAL);
    const blacklistSpy = spyOn(userRepository, "isBlacklisted").mockResolvedValue(true);
    const sceneTurn = { commandId: "scene", sequence: [], turnIndex: 1, totalTurns: 2 };
    const anchor = { id: "anchor" } as Message;
    const commandSceneJob: QueuedMessage = { message: anchor, sceneTurn };
    const admit = async (overrides: { bot?: boolean; isManuallyTriggered?: boolean; isFromQueue?: boolean }) => {
      const discarded: string[] = [];
      const nudgeJob: QueuedMessage = {
        message: anchor,
        sceneTurn,
        naturalNudge: { toolNames: [] },
        onQueueDiscard: (reason) => {
          discarded.push(reason);
        },
      };
      const lockEntry = getOrCreateChannelLockEntry(channelId, "300000000000000033");
      lockEntry.messageQueue = [nudgeJob, commandSceneJob];
      await evaluateChatAdmission({
        client: { user: { id: "tomori" } },
        message: {
          id: "member-message",
          content: "wait what",
          mentions: { users: new Map(), roles: new Map(), everyone: false },
          webhookId: null,
          interaction: null,
          reference: null,
          author: { id: memberId, bot: overrides.bot ?? false, username: "member" },
          guild: { id: "300000000000000033" },
          channel: { id: channelId, type: ChannelType.GuildText },
        },
        isManuallyTriggered: overrides.isManuallyTriggered ?? false,
        isFromQueue: overrides.isFromQueue ?? false,
      } as unknown as ChatIncoming);
      return { queue: lockEntry.messageQueue, discarded };
    };

    try {
      const member = await admit({});
      expect(member.queue).toEqual([commandSceneJob]);
      expect(member.discarded).toEqual(["scene_interrupted"]);

      for (const overrides of [{ bot: true }, { isManuallyTriggered: true }, { isFromQueue: true }]) {
        const kept = await admit(overrides);
        expect({ overrides, queued: kept.queue.length }).toEqual({ overrides, queued: 2 });
      }
    } finally {
      for (const spy of [rowSpy, privacySpy, blacklistSpy]) spy.mockRestore();
      invalidateUserCache(memberId);
      channelLocks.delete(channelId);
    }
  });

  it("hands the interrupting member to the next scripted speaker, else to the scene persona speaking now", () => {
    const channelId = "scene-catch-channel";
    const anchor = { id: "anchor" } as Message;
    const sceneTurn = { commandId: "nudge:scene", sequence: [], turnIndex: 1, totalTurns: 3 };
    const sceneJob = (selectedPersonaId: number): QueuedMessage => ({
      message: anchor,
      sceneTurn,
      naturalNudge: { toolNames: [] },
      selectedPersonaId,
    });
    const lockEntry = getOrCreateChannelLockEntry(channelId, "300000000000000034");
    const lockFor = (naturalNudge: "single" | "scene") =>
      acquireChannelLockForTurn(lockEntry, {
        messageId: "anchor",
        userDiscId: "100000000000000024",
        isPersonaJob: false,
        selectedPersonaId: 5,
        isCommandTriggered: true,
        naturalNudge,
      });

    try {
      lockFor("scene");
      lockEntry.messageQueue = [sceneJob(7), sceneJob(8)];
      expect(interruptNudgeScene(channelId)).toBe(7);
      expect(lockEntry.messageQueue).toEqual([]);
      expect(interruptNudgeScene(channelId)).toBe(5);

      lockFor("single");
      expect(interruptNudgeScene(channelId)).toBeUndefined();
    } finally {
      channelLocks.delete(channelId);
    }
  });

  it("ignores nudge gateway echoes without resetting the cascade budget during and after generation", async () => {
    const channelId = "scene-output-channel";
    const admitPersonaMessage = async () =>
      evaluateChatAdmission({
        client: { user: { id: "tomori" } },
        message: {
          id: "persona-message",
          content: "ティモリ、ことね。こっち来て",
          mentions: { users: new Map(), roles: new Map(), everyone: false },
          embeds: [],
          attachments: new Map(),
          webhookId: null,
          interaction: null,
          reference: null,
          author: { id: "tomori", bot: true, username: "Tomori" },
          guild: { id: "300000000000000035" },
          channel: { id: channelId, type: ChannelType.GuildText },
        },
        isManuallyTriggered: false,
        isFromQueue: false,
      } as unknown as ChatIncoming);
    const lockEntry = getOrCreateChannelLockEntry(channelId, "300000000000000035");

    try {
      acquireChannelLockForTurn(lockEntry, {
        messageId: "anchor",
        userDiscId: "100000000000000025",
        isPersonaJob: false,
        selectedPersonaId: 5,
        isCommandTriggered: true,
        naturalNudge: "scene",
      });
      getSelfReplyChainState(channelId).triggerCount = 2;
      expect(await admitPersonaMessage()).toMatchObject({ disposition: "ignore", reason: "nudge_output" });
      expect(getSelfReplyChainState(channelId).triggerCount).toBe(2);

      releaseChannelLockAndReplayQueue({
        channelId,
        lockEntry,
        completedMessageId: "anchor",
        processQueuedMessage: async () => undefined,
      });
      expect(await admitPersonaMessage()).toMatchObject({ disposition: "ignore", reason: "nudge_output" });
      expect(getSelfReplyChainState(channelId).triggerCount).toBe(2);

      const activeDuringNormalTurn = await runWithChannelLock(
        {
          incoming: { isPersonaJob: false, isManuallyTriggered: false },
          message: { id: "member-message", channel: { id: channelId } },
          serverDiscId: "300000000000000035",
          userDiscId: "100000000000000025",
        } as unknown as RunnableChatAdmission,
        async () => isNudgeOutputActive(channelId),
        { processQueuedMessage: async () => undefined },
      );
      expect(activeDuringNormalTurn).toBe(false);
    } finally {
      channelLocks.delete(channelId);
    }
  });

  it("ignores a persona message when no person started the chain", async () => {
    const channelId = "orphan-persona-chain";
    const disposition = await evaluateChatAdmission({
      client: { user: { id: "tomori" } },
      message: {
        id: "persona-message",
        content: "ことね、聞いて",
        mentions: { users: new Map(), roles: new Map(), everyone: false },
        embeds: [],
        attachments: new Map(),
        webhookId: null,
        interaction: null,
        reference: null,
        author: { id: "tomori", bot: true, username: "Tomori" },
        guild: { id: "300000000000000036" },
        channel: { id: channelId, type: ChannelType.GuildText },
      },
      isManuallyTriggered: false,
      isFromQueue: false,
    } as unknown as ChatIncoming);

    expect(disposition).toMatchObject({ disposition: "ignore", reason: "persona_chain_without_origin" });
  });
});

describe("evaluateMessageProxyOriginalSpeedbump guild presence", () => {
  const userDiscId = "100000000000000035";
  const channelId = "proxy-original-presence";
  const botUserId = "466378653216014359";

  function setupOriginal(memberFetch: (id: string) => Promise<unknown>) {
    invalidateUserCache(userDiscId);
    clearMessageProxyExpectationStateForTests();
    clearMessageProxyGuildPresenceStateForTests();

    const rowSpy = spyOn(userRepository, "loadByDiscordId").mockResolvedValue(
      createUserRow({
        user_disc_id: userDiscId,
        message_proxy_service: "pluralkit",
        message_proxy_instance_id: "pluralkit:official",
      }),
    );
    const privacySpy = spyOn(userRepository, "getPrivacyLevel").mockResolvedValue(PrivacyLevel.MINIMAL);
    const instanceSpy = spyOn(messageProxyInstanceRepository, "getEnabled").mockResolvedValue({
      serviceId: "pluralkit",
      instanceId: "pluralkit:official",
      origin: "https://api.pluralkit.me",
      displayName: "PluralKit",
      botUserId,
    });
    const incoming = {
      client: { user: { id: "tomori" } },
      message: {
        id: "original-presence-1",
        channelId,
        webhookId: null,
        reference: null,
        author: { id: userDiscId, bot: false },
        guild: {
          id: "300000000000000035",
          members: {
            cache: { has: () => false },
            fetch: memberFetch,
          },
        },
      },
      isManuallyTriggered: false,
    } as unknown as ChatIncoming;
    const ignored = (reason: string) => ({
      incoming,
      disposition: "ignore" as const,
      locale: "en-US",
      reason,
    });

    return {
      incoming,
      ignored,
      restore: () => {
        rowSpy.mockRestore();
        privacySpy.mockRestore();
        instanceSpy.mockRestore();
        invalidateUserCache(userDiscId);
        clearMessageProxyExpectationStateForTests();
        clearMessageProxyGuildPresenceStateForTests();
      },
    };
  }

  it("registers the expectation before a pending member fetch so repost and delete signals are not lost", async () => {
    let signalFetchStarted: () => void = () => {};
    const fetchStarted = new Promise<void>((resolve) => {
      signalFetchStarted = resolve;
    });
    let releaseFetch: () => void = () => {};
    const fetchReleased = new Promise<void>((resolve) => {
      releaseFetch = resolve;
    });
    const memberFetch = mock(async () => {
      signalFetchStarted();
      await fetchReleased;
      throw Object.assign(new Error("Unknown Member"), { code: 10007 });
    });
    const fixture = setupOriginal(memberFetch);

    try {
      const pending = evaluateMessageProxyOriginalSpeedbump({
        incoming: fixture.incoming,
        userDiscId,
        isRealUserMessage: true,
        ignored: fixture.ignored,
      });
      await fetchStarted;

      const attestation = {
        serviceId: "pluralkit",
        instanceId: "pluralkit:official",
        proxyMessageId: "proxy-presence-1",
        originalMessageId: "original-presence-1",
        senderDiscordId: userDiscId,
        identity: null,
      };
      expect(findMatchingMessageProxyExpectation(channelId, attestation)).not.toBeNull();
      expect(markMessageProxyOriginalDeleted(channelId, "original-presence-1")).toBe(true);

      releaseFetch();
      const result = await pending;
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(result?.reason).toBe("message_proxy_proxied");
      expect(findMatchingMessageProxyExpectation(channelId, attestation)).not.toBeNull();
    } finally {
      releaseFetch();
      fixture.restore();
    }
  });

  it("releases a still-pending original early when Discord confirms the proxy bot is absent", async () => {
    const previousWaitMs = process.env.MESSAGE_PROXY_WAIT_MS;
    process.env.MESSAGE_PROXY_WAIT_MS = "1000";
    const memberFetch = mock(async () => {
      throw Object.assign(new Error("Unknown Member"), { code: 10007 });
    });
    const fixture = setupOriginal(memberFetch);

    try {
      const pending = evaluateMessageProxyOriginalSpeedbump({
        incoming: fixture.incoming,
        userDiscId,
        isRealUserMessage: true,
        ignored: fixture.ignored,
      });
      const outcome = await Promise.race([
        pending.then((result) => ({ kind: "released" as const, result })),
        new Promise<{ kind: "still_waiting"; result: null }>((resolve) =>
          setTimeout(() => resolve({ kind: "still_waiting", result: null }), 100),
        ),
      ]);

      expect(outcome.kind).toBe("released");
      expect(outcome.result).toBeNull();
      expect(memberFetch).toHaveBeenCalled();
      expect(hasLiveMessageProxyExpectations(channelId)).toBe(false);
    } finally {
      if (previousWaitMs === undefined) delete process.env.MESSAGE_PROXY_WAIT_MS;
      else process.env.MESSAGE_PROXY_WAIT_MS = previousWaitMs;
      fixture.restore();
    }
  });

  it("does not let a slow member fetch extend the configured proxy wait", async () => {
    const previousWaitMs = process.env.MESSAGE_PROXY_WAIT_MS;
    process.env.MESSAGE_PROXY_WAIT_MS = "20";
    let signalFetchStarted: () => void = () => {};
    const fetchStarted = new Promise<void>((resolve) => {
      signalFetchStarted = resolve;
    });
    let releaseFetch: () => void = () => {};
    const fetchReleased = new Promise<void>((resolve) => {
      releaseFetch = resolve;
    });
    const memberFetch = mock(async () => {
      signalFetchStarted();
      await fetchReleased;
      return {};
    });
    const fixture = setupOriginal(memberFetch);

    try {
      const pending = evaluateMessageProxyOriginalSpeedbump({
        incoming: fixture.incoming,
        userDiscId,
        isRealUserMessage: true,
        ignored: fixture.ignored,
      });
      await fetchStarted;
      const outcome = await Promise.race([
        pending.then((result) => ({ kind: "completed" as const, result })),
        new Promise<{ kind: "too_slow"; result: null }>((resolve) =>
          setTimeout(() => resolve({ kind: "too_slow", result: null }), 150),
        ),
      ]);

      releaseFetch();
      expect(outcome.kind).toBe("completed");
      expect(outcome.result).toBeNull();
      expect(hasLiveMessageProxyExpectations(channelId)).toBe(false);
    } finally {
      releaseFetch();
      if (previousWaitMs === undefined) delete process.env.MESSAGE_PROXY_WAIT_MS;
      else process.env.MESSAGE_PROXY_WAIT_MS = previousWaitMs;
      fixture.restore();
    }
  });
});

describe("evaluateChatAdmission message-proxy lookup failure", () => {
  it("keeps an unverifiable webhook on the ordinary path without creating a proxy identity", async () => {
    const guildId = "300000000000000041";
    const channelId = "proxy-thread-1";
    const originalMessageId = "original-message-1";
    const webhookMessageId = "webhook-message-1";
    const webhookAuthorId = "999000000000000001";
    process.env.MESSAGE_PROXY_LOOKUP_TIMEOUT_MS = "600";

    // A live expectation for this channel is what makes admission attempt a lookup.
    createMessageProxyExpectation({
      instance: { serviceId: "pluralkit", instanceId: "pluralkit:official", origin: "https://api.pluralkit.me" },
      channelId,
      originalMessageId,
      senderDiscId: "100000000000000041",
      originalMessage: { id: originalMessageId } as Message,
      originalReference: null,
    });

    const fetchMock = mock(async (_input: RequestInfo | URL, init?: RequestInit) => stallUntilAborted(init?.signal));
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    // A failed attestation must not grant the foreign webhook a host identity or authorization.
    const personasSpy = spyOn(personaRepository, "loadAllForServer").mockResolvedValue([]);
    const privacySpy = spyOn(userRepository, "getPrivacyLevel").mockResolvedValue(PrivacyLevel.MINIMAL);
    const blacklistSpy = spyOn(userRepository, "isBlacklisted").mockResolvedValue(true);
    const instanceSpy = spyOn(messageProxyInstanceRepository, "getEnabled").mockResolvedValue({
      serviceId: "pluralkit",
      instanceId: "pluralkit:official",
      origin: "https://api.pluralkit.me",
      displayName: "PluralKit",
    });
    clearMessageProxyRouteMetricsForTests();

    try {
      const incoming = {
        client: { user: { id: "tomori" } },
        message: {
          id: webhookMessageId,
          channelId,
          guildId,
          content: "hello there",
          webhookId: "webhook-1",
          interaction: null,
          reference: null,
          client: { user: { id: "tomori" } },
          author: { id: webhookAuthorId, bot: true, username: "Mirri" },
          guild: { id: guildId, members: { cache: { get: () => null } } },
          channel: {
            id: channelId,
            type: ChannelType.PublicThread,
            isThread: () => true,
            parentId: "proxy-parent",
            messages: { cache: new Map() },
          },
        },
        isManuallyTriggered: false,
      } as unknown as ChatIncoming;

      const admission = await evaluateChatAdmission(incoming);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(getMessageProxyRouteMetricsSnapshot()).toMatchObject({ timeout_or_error: 1, unmatched: 0 });
      expect(getMessageProxyMessageRecord(webhookMessageId)).toBeNull();
      expect(blacklistSpy).not.toHaveBeenCalled();
      expect(admission.disposition === "run" ? null : admission.reason).toBe("untrusted_webhook");
    } finally {
      for (const spy of [personasSpy, privacySpy, blacklistSpy, instanceSpy]) spy.mockRestore();
      clearMessageProxyExpectationStateForTests();
      clearMessageProxyRouteMetricsForTests();
    }
  });
});

describe("evaluateChatAdmission verified proxy follow-ups", () => {
  const channelId = "proxy-follow-up-thread";

  function stubVerifiedPluralKitRepost(args: {
    hostDiscId: string;
    originalMessageId: string;
    beforeAnswer?: () => Promise<void>;
  }) {
    const fetchSpy = stubGlobalFetch(async () => {
      await args.beforeAnswer?.();
      return Response.json({
        original: args.originalMessageId,
        sender: args.hostDiscId,
        system: { id: "abcdef", uuid: "11111111-2222-4333-8444-555555555555", name: "Lighthouse" },
        member: { id: "ghijkl", uuid: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", name: "Mirri" },
      });
    });
    const spies = [
      spyOn(personaRepository, "loadAllForServer").mockResolvedValue([]),
      spyOn(userRepository, "getPrivacyLevel").mockResolvedValue(PrivacyLevel.MINIMAL),
      spyOn(userRepository, "isBlacklisted").mockResolvedValue(false),
      spyOn(userRepository, "loadByDiscordId").mockResolvedValue(
        createUserRow({ user_disc_id: args.hostDiscId, message_proxy_service: "pluralkit" }),
      ),
      spyOn(messageProxyInstanceRepository, "getEnabled").mockResolvedValue({
        serviceId: "pluralkit",
        instanceId: "pluralkit:official",
        origin: "https://api.pluralkit.me",
        displayName: "PluralKit",
      }),
      spyOn(messageProxyRepository, "persistAttestedIdentity").mockResolvedValue({
        userRow: createUserRow({ user_id: undefined, user_disc_id: "pk:ghijkl", user_nickname: "Mirri" }),
        namespace: {
          message_proxy_namespace_id: 51,
          service_id: "pluralkit",
          instance_id: "pluralkit:official",
          namespace_key: "abcdef",
        },
        identity: { message_proxy_identity_id: 61, message_proxy_namespace_id: 51, external_identity_id: 71 },
        isNewIdentity: false,
      }),
    ];
    return {
      fetchSpy,
      restore: () => {
        for (const spy of [fetchSpy, ...spies]) spy.mockRestore();
        invalidateUserCache(args.hostDiscId);
        channelLocks.clear();
        StreamOrchestrator.clearStopRequest(channelId);
        clearMessageProxyExpectationStateForTests();
        clearPluralKitApiStateForTests();
      },
    };
  }

  function holdOriginal(hostDiscId: string, originalMessageId: string) {
    return createMessageProxyExpectation({
      instance: { serviceId: "pluralkit", instanceId: "pluralkit:official", origin: "https://api.pluralkit.me" },
      channelId,
      originalMessageId,
      senderDiscId: hostDiscId,
      originalMessage: { id: originalMessageId, author: { id: hostDiscId, bot: false } } as Message,
      originalReference: null,
    });
  }

  function makeRepostIncoming(guildId: string, repostMessageId: string, overrides: Partial<ChatIncoming> = {}) {
    return {
      client: { user: { id: "tomori" } },
      message: {
        id: repostMessageId,
        channelId,
        guildId,
        content: "and one more thing",
        webhookId: "pk-webhook",
        interaction: null,
        reference: null,
        components: [],
        mentions: { users: { has: () => false }, roles: { size: 0 } },
        client: { user: { id: "tomori" } },
        author: { id: "999000000000000061", bot: true, username: "Mirri", avatar: null },
        guild: { id: guildId, members: { cache: { get: () => null } } },
        channel: {
          id: channelId,
          type: ChannelType.PublicThread,
          isThread: () => true,
          parentId: "proxy-parent",
          messages: { cache: new Map() },
        },
      },
      isFromQueue: false,
      isManuallyTriggered: false,
      ...overrides,
    } as unknown as ChatIncoming;
  }

  function lockHostTurn(hostDiscId: string, activeMessageId = "active-host-turn") {
    const lockEntry = getOrCreateChannelLockEntry(channelId, "unused");
    acquireChannelLockForTurn(lockEntry, {
      messageId: activeMessageId,
      userDiscId: hostDiscId,
      isPersonaJob: false,
      isCommandTriggered: false,
    });
    setActiveChannelTurnState(lockEntry, { followUpEligible: true });
    return lockEntry;
  }

  it("interrupts a verified repost from the same member and replays it as the host", async () => {
    const guildId = "300000000000000061";
    const hostDiscId = "100000000000000061";
    const stubs = stubVerifiedPluralKitRepost({ hostDiscId, originalMessageId: "200000000000000061" });
    try {
      holdOriginal(hostDiscId, "200000000000000061");
      const activeExpectation = holdOriginal(hostDiscId, "original-active-member");
      markMessageProxyExpectationProxied(activeExpectation);
      rememberMessageProxyMessage({
        messageDiscId: "active-member-turn",
        channelId,
        expectation: activeExpectation,
        identityUserDiscId: "pk:aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
      });
      const lockEntry = lockHostTurn(hostDiscId, "active-member-turn");

      const admission = await evaluateChatAdmission(makeRepostIncoming(guildId, "repost-follow-up-1"));

      expect(admission.disposition === "run" ? null : admission.reason).toBe("locked_follow_up_queued");
      expect(StreamOrchestrator.isFollowUpRequest(channelId)).toBe(true);

      const replayed: QueuedMessage[] = [];
      releaseChannelLockAndReplayQueue({
        channelId,
        lockEntry,
        completedMessageId: "active-host-turn",
        processQueuedMessage: async (queued) => {
          replayed.push(queued);
        },
      });
      await new Promise((resolve) => setTimeout(resolve, 10));
      const [followUp] = replayed;
      if (!followUp) throw new Error("The verified repost was not replayed");

      const lookupsBeforeReplay = stubs.fetchSpy.mock.calls.length;
      const replay = await evaluateChatAdmission(
        makeRepostIncoming(guildId, followUp.message.id, {
          isFromQueue: true,
          isManuallyTriggered: followUp.isManuallyTriggered,
          textQuotaUserDiscId: followUp.textQuotaUserDiscId,
        }),
      );

      // The replayed turn answers as the host account from the confirmed record, without a
      // second PluralKit lookup that could fail and strip the member's identity.
      expect(replay.disposition === "run" ? replay.userDiscId : replay.reason).toBe(hostDiscId);
      expect(stubs.fetchSpy.mock.calls.length).toBe(lookupsBeforeReplay);
    } finally {
      stubs.restore();
    }
  });

  it("does not interrupt a turn that ended while the repost was still being verified", async () => {
    const guildId = "300000000000000062";
    const hostDiscId = "100000000000000062";
    let signalLookupStarted: () => void = () => {};
    const lookupStarted = new Promise<void>((resolve) => {
      signalLookupStarted = resolve;
    });
    let answerLookup: () => void = () => {};
    const lookupAnswered = new Promise<void>((resolve) => {
      answerLookup = resolve;
    });
    const stubs = stubVerifiedPluralKitRepost({
      hostDiscId,
      originalMessageId: "200000000000000062",
      beforeAnswer: async () => {
        signalLookupStarted();
        await lookupAnswered;
      },
    });
    try {
      holdOriginal(hostDiscId, "200000000000000062");
      const lockEntry = lockHostTurn(hostDiscId);

      const pendingAdmission = evaluateChatAdmission(makeRepostIncoming(guildId, "repost-follow-up-2"));
      await lookupStarted;
      releaseChannelLockAndReplayQueue({
        channelId,
        lockEntry,
        completedMessageId: "active-host-turn",
        processQueuedMessage: async () => {},
      });
      answerLookup();
      const admission = await pendingAdmission;

      expect(admission.disposition === "run" ? admission.userDiscId : admission.reason).toBe(hostDiscId);
      expect(StreamOrchestrator.isFollowUpRequest(channelId)).toBe(false);
      expect(lockEntry.messageQueue).toHaveLength(0);
    } finally {
      stubs.restore();
    }
  });
});

describe("channel turn ownership", () => {
  const channelId = "natural-stop-channel";
  const guildId = "300000000000000071";
  const speakerId = "100000000000000071";
  const otherMemberId = "100000000000000072";
  const matrixHookId = "matrix-hook";
  let privacyGate: Promise<void> | undefined;
  let onPrivacyLookup: (() => void) | undefined;
  let personas: ReturnType<typeof createPersona>[] = [];
  let spies: Array<{ mockRestore: () => void }> = [];

  beforeEach(() => {
    for (const id of [speakerId, otherMemberId, matrixHookId]) invalidateUserCache(id);
    clearWebhookIdentityCache();
    tomoriStateCache.clearTomoriStateCache();
    personas = [];
    spies = [
      spyOn(personaRepository, "loadAllForServer").mockImplementation(async () => personas),
      spyOn(userRepository, "getPrivacyLevel").mockImplementation(async () => {
        onPrivacyLookup?.();
        await privacyGate;
        return PrivacyLevel.MINIMAL;
      }),
      spyOn(userRepository, "isBlacklisted").mockResolvedValue(false),
      spyOn(userRepository, "loadByDiscordId").mockResolvedValue(null),
      spyOn(serverRepository, "loadManagedWebhookByChannelAndWebhookId").mockImplementation(
        async (managedChannelId, webhookId) =>
          webhookId === matrixHookId
            ? {
                managed_webhook_id: 1,
                guild_disc_id: guildId,
                channel_disc_id: managedChannelId,
                webhook_disc_id: webhookId,
                kind: "shared_channel",
                avatar_fingerprint: null,
                discord_avatar_hash: null,
                webhook_token: Buffer.from("fixture"),
                key_version: 1,
              }
            : null,
      ),
    ];
  });
  afterEach(() => {
    for (const spy of spies) spy.mockRestore();
    privacyGate = undefined;
    onPrivacyLookup = undefined;
    channelLocks.delete(channelId);
    StreamOrchestrator.clearStopRequest(channelId);
    clearWebhookIdentityCache();
    tomoriStateCache.clearTomoriStateCache();
  });

  function channelMessage(args: { id: string; authorId: string; content: string; matrixUsername?: string }) {
    return {
      id: args.id,
      channelId,
      guildId,
      content: args.content,
      webhookId: args.matrixUsername ? args.authorId : null,
      interaction: null,
      reference: null,
      embeds: [],
      attachments: new Map(),
      components: [],
      mentions: { users: new Map(), roles: new Map(), everyone: false },
      client: { user: { id: "tomori" } },
      author: { id: args.authorId, bot: Boolean(args.matrixUsername), username: args.matrixUsername ?? "member" },
      guild: { id: guildId, members: { cache: { get: () => null } } },
      channel: {
        id: channelId,
        type: ChannelType.PublicThread,
        isThread: () => true,
        parentId: "natural-stop-parent",
        messages: { cache: new Map() },
      },
    } as unknown as Message;
  }

  function admit(message: Message) {
    return evaluateChatAdmission({
      client: { user: { id: "tomori" } },
      message,
      isFromQueue: false,
      isManuallyTriggered: false,
    } as unknown as ChatIncoming);
  }

  function lockTurn(ownerId: string) {
    const lockEntry = getOrCreateChannelLockEntry(channelId, guildId);
    acquireChannelLockForTurn(lockEntry, {
      messageId: "active-turn",
      userDiscId: ownerId,
      isPersonaJob: false,
      isCommandTriggered: false,
    });
    setActiveChannelTurnState(lockEntry, { followUpEligible: true });
    const streamKill = mock(() => {});
    lockEntry.activeStreamKill = streamKill;
    const discarded: string[] = [];
    const onQueueDiscard = (reason: string) => {
      discarded.push(reason);
    };
    lockEntry.messageQueue = [
      {
        message: channelMessage({ id: "queued-member", authorId: otherMemberId, content: "tomori hi" }),
        onQueueDiscard,
      },
      { message: channelMessage({ id: "queued-persona", authorId: "tomori", content: "next" }), isPersonaJob: true },
    ];
    return { lockEntry, streamKill, discarded, turnSignal: lockEntry.activeTurnAbortController?.signal };
  }

  function reasonOf(admission: Awaited<ReturnType<typeof evaluateChatAdmission>>) {
    return admission.disposition === "run" ? "run" : admission.reason;
  }

  it("queues simultaneous admissions without replacing the active turn and replays them once in order", async () => {
    personas = [createPersona()];
    const release = Promise.withResolvers<void>();
    const planned: [string, boolean, string | undefined][] = [];
    spies.push(
      spyOn(planner, "planChatTurns").mockImplementation(async (lockedTurn) => {
        const { message, isFromQueue } = lockedTurn.admission.incoming;
        planned.push([message.id, isFromQueue, lockedTurn.admission.userDiscId]);
        await release.promise;
        return { lockedTurn, turns: [] };
      }),
    );
    const ids = ["first", "second", "third"];
    const replayed = Promise.withResolvers<void>();
    const completed: string[] = [];
    const discarded = mock(() => {});
    const requests = ids.map((id) => {
      const message = channelMessage({ id, authorId: speakerId, content: "Hi Mirri" });
      return tomoriChat({
        client: message.client,
        message,
        isFromQueue: false,
        isManuallyTriggered: true,
        restartsPersonaChain: true,
        manualTriggerInvoker: { userDiscId: otherMemberId, username: "Juno" },
        onGenerationResult: () => {
          completed.push(id);
          if (id === ids.at(-1)) replayed.resolve();
        },
        onQueueDiscard: discarded,
      });
    });

    await new Promise<void>((resolve) => setImmediate(resolve));
    const entry = channelLocks.get(channelId);
    const active = entry?.currentMessageId;
    const pending = entry?.messageQueue.map(({ message, textQuotaUserDiscId }) => [message.id, textQuotaUserDiscId]);
    release.resolve();
    const dispositions = await Promise.all(requests);

    expect(active).toBe("first");
    expect(pending).toEqual(ids.slice(1).map((id) => [id, otherMemberId]));
    expect(dispositions).toEqual(["run", "queued", "queued"]);
    await replayed.promise;
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(entry?.isLocked).toBe(false);
    expect(planned).toEqual(ids.map((id) => [id, id !== "first", otherMemberId]));
    expect(completed).toEqual(ids);
    expect(discarded).not.toHaveBeenCalled();
  });

  it("runs a contender when the owner finishes during the busy channel checks", async () => {
    personas = [createPersona()];
    const lockEntry = getOrCreateChannelLockEntry(channelId, guildId);
    acquireChannelLockForTurn(lockEntry, {
      messageId: "active-turn",
      userDiscId: speakerId,
      isPersonaJob: false,
      isCommandTriggered: false,
    });
    spies.push(
      spyOn(guards, "evaluateChatAccess").mockResolvedValue({
        whitelistStatus: null,
        personalSpotlightStatus: null,
        allowedPersonaIds: null,
        blockedPersonaIds: new Set(),
        rejectedByWhitelist: false,
      }),
      spyOn(guards, "rejectOnMessageTriggerCooldown").mockImplementation(async () => {
        releaseChannelLockAndReplayQueue({
          channelId,
          lockEntry,
          completedMessageId: "active-turn",
          processQueuedMessage: async () => {},
        });
        return false;
      }),
    );
    const message = channelMessage({ id: "next-turn", authorId: otherMemberId, content: "Hi Mirri" });
    const admission = await evaluateChatAdmission(
      normalizeChatInvocation({ client: message.client, message, isFromQueue: false, isManuallyTriggered: true }),
    );
    expect(admission.disposition).toBe("run");
    expect(lockEntry.messageQueue).toHaveLength(0);
  });

  it("kills the speaker's turn on a standalone stop phrase, clears the queue, and replays nothing", async () => {
    personas = [
      createPersona({ trigger_words: ["Tomori", "トモリ"] }),
      createPersona({ persona_id: 2, persona_nickname: "Mirri", is_alter: true, trigger_words: ["Mirri"] }),
    ];
    for (const content of [
      "stop",
      "Wait...",
      "  that’s   ENOUGH!  ",
      "もういいよ。",
      "tomori, stop!",
      "<@tomori> stop",
      "stop mirri",
      "stop, Mirri.",
      "トモリ、待って",
    ]) {
      const { lockEntry, streamKill, discarded, turnSignal } = lockTurn(speakerId);
      const admission = await admit(channelMessage({ id: "stop-message", authorId: speakerId, content }));
      const stopRegistered = StreamOrchestrator.hasStopRequest(channelId);
      const replay = mock(async () => {});
      releaseChannelLockAndReplayQueue({
        channelId,
        lockEntry,
        completedMessageId: "active-turn",
        processQueuedMessage: replay,
      });
      await new Promise<void>((resolve) => setImmediate(resolve));

      expect({
        content,
        reason: reasonOf(admission),
        aborted: turnSignal?.aborted,
        streamKills: streamKill.mock.calls.length,
        stopRegistered,
        stopAfterRelease: StreamOrchestrator.hasStopRequest(channelId),
        discarded,
        queued: lockEntry.messageQueue.length,
        replayed: replay.mock.calls.length,
      }).toEqual({
        content,
        reason: "locked_natural_stop_requested",
        aborted: true,
        streamKills: 1,
        stopRegistered: true,
        stopAfterRelease: false,
        discarded: ["channel_queue_cleared"],
        queued: 0,
        replayed: 0,
      });
      channelLocks.delete(channelId);
    }
  });

  it("posts the /kill billing notice only when a stop phrase kills a media generation", async () => {
    const notices = spyOn(embedHelper, "sendStandardEmbed").mockResolvedValue(undefined);
    spies.push(notices);
    for (const activeToolName of ["generate_image", "web_search"]) {
      const { lockEntry } = lockTurn(speakerId);
      lockEntry.activeToolName = activeToolName;
      await admit(channelMessage({ id: "stop-message", authorId: speakerId, content: "stop" }));
      channelLocks.delete(channelId);
      StreamOrchestrator.clearStopRequest(channelId);
    }

    expect(notices).toHaveBeenCalledTimes(1);
    expect(notices.mock.calls[0]?.[2]).toMatchObject({
      titleKey: "commands.kill.success_title",
      footerKey: "commands.kill.media_generation_billing_footer",
    });
  });

  it("drops persona jobs the killed turn tries to queue while it winds down", async () => {
    const { lockEntry, turnSignal } = lockTurn(speakerId);
    await admit(channelMessage({ id: "stop-message", authorId: speakerId, content: "stop" }));
    const anchor = channelMessage({ id: "planned-turn", authorId: speakerId, content: "tomori and mirri" });
    queuePersonaJobsAtFront({
      lockEntry,
      message: anchor,
      personaJobs: [{ personaName: "Mirri", selectedPersonaId: 5 }],
      triggeredPersonaIds: [5],
      textQuotaSource: "user",
      textQuotaTriggerKey: "planned-turn",
      textQuotaUserDiscId: speakerId,
    });
    queueScenePersonaJobsAtFront({
      lockEntry,
      message: anchor,
      sceneJobs: [
        {
          personaName: "Mirri",
          selectedPersonaId: 5,
          sceneTurn: { commandId: "scene", sequence: [], turnIndex: 1, totalTurns: 2 },
          manualSystemPrompt: "Continue the scene.",
          textQuotaTriggerKey: "planned-turn:scene",
        },
      ],
      triggeredPersonaIds: [5],
      textQuotaSource: "user",
      textQuotaUserDiscId: speakerId,
    });
    const replay = mock(async () => {});
    releaseChannelLockAndReplayQueue({
      channelId,
      lockEntry,
      completedMessageId: "active-turn",
      processQueuedMessage: replay,
    });
    await new Promise<void>((resolve) => setImmediate(resolve));

    expect(turnSignal?.aborted).toBe(true);
    expect(replay).not.toHaveBeenCalled();
  });

  it("leaves the turn running for a correction, another member, or a shared Matrix webhook", async () => {
    const cases = [
      {
        label: "correction from the speaker",
        owner: speakerId,
        message: channelMessage({ id: "correction", authorId: speakerId, content: "wait, I meant tomorrow" }),
        reason: "locked_follow_up_queued",
        queued: 3,
      },
      {
        label: "affirmation from the speaker",
        owner: speakerId,
        message: channelMessage({ id: "affirmation", authorId: speakerId, content: "that's fine" }),
        reason: "locked_follow_up_queued",
        queued: 3,
      },
      {
        label: "another member",
        owner: speakerId,
        message: channelMessage({ id: "other-stop", authorId: otherMemberId, content: "stop" }),
        reason: "locked_no_persona_state",
        queued: 2,
      },
      {
        label: "another Matrix user on the owner's bridge webhook",
        owner: matrixHookId,
        message: channelMessage({
          id: "matrix-stop",
          authorId: matrixHookId,
          content: "stop",
          matrixUsername: "[Matrix|@juno:example.org] Juno",
        }),
        reason: "locked_no_persona_state",
        queued: 2,
      },
    ];

    for (const testCase of cases) {
      const { lockEntry, streamKill, discarded, turnSignal } = lockTurn(testCase.owner);
      const admission = await admit(testCase.message);
      expect({
        label: testCase.label,
        reason: reasonOf(admission),
        aborted: turnSignal?.aborted,
        streamKills: streamKill.mock.calls.length,
        discarded,
        queued: lockEntry.messageQueue.length,
      }).toEqual({
        label: testCase.label,
        reason: testCase.reason,
        aborted: false,
        streamKills: 0,
        discarded: [],
        queued: testCase.queued,
      });
      channelLocks.delete(channelId);
      StreamOrchestrator.clearStopRequest(channelId);
    }
  });

  it("consumes a stop whose turn ended during admission without touching the speaker's next turn", async () => {
    let releaseGate: () => void = () => {};
    privacyGate = new Promise<void>((resolve) => {
      releaseGate = resolve;
    });
    const lookupStarted = new Promise<void>((resolve) => {
      onPrivacyLookup = resolve;
    });
    const first = lockTurn(speakerId);

    const pendingAdmission = admit(channelMessage({ id: "late-stop", authorId: speakerId, content: "stop" }));
    await lookupStarted;
    releaseChannelLockAndReplayQueue({
      channelId,
      lockEntry: first.lockEntry,
      completedMessageId: "active-turn",
      processQueuedMessage: async () => {},
    });
    const successor = lockTurn(speakerId);
    releaseGate();
    const admission = await pendingAdmission;

    expect(reasonOf(admission)).toBe("locked_natural_stop_requested");
    expect(successor.turnSignal?.aborted).toBe(false);
    expect(successor.streamKill).not.toHaveBeenCalled();
    expect(successor.lockEntry.messageQueue).toHaveLength(2);
    expect(StreamOrchestrator.hasStopRequest(channelId)).toBe(false);
  });
});

describe("shutdown chat admission", () => {
  let draining = false;
  const gate = spyOn(shutdownState, "isDraining").mockImplementation(() => draining);
  beforeEach(() => {
    draining = false;
  });
  afterEach(() => {
    draining = false;
  });
  afterAll(() => gate.mockRestore());

  it("rejects new turns immediately, including queued and persona invocations", async () => {
    draining = true;
    for (const options of [{}, { isFromQueue: true }, { isPersonaJob: true }, { skipLock: true }]) {
      const incoming = {
        ...makeDmIncoming({ authorDiscId: "100000000000000025", recipientDiscId: "100000000000000025" }),
        ...options,
      };
      expect(await evaluateChatAdmission(incoming)).toMatchObject({ disposition: "ignore", reason: "shutdown" });
    }
  });

  it("rejects admission that completed before shutdown at the lock boundary", async () => {
    const incoming = makeDmIncoming({ authorDiscId: "100000000000000025", recipientDiscId: "100000000000000025" });
    const admission: RunnableChatAdmission = {
      incoming,
      disposition: "run",
      locale: "en-US",
      client: incoming.client,
      message: incoming.message,
      channel: incoming.message.channel,
      referencedMessage: null,
    };
    const run = mock(async () => {});
    draining = true;
    await runWithChannelLock(admission, run, {
      processQueuedMessage: async () => {},
    });
    expect(run).not.toHaveBeenCalled();
  });

  it("suppresses persona jobs and queued replay on release", async () => {
    const incoming = makeDmIncoming({ authorDiscId: "100000000000000025", recipientDiscId: "100000000000000025" });
    const channelId = incoming.message.channel.id;
    const entry = getOrCreateChannelLockEntry(channelId, "300000000000000035");
    const discard = mock(() => {});
    const replay = mock(async () => {});
    entry.messageQueue.push({ message: incoming.message, isPersonaJob: true, onQueueDiscard: discard });
    acquireChannelLockForTurn(entry, {
      messageId: "active",
      userDiscId: "100000000000000025",
      isPersonaJob: false,
      isCommandTriggered: false,
    });
    draining = true;
    try {
      queuePersonaJobsAtFront({
        lockEntry: entry,
        message: incoming.message,
        personaJobs: [{ personaName: "Mirri", selectedPersonaId: 5 }],
        triggeredPersonaIds: [5],
        textQuotaSource: "user",
        textQuotaTriggerKey: "turn",
        textQuotaUserDiscId: "100000000000000025",
      });
      expect(entry.messageQueue).toHaveLength(1);
      releaseChannelLockAndReplayQueue({
        channelId,
        lockEntry: entry,
        completedMessageId: "active",
        processQueuedMessage: replay,
      });
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(replay).not.toHaveBeenCalled();
      expect(discard).toHaveBeenCalledTimes(1);
      expect(entry.messageQueue).toHaveLength(0);
    } finally {
      channelLocks.delete(channelId);
    }
  });

  it("lets an existing turn finish a re-entry during drain but blocks it after abort", async () => {
    const incoming = makeDmIncoming({ authorDiscId: "100000000000000025", recipientDiscId: "100000000000000025" });
    const channelId = incoming.message.channel.id;
    const admission: RunnableChatAdmission = {
      incoming,
      disposition: "run",
      locale: "en-US",
      client: incoming.client,
      message: incoming.message,
      channel: incoming.message.channel,
      referencedMessage: null,
    };
    const options = { processQueuedMessage: async () => {} };
    const retry = mock(async () => "completed");
    try {
      await runWithChannelLock(
        admission,
        async () => {
          draining = true;
          const reentry = { ...admission, incoming: { ...incoming, skipLock: true } };
          expect(await runWithChannelLock(reentry, retry, options)).toBe("completed");
          channelLocks.get(channelId)?.activeTurnAbortController?.abort();
          expect(await runWithChannelLock(reentry, retry, options)).toBeUndefined();
          expect(retry).toHaveBeenCalledTimes(1);
        },
        options,
      );
      expect(channelLocks.get(channelId)?.isLocked).toBe(false);
    } finally {
      channelLocks.delete(channelId);
    }
  });

  it("suppresses replay already scheduled before draining began", async () => {
    const incoming = makeDmIncoming({ authorDiscId: "100000000000000025", recipientDiscId: "100000000000000025" });
    const channelId = incoming.message.channel.id;
    const entry = getOrCreateChannelLockEntry(channelId, "300000000000000035");
    const discard = mock(() => {});
    const replay = mock(async () => {});
    entry.messageQueue.push({ message: incoming.message, onQueueDiscard: discard });
    try {
      releaseChannelLockAndReplayQueue({
        channelId,
        lockEntry: entry,
        completedMessageId: "active",
        processQueuedMessage: replay,
      });
      draining = true;
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(replay).not.toHaveBeenCalled();
      expect(discard).toHaveBeenCalledTimes(1);
      expect(entry.pendingHistoryReplay).toBeUndefined();
    } finally {
      channelLocks.delete(channelId);
    }
  });
});

describe("handleChatDisposition blocked metric", () => {
  it("counts blocked direct addresses but not ordinary chatter or ignored messages", async () => {
    const metricSpy = spyOn(log, "metric").mockImplementation(() => {});
    const mentionsBot = new Map([["tomori", {}]]);
    const cases = [
      { label: "blocked mention", disposition: "blocked", mentions: mentionsBot, manual: false, counted: true },
      { label: "blocked manual trigger", disposition: "blocked", mentions: new Map(), manual: true, counted: true },
      { label: "blocked chatter", disposition: "blocked", mentions: new Map(), manual: false, counted: false },
      { label: "ignored mention", disposition: "ignore", mentions: mentionsBot, manual: false, counted: false },
    ] as const;
    const failures = collectCaseFailures();

    try {
      for (const testCase of cases) {
        metricSpy.mockClear();
        await handleChatDisposition({
          incoming: {
            client: { user: { id: "tomori" } },
            message: {
              guildId: "300000000000000041",
              channelId: "300000000000000042",
              mentions: { users: testCase.mentions },
            },
            isManuallyTriggered: testCase.manual,
          } as unknown as ChatIncoming,
          disposition: testCase.disposition,
          locale: "en-US",
          reason: "bot_timed_out_in_guild",
        });
        failures.check(testCase.label, () => {
          if (testCase.counted) {
            expect(metricSpy).toHaveBeenCalledWith("chat_admission_blocked", {
              reason: "bot_timed_out_in_guild",
              guildId: "300000000000000041",
              channelId: "300000000000000042",
            });
          } else {
            expect(metricSpy).not.toHaveBeenCalled();
          }
        });
      }
      failures.expectNoFailures();
    } finally {
      metricSpy.mockRestore();
    }
  });
});
