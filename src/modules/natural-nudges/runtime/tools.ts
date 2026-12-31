import { buildPersonaVoiceToolState } from "@/tools/personaVoiceState";
import type { GuildTextBasedChannel } from "discord.js";
import type { TomoriState } from "@/types/db/schema";
import { getAvailableToolsWithMCP, type ToolStateForContext } from "@/tools/toolRegistry";
import { isBuiltInSearchSetUp } from "@/tools/webSearch/capabilities";
import { log } from "@/utils/misc/logger";
import { normalizeProviderName } from "@/utils/provider/providerInfoRegistry";
import { resolveServerTextModel } from "@/utils/provider/textModelSelection";
import { resolveToolsEnabled } from "@/utils/tools/toolUseGate";
import { getAvailableToolSelectors } from "@/utils/tools/toolActions";
import { createToolPromptMacroResolverForState } from "@/utils/tools/toolPromptMacros";

export async function loadAvailableToolNames(persona: TomoriState): Promise<Set<string>> {
  if (!resolveToolsEnabled(persona, persona.llm.has_tools)) return new Set();
  const state: ToolStateForContext = {
    server_id: persona.server_id.toString(),
    ...buildPersonaVoiceToolState(persona),
    vision_llm: persona.vision_llm,
    video_model_id: persona.config.video_model_id,
    llm: {
      llm_codename: persona.llm.llm_codename,
      has_tools: persona.llm.has_tools,
      sees_images: persona.llm.sees_images,
      sees_videos: persona.llm.sees_videos,
      sees_youtube: persona.llm.sees_youtube,
      supports_structoutput: persona.llm.supports_structoutput,
    },
    config: {
      emoji_usage_enabled: persona.config.emoji_usage_enabled,
      sticker_usage_enabled: persona.config.sticker_usage_enabled,
      web_search_enabled: persona.config.web_search_enabled,
      self_teaching_enabled: persona.config.self_teaching_enabled,
      manage_message_enabled: persona.config.manage_message_enabled,
      imagegen_enabled: persona.config.imagegen_enabled,
      videogen_enabled: persona.config.videogen_enabled,
      voice_message_enabled: persona.config.voice_message_enabled,
      user_blocking_enabled: persona.config.user_blocking_enabled,
      user_info_updates_enabled: persona.config.user_info_updates_enabled,
      thread_creation_enabled: persona.config.thread_creation_enabled,
      conditioning_interactions_enabled: persona.config.conditioning_interactions_enabled,
      dice_rolling_enabled: persona.config.dice_rolling_enabled,
      task_management_enabled: persona.config.task_management_enabled,
      cross_channel_messaging_enabled: persona.config.cross_channel_messaging_enabled,
      danbooru_enabled: persona.config.danbooru_enabled,
      motion_viewer_enabled: persona.config.motion_viewer_enabled,
    },
  };
  try {
    const provider = normalizeProviderName(persona.llm.llm_provider);
    const { builtInTools, mcpFunctionNames, mcpToolFamilies = {} } = await getAvailableToolsWithMCP(provider, state);
    const names = new Set(builtInTools.flatMap(getAvailableToolSelectors));
    if (mcpFunctionNames.some((name) => mcpToolFamilies[name] === "web_search")) names.add("web_search");
    else if (!(await isBuiltInSearchSetUp(persona.server_id, provider))) names.delete("web_search");
    return names;
  } catch (error) {
    log.warn("Natural Nudges: could not resolve tool availability", error, { personaId: persona.persona_id });
    return new Set();
  }
}

// Nudge turns run on the channel's text model, so tool prerequisites must be checked against that resolved model
// rather than the server default.
export async function loadChannelAvailableToolNames(
  persona: TomoriState,
  channel: GuildTextBasedChannel,
): Promise<Set<string>> {
  return loadAvailableToolNames({ ...persona, llm: await resolveServerTextModel(persona, channel, false) });
}

// A search MCP replaces `web_search` with its own tools, so the prompt has to name one of those instead.
export async function nameToolsForPrompt(
  tools: readonly string[],
  persona: TomoriState,
  channel: GuildTextBasedChannel,
): Promise<string[]> {
  const names = tools.map((tool) => `\`${tool}\``);
  const search = tools.indexOf("web_search");
  if (search === -1) return names;
  const llm = await resolveServerTextModel(persona, channel, false);
  names[search] = await createToolPromptMacroResolverForState({ ...persona, llm }).expand("{web_search_tool}");
  return names;
}
