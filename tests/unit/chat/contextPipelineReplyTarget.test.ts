import { describe, expect, it, mock, spyOn } from "bun:test";
import type { Message } from "discord.js";
import { ButtonStyle, Collection, ComponentType, MessageReferenceType, MessageType } from "discord.js";
import { buildChatTurnContext } from "@/utils/chat/contextPipeline";
import { normalizeChatInvocation } from "@/utils/chat/admission";
import type { ChatTurn } from "@/utils/chat/types";
import { PrivacyLevel } from "@/types/db/schema";
import * as blockCache from "@/utils/cache/personaUserBlockCache";
import * as userCache from "@/utils/cache/userCache";
import * as dbClient from "@/utils/db/client";
import * as contextBuilder from "@/utils/text/contextBuilder";
import { log } from "@/utils/misc/logger";
import { createChatLatencyInvocation, runWithChatTurnLatency } from "@/utils/chat/turnLatency";
import { MessageIdMap } from "@/utils/text/messageIdMap";
import { channelLocks, getOrCreateChannelLockEntry } from "@/utils/chat/channelQueue";
import {
  recordHistoryWindowChange,
  selectAnchoredHistory,
  setHistoryWindowGatewayConnected,
} from "@/utils/chat/historyWindow";
import { createPersona, createUserRow } from "../../helpers/fixtures";

describe("history reply context", () => {
  it.each([
    "cached",
    "evicted",
    "forwarded-thread",
    "prefetched",
    "prefetch-failure",
    "reused",
    "queued-missing",
    "queued-deleted",
    "older-reply-control",
    "manual-skill",
    "reply-controls-row",
    "literal-system",
    "merged",
    "reset",
    "compact_refresh",
  ])("resolves history references: %s", async (scenario) => {
    const prefetch = scenario.startsWith("prefetch");
    const fail = scenario === "prefetch-failure";
    const channelEvicted = scenario === "evicted";
    const forwardedThread = scenario === "forwarded-thread";
    const olderReplyControl = scenario === "older-reply-control";
    const persona = createPersona({
      config: {
        time_awareness_enabled: false,
        personal_memories_enabled: false,
        emoji_usage_enabled: false,
        sticker_usage_enabled: false,
      },
    });
    const targets = new Map<string, Message>();
    const release = Promise.withResolvers<void>();
    const fourStarted = Promise.withResolvers<void>();
    let active = 0;
    let maximumActive = 0;
    const fetchById = mock(async (id: string) => {
      active++;
      maximumActive = Math.max(maximumActive, active);
      if (active === 4) fourStarted.resolve();
      try {
        await release.promise;
        if (fail && id === "target-5") throw new Error("missing target");
        const target = targets.get(id);
        if (!target) throw new Error("reply target fetched individually");
        return target;
      } finally {
        active--;
      }
    });
    const fetchAnchor = mock(async (id: string) => messages.find((message) => message.id === id));
    let historyFetched = false;
    let historyFetches = 0;
    const channel = {
      id: "fixture-channel",
      isThread: () => false,
      messages: {
        cache: new Map(),
        fetch: async (options: string | { message: string } | { limit: number }) => {
          if (typeof options === "string") return fetchById(options);
          if ("message" in options) return fetchAnchor(options.message);
          historyFetched = true;
          historyFetches++;
          const recent = forwardedThread
            ? messages.slice(0, 1)
            : scenario === "queued-missing" || olderReplyControl
              ? messages.slice(1)
              : messages;
          return new Map(recent.map((message) => [message.id, message]));
        },
      },
    };
    const client = {
      user: { id: "fixture-bot", username: "Tomori" },
      guilds: { cache: new Map() },
      users: { fetch: async (id: string) => ({ id, username: id }) },
    };
    const base = {
      guildId: "fixture-guild",
      channelId: channel.id,
      webhookId: null,
      channel,
      client,
      embeds: [],
      components: [],
      attachments: new Map(),
      stickers: new Map(),
      messageSnapshots: new Collection(),
      reactions: { cache: new Map() },
      createdTimestamp: 1700000000000,
      type: 0,
    };
    // The history fetch returns newest first, as Discord does.
    const messages = [
      {
        ...base,
        id: "reply",
        author: { id: "fixture-juno", username: "Juno", bot: false },
        content: "what did you mean?",
        reference: { messageId: "target", channelId: channel.id, type: MessageReferenceType.Default },
      },
      {
        ...base,
        id: "target",
        author: { id: "fixture-mirri", username: "Mirri", bot: false },
        content: "the second option",
        reference: null,
      },
    ] as unknown as Message[];
    const replyBody = scenario === "literal-system" ? "[System: a literal quotation]" : messages[0].content;
    messages[0].content = replyBody;
    if (scenario === "reply-controls-row") {
      const author = { ...client.user, bot: true };
      const components = [
        {
          type: ComponentType.ActionRow,
          components: [
            {
              type: ComponentType.Button,
              style: ButtonStyle.Secondary,
              label: "↻",
              customId: "reply-controls:v1:retry:en-US",
            },
          ],
        },
      ];
      Object.assign(messages[1], { author, components });
      messages.splice(1, 0, {
        ...base,
        id: "controls",
        author,
        content: "",
        components,
        reference: { messageId: "target", channelId: channel.id, type: MessageReferenceType.Default },
      } as unknown as Message);
    }
    if (scenario === "merged") {
      messages.unshift({ ...messages[0], id: "followup", content: "and another thing", reference: null } as Message);
    }
    const resetScenario = scenario === "reset" || scenario === "compact_refresh";
    if (resetScenario) {
      const template = messages[0];
      messages.splice(
        0,
        messages.length,
        ...Array.from(
          { length: 80 },
          (_, index) =>
            ({
              ...template,
              id: String(80 - index),
              author: { ...template.author, id: `speaker-${index % 2}` },
              reference: null,
            }) as Message,
        ),
      );
      selectAnchoredHistory(channel.id, [...messages].reverse(), 80);
      messages[20].embeds = [
        {
          title: "Conversation boundary",
          description: "Retained summary",
          footer: { text: `[tomori:v1:${scenario}]` },
        },
      ] as Message["embeds"];
    }
    if (prefetch) {
      const reply = messages[0];
      const target = messages[1];
      for (let i = 0; i < 6; i++) {
        targets.set(`target-${i}`, { ...target, id: `target-${i}`, content: `target content ${i}` } as Message);
      }
      messages.splice(
        0,
        messages.length,
        ...Array.from(
          { length: 7 },
          (_, i) =>
            ({
              ...reply,
              id: `reply-${i}`,
              author: { ...reply.author, id: `author-${i}` },
              content: `reply content ${i}`,
              reference: { messageId: `target-${i % 6}`, channelId: channel.id, type: MessageReferenceType.Default },
            }) as Message,
        ),
      );
    }
    const windowScenario = scenario === "reused" || scenario.startsWith("queued-");
    if (windowScenario) {
      messages[0].id = "101";
      messages[1].id = "100";
      if (messages[0].reference) messages[0].reference.messageId = "100";
      getOrCreateChannelLockEntry(channel.id, "fixture-guild").isLocked = true;
    }
    if (olderReplyControl) {
      Object.assign(messages[0], { id: "100", author: { ...client.user, bot: true }, reference: null });
      messages[1].id = "101";
    }
    if (scenario === "manual-skill") {
      Object.assign(messages[0], { author: { ...client.user, bot: true }, reference: null });
    }
    const fetchReference = mock(async () => messages[1]);
    if (forwardedThread) {
      Object.assign(messages[0], {
        type: MessageType.ThreadStarterMessage,
        content: "",
        reference: { messageId: "target", channelId: "parent-channel", type: MessageReferenceType.Default },
        fetchReference,
      });
      Object.assign(messages[1], {
        channelId: "parent-channel",
        content: "",
        reference: { messageId: "original", channelId: "source-channel", type: MessageReferenceType.Forward },
        messageSnapshots: new Collection([
          [
            "original",
            {
              content: "",
              attachments: new Collection([
                [
                  "image",
                  {
                    name: "image.png",
                    url: "https://cdn.discordapp.com/attachments/1/2/image.png",
                    proxyURL: "https://media.discordapp.net/attachments/1/2/image.png",
                    contentType: "image/png",
                  },
                ],
              ]),
              embeds: [],
              stickers: new Collection(),
            },
          ],
        ]),
      });
    }
    for (const message of messages) {
      Object.defineProperty(message, "channel", {
        get: () => (channelEvicted && historyFetched ? null : channel),
      });
    }
    const incoming = normalizeChatInvocation({ client: messages[0].client, message: messages[0], isFromQueue: false });
    const turn = {
      persona,
      tomoriState: persona,
      mainPersona: persona,
      allPersonas: [persona],
      userRow: createUserRow(),
      userDiscId: "fixture-juno",
      triggererName: "Juno",
      triggererFormattedName: "Juno",
      serverDiscId: "fixture-guild",
      isDMChannel: false,
      guild: null,
      triggeredPersonaIds: [persona.persona_id],
      requestSnapshot: { tomoriState: persona },
      lockedTurn: {
        channelId: channel.id,
        admission: { incoming, client, message: messages[0], channel, locale: "en-US" },
      },
    } as unknown as ChatTurn;
    const sql = spyOn(dbClient, "sql").mockImplementation((async () => []) as unknown as typeof dbClient.sql);
    const read = spyOn(userCache, "getCachedUserRow").mockResolvedValue(null);
    const privacy = spyOn(userCache, "getCachedPrivacyLevel").mockResolvedValue(PrivacyLevel.MINIMAL);
    const blacklist = spyOn(userCache, "getCachedBlacklistStatus").mockResolvedValue(false);
    const blocks = spyOn(blockCache, "getCachedActiveBlocksForPersona").mockResolvedValue([]);
    const builder = spyOn(contextBuilder, "buildContext").mockResolvedValue({
      contextItems: [],
      tailDirectives: [],
      lowerPriorityTailDirectives: [],
      messageIdMap: new MessageIdMap(),
    });
    const metric = spyOn(log, "metric").mockImplementation(() => {});
    try {
      if (scenario === "manual-skill") {
        incoming.isManuallyTriggered = true;
        incoming.manualSystemPrompt = "Recap this conversation.";
        incoming.manualTriggerInvoker = { userDiscId: turn.userDiscId, username: turn.triggererName };
        const ordinary = await buildChatTurnContext(turn);
        expect(ordinary.simplifiedMessages.at(-1)?.authorType).toBe("persona");
        turn.lockedTurn.admission.incoming = normalizeChatInvocation({ ...incoming, manualSkill: true });
        const result = await buildChatTurnContext(turn);
        expect(result.streamingContext.disableSkill).toBe(true);
        expect(result.contextItems.at(-1)?.parts).toEqual([
          { type: "text", text: `[System: ${incoming.manualSystemPrompt}]` },
        ]);
        expect(result.contextItems).not.toEqual(ordinary.contextItems);
        return;
      }
      if (windowScenario) {
        if (scenario === "reused") {
          const baseline = await buildChatTurnContext(turn);
          turn.personaIndex = 1;
          const reused = await buildChatTurnContext(turn);
          expect(reused.simplifiedMessages).toEqual(baseline.simplifiedMessages);
          expect(reused.messageIdMap).toEqual(baseline.messageIdMap);
          expect(historyFetches).toBe(1);
        } else {
          incoming.isFromQueue = true;
          if (scenario === "queued-deleted") {
            await buildChatTurnContext(turn);
            recordHistoryWindowChange(channel.id, "101", "deleted");
            messages.shift();
          }
          const result = await buildChatTurnContext(turn);
          expect(result.simplifiedMessages.some((message) => message.id === "101")).toBe(scenario === "queued-missing");
        }
        return;
      }
      if (olderReplyControl) {
        incoming.isManuallyTriggered = true;
        incoming.fastRegeneration = {
          action: "continue",
          replyId: "100",
          messageIds: ["100"],
          relatedDeliveryIds: new Set(),
          consume: () => true,
        };
        const result = await buildChatTurnContext(turn);
        expect(fetchAnchor).toHaveBeenCalledWith("100");
        expect(result.simplifiedMessages.map(({ id }) => id)).toEqual(["100", "101"]);
        return;
      }
      if (prefetch) {
        for (const [id, target] of targets) channel.messages.cache.set(id, target);
        const baseline = await buildChatTurnContext(turn);
        channel.messages.cache.clear();
        const pending = runWithChatTurnLatency(createChatLatencyInvocation(Date.now(), "message"), 0, 0, () =>
          buildChatTurnContext(turn),
        );
        await Promise.race([
          fourStarted.promise,
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("four reply fetches did not start")), 2000),
          ),
        ]);
        expect(fetchById).toHaveBeenCalledTimes(4);
        release.resolve();
        const result = await pending;
        expect(maximumActive).toBe(4);
        expect(fetchById.mock.calls.map(([id]) => id).sort()).toEqual([...targets.keys()].sort());
        expect(metric.mock.calls.find(([name]) => name === "chat_turn_latency")?.[1]).toMatchObject({
          reply_fetches: 6,
        });
        if (!fail) {
          expect(result.simplifiedMessages).toEqual(baseline.simplifiedMessages);
          expect(result.messageIdMap).toEqual(baseline.messageIdMap);
        } else {
          for (const message of result.simplifiedMessages) {
            const expected = baseline.simplifiedMessages.find((entry) => entry.id === message.id);
            if (message.id === "reply-5") {
              expect(message.content).toBe(messages.find((entry) => entry.id === message.id)?.content ?? null);
            } else {
              expect(message.content?.replace(/ref_\d+/g, "ref")).toBe(expected?.content?.replace(/ref_\d+/g, "ref"));
            }
          }
        }
        return;
      }
      const result = await buildChatTurnContext(turn);
      if (resetScenario) {
        expect(result.simplifiedMessages.some((message) => Number(message.id) < 60)).toBe(false);
        expect(result.simplifiedMessages.some((message) => message.id === "60")).toBe(scenario === "compact_refresh");
        expect(result.simplifiedMessages.at(-1)?.id).toBe("80");
        return;
      }
      const reply = result.simplifiedMessages.find((message) => message.id === "reply");
      const target = result.simplifiedMessages.find((message) => message.id === "target");
      expect(fetchById).not.toHaveBeenCalled();
      if (scenario === "reply-controls-row") {
        expect(result.simplifiedMessages.map((message) => message.id)).toEqual(["target", "reply"]);
        expect(target?.combinedMessageIds ?? []).not.toContain("controls");
        expect(target?.content).toBe(messages[2].content);
        return;
      }
      if (forwardedThread) {
        expect(fetchReference).toHaveBeenCalledTimes(1);
        expect(reply?.imageAttachments).toHaveLength(1);
        expect(reply?.imageAttachments[0]?.source).toEqual({ kind: "reply", messageId: "reply" });
        expect(reply?.mediaSourceMessageIds).toEqual(["reply"]);
        return;
      }
      expect(target?.content).toContain(messages.find((message) => message.id === "target")?.content ?? "");
      expect(reply?.content).toContain(replyBody);
      expect(reply?.completionContent).toBe(scenario === "merged" ? `${replyBody}\nand another thing` : replyBody);
      if (!channelEvicted && scenario !== "merged") expect(reply?.content).toContain(messages[1].content);
    } finally {
      setHistoryWindowGatewayConnected(0, true);
      if (windowScenario) channelLocks.delete(channel.id);
      release.resolve();
      for (const spy of [sql, read, privacy, blacklist, blocks, builder, metric]) spy.mockRestore();
    }
  });
});
