import { describe, expect, it, spyOn } from "bun:test";
import type { Message } from "discord.js";
import { buildChatTurnContext } from "@/utils/chat/contextPipeline";
import { clearTextLookupResults, RecentLookupResults } from "@/utils/chat/recentLookupResults";
import { normalizeChatInvocation } from "@/utils/chat/admission";
import type { ChatTurn } from "@/utils/chat/types";
import { ContextItemTag, type StructuredContextItem } from "@/types/misc/context";
import { PrivacyLevel, type LlmRow } from "@/types/db/schema";
import * as blockCache from "@/utils/cache/personaUserBlockCache";
import * as assetCache from "@/utils/cache/emojiStickerCache";
import * as channelLlmCache from "@/utils/cache/channelLlmCache";
import * as userCache from "@/utils/cache/userCache";
import * as dbClient from "@/utils/db/client";
import * as contextBuilder from "@/utils/text/contextBuilder";
import { MessageIdMap } from "@/utils/text/messageIdMap";
import type { SimplifiedMessageForContext } from "@/utils/text/context/types";
import { systemContextItem } from "@/utils/text/context/systemContextItem";
import { createPersona, createSpokenTurn, createUserRow } from "../../helpers/fixtures";

function buildTurn(
  toolUseEnabled: boolean,
  messageId = "fixture-message",
  priorMessages: Message[] = [],
): { turn: ChatTurn; serverLlm: LlmRow } {
  const persona = createPersona({
    persona_id: 1,
    config: {
      tool_use_enabled: toolUseEnabled,
      time_awareness_enabled: false,
      personal_memories_enabled: false,
      emoji_usage_enabled: false,
      sticker_usage_enabled: false,
    },
  });
  const serverLlm = { ...persona.llm, llm_codename: "server-model", has_tools: true };
  persona.llm = serverLlm;
  const client = {
    user: { id: "fixture-bot", username: "Tomori" },
    guilds: { cache: new Map() },
    users: {
      fetch: async (id: string) => ({
        id,
        username: id,
        displayAvatarURL: () => "https://cdn.discordapp.com/embed/avatars/0.png",
      }),
    },
  };
  const channel = {
    id: "fixture-channel",
    isThread: () => false,
    messages: {
      cache: new Map(),
      fetch: async (request?: { message?: string }) =>
        request?.message
          ? priorMessages.find((entry) => entry.id === request.message)
          : new Map([[message.id, message]]),
    },
  };
  const message = {
    id: messageId,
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
    editedTimestamp: null,
    createdTimestamp: 1700000000000,
    type: 0,
    author: { id: "fixture-user", username: "Juno", bot: false },
    content: "hello",
  } as unknown as Message;
  const incoming = normalizeChatInvocation({ client: message.client, message, isFromQueue: false });
  const turn = {
    persona,
    tomoriState: persona,
    mainPersona: persona,
    allPersonas: [persona],
    userRow: createUserRow(),
    userDiscId: "fixture-user",
    triggererName: "Juno",
    serverDiscId: "fixture-guild",
    isDMChannel: false,
    guild: null,
    textCredentialSource: "server",
    personalRoutingUserId: null,
    triggeredPersonaIds: [persona.persona_id],
    requestSnapshot: { tomoriState: persona },
    lockedTurn: {
      channelId: channel.id,
      admission: { incoming, client, message, channel, locale: "en-US" },
    },
  } as unknown as ChatTurn;
  return { turn, serverLlm };
}

describe("context pipeline prompt model", () => {
  it.each([
    "voice",
    "text",
  ] as const)("keeps a completed lookup in the next %s prompt before any delivered answer", async (mode) => {
    const first = buildTurn(true, "100000000000000001").turn;
    clearTextLookupResults(first.lockedTurn.channelId);
    const original = first.lockedTurn.admission.message;
    const next = buildTurn(true, "100000000000000002", [original]).turn;
    const excerpt = "Tide readings: 3.8 m, 4.2 m";
    const room = new RecentLookupResults();
    const entry = (id: string): SimplifiedMessageForContext => ({
      id,
      authorId: original.author.id,
      authorName: "Juno",
      authorType: "user",
      content: "harbor tides",
      imageAttachments: [],
      videoAttachments: [],
    });
    const otherSpeaker = { ...entry("100000000000000000"), authorId: "other-speaker" };
    const spies = [
      spyOn(dbClient, "sql").mockImplementation((async () => []) as unknown as typeof dbClient.sql),
      spyOn(userCache, "getCachedUserRow").mockResolvedValue(null),
      spyOn(userCache, "getCachedPrivacyLevel").mockResolvedValue(PrivacyLevel.MINIMAL),
      spyOn(userCache, "getCachedBlacklistStatus").mockResolvedValue(false),
      spyOn(blockCache, "getCachedActiveBlocksForPersona").mockResolvedValue([]),
      spyOn(channelLlmCache, "getCachedChannelLlm").mockResolvedValue(null),
    ];
    let pinned: string | undefined;
    const builder = spyOn(contextBuilder, "buildContext").mockImplementation(async (params) => {
      pinned = params.lookupResults;
      return {
        contextItems: [],
        tailDirectives: [],
        lowerPriorityTailDirectives: [],
        messageIdMap: new MessageIdMap(),
      };
    });
    try {
      if (mode === "voice") {
        for (const turn of [first, next]) {
          const id = turn.lockedTurn.admission.message.id;
          turn.lockedTurn.admission.incoming.manualStreamingContextOverrides = {
            spokenTurn: createSpokenTurn({
              history: [otherSpeaker, entry(id)],
              speakerTurns: 1,
              lookups: { results: room, sources: [otherSpeaker, entry(id)], canRecord: () => true },
            }),
          };
        }
      }
      const context = await buildChatTurnContext(first);
      context.recordLookup?.("web_search", `${excerpt}\napi_key=fixture-sensitive-value`);
      const resumed = await buildChatTurnContext(next);
      expect(pinned).toContain(excerpt);
      expect(pinned).not.toContain("fixture-sensitive-value");
      expect(JSON.stringify(resumed.simplifiedMessages)).not.toContain(excerpt);
      if (mode === "voice") {
        spyOn(userCache, "getCachedPrivacyLevel").mockImplementation(async (id) =>
          id === otherSpeaker.authorId ? PrivacyLevel.FULL : PrivacyLevel.MINIMAL,
        );
        await buildChatTurnContext(next);
        expect(pinned).toBeUndefined();
      } else {
        for (let followup = 2; followup <= 6; followup++) {
          const distinct = buildTurn(true, String(BigInt(original.id) + BigInt(followup)), [original]).turn;
          await buildChatTurnContext(distinct);
          expect(Boolean(pinned?.includes(excerpt))).toBe(followup <= 5);
          await buildChatTurnContext(distinct);
          expect(Boolean(pinned?.includes(excerpt))).toBe(followup <= 5);
        }
        const refreshed = await buildChatTurnContext(first);
        refreshed.recordLookup?.("web_search", excerpt);
        Object.assign(original, { editedTimestamp: Date.now() });
        await buildChatTurnContext(next);
        expect(pinned).toBeUndefined();
        const edited = await buildChatTurnContext(first);
        edited.recordLookup?.("web_search", excerpt);
        await buildChatTurnContext(next);
        expect(pinned).toContain(excerpt);
        clearTextLookupResults(first.lockedTurn.channelId);
        await buildChatTurnContext(next);
        expect(pinned).toBeUndefined();
      }
    } finally {
      builder.mockRestore();
      for (const spy of spies) spy.mockRestore();
    }
  });

  it("skips the server asset cache for spoken replies but still loads it for text replies", async () => {
    for (const spoken of [true, false]) {
      const { turn } = buildTurn(true);
      turn.guild = { id: "fixture-guild" } as NonNullable<ChatTurn["guild"]>;
      turn.lockedTurn.admission.incoming.manualStreamingContextOverrides = spoken
        ? { spokenTurn: createSpokenTurn() }
        : undefined;
      const historyReached = new Error("history boundary");
      const assets = spyOn(assetCache, "loadEmojiStickerCache").mockResolvedValue({
        emojis: [],
        stickers: [],
        customs: [],
      });
      const history = spyOn(turn.lockedTurn.admission.message.channel.messages, "fetch").mockRejectedValue(
        historyReached,
      );
      const blocks = spyOn(blockCache, "getCachedActiveBlocksForPersona").mockRejectedValue(historyReached);
      try {
        await expect(buildChatTurnContext(turn)).rejects.toBe(historyReached);
        expect(assets).toHaveBeenCalledTimes(spoken ? 0 : 1);
      } finally {
        history.mockRestore();
        blocks.mockRestore();
        assets.mockRestore();
      }
    }
  });

  it("uses session history without Discord reads for new turns, retries, and queued turns", async () => {
    for (const { empty, speakerTurns } of [
      { empty: false, speakerTurns: undefined },
      { empty: true, speakerTurns: undefined },
      { empty: false, speakerTurns: 0 },
    ]) {
      const { turn, serverLlm } = buildTurn(true);
      const personaModel = { ...serverLlm, llm_id: 14, llm_codename: "main-persona-model" };
      turn.persona.persona_llm = personaModel;
      turn.lockedTurn.admission.incoming.isUserImpersonation = true;
      turn.lockedTurn.admission.incoming.replyAsPersona = true;
      turn.lockedTurn.admission.incoming.impersonatedUserId = "fixture-user";
      const entry: SimplifiedMessageForContext = {
        id: "voice-caption",
        authorId: "fixture-user",
        authorName: "Juno",
        authorType: "user",
        content: "A spoken question",
        imageAttachments: [],
        videoAttachments: [],
      };
      const snapshot: SimplifiedMessageForContext[] = empty
        ? []
        : [
            { ...entry, id: "prior-caption" },
            {
              ...entry,
              id: "prior-reply",
              authorId: "fixture-bot",
              authorType: "persona",
              personaName: turn.persona.persona_nickname,
              authorPersonaId: turn.persona.persona_id,
            },
            entry,
          ];
      const voiceInstruction: StructuredContextItem = {
        ...systemContextItem(["Use plain speech."]),
        metadataTag: ContextItemTag.SPOKEN_REPLY_INSTRUCTION,
      };
      turn.lockedTurn.admission.incoming.injectedContextItems = [voiceInstruction];
      turn.lockedTurn.admission.incoming.manualStreamingContextOverrides = {
        spokenTurn: createSpokenTurn({ history: snapshot, speakerTurns }),
      };
      const historyFetch = spyOn(turn.lockedTurn.admission.message.channel.messages, "fetch").mockRejectedValue(
        new Error("Voice history must not read Discord"),
      );
      const seen: SimplifiedMessageForContext[][] = [];
      const spies = [
        spyOn(dbClient, "sql").mockImplementation((async () => []) as unknown as typeof dbClient.sql),
        spyOn(userCache, "getCachedUserRow").mockResolvedValue(null),
        spyOn(userCache, "getCachedPrivacyLevel").mockResolvedValue(PrivacyLevel.MINIMAL),
        spyOn(userCache, "getCachedBlacklistStatus").mockResolvedValue(false),
        spyOn(blockCache, "getCachedActiveBlocksForPersona").mockResolvedValue([]),
        spyOn(channelLlmCache, "getCachedChannelLlm").mockResolvedValue(null),
        spyOn(contextBuilder, "buildContext").mockImplementation(async (params) => {
          expect(params.snapshot?.tomoriState?.llm.llm_codename).toBe(personaModel.llm_codename);
          expect(params.snapshot?.tomoriState?.llm.has_tools).toBe(false);
          seen.push(params.simplifiedMessageHistory);
          const contextItems = params.simplifiedMessageHistory.map(
            (message): StructuredContextItem => ({
              role: message.authorType === "user" ? "user" : "model",
              metadataTag: ContextItemTag.DIALOGUE_HISTORY,
              messageId: message.id,
              sender: { id: message.authorId, name: message.authorName, type: message.authorType },
              parts: [{ type: "text", text: message.content ?? "" }],
            }),
          );
          return {
            contextItems: [...contextItems, systemContextItem(["Pending context."])],
            nativeContextItems: contextItems.map((item) => ({ ...item })),
            tailDirectives: [],
            lowerPriorityTailDirectives: [],
            nudgeInjectionDepth: 0,
            messageIdMap: new MessageIdMap(),
          };
        }),
      ];
      try {
        const built = await buildChatTurnContext(turn);
        if (!empty) {
          const expected =
            speakerTurns === 0
              ? ["directive", "voice-caption"]
              : ["prior-caption", "directive", "prior-reply", "voice-caption"];
          for (const items of [built.contextItems, built.nativeContextItems ?? []]) {
            const order = items.flatMap((item) =>
              item.metadataTag === ContextItemTag.SPOKEN_REPLY_INSTRUCTION
                ? ["directive"]
                : item.messageId
                  ? [item.messageId]
                  : [],
            );
            expect(order).toEqual(expected);
          }
        }
        const incoming = turn.lockedTurn.admission.incoming;
        incoming.retryCount = 1;
        await buildChatTurnContext(turn);
        incoming.retryCount = 0;
        incoming.isFromQueue = true;
        await buildChatTurnContext(turn);
        expect(historyFetch).not.toHaveBeenCalled();
        const liveHistory = speakerTurns === 0 ? snapshot.slice(-1) : snapshot;
        expect(seen).toEqual([liveHistory, liveHistory, snapshot]);
      } finally {
        historyFetch.mockRestore();
        for (const spy of spies) spy.mockRestore();
      }
    }
  });

  it("filters private, blacklisted, and persona-blocked users out of session history", async () => {
    const { turn } = buildTurn(true);
    const entries: SimplifiedMessageForContext[] = ["visible", "private", "blacklisted", "blocked"].map((id) => ({
      id,
      authorId: id,
      authorName: id,
      authorType: "user",
      content: id,
      imageAttachments: [],
      videoAttachments: [],
    }));
    turn.lockedTurn.admission.incoming.manualStreamingContextOverrides = {
      spokenTurn: createSpokenTurn({ history: entries }),
    };
    const seen: string[] = [];
    const spies = [
      spyOn(dbClient, "sql").mockImplementation((async () => []) as unknown as typeof dbClient.sql),
      spyOn(userCache, "getCachedUserRow").mockResolvedValue(null),
      spyOn(userCache, "getCachedPrivacyLevel").mockImplementation(async (id) =>
        id === "private" ? PrivacyLevel.FULL : PrivacyLevel.MINIMAL,
      ),
      spyOn(userCache, "getCachedBlacklistStatus").mockImplementation(async (_serverId, id) => id === "blacklisted"),
      spyOn(blockCache, "getCachedActiveBlocksForPersona").mockResolvedValue([
        {
          server_id: turn.persona.server_id,
          persona_id: 1,
          user_disc_id: "blocked",
          block_type: "block",
          reason: "fixture",
          expires_at: new Date(Date.now() + 60 * 60 * 1000),
        },
      ]),
      spyOn(channelLlmCache, "getCachedChannelLlm").mockResolvedValue(null),
      spyOn(contextBuilder, "buildContext").mockImplementation(async (params) => {
        seen.push(...params.simplifiedMessageHistory.map((entry) => entry.id));
        return {
          contextItems: [],
          tailDirectives: [],
          lowerPriorityTailDirectives: [],
          nudgeInjectionDepth: 0,
          messageIdMap: new MessageIdMap(),
        };
      }),
    ];
    try {
      await buildChatTurnContext(turn);
      expect(seen).toEqual(["visible"]);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });

  it("gates tool-dependent context on the channel's model, narrowed by the Tool Use switch", async () => {
    const cases = [
      { channelHasTools: false, toolUseEnabled: true, expected: false },
      { channelHasTools: true, toolUseEnabled: false, expected: false },
      { channelHasTools: true, toolUseEnabled: true, expected: true },
    ];
    const failures: string[] = [];
    for (const { channelHasTools, toolUseEnabled, expected } of cases) {
      const { turn, serverLlm } = buildTurn(toolUseEnabled);
      const channelLlm = { ...serverLlm, llm_codename: "channel-model", has_tools: channelHasTools };
      const promptStates: Array<{ codename?: string; hasTools?: boolean }> = [];
      const spies = [
        spyOn(dbClient, "sql").mockImplementation((async () => []) as unknown as typeof dbClient.sql),
        spyOn(userCache, "getCachedUserRow").mockResolvedValue(null),
        spyOn(userCache, "getCachedPrivacyLevel").mockResolvedValue(PrivacyLevel.MINIMAL),
        spyOn(userCache, "getCachedBlacklistStatus").mockResolvedValue(false),
        spyOn(blockCache, "getCachedActiveBlocksForPersona").mockResolvedValue([]),
        spyOn(channelLlmCache, "getCachedChannelLlm").mockResolvedValue(channelLlm),
        spyOn(contextBuilder, "buildContext").mockImplementation(async (params) => {
          promptStates.push({
            codename: params.snapshot?.tomoriState?.llm.llm_codename,
            hasTools: params.snapshot?.tomoriState?.llm.has_tools,
          });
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
        const actual = JSON.stringify({ prompt: promptStates, generation: result.currentPersona.llm.llm_codename });
        const wanted = JSON.stringify({
          prompt: [{ codename: "channel-model", hasTools: expected }],
          generation: "server-model",
        });
        if (actual !== wanted) failures.push(`channel=${channelHasTools} toolUse=${toolUseEnabled}: ${actual}`);
      } finally {
        for (const spy of spies) spy.mockRestore();
      }
    }
    expect(failures).toEqual([]);
  });
});
