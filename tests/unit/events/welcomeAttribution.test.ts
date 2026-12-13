import { stubAllShardOwnership } from "../../helpers/shardOwnership";
stubAllShardOwnership();
import { describe, expect, it, spyOn } from "bun:test";
import { ChannelType, Collection, TextChannel, type Client, type GuildMember, type Message } from "discord.js";
import handler from "@/events/guildMemberAdd/newUser";
import * as gate from "@/events/guildMemberAdd/helpers/welcomeGate";
import * as membership from "@/events/guildMemberAdd/helpers/welcomeMembership";
import * as chat from "@/events/messageCreate/tomoriChat";
import * as stateCache from "@/utils/cache/tomoriStateCache";
import * as userCache from "@/utils/cache/userCache";
import * as mentions from "@/utils/discord/mentionHelper";
import { userRepository } from "@/utils/db/repositories";
import { evaluateChatAdmission, normalizeChatInvocation } from "@/utils/chat/admission";
import {
  acquireChannelLockForTurn,
  clearChannelProcessingQueue,
  getOrCreateChannelLockEntry,
  releaseChannelLockAndReplayQueue,
  selfReplySuppressionUntil,
  suppressNextSelfReply,
} from "@/utils/chat/channelQueue";
import { applyWelcomeHandoff } from "@/utils/chat/welcomeHandoff";
import { observeWelcomeReply } from "@/utils/chat/welcomeReply";
import type { ChatGenerationResultHandler, TomoriChatInput } from "@/utils/chat/types";
import type { StructuredContextItem } from "@/types/misc/context";
import { PrivacyLevel } from "@/types/db/schema";
import { createLlmRow, createPersona, createUserRow } from "../../helpers/fixtures";

interface WelcomeRun {
  queuedWelcome?: TomoriChatInput;
  wouldReplyToMember: (id: string) => Promise<boolean>;
}

type WelcomeOutcome = "completed" | "partial_timeout" | "empty_response" | "error";
const WELCOME_OUTCOMES: readonly WelcomeOutcome[] = ["completed", "partial_timeout", "empty_response", "error"];

async function runWelcome(
  options: {
    privacyLevel?: PrivacyLevel;
    takeHandoff?: boolean;
    queueWelcome?: boolean;
    generation?: Parameters<ChatGenerationResultHandler>;
    afterJoin?: (run: WelcomeRun) => Promise<void>;
  } = {},
) {
  const { privacyLevel = PrivacyLevel.MINIMAL, takeHandoff = false, queueWelcome = false } = options;
  const persona = createPersona({
    llm: createLlmRow({ sees_images: false }),
    vision_llm: undefined,
    config: {
      welcome_channel_disc_id: "welcome-channel",
      welcome_prompt: "Welcome the new member",
      welcome_persona_id: 1,
    },
  });
  const client = { user: { id: "fixture-bot" } } as Client;
  const guild = {
    id: "fixture-guild",
    name: "Lantern Lounge",
    preferredLocale: "en-US",
    members: { me: { isCommunicationDisabled: () => false }, cache: new Map() },
    channels: { fetch: async () => channel },
  };
  const channel = Object.assign(Object.create(TextChannel.prototype), {
    id: "welcome-channel",
    type: ChannelType.GuildText,
    guild,
    isThread: () => false,
    permissionsFor: () => ({ has: () => true }),
    messages: {
      fetch: async () => {
        if (takeHandoff) {
          const incoming = normalizeChatInvocation({
            client,
            message: { ...message, id: "member-message", author: member.user } as Message,
            isFromQueue: false,
          });
          applyWelcomeHandoff(incoming, member.id);
          contexts.push(...(incoming.injectedContextItems ?? []));
        }
        return { first: () => message };
      },
    },
  });
  const message = {
    id: "bystander-message",
    client,
    channel,
    channelId: channel.id,
    guild,
    author: { id: "blacklisted-bystander", username: "Juno", bot: false },
    content: "good night",
    mentions: { users: new Map(), roles: new Map(), everyone: false },
    attachments: new Map(),
    embeds: [],
    webhookId: null,
    reference: null,
  } as unknown as Message;
  const member = {
    id: "new-member",
    guild,
    user: { id: "new-member", username: "Mirri", tag: "Mirri", bot: false },
    displayName: "Mirri",
    roles: { cache: new Collection([[guild.id, { id: guild.id, name: "@everyone", position: 0 }]]) },
  } as unknown as GuildMember;
  const refreshedMember = {
    ...member,
    roles: {
      cache: new Collection([
        [guild.id, { id: guild.id, name: "@everyone", position: 0 }],
        ["community-role", { id: "community-role", name: "Community", position: 1 }],
        ["language-role", { id: "language-role", name: "Português", position: 2 }],
      ]),
    },
  } as unknown as GuildMember;
  const admissions: string[] = [];
  const echoReasons: Array<string | undefined> = [];
  const contexts: StructuredContextItem[] = [];
  let queuedWelcome: TomoriChatInput | undefined;
  const blacklist = spyOn(userCache, "getCachedBlacklistStatus").mockResolvedValue(true);
  const mentionCheck = spyOn(mentions, "ensureDiscordUserMention").mockResolvedValue(undefined);
  const spies = [
    spyOn(userRepository, "register").mockResolvedValue(
      createUserRow({ user_disc_id: member.id, privacy_level: privacyLevel }),
    ),
    spyOn(stateCache, "getCachedTomoriState").mockResolvedValue(persona),
    spyOn(stateCache, "getCachedAllPersonas").mockResolvedValue([persona]),
    spyOn(gate, "waitForWelcomeGate").mockResolvedValue({ outcome: "open", member }),
    spyOn(membership, "checkWelcomeMembership").mockResolvedValue({ status: "active", member: refreshedMember }),
    spyOn(mentions, "buildForcedMentionsForUser").mockResolvedValue([]),
    mentionCheck,
    blacklist,
    spyOn(userCache, "getCachedUserRow").mockResolvedValue(null),
    spyOn(userCache, "getCachedPrivacyLevel").mockResolvedValue(privacyLevel),
    spyOn(chat, "tomoriChat").mockImplementation(async (input) => {
      contexts.push(...(input.injectedContextItems ?? []));
      if (queueWelcome) {
        queuedWelcome = input;
        return "queued";
      }
      const incoming = normalizeChatInvocation({
        ...input,
        skipLock: true,
      });
      const admission = await evaluateChatAdmission(incoming);
      admissions.push(admission.disposition);

      suppressNextSelfReply(channel.id);
      const unrelatedManual = normalizeChatInvocation({
        client,
        message,
        isFromQueue: false,
        isManuallyTriggered: true,
        borrowsTriggerMessage: true,
      });
      await evaluateChatAdmission(unrelatedManual);
      expect(unrelatedManual.suppressSelfReply).toBeUndefined();
      expect(selfReplySuppressionUntil.has(channel.id)).toBe(true);
      selfReplySuppressionUntil.delete(channel.id);

      const lockEntry = getOrCreateChannelLockEntry(channel.id, guild.id);
      acquireChannelLockForTurn(lockEntry, {
        messageId: message.id,
        userDiscId: message.author.id,
        isPersonaJob: false,
        isCommandTriggered: true,
        suppressSelfReply: incoming.suppressSelfReply,
      });
      const botEcho = (id: string) =>
        ({
          ...message,
          id,
          author: { id: "fixture-bot", username: "Tomori", bot: true },
          content: "welcome line",
        }) as unknown as Message;
      const inFlightEcho = await evaluateChatAdmission(
        normalizeChatInvocation({ client, message: botEcho("100000000000000201"), isFromQueue: false }),
      );
      echoReasons.push(inFlightEcho.reason);
      releaseChannelLockAndReplayQueue({
        channelId: channel.id,
        lockEntry,
        completedMessageId: message.id,
        processQueuedMessage: async () => {},
      });
      const postReleaseEcho = await evaluateChatAdmission(
        normalizeChatInvocation({ client, message: botEcho("100000000000000202"), isFromQueue: false }),
      );
      echoReasons.push(postReleaseEcho.reason);
      if (options.generation) await input.onGenerationResult?.(...options.generation);
      return admission.disposition;
    }),
  ];
  try {
    await handler(client, member);
    const wouldReplyToMember = async (id: string) => {
      const reply = { ...message, id, author: member.user, content: "Thanks!" } as Message;
      await observeWelcomeReply(reply, Promise.resolve(null));
      return chat.shouldBotReply(reply, persona, [persona], { referencedMessage: null });
    };
    await options.afterJoin?.({ queuedWelcome, wouldReplyToMember });
    return {
      admissions,
      echoReasons,
      blacklistReads: blacklist.mock.calls.length,
      mentionChecks: mentionCheck.mock.calls.length,
      prompt: contexts
        .flatMap((context) => context.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])))
        .join("\n"),
    };
  } finally {
    for (const spy of spies) spy.mockRestore();
    clearChannelProcessingQueue(channel.id);
    selfReplySuppressionUntil.delete(channel.id);
  }
}

describe("welcome attribution", () => {
  it("admits a welcome anchored on a blacklisted bystander's message and suppresses its gateway echoes", async () => {
    const result = await runWelcome();
    expect(result.admissions).toEqual(["run"]);
    expect(result.echoReasons).toEqual(["self_reply_suppressed", "self_reply_suppressed"]);
    expect(result.blacklistReads).toBe(0);
  });

  it("includes roles fetched after onboarding in standalone and member-carried greetings", async () => {
    for (const takeHandoff of [false, true]) {
      const result = await runWelcome({ takeHandoff });
      expect(result.prompt).toContain(JSON.stringify(["Português", "Community"]));
      expect(result.prompt).not.toContain("@everyone");
      if (takeHandoff) expect(result.admissions).toEqual([]);
    }
  });

  it("keeps roles out of greetings when member privacy hides them", async () => {
    for (const privacyLevel of [PrivacyLevel.PARTIAL, PrivacyLevel.FULL]) {
      for (const takeHandoff of [false, true]) {
        const result = await runWelcome({ privacyLevel, takeHandoff });
        expect(result.prompt).toContain("Mirri");
        expect(result.prompt).not.toContain("Português");
        expect(result.prompt).not.toContain("Community");
      }
    }
  });

  it("arms a queued welcome only after a completed greeting and checks its mention once anything was posted", async () => {
    for (const outcome of WELCOME_OUTCOMES) {
      let armedAfterSettle: boolean | undefined;
      const result = await runWelcome({
        queueWelcome: true,
        afterJoin: async ({ queuedWelcome, wouldReplyToMember }) => {
          expect(await wouldReplyToMember("100000000000000101")).toBe(false);
          await queuedWelcome?.onGenerationResult?.(...welcomeGeneration(outcome));
          armedAfterSettle = await wouldReplyToMember("100000000000000103");
        },
      });
      expect(armedAfterSettle).toBe(outcome === "completed");
      expect(result.mentionChecks).toBe(postsGreeting(outcome) ? 1 : 0);
    }
  });

  it("checks the mention of a posted greeting even when its turn ends early, and never after a greeting that posted nothing", async () => {
    for (const outcome of WELCOME_OUTCOMES) {
      const result = await runWelcome({ generation: welcomeGeneration(outcome) });
      expect(result.mentionChecks).toBe(postsGreeting(outcome) ? 1 : 0);
    }
  });
});

function postsGreeting(outcome: WelcomeOutcome): boolean {
  return outcome === "completed" || outcome === "partial_timeout";
}

function welcomeGeneration(outcome: WelcomeOutcome): Parameters<ChatGenerationResultHandler> {
  if (outcome === "empty_response" || outcome === "error") {
    return [{ status: outcome, streamResults: [{ status: outcome }], personaResponses: [] }, []];
  }
  const greetingId = "100000000000000102";
  const status = outcome === "completed" ? "completed" : "timeout";
  return [
    {
      status,
      streamResults: [
        {
          status,
          firstMessageId: greetingId,
          accumulatedText: "Welcome!",
          ...(status === "timeout" && { data: new Error("SDK_CALL_TIMEOUT: provider call timed out.") }),
        },
      ],
      personaResponses: [{ personaId: 1, personaName: "Mirri", text: "Welcome!" }],
      firstDeliveredMessageId: greetingId,
    },
    [
      {
        messageId: greetingId,
        channelId: "welcome-channel",
        route: "bot",
        webhookId: null,
        identity: { username: "Mirri" },
        speaker: { personaId: 1, kind: "appearance" },
      },
    ],
  ];
}
