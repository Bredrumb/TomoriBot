import { BaseTool, type ToolContext, type ToolParameterSchema, type ToolResult } from "@/types/tool/interfaces";
import { localizer } from "@/utils/text/localizer";
import { invalidToolActionArguments } from "@/utils/tools/toolActions";

const RELAY_ERROR_KEYS = {
  unavailable: "tools.relay_to_vc.unavailable",
  interrupted: "tools.relay_to_vc.interrupted",
  wrong_room: "tools.relay_to_vc.wrong_room",
  attempted: "tools.relay_to_vc.attempted",
} as const;

export class RelayToVcTool extends BaseTool {
  name = "relay_to_vc";
  description =
    "Pass the user's request to your current voice call. Your voice persona will respond to the room in character.";
  category = "discord" as const;
  requiresFeatureFlag = "cross_channel_messaging";
  requiresFollowUp = true;
  parameters: ToolParameterSchema = {
    type: "object",
    properties: {
      channel: {
        type: "string",
        description: "The voice channel name or ID. Use your current channel for 'the call you are in'.",
      },
      text: {
        type: "string",
        description:
          "What the user wants you to do or say in the call, up to 2000 characters. Preserve their intent and any exact wording they requested. Sender and source channel are supplied automatically.",
      },
    },
    required: ["channel", "text"],
  };
  isAvailableForContext(_provider: string, context?: ToolContext): boolean {
    const stream = context?.streamContext;
    return (
      !!context?.tomoriState.config.voice_message_enabled &&
      !!context.tomoriState.config.cross_channel_messaging_enabled &&
      !stream?.spokenTurn &&
      !stream?.disableCrossChannelMessage &&
      !!stream?.voiceRelay?.available()
    );
  }
  async execute(args: Record<string, unknown>, context: ToolContext): Promise<ToolResult> {
    const relay = context.streamContext?.voiceRelay;
    if (!relay || !this.isAvailableForContext(context.provider, context))
      return { success: false, error: localizer(context.locale, RELAY_ERROR_KEYS.unavailable) };
    const channel = typeof args.channel === "string" ? args.channel.trim() : "";
    const text = typeof args.text === "string" ? args.text.trim() : "";
    if (!channel || channel.length > 200 || !text || text.length > 2000)
      return invalidToolActionArguments(this, context);
    const status = await relay.deliver(channel, text, context);
    return status === "spoken"
      ? { success: true, data: { status } }
      : { success: false, error: localizer(context.locale, RELAY_ERROR_KEYS[status]), data: { status } };
  }
}
