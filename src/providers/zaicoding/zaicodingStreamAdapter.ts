import { OpenAICompatibleStreamAdapter } from "@/providers/openaiCompatible/openaiCompatibleStreamAdapter";
import type { OpenAICompatibleStreamConfig } from "@/providers/openaiCompatible/openaiCompatibleTypes";
import { normalizeZaiRequestSamplingParams } from "@/providers/zai/zaiRequestParams";
import { applyZaiThinkingRequest } from "@/utils/provider/thinkingControl";

export interface ZaicodingStreamConfig extends OpenAICompatibleStreamConfig {
  endpointUrl: string;
}

export class ZaicodingStreamAdapter extends OpenAICompatibleStreamAdapter {
  constructor() {
    super({
      providerName: "zaicoding",
      adapterName: "ZaicodingStreamAdapter",
      localeNamespace: ["genai", "zai"].join("."),
      errorMessagePrefix: "Z.ai API error",
      preserveReasoningContent: true,
      resolveApiUrl: (config) => {
        if (!config.endpointUrl) {
          throw new Error("Z.ai endpoint URL is required");
        }
        return config.endpointUrl;
      },
      mutateRequestBody: ({ requestBody, config, context }) => {
        applyZaiThinkingRequest(
          requestBody,
          config.model,
          context.tomoriState.config.thinking_level,
          config.forceReason,
        );
        normalizeZaiRequestSamplingParams(requestBody);

        if (Array.isArray(requestBody.tools) && requestBody.tools.length > 0) {
          requestBody.tool_stream = true;
        }
      },
    });
  }
}
