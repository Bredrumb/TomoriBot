import { afterEach, describe, expect, it } from "bun:test";
import type { Message } from "discord.js";
import {
  acquireChannelLockForTurn,
  channelLocks,
  getOrCreateChannelLockEntry,
  queueFollowUpForLockedTurn,
  setActiveChannelTurnState,
  stopPersonaTurns,
} from "@/utils/chat/channelQueue";
import { StreamOrchestrator } from "@/utils/discord/streamOrchestrator";
import { stubAllShardOwnership } from "../../helpers/shardOwnership";

stubAllShardOwnership();

const CHANNEL_ID = "follow-up-identity";
const USER_ID = "follow-up-author";

afterEach(() => {
  channelLocks.delete(CHANNEL_ID);
  StreamOrchestrator.clearStopRequest(CHANNEL_ID);
});

it("stops the jailed speaker's active turn while leaving other identities alone", () => {
  const entry = getOrCreateChannelLockEntry(CHANNEL_ID, "follow-up-guild");
  acquireChannelLockForTurn(entry, {
    messageId: "reply",
    userDiscId: USER_ID,
    isPersonaJob: false,
    selectedPersonaId: 1,
    isCommandTriggered: false,
  });
  const signal = entry.activeTurnAbortController?.signal;
  stopPersonaTurns("other-guild", 1);
  stopPersonaTurns("follow-up-guild", 2);
  setActiveChannelTurnState(entry, { activePersonaId: 1, isUserImpersonation: true, followUpEligible: false });
  stopPersonaTurns("follow-up-guild", 1);
  expect(signal?.aborted).toBe(false);
  setActiveChannelTurnState(entry, { activePersonaId: 1, followUpEligible: false });
  stopPersonaTurns("follow-up-guild", 1);
  expect(signal?.aborted).toBe(true);
});

describe("follow-up identity", () => {
  for (const isInToolCallChain of [false, true]) {
    for (const isUserImpersonation of [false, true]) {
      it.each([
        undefined,
        "incoming-member",
      ])(`preserves follow-up identity with tools=${isInToolCallChain}, active impersonation=${isUserImpersonation}, incoming target=%s`, (incomingImpersonatedUserId) => {
        const lockEntry = getOrCreateChannelLockEntry(CHANNEL_ID, "follow-up-guild");
        acquireChannelLockForTurn(lockEntry, {
          messageId: "reply-to-impersonation",
          userDiscId: USER_ID,
          isPersonaJob: false,
          isCommandTriggered: false,
        });
        const impersonatedUserId = isUserImpersonation ? "impersonated-member" : undefined;
        setActiveChannelTurnState(lockEntry, {
          activePersonaId: 1,
          triggeredPersonaIds: [1],
          followUpEligible: true,
          isUserImpersonation,
          impersonatedUserId,
        });
        lockEntry.isInToolCallChain = isInToolCallChain;
        const message = {
          id: "plain-follow-up",
          guildId: "follow-up-guild",
          channelId: CHANNEL_ID,
          author: { id: USER_ID, bot: false },
          webhookId: null,
        } as unknown as Message;

        expect(
          queueFollowUpForLockedTurn({
            lockEntry,
            channelId: CHANNEL_ID,
            userDiscId: USER_ID,
            message,
            isUserImpersonation: incomingImpersonatedUserId !== undefined,
            impersonatedUserId: incomingImpersonatedUserId,
            textQuotaSource: "user",
            textQuotaTriggerKey: message.id,
            textQuotaUserDiscId: USER_ID,
            manualStreamingContextOverrides: undefined,
          }),
        ).toBe(true);
        expect(lockEntry.messageQueue[0]).toMatchObject({
          message,
          isManuallyTriggered: true,
          selectedPersonaId: 1,
          triggeredPersonaIds: [1],
          isUserImpersonation: incomingImpersonatedUserId !== undefined || isUserImpersonation || undefined,
          impersonatedUserId: incomingImpersonatedUserId ?? impersonatedUserId,
        });
        expect(StreamOrchestrator.isFollowUpRequest(CHANNEL_ID)).toBe(!isInToolCallChain);
      });
    }
  }

  it("inherits replyAsPersona so a spoken turn's follow-up still answers as the persona", () => {
    const lockEntry = getOrCreateChannelLockEntry(CHANNEL_ID, "follow-up-guild");
    acquireChannelLockForTurn(lockEntry, {
      messageId: "voice-transcript",
      userDiscId: USER_ID,
      isPersonaJob: false,
      isCommandTriggered: false,
    });
    setActiveChannelTurnState(lockEntry, {
      activePersonaId: 1,
      triggeredPersonaIds: [1],
      followUpEligible: true,
      isUserImpersonation: true,
      impersonatedUserId: "voice-speaker",
      replyAsPersona: true,
    });
    const message = {
      id: "spoken-follow-up",
      guildId: "follow-up-guild",
      channelId: CHANNEL_ID,
      author: { id: USER_ID, bot: false },
      webhookId: null,
    } as unknown as Message;

    expect(
      queueFollowUpForLockedTurn({
        lockEntry,
        channelId: CHANNEL_ID,
        userDiscId: USER_ID,
        message,
        textQuotaSource: "user",
        textQuotaTriggerKey: message.id,
        textQuotaUserDiscId: USER_ID,
        manualStreamingContextOverrides: undefined,
      }),
    ).toBe(true);
    expect(lockEntry.messageQueue[0]).toMatchObject({
      isUserImpersonation: true,
      impersonatedUserId: "voice-speaker",
      replyAsPersona: true,
    });
  });
});
