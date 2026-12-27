import { userNamingRepository } from "@/utils/db/repositories";
import { assemblePromptInspection } from "@/utils/text/promptInspection/assemble";
import { resolveMediaForModel } from "@/utils/text/context/mediaResolver";
import { applyAssistantPrefill } from "@/utils/chat/assistantPrefill";
import * as proxyHistory from "@/utils/messageProxy/historyAttribution";
import * as notices from "@/utils/discord/minimalNoticeBodies";
import { buildGeneratedMediaSourceLine } from "@/utils/discord/generatedMediaMetadata";
import * as voiceCache from "@/utils/audio/voiceTranscriptCache";
import { initializeLocalizer } from "@/utils/text/localizer";
import { localizedCopy } from "../../helpers/localeCases";
import { createGuildTextChannel } from "../../helpers/discordChannels";
import { naturalNudgeRepository } from "@/modules/natural-nudges/db/repositories";
import * as credentials from "@/utils/provider/credentialResolver";
import * as reunionPresence from "@/utils/chat/reunionPresence";
import { afterEach, beforeAll, describe, expect, it, spyOn, setSystemTime } from "bun:test";
import {
  Collection,
  ComponentType,
  type Message,
  MessageReferenceType,
  MessageType,
  PermissionsBitField,
} from "discord.js";
import { log } from "@/utils/misc/logger";
import { buildChatTurnContext } from "@/utils/chat/contextPipeline";
import { clearTextLookupResults, RecentLookupResults } from "@/utils/chat/recentLookupResults";
import { normalizeChatInvocation } from "@/utils/chat/admission";
import type { ChatTurn } from "@/utils/chat/types";
import { ContextItemTag, type StructuredContextItem } from "@/types/misc/context";
import { PrivacyLevel, type LlmRow, savedProviderConfigSchema } from "@/types/db/schema";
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
    options: { intents: new Set() },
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
  beforeAll(initializeLocalizer);

  afterEach(() => {
    setSystemTime();
    clearTextLookupResults("inspection-parity");
  });

  it("includes a DM speaker's reunion note in the prompt and keeps the claim for delivery", async () => {
    const { turn } = buildTurn(false);
    turn.persona.config.time_awareness_enabled = true;
    turn.isDMChannel = true;
    turn.serverDiscId = turn.userDiscId;
    turn.userRow = createUserRow({ user_disc_id: turn.userDiscId });
    Object.assign(turn.lockedTurn.admission.message, { guildId: null, guild: null });
    using _sql = spyOn(dbClient, "sql").mockImplementation((async () => []) as unknown as typeof dbClient.sql);
    using _privacy = spyOn(userCache, "getCachedPrivacyLevel").mockResolvedValue(PrivacyLevel.MINIMAL);
    using _blacklist = spyOn(userCache, "getCachedBlacklistStatus").mockResolvedValue(false);
    using _row = spyOn(userCache, "getCachedUserRow").mockResolvedValue(turn.userRow);
    using _blocks = spyOn(blockCache, "getCachedActiveBlocksForPersona").mockResolvedValue([]);
    using _model = spyOn(channelLlmCache, "getCachedChannelLlm").mockResolvedValue(null);
    using _naming = spyOn(userNamingRepository, "loadPreferences").mockResolvedValue(new Map());
    using _agendas = spyOn(naturalNudgeRepository, "loadAgendas").mockResolvedValue(new Map());
    const store: reunionPresence.ReunionPresenceStore = {
      isTrackingEnabled: true,
      getUserPersonaReunionInfo: async () => ({ lastPreviousDayAt: null, seenToday: false }),
      recordPresenceSeen: async () => true,
    };
    const resolve = reunionPresence.resolveReunionNote;
    let resolved: Awaited<ReturnType<typeof resolve>> = { note: null, presence: null };
    using _reunion = spyOn(reunionPresence, "resolveReunionNote").mockImplementation(async (args) => {
      resolved = await resolve(args, store);
      return resolved;
    });

    try {
      const context = await buildChatTurnContext(turn);

      expect(resolved.note).toContain(turn.triggererName);
      expect(context.reunionPresence).toEqual(resolved.presence);
      expect(context.reunionPresence).toMatchObject({
        mode: "claimed",
        userId: turn.userRow.user_id,
        lineageId: turn.persona.persona_lineage_id,
      });
      expect(context.contextItems).toContainEqual(
        expect.objectContaining({
          metadataTag: ContextItemTag.CONTEXT_NOTE_INJECTION,
          parts: [{ type: "text", text: `[System: ${resolved.note}]` }],
        }),
      );
    } finally {
      await reunionPresence.recordReunionPresence(
        resolved.presence,
        { status: "empty_response", streamResults: [], personaResponses: [] },
        store,
      );
    }
  });

  it("warns the model on every affected text turn and throttles only the diagnostics", async () => {
    const { turn } = buildTurn(false);
    const { admission } = turn.lockedTurn;
    const { client, message, incoming } = admission;
    const channel = createGuildTextChannel(admission.channel.id, { guildId: turn.serverDiscId });
    let permissions: PermissionsBitField | null = null;
    Object.assign(channel, {
      client,
      permissionsFor: () => permissions,
      messages: { cache: new Collection(), fetch: async () => new Collection() },
    });
    Object.assign(channel.guild, { name: "Harbor", members: { cache: new Map(), fetch: async () => null } });
    Object.assign(admission, { channel });
    Object.assign(message, { channel, guild: channel.guild });
    turn.guild = channel.guild;
    using _sql = spyOn(dbClient, "sql").mockImplementation((async () => []) as unknown as typeof dbClient.sql);
    using _privacy = spyOn(userCache, "getCachedPrivacyLevel").mockResolvedValue(PrivacyLevel.MINIMAL);
    using _blacklist = spyOn(userCache, "getCachedBlacklistStatus").mockResolvedValue(false);
    using _row = spyOn(userCache, "getCachedUserRow").mockResolvedValue(null);
    using _blocks = spyOn(blockCache, "getCachedActiveBlocksForPersona").mockResolvedValue([]);
    using _model = spyOn(channelLlmCache, "getCachedChannelLlm").mockResolvedValue(null);
    using warn = spyOn(log, "warn").mockImplementation(() => {});
    using metric = spyOn(log, "metric").mockImplementation(() => {});
    const notices = async () => {
      const context = await buildChatTurnContext(turn);
      expect(JSON.stringify(context.simplifiedMessages)).not.toContain("Read Message History");
      return context.contextItems.filter(
        (item) =>
          item.metadataTag === ContextItemTag.KNOWLEDGE_CURRENT_CONTEXT &&
          item.parts.some(
            (part) =>
              part.type === "text" && part.text.startsWith("[System:") && part.text.includes("Read Message History"),
          ),
      );
    };

    setSystemTime(message.createdTimestamp);
    expect(await notices()).toHaveLength(0);
    permissions = new PermissionsBitField(["ViewChannel", "SendMessages"]);
    const inspection = await assemblePromptInspection({
      client,
      guild: channel.guild,
      channel,
      user: message.author,
      userData: turn.userRow,
      tomoriState: turn.persona,
      personas: turn.allPersonas,
      selectedPersona: turn.persona,
      costCredentialSource: "server",
      includeTools: false,
    });
    expect(JSON.stringify(inspection?.contextItems)).toContain("Read Message History");
    expect(metric.mock.calls.some(([name]) => name === "chat_history_permission_missing")).toBe(false);
    incoming.manualStreamingContextOverrides = { spokenTurn: createSpokenTurn() };
    expect(await notices()).toHaveLength(0);
    incoming.manualStreamingContextOverrides = undefined;
    expect(await notices()).toHaveLength(1);
    expect(await notices()).toHaveLength(1);
    const warnings = () =>
      warn.mock.calls.filter(([, , context]) => context?.errorType === "MissingReadMessageHistory");
    const samples = () => metric.mock.calls.filter(([name]) => name === "chat_history_permission_missing");
    expect(warnings()).toHaveLength(1);
    expect(warnings()[0][3]?.retain).toBe(true);
    expect(samples()).toHaveLength(1);
    setSystemTime(message.createdTimestamp + 15 * 60_000);
    expect(await notices()).toHaveLength(1);
    permissions.add("ReadMessageHistory");
    expect(await notices()).toHaveLength(0);
    expect(warnings()).toHaveLength(2);
    expect(samples()).toHaveLength(2);
  });

  it("rebuilds a manual text prompt with the same authors, media, references, dates and prefill", async () => {
    const { turn } = buildTurn(true, "100000000000000015");
    const { admission } = turn.lockedTurn;
    const { client, message, incoming } = admission;
    const user = message.author;
    const bot = client.user;
    const channel = createGuildTextChannel("inspection-parity", { guildId: turn.serverDiscId });
    const guild = channel.guild;
    Object.assign(guild, { name: "Harbor", members: { cache: new Map(), fetch: async () => null } });
    const { persona } = turn;
    persona.config.response_prefill = "Ready";
    persona.config.time_awareness_enabled = true;
    persona.config.deliberate_tool_mode = true;
    persona.config.deliberate_tool_triggers = { image: ["lighthouse"] };
    persona.config.deliberate_tool_context_turns = 2;
    persona.config.voice_transcript_chat_mode = false;
    persona.llm = {
      ...persona.llm,
      llm_provider: "openrouter",
      llm_codename: "test-model",
      supports_assistant_prefill: true,
      context_window: 32000,
    };
    turn.userRow = createUserRow({ user_disc_id: user.id });
    Object.assign(turn, {
      guild,
      serverName: guild.name,
      serverDescription: null,
      channelName: channel.name,
      channelDescription: null,
      triggererFormattedName: user.username,
      triggererAddressTerm: "",
      isSelfMessage: true,
      isUserImpersonation: false,
      requestSnapshot: {
        tomoriState: persona,
        triggererUserRow: turn.userRow,
        triggererPrivacyLevel: turn.userRow.privacy_level,
        isTriggererBlacklisted: false,
      },
    });
    Object.assign(admission, { channel });
    Object.assign(turn.lockedTurn, { channelId: channel.id });
    Object.assign(message, { channelId: channel.id, guild, channel, author: bot, content: "Last response" });
    incoming.isManuallyTriggered = true;
    incoming.manualTriggerInvoker = { userDiscId: user.id, username: user.username, locale: "en-US", member: null };
    const caption = buildGeneratedMediaSourceLine("en-US", { provider: "google", model: "image-model" });
    const gallery = (name: string) => ({
      type: ComponentType.MediaGallery,
      items: [{ media: { url: `attachment://${name}` } }],
    });
    const file = (name: string) => {
      const url = `https://cdn.discordapp.com/attachments/1/2/${name}`;
      return new Collection([["2", { name, url, proxyURL: url, contentType: null }]]);
    };
    const entries = [
      { author: user, content: "Previous day" },
      { author: user, content: "Following day" },
      { attachments: file("minimal.png"), components: [gallery("minimal.png")] },
      {
        attachments: file("verbose.png"),
        components: [gallery("verbose.png"), { type: ComponentType.TextDisplay, content: `-# ${caption}` }],
      },
      { attachments: file("voice.ogg") },
      { author: user, attachments: file("recording.ogg") },
      {
        author: user,
        reference: { type: MessageReferenceType.Forward, messageId: "original" },
        messageSnapshots: new Collection([
          ["original", { content: "forwarded cargo", attachments: new Collection(), embeds: [] }],
        ]),
      },
      {
        embeds: [
          {
            title: localizedCopy("en-US", "genai.self_teach.server_memory_learned_title", {
              persona_nickname: persona.persona_nickname,
            }),
            description: "remember the pier",
          },
        ],
      },
      { author: { id: "webhook", username: "Proxy", bot: true }, webhookId: "webhook", content: "member speech" },
      {
        author: user,
        reference: { type: MessageReferenceType.Default, messageId: "100000000000000003" },
        content: "reply about cargo",
      },
      { author: user, type: MessageType.UserJoin },
      { author: user, content: "$:debug prose" },
      { author: user, content: "draw a lighthouse" },
    ].map((entry, index) => ({
      ...message,
      content: "",
      id: String(100000000000000001n + BigInt(index)),
      createdTimestamp: message.createdTimestamp - (index ? 1000 : 86400000),
      ...entry,
    }));
    const history = new Collection([...entries, message].reverse().map((entry) => [entry.id, entry]));
    Object.assign(channel, { client, messages: { cache: new Collection(), fetch: async () => history } });
    using _sql = spyOn(dbClient, "sql").mockImplementation((async () => []) as unknown as typeof dbClient.sql);
    using _privacy = spyOn(userCache, "getCachedPrivacyLevel").mockResolvedValue(PrivacyLevel.MINIMAL);
    using _blacklist = spyOn(userCache, "getCachedBlacklistStatus").mockResolvedValue(false);
    using _row = spyOn(userCache, "getCachedUserRow").mockImplementation(async (id) =>
      id === user.id ? turn.userRow : null,
    );
    using _blocks = spyOn(blockCache, "getCachedActiveBlocksForPersona").mockResolvedValue([]);
    using _naming = spyOn(userNamingRepository, "loadPreferences").mockResolvedValue(new Map());
    using _agendas = spyOn(naturalNudgeRepository, "loadAgendas").mockResolvedValue(new Map());
    using _channelModel = spyOn(channelLlmCache, "getCachedChannelLlm").mockResolvedValue(null);
    using reunion = spyOn(reunionPresence, "readReunionNote").mockResolvedValue({ note: "fixture reunion" });
    using _creds = spyOn(credentials, "resolveCapabilityCredentials").mockResolvedValue({
      provider: "openrouter",
      apiKey: "fixture",
      source: "server",
      keyVersion: 1,
      savedConfig: savedProviderConfigSchema.parse({
        server_id: persona.server_id,
        provider: "openrouter",
        llm_id: persona.llm.llm_id,
        api_key: null,
        diffusion_model_id: null,
        embedding_model_id: null,
        nai_diffusion_model_id: null,
        nai_preset_name: null,
      }),
    });
    using _proxy = spyOn(proxyHistory, "resolveMessageProxyMessageIdentitiesForHistory").mockResolvedValue(
      new Map([
        [
          entries[8].id,
          {
            serviceId: "pluralkit",
            displayName: "Bau",
            senderDiscId: user.id,
            userDiscId: "pk:11111111-2222-4333-8444-555555555555",
          },
        ],
      ]),
    );
    using _bodies = spyOn(notices, "resolveMinimalNoticeBodies").mockResolvedValue(
      new Map<string, notices.MinimalNoticeBody>([
        [entries[2].id, { text: caption, generationPrompt: "red lighthouse" }],
        [entries[3].id, { text: caption, generationPrompt: "blue lighthouse" }],
        [entries[4].id, { spokenText: "persona recording" }],
      ]),
    );
    using _cached = spyOn(voiceCache, "getCachedVoiceTranscript").mockImplementation((id) =>
      id === entries[5].id ? { source: "user_stt", transcript: "user recording" } : null,
    );
    using _outcome = spyOn(voiceCache, "hasCachedVoiceTranscriptOutcome").mockImplementation(
      (id) => id === entries[5].id,
    );
    setSystemTime(message.createdTimestamp + 1000);
    const live = await buildChatTurnContext(turn);
    const inspected = await assemblePromptInspection({
      client,
      guild,
      channel,
      user,
      userData: turn.userRow,
      tomoriState: persona,
      personas: [persona],
      selectedPersona: persona,
      includeTools: false,
    });
    const resolved = await resolveMediaForModel(
      live.contextItems,
      live.currentPersona,
      live.streamingContext.deliberateToolAllowedNames,
    );
    const expected = await applyAssistantPrefill({
      contextItems: resolved,
      tomoriState: live.currentPersona,
      prefill: live.assistantPrefill,
    });
    expect(reunion).not.toHaveBeenCalled();
    expect(live.contextItems.some((item) => item.messageId === `date_spacer_${entries[1].id}`)).toBe(true);
    expect(inspected?.contextItems).toEqual(expected.contextItems);
    expect(live.streamingContext.deliberateToolAllowedNames).toContain("generate_image");
    expect(live.simplifiedMessages.find((item) => item.id === entries[8].id)?.authorName).toBe("Bau");
    const reply = live.simplifiedMessages.find((item) => item.id === entries[9].id);
    expect(reply?.imageAttachments.map((attachment) => attachment.source)).toContainEqual({
      kind: "reply",
      messageId: entries[2].id,
    });
    expect(live.simplifiedMessages.find((item) => item.id === entries[10].id)?.isSystemNotice).toBe(true);
    const text = JSON.stringify(inspected?.contextItems);
    for (const marker of [
      "red lighthouse",
      "blue lighthouse",
      "persona recording",
      "user recording",
      "forwarded cargo",
      "remember the pier",
      "member speech",
      "reply about cargo",
      "debug prose",
      "Previous day",
      "Following day",
      "Last response",
      "Ready",
    ])
      expect(text).toContain(marker);
  });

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
