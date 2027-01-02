import { expect, spyOn, test } from "bun:test";
import { Collection, type Client, type Message } from "discord.js";
import { AnalyzeImageTool } from "@/tools/functionCalls/analyzeImageTool";
import type { ToolContext } from "@/types/tool/interfaces";
import * as visionCaption from "@/utils/provider/visionCaption";
import * as downloads from "@/utils/security/safeDownload";
import { createLlmRow, createPersona } from "../../helpers/fixtures";

test("sends the vision model the detected image type instead of the type guessed for an embed", async () => {
  const messageId = "300000000000000003";
  const png = Buffer.from("89504e470d0a1a0a", "hex");
  const message = {
    attachments: new Collection(),
    stickers: new Collection(),
    messageSnapshots: new Collection(),
    embeds: [{ url: "https://example.com/view/cat", thumbnail: { url: "https://example.com/cat" } }],
    content: "",
    components: [],
    reference: null,
  } as unknown as Message;
  const context: ToolContext = {
    channel: { id: "channel", messages: { fetch: async () => message } } as unknown as ToolContext["channel"],
    client: {} as Client,
    provider: "openrouter",
    locale: "en-US",
    suppressProgressNotices: true,
    tomoriState: createPersona({ vision_llm: createLlmRow({ llm_provider: "openrouter" }) }),
  };
  const download = spyOn(downloads, "safeDownload").mockResolvedValue({ success: true, buffer: png });
  const analyze = spyOn(visionCaption, "analyzeImagesWithVisionModel").mockResolvedValue({ ok: true, text: "a cat" });
  try {
    const result = await new AnalyzeImageTool().execute({ media_id: messageId }, context);

    expect(result.success).toBe(true);
    expect(analyze.mock.calls.flatMap(([input]) => input.images)).toEqual([
      { mimeType: "image/png", data: png.toString("base64") },
    ]);
  } finally {
    analyze.mockRestore();
    download.mockRestore();
  }
});
