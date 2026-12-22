import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from "bun:test";
import type { Client, Message } from "discord.js";
import { PrivacyLevel, savedProviderConfigSchema, userSavedProviderConfigSchema } from "@/types/db/schema";
import { DatabaseUnavailableError } from "@/types/errors";
import * as credentials from "@/utils/provider/credentialResolver";
import * as embeds from "@/utils/discord/embedHelper";
import * as guards from "@/utils/chat/admissionGuards";
import * as userCache from "@/utils/cache/userCache";
import * as triggers from "@/utils/chat/triggerProcessor";
import * as replyDecision from "@/utils/chat/replyDecision";
import * as nudgeCache from "@/modules/natural-nudges/runtime/configCache";
import { naturalNudgeRepository } from "@/modules/natural-nudges/db/repositories";
import { defaultServerNaturalNudgeConfig } from "@/modules/natural-nudges/db/types";
import * as textModels from "@/utils/provider/textModelSelection";
import { userNamingRepository } from "@/utils/db/repositories/UserNamingRepository";
import { normalizeChatInvocation } from "@/utils/chat/admission";
import type { LockedChatTurn } from "@/utils/chat/types";
import { claimCredentialRefusalNotice, cleanupTextQuotaTriggerStates } from "@/utils/chat/textQuotaState";
import { getSelfReplyChainState } from "@/utils/chat/selfReplyState";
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
      expect(chain).toMatchObject({ triggerCount: 0, originUserDiscId: user.user_disc_id });
    } finally {
      chain.triggerCount = 0;
      chain.originUserDiscId = null;
    }
  });

  it.each([
    ["goes to the member whose message starts a turn", {}, true, user.user_disc_id],
    [
      "goes to nobody when a turn borrows its trigger",
      { borrowsTriggerMessage: true, isManuallyTriggered: true, selectedPersonaId: 2, textQuotaSource: "system" },
      true,
      null,
    ],
    ["stays with its starter when a message starts no turn", {}, false, "fixture-earlier-origin"],
  ])("persona chain ownership %s", async (_case, input, startsTurn, owner) => {
    const turn = lockedTurn();
    Object.assign(turn.admission.incoming, input);
    restores.push(spyOn(replyDecision, "shouldBotReply").mockReturnValue(startsTurn));
    const chain = getSelfReplyChainState(turn.channelId);
    chain.originUserDiscId = "fixture-earlier-origin";
    try {
      resolutions.push(resolved("server"), resolved("server"));
      expect((await planChatTurns(turn)).turns.length > 0).toBe(startsTurn);
      expect(chain).toMatchObject({ originUserDiscId: owner });
    } finally {
      chain.originUserDiscId = null;
    }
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
