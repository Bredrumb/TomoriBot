import { PROMPT_LAYOUT } from "@/utils/text/context/promptLayout";
import { describe, expect, it, spyOn } from "bun:test";
import { buildGeminiImageConfig, buildGeminiImagePromptParts } from "@/providers/utils/geminiImageParts";
import {
  buildGifToolHint,
  buildGifUrlPlaceholder,
  buildInlineGifPlaceholder,
} from "@/providers/utils/gifContextPlaceholders";
import { isSystemInstructionContextItem, UNLOADED_IMAGE_NOTICE } from "@/providers/utils/strictChatCompat";
import { ContextItemTag, type StructuredContextItem } from "@/types/misc/context";
import type { StreamContext } from "@/types/stream/interfaces";

import { AnthropicStreamAdapter } from "@/providers/anthropic/anthropicStreamAdapter";
import { GoogleStreamAdapter } from "@/providers/google/googleStreamAdapter";
import { buildOpenAICompatibleMessages } from "@/providers/openaiCompatible/openaiCompatibleMessageBuilder";
import { OpenrouterStreamAdapter } from "@/providers/openrouter/openrouterStreamAdapter";
import { VertexStreamAdapter } from "@/providers/vertex/vertexStreamAdapter";
import { clearImageCache } from "@/utils/image/imageProcessor";
import * as downloads from "@/utils/security/safeDownload";
import { stubLogMembers } from "../../helpers/mockSurface";

const reference = { mimeType: "image/png", data: "aGVsbG8=" };

describe("shared GIF context placeholders", () => {
  it("keeps a Tenor slug in the production placeholder and drops any other GIF URL", () => {
    expect(buildGifUrlPlaceholder("https://tenor.com/view/cat-typing-12345")).toContain(
      "https://tenor.com/view/cat-typing-12345",
    );
    expect(buildGifUrlPlaceholder("https://cdn.discordapp.com/attachments/1/2/cat.gif")).toBe(
      "[System: This message contains a GIF. GIF processing disabled in production.]",
    );
  });

  it("names inline GIF data in its own production placeholder", () => {
    expect(buildInlineGifPlaceholder()).toBe(
      "[System: This context contains inline GIF data. GIF processing disabled in production.]",
    );
  });

  it("registers the message ID while building the development hint", () => {
    const registered: Array<{ messageId: string; kind: string }> = [];
    const messageIdMap = {
      register: (messageId: string, kind: string) => {
        registered.push({ messageId, kind });
        return `media-${messageId}`;
      },
    } as unknown as StreamContext["messageIdMap"];

    const hint = buildGifToolHint({ messageId: "m-1", messageIdMap, subject: "a GIF" });

    expect(registered).toEqual([{ messageId: "m-1", kind: "media" }]);
    expect(hint).toContain("(media-m-1)");
    expect(hint).toContain("process_gif");
    const reply = buildGifToolHint({ mediaId: "media_3", messageId: "reply", messageIdMap, subject: "a GIF" });
    expect(reply).toContain("(media_3)");
    expect(registered).toHaveLength(1);
  });

  it("falls back to an unknown ID when the context item carries no message ID", () => {
    const hint = buildGifToolHint({ subject: "inline GIF data" });

    expect(hint).toContain("(unknown)");
    expect(hint).toContain("inline GIF data");
  });
});

describe("shared Gemini image requests", () => {
  it.each([
    ["gemini-3.1-flash-image", "3:2"],
    ["gemini-3.1-flash-image-preview", "1:1"],
  ])("requests 512 on %s only for playful interactions", (model, aspectRatio) => {
    expect(buildGeminiImageConfig(model, aspectRatio, true)).toEqual({ aspectRatio, imageSize: "512" });
    expect(buildGeminiImageConfig(model, aspectRatio)).toEqual({ aspectRatio });
  });

  it.each([
    "gemini-nano-banana-2.1",
    "gemini-3.1-flash-lite-image",
    "gemini-2.5-flash-image",
  ])("keeps the default size for playful interactions on %s", (model) => {
    expect(buildGeminiImageConfig(model, "3:2", true)).toEqual({ aspectRatio: "3:2" });
  });

  it("places reference images before the prompt they describe", () => {
    expect(buildGeminiImagePromptParts("draw a cat", [reference])).toEqual([
      { inlineData: { mimeType: "image/png", data: "aGVsbG8=" } },
      "draw a cat",
    ]);
  });

  it("sends the prompt alone when the request has no references", () => {
    expect(buildGeminiImagePromptParts("draw a cat")).toEqual(["draw a cat"]);
  });
});

describe("shared system-instruction routing", () => {
  function makeItem(role: string, metadataTag?: ContextItemTag): StructuredContextItem {
    return { role, parts: [{ type: "text", text: "content" }], metadataTag } as StructuredContextItem;
  }

  it("routes the standing system tags to the instruction channel", () => {
    for (const entry of PROMPT_LAYOUT.filter((entry) => entry.zone === "system")) {
      expect(isSystemInstructionContextItem(makeItem("system", entry.tag as ContextItemTag))).toBe(true);
    }
  });

  it("routes dialogue tags and untagged turns to dialogue", () => {
    expect(isSystemInstructionContextItem(makeItem("user", ContextItemTag.DIALOGUE_HISTORY))).toBe(false);
    expect(isSystemInstructionContextItem(makeItem("user", ContextItemTag.KNOWLEDGE_USERS_IN_CONVERSATION))).toBe(
      false,
    );
    expect(isSystemInstructionContextItem(makeItem("user"))).toBe(false);
    expect(isSystemInstructionContextItem(makeItem("model"))).toBe(false);
  });

  it("uses roles for untagged preset nodes and zones for tagged items", () => {
    expect(isSystemInstructionContextItem(makeItem("system"))).toBe(true);
    expect(isSystemInstructionContextItem(makeItem("system", ContextItemTag.DIALOGUE_SAMPLE))).toBe(false);
  });
});

stubLogMembers({ info: () => {}, success: () => {}, warn: () => {} });

const imageAssemblers = [
  {
    name: "Google",
    build: (contextItems: StructuredContextItem[]) =>
      new GoogleStreamAdapter()["assembleGoogleContext"](contextItems, []),
    gifs: true,
  },
  {
    name: "Vertex",
    build: (contextItems: StructuredContextItem[]) =>
      new VertexStreamAdapter()["assembleVertexContext"](contextItems, []),
    gifs: true,
  },
  {
    name: "OpenRouter",
    build: (contextItems: StructuredContextItem[]) =>
      new OpenrouterStreamAdapter()["assembleOpenrouterContext"](contextItems, []),
    gifs: true,
  },
  {
    name: "Anthropic",
    build: (contextItems: StructuredContextItem[]) =>
      new AnthropicStreamAdapter()["assembleAnthropicContext"](contextItems, []),
    gifs: false,
  },
  {
    name: "OpenAI compatible",
    build: (contextItems: StructuredContextItem[]) =>
      buildOpenAICompatibleMessages({
        adapterName: "TestAdapter",
        contextItems,
        currentTurnModelParts: [],
        seesImages: true,
      }),
    gifs: true,
  },
];

it.each(imageAssemblers)("$name keeps payload order with four concurrent image downloads", async ({ build, gifs }) => {
  const imageUrls = Array.from(
    { length: 5 },
    (_, index) => `https://media.discordapp.net/attachments/1/${index}/image.png`,
  );
  const fallbackUrl = "https://cdn.discordapp.com/attachments/1/1/image.png";
  const pngPayload = (index: number) =>
    Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.from(`image-${index}`)]);
  const resultFor = (imageUrl: string): downloads.SafeDownloadResult => {
    if (imageUrl === imageUrls[1]) return { success: false, error: "network_error" };
    const index = imageUrl === fallbackUrl ? 1 : imageUrls.indexOf(imageUrl);
    return { success: true, buffer: pngPayload(index), contentType: "image/png" };
  };
  const imagePart = (index: number): StructuredContextItem["parts"][number] => ({
    type: "image",
    uri: imageUrls[index],
    mimeType: "image/png",
    ...(index === 1 ? { fallbackUri: fallbackUrl } : {}),
  });
  const parts: StructuredContextItem["parts"] = [
    { type: "text", text: "before" },
    imagePart(0),
    imagePart(1),
    { type: "text", text: "middle" },
    imagePart(2),
    ...(gifs ? [{ type: "image" as const, uri: "https://example.com/animation.gif", mimeType: "image/gif" }] : []),
    imagePart(3),
    imagePart(4),
    { type: "text", text: "after" },
  ];
  const items: StructuredContextItem[] = [{ role: "user", parts }];
  clearImageCache();
  const download = spyOn(downloads, "safeDownload").mockImplementation(async (imageUrl) => resultFor(imageUrl));
  try {
    const baseline = JSON.stringify(await build(items));
    const payloadData = imageUrls.map((_, index) => pngPayload(index).toString("base64"));
    let lastOffset = -1;
    for (const value of [
      "before",
      payloadData[0],
      payloadData[1],
      "middle",
      payloadData[2],
      payloadData[3],
      payloadData[4],
      "after",
    ]) {
      const offset = baseline.indexOf(value, lastOffset + 1);
      expect(offset).toBeGreaterThan(lastOffset);
      lastOffset = offset;
    }
    clearImageCache();
    download.mockClear();
    const pending = new Map<string, ReturnType<typeof Promise.withResolvers<downloads.SafeDownloadResult>>>();
    const firstWave = Promise.withResolvers<void>();
    const fifthImage = Promise.withResolvers<void>();
    const fallbackStarted = Promise.withResolvers<void>();
    let active = 0;
    let maxActive = 0;
    download.mockImplementation((imageUrl) => {
      const deferred = Promise.withResolvers<downloads.SafeDownloadResult>();
      pending.set(imageUrl, deferred);
      active++;
      maxActive = Math.max(maxActive, active);
      if (pending.size === 4) firstWave.resolve();
      if (imageUrl === imageUrls[4]) fifthImage.resolve();
      if (imageUrl === fallbackUrl) fallbackStarted.resolve();
      return deferred.promise.finally(() => active--);
    });
    const building = build(items);
    await firstWave.promise;
    expect(active).toBe(4);
    expect(pending.has(imageUrls[4])).toBe(false);
    pending.get(imageUrls[3])?.resolve(resultFor(imageUrls[3]));
    await fifthImage.promise;
    for (const index of [4, 2, 1]) pending.get(imageUrls[index])?.resolve(resultFor(imageUrls[index]));
    await fallbackStarted.promise;
    pending.get(fallbackUrl)?.resolve(resultFor(fallbackUrl));
    pending.get(imageUrls[0])?.resolve(resultFor(imageUrls[0]));
    expect(JSON.stringify(await building)).toBe(baseline);
    expect(maxActive).toBe(4);
    expect(download).toHaveBeenCalledTimes(6);
    expect(pending.has("https://example.com/animation.gif")).toBe(false);
  } finally {
    download.mockRestore();
    clearImageCache();
  }
});

it.each(imageAssemblers)("$name tells the model about an image only when every download fails", async ({ build }) => {
  const uri = "https://media.discordapp.net/attachments/1/1/image.png";
  const fallbackUri = "https://cdn.discordapp.com/attachments/1/1/image.png";
  const png = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.from("fallback-image")]);
  const download = spyOn(downloads, "safeDownload");
  const assemble = async (hasFallback: boolean, fallbackLoads: boolean): Promise<string> => {
    clearImageCache();
    download.mockClear();
    download.mockImplementation(async (imageUrl) =>
      fallbackLoads && imageUrl === fallbackUri
        ? { success: true, buffer: png, contentType: "image/png" }
        : { success: false, error: "network_error" },
    );
    const image = { type: "image" as const, uri, mimeType: "image/png", ...(hasFallback && { fallbackUri }) };
    return JSON.stringify(await build([{ role: "user", parts: [{ type: "text", text: "look" }, image] }]));
  };
  try {
    expect(await assemble(false, false)).toContain(UNLOADED_IMAGE_NOTICE);
    expect(download.mock.calls.map(([imageUrl]) => imageUrl)).toEqual([uri]);

    expect(await assemble(true, false)).toContain(UNLOADED_IMAGE_NOTICE);
    expect(download.mock.calls.map(([imageUrl]) => imageUrl)).toEqual([uri, fallbackUri]);

    const recovered = await assemble(true, true);
    expect(recovered).toContain(png.toString("base64"));
    expect(recovered).not.toContain(UNLOADED_IMAGE_NOTICE);
  } finally {
    download.mockRestore();
    clearImageCache();
  }
});
