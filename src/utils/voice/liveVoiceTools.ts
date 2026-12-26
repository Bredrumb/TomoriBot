import { z } from "zod";
import type { VoiceChannel } from "discord.js";
import type { TomoriState } from "@/types/db/schema";
import type { SpokenToolTurn, ToolContext } from "@/types/tool/interfaces";
import type { LiveFunctionCall } from "@/providers/google/geminiLive";
import { getGoogleToolAdapter } from "@/providers/google/googleToolAdapter";
import { assembleToolsForContext } from "@/tools/assembly";
import { getAvailableToolsForProvider } from "@/tools/availability";
import { ToolRegistry } from "@/tools/toolRegistry";
import { getCachedAllPersonas } from "@/utils/cache/tomoriStateCache";
import { getCachedUserRow } from "@/utils/cache/userCache";
import { takeEnhancedContextItem } from "@/utils/chat/pendingEnhancedContext";
import { log } from "@/utils/misc/logger";
import { getDeliberateToolIntentResult, resolveDeliberateToolMode } from "@/utils/tools/deliberateToolMode";
import { resolveToolsEnabled } from "@/utils/tools/toolUseGate";
import { VOICE_TOOL_NAMES } from "@/utils/voice/voiceTurnRouting";
import { getGuildMcpManager } from "@/utils/mcp/guildMcpManager";

export async function createLiveVoiceTools(
  room: VoiceChannel,
  speakerId: string,
  persona: TomoriState,
  userId: number | null,
  locale: string,
  current: () => boolean,
  hangUp: () => void,
) {
  const lifetime = Promise.withResolvers<null>();
  const audiences: Array<() => boolean> = [];
  const audienceAllowed = () => audiences.every((allows) => allows());
  let privateHistory = false;
  let turn:
    | {
        check: () => Promise<boolean>;
        text: (signal: AbortSignal) => Promise<string | undefined>;
        channelPost: NonNullable<SpokenToolTurn["channelPost"]>;
      }
    | undefined;
  const spokenTurn: SpokenToolTurn = {
    minimal: false,
    canPublishText: async () => false,
    replyHeard: lifetime.promise,
    registerChannelLookAudience(check, privateReply) {
      audiences.push(check);
      privateHistory ||= privateReply;
    },
  };
  const context: ToolContext = {
    channel: room,
    client: room.client,
    guildId: room.guild.id,
    userId: speakerId,
    internalUserId: userId ?? undefined,
    activePersonaId: persona.persona_id ?? undefined,
    provider: "google",
    tomoriState: persona,
    locale,
    suppressProgressNotices: true,
    suppressFailureNotices: true,
    streamContext: { disableYouTubeProcessing: true, spokenTurn },
  };
  const candidates = VOICE_TOOL_NAMES.flatMap((name) => ToolRegistry.getTool(name) ?? []);
  let tools = resolveToolsEnabled({ llm: { has_tools: true }, config: persona.config }, true)
    ? getAvailableToolsForProvider(candidates, "google", context)
    : [];
  if (tools.some((tool) => tool.name === "fetch_url" || tool.name === "web_search")) {
    const replaced = await getGuildMcpManager()
      .getGuildMCPRouting(persona.server_id, "none", "google")
      .then(
        (routing) => routing.replaced,
        () => new Set(["url_fetcher", "web_search"]),
      );
    tools = tools.filter(
      (tool) =>
        !(tool.name === "fetch_url" && replaced.has("url_fetcher")) &&
        !(tool.name === "web_search" && replaced.has("web_search")),
    );
  }
  tools = await assembleToolsForContext(tools, {
    provider: "google",
    state: {
      server_id: String(persona.server_id),
      config: persona.config,
      llm: persona.llm,
      activePersonaHasElevenlabsVoice: Boolean(
        persona.speech_voice_id || persona.speech_voice_sample_id || persona.speech_voice_design_prompt,
      ),
    },
  });
  const parameters = new Map(
    tools.map((tool) => [
      tool.name,
      z.fromJSONSchema({ ...tool.parameters, additionalProperties: false } as z.core.JSONSchema.JSONSchema),
    ]),
  );
  function logFailure(name: string, reason: string) {
    log.warn(
      "Gemini Live tool failed",
      undefined,
      {
        serverId: persona.server_id,
        errorType: "GeminiLiveToolFailed",
        metadata: { tool: parameters.has(name) ? name : "unknown", reason },
      },
      { retain: true },
    );
  }
  return {
    declarations: tools.length
      ? [
          {
            functionDeclarations: tools.map((tool) => {
              if (tool.name === "hang_up")
                return { name: tool.name, description: "End this voice call when the speaker asks to hang up." };
              const declaration = getGoogleToolAdapter().convertTool(tool);
              if (tool.name === "interact_with_channel")
                declaration.description =
                  "Read recent text posts in a server channel, or post a message there when the speaker asks.";
              return declaration;
            }),
          },
        ]
      : [],
    audienceAllowed,
    logFailure,
    begin(check: () => Promise<boolean>, text: (signal: AbortSignal) => Promise<string | undefined>) {
      turn = { check, text, channelPost: {} };
    },
    end() {
      turn = undefined;
    },
    close() {
      turn = undefined;
      lifetime.resolve(null);
    },
    async execute(call: LiveFunctionCall, signal: AbortSignal): Promise<Record<string, unknown>> {
      const source = turn;
      const failed = (reason: string, error: unknown = "Tool unavailable for this voice turn.") => {
        if (!signal.aborted) logFailure(call.name, reason);
        return { error };
      };
      const active = () => source === turn && !signal.aborted && current() && audienceAllowed();
      if (!source || !active()) return failed("inactive_turn");
      const schema = parameters.get(call.name);
      if (!schema) return failed("undeclared_tool");
      if (!schema.safeParse(call.args).success)
        return failed("invalid_arguments", "Arguments do not match this tool's declaration.");
      if (!(await source.check())) return failed("access_denied");
      const [personas, user] = await Promise.all([getCachedAllPersonas(room.guild.id), getCachedUserRow(speakerId)]);
      const latest = personas.find((current) => current.persona_id === persona.persona_id);
      if (
        !latest ||
        (userId !== null && user?.user_id !== userId) ||
        latest.persona_lineage_id !== persona.persona_lineage_id ||
        !resolveToolsEnabled({ llm: { has_tools: true }, config: latest.config }, true)
      )
        return failed("configuration_changed");
      if (
        resolveDeliberateToolMode(latest.config.deliberate_tool_mode, user?.personal_deliberate_tool_mode ?? "follow")
      ) {
        const allowed = getDeliberateToolIntentResult(
          await source.text(signal),
          latest.config.deliberate_tool_triggers,
          true,
        ).allowedToolNames;
        if (!allowed.includes(call.name) && !(call.name === "manage_task" && allowed.includes("create_task")))
          return failed("deliberate_tool_mode");
      }
      if (!active()) return failed("inactive_turn");
      const result = await ToolRegistry.executeTool(call.name, call.args, {
        ...context,
        tomoriState: latest,
        abortSignal: signal,
        isExecutionCancelled: () => !active(),
        streamContext: {
          disableYouTubeProcessing: true,
          abortSignal: signal,
          spokenTurn: {
            ...spokenTurn,
            channelPost: source.channelPost,
            canSendChannelMessage: () => !privateHistory && active(),
            requestHangUp: active,
          },
        },
      });
      if (call.name === "hang_up" && result.success && active()) hangUp();
      if (!active() || !(await source.check()) || !active()) return failed("result_access_lost");
      if (
        call.name === "interact_with_channel" &&
        result.success &&
        typeof result.data === "object" &&
        result.data &&
        "pending_context_key" in result.data &&
        typeof result.data.pending_context_key === "string"
      ) {
        const item = takeEnhancedContextItem(result.data.pending_context_key);
        const posts = item?.parts.flatMap((part) => (part.type === "text" ? [part.text] : []));
        return posts?.length ? { posts } : failed("missing_channel_text");
      }
      if (!result.success)
        return failed(
          "execution_failed",
          call.name === "interact_with_channel" && result.data ? result.data : "Tool execution failed.",
        );
      return getGoogleToolAdapter().convertResult(result);
    },
  };
}
