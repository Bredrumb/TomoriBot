import { afterEach, beforeAll, beforeEach, describe, expect, it, mock, spyOn } from "bun:test";
import { type Client, Collection, type Message, MessageReferenceType, MessageType } from "discord.js";
import { PrivacyLevel } from "@/types/db/schema";
import type { StructuredContextItem } from "@/types/misc/context";
import * as blockCache from "@/utils/cache/personaUserBlockCache";
import * as userCache from "@/utils/cache/userCache";
import { prepareTextHistory, simplifyPreparedTextHistory } from "@/utils/chat/historySimplifier";
import { minimalNoticeRefRepository } from "@/utils/db/repositories/MinimalNoticeRefRepository";
import { buildDanbooruGalleryPayload } from "@/utils/discord/danbooruGalleryMessage";
import { buildGeneratedImageComponentsV2Payload } from "@/utils/discord/generatedImageMessage";
import { buildGeneratedMediaSourceLine } from "@/utils/discord/generatedMediaMetadata";
import { buildGeneratedVideoComponentsV2Payload } from "@/utils/discord/generatedVideoMessage";
import { collectImageUrlsFromMessage } from "@/utils/image/imageExtractor";
import * as proxyHistory from "@/utils/messageProxy/historyAttribution";
import { appendDialogueHistoryContext, DOCUMENT_HINT_TEMPLATE } from "@/utils/text/context/dialogueHistory";
import { MEDIA_IMAGE_MESSAGE_LIMIT } from "@/utils/text/context/history";
import { resolveMediaForModel } from "@/utils/text/context/mediaResolver";
import { initializeLocalizer } from "@/utils/text/localizer";
import { MessageIdMap } from "@/utils/text/messageIdMap";
import { createLlmRow, createPersona } from "../../helpers/fixtures";
import { localizedCopy } from "../../helpers/localeCases";

const BOT = { id: "100000000000000001", username: "Mirri", bot: true };
const USER = { id: "200000000000000001", username: "Juno", bot: false };
const INVOKER = { id: "300000000000000001", username: "Linden", bot: false };
const SOURCE = { provider: "openrouter", model: "fixture/model" };
const PROMPT = "a damn fine lighthouse,\nred scarf";
const SPOKEN = "There you go.";
const DETAILS = [SOURCE.model, "lighthouse", "red scarf"];
const CDN = "https://cdn.discordapp.com/attachments/1/2/";
const GENERATED_URL = `${CDN}generated.png`;

const base = {
  channelId: "channel",
  channel: { id: "channel", messages: { cache: new Map() } },
  client: { user: BOT },
  webhookId: null,
  reference: null,
  content: "",
  embeds: [],
  components: [],
  attachments: new Collection(),
  stickers: new Collection(),
  messageSnapshots: new Collection(),
  reactions: { cache: new Collection() },
  type: MessageType.Default,
  createdTimestamp: 1700000000000,
};

// Discord leaves a file out of a message's `attachments` when an embed or component references it.
const received = (components: readonly unknown[]) =>
  JSON.parse(JSON.stringify(components).replaceAll("attachment://", CDN));

const imagePost = () => ({
  id: "generated",
  author: BOT,
  components: received(
    buildGeneratedImageComponentsV2Payload("a.png", 33100, "en-US", [], false, false, SOURCE).components,
  ),
});

const videoPost = (name: string) => ({
  id: "generated",
  author: BOT,
  components: received(buildGeneratedVideoComponentsV2Payload(name, 33100, "en-US", false, SOURCE).components),
});

const attachment = (name: string, contentType: string | null = null) =>
  new Collection([["2", { id: "2", name, url: CDN + name, proxyURL: CDN + name, contentType }]]);

const plainPost = (name: string) => ({
  id: "generated",
  author: BOT,
  attachments: attachment(name),
  content: buildGeneratedMediaSourceLine("en-US", SOURCE),
});

const manualPost = () => ({
  ...base,
  id: "generated",
  author: BOT,
  attachments: attachment("generated.png", "image/png"),
  type: MessageType.ChatInputCommand,
  interactionMetadata: { user: INVOKER },
  embeds: [
    {
      title: localizedCopy("en-US", "commands.generate.image.success_title"),
      fields: [],
      thumbnail: { url: `${CDN}reference.png` },
    },
  ],
});

const outsideReply = () => ({
  id: "question",
  author: USER,
  type: MessageType.Reply,
  content: "What color is it?",
  reference: { type: MessageReferenceType.Default, messageId: "generated", channelId: base.channelId },
  channel: { id: base.channelId, messages: { cache: new Map(), fetch: async () => manualPost() } },
});

async function readHistory(
  post: object,
  {
    sanitizeEnabled = false,
    seesImages = true,
    earlier = [],
  }: {
    sanitizeEnabled?: boolean;
    seesImages?: boolean;
    earlier?: object[];
  } = {},
) {
  const persona = createPersona({
    persona_id: 1,
    persona_nickname: BOT.username,
    llm: createLlmRow({ sees_images: seesImages }),
    config: { time_awareness_enabled: false },
  });
  const messages = [
    { ...base, id: "request", author: USER, content: "show me" },
    { ...base, id: "before", author: BOT, content: SPOKEN },
    ...earlier.map((message) => ({ ...base, ...message })),
    { ...base, ...post },
    { ...base, id: "reply", author: BOT, content: SPOKEN },
  ] as unknown as Message[];
  const prepared = await prepareTextHistory({
    messages,
    channelId: base.channelId,
    fetchLimit: 80,
    anchorMode: "inspect",
    clientUserId: BOT.id,
    guildId: "guild",
    persona,
  });
  const messageIdMap = new MessageIdMap();
  const { simplifiedMessages } = await simplifyPreparedTextHistory(prepared, {
    allPersonas: [persona],
    mainPersona: persona,
    serverName: "Harbor",
    serverDiscId: "guild",
    messageIdMap,
    skipAgenda: true,
  });
  const contextItems: StructuredContextItem[] = [];
  await appendDialogueHistoryContext({
    contextItems,
    client: base.client as Client,
    guildId: "guild",
    simplifiedMessageHistory: simplifiedMessages,
    botName: BOT.username,
    tomoriConfig: persona.config,
    tomoriState: persona,
    documentHintTemplate: DOCUMENT_HINT_TEMPLATE,
    includeTimestamps: false,
    isUserImpersonation: false,
    triggererFormattedName: USER.username,
    messageIdMap,
    uncensorInputOptions: { unicodeSpacesEnabled: false, sanitizeEnabled },
    convertMentions: async (text) => text,
  });
  const items = await resolveMediaForModel(contextItems, persona);
  const textOf = (item: StructuredContextItem) =>
    item.parts.flatMap((part) => (part.type === "text" ? [part.text] : []));
  return {
    images: items.flatMap((item) => item.parts.flatMap((part) => (part.type === "image" ? [part.uri] : []))),
    messageIdMap,
    visible: prepared.visibleRawMessages,
    personaWords: [
      ...simplifiedMessages
        .filter((message) => message.authorType === "persona")
        .flatMap((message) => [message.content, message.completionContent]),
      ...items.filter((item) => item.role === "model").flatMap((item) => [item.completionText, ...textOf(item)]),
    ].join("\n"),
    notes: items.filter((item) => item.role === "user").flatMap(textOf),
  };
}

describe("persona media posts in later turns", () => {
  beforeAll(initializeLocalizer);

  beforeEach(() => {
    spyOn(userCache, "getCachedUserRow").mockResolvedValue(null);
    spyOn(userCache, "getCachedPrivacyLevel").mockResolvedValue(PrivacyLevel.MINIMAL);
    spyOn(userCache, "getCachedBlacklistStatus").mockResolvedValue(false);
    spyOn(blockCache, "getCachedActiveBlocksForPersona").mockResolvedValue([]);
    spyOn(proxyHistory, "resolveMessageProxyMessageIdentitiesForHistory").mockResolvedValue(new Map());
    spyOn(minimalNoticeRefRepository, "resolveByMessageIds").mockImplementation(async (ids) => {
      if (!ids.includes("generated")) return new Map();
      return new Map([
        [
          "generated",
          {
            message_disc_id: "generated",
            ref_kind: "generation",
            ref_id: null,
            generation_source: SOURCE,
            generation_prompt: PROMPT,
            memory_content: null,
            memory_tags: null,
            reminder_purpose: null,
          },
        ],
      ]);
    });
  });

  afterEach(() => mock.restore());

  it.each<[string, () => object, string[]]>([
    ["image", imagePost, ["33.1", ...DETAILS]],
    ["video", () => videoPost("a.mp4"), ["33.1", ...DETAILS]],
    ["unrecognized video format", () => videoPost("a.mkv"), ["33.1", ...DETAILS]],
    [
      "unrecognized video format with a reaction",
      () => ({
        ...videoPost("a.mkv"),
        reactions: { cache: new Collection([["1", { count: 1, emoji: { id: null, name: "🔥" } }]]) },
      }),
      ["33.1", ...DETAILS],
    ],
    ["plain attachment", () => plainPost("a.png"), DETAILS],
    ["unrecognized plain attachment", () => plainPost("a.mkv"), DETAILS],
    [
      "Danbooru gallery",
      () => ({
        id: "gallery",
        author: BOT,
        components: buildDanbooruGalleryPayload(
          "en-US",
          ["red_scarf"],
          [
            {
              imageUrl: "https://cdn.donmai.us/sample/00/00/sample-0.jpg",
              post: {
                id: 7,
                rating: "g",
                score: 12,
                tag_string_character: "",
                tag_string_copyright: "",
                tag_string_artist: "",
                tag_string_general: "red_scarf",
              },
            },
          ],
        ).components,
      }),
      ["red_scarf", "/posts/7"],
    ],
  ])("keeps details in the media note and out of the persona's own words: %s", async (_kind, post, facts) => {
    const { personaWords, notes } = await readHistory(post());

    expect(personaWords).toContain(SPOKEN);
    for (const fact of facts) expect(personaWords).not.toContain(fact);
    const note = notes.find((text) => text.includes(facts[0]));
    for (const fact of facts) expect(note).toContain(fact);
    expect(note).toStartWith("[System:");
    expect(note).not.toContain("\n");
  });

  it.each([true, false])("keeps manual generation details in one user note (vision: %j)", async (seesImages) => {
    const { images, notes, personaWords, messageIdMap } = await readHistory(manualPost(), { seesImages });
    expect(images).toEqual(seesImages ? [GENERATED_URL] : []);
    expect(messageIdMap.getImages("generated")).toEqual([GENERATED_URL]);
    const mediaId = messageIdMap.getOpaque("generated", "media");
    const mediaNotes = notes.filter((note) => mediaId && note.includes(mediaId));
    expect(mediaNotes).toHaveLength(1);
    expect(mediaNotes[0]).toStartWith("[System:");
    for (const fact of DETAILS) {
      expect(mediaNotes[0]).toContain(fact);
      expect(personaWords).not.toContain(fact);
    }
  });

  it("keeps the manual result first for image tools when its generation record expires", async () => {
    spyOn(minimalNoticeRefRepository, "resolveByMessageIds").mockResolvedValue(new Map());
    const { images, notes, visible } = await readHistory(manualPost());
    expect(images).toEqual([GENERATED_URL]);
    expect(notes.join("\n")).not.toContain("lighthouse");
    const post = visible.find((message) => message.id === "generated");
    if (!post) throw new Error("Missing command reply");
    expect((await collectImageUrlsFromMessage(post))[0].url).toBe(GENERATED_URL);
  });

  it("recovers an older reply target without copying the prompt", async () => {
    const { images, notes, personaWords, messageIdMap } = await readHistory(outsideReply());
    expect(images).toEqual([GENERATED_URL]);
    expect(messageIdMap.getImages("generated")).toEqual(images);
    expect([...notes, personaWords].join("\n")).not.toContain("lighthouse");
  });

  it.each([
    "full privacy",
    "blacklist",
    "persona block",
  ])("filters the invoker on direct and quoted results: %s", async (rule) => {
    if (rule === "full privacy") {
      spyOn(userCache, "getCachedPrivacyLevel").mockImplementation(async (id) =>
        id === INVOKER.id ? PrivacyLevel.FULL : PrivacyLevel.MINIMAL,
      );
    } else if (rule === "blacklist") {
      spyOn(userCache, "getCachedBlacklistStatus").mockImplementation(async (_, id) => id === INVOKER.id);
    } else {
      spyOn(blockCache, "getCachedActiveBlocksForPersona").mockResolvedValue([
        {
          server_id: 1,
          persona_id: 1,
          user_disc_id: INVOKER.id,
          block_type: "block",
          reason: "fixture",
          expires_at: new Date(Date.now() + 60000),
        },
      ]);
    }
    for (const post of [manualPost(), outsideReply()]) {
      const { images, notes, personaWords, messageIdMap } = await readHistory(post);
      expect(images).toEqual([]);
      expect(messageIdMap.getImages("generated")).toBeUndefined();
      expect([...notes, personaWords].join("\n")).not.toContain("lighthouse");
    }
  });

  it("counts manual results against the same image budget as member uploads", async () => {
    const earlier = Array.from({ length: MEDIA_IMAGE_MESSAGE_LIMIT }, (_, i) => ({
      id: `upload-${i}`,
      author: USER,
      attachments: attachment(`upload-${i}.png`, "image/png"),
    }));
    const { images } = await readHistory(manualPost(), { earlier });
    expect(images).toHaveLength(MEDIA_IMAGE_MESSAGE_LIMIT);
    expect(images).toContain(GENERATED_URL);
    expect(images).not.toContain(`${CDN}upload-0.png`);
  });

  it("applies the server's word filter to the stored prompt", async () => {
    const { notes } = await readHistory(imagePost(), { sanitizeEnabled: true });

    expect(notes.join("\n")).toContain("lighthouse");
    expect(notes.join("\n")).not.toContain("damn");
  });

  it("keeps the caption when a member forwards a persona post that is still cached", async () => {
    const { notes } = await readHistory({
      id: "forward",
      author: USER,
      reference: { type: MessageReferenceType.Forward, messageId: "generated", channelId: base.channelId },
      messageSnapshots: new Collection([["generated", { ...base, ...imagePost() }]]),
    });

    expect(notes.join("\n")).toContain(SOURCE.model);
  });
});
