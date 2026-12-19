import { describe, expect, it, spyOn } from "bun:test";
import { MessageReferenceType, type Message } from "discord.js";
import { buildChatTurnContext } from "@/utils/chat/contextPipeline";
import { normalizeChatInvocation } from "@/utils/chat/admission";
import type { ChatTurn } from "@/utils/chat/types";
import { PrivacyLevel } from "@/types/db/schema";
import * as blockCache from "@/utils/cache/personaUserBlockCache";
import * as userCache from "@/utils/cache/userCache";
import * as dbClient from "@/utils/db/client";
import * as proxyHistory from "@/utils/messageProxy/historyAttribution";
import * as minimalNotices from "@/utils/discord/minimalNoticeBodies";
import * as contextBuilder from "@/utils/text/contextBuilder";
import { MessageIdMap } from "@/utils/text/messageIdMap";
import { createPersona, createUserRow } from "../../helpers/fixtures";

describe("hidden authors in context", () => {
  it.each([
    "blocked slash command",
    "blocked slash command follow-up",
    "blocked proxy",
    "blacklisted proxy",
    "private proxy",
    "blacklisted proxy outside history",
    "private proxy outside history",
  ])("filters a %s before reading notices or quoting replies", async (scenario) => {
    const isProxy = scenario.includes("proxy");
    const isBlocked = scenario.startsWith("blocked");
    const outside = scenario.endsWith("outside history");
    const persona = createPersona({
      persona_id: 1,
      config: {
        time_awareness_enabled: false,
        personal_memories_enabled: false,
        emoji_usage_enabled: false,
        sticker_usage_enabled: false,
      },
    });
    const client = {
      user: { id: "fixture-bot", username: "Tomori" },
      guilds: { cache: new Map() },
      users: { fetch: async (id: string) => ({ id, username: id }) },
    };
    const channel = {
      id: "fixture-channel",
      isThread: () => false,
      messages: {
        cache: new Map(),
        fetch: async (options: string | { limit: number }) => {
          if (typeof options === "string") return target;
          const fetched = outside ? [reply] : [reply, target];
          return new Map(fetched.map((message) => [message.id, message]));
        },
      },
    };
    const base = {
      guildId: "fixture-guild",
      channelId: channel.id,
      webhookId: null,
      channel,
      client,
      reference: null,
      embeds: [],
      components: [],
      attachments: new Map(),
      stickers: new Map(),
      reactions: { cache: new Map() },
      createdTimestamp: 1700000000000,
      type: 0,
    };
    const target = {
      ...base,
      id: "hidden-target",
      ...(isProxy
        ? {
            webhookId: "proxy-hook",
            author: { id: "proxy-hook", username: "Mirri [light]", bot: true },
            content: "private phrase",
          }
        : {
            webhookId: scenario.endsWith("follow-up") ? client.user.id : null,
            author: { id: "fixture-bot", username: "Tomori", bot: true },
            interactionMetadata: { user: { id: "blocked-user" } },
            content: "",
            embeds: [{ title: "Headpat Time!", description: "<@blocked-user> is currently headpatting Tomori." }],
          }),
    } as unknown as Message;
    const reply = {
      ...base,
      id: "other-user",
      author: { id: "fixture-user", username: "Juno", bot: false },
      content: "hello",
      reference: { messageId: target.id, channelId: channel.id, type: MessageReferenceType.Default },
    } as unknown as Message;
    const incoming = normalizeChatInvocation({ client: reply.client, message: reply, isFromQueue: false });
    const turn = {
      persona,
      tomoriState: persona,
      mainPersona: persona,
      allPersonas: [persona],
      userRow: createUserRow(),
      userDiscId: "fixture-user",
      serverDiscId: "fixture-guild",
      isDMChannel: false,
      guild: null,
      triggeredPersonaIds: [persona.persona_id],
      requestSnapshot: { tomoriState: persona },
      lockedTurn: {
        channelId: channel.id,
        admission: { incoming, client, message: reply, channel, locale: "en-US" },
      },
    } as unknown as ChatTurn;
    const sql = spyOn(dbClient, "sql").mockImplementation((async () => []) as unknown as typeof dbClient.sql);
    const read = spyOn(userCache, "getCachedUserRow").mockResolvedValue(null);
    const identity = {
      serviceId: "pluralkit",
      userDiscId: "pk:11111111-2222-4333-8444-555555555555",
      senderDiscId: "blocked-user",
      displayName: "Mirri",
    };
    const attribution = spyOn(proxyHistory, "resolveMessageProxyMessageIdentitiesForHistory").mockImplementation(
      async (messages) => (isProxy && messages.includes(target) ? new Map([[target.id, identity]]) : new Map()),
    );
    const notices = spyOn(minimalNotices, "resolveMinimalNoticeBodies").mockResolvedValue(new Map());
    const privacy = spyOn(userCache, "getCachedPrivacyLevel").mockImplementation(async (id) =>
      id === identity.senderDiscId && scenario.startsWith("private") ? PrivacyLevel.FULL : PrivacyLevel.MINIMAL,
    );
    const blacklist = spyOn(userCache, "getCachedBlacklistStatus").mockImplementation(
      async (_guild, id) => id === identity.senderDiscId && scenario.startsWith("blacklisted"),
    );
    const blocks = spyOn(blockCache, "getCachedActiveBlocksForPersona").mockResolvedValue(
      !isBlocked
        ? []
        : [
            {
              server_id: persona.server_id,
              persona_id: 1,
              user_disc_id: "blocked-user",
              block_type: "block",
              reason: "fixture",
              expires_at: new Date(Date.now() + 60 * 60 * 1000),
            },
          ],
    );
    const builder = spyOn(contextBuilder, "buildContext").mockResolvedValue({
      contextItems: [],
      tailDirectives: [],
      lowerPriorityTailDirectives: [],
      messageIdMap: new MessageIdMap(),
    });
    try {
      const result = await buildChatTurnContext(turn);
      expect(result.simplifiedMessages.some((msg) => msg.id === target.id)).toBe(false);
      expect(result.simplifiedMessages.find((msg) => msg.id === reply.id)?.content).toBe(reply.content);
      expect(notices.mock.calls.flatMap(([messages]) => Array.from(messages, (msg) => msg.id))).not.toContain(
        target.id,
      );
      const notice = result.simplifiedMessages.find((msg) => msg.isSystemNotice);
      if (isBlocked) {
        expect(notice?.content).toContain(isProxy ? identity.displayName : "<@blocked-user>");
        if (isProxy) expect(JSON.stringify(notice)).not.toContain(identity.senderDiscId);
      } else {
        expect(notice).toBeUndefined();
      }
    } finally {
      for (const spy of [sql, read, attribution, notices, privacy, blacklist, blocks, builder]) spy.mockRestore();
    }
  });
});
