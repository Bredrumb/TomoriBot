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
import * as proxyHistory from "@/utils/messageProxy/historyAttribution";
import { appendDialogueHistoryContext, DOCUMENT_HINT_TEMPLATE } from "@/utils/text/context/dialogueHistory";
import { resolveMediaForModel } from "@/utils/text/context/mediaResolver";
import { initializeLocalizer } from "@/utils/text/localizer";
import { MessageIdMap } from "@/utils/text/messageIdMap";
import { createPersona } from "../../helpers/fixtures";

const BOT = { id: "100000000000000001", username: "Mirri", bot: true };
const USER = { id: "200000000000000001", username: "Juno", bot: false };
const SOURCE = { provider: "openrouter", model: "fixture/model" };
const PROMPT = "a damn fine lighthouse,\nred scarf";
const SPOKEN = "There you go.";
const DETAILS = [SOURCE.model, "lighthouse", "red scarf"];
const CDN = "https://cdn.discordapp.com/attachments/1/2/";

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

const plainPost = (name: string) => ({
  id: "generated",
  author: BOT,
  attachments: new Collection([["2", { id: "2", name, url: CDN + name, proxyURL: CDN + name, contentType: null }]]),
  content: buildGeneratedMediaSourceLine("en-US", SOURCE),
});

async function readHistory(post: object, sanitizeEnabled = false) {
  const persona = createPersona({
    persona_id: 1,
    persona_nickname: BOT.username,
    config: { time_awareness_enabled: false },
  });
  const messages = [
    { ...base, id: "request", author: USER, content: "show me" },
    { ...base, id: "before", author: BOT, content: SPOKEN },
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
    spyOn(minimalNoticeRefRepository, "resolveByMessageIds").mockResolvedValue(
      new Map([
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
      ]),
    );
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

  it("applies the server's word filter to the stored prompt", async () => {
    const { notes } = await readHistory(imagePost(), true);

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
