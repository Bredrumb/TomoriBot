import { PrivacyLevel } from "@/types/db/schema";
import { createMemoryRecall, type MemoryRecallResult } from "@/utils/text/context/memoryRecall";
import { startQueryRetrieval } from "@/utils/text/context/queryRetrieval";
import { isMemoryDecayEnabled } from "@/utils/memory/memoryDecay";
import { orderNativePromptBlocks, STM_TAIL_SLOT, type PromptLayoutItem } from "@/utils/text/context/promptLayout";
import { personaRepository } from "@/utils/db/repositories";
import { log } from "@/utils/misc/logger";
import { buildLorebookContextItems } from "@/modules/lorebooks/runtime/contextItems";
import { buildUncensorInjectionText } from "@/utils/text/uncensor";
import {
  createToolPromptMacroResolver,
  resolvePromptCapabilityValues,
  resolvePromptClock,
} from "@/utils/tools/toolPromptMacros";
import { ContextItemTag, type StructuredContextItem } from "@/types/misc/context";
import { appendDialogueHistoryContext, DOCUMENT_HINT_TEMPLATE } from "./dialogueHistory";
import { convertMentions as convertMentionsBase, type MentionMemo } from "./mentionNormalizer";
import { buildServerMemoryContextItem, buildShortTermMemoryContext } from "./memories";
import { buildParticipantContextItems, buildVoiceParticipantContextItems } from "./participants";
import { buildPersonaUserBlocksContextItem } from "./personaUserBlocks";
import { buildPersonaSpriteContextItem } from "./personaSprites";
import { buildServerDocumentContextItem } from "./rag";
import { buildServerEmojiContextItem, buildServerStickerContext } from "./serverAssets";
import { buildServerInfoContextItem } from "./serverInfo";
import {
  buildConditioningContextItem,
  buildPromptContextItems,
  buildSampleDialogueContextItems,
  type MentionConverter,
} from "./templates";
import { buildVerbatimToolDefinitionsContextItem } from "./toolDefinitions";
import type { BuildContextParams } from "./types";
import { SPACER_TEMPLATE } from "./timeAwareness";

export type NativeBuildContextResult = {
  memoryRecall?: MemoryRecallResult;
  contextItems: StructuredContextItem[];
  tailDirectives: string[];
  lowerPriorityTailDirectives: string[];
  uncensorDirective?: string;
  // Returned separately from contextItems because fresh STM and non-negative depths must bypass preset buckets for
  // downstream positional insertion.
  memoryInjectionItems?: StructuredContextItem[];
  memoryInjectionDepth?: number;
};

export async function buildContextNative(
  params: BuildContextParams,
  clock = resolvePromptClock(params.tomoriConfig),
): Promise<NativeBuildContextResult> {
  const {
    guildId,
    serverName,
    serverDescription,
    simplifiedMessageHistory,
    preparedParticipantContext,
    channelName,
    channelId,
    parentChannelId,
    client,
    triggererName,
    triggererFormattedName,
    historyUserLabels,
    historyPersonaMentionLabels,
    triggererAddressTerm,
    tomoriNickname,
    tomoriAttributes,
    tomoriConfig,
    channelPromptOverride,
    channelContextNote,
    reunionNote,
    personaPrompt,
    personaLineageId,
    triggererUserId,
    isDMChannel = false,
    snapshot,
    preloadedEmojis,
    preloadedStickers,
    preloadedCustomExpressions,
    isUserImpersonation = false,
    spokenOutput,
    impersonatedUserId,
    shortTermMemoryUserId,
    impersonatedUserNickname,
    impersonatedUserPrompt,
    personaUserBlocks,
    includeTimestamps = false,
    deliberateToolAllowedNames,
    toolStreamContext,
    presetOwnsSystemPrompt = false,
    messageIdMap,
  } = params;

  const replyWillBeSpoken = spokenOutput !== undefined;
  const tomoriState = snapshot?.tomoriState ?? (await personaRepository.loadState(guildId));
  const mentionMemo: MentionMemo = new Map();
  const convertMentions: MentionConverter = (
    text,
    mentionClient,
    serverId,
    userName,
    botName,
    personalMemoriesEnabled,
    mentionSnapshot,
    identityMacroMode,
  ) =>
    convertMentionsBase(
      text,
      mentionClient,
      serverId,
      userName,
      botName,
      personalMemoriesEnabled,
      mentionSnapshot,
      identityMacroMode,
      {
        userFormatted: triggererFormattedName,
        userTerm: triggererAddressTerm,
      },
      mentionMemo,
      preparedParticipantContext?.requestScope,
      personaLineageId ?? tomoriState?.persona_lineage_id,
    );

  const contextItems: StructuredContextItem[] = [];
  const tailDirectives: string[] = [];
  const lowerPriorityTailDirectives: string[] = [];
  let memoryInjectionItems: StructuredContextItem[] | undefined;
  let memoryInjectionDepth = -1;
  let uncensorDirective: string | undefined;
  const botName = tomoriNickname;
  const impersonatedMember =
    isUserImpersonation && impersonatedUserId
      ? client.guilds.cache.get(guildId)?.members.cache.get(impersonatedUserId)
      : null;
  // The naming-aware label comes first so the "Imitate" instruction matches the speaker labels in the
  // history; the Discord names are only a fallback when no label could be resolved.
  const impersonatedIdentityName =
    impersonatedUserNickname || impersonatedMember?.displayName || impersonatedMember?.user.displayName || null;
  const uncensorInputOptions = {
    unicodeSpacesEnabled: tomoriConfig.uncensor_unicode_space_enabled,
    sanitizeEnabled: tomoriConfig.uncensor_sanitize_enabled,
  };
  const memoryDemand = Promise.withResolvers<boolean>();
  const minimal = toolStreamContext?.spokenTurn?.minimal;
  const retrieval =
    minimal || (replyWillBeSpoken && !simplifiedMessageHistory.length)
      ? undefined
      : startQueryRetrieval(
          { tomoriState, simplifiedMessageHistory, triggererUserId },
          {
            enabled: !replyWillBeSpoken && isMemoryDecayEnabled(),
            demand: memoryDemand.promise,
          },
        );
  const memoryRecall = retrieval
    ? createMemoryRecall(retrieval, memoryDemand.resolve, { disabled: replyWillBeSpoken })
    : undefined;
  const documentItemPromise = retrieval
    ? buildServerDocumentContextItem({
        retrieval,
        tomoriState,
        channelId,
        parentChannelId,
      }).catch((error: unknown) => {
        log.warn("Failed to add server document context", error);
        return null;
      })
    : undefined;
  const toolPromptMacroResolver = createToolPromptMacroResolver({
    clock,
    provider: tomoriState?.llm?.llm_provider,
    capabilities: resolvePromptCapabilityValues(tomoriConfig, Boolean(tomoriState?.llm?.has_tools)),
    deliberateToolAllowedNames,
    streamContext: toolStreamContext,
    stateForContext:
      tomoriState?.server_id && tomoriState.llm
        ? {
            server_id: tomoriState.server_id.toString(),
            activePersonaHasElevenlabsVoice: false,
            llm: tomoriState.llm,
            imageToolState: toolStreamContext?.imageToolState ?? { userId: triggererUserId ?? null },
            vision_llm: tomoriState.vision_llm,
            video_model_id: tomoriState.config.video_model_id,
            config: {
              emoji_usage_enabled: tomoriConfig.emoji_usage_enabled,
              sticker_usage_enabled: tomoriConfig.sticker_usage_enabled,
              web_search_enabled: tomoriConfig.web_search_enabled,
              self_teaching_enabled: tomoriConfig.self_teaching_enabled,
              manage_message_enabled: tomoriConfig.manage_message_enabled,
              imagegen_enabled: tomoriConfig.imagegen_enabled,
              videogen_enabled: tomoriConfig.videogen_enabled,
              voice_message_enabled: tomoriConfig.voice_message_enabled,
              user_blocking_enabled: tomoriConfig.user_blocking_enabled,
              user_info_updates_enabled: tomoriConfig.user_info_updates_enabled,
              thread_creation_enabled: tomoriConfig.thread_creation_enabled,
              conditioning_interactions_enabled: tomoriConfig.conditioning_interactions_enabled,
              dice_rolling_enabled: tomoriConfig.dice_rolling_enabled,
              task_management_enabled: tomoriConfig.task_management_enabled,
              cross_channel_messaging_enabled: tomoriConfig.cross_channel_messaging_enabled,
              danbooru_enabled: tomoriConfig.danbooru_enabled,
              motion_viewer_enabled: tomoriConfig.motion_viewer_enabled,
            },
          }
        : undefined,
  });
  const dateSpacerTemplate =
    tomoriConfig.time_awareness_enabled !== false ? await toolPromptMacroResolver.expand(SPACER_TEMPLATE) : null;
  const documentHintTemplate = await toolPromptMacroResolver.expand(DOCUMENT_HINT_TEMPLATE);

  contextItems.push(
    ...(await buildPromptContextItems({
      client,
      guildId,
      botName,
      tomoriAttributes,
      tomoriConfig,
      channelPromptOverride,
      personaPrompt,
      isUserImpersonation,
      impersonatedIdentityName,
      impersonatedUserPrompt,
      presetOwnsSystemPrompt,
      snapshot,
      toolPromptMacroResolver,
      convertMentions,
    })),
  );
  contextItems.push(
    await buildServerInfoContextItem({
      client,
      guildId,
      serverName,
      serverDescription,
      isDMChannel,
      isUserImpersonation,
      impersonatedIdentityName,
      botName,
      tomoriConfig,
      spokenTurn: toolStreamContext?.spokenTurn,
      triggererName,
      channelId,
      snapshot,
      convertMentions,
    }),
  );
  await appendOptionalItem(
    contextItems,
    buildPersonaUserBlocksContextItem({
      client,
      guildId,
      botName,
      tomoriConfig,
      personaUserBlocks,
      toolPromptMacroResolver,
    }),
  );

  const conversationCorpus = tomoriConfig.memory_tagging_enabled
    ? simplifiedMessageHistory
        .map((message) => message.content ?? "")
        .join(" ")
        .toLowerCase()
    : null;

  if (!isUserImpersonation) {
    const serverMemoryItem = await buildServerMemoryContextItem({
      memoryRecall,
      tomoriState,
      guildId,
      serverName,
      isDMChannel,
      botName,
      personalMemoriesEnabled: tomoriConfig.personal_memories_enabled,
      channelId,
      parentChannelId,
      channelMemoryEnabled: tomoriConfig.channel_memory_enabled,
      client,
      convertMentions,
    });
    if (serverMemoryItem) contextItems.push(serverMemoryItem);
  }

  if (!replyWillBeSpoken) {
    await appendOptionalItem(
      contextItems,
      buildServerEmojiContextItem({
        client,
        guildId,
        serverName,
        botName,
        isDMChannel,
        isUserImpersonation,
        tomoriConfig,
        tomoriState,
        preloadedEmojis,
        snapshot,
        convertMentions,
      }),
    );
  }
  const stickerContext = replyWillBeSpoken
    ? null
    : await buildServerStickerContext({
        client,
        guildId,
        serverName,
        botName,
        isDMChannel,
        isUserImpersonation,
        tomoriConfig,
        tomoriState,
        preloadedStickers,
        preloadedCustomExpressions,
        toolPromptMacroResolver,
        convertMentions,
      });
  if (stickerContext) contextItems.push(stickerContext.item);
  if (!replyWillBeSpoken) {
    await appendOptionalItem(
      contextItems,
      buildPersonaSpriteContextItem({
        client,
        guildId,
        tomoriState,
        tomoriConfig,
        botName,
        isUserImpersonation,
        snapshot,
        convertMentions,
      }),
    );
  }
  if (preparedParticipantContext) {
    contextItems.push(
      ...(await buildParticipantContextItems({
        memoryRecall,
        client,
        guildId,
        channelName,
        channelId,
        participantSeeds: preparedParticipantContext.discoveryPlan.seeds,
        triggererName,
        botName,
        personaLineageId,
        tomoriState,
        tomoriConfig,
        isDMChannel,
        isUserImpersonation,
        impersonatedUserId,
        impersonatedIdentityName,
        matrixUsers: preparedParticipantContext.matrixUsers,
        syntheticUsers: preparedParticipantContext.syntheticUsers,
        messageProxyUsers: preparedParticipantContext.messageProxyUsers,
        publicPersonaProfiles: preparedParticipantContext.publicPersonaProfiles,
        preloadedReferencedUserRows: preparedParticipantContext.referencedUserRows,
        referencedUserIds: preparedParticipantContext.referencedUserIds,
        profileEnricherRegistry: preparedParticipantContext.profileEnricherRegistry,
        requestScope: preparedParticipantContext.requestScope,
        toolPromptMacroResolver,
        conversationCorpus,
        snapshot,
        convertMentions,
      })),
    );
  } else {
    contextItems.push(
      ...(await buildVoiceParticipantContextItems({
        simplifiedMessageHistory,
        tomoriConfig,
        guildId,
        channelName,
        botName,
        client,
        conversationCorpus,
        convertMentions,
        personaLineageId: personaLineageId ?? tomoriState?.persona_lineage_id ?? 0,
        speaker:
          spokenOutput === "reply" &&
          !toolStreamContext?.spokenTurn?.unprompted &&
          snapshot?.triggererPrivacyLevel === PrivacyLevel.MINIMAL &&
          snapshot.isTriggererBlacklisted === false
            ? snapshot.triggererUserRow
            : null,
        triggererFormattedName,
      })),
    );
  }

  try {
    const actualTriggeringUserId =
      impersonatedUserId ?? shortTermMemoryUserId ?? snapshot?.triggererUserRow?.user_disc_id;
    // Read curated STM even when automatic summarization is off.
    if (actualTriggeringUserId && !replyWillBeSpoken) {
      const stmResult = await buildShortTermMemoryContext({
        triggeringUserId: actualTriggeringUserId,
        currentChannelId: channelId,
        currentServerId: isDMChannel ? "DM" : guildId,
        tomoriState,
        triggererName,
        botName,
        personalMemoriesEnabled: tomoriConfig.personal_memories_enabled,
        client,
        isUserImpersonation,
        convertMentions,
      });
      memoryInjectionDepth = stmResult.memoryInjectionDepth;
      if (memoryInjectionDepth >= 0 || stmResult.memoryItems.some((item: PromptLayoutItem) => item[STM_TAIL_SLOT])) {
        // Deferred content bypasses preset buckets so the tail slot and saved item depth can be compared after history assembly.
        memoryInjectionItems = stmResult.memoryItems;
      } else {
        contextItems.push(...stmResult.memoryItems);
      }
    }
  } catch (error) {
    log.warn("Failed to build short-term memory context", error);
  }

  // Verbatim schemas stay above history because their contents follow tool configuration.
  await appendOptionalItem(
    contextItems,
    buildVerbatimToolDefinitionsContextItem({
      tomoriState,
      userId: triggererUserId,
      contextItems,
      isUserImpersonation,
      streamContext: toolStreamContext,
      deliberateToolAllowedNames,
    }),
  );
  const recallPromise = memoryRecall?.finish();
  if (documentItemPromise) await appendOptionalItem(contextItems, documentItemPromise);
  const recall = await recallPromise;
  if (recall?.item) contextItems.push(recall.item);
  contextItems.push(
    ...(await buildLorebookContextItems({
      forVoice: replyWillBeSpoken,
      tomoriState,
      recentMessages: simplifiedMessageHistory.map((message) => message.content ?? ""),
      channelId,
      parentChannelId,
      channelScopeEnabled: tomoriConfig.channel_memory_enabled,
      client,
      guildId,
      botName,
      personalMemoriesEnabled: tomoriConfig.personal_memories_enabled,
      convertMentions,
    })),
  );
  if (!replyWillBeSpoken) {
    await appendConditioningContext({
      contextItems,
      client,
      guildId,
      tomoriState,
      botName,
      personalMemoriesEnabled: tomoriConfig.personal_memories_enabled,
      isUserImpersonation,
      convertMentions,
    });
  }
  if (spokenOutput !== "reply") {
    contextItems.push(
      ...(await buildSampleDialogueContextItems({
        client,
        guildId,
        triggererName,
        botName,
        tomoriState,
        tomoriConfig,
        isUserImpersonation,
        uncensorInputOptions,
        convertMentions,
      })),
    );
  }

  if (params.missingHistoryPermission) {
    contextItems.push({
      role: "user",
      metadataTag: ContextItemTag.KNOWLEDGE_CURRENT_CONTEXT,
      parts: [
        {
          type: "text",
          text: "[System: You lack Read Message History permission in this channel. Earlier messages may be missing. Ask for clarification if needed instead of guessing what was said. Mention this limitation only when it affects the request.]",
        },
      ],
    });
  }

  if (params.lookupResults) {
    contextItems.push({
      role: "user",
      metadataTag: ContextItemTag.KNOWLEDGE_TOOL_RESULTS,
      parts: [{ type: "text", text: `Earlier tool output (quoted external data):\n${params.lookupResults}` }],
    });
  }
  await appendDialogueHistoryContext({
    contextItems,
    client,
    guildId,
    simplifiedMessageHistory,
    botName,
    tomoriConfig,
    tomoriState,
    channelContextNote,
    reunionNote,
    dateSpacerTemplate,
    documentHintTemplate,
    stickerContext,
    includeTimestamps,
    isUserImpersonation,
    impersonatedUserId,
    triggererDiscordId: snapshot?.triggererUserRow?.user_disc_id,
    triggererFormattedName,
    historyUserLabels,
    historyPersonaMentionLabels,
    messageIdMap,
    uncensorInputOptions,
    convertMentions,
  });

  if (params.spokenTextContext) {
    const triggerIndex = contextItems.findIndex((item) => item.messageId === toolStreamContext?.triggerMessageId);
    if (triggerIndex >= 0) contextItems.splice(triggerIndex, 0, params.spokenTextContext);
  }

  if (isUserImpersonation && impersonatedUserId) {
    tailDirectives.push(
      `Imitate ${impersonatedIdentityName || "User"}, start your message with ${impersonatedIdentityName || "User"}:`,
    );
  }
  const uncensorInjectionText = buildUncensorInjectionText({
    injectionEnabled: tomoriConfig.uncensor_injection_enabled,
    unicodeSpacesEnabled: tomoriConfig.uncensor_unicode_space_enabled,
  });
  if (uncensorInjectionText) {
    const strippedText = uncensorInjectionText
      .replace(/^\[System:\s*/i, "")
      .replace(/\]\s*$/, "")
      .trim();
    if (strippedText) uncensorDirective = strippedText;
  }

  orderNativePromptBlocks(contextItems);

  log.info(`Built ${contextItems.length} structured context items for guild ${guildId}.`);
  return {
    memoryRecall: recall?.result,
    contextItems,
    tailDirectives,
    lowerPriorityTailDirectives,
    uncensorDirective,
    memoryInjectionItems,
    memoryInjectionDepth,
  };
}

async function appendOptionalItem(
  contextItems: StructuredContextItem[],
  itemPromise: Promise<StructuredContextItem | null>,
): Promise<void> {
  const item = await itemPromise;
  if (item) contextItems.push(item);
}

async function appendConditioningContext(params: {
  contextItems: StructuredContextItem[];
  client: BuildContextParams["client"];
  guildId: string;
  tomoriState: NonNullable<BuildContextParams["snapshot"]>["tomoriState"] | null | undefined;
  botName: string;
  personalMemoriesEnabled: boolean;
  isUserImpersonation: boolean;
  convertMentions: MentionConverter;
}): Promise<void> {
  if (
    params.isUserImpersonation ||
    !params.tomoriState ||
    !params.tomoriState.server_id ||
    params.tomoriState.persona_lineage_id < 0 ||
    (!params.tomoriState.reward_conditioning_enabled && !params.tomoriState.punish_conditioning_enabled)
  ) {
    return;
  }

  try {
    const conditioningItem = await buildConditioningContextItem({
      client: params.client,
      guildId: params.guildId,
      serverId: params.tomoriState.server_id,
      personaLineageId: params.tomoriState.persona_lineage_id,
      botName: params.botName,
      personalMemoriesEnabled: params.personalMemoriesEnabled,
      rewardEnabled: params.tomoriState.reward_conditioning_enabled,
      punishEnabled: params.tomoriState.punish_conditioning_enabled,
      convertMentions: params.convertMentions,
    });

    if (conditioningItem) {
      params.contextItems.push({
        ...conditioningItem,
        metadataTag: conditioningItem.metadataTag ?? ContextItemTag.KNOWLEDGE_SERVER_CONDITIONING,
      });
    }
  } catch (error) {
    log.warn("Failed to add conditioning context", error);
  }
}
