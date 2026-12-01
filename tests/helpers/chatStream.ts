import { humanizerSettingsFromDegree } from "@/constants/humanizer";
import type { ProcessedChunk, StreamConfig, StreamContext, StreamProvider } from "@/types/stream/interfaces";
import type { ChatTurnContext } from "@/utils/chat/types";
import { StreamOrchestrator } from "@/utils/discord/streamOrchestrator";
import { buildStreamContext } from "@/utils/provider/streamContext";

export type ChatStreamStep = ProcessedChunk | (() => void);
const FixtureStreamOrchestrator = StreamOrchestrator;

export const chatStreamConfig: StreamConfig = {
  model: "fixture",
  apiKey: "",
  temperature: 1,
  maxMessageLength: 1950,
  flushBufferSize: 1000,
  flushBufferSizeCodeBlock: 15000,
  inactivityTimeoutMs: 10000,
  baseTypeSpeedMsPerChar: 0,
  maxTypingTimeMs: 0,
  minVisibleTypingDurationMs: 0,
  humanizer: humanizerSettingsFromDegree(1),
  emojiUsageEnabled: false,
};

export function runChatStream(context: ChatTurnContext, steps: ChatStreamStep[]) {
  const provider: StreamProvider = {
    async *startStream() {
      for (const step of steps) {
        if (typeof step === "function") step();
        else yield { provider: "fixture", data: step };
      }
    },
    processChunk: (chunk) => chunk.data as ProcessedChunk,
    handleProviderError: () => ({ type: "unknown", retryable: false, message: "Fixture failure" }),
    createErrorDescription: () => null,
    getProviderInfo: () => ({ name: "fixture", version: "1", supportsStreaming: true, supportsFunctionCalling: true }),
  };
  const streamContext = buildStreamContext({
    provider: "fixture",
    channel: context.channel as StreamContext["channel"],
    client: context.client,
    tomoriState: context.tomoriState,
    contextItems: context.contextItems,
    currentTurnModelParts: [],
    streamingContext: context.streamingContext,
  });
  return new FixtureStreamOrchestrator().streamToDiscord(provider, chatStreamConfig, streamContext);
}
