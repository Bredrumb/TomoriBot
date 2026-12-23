import type { SpokenToolTurn, StreamingContext } from "@/types/tool/interfaces";
import { log } from "../utils/misc/logger";
import type {
  Tool,
  ToolContext,
  ToolResult,
  ToolRegistryInterface,
  ToolExecutionEvent,
} from "../types/tool/interfaces";
import { getGuildMcpManager, guildMcpRouteMode, type GuildMcpRouteMode } from "../utils/mcp/guildMcpManager";
import { MessageIdMap } from "@/utils/text/messageIdMap";
import { redactToolParametersForStorage } from "@/utils/tools/toolParameterRedaction";
import {
  getAvailableToolsForContext as getAvailableToolsForContextFromRegistry,
  getAvailableToolsForProvider,
  isBuiltInToolAvailable,
  getAvailableToolsWithMCP as getAvailableToolsWithMCPFromRegistry,
  type AvailableToolsWithMCP,
  type ToolStateForContext,
} from "@/tools/availability";
import { localizer } from "@/utils/text/localizer";
import { refreshToolExecutionContext } from "@/tools/availability";
import { configToFeatureFlags } from "@/utils/tools/featureFlagMapper";
import { getActionSelectorNames, unavailableToolAction } from "@/utils/tools/toolActions";

const BUILTIN_TOOL_ALIASES: Record<string, string> = {
  remember_this_fact: "manage_long_term_memory",
};

function resolveBuiltInToolAlias(toolName: string): string {
  return BUILTIN_TOOL_ALIASES[toolName] ?? toolName;
}

function resolveToolArgs(
  toolName: string,
  args: Record<string, unknown>,
  messageIdMap?: MessageIdMap,
): Record<string, unknown> {
  const resolved = resolveOpaqueIds(args, messageIdMap);
  if (toolName !== "remember_this_fact") return resolved;
  const { target_user_discord_id, target_user_nickname, ...memoryArgs } = resolved;
  const target = memoryArgs.target_user ?? target_user_nickname ?? target_user_discord_id;
  return {
    ...memoryArgs,
    ...(target !== undefined ? { target_user: target } : {}),
    action: resolved.action === undefined || resolved.action === "create" ? "create" : undefined,
  };
}

function toolNameDistance(left: string, right: string): number {
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let leftIndex = 1; leftIndex <= left.length; leftIndex++) {
    const current = [leftIndex];
    for (let rightIndex = 1; rightIndex <= right.length; rightIndex++) {
      current[rightIndex] = Math.min(
        (previous[rightIndex] ?? 0) + 1,
        (current[rightIndex - 1] ?? 0) + 1,
        (previous[rightIndex - 1] ?? 0) + (left[leftIndex - 1] === right[rightIndex - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return previous[right.length] ?? 0;
}

function closestToolName(name: string, available: readonly string[]): string | null {
  return available.reduce<string | null>((closest, candidate) => {
    if (!closest) return candidate;
    return toolNameDistance(name, candidate) < toolNameDistance(name, closest) ? candidate : closest;
  }, null);
}

function resolveOpaqueIds(args: Record<string, unknown>, messageIdMap?: MessageIdMap): Record<string, unknown> {
  if (!messageIdMap) {
    return args;
  }

  let resolvedArgs: Record<string, unknown> | undefined;

  for (const key of ["media_id", "message_id", "end_message_id"] as const) {
    const value = args[key];
    if (typeof value !== "string" || !MessageIdMap.isOpaqueKey(value)) {
      continue;
    }

    const resolvedValue = messageIdMap.resolve(value);
    if (!resolvedValue) {
      log.warn(`Failed to resolve opaque ${key} "${value}" before tool execution`);
      continue;
    }

    resolvedArgs ??= { ...args };
    resolvedArgs[key] = resolvedValue;
    resolvedArgs[`__original_${key}`] = value;
  }

  return resolvedArgs ?? args;
}

export type { ToolContext } from "../types/tool/interfaces";
export type { ToolStateForContext } from "@/tools/availability";

class ToolRegistryImpl implements ToolRegistryInterface {
  private tools = new Map<string, Tool>();
  private executionHistory: ToolExecutionEvent[] = [];
  private readonly maxHistorySize = 1000;

  registerTool(tool: Tool): void {
    if (this.tools.has(tool.name)) {
      throw new Error(`Tool with name '${tool.name}' is already registered`);
    }

    this.validateTool(tool);

    this.tools.set(tool.name, tool);
    log.info(`Registered tool: ${tool.name} (category: ${tool.category})`);
  }

  getTool(name: string): Tool | undefined {
    const resolvedName = resolveBuiltInToolAlias(name);
    return this.tools.get(resolvedName);
  }

  getAvailableTools(provider: string, context: ToolContext): Tool[] {
    return getAvailableToolsForProvider(this.tools.values(), provider, context);
  }

  getAvailableToolsForContext(provider: string, stateForContext: ToolStateForContext): Tool[] {
    return getAvailableToolsForContextFromRegistry(this.tools.values(), provider, stateForContext);
  }

  async getAvailableToolsWithMCP(
    provider: string,
    stateForContext: ToolStateForContext,
    streamingContext?: Pick<StreamingContext<SpokenToolTurn>, "spokenTurn" | "voiceRelay" | "builtInSearchOffered">,
  ): Promise<AvailableToolsWithMCP> {
    return getAvailableToolsWithMCPFromRegistry(this.tools.values(), provider, stateForContext, streamingContext);
  }

  getAllTools(): Tool[] {
    return Array.from(this.tools.values());
  }

  getReservedToolNames(): Set<string> {
    return new Set([
      ...this.tools.keys(),
      ...Object.keys(BUILTIN_TOOL_ALIASES),
      ...getActionSelectorNames(),
      "generate_image_nai",
    ]);
  }

  // Guild MCP tools always require follow-up generation because the model must present the remote tool's result.
  async requiresFollowUp(
    functionName: string,
    serverId?: number,
    mode: GuildMcpRouteMode = "connect",
  ): Promise<boolean> {
    const resolvedFunctionName = resolveBuiltInToolAlias(functionName);
    const tool = this.getTool(resolvedFunctionName);
    // An MCP can drop during its own call, and a voice turn cannot wait for it to reconnect and prove the name.
    if (mode === "connected") return tool ? (tool.requiresFollowUp ?? false) : true;

    if (serverId && mode === "connect") {
      try {
        const isGuildMcp = (await getGuildMcpManager().getGuildMCPRouting(serverId)).routes.has(resolvedFunctionName);
        if (isGuildMcp) return true;
      } catch {}
    }

    return tool?.requiresFollowUp ?? false;
  }

  async executeTool(
    toolName: string,
    args: Record<string, unknown>,
    context: ToolContext,
    onStart?: (mcpType?: string) => void,
  ): Promise<ToolResult> {
    const startTime = Date.now();
    const resolvedToolName = resolveBuiltInToolAlias(toolName);
    const unavailable = (): ToolResult => ({
      success: false,
      error: localizer(context.locale, "tools.execution.unavailable", { tool: toolName }),
    });
    const refreshed = await refreshToolExecutionContext(context);
    if (!refreshed) return unavailable();
    context = refreshed;
    const resolvedArgs =
      context.preparedToolRequest?.name === resolvedToolName && context.preparedToolRequest.args === args
        ? args
        : resolveToolArgs(toolName, args, context.messageIdMap);

    const serverId = context.tomoriState?.server_id;
    if (serverId) {
      try {
        const guildMcpManager = getGuildMcpManager();
        const routing = await guildMcpManager.getGuildMCPRouting(
          serverId,
          guildMcpRouteMode(context.streamContext?.spokenTurn),
          context.provider,
        );
        const current = await refreshToolExecutionContext(context);
        if (!current) return unavailable();
        context = current;
        const builtInSearchOffered = resolvedToolName === "web_search" && context.streamContext?.builtInSearchOffered;
        const route = builtInSearchOffered ? undefined : routing.routes.get(resolvedToolName);
        if (context.isExecutionCancelled?.()) return { success: false };
        const replacementFamily =
          route?.config.server_type === "web_search" || route?.config.server_type === "url_fetcher";
        const replacedBuiltIn =
          (resolvedToolName === "fetch_url" && routing.replaced.has("url_fetcher")) ||
          (resolvedToolName === "web_search" && routing.replaced.has("web_search") && !builtInSearchOffered);
        if (
          (replacementFamily && !configToFeatureFlags(context.tomoriState.config).web_search) ||
          (replacedBuiltIn && !route)
        ) {
          return {
            success: false,
            error: localizer(context.locale, "tools.execution.unavailable", { tool: toolName }),
          };
        }
        if (route) {
          log.info(`Executing guild MCP function: ${resolvedToolName} for server ${serverId}`);
          context = { ...context, progressNoticeState: { attempted: false } };
          onStart?.(route.config.server_type ?? "general");
          const result = await guildMcpManager.executeGuildMCPFunction(
            serverId,
            resolvedToolName,
            resolvedArgs,
            context,
          );
          const executionTime = Date.now() - startTime;

          this.recordExecution({
            toolName: resolvedToolName,
            provider: context.provider,
            serverId: serverId.toString(),
            userId: context.userId,
            parameters: resolvedArgs,
            result,
            executionTime,
            timestamp: new Date(),
          });

          if (result.success) {
            log.success(`Guild MCP function executed successfully: ${resolvedToolName} (${executionTime}ms)`);
          } else {
            log.warn(
              `Guild MCP function execution completed with error: ${resolvedToolName} - ${result.error} (${executionTime}ms)`,
            );
          }

          const { query } = resolvedArgs;
          if (
            result.success ||
            route.config.server_type !== "web_search" ||
            typeof query !== "string" ||
            !query.trim()
          ) {
            return result;
          }
          const { replaced } = await guildMcpManager.getGuildMCPRouting(serverId, "none", context.provider);
          const latest = await refreshToolExecutionContext(context);
          if (!latest || replaced.has("web_search")) return result;
          return await this.executeBuiltInTool("web_search", { query }, latest, Date.now());
        }
      } catch (error) {
        log.warn(`Error checking/executing guild MCP function '${resolvedToolName}':`, error as Error);
        if (!this.getTool(resolvedToolName) || resolvedToolName === "fetch_url" || resolvedToolName === "web_search")
          return unavailable();
        // MCP cannot own other built-ins, but flags may have changed during the failed lookup.
        const current = await refreshToolExecutionContext(context);
        if (!current) return unavailable();
        context = current;
      }
    }

    return this.executeBuiltInTool(resolvedToolName, resolvedArgs, context, startTime, onStart);
  }

  // Aliases and opaque targets must be resolved before reviewing effects, so effect checks see the canonical tool
  // name and real IDs.
  async prepareToolRequest(toolName: string, args: Record<string, unknown>, context: ToolContext) {
    return {
      name: resolveBuiltInToolAlias(toolName),
      args: resolveToolArgs(toolName, structuredClone(args), context.messageIdMap),
    };
  }

  private async executeBuiltInTool(
    toolName: string,
    args: Record<string, unknown>,
    context: ToolContext,
    startTime: number,
    onStart?: () => void,
  ): Promise<ToolResult> {
    if (context.isExecutionCancelled?.()) return { success: false };
    const tool = this.getTool(toolName);

    if (!tool) {
      // Suggesting a tool this turn cannot run only trades the unknown-name error for an
      // availability rejection on the next loop iteration.
      const available = this.getAvailableTools(context.provider, context).map((candidate) => candidate.name);
      const closest = closestToolName(toolName, available);
      const errorResult: ToolResult = {
        success: false,
        error: `Tool '${toolName}' not found. ${closest ? `Did you mean '${closest}'? ` : ""}Available tools: ${available.join(", ")}`,
      };

      log.warn(
        `Tool execution failed - tool not found: ${toolName}. Available: ${Array.from(this.tools.keys()).join(", ")}`,
      );

      return errorResult;
    }

    if (!isBuiltInToolAvailable(tool, context.provider, context)) {
      return { success: false, error: localizer(context.locale, "tools.execution.unavailable", { tool: toolName }) };
    }

    if (
      tool.withActions &&
      typeof args.action === "string" &&
      tool.parameters.properties.action?.enum?.includes(args.action)
    ) {
      const actionFailure = unavailableToolAction(tool, args.action, context);
      if (actionFailure) return actionFailure;
    }

    try {
      if (context.isExecutionCancelled?.()) return { success: false };
      log.info(`Executing built-in tool: ${toolName} (${tool.category}) for provider ${context.provider}`);

      onStart?.();
      const result = await tool.execute(args, context);
      const executionTime = Date.now() - startTime;

      const executionEvent: ToolExecutionEvent = {
        toolName,
        provider: context.provider,
        serverId: context.tomoriState.server_id?.toString() || "unknown",
        userId: context.userId,
        parameters: redactToolParametersForStorage(toolName, args),
        result,
        executionTime,
        timestamp: new Date(),
      };

      this.recordExecution(executionEvent);

      if (result.success) {
        log.success(`Tool executed successfully: ${toolName} (${executionTime}ms)`);
      } else {
        log.warn(`Tool execution completed with error: ${toolName} - ${result.error} (${executionTime}ms)`);
      }

      return result;
    } catch (error) {
      const executionTime = Date.now() - startTime;
      const errorResult: ToolResult = {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      };

      const executionEvent: ToolExecutionEvent = {
        toolName,
        provider: context.provider,
        serverId: context.tomoriState.server_id?.toString() || "unknown",
        userId: context.userId,
        parameters: redactToolParametersForStorage(toolName, args),
        result: errorResult,
        executionTime,
        timestamp: new Date(),
      };

      this.recordExecution(executionEvent);

      log.error(
        `Tool execution threw error: ${toolName} for provider ${context.provider} (${executionTime}ms)`,
        error as Error,
      );

      return errorResult;
    }
  }

  getExecutionHistory(limit = 100): ToolExecutionEvent[] {
    return this.executionHistory.slice(-limit).reverse();
  }

  clearRegistry(): void {
    this.tools.clear();
    this.executionHistory = [];
    log.info("Tool registry cleared");
  }

  getStats(): {
    totalTools: number;
    toolsByCategory: Record<string, number>;
    recentExecutions: number;
    totalExecutions: number;
  } {
    const toolsByCategory: Record<string, number> = {};

    for (const tool of this.tools.values()) {
      toolsByCategory[tool.category] = (toolsByCategory[tool.category] || 0) + 1;
    }

    const recentExecutions = this.executionHistory.filter(
      (event) => Date.now() - event.timestamp.getTime() < 24 * 60 * 60 * 1000,
    ).length;

    return {
      totalTools: this.tools.size,
      toolsByCategory,
      recentExecutions,
      totalExecutions: this.executionHistory.length,
    };
  }

  private validateTool(tool: Tool): void {
    if (!tool.name || tool.name.trim().length === 0) {
      throw new Error("Tool must have a non-empty name");
    }

    if (!tool.description || tool.description.trim().length === 0) {
      throw new Error(`Tool '${tool.name}' must have a description`);
    }

    if (!tool.category) {
      throw new Error(`Tool '${tool.name}' must have a category`);
    }

    if (!tool.parameters?.properties || !Array.isArray(tool.parameters.required)) {
      throw new Error(`Tool '${tool.name}' must have valid parameter schema`);
    }

    if (typeof tool.execute !== "function") {
      throw new Error(`Tool '${tool.name}' must have an execute method`);
    }

    if (typeof tool.isAvailableFor !== "function") {
      throw new Error(`Tool '${tool.name}' must have an isAvailableFor method`);
    }
  }

  private recordExecution(event: ToolExecutionEvent): void {
    this.executionHistory.push(event);

    if (this.executionHistory.length > this.maxHistorySize) {
      this.executionHistory = this.executionHistory.slice(-this.maxHistorySize + 100);
    }
  }
}

export const ToolRegistry = new ToolRegistryImpl();

export function registerTool(tool: Tool): void {
  ToolRegistry.registerTool(tool);
}

export function getAvailableTools(provider: string, context: ToolContext): Tool[] {
  return ToolRegistry.getAvailableTools(provider, context);
}

export function getAvailableToolsForContext(provider: string, stateForContext: ToolStateForContext): Tool[] {
  return ToolRegistry.getAvailableToolsForContext(provider, stateForContext);
}

export async function executeTool(
  toolName: string,
  args: Record<string, unknown>,
  context: ToolContext,
): Promise<ToolResult> {
  return ToolRegistry.executeTool(toolName, args, context);
}

export async function requiresFollowUp(
  functionName: string,
  serverId?: number,
  mode?: GuildMcpRouteMode,
): Promise<boolean> {
  return ToolRegistry.requiresFollowUp(functionName, serverId, mode);
}

export async function getAvailableToolsWithMCP(
  provider: string,
  stateForContext: ToolStateForContext,
  streamingContext?: Pick<StreamingContext<SpokenToolTurn>, "spokenTurn" | "voiceRelay" | "builtInSearchOffered">,
): Promise<AvailableToolsWithMCP> {
  return ToolRegistry.getAvailableToolsWithMCP(provider, stateForContext, streamingContext);
}
