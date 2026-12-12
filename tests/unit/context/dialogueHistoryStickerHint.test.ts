import { describe, expect, it, spyOn } from "bun:test";
import { Collection, type Client, type Message } from "discord.js";
import { StickerTool } from "@/tools/functionCalls/stickerTool";
import { ToolRegistry } from "@/tools/toolRegistry";
import { resolveMediaForModel } from "@/utils/text/context/mediaResolver";
import { takeWebhookStickerLink } from "@/utils/chat/contextMedia";
import { expressionAttachmentName } from "@/utils/discord/stickerCandidates";
import { appendDialogueHistoryContext, DOCUMENT_HINT_TEMPLATE } from "@/utils/text/context/dialogueHistory";
import type { SimplifiedMessageForContext } from "@/utils/text/context/types";
import { createCustomExpression, createLlmRow, createPersona } from "../../helpers/fixtures";

const STICKER_ID = "123456789012345678";
const nativeStickerUrl = `https://cdn.discordapp.com/stickers/${STICKER_ID}.png`;
const storedExpression = createCustomExpression({
  custom_expression_id: "00000000-0000-4000-8000-000000000002",
  name: "Wave $& custom",
  name_key: "wave $& custom",
  source_kind: "upload",
  delivery_kind: "stored",
  original_link: null,
  storage_reference: "expressions/1/wave.gif",
  mime_type: "image/gif",
  extension: "gif",
  byte_size: 1024,
});
const storedVideoExpression = createCustomExpression({
  custom_expression_id: "00000000-0000-4000-8000-000000000003",
  name: "Clap",
  name_key: "clap",
  source_kind: "upload",
  delivery_kind: "stored",
  original_link: null,
  storage_reference: "expressions/1/clap.mp4",
  mime_type: "video/mp4",
  extension: "mp4",
  byte_size: 2048,
});
const linkExpression = createCustomExpression();
const customExpressions = [storedExpression, storedVideoExpression, linkExpression];

function makeMessage(overrides: Partial<SimplifiedMessageForContext>): SimplifiedMessageForContext {
  return {
    id: "message-1",
    authorId: "user-1",
    authorName: "Juno",
    authorType: "user",
    content: null,
    imageAttachments: [],
    videoAttachments: [],
    ...overrides,
  };
}

function personaMessage(overrides: Partial<SimplifiedMessageForContext>): SimplifiedMessageForContext {
  return makeMessage({ authorId: "7", authorName: "Mirri", authorType: "persona", personaName: "Mirri", ...overrides });
}

function image(
  url: string,
  filename: string,
  stickerName?: string,
): SimplifiedMessageForContext["imageAttachments"][0] {
  return { url, proxyUrl: url, mimeType: "image/png", filename, ...(stickerName && { stickerName }) };
}

const stickerTool = new StickerTool();
const state = createPersona({ config: { sticker_usage_enabled: true } });

async function stickerHistory(message: SimplifiedMessageForContext, withList = true) {
  const contextItems: Parameters<typeof appendDialogueHistoryContext>[0]["contextItems"] = [];
  await appendDialogueHistoryContext({
    contextItems,
    client: {} as Client,
    guildId: "guild-1",
    simplifiedMessageHistory: [message],
    botName: "Tomori",
    tomoriConfig: state.config,
    tomoriState: state,
    documentHintTemplate: DOCUMENT_HINT_TEMPLATE,
    stickerContext: withList ? { customExpressions } : null,
    includeTimestamps: false,
    isUserImpersonation: false,
    triggererFormattedName: "Juno",
    uncensorInputOptions: { unicodeSpacesEnabled: false, sanitizeEnabled: false },
    convertMentions: async (text) => text,
  });
  return contextItems;
}

function exposeStickerTool() {
  return spyOn(ToolRegistry, "getAvailableToolsWithMCP").mockResolvedValue({
    builtInTools: [stickerTool],
    mcpFunctionNames: [],
    totalCount: 1,
  });
}

describe("appendDialogueHistoryContext: sticker hints", () => {
  it("names native stickers and custom expressions from users and personas, and nothing else", async () => {
    const cases: Array<{ label: string; message: SimplifiedMessageForContext; expectedName: string | null }> = [
      {
        label: "user native sticker",
        message: makeMessage({ imageAttachments: [image(nativeStickerUrl, "wave.png", "wave")] }),
        expectedName: "wave",
      },
      {
        label: "main persona bot-sent sticker",
        message: makeMessage({
          authorName: "Tomori",
          authorType: "persona",
          personaName: "Tomori",
          imageAttachments: [image(nativeStickerUrl, "wave.png", "wave")],
        }),
        expectedName: "wave",
      },
      {
        label: "alter persona stored custom expression",
        message: personaMessage({
          imageAttachments: [
            image(
              "https://cdn.discordapp.com/attachments/1/2/expression.gif",
              expressionAttachmentName(storedExpression.custom_expression_id, "gif"),
            ),
          ],
        }),
        expectedName: storedExpression.name,
      },
      {
        label: "alter persona stored video expression",
        message: personaMessage({
          videoAttachments: [
            {
              url: "https://cdn.discordapp.com/attachments/1/2/expression.mp4",
              proxyUrl: "https://media.discordapp.net/attachments/1/2/expression.mp4",
              mimeType: "video/mp4",
              filename: expressionAttachmentName(storedVideoExpression.custom_expression_id, "mp4"),
              isYouTubeLink: false,
            },
          ],
        }),
        expectedName: storedVideoExpression.name,
      },
      {
        label: "persona link expression",
        message: personaMessage({ content: linkExpression.original_link }),
        expectedName: linkExpression.name,
      },
      {
        label: "link sharing the expression link's prefix",
        message: personaMessage({ content: `${linkExpression.original_link}?size=2` }),
        expectedName: null,
      },
      {
        label: "ordinary image attachment",
        message: makeMessage({
          imageAttachments: [image("https://cdn.discordapp.com/attachments/1/2/a.png", "a.png")],
        }),
        expectedName: null,
      },
    ];

    using _availability = exposeStickerTool();
    for (const { label, message, expectedName } of cases) {
      const resolved = await resolveMediaForModel(await stickerHistory(message), state);
      const hints = resolved.flatMap((item) =>
        item.parts.flatMap((part) => (part.type === "text" && part.text.startsWith("[System:") ? [part.text] : [])),
      );
      if (expectedName === null) {
        expect(hints.join(" "), label).not.toContain(stickerTool.name);
        continue;
      }
      expect(hints, label).toHaveLength(1);
      expect(hints[0], label).toContain(JSON.stringify(expectedName));
      expect(hints[0], label).toContain(stickerTool.name);
      if (message.imageAttachments.length || message.videoAttachments.length) {
        expect(hints[0], label).toContain(message.authorName);
        expect(hints[0], label).toContain("media_1");
      } else {
        expect(hints[0], label).not.toContain("media_");
      }
    }
  });

  it("binds a sticker to its own image index even on a blind retry and gates the reminder", async () => {
    using _availability = exposeStickerTool();
    const name = "Wave $& {document_tool}";
    const message = makeMessage({
      content: "look",
      imageAttachments: [
        image("https://cdn.discordapp.com/attachments/1/2/a.png", "a.png"),
        image(nativeStickerUrl, "wave.png", name),
      ],
    });
    const base = await stickerHistory(message);
    const blind = createPersona({ llm: createLlmRow({ sees_images: false }), config: { sticker_usage_enabled: true } });
    for (const attempt of [state, blind]) {
      const [item] = await resolveMediaForModel(base, attempt);
      const [hint, caption] = item.parts.flatMap((part) =>
        part.type === "text" && !part.text.startsWith("[media_") ? [part.text] : [],
      );
      expect(hint).toContain("media_1 index 1");
      expect(hint).toContain(`${JSON.stringify(name)} (media_1 index 2)`);
      expect(hint.match(/select_sticker_for_response/g)).toHaveLength(1);
      expect(item.completionText).toBe(caption);
      expect(item.parts.some((part) => part.type === "image")).toBe(attempt.llm.sees_images);
    }
    for (const [item] of [
      await resolveMediaForModel(base, state, []),
      await resolveMediaForModel(await stickerHistory(message, false), state),
    ]) {
      const text = item.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join(" ");
      expect(text).not.toContain(stickerTool.name);
      expect(text).not.toContain(name);
      expect(text).toContain("media_1");
    }
  });
});

describe("takeWebhookStickerLink", () => {
  const guild = {
    stickers: { cache: new Collection([[STICKER_ID, { name: "wave" }]]) },
  } as unknown as Message["guild"];

  it("turns a persona's bare webhook sticker link into the named sticker image", () => {
    const imageAttachments: SimplifiedMessageForContext["imageAttachments"] = [];
    const gifUrl = `https://media.discordapp.net/stickers/${STICKER_ID}.gif`;

    expect(takeWebhookStickerLink({ content: gifUrl, guild }, imageAttachments)).toBe(gifUrl);
    expect(imageAttachments).toEqual([
      { url: gifUrl, proxyUrl: gifUrl, mimeType: "image/gif", filename: "wave.gif", stickerName: "wave" },
    ]);
  });

  it("leaves links inside prose alone and does not name a sticker the server no longer has", () => {
    const imageAttachments: SimplifiedMessageForContext["imageAttachments"] = [];

    expect(takeWebhookStickerLink({ content: `look ${nativeStickerUrl}`, guild }, imageAttachments)).toBeNull();
    const unknownUrl = "https://cdn.discordapp.com/stickers/876543210987654321.png";
    expect(takeWebhookStickerLink({ content: unknownUrl, guild }, imageAttachments)).toBe(unknownUrl);
    expect(imageAttachments).toHaveLength(1);
    expect(imageAttachments[0]?.stickerName).toBeUndefined();
  });
});
