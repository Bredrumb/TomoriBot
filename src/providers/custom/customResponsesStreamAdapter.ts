import { z } from "zod";
import { buildCustomHeaders } from "@/providers/custom/customOpenAICompatibleUtils";
import {
  decodeResponsesOutput,
  responsePart,
  responseReasoning,
  responsesErrorDetail,
  ResponsesRefusal,
  responseTools,
} from "@/providers/custom/customResponses";
import {
  CustomStreamAdapter,
  resolveOpenCodeSessionId,
  type CustomStreamConfig,
} from "@/providers/custom/customStreamAdapter";
import { normalizeOpenAICompatibleProviderError } from "@/providers/openaiCompatible/openaiCompatibleErrorFormatter";
import { convertImagePartToOpenAIContentPart } from "@/providers/openaiCompatible/openaiCompatibleMessageBuilder";
import { streamOpenAICompatibleSseChunks } from "@/providers/openaiCompatible/openaiCompatibleSse";
import { createParameterRecovery } from "@/providers/utils/paramDegradation";
import { relocateAssistantMediaContextItems } from "@/providers/utils/strictChatCompat";
import { resolveToolCallId } from "@/providers/utils/toolCallIds";
import { inlineToolResponseImage } from "@/providers/utils/toolImageContent";
import {
  BaseStreamAdapter,
  type ProcessedChunk,
  type ProviderError,
  type RawStreamChunk,
  type StreamContext,
} from "@/types/stream/interfaces";
import { customTextUrl } from "@/utils/provider/customTextEndpointSupport";
import { readProviderErrorBody } from "@/utils/provider/providerErrorMetrics";
import { beginProviderRequest } from "@/utils/provider/providerRequestHook";
import { isParamDisabled } from "@/utils/provider/samplingControl";
import { acquireTextModelLease } from "@/utils/provider/textModelComfyUiHandoff";
import { resolveToolsEnabled } from "@/utils/tools/toolUseGate";
import { getEndpointRemotePolicy } from "@/utils/security/remoteUrlSecurity";
import { fetchUserRemoteUrl } from "@/utils/security/userRemoteFetch";
import { isPromptSystemItem } from "@/utils/text/context/promptLayout";
import { localizer } from "@/utils/text/localizer";

type Batch = ReturnType<typeof decodeResponsesOutput>;
type Item = Record<string, unknown>;

async function contextInput(context: StreamContext, seesImages: boolean) {
  const input: Item[] = [];
  const instructions: string[] = [];
  for (const item of relocateAssistantMediaContextItems(context.contextItems)) {
    const text = item.parts
      .filter((part) => part.type === "text")
      .map((part) => part.text)
      .join("\n");
    if (isPromptSystemItem(item)) {
      if (text) instructions.push(text);
    } else if (item.role === "model") {
      if (text) input.push({ role: "assistant", content: text });
    } else if (item.role === "user") {
      const content = [];
      for (const part of item.parts) {
        if (part.type === "text") content.push(responsePart(part));
        else if (part.type === "image" && seesImages) {
          const image = await convertImagePartToOpenAIContentPart(part);
          if (image) content.push(responsePart(image));
        } else if (part.type === "image" || part.type === "video") {
          content.push({ type: "input_text", text: "[Attachment unavailable to this model.]" });
        }
      }
      if (content.length) input.push({ role: "user", content });
    }
  }
  if (instructions.length) input.unshift({ role: "system", content: instructions.join("\n\n") });
  return input;
}

const eventSchema = z.object({
  type: z.string(),
  output_index: z.number().int().nonnegative().optional(),
  item_id: z.string().optional(),
  delta: z.unknown().optional(),
  arguments: z.string().optional(),
  item: z.record(z.string(), z.unknown()).optional(),
  response: z
    .object({
      status: z.string().optional(),
      usage: z.unknown().nullish(),
      output: z.array(z.unknown()).optional(),
      error: z.unknown().nullish(),
      incomplete_details: z.object({ reason: z.string() }).nullish(),
    })
    .optional(),
  message: z.string().optional(),
  code: z.union([z.string(), z.number()]).nullish(),
  param: z.string().nullish(),
  error: z.unknown().optional(),
});

export class CustomResponsesStreamAdapter extends BaseStreamAdapter {
  // Keep opaque reasoning private to this attempt because tool history is also used for reviews and snapshots.
  readonly #batches = new Map<string, Batch>();

  constructor() {
    super({ name: "custom", version: "1", supportsFunctionCalling: true });
  }

  protected override providerErrorStatName(context?: StreamContext) {
    return context?.tomoriState.llm.llm_provider ?? "custom";
  }

  handleProviderError(error: unknown): ProviderError {
    if (error instanceof ResponsesRefusal) {
      return { type: "content_blocked", message: "Responses refusal", code: "content_blocked", retryable: false };
    }
    return normalizeOpenAICompatibleProviderError(error, { errorMessagePrefix: "Custom Responses API" });
  }

  createErrorDescription(error: ProviderError, locale: string): string | null {
    if (error.code === "405" || error.code === "501") {
      return localizer(locale, "commands.providers.text_route_unsupported", { route: "/responses", code: error.code });
    }
    return new CustomStreamAdapter().createErrorDescription(error, locale);
  }

  processChunk(chunk: RawStreamChunk): ProcessedChunk {
    if (chunk.metadata?.error)
      return { type: "error", ...(chunk.data as { error: ProviderError }), metadata: chunk.metadata };
    return chunk.data as ProcessedChunk;
  }

  async *startStream(config: CustomStreamConfig, context: StreamContext): AsyncGenerator<RawStreamChunk> {
    const signal = context.abortSignal;
    const history = context.functionInteractionHistory ?? [];
    const seesImages = Boolean(config.seesImages && context.tomoriState.llm.sees_images);
    const tools = responseTools(
      resolveToolsEnabled(context.tomoriState, context.tomoriState.llm.has_tools) ? config.tools : undefined,
    );
    const usedIds = new Set<string>();
    const input: Item[] = [];
    let release: (() => void) | undefined;
    let usage: unknown;
    try {
      signal?.throwIfAborted();
      if (!history.length) this.#batches.clear();
      const replayed = new Set<Batch>();
      for (const [index, entry] of history.entries()) {
        const call = entry.functionCall;
        const call_id = resolveToolCallId(call.id, index, "call", usedIds);
        const batch = this.#batches.get(call_id);
        if (batch) {
          if (!replayed.has(batch)) input.push(...batch.output);
          replayed.add(batch);
        } else {
          input.push({ type: "function_call", name: call.name, call_id, arguments: JSON.stringify(call.args ?? {}) });
        }
        const output = JSON.stringify(entry.functionResponse);
        const images = seesImages ? (entry.imageMetadata?.imageUrls ?? []) : [];
        if (images.length) {
          const parts: Item[] = [{ type: "input_text", text: output }];
          for (const image of images) parts.push(responsePart(await inlineToolResponseImage(image, "custom")));
          input.push({ type: "function_call_output", call_id, output: parts });
        } else {
          input.push({ type: "function_call_output", call_id, output });
        }
      }
      signal?.throwIfAborted();
      for (const batch of replayed) {
        const pending = batch.calls.find((call) => call.id && !usedIds.has(call.id));
        if (pending) {
          if (!tools.tools?.some((tool) => tool.name === pending.name)) throw new Error("Function no longer available");
          yield this.createRawChunk({ type: "function_call", functionCall: pending });
          return;
        }
      }

      release = await acquireTextModelLease(config.customConnectionId, signal);
      input.unshift(...(await contextInput(context, seesImages)));
      const url = customTextUrl(config.endpointUrl, "responses");
      const headers = buildCustomHeaders(config.apiKey);
      const session = resolveOpenCodeSessionId(config.endpointUrl, {
        channelId: context.channel.id,
        personaId: context.tomoriState.persona_id,
      });
      if (session) headers["x-opencode-session"] = session;
      const recovery = createParameterRecovery(
        {
          model: config.model,
          input,
          store: false,
          stream: true,
          max_output_tokens: config.maxOutputTokens,
          ...(!isParamDisabled(config.disabledParams, "temperature") && { temperature: config.temperature }),
          ...(!isParamDisabled(config.disabledParams, "topP") && config.topP !== undefined && { top_p: config.topP }),
          ...responseReasoning(context.tomoriState.config.thinking_level, config.forceReason),
          ...tools,
        },
        {
          provider: "custom",
          model: config.model,
          endpoint: url,
          connectionId: config.customConnectionId,
          apiKey: config.apiKey,
        },
        new Set([
          "model",
          "input",
          "store",
          "stream",
          "tools",
          "include",
          "parallel_tool_calls",
          "max_output_tokens",
          "reasoning",
        ]),
      );
      let body = recovery.initialBody;
      attempts: while (true) {
        signal?.throwIfAborted();
        const hold = await beginProviderRequest({ apiKey: config.apiKey, path: new URL(url).pathname, body });
        let completed = false;
        try {
          signal?.throwIfAborted();
          const response = await fetchUserRemoteUrl(
            url,
            { method: "POST", headers, body: JSON.stringify(body), signal },
            getEndpointRemotePolicy(),
          );
          if (!response.ok) {
            hold?.reportCost(0);
            const message = responsesErrorDetail(
              await readProviderErrorBody(response, config.apiKey),
              config.apiKey,
              input,
            );
            const retry = recovery.retry(body, { statusCode: response.status, message });
            if (retry) {
              body = retry.body;
              continue;
            }
            throw new Error(`HTTP ${response.status}: ${message}`);
          }
          const items = new Map<number, Item>();
          const fragments = new Map<number, string>();
          let committed = false;
          let refused = false;
          let sentText = false;
          for await (const raw of streamOpenAICompatibleSseChunks<unknown>(response)) {
            signal?.throwIfAborted();
            context.onStreamProgress?.();
            const parsed = eventSchema.safeParse(raw);
            if (!parsed.success) throw new Error("Malformed Responses event");
            const event = parsed.data;
            const { output_index: index, item, response: result } = event;
            if (event.type !== "error" && !event.type.startsWith("response.")) continue;
            const type = event.type.replace(/^response\./, "");
            usage = result?.usage ?? usage;
            if (type === "error" || type === "failed" || type === "cancelled" || result?.error) {
              const message = responsesErrorDetail(
                JSON.stringify(
                  result?.error ?? event.error ?? { message: event.message, param: event.param, code: event.code },
                ),
                config.apiKey,
                input,
              );
              const statusCode = Number(event.code) || null;
              const retry = !committed && !usage && recovery.retry(body, { statusCode, message });
              if (retry) {
                body = retry.body;
                continue attempts;
              }
              throw new Error(statusCode ? `HTTP ${statusCode}: ${message}` : message);
            }
            if (type === "output_text.delta" && typeof event.delta === "string" && event.delta) {
              committed = true;
              sentText = true;
              yield this.createRawChunk({ type: "text", content: event.delta });
            } else if (type.startsWith("refusal.")) {
              committed = true;
              refused = true;
            } else if (type.startsWith("reasoning")) {
              committed = true;
            } else if (type === "output_item.added" || type === "output_item.done") {
              if (index === undefined || !item) throw new Error("Invalid output item");
              if (item.type !== "message" || type.endsWith(".done")) committed = true;
              const previous = items.get(index);
              if (previous?.id && item.id && previous.id !== item.id) throw new Error("Responses item ID changed");
              items.set(index, { ...previous, ...item });
            } else if (type.startsWith("function_call_arguments.")) {
              committed = true;
              if (index === undefined) throw new Error("Missing function output index");
              const target = items.get(index);
              if (
                target &&
                (target.type !== "function_call" || (target.id && event.item_id && target.id !== event.item_id))
              ) {
                throw new Error("Mismatched function output item");
              }
              if (type.endsWith(".delta") && typeof event.delta === "string") {
                fragments.set(index, (fragments.get(index) ?? "") + event.delta);
              } else if (event.arguments !== undefined) fragments.set(index, event.arguments);
            } else if (type === "incomplete" || type === "completed") {
              if (refused || result?.incomplete_details?.reason === "content_filter") throw new ResponsesRefusal();
              if (type === "incomplete" && result?.incomplete_details?.reason === "max_output_tokens") {
                yield this.createRawChunk({ type: "done", metadata: { usage, finishReason: "length" } });
                return;
              }
              if (type !== "completed" || !result || (result.status && result.status !== "completed")) {
                throw new Error("Incomplete Responses result");
              }
              const output =
                result.output ??
                [...items.entries()]
                  .sort(([a], [b]) => a - b)
                  .map(([i, value]) => {
                    if (value.type === "function_call" && !value.arguments && fragments.has(i)) {
                      return { ...value, arguments: fragments.get(i) };
                    }
                    return value;
                  });
              const batch = decodeResponsesOutput(output, tools.tools);
              for (const call of batch.calls) {
                if (!call.id || usedIds.has(call.id)) throw new Error("Repeated function call ID");
                this.#batches.set(call.id, batch);
              }
              completed = true;
              recovery.commit(body);
              if (!sentText && batch.text) yield this.createRawChunk({ type: "text", content: batch.text });
              const first = batch.calls[0];
              yield this.createRawChunk(
                first
                  ? { type: "function_call", functionCall: first, metadata: { usage } }
                  : { type: "done", metadata: { usage, finishReason: "stop" } },
              );
              return;
            }
          }
          throw new Error("Responses stream ended without a terminal event");
        } finally {
          if (usage && typeof usage === "object" && "cost" in usage && typeof usage.cost === "number")
            hold?.reportCost(usage.cost);
          hold?.release(completed);
        }
      }
    } catch (error) {
      if (signal?.aborted) return;
      const safeError = error instanceof SyntaxError ? new Error("Invalid Responses event JSON") : error;
      yield this.createProviderErrorChunk(safeError, context, { usage });
    } finally {
      release?.();
    }
  }
}
