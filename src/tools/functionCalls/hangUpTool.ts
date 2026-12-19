import { BaseTool, type ToolContext, type ToolParameterSchema, type ToolResult } from "@/types/tool/interfaces";
import { localizer } from "@/utils/text/localizer";

export class HangUpTool extends BaseTool {
  name = "hang_up";
  description =
    "End the current voice call. Call this directly to use your prepared goodbye, or say one short farewell first.";
  category = "discord" as const;
  voiceOnly = true;
  requiresFeatureFlag = "voice_message";
  parameters: ToolParameterSchema = { type: "object", properties: {}, required: [] };

  async execute(_args: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
    if (context.abortSignal?.aborted || !context.streamContext?.spokenTurn?.requestHangUp?.()) {
      return { success: false, error: localizer(context.locale, "tools.execution.unavailable", { tool: this.name }) };
    }
    return { success: true, endTurn: true };
  }
}
