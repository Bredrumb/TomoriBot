import { beforeAll, expect, it, spyOn } from "bun:test";
import { ApiError, GoogleGenAI } from "@google/genai";
import { generateConversationSummaryGoogle } from "@/providers/google/compactGenerator";
import { type APIEmbed, Collection, ComponentType, MessageReferenceType } from "discord.js";
import { PrivacyLevel, type ResolvedMinimalNoticeRefRow } from "@/types/db/schema";
import * as voiceCache from "@/utils/audio/voiceTranscriptCache";
import * as userCache from "@/utils/cache/userCache";
import { buildConversationContext } from "@/utils/compaction/compact/historyExtraction";
import { buildConversationEmbed } from "@/utils/compaction/compact/rendering";
import { generateCompactSummary } from "@/utils/compaction/compact/summaryGeneration";
import { minimalNoticeRefRepository } from "@/utils/db/repositories/MinimalNoticeRefRepository";
import { serverRepository } from "@/utils/db/repositories/ServerRepository";
import { buildGeneratedMediaSourceLine } from "@/utils/discord/generatedMediaMetadata";
import * as proxyHistory from "@/utils/messageProxy/historyAttribution";
import { log } from "@/utils/misc/logger";
import { initializeLocalizer } from "@/utils/text/localizer";
import * as tableCache from "@/utils/text/markdownTableCache";
import { createGuildTextChannel } from "../../helpers/discordChannels";
import { STUB_PUBLIC_HOST, stubGlobalFetch } from "../../helpers/fetchStub";
import { localizedCopy } from "../../helpers/localeCases";

beforeAll(initializeLocalizer);

const bot = { id: "bot", username: "Tomori", bot: true };
const user = { id: "user", username: "Mirri", bot: false };

type CompactMessage = {
  id: string;
  content?: string;
  author?: typeof user;
  webhookId?: string;
  embeds?: APIEmbed[];
  components?: unknown[];
  file?: string;
  reference?: { type: MessageReferenceType; messageId: string };
  messageSnapshots?: Collection<string, unknown>;
};

async function compact(messages: CompactMessage[], includeImages = true, transcriptChatMode = false) {
  const channel = createGuildTextChannel("compact-channel");
  const history = new Collection(
    messages.toReversed().map(({ file, ...message }) => {
      const url = `https://cdn.discordapp.com/attachments/1/2/${file}`;
      return [
        message.id,
        {
          channel,
          channelId: channel.id,
          guildId: channel.guildId,
          author: bot,
          content: "",
          embeds: [],
          components: [],
          attachments: file
            ? new Collection([["2", { name: file, contentType: null, url, proxyURL: url }]])
            : new Collection(),
          stickers: new Collection(),
          ...message,
        },
      ] as const;
    }),
  );
  Object.assign(channel, { client: { user: bot }, messages: { fetch: async () => history } });
  using _privacy = spyOn(userCache, "getCachedPrivacyLevel").mockImplementation(async (id) =>
    id === "private" ? PrivacyLevel.FULL : PrivacyLevel.MINIMAL,
  );
  using _blacklist = spyOn(userCache, "getCachedBlacklistStatus").mockImplementation(async (_, id) => id === "banned");
  return await buildConversationContext(channel, includeImages, bot.username, transcriptChatMode);
}

it("keeps speech, table text, forwards, notices and generated captions without reattaching reply targets", async () => {
  const source = { provider: "google", model: "image-model" };
  const caption = buildGeneratedMediaSourceLine("en-US", source);
  const base = { ref_id: null, memory_content: null, memory_tags: null, reminder_purpose: null };
  const generation = { ...base, ref_kind: "generation", generation_source: source } as const;
  using _notices = spyOn(minimalNoticeRefRepository, "resolveByMessageIds").mockResolvedValue(
    new Map<string, ResolvedMinimalNoticeRefRow>([
      ["minimal", { ...generation, message_disc_id: "minimal", generation_prompt: "copper dragon" }],
      ["verbose", { ...generation, message_disc_id: "verbose", generation_prompt: "silver fox" }],
      ["manual", { ...generation, message_disc_id: "manual", generation_prompt: "golden owl" }],
      [
        "speech",
        {
          ...base,
          message_disc_id: "speech",
          ref_kind: "voice",
          generation_source: null,
          generation_prompt: "persona speech",
        },
      ],
    ]),
  );
  using _cached = spyOn(voiceCache, "getCachedVoiceTranscript").mockImplementation((id) =>
    id === "audio" ? { source: "user_stt", transcript: "cached audio" } : null,
  );
  using _table = spyOn(tableCache, "getCachedRenderedMarkdownTable").mockImplementation((id) =>
    id === "table" ? "| copper | silver |" : null,
  );
  const gallery = (url: string) => ({ type: ComponentType.MediaGallery, items: [{ media: { url } }] });
  const messages: CompactMessage[] = [
    { id: "minimal", file: "minimal.png", components: [gallery("attachment://minimal.png")] },
    {
      id: "manual",
      file: "manual.png",
      embeds: [{ title: localizedCopy("en-US", "commands.generate.image.success_title") }],
    },
    {
      id: "reply",
      author: user,
      reference: { type: MessageReferenceType.Default, messageId: "minimal" },
      content: "reply",
    },
    {
      id: "verbose",
      components: [
        gallery("https://cdn.discordapp.com/attachments/1/3/verbose.png"),
        { type: ComponentType.TextDisplay, content: `-# ${caption}` },
      ],
    },
    { id: "speech", file: "voice.ogg" },
    { id: "audio", author: user, file: "recording.ogg" },
    { id: "table", file: "table.png" },
    {
      id: "forward",
      author: user,
      reference: { type: MessageReferenceType.Forward, messageId: "original" },
      messageSnapshots: new Collection([
        ["original", { content: "forwarded text", attachments: new Collection(), embeds: [] }],
      ]),
    },
    {
      id: "scene",
      embeds: [{ title: localizedCopy("en-US", "commands.generate.scene.success_title"), description: "scene text" }],
    },
    {
      id: "tags",
      components: [
        {
          type: ComponentType.TextDisplay,
          content: `### ${localizedCopy("en-US", "tools.danbooru.tags_title")}\ntag text`,
        },
      ],
    },
    {
      id: "silent",
      embeds: [{ title: localizedCopy("en-US", "genai.error_stream_timeout_title"), description: "diagnostic text" }],
    },
  ];
  for (const includeImages of [true, false]) {
    const { conversationText, imageReferences } = await compact(messages, includeImages);
    for (const marker of [
      "copper dragon",
      "silver fox",
      "golden owl",
      "persona speech",
      "cached audio",
      "| copper | silver |",
      "forwarded text",
      "scene text",
      "tag text",
    ]) {
      expect(conversationText).toContain(marker);
    }
    expect(conversationText).not.toContain("diagnostic text");
    expect(conversationText.split(caption).length - 1).toBe(3);
    expect(imageReferences.map((image) => image.url.split("/").pop())).toEqual(
      includeImages ? ["minimal.png", "manual.png", "verbose.png"] : [],
    );
  }
});

it("keeps a posted transcript without reporting untranscribed audio in chat mode", async () => {
  using _notices = spyOn(minimalNoticeRefRepository, "resolveByMessageIds").mockResolvedValue(new Map());
  const { conversationText } = await compact(
    [
      { id: "voice", file: "clip.ogg" },
      { id: "caption", content: "> lighthouse report" },
    ],
    false,
    true,
  );
  expect(conversationText).toContain("lighthouse report");
  expect(conversationText).not.toContain("clip.ogg");
});

it("excludes hidden proxy hosts from text, media and memory inputs and credits visible members", async () => {
  const hosts = ["private", "banned", "visible"];
  const memberId = (index: number) => `pk:11111111-2222-4333-8444-55555555555${index}`;
  using _webhooks = spyOn(serverRepository, "loadManagedWebhookByChannelAndWebhookId").mockResolvedValue(null);
  using _identities = spyOn(proxyHistory, "resolveMessageProxyMessageIdentitiesForHistory").mockResolvedValue(
    new Map(
      hosts.map((senderDiscId, index) => [
        senderDiscId,
        { serviceId: "pluralkit", senderDiscId, displayName: "Juno", userDiscId: memberId(index) },
      ]),
    ),
  );
  using lookup = spyOn(minimalNoticeRefRepository, "resolveByMessageIds").mockResolvedValue(new Map());
  const result = await compact([
    { id: "regular", author: user, content: "start" },
    ...hosts.map((id) => ({
      id,
      webhookId: "webhook",
      author: { ...bot, id: "webhook", username: "unresolved" },
      content: `${id}-content`,
      file: `${id}.png`,
    })),
  ]);
  expect(result.conversationText).toContain("Juno: visible-content");
  expect(result.conversationText).not.toMatch(/private-content|banned-content/);
  expect(result.imageReferences.map((image) => image.url.split("/").pop())).toEqual(["visible.png"]);
  expect(result.userIds).toEqual([user.id, memberId(2)]);
  expect(lookup).toHaveBeenCalledWith(["visible"]);
});

it.each([true, false])("carries only the newest summary after a reset (refresh %p)", async (refresh) => {
  const summary = (id: string, refreshed: boolean) => ({
    id,
    embeds: [buildConversationEmbed("en-US", id, refreshed).toJSON()],
  });
  const reset = { id: "reset", embeds: [{ title: localizedCopy("en-US", "commands.refresh.title") }] };
  const earlier = [summary("stale", true), reset, { id: "old", content: "pre-summary" }];
  const latest = { id: "latest", author: user, content: "new event" };
  const result = await compact([...earlier, summary("first", !refresh), summary("current", refresh), latest]);
  expect(result.existingSummary).toBe("current");
  expect(result.conversationText).toBe("Mirri: new event");
  const cleared = await compact([...earlier, latest]);
  expect(cleared.existingSummary).toBeUndefined();
  expect(cleared.conversationText).toContain("pre-summary");
});

it("sends compact context to the selected provider without copying it into info logs", async () => {
  const existingSummary = "private-summary-marker";
  const conversationText = "private-conversation-marker";
  const supplementaryContext = "private-memory-marker";
  const systemPrompt = "private-instruction-marker";
  using fetch = stubGlobalFetch(() => Response.json({ choices: [{ message: { content: "ok" } }] }));
  using info = spyOn(log, "info").mockImplementation(() => {});

  for (const summaryType of ["conversation", "roleplay"] as const) {
    const result = await generateCompactSummary({
      summaryType,
      providerName: "custom",
      apiKey: "test-key",
      model: "test-model",
      endpointUrl: `https://${STUB_PUBLIC_HOST}/v1`,
      context: { existingSummary, conversationText, imageReferences: [], userIds: [] },
      supplementaryContext,
      systemPrompt,
      analyzeImages: false,
    });
    expect(result.summary).toBe("ok");
    const body = fetch.mock.lastCall?.[1]?.body;
    for (const value of [existingSummary, conversationText, supplementaryContext, systemPrompt])
      expect(body).toContain(value);
    expect(String(body).indexOf(existingSummary)).toBeLessThan(String(body).indexOf(conversationText));
  }
  const logged = JSON.stringify(info.mock.calls);
  for (const value of [existingSummary, conversationText, supplementaryContext, systemPrompt])
    expect(logged).not.toContain(value);
});

it("reports Google overload once and leaves deferred failures to the memory summarizer", async () => {
  const request = { apiKey: "fixture-compact-key", model: "gemini-3.5-flash-lite", userPrompt: "Summarize." };
  const client = new GoogleGenAI({ apiKey: request.apiKey });
  const cause = new ApiError({
    status: 503,
    message: JSON.stringify({ error: { code: 503, status: "UNAVAILABLE", message: `busy ${request.apiKey}` } }),
  });
  using _generate = spyOn(client.models, "generateContent").mockRejectedValue(cause);
  using warn = spyOn(log, "warn").mockImplementation(() => {});
  using metric = spyOn(log, "metric").mockImplementation(() => {});
  using error = spyOn(log, "error").mockImplementation(async () => {});

  for (const deferFailureReport of [false, true]) {
    const result = await generateConversationSummaryGoogle({ ...request, deferFailureReport }, client);
    expect(result.cause).toBe(cause);
    expect(result.summary).toBeUndefined();
  }
  expect(error).not.toHaveBeenCalled();
  expect(metric).toHaveBeenCalledTimes(1);
  expect(metric).toHaveBeenCalledWith("provider_failure", expect.objectContaining({ code: "503" }));
  expect(warn).toHaveBeenCalledTimes(1);
  const [message, , context, options] = warn.mock.calls[0];
  expect(message).toContain("UNAVAILABLE");
  expect(message).not.toContain(request.apiKey);
  expect(context?.metadata).toMatchObject({ model: request.model, code: "503" });
  expect(options).toMatchObject({ retain: true, redactValues: [request.apiKey] });
});
