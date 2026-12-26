import { resolveAutomaticVoiceSource } from "@/utils/speech/voiceSourceResolution";
import { type BaseGuildTextChannel, ChannelType, type Client } from "discord.js";
import type { TomoriState } from "@/types/db/schema";
import type {
  SpokenToolTurn,
  StreamingContext,
  Tool,
  ToolAssemblyState,
  ToolAvailabilityLlmState,
  ToolContext,
  ToolParameterSchema,
} from "@/types/tool/interfaces";
import { assembleToolsForContext, createToolVariant } from "@/tools/assembly";
import { configRepository } from "@/utils/db/repositories/ConfigRepository";
import { getGuildMcpManager, guildMcpRouteMode } from "@/utils/mcp/guildMcpManager";
import { log } from "@/utils/misc/logger";
import { resolveSpeechTargets, speechTargetSource } from "@/utils/provider/speechEndpointResolver";
import { getCachedTomoriState } from "@/utils/cache/tomoriStateCache";
import { configToFeatureFlags } from "@/utils/tools/featureFlagMapper";
import { applyToolActionAvailability } from "@/utils/tools/toolActions";

export type ToolStateForContext = ToolAssemblyState;

export interface AvailableToolsWithMCP {
  builtInTools: Tool[];
  mcpFunctionNames: string[];
  totalCount: number;
  mcpToolFamilies?: Record<string, string>;
}

export async function refreshToolExecutionContext(context: ToolContext): Promise<ToolContext | null> {
  const scopeId = context.guildId ?? ("recipientId" in context.channel ? context.channel.recipientId : undefined);
  if (scopeId) {
    const current = await getCachedTomoriState(scopeId).catch(() => null);
    if (!current || current.server_id !== context.tomoriState.server_id) {
      return null;
    }
    // The chat pipeline zeroes expression switches for roleplay channels, so the live guild values must not undo it.
    const expressionsAllowed = !isRoleplayToolChannel(context);
    // Keep persona and personal-provider state, but re-read guild switches after cache invalidation.
    context = {
      ...context,
      tomoriState: {
        ...context.tomoriState,
        config: {
          ...context.tomoriState.config,
          emoji_usage_enabled: expressionsAllowed && current.config.emoji_usage_enabled,
          sticker_usage_enabled: expressionsAllowed && current.config.sticker_usage_enabled,
          web_search_enabled: current.config.web_search_enabled,
          self_teaching_enabled: current.config.self_teaching_enabled,
          manage_message_enabled: current.config.manage_message_enabled,
          imagegen_enabled: current.config.imagegen_enabled,
          videogen_enabled: current.config.videogen_enabled,
          voice_message_enabled: current.config.voice_message_enabled,
          user_blocking_enabled: current.config.user_blocking_enabled,
          user_info_updates_enabled: current.config.user_info_updates_enabled,
          thread_creation_enabled: current.config.thread_creation_enabled,
          conditioning_interactions_enabled: current.config.conditioning_interactions_enabled,
          dice_rolling_enabled: current.config.dice_rolling_enabled,
          task_management_enabled: current.config.task_management_enabled,
          cross_channel_messaging_enabled: current.config.cross_channel_messaging_enabled,
          danbooru_enabled: current.config.danbooru_enabled,
        },
      },
    };
  }
  return context;
}

export function isRoleplayToolChannel(context: ToolContext): boolean {
  const roleplayChannelIds = context.tomoriState.config.rp_channel_ids;
  const parentId = context.channel.isThread() ? context.channel.parentId : null;
  return (
    roleplayChannelIds.includes(context.channel.id) || (parentId !== null && roleplayChannelIds.includes(parentId))
  );
}

// Shared policy for declaration and dispatch because bot permissions do not authorize the invoking user.
export function isBuiltInToolAvailable(tool: Tool, provider: string, context: ToolContext): boolean {
  return (
    (!tool.voiceOnly || context.streamContext?.spokenTurn?.minimal === false) &&
    tool.isAvailableFor(provider) &&
    tool.isAvailableForContext?.(provider, context) !== false &&
    meetsModelCapabilityRequirements(tool, context.tomoriState.llm) &&
    (!tool.requiresFeatureFlag || checkFeatureFlag(tool.requiresFeatureFlag, context)) &&
    (!tool.requiresPermissions?.length || checkPermissions(tool.requiresPermissions, context))
  );
}

export function getAvailableToolsForProvider(tools: Iterable<Tool>, provider: string, context: ToolContext): Tool[] {
  const availableTools: Tool[] = [];

  for (const tool of tools) {
    try {
      if (!isBuiltInToolAvailable(tool, provider, context)) {
        continue;
      }

      const variant = applyToolActionAvailability(tool, context.tomoriState.config, context.streamContext);
      if (variant) availableTools.push(variant);
    } catch (error) {
      log.warn(`Error checking availability for tool ${tool.name}: ${(error as Error).message}`);
    }
  }

  log.info(
    `Found ${availableTools.length} available tools for provider: ${provider} (${availableTools.map((t) => t.name).join(", ")})`,
  );

  return availableTools;
}

export function allowsInteractionImage({
  tomoriState,
  streamContext,
}: Pick<ToolContext, "tomoriState" | "streamContext">): boolean {
  return (
    tomoriState.config.imagegen_enabled &&
    !streamContext?.disableAllTools &&
    streamContext?.deliveryMode !== "user_impersonation" &&
    (streamContext?.deliberateToolAllowedNames?.includes("generate_image") ?? true)
  );
}

// Placeholder channel/client are passed at declaration time, so isAvailableForContext hooks may read only
// streamContext and tomoriState.
export function applyStreamContextAvailability(params: {
  providerLabel: string;
  provider: string;
  builtInTools: Tool[];
  streamContext?: StreamingContext | null;
  tomoriState: TomoriState;
}): Tool[] {
  const { providerLabel, provider, builtInTools, streamContext, tomoriState } = params;
  const declarationContext: ToolContext = {
    streamContext: streamContext ?? undefined,
    provider,
    channel: {} as BaseGuildTextChannel,
    client: {} as Client,
    tomoriState,
    locale: "en-US",
  };

  const filteredTools = !streamContext
    ? builtInTools
    : builtInTools.flatMap((tool) => {
        if (tool.isAvailableForContext?.(provider, declarationContext) === false) return [];
        const variant = applyToolActionAvailability(tool, tomoriState.config, streamContext);
        return variant ? [variant] : [];
      });

  if (filteredTools.length !== builtInTools.length) {
    log.info(
      `${providerLabel}: Applied streaming context filtering: ${builtInTools.length} -> ${filteredTools.length} built-in tools`,
    );
  }

  const image = allowsInteractionImage(declarationContext)
    ? filteredTools.find((tool) => tool.name === "generate_image")
    : undefined;
  const models = image?.interactionImageModels;
  const styles = image?.parameters.properties.style_snippet?.enum;
  const roster =
    streamContext &&
    streamContext.deliveryMode !== "user_impersonation" &&
    !streamContext.disableAllTools &&
    streamContext.personaSprites?.personaId === tomoriState.persona_id
      ? streamContext.personaSprites
      : undefined;
  return filteredTools.map((tool) => {
    const illustrate = tool.name === "interact_with_target" && models?.length;
    const sprite = tool.supportsSpriteSelection && roster?.spriteKeys.length;
    if (!illustrate && !sprite) return tool;
    const properties: ToolParameterSchema["properties"] = { ...tool.parameters.properties };
    if (illustrate) {
      properties.generation_model = {
        type: "string",
        enum: models,
        description: "Choose a generate_image model to illustrate this gesture. Omit for a text-only gesture.",
      };
      if (styles?.length) {
        properties.style_snippet = {
          type: "string",
          enum: styles,
          description: "Optional saved style from generate_image. Requires generation_model.",
        };
      }
    }
    if (sprite) {
      properties.sprite = {
        type: "string",
        description:
          "Exact available sprite label. Empty string selects the base appearance. Omit to keep the current appearance.",
      };
    }
    return createToolVariant(tool, { parameters: { ...tool.parameters, properties } });
  });
}

export function getAvailableToolsForContext(
  tools: Iterable<Tool>,
  provider: string,
  stateForContext: ToolStateForContext,
  streamContext?: Pick<StreamingContext<SpokenToolTurn>, "spokenTurn" | "voiceRelay">,
): Tool[] {
  const availableTools: Tool[] = [];

  for (const tool of tools) {
    try {
      if (
        tool.name === "relay_to_vc" &&
        (!streamContext?.voiceRelay?.available() ||
          streamContext.spokenTurn ||
          !stateForContext.config.voice_message_enabled)
      )
        continue;
      if ((tool.voiceOnly && streamContext?.spokenTurn?.minimal !== false) || !tool.isAvailableFor(provider)) {
        continue;
      }

      if (!meetsModelCapabilityRequirements(tool, stateForContext.llm)) {
        continue;
      }

      if (tool.requiresFeatureFlag && !checkFeatureFlagOnly(tool.requiresFeatureFlag, stateForContext)) {
        continue;
      }

      const variant = applyToolActionAvailability(tool, stateForContext.config);
      if (variant) {
        availableTools.push(
          tool.name === "relay_to_vc" && streamContext?.voiceRelay
            ? createToolVariant(variant, {
                description: `${variant.description} Your current voice channel is ${JSON.stringify(streamContext.voiceRelay.channelName)} (ID: ${streamContext.voiceRelay.channelId}).`,
              })
            : variant,
        );
      }
    } catch (error) {
      log.warn(`Error checking availability for tool ${tool.name}: ${(error as Error).message}`);
    }
  }

  log.info(
    `Found ${availableTools.length} available tools for context building with provider: ${provider} (${availableTools.map((t) => t.name).join(", ")})`,
  );

  return availableTools;
}

export async function getAvailableToolsWithMCP(
  tools: Iterable<Tool>,
  provider: string,
  stateForContext: ToolStateForContext,
  streamingContext?: Pick<StreamingContext<SpokenToolTurn>, "spokenTurn" | "voiceRelay" | "builtInSearchOffered">,
): Promise<AvailableToolsWithMCP> {
  try {
    let builtInTools = getAvailableToolsForContext(tools, provider, stateForContext, streamingContext);
    let mcpFunctionNames: string[] = [];
    const mcpToolFamilies: Record<string, string> = {};

    const serverIdNum = stateForContext.server_id ? Number.parseInt(stateForContext.server_id, 10) : undefined;
    if (serverIdNum) {
      const routing = await getGuildMcpManager().getGuildMCPRouting(
        serverIdNum,
        guildMcpRouteMode(streamingContext?.spokenTurn),
        provider,
      );
      for (const [name, route] of routing.routes) {
        if (route.config.server_type) mcpToolFamilies[name] = route.config.server_type;
      }
      builtInTools = builtInTools.filter(
        (tool) =>
          !(tool.name === "fetch_url" && routing.replaced.has("url_fetcher")) &&
          !(tool.name === "web_search" && routing.replaced.has("web_search")),
      );
      if (streamingContext) {
        streamingContext.builtInSearchOffered = builtInTools.some((tool) => tool.name === "web_search");
      }
      mcpFunctionNames = [...routing.routes]
        .filter(
          ([, route]) =>
            !(route.config.server_type === "url_fetcher" || route.config.server_type === "web_search") ||
            configToFeatureFlags(stateForContext.config).web_search,
        )
        .map(([name]) => name);
    }

    const serverIdNumber = stateForContext.server_id ? Number.parseInt(stateForContext.server_id, 10) : undefined;
    if (serverIdNumber) {
      const targets = await resolveSpeechTargets(
        serverIdNumber,
        stateForContext.speechToolState?.userId ?? null,
        null,
        Boolean(stateForContext.activePersonaVoiceId),
      );
      const hasSpeechProvider = Boolean(
        await resolveAutomaticVoiceSource({
          targets: { design: speechTargetSource(targets.design), clone: speechTargetSource(targets.clone) },
          elevenLabsAvailable: Boolean(targets.elevenLabs),
          persona: {
            speech_voice_sample_id: stateForContext.activePersonaVoiceSampleId,
            speech_voice_preset_reference: stateForContext.activePersonaPresetVoiceReference,
            speech_voice_id: stateForContext.activePersonaVoiceId,
            speech_voice_design_prompt: stateForContext.activePersonaVoiceDesignPrompt,
            voice_source_priority: stateForContext.activePersonaVoiceSourcePriority,
          },
        }),
      );
      const hasVideoSlot =
        stateForContext.video_model_id != null ||
        (await configRepository.loadModelCapabilityIds(serverIdNumber))?.video_model_id != null;

      if (!hasVideoSlot) {
        const beforeCount = builtInTools.length;
        builtInTools = builtInTools.filter((tool) => tool.name !== "generate_video");
        if (builtInTools.length < beforeCount) {
          log.info("Excluded generate_video (no video slot configured)");
        }
      }

      if (
        !hasSpeechProvider ||
        !stateForContext.activePersonaHasElevenlabsVoice ||
        !stateForContext.config.voice_message_enabled
      ) {
        const beforeCount = builtInTools.length;
        builtInTools = builtInTools.filter((tool) => tool.name !== "generate_voice_message");
        if (builtInTools.length < beforeCount) {
          log.info(
            `Excluded generate_voice_message (${
              !hasSpeechProvider
                ? "no speech provider"
                : !stateForContext.activePersonaHasElevenlabsVoice
                  ? "active persona has no assigned voice"
                  : "voice_message_enabled is disabled"
            })`,
          );
        }
      }
    }

    builtInTools = await assembleToolsForContext(builtInTools, {
      provider,
      state: stateForContext,
    });

    const totalCount = builtInTools.length + mcpFunctionNames.length;

    log.info(
      `Centralized tool filtering complete: ${builtInTools.length} built-in + ${mcpFunctionNames.length} MCP = ${totalCount} total tools for provider: ${provider}`,
    );

    return {
      builtInTools,
      mcpFunctionNames,
      totalCount,
      mcpToolFamilies,
    };
  } catch (error) {
    log.error("Failed to get available tools with MCP:", error as Error);

    const builtInTools = getAvailableToolsForContext(tools, provider, stateForContext, streamingContext).filter(
      (tool) =>
        tool.name !== "generate_image" &&
        tool.name !== "use_skill" &&
        (!stateForContext.server_id || (tool.name !== "web_search" && tool.name !== "fetch_url")),
    );
    return {
      builtInTools,
      mcpFunctionNames: [],
      totalCount: builtInTools.length,
    };
  }
}

function meetsModelCapabilityRequirements(tool: Tool, llm: ToolAvailabilityLlmState): boolean {
  if (!tool.requiredModelCapabilities) {
    return true;
  }

  return Object.entries(tool.requiredModelCapabilities).every(
    ([capability, expectedValue]) => llm[capability as keyof ToolAvailabilityLlmState] === expectedValue,
  );
}

function checkFeatureFlag(featureFlag: string, context: ToolContext): boolean {
  const featureFlags = configToFeatureFlags(context.tomoriState.config);
  return featureFlags[featureFlag] ?? false;
}

function checkFeatureFlagOnly(featureFlag: string, stateForContext: ToolStateForContext): boolean {
  const featureFlags = configToFeatureFlags(stateForContext.config);
  return featureFlags[featureFlag] ?? false;
}

function checkPermissions(requiredPermissions: string[], context: ToolContext): boolean {
  if (requiredPermissions.includes("SEND_MESSAGES")) {
    const clientUser = context.client.user;
    if (!clientUser) {
      return false;
    }
    if ("permissionsFor" in context.channel) {
      const permissions = context.channel.permissionsFor(clientUser);
      if (!permissions) {
        return false;
      }
      const isThreadChannel =
        context.channel.type === ChannelType.PublicThread ||
        context.channel.type === ChannelType.PrivateThread ||
        context.channel.type === ChannelType.AnnouncementThread;
      const canSend = isThreadChannel ? permissions.has("SendMessagesInThreads") : permissions.has("SendMessages");
      if (!canSend) {
        return false;
      }
    }
  }

  if (requiredPermissions.includes("USE_EXTERNAL_STICKERS")) {
    const clientUser = context.client.user;
    if (
      !clientUser ||
      !("permissionsFor" in context.channel
        ? context.channel.permissionsFor(clientUser)?.has("UseExternalStickers")
        : true)
    ) {
      return false;
    }
  }

  return true;
}
