import { customTextUrl } from "@/utils/provider/customTextEndpointSupport";
import { localizer } from "@/utils/text/localizer";
import { createHash, randomUUID } from "node:crypto";
import { OpenAICompatibleStreamAdapter } from "@/providers/openaiCompatible/openaiCompatibleStreamAdapter";
import type { OpenAICompatibleStreamConfig } from "@/providers/openaiCompatible/openaiCompatibleTypes";
import { GemmaToolCallParser } from "@/providers/custom/customGemmaToolParser";
import { GemmaThinkingParser, GEMMA_THINKING_PARSER_ENABLED } from "@/providers/custom/customGemmaThinkingParser";
import type {
  ProviderError,
  ProcessedChunk,
  RawStreamChunk,
  StreamConfig,
  StreamContext,
} from "@/types/stream/interfaces";
import type { ThoughtLogEntry } from "@/types/provider/interfaces";
import { log } from "@/utils/misc/logger";
import { buildCustomThinkingRequest } from "@/utils/provider/thinkingControl";
import {
  abortKoboldCppGeneration,
  acquireTextModelLease,
  isKoboldCppEndpoint,
} from "@/utils/provider/textModelComfyUiHandoff";
import { VerbatimToolCallParser, getVerbatimToolCallMaxBufferChars } from "@/utils/tools/verbatimToolCallParser";
import { resolveToolsEnabled } from "@/utils/tools/toolUseGate";
import { buildCustomProviderName, parseCustomProvider } from "@/utils/provider/customProviderUtils";

const GEMMA_TOOL_PARSER_ENABLED = (process.env.CUSTOM_GEMMA_TOOL_PARSER_ENABLED ?? "true").toLowerCase() !== "false";

export interface CustomStreamConfig extends OpenAICompatibleStreamConfig {
  endpointUrl: string;
  numCtx?: number | null;
}

export const CUSTOM_PROVIDER_PLACEHOLDER_API_KEY = "custom-endpoint-configured";

export class CustomStreamAdapter extends OpenAICompatibleStreamAdapter {
  private readonly gemmaThinkingParser = new GemmaThinkingParser();
  private readonly gemmaParser = new GemmaToolCallParser();
  private koboldGenkey?: string;
  private verbatimParser: VerbatimToolCallParser | null = null;

  constructor() {
    super({
      providerName: "custom",
      adapterName: "CustomStreamAdapter",
      localeNamespace: ["genai", "custom"].join("."),
      errorMessagePrefix: "Custom endpoint error",
      placeholderApiKey: CUSTOM_PROVIDER_PLACEHOLDER_API_KEY,
      mandatoryBodyKeys: ["genkey"],
      // Some endpoints emit "\n{persona}:" right after </think>, so omit the request stop string for the local guard.
      includePersonaSpeakerStop: false,
      resolveApiUrl: (config) => customTextUrl((config as CustomStreamConfig).endpointUrl, "chat-completions"),
      shouldRetryWithoutStop: (statusCode, errorText) => {
        if (statusCode !== 400 && statusCode !== 422) {
          return false;
        }

        const normalized = errorText.toLowerCase();
        const mentionsStop = normalized.includes("stop");
        const indicatesUnsupportedParam =
          normalized.includes("unsupported") ||
          normalized.includes("unknown") ||
          normalized.includes("invalid") ||
          normalized.includes("not allowed") ||
          normalized.includes("unrecognized");

        return mentionsStop && indicatesUnsupportedParam;
      },
      // Chatmock silently strips system-role turns before Codex CLI, so match by URL and inject a user turn.
      supportsSystemRole: (apiUrl) => !isChatmockEndpoint(apiUrl),
      mutateHeaders: ({ headers, config, context }) => {
        const sessionId = resolveOpenCodeSessionId((config as CustomStreamConfig).endpointUrl, {
          channelId: context.channel.id,
          personaId: context.tomoriState.persona_id,
        });
        if (sessionId) {
          headers["x-opencode-session"] = sessionId;
        }
      },
      mutateRequestBody: ({ requestBody, config, context }) => {
        const customConfig = config as CustomStreamConfig;
        if (this.koboldGenkey) requestBody.genkey = this.koboldGenkey;
        if (customConfig.numCtx != null) {
          // Send both options.num_ctx and max_context_length because degradation drops whichever a server rejects.
          requestBody.options = {
            ...((requestBody.options as Record<string, unknown>) ?? {}),
            num_ctx: customConfig.numCtx,
          };
          requestBody.max_context_length = customConfig.numCtx;
          log.info(
            `CustomStreamAdapter: Injecting num_ctx=${customConfig.numCtx} (options.num_ctx + max_context_length)`,
          );
        }

        const thinkingRequest = buildCustomThinkingRequest(
          customConfig.endpointUrl,
          context.tomoriState.config.thinking_level,
          customConfig.forceReason,
        );
        if (thinkingRequest.think !== undefined) {
          requestBody.think = thinkingRequest.think;
          log.info(`CustomStreamAdapter: Applying Ollama think=${thinkingRequest.think}`);
        }
        if (thinkingRequest.reasoning_effort) {
          requestBody.reasoning_effort = thinkingRequest.reasoning_effort;
        }
      },
    });
  }

  override createErrorDescription(error: ProviderError, locale: string): string | null {
    if (error.code === "405" || error.code === "501") {
      return localizer(locale, "commands.providers.text_route_unsupported", {
        route: "/chat/completions",
        code: error.code,
      });
    }
    return super.createErrorDescription(error, locale);
  }

  override async *startStream(
    config: StreamConfig,
    context: StreamContext,
  ): AsyncGenerator<RawStreamChunk, void, unknown> {
    // Hold the lease per stream round so early function-call returns release it before a ComfyUI tool runs.
    const { customConnectionId, endpointUrl, apiKey } = config as CustomStreamConfig;
    const signal = context.abortSignal;
    const releaseModel = await acquireTextModelLease(customConnectionId, signal);
    let abortRequest: Promise<void> | undefined;
    const cancelGeneration = () => {
      if (this.koboldGenkey) abortRequest = abortKoboldCppGeneration(endpointUrl, apiKey, this.koboldGenkey);
    };
    try {
      if (context.spokenTextTap && signal && (await isKoboldCppEndpoint(endpointUrl, apiKey, signal))) {
        signal.throwIfAborted();
        // KoboldCpp aborts by generation key so a cancelled voice turn cannot stop another user's request.
        this.koboldGenkey = randomUUID();
        signal.addEventListener("abort", cancelGeneration, { once: true });
      }
      signal?.throwIfAborted();
      this.configureVerbatimToolCallParser(config, context);
      yield* super.startStream(config, context);
    } finally {
      signal?.removeEventListener("abort", cancelGeneration);
      await abortRequest;
      releaseModel();
      this.koboldGenkey = undefined;
      this.verbatimParser = null;
    }
  }

  protected override providerErrorStatName(context?: StreamContext): string {
    const parsed = parseCustomProvider(context?.tomoriState?.llm?.llm_provider ?? "");
    return parsed ? buildCustomProviderName(parsed.connectionId) : super.providerErrorStatName(context);
  }

  // KoboldCPP leaves Gemma 4 thinking and tool tokens in raw delta.content when a tool call follows, so the thinking
  // parser must run before the tool parser.
  override processChunk(chunk: RawStreamChunk): ProcessedChunk {
    const base = super.processChunk(chunk);

    if (!GEMMA_TOOL_PARSER_ENABLED && !this.verbatimParser) {
      return base;
    }

    if (base.type === "done") {
      const thinkFlush =
        GEMMA_TOOL_PARSER_ENABLED && GEMMA_THINKING_PARSER_ENABLED
          ? this.gemmaThinkingParser.flush()
          : { visibleText: "", thoughts: [] };
      const { pendingText, functionCall } = GEMMA_TOOL_PARSER_ENABLED
        ? this.gemmaParser.flush()
        : { pendingText: "", functionCall: null };
      const allThoughts = mergeThoughts(base.thoughts, thinkFlush.thoughts);

      if (functionCall) {
        log.info("CustomStreamAdapter: Flushed truncated Gemma tool call at stream end");
        return { ...base, type: "function_call", functionCall, thoughts: allThoughts };
      }

      const flushedText = thinkFlush.visibleText + (pendingText ?? "");
      const verbatimResult = this.feedVerbatimParser(flushedText);
      const verbatimFlush = this.verbatimParser?.flush() ?? { pendingText: "", functionCall: null };
      const visibleFlushText = verbatimResult.visibleText + verbatimFlush.pendingText;

      if (verbatimResult.functionCall || verbatimFlush.functionCall) {
        return {
          ...base,
          type: "function_call",
          functionCall: verbatimResult.functionCall ?? verbatimFlush.functionCall ?? undefined,
          thoughts: allThoughts,
        };
      }

      if (visibleFlushText) {
        log.info(`CustomStreamAdapter: Flushing ${visibleFlushText.length} held-back chars at stream end`);
        return { ...base, type: "text", content: visibleFlushText, thoughts: allThoughts };
      }

      return { ...base, thoughts: allThoughts };
    }

    if (base.type !== "text" || typeof base.content !== "string" || base.content.length === 0) {
      return base;
    }

    const thinkResult =
      GEMMA_TOOL_PARSER_ENABLED && GEMMA_THINKING_PARSER_ENABLED
        ? this.gemmaThinkingParser.feed(base.content)
        : { visibleText: base.content, thoughts: [] };
    const allThoughts = mergeThoughts(base.thoughts, thinkResult.thoughts);

    const toolResult = GEMMA_TOOL_PARSER_ENABLED
      ? this.gemmaParser.feed(thinkResult.visibleText)
      : { visibleText: thinkResult.visibleText, functionCall: null };

    if (toolResult.functionCall) {
      return { ...base, type: "function_call", functionCall: toolResult.functionCall, thoughts: allThoughts };
    }

    const verbatimResult = this.feedVerbatimParser(toolResult.visibleText);
    if (verbatimResult.functionCall) {
      return { ...base, type: "function_call", functionCall: verbatimResult.functionCall, thoughts: allThoughts };
    }

    return { ...base, content: verbatimResult.visibleText, thoughts: allThoughts };
  }

  private configureVerbatimToolCallParser(config: StreamConfig, context: StreamContext): void {
    this.verbatimParser = null;

    const tools = Array.isArray(config.tools) ? config.tools : [];
    const enabled = Boolean(
      context.tomoriState.llm.verbatim_tool_calling &&
        resolveToolsEnabled(context.tomoriState, context.tomoriState.llm.has_tools) &&
        tools.length > 0,
    );
    if (!enabled) {
      return;
    }

    const parser = new VerbatimToolCallParser({
      tools,
      maxBufferChars: getVerbatimToolCallMaxBufferChars(),
    });
    if (!parser.hasTools) {
      log.warn("CustomStreamAdapter: Verbatim tool-calling enabled, but no parseable OpenAI-compatible tools found");
      return;
    }

    this.verbatimParser = parser;
    log.info(`CustomStreamAdapter: Verbatim tool-calling parser enabled for ${tools.length} tool(s)`);
  }

  private feedVerbatimParser(text: string): {
    visibleText: string;
    functionCall: ProcessedChunk["functionCall"] | null;
  } {
    if (!this.verbatimParser || !text) {
      return { visibleText: text, functionCall: null };
    }

    return this.verbatimParser.feed(text);
  }
}

function mergeThoughts(a: ThoughtLogEntry[] | undefined, b: ThoughtLogEntry[]): ThoughtLogEntry[] | undefined {
  if ((!a || a.length === 0) && b.length === 0) return undefined;
  return [...(a ?? []), ...b];
}

const CHATMOCK_PORT = process.env.CHATMOCK_PORT ?? "8000";

// Loopback plus CHATMOCK_PORT matching is intentionally narrow because other local backends (Ollama, KoboldCPP, LM
// Studio) use different default ports.
function isChatmockEndpoint(apiUrl: string): boolean {
  try {
    const { hostname, port } = new URL(apiUrl);
    const isLoopback = hostname === "127.0.0.1" || hostname === "localhost" || hostname === "::1";
    return isLoopback && port === CHATMOCK_PORT;
  } catch {
    return false;
  }
}

// OpenCode Go and Zen require a stable per-conversation session ID, so channel and persona are deterministically
// hashed instead of leaking raw Discord snowflakes.
export function resolveOpenCodeSessionId(
  endpointUrl: string,
  conversation: { channelId: string; personaId: number | null | undefined },
): string | null {
  try {
    const { hostname, pathname } = new URL(endpointUrl);
    if (hostname !== "opencode.ai" || !pathname.startsWith("/zen/")) return null;
  } catch {
    return null;
  }
  return createHash("sha256")
    .update(`${conversation.channelId}:${conversation.personaId ?? "none"}`)
    .digest("hex")
    .slice(0, 32);
}
