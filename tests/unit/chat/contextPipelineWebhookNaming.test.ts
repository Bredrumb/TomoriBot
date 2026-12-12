import { describe, expect, it, spyOn } from "bun:test";
import type { Message } from "discord.js";
import { buildChatTurnContext } from "@/utils/chat/contextPipeline";
import { normalizeChatInvocation } from "@/utils/chat/admission";
import type { ChatTurn } from "@/utils/chat/types";
import { PrivacyLevel } from "@/types/db/schema";
import * as blockCache from "@/utils/cache/personaUserBlockCache";
import * as userCache from "@/utils/cache/userCache";
import * as dbClient from "@/utils/db/client";
import { userNamingRepository } from "@/utils/db/repositories";
import { messageProxyRepository } from "@/utils/db/repositories/MessageProxyRepository";
import * as contextBuilder from "@/utils/text/contextBuilder";
import { MessageIdMap } from "@/utils/text/messageIdMap";
import { createPersona, createUserRow } from "../../helpers/fixtures";

const USER_ID = "400000000000000001";
const FOREIGN_WEBHOOK_ID = "500000000000000001";

describe("webhook authors in history naming", () => {
  it("keeps a foreign webhook's live name when a stale users row shares its ID", async () => {
    const persona = createPersona({
      persona_id: 1,
      config: {
        time_awareness_enabled: false,
        personal_memories_enabled: true,
        emoji_usage_enabled: false,
        sticker_usage_enabled: false,
      },
    });
    const userRow = createUserRow({ user_id: 1, user_disc_id: USER_ID, user_nickname: "Mirri Saved" });
    const staleWebhookRow = createUserRow({ user_id: 2, user_disc_id: FOREIGN_WEBHOOK_ID, user_nickname: "Juno" });
    const client = {
      user: { id: "fixture-bot", username: "Tomori" },
      guilds: { cache: new Map() },
      users: { fetch: async (id: string) => ({ id, username: id }) },
    };
    const channel = {
      id: "fixture-channel",
      isThread: () => false,
      messages: { cache: new Map(), fetch: async () => new Map(messages.map((message) => [message.id, message])) },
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
    const messages = [
      {
        ...base,
        id: "foreign-webhook-post",
        webhookId: FOREIGN_WEBHOOK_ID,
        author: { id: FOREIGN_WEBHOOK_ID, username: "Bau", bot: true },
        content: "a post from another bot's persona",
      },
      {
        ...base,
        id: "user-post",
        author: { id: USER_ID, username: "mirri", bot: false },
        content: "hello",
      },
    ] as unknown as Message[];
    const incoming = normalizeChatInvocation({ client: messages[1].client, message: messages[1], isFromQueue: false });
    const turn = {
      persona,
      tomoriState: persona,
      mainPersona: persona,
      allPersonas: [persona],
      userRow,
      userDiscId: USER_ID,
      serverDiscId: "fixture-guild",
      isDMChannel: false,
      guild: null,
      triggeredPersonaIds: [persona.persona_id],
      requestSnapshot: { tomoriState: persona },
      lockedTurn: {
        channelId: channel.id,
        admission: { incoming, client, message: messages[1], channel, locale: "en-US" },
      },
    } as unknown as ChatTurn;
    const rowsByDiscordId = new Map([
      [USER_ID, userRow],
      [FOREIGN_WEBHOOK_ID, staleWebhookRow],
    ]);
    let historyUserLabels: Map<string, string> | undefined;
    const spies = [
      spyOn(messageProxyRepository, "getMessageIdentitiesByMessageIds").mockResolvedValue(new Map()),
      spyOn(dbClient, "sql").mockImplementation((async () => []) as unknown as typeof dbClient.sql),
      spyOn(userCache, "getCachedUserRow").mockImplementation(async (id: string) => rowsByDiscordId.get(id) ?? null),
      spyOn(userCache, "getCachedPrivacyLevel").mockResolvedValue(PrivacyLevel.MINIMAL),
      spyOn(userCache, "getCachedBlacklistStatus").mockResolvedValue(false),
      spyOn(blockCache, "getCachedActiveBlocksForPersona").mockResolvedValue([]),
      spyOn(userNamingRepository, "loadPreferences").mockResolvedValue(new Map()),
      spyOn(contextBuilder, "buildContext").mockImplementation(async (params) => {
        historyUserLabels = params.historyUserLabels;
        return {
          contextItems: [],
          tailDirectives: [],
          lowerPriorityTailDirectives: [],
          messageIdMap: new MessageIdMap(),
        };
      }),
    ];
    try {
      const result = await buildChatTurnContext(turn);
      const webhookPost = result.simplifiedMessages.find((message) => message.id === "foreign-webhook-post");
      expect(webhookPost?.authorId).toBe(FOREIGN_WEBHOOK_ID);
      expect(webhookPost?.authorName).toBe("Bau");
      expect(historyUserLabels?.has(FOREIGN_WEBHOOK_ID)).toBe(false);
      expect(historyUserLabels?.get(USER_ID)).toBe("Mirri Saved");
    } finally {
      for (const spy of spies.reverse()) spy.mockRestore();
    }
  });
});
