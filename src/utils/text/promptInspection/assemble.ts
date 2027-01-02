import { buildPersonaVoiceToolState } from "@/tools/personaVoiceState";
import { getCachedOpenRouterModelCapabilities } from "@/utils/provider/openrouterModelCapabilities";
import { isSelfTriggerMessage } from "@/utils/chat/triggerProcessor";
import { applyPromptLayoutInserts } from "@/utils/text/context/promptLayout";
import { applyAssistantPrefill, resolveTurnAssistantPrefill } from "@/utils/chat/assistantPrefill";
import { appendTailDirectives } from "@/utils/chat/contextAnnotations";
import {
  prepareTextHistory,
  simplifyPreparedTextHistory,
  buildHistoryNamingProjection,
} from "@/utils/chat/historySimplifier";
import { readReunionNote } from "@/utils/chat/reunionPresence";
import { MessageIdMap } from "@/utils/text/messageIdMap";
import { botLacksMessageHistory } from "@/utils/discord/channelReadAccess";
import { resolvePreferredDiscordDisplayName } from "@/utils/discord/displayName";
import { resolveEffectivePersona, resolvePromptPersona } from "@/utils/provider/textModelSelection";
import { attachPersonaMentionMapToContextItems, buildPersonaMentionCatalog } from "@/utils/text/personaMentionHandles";
import { NovelAIPreparationError } from "@/providers/novelai/preparationError";
import { prepareNovelAIRequest, type PreparedNovelAIRequest } from "@/providers/novelai/promptFitting";
import type { Client, Guild, TextBasedChannel, User } from "discord.js";
import { peekTextLookupResults } from "@/utils/chat/recentLookupResults";
import { PrivacyLevel, type TomoriState, type UserRow } from "@/types/db/schema";
import type { StructuredContextItem } from "@/types/misc/context";
import type { MCPCapableToolAdapter, StreamingContext } from "@/types/tool/interfaces";
import { getAnthropicToolAdapter } from "@/providers/anthropic/anthropicToolAdapter";
import { getCustomToolAdapter } from "@/providers/custom/customToolAdapter";
import { getDeepseekToolAdapter } from "@/providers/deepseek/deepseekToolAdapter";
import { getGoogleToolAdapter } from "@/providers/google/googleToolAdapter";
import { getNvidiaToolAdapter } from "@/providers/nvidia/nvidiaToolAdapter";
import { getOpenrouterToolAdapter } from "@/providers/openrouter/openrouterToolAdapter";
import { getVertexToolAdapter } from "@/providers/vertex/vertexToolAdapter";
import { getVertexexpressToolAdapter } from "@/providers/vertexexpress/vertexexpressToolAdapter";
import { getZaiToolAdapter } from "@/providers/zai/zaiToolAdapter";
import { getZaicodingToolAdapter } from "@/providers/zaicoding/zaicodingToolAdapter";
import { type ToolStateForContext, getAvailableToolsWithMCP } from "@/tools/toolRegistry";
import { applyStreamContextAvailability } from "@/tools/availability";
import { getToolSpriteRoster } from "@/tools/spriteSelection";
import { getCachedChannelContextNote } from "@/utils/cache/channelContextNoteCache";
import { getCachedChannelPrompt } from "@/utils/cache/channelPromptCache";
import { getCachedActivePreset } from "@/utils/cache/stPresetCache";
import { getCachedBlacklistStatus } from "@/utils/cache/userCache";
import { llmProviderRepo, userNamingRepository } from "@/utils/db/repositories";
import { userPersonaNamingPairKey } from "@/utils/db/repositories/UserNamingRepository";
import { normalizeMessageFetchLimit } from "@/utils/discord/messageFetchLimit";
import { log } from "@/utils/misc/logger";
import { resolveSelectedPersona } from "@/utils/persona/personaOptionValue";
import { decryptApiKey } from "@/utils/security/crypto";
import { type ContextBudget, resolveContextBudget } from "@/utils/provider/contextBudget";
import { resolveCapabilityCredentials } from "@/utils/provider/credentialResolver";
import {
  getStaticProviderInfo,
  normalizeProviderName,
  providerUsesApiFamily,
} from "@/utils/provider/providerInfoRegistry";
import { withSavedProviderConfig } from "@/utils/provider/savedProviderConfig";
import { buildContext } from "@/utils/text/contextBuilder";
import { type ContextTruncationReport, truncateDialogueHistory } from "@/utils/text/contextTruncator";
import { resolveMediaForModel } from "@/utils/text/context/mediaResolver";
import {
  createParticipantRequestScope,
  fetchParticipantMember,
  prepareParticipantContext,
} from "@/utils/text/participants/preparation";
import { resolveEffectiveUserNaming } from "@/utils/text/userNaming";
import {
  applyDeliberateToolAllowlist,
  resolveDeliberateToolMode,
  resolveDeliberateToolScope,
} from "@/utils/tools/deliberateToolMode";
import { resolveToolsEnabled } from "@/utils/tools/toolUseGate";
import { getMcpToolSchemaFraction } from "@/utils/text/tokenEstimate";

function selectToolAdapter(providerName: string): MCPCapableToolAdapter {
  const adapterFactories: Record<string, () => MCPCapableToolAdapter> = {
    google: getGoogleToolAdapter,
    vertex: getVertexToolAdapter,
    vertexexpress: getVertexexpressToolAdapter,
    anthropic: getAnthropicToolAdapter,
    openrouter: getOpenrouterToolAdapter,
    deepseek: getDeepseekToolAdapter,
    zai: getZaiToolAdapter,
    zaicoding: getZaicodingToolAdapter,
    nvidia: getNvidiaToolAdapter,
    custom: getCustomToolAdapter,
  };
  const providerKey = getStaticProviderInfo(providerName)?.name ?? normalizeProviderName(providerName);
  // Unlisted providers use OpenRouter tool schemas until a different format needs its own adapter.
  return (adapterFactories[providerKey] ?? getOpenrouterToolAdapter)();
}

async function fetchProviderTools(
  persona: TomoriState,
  providerName: string,
  streamContext: StreamingContext,
  userId?: number,
  contextItems?: StructuredContextItem[],
): Promise<{ data: Record<string, unknown>[]; mcpToolSchemaFraction: number }> {
  const activeLlm = persona.llm;
  const reportedTools =
    providerName === "openrouter"
      ? (getCachedOpenRouterModelCapabilities(persona)?.hasTools ??
        (activeLlm.llm_codename !== "other-model" && activeLlm.has_tools))
      : activeLlm.has_tools;

  if (
    getStaticProviderInfo(providerName)?.supportsFunctionCalling === false ||
    !resolveToolsEnabled(persona, reportedTools) ||
    streamContext.disableAllTools
  ) {
    return { data: [], mcpToolSchemaFraction: 0 };
  }

  const toolStateForContext: ToolStateForContext = {
    server_id: persona.server_id.toString(),
    speechToolState: { userId },
    ...buildPersonaVoiceToolState(persona),

    llm: {
      llm_codename: activeLlm.llm_codename,
      has_tools: activeLlm.has_tools,
      sees_images: activeLlm.sees_images,
      sees_videos: activeLlm.sees_videos,
      sees_youtube: activeLlm.sees_youtube,
      supports_structoutput: activeLlm.supports_structoutput,
    },
    imageToolState: {
      userId: userId ?? null,
      hasImages: contextItems?.some((item) => item.mediaDescriptors?.some((media) => media.kind === "image")),
    },
    vision_llm: persona.vision_llm,
    video_model_id: persona.config.video_model_id,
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

  const available = await getAvailableToolsWithMCP(providerName, toolStateForContext);
  const { builtInTools, mcpFunctionNames } = applyDeliberateToolAllowlist({
    ...available,
    providerLabel: providerName,
    allowedToolNames: streamContext.deliberateToolAllowedNames,
    builtInTools: applyStreamContextAvailability({
      providerLabel: providerName,
      provider: providerName,
      builtInTools: available.builtInTools,
      tomoriState: persona,
      streamContext: {
        ...streamContext,
        personaSprites: getToolSpriteRoster(contextItems, persona.persona_id),
      },
    }),
  });

  const adapter = selectToolAdapter(providerName);
  const data = await adapter.getAllToolsInProviderFormat(builtInTools, persona.server_id, mcpFunctionNames);
  return { data, mcpToolSchemaFraction: getMcpToolSchemaFraction(data, mcpFunctionNames) };
}

export function resolveInspectedPersona(
  personas: readonly TomoriState[],
  rawPersonaOption: string | null,
): TomoriState | null {
  if (rawPersonaOption === null) {
    return personas.find((persona) => !persona.is_alter) ?? personas[0] ?? null;
  }
  return resolveSelectedPersona(personas, rawPersonaOption);
}

export interface PromptInspectionRequest {
  client: Client;
  guild: Guild | null;
  costCredentialSource?: "personal" | "server";
  channel: TextBasedChannel;
  user: User;
  userData: UserRow;
  tomoriState: TomoriState;
  personas: TomoriState[];
  selectedPersona: TomoriState;
  // Tool schemas are fetched only on request because building them reaches MCP servers.
  includeTools: boolean;
}

export interface PromptInspection {
  selectedPersona: TomoriState;
  answeringState: TomoriState;
  providerName: string;
  modelName: string;
  channelId: string;
  channelName: string;
  isRpChannel: boolean;
  presetName: string | null;
  capturedAt: string;
  contextItems: StructuredContextItem[];
  toolsData: Array<Record<string, unknown>> | null;
  deliberateToolModeActive: boolean;
  mcpToolSchemaFraction: number;
  budget: ContextBudget | null;
  novelaiRequest?: PreparedNovelAIRequest;
  truncation: ContextTruncationReport | null;
}

export async function assemblePromptInspection(request: PromptInspectionRequest): Promise<PromptInspection | null> {
  const { client, guild, channel: textChannel, user, userData, tomoriState, personas, selectedPersona } = request;

  if (!("messages" in textChannel)) return null;

  const isDMChannel = !guild;
  const serverDiscId = guild?.id ?? user.id;
  const serverName = guild?.name ?? "Direct Message";
  const channelName = isDMChannel
    ? "Direct Message"
    : "name" in textChannel
      ? (textChannel.name ?? "Unknown Channel")
      : "Unknown Channel";
  const channelDesc = "topic" in textChannel ? textChannel.topic : null;
  const parentChannelId = textChannel.isThread() ? textChannel.parentId : null;
  const isRpChannel =
    !isDMChannel &&
    (selectedPersona.config.rp_channel_ids.includes(textChannel.id) ||
      (parentChannelId !== null && selectedPersona.config.rp_channel_ids.includes(parentChannelId)));
  const messageFetchLimit = normalizeMessageFetchLimit(selectedPersona.config.message_fetch_limit);
  const fetched = await textChannel.messages.fetch({ limit: messageFetchLimit });
  const messageIdMap = new MessageIdMap();
  const prepared = await prepareTextHistory({
    messages: Array.from(fetched.values()).reverse(),
    channelId: textChannel.id,
    fetchLimit: messageFetchLimit,
    anchorMode: "inspect",
    clientUserId: client.user?.id,
    guildId: guild?.id ?? null,
    persona: selectedPersona,
  });
  const history = await simplifyPreparedTextHistory(prepared, {
    allPersonas: personas,
    mainPersona: personas.find((persona) => !persona.is_alter) ?? tomoriState,
    serverName,
    serverDiscId,
    messageIdMap,
  });
  const { simplifiedMessages, rawMessages } = history;
  const trigger = rawMessages.at(-1);
  const active = resolveDeliberateToolMode(
    selectedPersona.config.deliberate_tool_mode,
    userData.personal_deliberate_tool_mode,
  );
  const scope = active
    ? await resolveDeliberateToolScope({
        persona: selectedPersona,
        messages: rawMessages,
        simplifiedMessages,
        trigger,
        clientUserId: client.user?.id,
        active,
        isDMChannel,
        isRpChannel,
      })
    : null;
  const disableAllTools = scope?.allowedToolNames.length === 0;
  const effectivePersona = resolveEffectivePersona(selectedPersona, isRpChannel, disableAllTools);
  const userId = userData.user_id ?? null;
  let textCredentialSource = request.costCredentialSource ?? "server";
  if (!request.costCredentialSource) {
    try {
      const credentials = await resolveCapabilityCredentials(selectedPersona.server_id, "text", { userId });
      textCredentialSource = credentials.source;
    } catch (error) {
      log.warn("Prompt inspection could not resolve text credentials, using the server model.", error);
    }
  }
  const { promptPersona, base } = await resolvePromptPersona(
    {
      state: effectivePersona,
      textCredentialSource,
      personalRoutingUserId: userId,
      channel: textChannel,
      isUserImpersonation: false,
      hasSceneModelSelection: false,
    },
    disableAllTools,
  );
  let answeringState: TomoriState = { ...base, llm: promptPersona.llm, persona_llm: undefined };
  const provider = answeringState.llm.llm_provider.toLowerCase();
  if (provider !== base.llm.llm_provider.toLowerCase()) {
    const override = await llmProviderRepo.loadSavedProviderConfig(selectedPersona.server_id, provider);
    answeringState = withSavedProviderConfig(answeringState, override);
  }
  const streamContext: StreamingContext = {
    disableYouTubeProcessing: false,
    disableAllTools,
    isManuallyTriggered: true,
    textCredentialSource,
    messageIdMap,
    triggererUserId: userData.user_id,
    triggererDiscId: user.id,
    triggerMessageId: trigger?.id,
    deliveryMode: "persona",
    deliberateToolAllowedNames: disableAllTools ? undefined : scope?.allowedToolNames,
  };

  const requestScope = createParticipantRequestScope();
  const preparedParticipantContext = await prepareParticipantContext({
    client,
    guildId: serverDiscId,
    simplifiedMessageHistory: simplifiedMessages,
    personas,
    activePersona: effectivePersona,
    visibleUserIds: [...history.userIds],
    syntheticUsers: history.syntheticUsers,
    matrixUsers: history.matrixUsers,
    messageProxyUsers: history.messageProxyUsers,
    requestScope,
  });
  const historyNaming = await buildHistoryNamingProjection({
    messages: simplifiedMessages,
    receivingPersona: effectivePersona,
    allPersonas: personas,
    guild,
    personalizationEnabled: effectivePersona.config.personal_memories_enabled !== false,
    webhookIds: new Set(rawMessages.flatMap((msg) => (msg.webhookId ? [msg.webhookId] : []))),
    requestScope,
  });
  const preloadedMember = guild ? await fetchParticipantMember(guild, user.id, requestScope) : null;
  const snapshotDisplayName = resolvePreferredDiscordDisplayName({
    memberDisplayName: preloadedMember?.displayName,
    user,
  });
  const isTriggererBlacklisted = guild ? await getCachedBlacklistStatus(serverDiscId, user.id) : false;
  const canUsePersonalizedNaming =
    !isTriggererBlacklisted && effectivePersona.config.personal_memories_enabled !== false;
  const snapshotNamingPreference =
    canUsePersonalizedNaming && userData.user_id
      ? (
          await userNamingRepository
            .loadPreferences([{ userId: userData.user_id, personaLineageId: effectivePersona.persona_lineage_id }])
            .catch(() => null)
        )?.get(userPersonaNamingPairKey(userData.user_id, effectivePersona.persona_lineage_id))
      : undefined;
  const snapshotNaming = resolveEffectiveUserNaming({
    global: {
      userNickname: canUsePersonalizedNaming ? userData.user_nickname : null,
      prefixOverride: canUsePersonalizedNaming ? (userData.prefix_override ?? null) : null,
      suffixOverride: canUsePersonalizedNaming ? (userData.suffix_override ?? null) : null,
      addressingStyle: canUsePersonalizedNaming ? (userData.addressing_style ?? null) : null,
    },
    liveDisplayName: snapshotDisplayName,
    persona: canUsePersonalizedNaming ? effectivePersona.naming_config : undefined,
    preference: canUsePersonalizedNaming ? snapshotNamingPreference : null,
  });

  const requestSnapshot = {
    triggererUserRow: userData,
    tomoriState: promptPersona,
    isTriggererBlacklisted,
    triggererPrivacyLevel: userData.privacy_level,
    isTriggererOptedOut: userData.privacy_level === PrivacyLevel.FULL,
    preloadedMember,
  };
  const channelPromptOverride = await getCachedChannelPrompt(selectedPersona.server_id, textChannel.id);
  const channelContextNote = await getCachedChannelContextNote(selectedPersona.server_id, textChannel.id);
  const reunion =
    trigger && isSelfTriggerMessage(trigger, personas)
      ? null
      : await readReunionNote({
          userId: userData.user_id,
          effectivePersona,
          triggererName: snapshotNaming.nickname,
          personalOffset: userData.timezone_offset ?? null,
        });
  const lookups = peekTextLookupResults(textChannel.id);
  const personaId = answeringState.persona_id;
  const lookupResults =
    lookups && personaId != null && answeringState.config.web_search_enabled && !requestSnapshot.isTriggererOptedOut
      ? await lookups.forPrompt(personaId, undefined, {
          guildId: guild?.id ?? null,
          blocks: history.activeUserBlocks,
          textHistory: { channel: textChannel, messages: rawMessages, resetMessageId: history.resetMessageId },
        })
      : undefined;
  const contextBuild = await buildContext({
    lookupResults,
    guildId: serverDiscId,
    serverName,
    serverDescription: guild?.description ?? null,
    simplifiedMessageHistory: simplifiedMessages,
    preparedParticipantContext,
    personaUserBlocks: history.activeUserBlocks,
    channelDesc,
    channelName,
    channelId: textChannel.id,
    missingHistoryPermission: botLacksMessageHistory(textChannel),
    parentChannelId,
    client,
    triggererName: snapshotNaming.nickname,
    triggererFormattedName: snapshotNaming.formattedName,
    triggererAddressTerm: snapshotNaming.addressTerm,
    historyUserLabels: historyNaming.userLabels,
    historyPersonaMentionLabels: historyNaming.personaMentionLabels,
    triggererUserId: userData.user_id,
    snapshot: requestSnapshot,
    reunionNote: reunion?.note,
    deliberateToolAllowedNames: streamContext.deliberateToolAllowedNames,
    toolStreamContext: streamContext,
    tomoriNickname: effectivePersona.persona_nickname,
    tomoriAttributes: effectivePersona.attribute_list,
    tomoriConfig: effectivePersona.config,
    channelPromptOverride,
    channelContextNote,
    personaPrompt: effectivePersona.persona_prompt ?? null,
    personaLineageId: effectivePersona.persona_lineage_id,
    isDMChannel,
    messageIdMap,
  });
  const isNovelAI = providerUsesApiFamily(provider, "novelai");
  const native = isNovelAI && contextBuild.nativeContextItems;
  const contextItems = native
    ? [...native]
    : appendTailDirectives({
        build: contextBuild,
        personaName: effectivePersona.persona_nickname,
        lastMessage: simplifiedMessages.at(-1),
        manualTrigger: true,
      });
  if (native) {
    applyPromptLayoutInserts(contextItems, [
      { tag: "stm_content", items: contextBuild.memoryInjectionItems ?? [], depth: contextBuild.memoryInjectionDepth },
    ]);
  }
  const resolvedContextItems = await resolveMediaForModel(
    attachPersonaMentionMapToContextItems(contextItems, buildPersonaMentionCatalog(personas)),
    answeringState,
    streamContext.deliberateToolAllowedNames,
  );
  const prefill = await resolveTurnAssistantPrefill({
    incoming: { isUserImpersonation: false },
    persona: effectivePersona,
    client,
    serverDiscId,
    triggererName: snapshotNaming.nickname,
    requestSnapshot,
  });
  const prefilled = await applyAssistantPrefill({
    contextItems: resolvedContextItems,
    tomoriState: answeringState,
    prefill,
  });
  const reserved = prefilled.contextItems.slice(resolvedContextItems.length);
  const budget = await resolveContextBudget(answeringState, false);
  const truncation = budget
    ? truncateDialogueHistory(
        resolvedContextItems,
        budget.contextLength,
        budget.outputReserve,
        reserved,
        messageFetchLimit,
      )
    : null;
  const fittedItems = truncation ? [...truncation.truncated, ...reserved] : prefilled.contextItems;

  let novelaiRequest: PreparedNovelAIRequest | undefined;
  if (isNovelAI && !request.costCredentialSource) {
    let apiKey: string | undefined;
    if (answeringState.config.api_key) {
      try {
        apiKey = await decryptApiKey(answeringState.config.api_key, answeringState.config.key_version || 1);
      } catch {
        log.warn("Prompt inspection could not resolve the NovelAI credential; fitted inspection is unavailable.");
      }
    }
    if (!apiKey) throw new NovelAIPreparationError("subscription_unavailable");
    novelaiRequest = await prepareNovelAIRequest({
      contextItems: fittedItems,
      outputPrefill: prefilled.outputPrefill,
      tomoriState: answeringState,
      model: answeringState.llm.llm_codename,
      apiKey,
      refreshSubscription: false,
    });
  }
  const presetData = await getCachedActivePreset(selectedPersona.server_id);
  const providerName = normalizeProviderName(answeringState.llm.llm_provider);

  let tools: Awaited<ReturnType<typeof fetchProviderTools>> | null = null;
  if (request.includeTools) {
    try {
      tools = await fetchProviderTools(answeringState, providerName, streamContext, userData.user_id, fittedItems);
    } catch (toolError) {
      log.warn(
        `Failed to fetch tools for prompt inspection (provider=${providerName}): ${(toolError as Error).message}`,
      );
    }
  }

  return {
    selectedPersona,
    answeringState,
    providerName,
    modelName: answeringState.llm.llm_codename,
    channelId: textChannel.id,
    channelName,
    isRpChannel,
    presetName: presetData?.preset.preset_name ?? null,
    capturedAt: new Date().toISOString(),
    contextItems: novelaiRequest?.contextItems ?? fittedItems,
    novelaiRequest,
    toolsData: tools?.data ?? null,
    deliberateToolModeActive: active,
    mcpToolSchemaFraction: tools?.mcpToolSchemaFraction ?? 0,
    budget: novelaiRequest
      ? {
          contextLength: novelaiRequest.report.window,
          outputReserve:
            novelaiRequest.report.outputCap +
            novelaiRequest.report.framingReserve +
            novelaiRequest.report.sentenceReserve,
          exact: true,
        }
      : budget,
    truncation: truncation?.report ?? null,
  };
}
