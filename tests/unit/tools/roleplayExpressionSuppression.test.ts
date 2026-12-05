import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, spyOn } from "bun:test";
import type { Client, TextChannel } from "discord.js";
import { ReviewCapabilitiesTool } from "@/tools/functionCalls/reviewCapabilities";
import { StickerTool } from "@/tools/functionCalls/stickerTool";
import { ToolRegistry } from "@/tools/toolRegistry";
import type { ToolContext } from "@/types/tool/interfaces";
import * as stateCache from "@/utils/cache/tomoriStateCache";
import * as dbClient from "@/utils/db/client";
import { getGuildMcpManager } from "@/utils/mcp/guildMcpManager";
import * as speechEndpointResolver from "@/utils/provider/speechEndpointResolver";
import * as crypto from "@/utils/security/crypto";
import { initializeLocalizer } from "@/utils/text/localizer";
import { createGuildTextChannel } from "../../helpers/discordChannels";
import { createPersona } from "../../helpers/fixtures";
import { stubLogMembers } from "../../helpers/mockSurface";

stubLogMembers({ warn: () => {}, info: () => {}, success: () => {} });

const ROLEPLAY_CHANNEL_ID = "roleplay-channel";
const STICKER_TOOL = "select_sticker_for_response";

const roleplayChannel = createGuildTextChannel(ROLEPLAY_CHANNEL_ID);
const roleplayThread = {
  ...createGuildTextChannel("roleplay-thread"),
  isThread: () => true,
  parentId: ROLEPLAY_CHANNEL_ID,
} as unknown as TextChannel;
const normalChannel = createGuildTextChannel("normal-channel");

describe("roleplay channel expression suppression at tool execution", () => {
  const routing = spyOn(getGuildMcpManager(), "getGuildMCPRouting");
  const slots = spyOn(dbClient, "sql").mockImplementation((async () => []) as unknown as typeof dbClient.sql);
  const speech = spyOn(speechEndpointResolver, "resolveSpeechTargets").mockResolvedValue({ design: null, clone: null });
  const optKey = spyOn(crypto, "hasOptApiKey").mockResolvedValue(false);
  const liveState = spyOn(stateCache, "getCachedTomoriState");
  const sticker = new StickerTool();
  const stickerEffect = spyOn(sticker, "execute").mockResolvedValue({ success: true });

  beforeAll(initializeLocalizer);
  beforeEach(() => {
    ToolRegistry.clearRegistry();
    ToolRegistry.registerTool(sticker);
    ToolRegistry.registerTool(new ReviewCapabilitiesTool());
    routing.mockResolvedValue({ routes: new Map(), replaced: new Set() });
    stickerEffect.mockClear();
  });
  afterEach(() => {
    ToolRegistry.clearRegistry();
  });
  afterAll(() => {
    for (const spy of [routing, slots, speech, optKey, liveState, stickerEffect]) spy.mockRestore();
  });

  function contextFor(channel: TextChannel, isRoleplay: boolean): ToolContext {
    const config = { emoji_usage_enabled: true, sticker_usage_enabled: true, rp_channel_ids: [ROLEPLAY_CHANNEL_ID] };
    liveState.mockResolvedValue(createPersona({ config }));
    return {
      channel,
      client: { user: { id: "bot" } } as unknown as Client,
      guildId: "fixture-guild",
      locale: "en-US",
      provider: "google",
      tomoriState: createPersona({
        config: isRoleplay ? { ...config, emoji_usage_enabled: false, sticker_usage_enabled: false } : config,
      }),
    };
  }

  async function reviewedToolNames(context: ToolContext): Promise<string[]> {
    const result = await ToolRegistry.executeTool("review_capabilities", { capability_type: "chat" }, context);
    expect(result.success).toBe(true);
    return (result.data as { built_in_tools: string[] }).built_in_tools;
  }

  it("lists and dispatches the sticker tool in a normal channel", async () => {
    const context = contextFor(normalChannel, false);
    expect(await reviewedToolNames(context)).toContain(STICKER_TOOL);
    expect((await ToolRegistry.executeTool(STICKER_TOOL, { sticker_name: "wave" }, context)).success).toBe(true);
    expect(stickerEffect).toHaveBeenCalledTimes(1);
  });

  it("keeps the sticker tool out of review_capabilities and dispatch in a roleplay channel or its thread", async () => {
    for (const channel of [roleplayChannel, roleplayThread]) {
      const context = contextFor(channel, true);
      expect(await reviewedToolNames(context)).not.toContain(STICKER_TOOL);
      expect((await ToolRegistry.executeTool(STICKER_TOOL, { sticker_name: "wave" }, context)).success).toBe(false);
    }
    expect(stickerEffect).not.toHaveBeenCalled();
  });
});
