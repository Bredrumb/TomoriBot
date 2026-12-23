import { mock, spyOn } from "bun:test";
import type { CallableTool } from "@google/genai";
import type { GuildMcpServerRow } from "@/types/db/schema";
import type { GuildMCPConnection } from "@/types/tool/mcpTypes";
import { clearGuildMcpConfigCache } from "@/utils/cache/guildMcpConfigCache";
import { mcpRepository } from "@/utils/db/repositories/McpRepository";
import { getGuildMcpManager } from "@/utils/mcp/guildMcpManager";

export function enableGuildMcp(toolName: string, serverType: GuildMcpServerRow["server_type"] = null) {
  const manager = getGuildMcpManager();
  const { pool } = manager as unknown as { pool: Map<string, GuildMCPConnection> };
  const row: GuildMcpServerRow = {
    guild_mcp_id: 1,
    server_id: 1,
    name: "library",
    url: "https://library.example/mcp",
    key_version: 1,
    is_enabled: true,
    server_type: serverType,
  };
  const callableTool: CallableTool = {
    tool: async () => ({ functionDeclarations: [{ name: toolName }] }),
    callTool: async () => [],
  };
  const callTool = mock(async (_call: { name: string; arguments: Record<string, unknown> }) => ({
    content: [{ type: "text", text: "fixture result" }],
  }));
  const load = spyOn(mcpRepository, "loadGuildMcpConfigsResult").mockResolvedValue({ status: "fresh", configs: [row] });
  const connect = spyOn(manager, "getRegisteredTool").mockImplementation(async () => {
    pool.set(`${row.server_id}:${row.name}`, {
      guildMcpId: 1,
      serverId: row.server_id,
      name: row.name,
      client: { callTool },
      callableTool,
      functionNames: [toolName],
      connectedAt: 0,
      lastUsedAt: 0,
    });
    return callableTool;
  });
  pool.clear();
  clearGuildMcpConfigCache();
  return {
    callTool,
    connect,
    [Symbol.dispose]() {
      connect.mockRestore();
      load.mockRestore();
      pool.clear();
      clearGuildMcpConfigCache();
    },
  };
}
