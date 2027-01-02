import { createGuildTextChannel } from "../../helpers/discordChannels";
import { takeEnhancedContextItem } from "@/utils/chat/pendingEnhancedContext";
import * as vision from "@/utils/provider/visionCaption";
import * as decoder from "@/utils/media/motionViewer";
import { MotionViewerTool } from "@/tools/functionCalls/motionViewerTool";
import { getAvailableToolsForContext } from "@/tools/availability";
import { describe, expect, spyOn, test } from "bun:test";
import { llmSections } from "@/db/seed/catalog/models";
import type { Client } from "discord.js";
import { MessageIdMap } from "@/utils/text/messageIdMap";
import { appendDialogueHistoryContext, DOCUMENT_HINT_TEMPLATE } from "@/utils/text/context/dialogueHistory";
import { ToolRegistry } from "@/tools/toolRegistry";
import type { Tool, ToolContext } from "@/types/tool/interfaces";
import type { LlmRow, TomoriState } from "@/types/db/schema";
import type { MediaDescriptor, StructuredContextItem } from "@/types/misc/context";
import {
  CACHEABLE_PREFIX_END,
  getCacheablePrefixBoundary,
  type PromptLayoutItem,
} from "@/utils/text/context/promptLayout";
import { resolveMediaForModel } from "@/utils/text/context/mediaResolver";
import { createLlmRow, createPersona } from "../../helpers/fixtures";

// A blind OpenRouter model, so `resolveEffectiveMediaCapabilities` takes its base-capability path
// instead of consulting the live OpenRouter catalog.
function makeLlm(overrides: Partial<LlmRow>): LlmRow {
  return createLlmRow({
    llm_provider: "openrouter",
    llm_codename: "test-model",
    sees_images: false,
    sees_videos: false,
    ...overrides,
  });
}

function makeState(overrides: { seesImages?: boolean; seesVideos?: boolean; hasVisionTool?: boolean }): TomoriState {
  return createPersona({
    llm: makeLlm({
      sees_images: overrides.seesImages ?? false,
      sees_videos: overrides.seesVideos ?? false,
    }),
    vision_llm: overrides.hasVisionTool ? makeLlm({ llm_id: 2, sees_images: true }) : undefined,
  });
}

const image = {
  kind: "image",
  uri: "https://cdn.example/image.png",
  mimeType: "image/png",
  fallbackUri: "https://fallback.example/image.png",
  mediaId: "media_1",
  source: { kind: "sender", name: "Juno" },
  imageIndex: 1,
  withinWindow: true,
  filename: "image.png",
} as const satisfies MediaDescriptor;

const video = {
  kind: "video",
  uri: "https://cdn.example/video.mp4",
  mimeType: "video/mp4",
  mediaId: "media_2",
  source: { kind: "sender", name: "Juno" },
  withinWindow: true,
  filename: "video.mp4",
  isYouTubeLink: false,
} as const satisfies MediaDescriptor;

function history(...mediaDescriptors: MediaDescriptor[]): PromptLayoutItem {
  return {
    role: "user",
    messageId: "111111111111111111",
    parts: [{ type: "text", text: "Juno: look" }],
    completionText: "Juno: look",
    mediaDescriptors,
  };
}

function mediaHint(item: StructuredContextItem): string {
  const hints = item.parts.flatMap((part) =>
    part.type === "text" && part.text.startsWith("[System:") ? [part.text] : [],
  );
  expect(hints).toHaveLength(1);
  return hints[0];
}

describe("resolveMediaForModel", () => {
  test("labels visible uploads with the original one-based index after duplicate suppression", async () => {
    const tomoriState = makeState({ seesImages: true });
    const contextItems: StructuredContextItem[] = [];
    const messageIdMap = new MessageIdMap();
    const imageAttachments = [1, 2, 3, 4].map((number) => {
      const url = `https://cdn.discordapp.com/attachments/1/${number}/image.png`;
      return { url, proxyUrl: url, mimeType: "image/png", filename: "image.png" };
    });
    const post = {
      id: "300000000000000003",
      authorId: "200000000000000012",
      authorType: "user" as const,
      authorName: "Mirri",
      content: "Draw these",
      imageAttachments,
      videoAttachments: [],
    };
    await appendDialogueHistoryContext({
      contextItems,
      messageIdMap,
      client: {} as Client,
      guildId: "100000000000000012",
      simplifiedMessageHistory: [post, { ...post, id: "300000000000000005", imageAttachments: [imageAttachments[0]] }],
      botName: "Tomori",
      tomoriState,
      tomoriConfig: tomoriState.config,
      documentHintTemplate: DOCUMENT_HINT_TEMPLATE,
      includeTimestamps: false,
      isUserImpersonation: false,
      triggererFormattedName: post.authorName,
      uncensorInputOptions: { unicodeSpacesEnabled: false, sanitizeEnabled: false },
      convertMentions: async (text) => text,
    });
    const resolved = await resolveMediaForModel(contextItems, tomoriState);
    const parts = resolved.find((item) => item.messageId === post.id)?.parts;
    const mediaId = messageIdMap.getOpaque(post.id, "media");
    expect(mediaId).toBeDefined();
    for (const index of [2, 3, 4]) {
      const position = 1 + (index - 2) * 2;
      expect(parts?.[position]).toMatchObject({
        type: "text",
        text: expect.stringContaining(`${mediaId} index ${index}`),
      });
      expect(parts?.[position + 1]).toMatchObject({ type: "image", uri: imageAttachments[index - 1].url });
    }
  });

  test("leaves the base reusable and preserves the upload and caption across model attempts", async () => {
    const base = history(image);
    const [blind] = await resolveMediaForModel([base], makeState({}));
    const [visible] = await resolveMediaForModel([base], makeState({ seesImages: true }));
    expect(blind.parts.some((part) => part.type === "image")).toBe(false);
    expect(mediaHint(blind)).toContain("/model vision");
    expect(mediaHint(visible)).not.toContain("/model vision");
    expect(visible.parts[1]).toEqual({
      type: "image",
      mediaId: image.mediaId,
      uri: image.uri,
      mimeType: image.mimeType,
      fallbackUri: image.fallbackUri,
    });
    for (const item of [blind, visible]) {
      const hint = mediaHint(item);
      expect(hint).toContain(image.source.name);
      expect(hint.match(/media_1/g)).toHaveLength(1);
      expect(item.parts.at(-1)).toEqual(base.parts[0]);
      expect(item.mediaDescriptors).toBeUndefined();
    }
    expect(base).toEqual(history(image));
  });

  test("keeps the original index and source when only a sticker survives the image limit", async () => {
    const stickerUrl = "https://cdn.discordapp.com/stickers/123456789012345678.png";
    const base = history(
      { ...image, source: { kind: "forwarded" }, omitted: "limit" },
      { ...image, imageIndex: 2, uri: stickerUrl },
    );
    const [item] = await resolveMediaForModel([base], makeState({ seesImages: true }));
    const hint = mediaHint(item);
    expect(hint).toMatch(/media_1 index 1.*Juno.*media_1 index 2/u);
    expect(hint).toContain("limit");
    expect(item.parts.filter((part) => part.type === "image").map((part) => part.uri)).toEqual([stickerUrl]);
    expect(item.parts[1]).toEqual({ type: "text", text: "[media_1 index 2]" });
  });

  test("keeps blind image guidance within the effective tool list", async () => {
    using _availability = spyOn(ToolRegistry, "getAvailableToolsWithMCP").mockResolvedValue({
      builtInTools: [{ name: "analyze_image" } as Tool],
      mcpFunctionNames: [],
      totalCount: 1,
    });
    const state = makeState({ hasVisionTool: true });
    const [enabled] = await resolveMediaForModel([history(image)], state);
    const [scoped] = await resolveMediaForModel([history(image)], state, ["web_search"]);
    expect(mediaHint(enabled)).toContain("analyze_image");
    expect(mediaHint(scoped)).not.toContain("analyze_image");
    expect(mediaHint(scoped)).toContain(image.mediaId);
  });

  test("only offers to recover old media if the model can see it", async () => {
    for (const media of [image, video]) {
      const item = history({ ...media, withinWindow: false });
      item.parts = [];
      item.completionText = "";
      for (const viewable of [true, false]) {
        const state = makeState({ seesImages: viewable, seesVideos: viewable, hasVisionTool: !viewable });
        const [result] = await resolveMediaForModel([item], state);
        expect(result.parts).toHaveLength(1);
        const hint = mediaHint(result);
        expect(hint).toContain(media.mediaId);
        expect(hint).toContain(media.source.name);
        expect(hint.includes("reply")).toBe(viewable);
        expect(hint).not.toContain("analyze_image");
      }
    }
  });

  test("keeps images and captions on Google Gemma and reserves whole videos for a capable fallback", async () => {
    const base = history(image, video);
    const models = llmSections.flatMap((section) => section.rows).filter((model) => model.provider === "google");
    for (const codename of ["gemma-4-31b-it", "gemma-4-26b-a4b-it", "gemini-3.5-flash-lite"]) {
      const model = models.find((row) => row.codename === codename);
      if (!model) throw new Error(`Missing Google model ${codename}`);
      const state = createPersona({
        llm: createLlmRow({
          llm_provider: model.provider,
          llm_codename: codename,
          sees_images: model.seesImages ?? false,
          sees_videos: model.seesVideos ?? false,
        }),
      });
      const [resolved] = await resolveMediaForModel([base], state);
      expect(resolved.parts.some((part) => part.type === "video")).toBe(codename === "gemini-3.5-flash-lite");
      expect(resolved.parts).toContainEqual(expect.objectContaining({ type: "image", uri: image.uri }));
      expect(resolved.parts.at(-1)).toEqual(base.parts[0]);
      expect(mediaHint(resolved)).toContain(video.mediaId);
    }
  });

  test("the viewer reads only the referenced motion attachment and stashes its frames for the restart", async () => {
    const viewer = new MotionViewerTool();
    const available = spyOn(ToolRegistry, "getAvailableToolsWithMCP").mockResolvedValue({
      builtInTools: [viewer],
      mcpFunctionNames: [],
      totalCount: 1,
    });
    const data = Buffer.from([255, 216, 255]).toString("base64");
    const processing = spyOn(decoder, "processMotionMedia").mockResolvedValue([
      { mimeType: "image/jpeg", data, label: "0:00.000" },
    ]);
    try {
      const state = makeState({ seesImages: true, hasVisionTool: true });
      const messageIdMap = new MessageIdMap();
      const originalId = "222222222222222222";
      const mediaId = messageIdMap.register(originalId, "media");
      const descriptor = { ...video, mediaId, uri: "https://cdn.discordapp.com/attachments/1/1/first.mp4" };
      const uri = "https://cdn.discordapp.com/attachments/1/2/second.mp4";
      const contextItems = await resolveMediaForModel(
        [
          history(descriptor, {
            ...descriptor,
            uri: "https://media.discordapp.net/attachments/1/2/second.mp4",
            fallbackUri: uri,
          }),
        ],
        state,
      );
      const context: ToolContext = {
        channel: createGuildTextChannel("1"),
        client: {} as ToolContext["client"],
        locale: "en-US",
        provider: "openrouter",
        tomoriState: state,
        contextItems,
        messageIdMap,
        suppressProgressNotices: true,
      };
      expect((await viewer.execute({ media_id: "media_999" }, context)).success).toBe(false);
      expect(processing).not.toHaveBeenCalled();
      const result = await viewer.execute({ media_id: originalId, attachment_index: 2 }, context);
      expect(processing.mock.calls[0]?.slice(0, 2)).toEqual([uri, false]);
      expect(result.success).toBe(true);
      expect(result.data).toMatchObject({ type: "context_restart_with_motion", media_id: mediaId });
      const key = (result.data as { pending_context_key: string }).pending_context_key;
      const item = takeEnhancedContextItem(key);
      expect(item?.parts.at(-1)).toMatchObject({ type: "image", uri: `data:image/jpeg;base64,${data}` });
      expect(JSON.stringify(result.data)).not.toContain(data);
    } finally {
      processing.mockRestore();
      available.mockRestore();
    }
  });

  test("a text-only turn sends the ordered samples to vision once and restarts with text only", async () => {
    const viewer = new MotionViewerTool();
    const available = spyOn(ToolRegistry, "getAvailableToolsWithMCP").mockImplementation(async (provider, state) => {
      const builtInTools = getAvailableToolsForContext([viewer], provider, state);
      return { builtInTools, mcpFunctionNames: [], totalCount: builtInTools.length };
    });
    const samples = ["0:00.000", "0:01.000"].map((label, index) => ({
      mimeType: "image/jpeg" as const,
      label,
      data: Buffer.from([255, 216, 255, index]).toString("base64"),
    }));
    const processing = spyOn(decoder, "processMotionMedia").mockResolvedValue(samples);
    const caption = spyOn(vision, "analyzeImagesWithVisionModel").mockResolvedValue({
      ok: true,
      text: "A door opens.",
    });
    try {
      const state = makeState({ hasVisionTool: true });
      const [blind] = await resolveMediaForModel([history(video)], makeState({}));
      expect(blind.motionAttachments).toBeUndefined();
      const [disabled] = await resolveMediaForModel([history(video)], state, []);
      expect(disabled.motionAttachments).toBeUndefined();
      const contextItems = await resolveMediaForModel([history(video)], state);
      expect(contextItems[0].motionAttachments?.[0]).toMatchObject({ mediaId: "media_2", index: 1 });
      const context: ToolContext = {
        channel: createGuildTextChannel("1"),
        client: {} as ToolContext["client"],
        locale: "de",
        provider: "openrouter",
        tomoriState: state,
        internalUserId: 7,
        contextItems,
        suppressProgressNotices: true,
      };
      const result = await viewer.execute({ media_id: "media_2" }, context);
      expect(caption).toHaveBeenCalledTimes(1);
      const [input] = caption.mock.calls[0];
      expect(input).toMatchObject({
        serverId: state.server_id,
        userId: 7,
        cachedVisionLlm: state.vision_llm,
        images: samples,
      });
      expect(Array.from(input.prompt.matchAll(/\d+:\d+\.\d+/g), (match) => match[0])).toEqual(
        samples.map((sample) => sample.label),
      );
      expect(result.data).toMatchObject({ type: "context_restart_with_motion" });
      const item = takeEnhancedContextItem((result.data as { pending_context_key: string }).pending_context_key);
      expect(item?.parts).toEqual([{ type: "text", text: expect.stringContaining("A door opens.") }]);
      for (const sample of samples) expect(JSON.stringify({ result, item })).not.toContain(sample.data);

      caption.mockResolvedValueOnce({ ok: false, failure: { reason: "request_failed", detail: "private detail" } });
      const failed = await viewer.execute({ media_id: "media_2" }, context);
      expect(failed.success).toBe(false);
      expect(failed.data).toBeUndefined();
      expect(JSON.stringify(failed)).not.toContain("private detail");
    } finally {
      caption.mockRestore();
      processing.mockRestore();
      available.mockRestore();
    }
  });

  test("keeps GIF identity and video attribution together with only the media the attempt supports", async () => {
    const gif = { ...image, uri: "https://cdn.example/loop.gif", mimeType: "image/gif", filename: "loop.gif" };
    const base = history(gif, { ...video, source: { kind: "reply" } });
    for (const seesVideos of [true, false]) {
      const [item] = await resolveMediaForModel([base], makeState({ seesImages: !seesVideos, seesVideos }));
      const hint = mediaHint(item);
      expect(hint).toContain("GIF");
      expect(hint).toContain(gif.mediaId);
      expect(hint).toContain(video.mediaId);
      expect(hint.includes("/model vision")).toBe(seesVideos);
      const attachments = item.parts.filter((part) => part.type !== "text");
      expect(attachments).toEqual(
        seesVideos ? [{ type: "video", uri: video.uri, mimeType: video.mimeType, isYouTubeLink: false }] : [],
      );
      expect(item.motionAttachments).toBeUndefined();
    }
  });

  test("keeps persona media and labels together on the user side without repeating the caption", async () => {
    const base = history(image, { ...image, uri: "https://cdn.example/next.png", imageIndex: 2 });
    base.role = "model";
    base[CACHEABLE_PREFIX_END] = true;
    for (const seesImages of [false, true]) {
      const items = await resolveMediaForModel([base], makeState({ seesImages }));
      expect(items.map((item) => item.role)).toEqual(seesImages ? ["model", "user"] : ["user", "model"]);
      const [notice, caption] = seesImages ? [items[1], items[0]] : items;
      expect(caption.parts).toEqual(base.parts);
      expect(caption.completionText).toBe(base.completionText);
      expect(notice.completionText).toBe("");
      expect(mediaHint(notice)).toContain(image.source.name);
      expect(getCacheablePrefixBoundary(items)).toBe(items.at(-1));
      if (seesImages) {
        expect(notice.parts[3]).toEqual({ type: "text", text: "[media_1 index 2]" });
        expect(notice.parts[4]).toMatchObject({ type: "image", uri: "https://cdn.example/next.png" });
      } else {
        expect(mediaHint(notice)).toContain("media_1 index 2");
      }
    }
  });
});
