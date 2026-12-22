import { describe, expect, spyOn, test } from "bun:test";
import { Collection, ComponentType, MessageType, type Message } from "discord.js";
import type { ToolContext } from "@/types/tool/interfaces";
import { MessageIdMap } from "@/utils/text/messageIdMap";
import * as downloads from "@/utils/security/safeDownload";
import {
  collectImageUrlsFromMessage,
  downloadDiscoveredImage,
  extractImagesFromMessage,
  resolveMessageImageUrls,
} from "@/utils/image/imageExtractor";

const png = Buffer.from("89504e470d0a1a0a", "hex");

function makeMessage(overrides: {
  attachments?: Array<{ id: string; name: string; url: string; proxyURL: string; contentType: string | null }>;
  embeds?: Message["embeds"];
  stickers?: Array<{ id: string; name: string; url: string }>;
  content?: string;
  components?: unknown[];
  snapshots?: Message[];
  reference?: { messageId: string };
}): Message {
  const attachments = new Collection<string, unknown>();
  for (const attachment of overrides.attachments ?? []) {
    attachments.set(attachment.id, attachment);
  }

  const stickers = new Collection<string, unknown>();
  for (const sticker of overrides.stickers ?? []) {
    stickers.set(sticker.id, sticker);
  }

  const messageSnapshots = new Collection<string, unknown>();
  for (const [index, snapshot] of (overrides.snapshots ?? []).entries()) {
    messageSnapshots.set(String(index), snapshot);
  }

  return {
    attachments,
    stickers,
    embeds: overrides.embeds ?? [],
    content: overrides.content ?? "",
    components: overrides.components ?? [],
    messageSnapshots,
    reference: overrides.reference ?? null,
  } as unknown as Message;
}

function mediaGalleryComponent(url: string, contentType: string | null = "image/png"): unknown {
  return {
    type: ComponentType.MediaGallery,
    items: [{ media: { url, proxy_url: `${url}?proxy`, content_type: contentType } }],
  };
}

describe("collectImageUrlsFromMessage", () => {
  test("resolves a thread starter referencing a forwarded image in its parent channel", async () => {
    const imageUrl = "https://cdn.discordapp.com/attachments/1/2/image.png";
    const parent = makeMessage({
      snapshots: [
        makeMessage({
          attachments: [
            {
              id: "image",
              name: "image.png",
              url: imageUrl,
              proxyURL: imageUrl,
              contentType: "image/png",
            },
          ],
        }),
      ],
    });
    const starter = Object.assign(makeMessage({}), {
      type: MessageType.ThreadStarterMessage,
      reference: { messageId: "parent-message", channelId: "parent-channel" },
      fetchReference: async () => parent,
    });
    const fetchedIds: string[] = [];
    const context = {
      channel: {
        id: "thread",
        messages: {
          fetch: async (id: string) => {
            fetchedIds.push(id);
            if (id !== "starter") throw new Error("Message is outside the thread");
            return starter;
          },
        },
      },
    } as unknown as ToolContext;

    const resolved = await resolveMessageImageUrls("starter", context);

    expect(fetchedIds).toEqual(["starter"]);
    expect(resolved.imageUrls.map((image) => image.url)).toEqual([imageUrl]);
    expect(resolved.sourceMessageId).toBe("parent-message");
  });

  test("discovers an image referenced only inside a Components V2 media gallery", async () => {
    // Bot-generated images live in Media Gallery components, so discovery must scan components rather
    // than only attachments.
    const message = makeMessage({
      attachments: [],
      components: [
        mediaGalleryComponent("https://cdn.discordapp.com/attachments/1/2/generated_123.png"),
        { type: ComponentType.TextDisplay, content: "-# Generated after 4.2 seconds." },
      ],
    });

    const urls = await collectImageUrlsFromMessage(message);

    expect(urls).toHaveLength(1);
    expect(urls[0]?.url).toBe("https://cdn.discordapp.com/attachments/1/2/generated_123.png");
    expect(urls[0]?.mimeType).toBe("image/png");
    expect(urls[0]?.source).toContain("component:");
  });

  test("returns empty for a message with no media in any source", async () => {
    const message = makeMessage({ content: "just text" });
    expect(await collectImageUrlsFromMessage(message)).toHaveLength(0);
  });

  test("finds direct image attachments", async () => {
    const message = makeMessage({
      attachments: [
        {
          id: "10",
          name: "photo.png",
          url: "https://cdn.discordapp.com/attachments/1/2/photo.png",
          proxyURL: "https://media.discordapp.net/attachments/1/2/photo.png",
          contentType: "image/png",
        },
      ],
    });

    const urls = await collectImageUrlsFromMessage(message);
    expect(urls).toHaveLength(1);
    expect(urls[0]?.source).toContain("attachment:");
  });

  test("discovers images inside forwarded message snapshots", async () => {
    // Discord forward wrappers leave top-level attachments empty, so discovery must scan `messageSnapshots`.
    const message = makeMessage({
      snapshots: [
        makeMessage({
          attachments: [
            {
              id: "30",
              name: "forwarded.png",
              url: "https://cdn.discordapp.com/attachments/3/4/forwarded.png",
              proxyURL: "https://media.discordapp.net/attachments/3/4/forwarded.png",
              contentType: "image/png",
            },
          ],
        }),
      ],
    });

    const urls = await collectImageUrlsFromMessage(message);

    expect(urls).toHaveLength(1);
    expect(urls[0]?.url).toBe("https://cdn.discordapp.com/attachments/3/4/forwarded.png");
    expect(urls[0]?.source).toBe("forwarded attachment: forwarded.png");
  });

  test("does not double-count media present as both an attachment and a component reference", async () => {
    // Components V2 messages both attach the file and reference it in a gallery, so dedup must yield one entry.
    const sharedUrl = "https://cdn.discordapp.com/attachments/1/2/generated_123.png";
    const message = makeMessage({
      attachments: [
        {
          id: "20",
          name: "generated_123.png",
          url: sharedUrl,
          proxyURL: `${sharedUrl}?proxy`,
          contentType: "image/png",
        },
      ],
      components: [mediaGalleryComponent("attachment://generated_123.png")],
    });

    const urls = await collectImageUrlsFromMessage(message);
    expect(urls).toHaveLength(1);
  });
});

describe("resolveMessageImageUrls", () => {
  test("selects the numbered upload across reordered attachments and refuses a missing upload", async () => {
    const messageId = "300000000000000003";
    const messageIdMap = new MessageIdMap();
    const attachments = [1, 2, 3, 4].map((number) => {
      const url = `https://cdn.discordapp.com/attachments/7/${number}/image.png`;
      messageIdMap.registerImage(messageId, `${url}?ex=111&hm=old`);
      return {
        id: String(number),
        name: "image.png",
        url: `${url}?ex=222&hm=new`,
        proxyURL: url,
        contentType: "image/png",
      };
    });
    const message = makeMessage({ attachments: [attachments[3], attachments[2], attachments[0]] });
    const context = { messageIdMap, channel: { messages: { fetch: async () => message } } } as unknown as ToolContext;
    const download = spyOn(downloads, "safeDownload").mockResolvedValue({
      success: true,
      buffer: png,
      contentType: "image/png",
    });
    try {
      await extractImagesFromMessage(messageId, context, 4);
      expect(download).toHaveBeenCalledWith(attachments[3].url, expect.anything());
      await expect(extractImagesFromMessage(messageId, context, 2)).rejects.toThrow();
      expect(download).toHaveBeenCalledTimes(1);
    } finally {
      download.mockRestore();
    }
  });

  test("falls back to the image in a text-only reply target", async () => {
    const replyId = "1528787855952973834";
    const imageMessageId = "1528787855952973833";
    const reply = makeMessage({ content: "What is this?", reference: { messageId: imageMessageId } });
    const imageMessage = makeMessage({
      attachments: [
        {
          id: "40",
          name: "referenced.png",
          url: "https://cdn.discordapp.com/attachments/5/6/referenced.png",
          proxyURL: "https://media.discordapp.net/attachments/5/6/referenced.png",
          contentType: "image/png",
        },
      ],
    });
    const messages = new Map<string, Message>([
      [replyId, reply],
      [imageMessageId, imageMessage],
    ]);
    const fetchedIds: string[] = [];
    const context = {
      channel: {
        messages: {
          fetch: async (messageId: string): Promise<Message> => {
            fetchedIds.push(messageId);
            const message = messages.get(messageId);
            if (!message) throw new Error("Unknown message");
            return message;
          },
        },
      },
    } as unknown as ToolContext;

    const resolved = await resolveMessageImageUrls(replyId, context);

    expect(fetchedIds).toEqual([replyId, imageMessageId]);
    expect(resolved.sourceMessageId).toBe(imageMessageId);
    expect(resolved.imageUrls).toHaveLength(1);
    expect(resolved.imageUrls[0]?.url).toBe("https://cdn.discordapp.com/attachments/5/6/referenced.png");
  });

  test("prefers images directly attached to the requested reply", async () => {
    const replyId = "1528787855952973834";
    const reply = makeMessage({
      reference: { messageId: "1528787855952973833" },
      attachments: [
        {
          id: "50",
          name: "direct.png",
          url: "https://cdn.discordapp.com/attachments/7/8/direct.png",
          proxyURL: "https://media.discordapp.net/attachments/7/8/direct.png",
          contentType: "image/png",
        },
      ],
    });
    const fetchedIds: string[] = [];
    const context = {
      channel: {
        messages: {
          fetch: async (messageId: string): Promise<Message> => {
            fetchedIds.push(messageId);
            return reply;
          },
        },
      },
    } as unknown as ToolContext;

    const resolved = await resolveMessageImageUrls(replyId, context);

    expect(fetchedIds).toEqual([replyId]);
    expect(resolved.sourceMessageId).toBe(replyId);
    expect(resolved.imageUrls[0]?.source).toContain("attachment:");
  });
});

describe("downloadDiscoveredImage", () => {
  const html = Buffer.from("<!DOCTYPE html><html><head>");
  const embed = {
    url: "https://example.com/view/cat",
    proxyUrl: "https://images-ext-1.discordapp.net/external/abc/cat.png",
    mimeType: "image/jpeg",
    source: "embed.thumbnail: https://example.com/view/cat",
  };
  const payload = (buffer: Buffer) => ({ success: true, buffer, contentType: "image/jpeg" });

  test("skips a web page and returns the proxy copy with its detected type", async () => {
    const download = spyOn(downloads, "safeDownload")
      .mockResolvedValueOnce(payload(html))
      .mockResolvedValueOnce(payload(png));
    try {
      expect(await downloadDiscoveredImage(embed, { maxSizeMB: 1 })).toEqual({
        success: true,
        buffer: png,
        mimeType: "image/png",
      });
      expect(download.mock.calls.map(([url]) => url)).toEqual([embed.url, embed.proxyUrl]);
    } finally {
      download.mockRestore();
    }
  });

  test("fails when every link serves a web page", async () => {
    const download = spyOn(downloads, "safeDownload").mockResolvedValue(payload(html));
    try {
      expect(await downloadDiscoveredImage(embed, { maxSizeMB: 1 })).toMatchObject({
        success: false,
        error: "invalid_response",
      });
      expect(download).toHaveBeenCalledTimes(2);
    } finally {
      download.mockRestore();
    }
  });

  test("extracts PNG bytes labelled as JPEG under their detected type", async () => {
    const message = makeMessage({
      embeds: [{ url: embed.url, thumbnail: { url: embed.url, proxyURL: embed.proxyUrl } }] as Message["embeds"],
    });
    const context = { channel: { messages: { fetch: async () => message } } } as unknown as ToolContext;
    const download = spyOn(downloads, "safeDownload").mockResolvedValue(payload(png));
    try {
      expect(await extractImagesFromMessage("300000000000000003", context)).toEqual([
        { mimeType: "image/png", data: png.toString("base64") },
      ]);
      expect(download).toHaveBeenCalledTimes(1);
    } finally {
      download.mockRestore();
    }
  });
});
