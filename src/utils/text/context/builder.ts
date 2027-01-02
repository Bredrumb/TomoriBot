import { getCachedActivePreset } from "@/utils/cache/stPresetCache";
import { personaRepository } from "@/utils/db/repositories";
import { MessageIdMap } from "@/utils/text/messageIdMap";
import { reassembleWithPreset } from "@/utils/text/presetContextBuilder";
import {
  createToolPromptMacroResolver,
  resolvePromptCapabilityValues,
  resolvePromptClock,
} from "@/utils/tools/toolPromptMacros";
import { buildContextNative } from "./nativeBuilder";
import { resolveRandomChoiceMacrosInBuildOutput } from "./templates";
import type { BuildContextParams, BuildContextResult } from "./types";

export async function buildContext(params: BuildContextParams): Promise<BuildContextResult> {
  const messageIdMap = params.messageIdMap ?? new MessageIdMap();
  const paramsWithMap = { ...params, messageIdMap };

  if (!paramsWithMap.isUserImpersonation) {
    const tomoriStateForPreset = params.snapshot?.tomoriState ?? (await personaRepository.loadState(params.guildId));
    const serverId = tomoriStateForPreset?.server_id;
    if (serverId) {
      const presetData = await getCachedActivePreset(serverId);
      if (presetData) {
        const clock = resolvePromptClock(params.tomoriConfig);
        const nativeOutput = await buildContextNative({ ...paramsWithMap, presetOwnsSystemPrompt: true }, clock);

        const lastUserMessage =
          params.simplifiedMessageHistory.filter((message) => message.authorType === "user").at(-1)?.content ?? "";
        const presetToolPromptMacroResolver = createToolPromptMacroResolver({
          clock,
          provider: tomoriStateForPreset?.llm?.llm_provider,
          capabilities: resolvePromptCapabilityValues(
            params.tomoriConfig,
            Boolean(tomoriStateForPreset?.llm?.has_tools),
          ),
          deliberateToolAllowedNames: params.deliberateToolAllowedNames,
          streamContext: params.toolStreamContext,
          stateForContext:
            tomoriStateForPreset?.server_id && tomoriStateForPreset.llm
              ? {
                  server_id: tomoriStateForPreset.server_id.toString(),
                  activePersonaHasElevenlabsVoice: false,
                  llm: tomoriStateForPreset.llm,
                  imageToolState: params.toolStreamContext?.imageToolState ?? {
                    userId: params.triggererUserId ?? null,
                  },
                  vision_llm: tomoriStateForPreset.vision_llm,
                  video_model_id: tomoriStateForPreset.config.video_model_id,
                  config: {
                    emoji_usage_enabled: params.tomoriConfig.emoji_usage_enabled,
                    sticker_usage_enabled: params.tomoriConfig.sticker_usage_enabled,
                    web_search_enabled: params.tomoriConfig.web_search_enabled,
                    self_teaching_enabled: params.tomoriConfig.self_teaching_enabled,
                    manage_message_enabled: params.tomoriConfig.manage_message_enabled,
                    imagegen_enabled: params.tomoriConfig.imagegen_enabled,
                    videogen_enabled: params.tomoriConfig.videogen_enabled,
                    voice_message_enabled: params.tomoriConfig.voice_message_enabled,
                    user_blocking_enabled: params.tomoriConfig.user_blocking_enabled,
                    user_info_updates_enabled: params.tomoriConfig.user_info_updates_enabled,
                    thread_creation_enabled: params.tomoriConfig.thread_creation_enabled,
                    conditioning_interactions_enabled: params.tomoriConfig.conditioning_interactions_enabled,
                    dice_rolling_enabled: params.tomoriConfig.dice_rolling_enabled,
                    task_management_enabled: params.tomoriConfig.task_management_enabled,
                    cross_channel_messaging_enabled: params.tomoriConfig.cross_channel_messaging_enabled,
                    danbooru_enabled: params.tomoriConfig.danbooru_enabled,
                    motion_viewer_enabled: params.tomoriConfig.motion_viewer_enabled,
                  },
                }
              : undefined,
        });

        const nativeContextItems = resolveRandomChoiceMacrosInBuildOutput({
          ...nativeOutput,
          contextItems: nativeOutput.contextItems.map((item) => ({ ...item, parts: [...item.parts] })),
        }).contextItems;
        const presetResult = await reassembleWithPreset(
          nativeOutput,
          presetData,
          {
            triggererName: params.triggererName,
            tomoriNickname: params.tomoriNickname,
            tomoriAttributes: params.tomoriAttributes,
            personaPrompt: params.personaPrompt,
            sampleDialoguesIn: params.spokenOutput === "reply" ? [] : (tomoriStateForPreset?.sample_dialogues_in ?? []),
            sampleDialoguesOut:
              params.spokenOutput === "reply" ? [] : (tomoriStateForPreset?.sample_dialogues_out ?? []),
            lastUserMessage,
            // Effective randomizer and fallback models require the resolved request model in BuildContextParams.
            model: tomoriStateForPreset?.llm?.llm_codename ?? "",
            provider: tomoriStateForPreset?.llm?.llm_provider ?? "",
            ...clock,
          },
          {
            client: params.client,
            guildId: params.guildId,
            triggererName: params.triggererName,
            triggererFormattedName: params.triggererFormattedName,
            triggererAddressTerm: params.triggererAddressTerm,
            botName: params.tomoriNickname,
            personalMemoriesEnabled: params.tomoriConfig.personal_memories_enabled ?? true,
            personaLineageId: params.personaLineageId ?? tomoriStateForPreset?.persona_lineage_id,
            toolPromptMacroResolver: presetToolPromptMacroResolver,
          },
        );
        return { ...resolveRandomChoiceMacrosInBuildOutput(presetResult), nativeContextItems, messageIdMap };
      }
    }
  }

  const nativeResult = await buildContextNative(paramsWithMap);
  return { ...resolveRandomChoiceMacrosInBuildOutput(nativeResult), messageIdMap };
}
