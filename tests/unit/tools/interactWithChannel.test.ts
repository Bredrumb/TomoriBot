import { afterEach, beforeAll, expect, mock, spyOn, test } from "bun:test";
import { EventEmitter } from "node:events";
import {
  ChannelType,
  Collection,
  Events,
  GatewayIntentBits,
  IntentsBitField,
  PermissionFlagsBits,
  PermissionsBitField,
  SnowflakeUtil,
  Status,
  type AnyThreadChannel,
  type Attachment,
  type Client,
  type Guild,
  type GuildMember,
  type GuildTextBasedChannel,
  type Message,
  type VoiceChannel,
} from "discord.js";
import { InteractWithChannelTool } from "@/tools/functionCalls/interactWithChannelTool";
import * as searxngService from "@/tools/restAPIs/searxng/searxngService";
import { WebSearchTool } from "@/tools/webSearch/webSearchTool";
import { personaUserBlockSchema, PrivacyLevel } from "@/types/db/schema";
import type { ToolContext } from "@/types/tool/interfaces";
import * as whitelistCache from "@/utils/cache/channelWhitelistCache";
import { joinSelfReplyChain, startSelfReplyChain } from "@/utils/chat/selfReplyState";
import * as userCache from "@/utils/cache/userCache";
import { createLiveVoiceTools } from "@/utils/voice/liveVoiceTools";
import { ToolRegistry } from "@/tools/toolRegistry";
import * as personaCache from "@/utils/cache/tomoriStateCache";
import { getGuildMcpManager } from "@/utils/mcp/guildMcpManager";
import { takeEnhancedContextItem } from "@/utils/chat/pendingEnhancedContext";
import { personaUserBlockRepository } from "@/utils/db/repositories";
import * as authors from "@/utils/discord/contextAuthorLabel";
import { resolveChannelTarget } from "@/utils/discord/targetResolver";
import * as identity from "@/utils/discord/webhook/identity";
import * as sends from "@/utils/discord/webhook/singleAttemptMessage";
import * as personaPost from "@/utils/discord/webhook/personaPost";
import * as contextBuilder from "@/utils/text/contextBuilder";
import { initializeLocalizer } from "@/utils/text/localizer";
import { createGuildTextChannel } from "../../helpers/discordChannels";
import { useEnvSandbox } from "../../helpers/env";
import { createPersona, createSpokenTurn } from "../../helpers/fixtures";
import { enableGuildMcp } from "../../helpers/guildMcp";
import { localizedCopy } from "../../helpers/localeCases";
import { stubAllShardOwnership } from "../../helpers/shardOwnership";

stubAllShardOwnership();
useEnvSandbox(["SEARXNG_BASE_URL"]);
beforeAll(initializeLocalizer);
afterEach(() => mock.restore());

const guildId = "123456789012345678";
const roomId = "123456789012345679";
const everyone = { id: guildId };
const speaker = {
  id: "123456789012345680",
  user: { username: "Juno", bot: false },
  roles: { cache: new Collection([[everyone.id, everyone]]) },
};
const listener = { id: "123456789012345681", user: { username: "Bau", bot: false } };
const bot = { id: "123456789012345682", user: { username: "Mirri", bot: true } };
const fullAuthor = "123456789012345683";
const blacklistedAuthor = "123456789012345684";
const blockedAuthor = "123456789012345685";
const canRead = PermissionFlagsBits.ViewChannel | PermissionFlagsBits.ReadMessageHistory;

function post(content: string, ageMs: number, media: string[] = [], authorId = speaker.id): Message {
  const createdTimestamp = Date.now() - ageMs;
  return {
    id: SnowflakeUtil.generate({ timestamp: createdTimestamp }).toString(),
    createdTimestamp,
    content,
    author: { id: authorId, username: authorId === speaker.id ? speaker.user.username : "Neri" },
    webhookId: null,
    client: { user: { id: bot.id } },
    attachments: new Collection(
      media.map((name) => {
        const url = `https://cdn.discordapp.com/attachments/${roomId}/${speaker.id}/${name}`;
        return [
          name,
          { name, url, proxyURL: url, contentType: name.endsWith(".png") ? "image/png" : "video/mp4" } as Attachment,
        ];
      }),
    ),
    embeds: [],
    components: [],
    stickers: new Collection(),
  } as unknown as Message;
}

function fixture(names: string[]) {
  const voiceStates = new Collection(
    [speaker, listener, bot].map((member) => [member.id, { channelId: roomId, member }]),
  );
  const channels = new Collection<string, GuildTextBasedChannel>();
  const guild = {
    id: guildId,
    available: true,
    shard: { status: Status.Ready },
    shardId: 0,
    roles: { everyone },
    voiceStates: { cache: voiceStates },
    channels: {
      cache: channels,
      fetch: async () => channels,
      fetchActiveThreads: async () => ({ threads: new Collection() }),
    },
    members: { me: bot, fetch: async (id: string) => voiceStates.get(id)?.member ?? null },
  } as unknown as Guild;
  const room = { id: roomId, type: ChannelType.GuildVoice, isVoiceBased: () => true, guild } as unknown as VoiceChannel;
  const gateway = Object.assign(new EventEmitter(), {
    options: { intents: new IntentsBitField(GatewayIntentBits.GuildMembers) },
    guilds: { cache: new Collection([[guildId, guild]]) },
    channels: { fetch: async (id: string) => channels.get(id) ?? null },
  });
  const client = gateway as unknown as Client;
  const replyHeard = Promise.withResolvers<string | null>();
  const recordChannelLook = mock();
  const registerChannelLookAudience = mock((_check: () => boolean, _privateReply: boolean) => {});
  const tomoriState = createPersona({ config: { cross_channel_messaging_enabled: true } });
  const context: ToolContext = {
    channel: room,
    client,
    userId: speaker.id,
    guildId,
    locale: "en-US",
    provider: "google",
    tomoriState,
    streamContext: {
      disableYouTubeProcessing: false,
      spokenTurn: createSpokenTurn({
        channelPost: {},
        canSendChannelMessage: () => true,
        recordChannelLook,
        registerChannelLookAudience,
        replyHeard: replyHeard.promise,
      }),
    },
  };

  const byName = new Map(
    names.map((name) => {
      const id = SnowflakeUtil.generate().toString();
      const posts = new Collection<string, Message>();
      const denied = new Map<string, bigint>();
      const fetch = mock(
        async ({ limit }: { limit: number }) =>
          new Collection(
            [...posts.values()]
              .sort((a, b) => b.createdTimestamp - a.createdTimestamp)
              .slice(0, limit)
              .map((entry) => [entry.id, entry]),
          ),
      );
      const channel = Object.assign(createGuildTextChannel(id, { guildId }), {
        name,
        guild,
        denied,
        posts,
        fetch,
        permissionsFor: (member: GuildMember) => new PermissionsBitField(denied.get(member.id) ?? canRead),
        messages: { cache: posts, fetch },
      });
      channels.set(id, channel);
      return [name, channel] as const;
    }),
  );
  const access = spyOn(whitelistCache, "getCachedWhitelistStatus").mockResolvedValue({
    hasActiveWhitelist: false,
    hasActiveChannelWhitelist: false,
    isChannelWhitelisted: false,
    hasActiveRoleWhitelist: false,
    isRoleWhitelisted: false,
    hasActivePersonaWhitelist: false,
    isTriggerAllowed: true,
    hasChannelCooldownOverride: false,
  });
  spyOn(userCache, "getCachedPrivacyLevel").mockImplementation(async (id) =>
    id === fullAuthor ? PrivacyLevel.FULL : PrivacyLevel.MINIMAL,
  );
  spyOn(userCache, "getCachedBlacklistStatus").mockImplementation(async (_guild, id) => id === blacklistedAuthor);
  spyOn(personaUserBlockRepository, "loadActiveBlocksForPersona").mockResolvedValue([
    personaUserBlockSchema.parse({
      server_id: tomoriState.server_id,
      persona_id: tomoriState.persona_id,
      user_disc_id: blockedAuthor,
      block_type: "block",
      reason: "fixture block",
      expires_at: new Date(Date.now() + 120_000),
    }),
  ]);
  spyOn(authors, "resolveContextAuthorLabel").mockImplementation(async (entry) => entry.author.username);
  spyOn(contextBuilder, "convertMentions").mockImplementation(async (content) => content);
  return {
    context,
    access,
    gateway,
    replyHeard,
    voiceStates,
    recordChannelLook,
    registerChannelLookAudience,
    channel(name: string) {
      const channel = byName.get(name);
      if (!channel) throw new Error(`Missing fixture channel ${name}`);
      return channel;
    },
    async look(name?: string) {
      const result = await new InteractWithChannelTool().execute(name === undefined ? {} : { channel: name }, context);
      const data = result.data as { status: string; pending_context_key?: string };
      const item = data.pending_context_key ? takeEnhancedContextItem(data.pending_context_key) : undefined;
      return { ...result, item };
    },
  };
}

test("reads and posts once to the decorated text channel when a voice channel matches the spoken name exactly", async () => {
  const f = fixture(["general", "┣-️💬general"]);
  const voice = Object.assign(f.channel("general"), { type: ChannelType.GuildVoice, isVoiceBased: () => true });
  const channel = f.channel("┣-️💬general");
  const entry = post("Morning", 1_000);
  channel.posts.set(entry.id, entry);
  expect(await resolveChannelTarget("general", f.context)).toMatchObject({
    status: "resolved",
    channel: { id: voice.id },
  });
  expect((await f.look("general")).item?.parts[1]).toMatchObject({ text: expect.stringContaining(entry.content) });
  channel.fetch.mockClear();
  for (const member of [bot, speaker])
    channel.denied.set(member.id, PermissionFlagsBits.ViewChannel | PermissionFlagsBits.SendMessages);
  const send = spyOn(personaPost, "sendPersonaPost").mockResolvedValue({
    status: "sent",
    message: entry,
    receipt: { messageId: entry.id, channelId: channel.id, route: "bot", webhookId: null, identity: {}, speaker: null },
  });
  const tool = new InteractWithChannelTool();
  const args = { mode: "send", channel: "general", message: "Hi @everyone" };
  expect(await tool.execute(args, f.context)).toMatchObject({ success: true, data: { status: "sent" } });
  expect(send.mock.calls[0]?.[0].channel).toBe(channel);
  expect(send.mock.calls[0]?.[0].selfReplyChain?.originUserDiscId).toBe(speaker.id);
  expect(send.mock.calls[0]?.[1]).toMatchObject({ content: args.message, allowedMentions: { parse: [] } });
  expect(await tool.execute(args, f.context)).toMatchObject({ success: false });
  expect(send).toHaveBeenCalledTimes(1);
  expect(channel.fetch).not.toHaveBeenCalled();
});

test("a call can post outside Trigger Access without starting a reply on another member's account", async () => {
  const f = fixture(["general"]);
  const channel = f.channel("general");
  for (const member of [bot, speaker]) channel.denied.set(member.id, canRead | PermissionFlagsBits.SendMessages);
  startSelfReplyChain(channel.id, "fixture-starter");
  f.access.mockResolvedValue({
    hasActiveWhitelist: true,
    hasActiveChannelWhitelist: true,
    isChannelWhitelisted: false,
    hasActiveRoleWhitelist: false,
    isRoleWhitelisted: false,
    hasActivePersonaWhitelist: false,
    isTriggerAllowed: false,
    blockReason: "channel",
    hasChannelCooldownOverride: false,
  });
  const echo = Object.assign(post("Hi Neri", 0), {
    channel,
    channelId: channel.id,
    author: { ...bot.user, id: bot.id },
  });
  spyOn(identity, "resolvePersonaWebhookIdentity").mockResolvedValue({ username: bot.user.username });
  spyOn(sends, "sendChannelMessageOnce").mockResolvedValue(echo);
  const result = await new InteractWithChannelTool().execute(
    { mode: "send", channel: channel.name, message: echo.content },
    f.context,
  );
  expect(result.success).toBe(true);
  expect(await joinSelfReplyChain(echo)).toBeUndefined();
  expect(f.access).toHaveBeenCalledWith(guildId, channel.id, [everyone.id], undefined);
});

test("Live searches with the built-in engine and never connects a search MCP", async () => {
  process.env.SEARXNG_BASE_URL = "http://searxng.example:8080";
  spyOn(searxngService, "isSearxngAvailable").mockResolvedValue(true);
  using mcp = enableGuildMcp("lookup_topics", "web_search");
  const { context } = fixture([]);
  const room = Object.assign(context.channel as VoiceChannel, { client: context.client });
  const search = new WebSearchTool();
  spyOn(ToolRegistry, "getTool").mockImplementation((name) => (name === search.name ? search : undefined));
  const live = await createLiveVoiceTools(
    room,
    speaker.id,
    context.tomoriState,
    null,
    "en-US",
    () => true,
    () => {},
  );
  live.close();
  const names = live.declarations.flatMap((entry) => entry.functionDeclarations.map(({ name }) => name));
  expect(names).toEqual(["web_search"]);
  expect(mcp.connect).not.toHaveBeenCalled();
});

test("Live returns channel text and preserves private read restrictions across spoken turns", async () => {
  const f = fixture(["general", "planning"]);
  const room = Object.assign(f.context.channel as VoiceChannel, { client: f.context.client, isThread: () => false });
  const persona = f.context.tomoriState;
  const general = f.channel("general");
  const planning = f.channel("planning");
  persona.config.private_channel_ids = [planning.id];
  const entry = post("The train leaves at noon", 1000);
  planning.posts.set(entry.id, entry);
  for (const member of [bot, speaker]) general.denied.set(member.id, canRead | PermissionFlagsBits.SendMessages);
  const send = spyOn(personaPost, "sendPersonaPost").mockResolvedValue({
    status: "sent",
    message: entry,
    receipt: { messageId: entry.id, channelId: general.id, route: "bot", webhookId: null, identity: {}, speaker: null },
  });
  const tool = new InteractWithChannelTool();
  spyOn(ToolRegistry, "getTool").mockImplementation((name) => (name === tool.name ? tool : undefined));
  spyOn(personaCache, "getCachedAllPersonas").mockResolvedValue([persona]);
  spyOn(personaCache, "getCachedTomoriState").mockResolvedValue(persona);
  spyOn(userCache, "getCachedUserRow").mockResolvedValue(null);
  spyOn(getGuildMcpManager(), "getGuildMCPRouting").mockResolvedValue({ routes: new Map(), replaced: new Set() });
  const live = await createLiveVoiceTools(
    room,
    speaker.id,
    persona,
    null,
    "en-US",
    () => true,
    () => {},
  );
  const run = (args: Record<string, unknown>) =>
    live.execute({ id: crypto.randomUUID(), name: tool.name, args }, new AbortController().signal);
  const noTranscript = async () => undefined;
  try {
    live.begin(async () => true, noTranscript);
    const args = { mode: "send", channel: general.name, message: "See you soon" };
    await run(args);
    expect(send).toHaveBeenCalledTimes(1);
    expect(await run(args)).toHaveProperty("error");
    const read = await run({ mode: "read", channel: planning.name });
    expect(read.posts).toContainEqual(expect.stringContaining(entry.content));
    live.end();
    live.begin(async () => true, noTranscript);
    expect(await run(args)).toHaveProperty("error");
    expect(send).toHaveBeenCalledTimes(1);
    planning.denied.set(speaker.id, 0n);
    expect(live.audienceAllowed()).toBe(false);
  } finally {
    live.close();
  }
});

test("requires an explicit destination, a single message and permission for both parties", async () => {
  const f = fixture(["general"]);
  const channel = f.channel("general");
  const send = spyOn(personaPost, "sendPersonaPost");
  const tool = new InteractWithChannelTool();
  const args = { channel: "general", mode: "send", message: "Hi" };
  const allowed = canRead | PermissionFlagsBits.SendMessages;
  for (const member of [bot, speaker]) channel.denied.set(member.id, allowed);
  for (const change of [{ channel: "" }, { message: " " }, { message: "a".repeat(2001) }, { mode: "read" }]) {
    expect((await tool.execute({ ...args, ...change }, f.context)).success).toBe(false);
  }
  for (const member of [speaker, bot]) {
    channel.denied.set(member.id, canRead);
    expect((await tool.execute(args, f.context)).success).toBe(false);
    channel.denied.set(member.id, allowed);
  }
  f.context.tomoriState.config.private_channel_ids = [channel.id];
  expect((await tool.execute(args, f.context)).success).toBe(false);
  expect(send).not.toHaveBeenCalled();
  expect(channel.fetch).not.toHaveBeenCalled();
});

test("asks for clarification before sending to similarly decorated channels", async () => {
  const f = fixture(["┣-️💬general", "┣-️🌱general"]);
  const send = spyOn(personaPost, "sendPersonaPost");
  const result = await new InteractWithChannelTool().execute(
    { mode: "send", channel: "general", message: "Hi" },
    f.context,
  );
  expect(result).toMatchObject({
    success: false,
    data: { status: "similar_channels", candidates: expect.arrayContaining(["┣-️💬general", "┣-️🌱general"]) },
  });
  expect(send).not.toHaveBeenCalled();
});

test("looks at an English channel after speech inserts a conjunction", async () => {
  const f = fixture(["art-drawings"]);
  const channel = f.channel("art-drawings");
  const entry = post("My first sketch", 30_000);
  channel.posts.set(entry.id, entry);
  expect((await resolveChannelTarget("art and drawings", f.context)).status).toBe("not_found");
  const result = await f.look("art and drawings");
  expect(result.success).toBe(true);
  expect(result.item?.parts[1]).toMatchObject({ type: "text", text: expect.stringContaining(entry.content) });
});

test("matches kana across scripts and matches a kanji name through exact lookup", async () => {
  const f = fixture(["ザツダン", "雑談"]);
  const kana = post("Kana post", 30_000);
  const kanji = post("Kanji post", 60_000);
  f.channel("ザツダン").posts.set(kana.id, kana);
  f.channel("雑談").posts.set(kanji.id, kanji);
  expect((await f.look("ざつだん")).item?.parts[1]).toMatchObject({ text: expect.stringContaining(kana.content) });
  expect((await resolveChannelTarget("雑談", f.context)).status).toBe("resolved");
  expect((await f.look("雑談")).item?.parts[1]).toMatchObject({ text: expect.stringContaining(kanji.content) });

  f.context.client.guilds.cache.get(guildId)?.channels.cache.delete(f.channel("ザツダン").id);
  expect(await f.look("ざつだん")).toMatchObject({ success: false, data: { status: "channel_not_found" } });
});

test("asks which channel when two nearby names are visible", async () => {
  const f = fixture(["garden-notes", "garden-votes", "garden-totes"]);
  f.channel("garden-totes").denied.set(speaker.id, 0n);
  const result = await f.look("garden dotes");
  expect(result).toMatchObject({
    success: false,
    data: { status: "similar_channels", candidates: ["garden-notes", "garden-votes"] },
    error: localizedCopy("en-US", "tools.interact_with_channel.similar_choices", {
      channels: "garden-notes, garden-votes",
    }),
  });
  expect(f.recordChannelLook).toHaveBeenCalledWith({ status: "similar_channels" });
});

test("without a channel name, looks where the speaker last posted in the cache", async () => {
  const f = fixture(["art", "general"]);
  const art = f.channel("art");
  const general = f.channel("general");
  expect(await f.look()).toMatchObject({ success: false, data: { status: "no_cached_channel" } });
  for (const [channel, entry] of [
    [art, post("Older art", 120_000)],
    [general, post("My newer post", 60_000)],
    [art, post("Someone posted after me", 30_000, [], listener.id)],
  ] as const)
    channel.posts.set(entry.id, entry);

  const result = await f.look();
  expect(result.item?.parts[1]).toMatchObject({ text: expect.stringContaining("My newer post") });
  expect(general.fetch).toHaveBeenCalledWith({ limit: 10, cache: false });
  expect(art.fetch).not.toHaveBeenCalled();
});

test.each([
  [speaker.id, "speaker_no_permission"],
  [bot.id, "bot_no_permission"],
] as const)("enforces history access for %s", async (id, status) => {
  const f = fixture(["garden"]);
  const channel = f.channel("garden");
  channel.denied.set(id, PermissionFlagsBits.ViewChannel);
  expect(await f.look("garden")).toMatchObject({ success: false, data: { status } });
  expect(channel.fetch).not.toHaveBeenCalled();
});

test.each([false, true])("checks restricted channel access for a listener (selected bot: %p)", async (peer) => {
  const f = fixture(["garden"]);
  const channel = f.channel("garden");
  if (peer) {
    const spoken = f.context.streamContext?.spokenTurn;
    if (!spoken) throw new Error("Missing spoken turn");
    spoken.peerBotId = listener.id;
    f.voiceStates.set(listener.id, {
      channelId: roomId,
      member: { ...listener, user: { ...listener.user, bot: true } },
    });
  }
  const permissionOverwrites = createGuildTextChannel(channel.id, {
    guildId,
    memberViewDenied: true,
  }).permissionOverwrites;
  Object.assign(channel, { permissionOverwrites });
  channel.denied.set(listener.id, 0n);
  const entry = post("A private note", 20_000);
  channel.posts.set(entry.id, entry);
  expect(await f.look("garden")).toMatchObject({ success: false, data: { status: "private_to_call" } });
  expect(channel.fetch).not.toHaveBeenCalled();

  const listenerState = f.voiceStates.get(listener.id);
  if (!listenerState) throw new Error("Expected a connected listener");
  f.voiceStates.delete(listener.id);
  expect((await f.look("garden")).success).toBe(true);
  const allowsListeners = f.registerChannelLookAudience.mock.calls[0]?.[0];
  expect(allowsListeners?.()).toBe(true);
  f.voiceStates.set(listener.id, listenerState);
  expect(allowsListeners?.()).toBe(false);
});

test.each(["membership", "gateway"] as const)("rechecks a private thread after a %s change", async (change) => {
  const f = fixture(["art", "drawings and sketches"]);
  const parent = f.channel("art");
  const target = f.channel("drawings and sketches");
  const guild = f.context.client.guilds.cache.get(guildId);
  if (!guild) throw new Error("Missing fixture guild");
  const members = new Set([speaker.id, bot.id]);
  const thread = Object.assign(target, {
    type: ChannelType.PrivateThread,
    isThread: () => true,
    archived: false,
    client: f.context.client,
    parent,
    parentId: parent.id,
    members: {
      async fetch({ member }: { member: string }) {
        if (!members.has(member)) throw new Error("Unknown thread member");
        return { id: member };
      },
    },
  }) as unknown as AnyThreadChannel;
  spyOn(guild.channels, "fetchActiveThreads").mockResolvedValue({
    threads: new Collection([[thread.id, thread]]),
    members: new Collection(),
  });
  const entry = post("An active private thread", 30_000);
  target.posts.set(entry.id, entry);

  expect(await f.look("drawings sketches")).toMatchObject({ success: false, data: { status: "private_to_call" } });
  expect(target.fetch).not.toHaveBeenCalled();
  members.add(listener.id);
  expect((await f.look("drawings sketches")).success).toBe(true);
  const allowsListeners = f.registerChannelLookAudience.mock.calls.at(-1)?.[0];
  expect(allowsListeners?.()).toBe(true);
  if (change === "membership") {
    members.delete(listener.id);
    f.gateway.emit(Events.Raw, {
      t: "THREAD_MEMBERS_UPDATE",
      d: { id: thread.id, guild_id: guildId, member_count: members.size, removed_member_ids: [listener.id] },
      op: 0,
      s: 1,
    });
  } else {
    f.gateway.emit(Events.ShardReconnecting, guild.shardId);
  }
  expect(allowsListeners?.()).toBe(false);
  f.replyHeard.resolve(null);
  await f.replyHeard.promise;
});

test("filters hidden posts before labelling and caps media from newest visible posts", async () => {
  const f = fixture(["art"]);
  const channel = f.channel("art");
  for (const entry of [
    post("Full privacy", 20_000, ["private.png"], fullAuthor),
    post("Blacklisted", 30_000, ["blacklisted.png"], blacklistedAuthor),
    post("Blocked", 35_000, [], blockedAuthor),
  ])
    channel.posts.set(entry.id, entry);

  expect(await f.look("art")).toMatchObject({ success: false, data: { status: "nothing_recent" } });

  for (const entry of [
    post("Older media", 120_000, ["old.png", "old.mp4"]),
    post("New post", 60_000, ["a.png", "b.png", "c.png", "d.png", "e.png", "new.mp4"]),
  ])
    channel.posts.set(entry.id, entry);
  const result = await f.look("art");

  const parts = result.item?.parts ?? [];
  expect(
    parts
      .filter(({ type }) => type === "text")
      .slice(1)
      .map((part) => part.type === "text" && JSON.parse(part.text)),
  ).toEqual([
    { author: "Juno", time: expect.any(String), text: "Older media" },
    { author: "Juno", time: expect.any(String), text: "New post" },
  ]);
  expect(parts.flatMap((part) => (part.type === "image" ? [part.uri.split("/").at(-1)] : []))).toEqual([
    "a.png",
    "b.png",
    "c.png",
    "d.png",
  ]);
  expect(parts.flatMap((part) => (part.type === "video" ? [part.uri.split("/").at(-1)] : []))).toEqual(["new.mp4"]);
  expect(JSON.stringify(result.data)).not.toContain("New post");
});
