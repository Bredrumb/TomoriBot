import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from "bun:test";
import { ChannelType, type Client, type Message } from "discord.js";
import { PrivacyLevel, savedProviderConfigSchema, userSavedProviderConfigSchema } from "@/types/db/schema";
import { DatabaseUnavailableError } from "@/types/errors";
import { channelLocks, getOrCreateChannelLockEntry } from "@/utils/chat/channelQueue";
import { stubAllShardOwnership } from "../../helpers/shardOwnership";
import * as credentials from "@/utils/provider/credentialResolver";
import * as embeds from "@/utils/discord/embedHelper";
import * as guards from "@/utils/chat/admissionGuards";
import * as blockCache from "@/utils/cache/personaUserBlockCache";
import * as stateCache from "@/utils/cache/tomoriStateCache";
import * as userCache from "@/utils/cache/userCache";
import * as triggers from "@/utils/chat/triggerProcessor";
import * as replyDecision from "@/utils/chat/replyDecision";
import * as nudgeCache from "@/modules/natural-nudges/runtime/configCache";
import { naturalNudgeRepository } from "@/modules/natural-nudges/db/repositories";
import { defaultServerNaturalNudgeConfig } from "@/modules/natural-nudges/db/types";
import * as textModels from "@/utils/provider/textModelSelection";
import { serverRepository } from "@/utils/db/repositories/ServerRepository";
import { userNamingRepository } from "@/utils/db/repositories/UserNamingRepository";
import { evaluateChatAdmission, normalizeChatInvocation } from "@/utils/chat/admission";
import type { ChatTurn, LockedChatTurn, TomoriChatInput } from "@/utils/chat/types";
import { claimCredentialRefusalNotice, cleanupTextQuotaTriggerStates } from "@/utils/chat/textQuotaState";
import {
  createSelfReplyChain,
  getSelfReplyChainState,
  startSelfReplyChain,
  trackChainedPost,
  updateSelfReplyChainState,
} from "@/utils/chat/selfReplyState";
import { createPersona, createUserRow } from "../../helpers/fixtures";
import { createScopedModuleMocker, stubLogMembers } from "../../helpers/mockSurface";

let resolutions: Array<credentials.ResolvedCredentials | Error> = [];
const recordDirectChat = nudgeCache.recordNaturalNudgeDirectChat;
const send = mock(async () => undefined);
const resolve = mock(async () => {
  const result = resolutions.shift();
  if (result instanceof Error) throw result;
  if (!result) throw new Error("Unexpected credential resolution");
  return result;
});
const scoped = createScopedModuleMocker(mock, {
  "@/utils/provider/credentialResolver": credentials,
  "@/utils/discord/embedHelper": embeds,
});
scoped.module("@/utils/provider/credentialResolver", () => ({
  ...credentials,
  resolveCapabilityCredentials: resolve,
  resolvePersonalCapabilityCredentials: async () => {
    const next = resolutions[0];
    return next instanceof Error || next?.source === "personal" ? resolve() : null;
  },
}));
scoped.module("@/utils/discord/embedHelper", () => ({ ...embeds, sendStandardEmbed: send }));
stubLogMembers({ info: () => undefined, warn: () => undefined });
const { planChatTurns, resolveTextCredentialPolicy } = await import("@/utils/chat/turnPlanner");

function resolved(source: "server" | "personal"): credentials.ResolvedCredentials {
  const row = {
    provider: "openrouter",
    llm_disabled_params: [],
    llm_logit_biases: [],
    fallback_model_refs: [],
    api_key: Buffer.from("fixture-encrypted-key"),
    llm_id: 1,
    diffusion_model_id: null,
    embedding_model_id: null,
    nai_diffusion_model_id: null,
    nai_preset_name: null,
  };
  return {
    source,
    provider: "openrouter",
    apiKey: "fixture-key",
    keyVersion: 1,
    savedConfig:
      source === "server"
        ? savedProviderConfigSchema.parse({ ...row, server_id: 1 })
        : userSavedProviderConfigSchema.parse({
            ...row,
            user_id: 1,
            enabled_capabilities: ["text"],
            assigned_capabilities: ["text"],
          }),
  };
}

const user = createUserRow();
const personas = [createPersona(), createPersona({ persona_id: 2, persona_lineage_id: 102, is_alter: true })];
let sequence = 0;
function lockedTurn(): LockedChatTurn {
  const client = { user: { id: "fixture-bot" } } as Client;
  const channel = { id: "fixture-channel", isThread: () => false };
  const message = {
    id: `fixture-trigger-${sequence++}`,
    channel,
    client,
    author: { id: user.user_disc_id, username: "Juno", bot: false },
    content: "Mirri, Juno",
    mentions: { users: new Map() },
    webhookId: null,
    guild: null,
  } as unknown as Message;
  const incoming = normalizeChatInvocation({ client, message, isFromQueue: false });
  return {
    channelId: channel.id,
    lockedAt: Date.now(),
    queueDepth: 0,
    skipLock: false,
    admission: {
      incoming,
      disposition: "run",
      client,
      message,
      channel: message.channel,
      locale: "en-US",
      isDMChannel: false,
      tomoriState: personas[0],
      allPersonas: personas,
      referencedMessage: null,
    },
  };
}

const restores: Array<{ mockRestore(): void }> = [];
beforeEach(() => {
  resolve.mockClear();
  send.mockClear();
  resolutions = [];
  restores.push(
    spyOn(nudgeCache, "recordNaturalNudgeDirectChat").mockResolvedValue(undefined),
    spyOn(nudgeCache, "readNaturalNudgeGate").mockResolvedValue({
      serverId: personas[0].server_id,
      config: defaultServerNaturalNudgeConfig(personas[0].server_id),
      channelIds: new Set(["fixture-channel"]),
      heat: 10,
    }),
    spyOn(textModels, "resolveServerTextModel").mockImplementation(async (state) => state.persona_llm ?? state.llm),
    spyOn(stateCache, "getCachedAllPersonas").mockResolvedValue(personas),
    spyOn(userCache, "getCachedUserRow").mockResolvedValue(user),
    spyOn(userCache, "getCachedBlacklistStatus").mockResolvedValue(false),
    spyOn(userCache, "getCachedPrivacyLevel").mockResolvedValue(PrivacyLevel.MINIMAL),
    spyOn(guards, "validateDirectChatTrigger").mockResolvedValue({
      shouldContinue: true,
      isReplyToBot: false,
      replyPersona: null,
      isBotMentioned: true,
      isDirectUserIntent: true,
      isUserImpersonation: false,
    }),
    spyOn(guards, "evaluateChatAccess").mockResolvedValue({
      whitelistStatus: null,
      personalSpotlightStatus: null,
      allowedPersonaIds: null,
      blockedPersonaIds: new Set(),
      rejectedByWhitelist: false,
    }),
    spyOn(guards, "enforceGlobalRateLimit").mockResolvedValue(true),
    spyOn(guards, "enforceServerTriggerCooldownForAdmission").mockResolvedValue(true),
    spyOn(guards, "checkTextQuotaForAdmission").mockResolvedValue({ allowed: true, state: null }),
    spyOn(triggers, "determineMatchingPersonas").mockReturnValue(personas),
    spyOn(replyDecision, "shouldBotReply").mockReturnValue(true),
    spyOn(userNamingRepository, "loadPreferences").mockResolvedValue(new Map()),
  );
});
afterEach(() => {
  for (const spy of restores.splice(0).reverse()) spy.mockRestore();
});

function policyParams() {
  const turn = lockedTurn();
  return {
    tomoriState: personas[0],
    userRow: user,
    channel: turn.admission.channel,
    locale: "en-US",
    isDMChannel: false,
    isUserImpersonation: false,
    borrowsTriggerMessage: false,
    shouldSurfaceUserErrors: true,
    refusalNoticeKey: turn.admission.message.id,
  };
}

describe("text credential admission", () => {
  it("preserves resolved personal and server routes", async () => {
    for (const source of ["personal", "server"] as const) {
      resolutions.push(resolved(source));
      expect(await resolveTextCredentialPolicy(policyParams())).toMatchObject({
        source,
        personalRoutingUserId: user.user_id,
        personalTextProvider: source === "personal" ? "openrouter" : null,
      });
    }
  });

  it("bills a borrowed trigger's owner, never the anchor message's author", async () => {
    for (const owner of [77, null]) {
      resolutions.push(resolved("server"));
      expect(
        await resolveTextCredentialPolicy({
          ...policyParams(),
          borrowsTriggerMessage: true,
          borrowedTurnOwnerUserId: owner,
        }),
      ).toMatchObject({ personalRoutingUserId: owner });
    }
  });

  it("shows one credential refusal per trigger across failure categories and personas", async () => {
    for (const error of [
      new DatabaseUnavailableError("fixture-unavailable"),
      new credentials.PersonalProviderRequiredError("text"),
      new credentials.CredentialUnavailableError("openrouter", "text", "no_saved_config"),
      new credentials.CredentialUnavailableError("openrouter", "text", "decryption_failed", "personal"),
    ]) {
      const params = policyParams();
      const before = send.mock.calls.length;
      resolutions.push(error, error);
      expect(await resolveTextCredentialPolicy(params)).toBeNull();
      expect(await resolveTextCredentialPolicy({ ...params, tomoriState: personas[1] })).toBeNull();
      expect(send.mock.calls.length - before).toBe(1);
    }
  });

  it("does not claim the notice for passive failures", async () => {
    const params = policyParams();
    const error = new credentials.PersonalProviderRequiredError("text");
    resolutions.push(error, error);
    expect(await resolveTextCredentialPolicy({ ...params, shouldSurfaceUserErrors: false })).toBeNull();
    expect(send).not.toHaveBeenCalled();
    expect(await resolveTextCredentialPolicy(params)).toBeNull();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("expires credential notices with trigger state cleanup", () => {
    const key = policyParams().refusalNoticeKey;
    const now = Date.now();
    const clock = spyOn(Date, "now").mockReturnValue(now);
    try {
      expect(claimCredentialRefusalNotice(key)).toBe(true);
      expect(claimCredentialRefusalNotice(key)).toBe(false);
      clock.mockReturnValue(now + 10 * 60 * 1000);
      cleanupTextQuotaTriggerStates();
      expect(claimCredentialRefusalNotice(key)).toBe(true);
    } finally {
      clock.mockRestore();
    }
  });
});

describe("per-persona planning", () => {
  it.each([false, true])("skips jailed manual and borrowed turns before quota (borrowed %p)", async (borrowed) => {
    const turn = lockedTurn();
    turn.admission.allPersonas = [personas[0], { ...personas[1], jailed_until: new Date(Date.now() + 60_000) }];
    Object.assign(turn.admission.incoming, {
      isManuallyTriggered: true,
      selectedPersonaId: 2,
      borrowsTriggerMessage: borrowed,
    });
    expect((await planChatTurns(turn)).turns).toEqual([]);
    expect(resolve).not.toHaveBeenCalled();
    expect(guards.checkTextQuotaForAdmission).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("leaves a second speaker eligible even if a jailed persona matched first", async () => {
    const turn = lockedTurn();
    const speakers = [
      { ...personas[0], jailed_until: new Date(Date.now() + 60_000) },
      { ...personas[1], jailed_until: new Date(Date.now() - 1) },
    ];
    turn.admission.allPersonas = speakers;
    spyOn(triggers, "determineMatchingPersonas").mockReturnValue(speakers);
    resolutions.push(resolved("server"));
    expect((await planChatTurns(turn)).turns.map((t) => t.persona.persona_id)).toEqual([2]);
  });

  it("drops a speaker jailed while credentials and quota were being checked", async () => {
    const turn = lockedTurn();
    let roster = personas;
    spyOn(stateCache, "getCachedAllPersonas").mockImplementation(async () => roster);
    spyOn(guards, "checkTextQuotaForAdmission").mockImplementation(async () => {
      roster = [{ ...personas[0], jailed_until: new Date(Date.now() + 60_000) }, personas[1]];
      return { allowed: true, state: null };
    });
    resolutions.push(resolved("server"), resolved("server"));
    const plan = await planChatTurns(turn);
    expect(plan.turns.map((t) => t.persona.persona_id)).toEqual([2]);
  });

  it("cancels the only reply if its persona disappears before dispatch", async () => {
    const turn = lockedTurn();
    spyOn(stateCache, "getCachedAllPersonas").mockResolvedValue([personas[0]]);
    spyOn(triggers, "determineMatchingPersonas").mockReturnValue([personas[1]]);
    resolutions.push(resolved("server"));
    expect((await planChatTurns(turn)).turns).toEqual([]);
    expect(guards.checkTextQuotaForAdmission).toHaveBeenCalledTimes(1);
  });

  it("uses the Discord display name without reading naming preferences when personalization is off", async () => {
    const turn = lockedTurn();
    turn.admission.tomoriState = createPersona({ config: { personal_memories_enabled: false } });
    resolutions.push(resolved("server"), resolved("server"));
    const plan = await planChatTurns(turn);
    expect(plan.turns[0]?.triggererFormattedName).toBe(turn.admission.message.author.username);
    expect(userNamingRepository.loadPreferences).not.toHaveBeenCalled();
  });

  it.each(["resolve", "reject"])("plans without waiting for the direct-chat activity write (%s)", async (outcome) => {
    const write = Promise.withResolvers<Date>();
    let activity: Promise<void> | undefined;
    const record = spyOn(naturalNudgeRepository, "recordDirectChat").mockReturnValue(write.promise);
    restores.push(
      record,
      spyOn(nudgeCache, "recordNaturalNudgeDirectChat").mockImplementation((serverId) => {
        activity = recordDirectChat(serverId);
        return activity;
      }),
    );
    const turn = lockedTurn();
    resolutions.push(resolved("server"), resolved("server"));
    try {
      const plan = await planChatTurns(turn);
      expect(plan.turns.length).toBeGreaterThan(0);
      expect(turn.admission.incoming.isDirectChat).toBe(true);
      expect(record).toHaveBeenCalledWith(personas[0].server_id);
    } finally {
      if (outcome === "reject") write.reject(new Error("fixture activity write failure"));
      else write.resolve(new Date());
      await activity;
    }
  });

  it.each([
    [0, 0],
    [1, 1],
    [2, 2],
    [3, 3],
    [10, 3],
  ])("caps nudge mention replies at %i configured replies or scene length", async (cascadeLimit, replyLimit) => {
    const turn = lockedTurn();
    turn.admission.tomoriState = createPersona({ config: { cascade_limit: cascadeLimit } });
    Object.assign(turn.admission.incoming, {
      isManuallyTriggered: true,
      isPersonaJob: true,
      borrowsTriggerMessage: true,
      selectedPersonaId: personas[1].persona_id,
      naturalNudge: { toolNames: [] },
      textQuotaSource: "system",
    });
    const chain = getSelfReplyChainState(turn.channelId);
    try {
      if (replyLimit > 0) {
        chain.triggerCount = replyLimit;
        resolutions.push(resolved("server"));
        expect((await planChatTurns(turn)).turns).toHaveLength(1);
      }

      chain.triggerCount = replyLimit + 1;
      resolutions.push(resolved("server"));
      expect((await planChatTurns(turn)).turns).toHaveLength(0);
    } finally {
      chain.triggerCount = 0;
    }
  });

  it("admits the tenth ordinary persona reply at cascade limit ten", async () => {
    const turn = lockedTurn();
    turn.admission.tomoriState = createPersona({ config: { cascade_limit: 10 } });
    Object.assign(turn.admission.incoming, {
      isManuallyTriggered: true,
      isPersonaJob: true,
      selectedPersonaId: personas[1].persona_id,
    });
    const chain = getSelfReplyChainState(turn.channelId);
    try {
      chain.triggerCount = 10;
      resolutions.push(resolved("server"));
      expect((await planChatTurns(turn)).turns).toHaveLength(1);

      chain.triggerCount = 11;
      resolutions.push(resolved("server"));
      expect((await planChatTurns(turn)).turns).toHaveLength(0);
    } finally {
      chain.triggerCount = 0;
    }
  });

  it("lets a member-requested turn answer an exhausted persona chain and restarts it for the invoker", async () => {
    const chain = getSelfReplyChainState("fixture-channel");
    try {
      for (const restartsPersonaChain of [false, true]) {
        const turn = lockedTurn();
        turn.admission.tomoriState = createPersona({ config: { cascade_limit: 1 } });
        Object.assign(turn.admission.message.author, { id: "fixture-bot", username: "Mirri", bot: true });
        Object.assign(turn.admission.incoming, {
          isManuallyTriggered: true,
          restartsPersonaChain,
          selectedPersonaId: personas[1].persona_id,
          manualTriggerInvoker: { userDiscId: user.user_disc_id, username: "Juno", locale: "en-US", member: null },
        });
        chain.triggerCount = 2;
        chain.originUserDiscId = "fixture-earlier-origin";
        resolutions.push(resolved("server"));
        expect((await planChatTurns(turn)).turns).toHaveLength(restartsPersonaChain ? 1 : 0);
      }
      expect(getSelfReplyChainState("fixture-channel")).toMatchObject({
        triggerCount: 0,
        originUserDiscId: user.user_disc_id,
      });
    } finally {
      startSelfReplyChain("fixture-channel", null);
    }
  });

  it.each([
    ["starts over for the member whose message starts a turn", {}, true, user.user_disc_id, 0],
    [
      "starts over for nobody when a turn borrows its trigger",
      { borrowsTriggerMessage: true, isManuallyTriggered: true, selectedPersonaId: 2, textQuotaSource: "system" },
      true,
      null,
      0,
    ],
    [
      "continues when a second persona answers the same message",
      { isManuallyTriggered: true, isPersonaJob: true, selectedPersonaId: 2 },
      true,
      user.user_disc_id,
      2,
    ],
    ["is untouched when a message starts no turn", {}, false, "fixture-earlier-origin", 2],
  ])("persona chain %s", async (_case, input, startsTurn, originUserDiscId, triggerCount) => {
    const turn = lockedTurn();
    Object.assign(turn.admission.incoming, input);
    restores.push(spyOn(replyDecision, "shouldBotReply").mockReturnValue(startsTurn));
    startSelfReplyChain(turn.channelId, "fixture-earlier-origin").triggerCount = 2;
    try {
      resolutions.push(resolved("server"), resolved("server"));
      expect((await planChatTurns(turn)).turns.length > 0).toBe(startsTurn);
      expect(getSelfReplyChainState(turn.channelId)).toMatchObject({ originUserDiscId, triggerCount });
    } finally {
      startSelfReplyChain(turn.channelId, null);
    }
  });

  describe("persona chain in a shared channel", () => {
    const client = { user: { id: "fixture-bot" } } as Client;
    stubAllShardOwnership();
    const channel = {
      id: "fixture-chain-channel",
      type: ChannelType.PublicThread,
      parentId: "fixture-parent",
      parent: { id: "fixture-parent" },
      isThread: () => true,
    };
    const chainPersonas = ["Mirri", "Juno"].map((persona_nickname, index) =>
      createPersona({
        ...personas[index],
        persona_nickname,
        trigger_words: [persona_nickname.toLowerCase()],
        config: { cascade_limit: 3 },
      }),
    );
    const say = (username: string, content: string, fields: object = {}) =>
      ({
        id: `fixture-chain-${sequence++}`,
        channelId: channel.id,
        channel,
        client,
        guildId: "fixture-guild",
        guild: { id: "fixture-guild", members: { me: null, fetch: async () => null } },
        author: { id: `fixture-${username}`, username, bot: false },
        webhookId: null,
        content,
        embeds: [],
        attachments: new Map(),
        mentions: { users: new Map() },
        reference: null,
        ...fields,
      }) as unknown as Message;
    const sayAs = (persona: string, content: string) =>
      say(persona, content, {
        author: { id: "managed-hook", username: persona, bot: true },
        webhookId: "managed-hook",
      });
    const sayInCall = (content: string) => {
      const post = sayAs("Mirri", content);
      trackChainedPost(channel.id, createSelfReplyChain("fixture-speaker"), Promise.resolve(post));
      return post;
    };
    const admit = (message: Message, input: Partial<TomoriChatInput> = {}) =>
      evaluateChatAdmission(normalizeChatInvocation({ client, message, isFromQueue: false, skipLock: true, ...input }));
    async function plan(message: Message, input: Partial<TomoriChatInput> = {}): Promise<ChatTurn | undefined> {
      const admission = await admit(message, input);
      if (admission.disposition !== "run") throw new Error(`Expected a turn, got ${admission.reason}`);
      resolutions.push(resolved("server"));
      const locked = {
        admission,
        channelId: channel.id,
        lockedAt: Date.now(),
        queueDepth: 0,
        skipLock: admission.incoming.skipLock,
      };
      return (await planChatTurns(locked)).turns[0];
    }
    function deliver(turn: ChatTurn | undefined): void {
      const chain = turn?.lockedTurn.admission.selfReplyChain;
      if (!turn || !chain) throw new Error("Expected a planned turn with a chain");
      chain.triggerCount += 1;
      chain.lastRespondedPersonaId = turn.persona.persona_id ?? null;
    }
    beforeEach(() => {
      restores.push(
        spyOn(serverRepository, "loadManagedWebhookByChannelAndWebhookId").mockImplementation(
          async (channel_disc_id, webhook_disc_id) => ({
            managed_webhook_id: 1,
            guild_disc_id: "fixture-guild",
            channel_disc_id,
            webhook_disc_id,
            kind: "shared_channel",
            avatar_fingerprint: null,
            discord_avatar_hash: null,
            webhook_token: Buffer.from("fixture"),
            key_version: 1,
          }),
        ),
        spyOn(stateCache, "getCachedAllPersonas").mockResolvedValue(chainPersonas),
        spyOn(blockCache, "getCachedActiveBlocksForUser").mockResolvedValue([]),
        spyOn(guards, "validateDirectChatTrigger").mockResolvedValue({
          shouldContinue: true,
          isReplyToBot: false,
          replyPersona: null,
          isBotMentioned: false,
          isDirectUserIntent: true,
          isUserImpersonation: false,
        }),
      );
      spyOn(triggers, "determineMatchingPersonas").mockRestore();
      spyOn(replyDecision, "shouldBotReply").mockRestore();
    });

    it.each<[string, () => Promise<unknown>]>([
      ["nobody else posts", async () => undefined],
      ["a member chats", () => admit(say("chatter", "nice weather"))],
      ["another bot posts", () => admit(say("music", "Now playing", { author: { id: "fixture-music", bot: true } }))],
      [
        "a command replies",
        () =>
          admit(
            say("bot", "Pong", { author: { id: "fixture-bot", bot: true }, interaction: { id: "fixture-command" } }),
          ),
      ],
      ["another member starts a chain", async () => deliver(await plan(say("rival", "hi Mirri")))],
      ["a call reply lands", () => plan(sayInCall("nice weather"))],
      ["a call reply starts a chain", async () => deliver(await plan(sayInCall("hi Juno")))],
      [
        "another member's chain runs out",
        async () => {
          startSelfReplyChain(channel.id, "fixture-rival").triggerCount = 4;
        },
      ],
      [
        "a random trigger fires",
        () =>
          plan(say("chatter", "nice weather"), {
            isManuallyTriggered: true,
            borrowsTriggerMessage: true,
            selectedPersonaId: 1,
            textQuotaSource: "system",
          }),
      ],
    ])("stops at its own limit and keeps its payer when %s during every reply", async (_case, interrupt) => {
      const payers: string[] = [];
      let turn = await plan(say("starter", "hi Mirri"));
      while (turn && payers.length < 10) {
        payers.push(turn.userDiscId);
        const speaker = turn.persona.persona_nickname;
        const reply = sayAs(speaker, speaker === "Mirri" ? "well, Juno?" : "well, Mirri?");
        await admit(reply);
        await interrupt();
        deliver(turn);
        turn = await plan(reply, { isFromQueue: true });
      }
      expect(payers).toEqual(Array(4).fill("fixture-starter"));
    });

    it.each([
      ["another bot", { author: { id: "fixture-music", bot: true } }],
      ["a command", { author: { id: "fixture-bot", bot: true }, interaction: { id: "fixture-command" } }],
    ])("keeps the payer when %s posts before the first persona echo", async (_case, fields) => {
      const first = await plan(say("starter", "hi Mirri"));
      await admit(say("bot", "hello", fields));
      deliver(first);
      const second = await plan(sayAs("Mirri", "hello Juno"));
      expect(second?.userDiscId).toBe("fixture-starter");
      expect(second?.lockedTurn.admission.selfReplyChain).toBe(first?.lockedTurn.admission.selfReplyChain);
    });

    it("continues a requested scene anchored on an exhausted persona post", async () => {
      const old = startSelfReplyChain(channel.id, "fixture-starter");
      old.triggerCount = 4;
      const anchor = sayAs("Mirri", "goodbye");
      await admit(anchor);
      const lock = getOrCreateChannelLockEntry(channel.id, "fixture-guild");
      try {
        const sequence = chainPersonas.map((persona, index) => ({
          personaId: index + 1,
          personaName: persona.persona_nickname,
        }));
        const first = await plan(anchor, {
          isManuallyTriggered: true,
          skipLock: false,
          restartsPersonaChain: true,
          manualTriggerInvoker: { userDiscId: "fixture-director", username: "Rin" },
          selectedPersonaId: sequence[0].personaId,
          sceneTurn: { commandId: "fixture-scene", sequence, turnIndex: 0, totalTurns: sequence.length },
        });
        const job = lock.messageQueue.shift();
        if (!job) throw new Error("Missing second scene speaker");
        const second = await plan(job.message, { ...job, isFromQueue: true });
        expect(second?.persona.persona_id).toBe(sequence[1].personaId);
        expect(second?.userDiscId).toBe("fixture-director");
        expect(second?.lockedTurn.admission.selfReplyChain).toBe(first?.lockedTurn.admission.selfReplyChain);
        expect(old.originUserDiscId).toBe("fixture-starter");
      } finally {
        channelLocks.delete(channel.id);
      }
    });

    it("keeps the running chain when an earlier persona post triggers nobody", async () => {
      await plan(say("starter", "hi Mirri"));
      const reply = sayAs("Mirri", "nice weather");
      await admit(reply);
      const running = (await plan(say("rival", "hi Juno")))?.lockedTurn.admission.selfReplyChain;
      expect(await plan(reply)).toBeUndefined();
      expect(running).toBe(getSelfReplyChainState(channel.id));
    });

    it.each([
      ["no chain is running", null],
      ["another member's chain ran out", "fixture-starter"],
    ])("answers a call reply for its speaker when %s", async (_case, owner) => {
      startSelfReplyChain(channel.id, owner).triggerCount = 4;
      const turn = await plan(sayInCall("hi Juno"));
      expect(turn?.userDiscId).toBe("fixture-speaker");
      expect(turn?.lockedTurn.admission.selfReplyChain).toMatchObject({
        triggerCount: 0,
        originUserDiscId: "fixture-speaker",
      });
    });
  });

  it("preserves the scene cascade budget when a nudge scene borrows a persona message", async () => {
    const turn = lockedTurn();
    turn.admission.tomoriState = createPersona({ config: { cascade_limit: 10 } });
    Object.assign(turn.admission.incoming, {
      isManuallyTriggered: true,
      isPersonaJob: true,
      borrowsTriggerMessage: true,
      selectedPersonaId: personas[1].persona_id,
      naturalNudge: { toolNames: [] },
      textQuotaSource: "system",
      sceneTurn: {
        commandId: "fixture-scene",
        sequence: personas.map((persona) => ({ personaId: persona.persona_id, personaName: persona.persona_nickname })),
        turnIndex: 1,
        totalTurns: 2,
      },
    });
    restores.push(spyOn(triggers, "isSelfTriggerMessage").mockReturnValue(true));
    const chain = getSelfReplyChainState(turn.channelId);
    try {
      chain.triggerCount = 4;
      resolutions.push(resolved("server"));
      expect((await planChatTurns(turn)).turns).toHaveLength(1);
    } finally {
      chain.triggerCount = 0;
    }
  });

  it("keeps nudge handoffs on server credentials and stops at the cascade limit", async () => {
    const turn = lockedTurn();
    const incoming = turn.admission.incoming;
    Object.assign(incoming, {
      isManuallyTriggered: true,
      isPersonaJob: true,
      borrowsTriggerMessage: true,
      selectedPersonaId: personas[1].persona_id,
      naturalNudge: { toolNames: [] },
      textQuotaSource: "system",
    });
    const chain = getSelfReplyChainState(turn.channelId);
    try {
      chain.triggerCount = 1;
      resolutions.push(resolved("server"));
      const plan = await planChatTurns(turn);
      expect(plan.turns.map((planned) => planned.persona.persona_id)).toEqual([personas[1].persona_id]);
      expect(plan.turns[0]).toMatchObject({ textCredentialSource: "server", shouldApplyTextQuota: false });
      expect(nudgeCache.recordNaturalNudgeDirectChat).not.toHaveBeenCalled();

      chain.triggerCount = 4;
      updateSelfReplyChainState(turn.channelId, false);
      resolutions.push(resolved("server"));
      expect((await planChatTurns(turn)).turns).toHaveLength(0);
    } finally {
      chain.triggerCount = 0;
    }
  });

  it("rechecks the selected nudge responder's persona channel whitelist", async () => {
    const turn = lockedTurn();
    Object.assign(turn.admission.incoming, {
      isManuallyTriggered: true,
      isPersonaJob: true,
      borrowsTriggerMessage: true,
      selectedPersonaId: personas[1].persona_id,
      naturalNudge: { toolNames: [] },
      textQuotaSource: "system",
    });
    spyOn(guards, "evaluateChatAccess").mockResolvedValue({
      whitelistStatus: {
        isTriggerAllowed: true,
        hasActiveWhitelist: true,
        hasActiveChannelWhitelist: false,
        isChannelWhitelisted: false,
        hasActiveRoleWhitelist: false,
        isRoleWhitelisted: false,
        hasActivePersonaWhitelist: true,
        hasChannelCooldownOverride: false,
        restrictedPersonaIds: [2],
        whitelistedPersonaIds: [],
      },
      personalSpotlightStatus: null,
      allowedPersonaIds: null,
      blockedPersonaIds: new Set(),
      rejectedByWhitelist: false,
    });
    expect((await planChatTurns(turn)).turns).toHaveLength(0);
    expect(resolve).not.toHaveBeenCalled();
  });

  it("discards queued nudge scene turns after dormancy without credentials or public notices", async () => {
    const turn = lockedTurn();
    turn.admission.incoming.naturalNudge = { toolNames: [] };
    turn.admission.incoming.isFromQueue = true;
    spyOn(nudgeCache, "readNaturalNudgeGate").mockResolvedValue(null);
    expect((await planChatTurns(turn)).turns).toHaveLength(0);
    expect(resolve).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(nudgeCache.recordNaturalNudgeDirectChat).not.toHaveBeenCalled();
  });

  it.each([
    "mention",
    "reply",
    "persona-trigger",
  ])("records one direct-chat wake for a %s before credential failures", async (signal) => {
    const turn = lockedTurn();
    if (signal !== "mention") {
      spyOn(guards, "validateDirectChatTrigger").mockResolvedValue({
        shouldContinue: true,
        isReplyToBot: signal === "reply",
        replyPersona: null,
        isBotMentioned: false,
        isDirectUserIntent: signal === "reply",
        isUserImpersonation: false,
      });
    }
    if (signal === "persona-trigger") {
      turn.admission.allPersonas = [createPersona({ trigger_words: ["mirri"] })];
    }
    resolutions.push(
      new credentials.PersonalProviderRequiredError("text"),
      new credentials.PersonalProviderRequiredError("text"),
    );
    await planChatTurns(turn);
    expect(nudgeCache.recordNaturalNudgeDirectChat).toHaveBeenCalledTimes(1);
    expect(turn.admission.incoming.isDirectChat).toBe(true);
    expect(nudgeCache.recordNaturalNudgeDirectChat).toHaveBeenCalledWith(personas[0].server_id);
  });

  it.each([
    "passive",
    "nudge",
    "random-trigger",
    "reminder",
    "persona-job",
    "dm",
  ])("does not wake nudges for %s turns", async (kind) => {
    const turn = lockedTurn();
    const incoming = turn.admission.incoming;
    if (kind === "passive") {
      turn.admission.message.content = "clouds in the sky";
      spyOn(guards, "validateDirectChatTrigger").mockResolvedValue({
        shouldContinue: true,
        isReplyToBot: false,
        replyPersona: null,
        isBotMentioned: false,
        isDirectUserIntent: false,
        isUserImpersonation: false,
      });
    }
    if (kind === "nudge") incoming.naturalNudge = { toolNames: [] };
    if (kind === "nudge" || kind === "random-trigger") incoming.borrowsTriggerMessage = true;
    if (kind === "reminder") incoming.reminderRecipientID = user.user_disc_id;
    if (kind === "persona-job") incoming.isPersonaJob = true;
    if (kind === "dm") turn.admission.isDMChannel = true;
    resolutions.push(
      new credentials.PersonalProviderRequiredError("text"),
      new credentials.PersonalProviderRequiredError("text"),
    );
    await planChatTurns(turn);
    expect(nudgeCache.recordNaturalNudgeDirectChat).not.toHaveBeenCalled();
    expect(turn.admission.incoming.isDirectChat).not.toBe(true);
  });

  it("skips an unavailable persona and retains the next persona's own route", async () => {
    resolutions.push(new credentials.PersonalProviderRequiredError("text"), resolved("personal"));
    const plan = await planChatTurns(lockedTurn());
    expect(resolve).toHaveBeenCalledTimes(2);
    expect(plan.turns.map((turn) => turn.persona.persona_id)).toEqual([personas[1].persona_id]);
    expect(plan.turns[0]).toMatchObject({ textCredentialSource: "personal", shouldApplyTextQuota: false });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("retains each admitted persona's route and checks the server guard once", async () => {
    resolutions.push(resolved("personal"), resolved("server"));
    const plan = await planChatTurns(lockedTurn());
    expect(plan.turns.map((turn) => [turn.textCredentialSource, turn.shouldApplyTextQuota])).toEqual([
      ["personal", false],
      ["server", true],
    ]);
    expect(guards.enforceServerTriggerCooldownForAdmission).toHaveBeenCalledTimes(1);
  });

  it("limits refused quota notices across matched personas", async () => {
    const quota = spyOn(guards, "checkTextQuotaForAdmission").mockResolvedValue({
      allowed: false,
      state: null,
      reason: "exceeded",
    });
    try {
      resolutions.push(resolved("server"), resolved("server"));
      expect((await planChatTurns(lockedTurn())).turns).toEqual([]);
      expect(quota.mock.calls.map(([params]) => params.notifyUser)).toEqual([true, false]);
    } finally {
      quota.mockRestore();
    }
  });

  it("preserves an admitted auto-trigger hit when a concurrent message rolls the shared cache counter", async () => {
    const turn = lockedTurn();
    Object.assign(turn.admission.message, { channelId: turn.channelId });
    const sharedState = createPersona({
      autoch_counter: 1,
      autoch_next_target: 10,
      config: {
        autoch_disc_ids: [turn.channelId],
        autoch_threshold: 10,
        autoch_threshold_max: 10,
      },
    });
    turn.admission.tomoriState = sharedState;
    turn.admission.allPersonas = [sharedState];
    turn.admission.incoming.autochatCounterSnapshot = {
      autoch_counter: 10,
      autoch_next_target: 10,
    };

    const replySpy = spyOn(replyDecision, "shouldBotReply").mockImplementation(
      (_msg, state) => state.autoch_counter >= state.autoch_next_target,
    );
    const matchSpy = spyOn(triggers, "determineMatchingPersonas").mockImplementation(
      (_msg, all, _client, _ref, _replyBot, _replyPersona, _mentioned, isAutoMsgHit) => (isAutoMsgHit ? [all[0]] : []),
    );
    try {
      resolutions.push(resolved("server"));
      const plan = await planChatTurns(turn);
      expect(plan.turns).toHaveLength(1);
      expect(plan.turns[0]?.persona.persona_id).toBe(sharedState.persona_id);
    } finally {
      replySpy.mockRestore();
      matchSpy.mockRestore();
    }
  });
});
