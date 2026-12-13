import { z } from "zod";
import type { FunctionCall } from "@/types/provider/interfaces";
import type { OpenAIToolImageContentPart } from "@/providers/utils/toolImageContent";
import { redactProviderDetail } from "@/utils/provider/providerErrorMetrics";
import { buildCustomThinkingRequest } from "@/utils/provider/thinkingControl";

export function responsePart(part: OpenAIToolImageContentPart) {
  return part.type === "text"
    ? { type: "input_text", text: part.text }
    : { type: "input_image", image_url: part.image_url.url, detail: "auto" };
}

export function responseReasoning(level?: string | null, forceReason?: boolean) {
  const effort = buildCustomThinkingRequest(undefined, level, forceReason).reasoning_effort;
  return effort ? { reasoning: { effort } } : {};
}

export function responseTools(tools?: Array<Record<string, unknown>>) {
  if (!tools?.length) return {};
  return {
    tools: tools.map((tool) => {
      const { name, description, parameters } = tool.function as {
        name: string;
        description?: string;
        parameters: unknown;
      };
      return { type: "function", name, description, parameters, strict: false };
    }),
    include: ["reasoning.encrypted_content"],
    parallel_tool_calls: false,
  };
}

const outputItem = z.discriminatedUnion("type", [
  z.object({ type: z.literal("reasoning") }).passthrough(),
  z
    .object({
      type: z.literal("message"),
      role: z.literal("assistant"),
      content: z.array(
        z.discriminatedUnion("type", [
          z.object({ type: z.literal("output_text"), text: z.string() }).passthrough(),
          z.object({ type: z.literal("refusal") }).passthrough(),
        ]),
      ),
    })
    .passthrough(),
  z
    .object({
      type: z.literal("function_call"),
      status: z.literal("completed").optional(),
      name: z.string().min(1),
      call_id: z.string().min(1),
      arguments: z.string(),
    })
    .passthrough(),
]);

export class ResponsesRefusal extends Error {}

export function decodeResponsesOutput(raw: unknown, tools?: Array<{ name: string }>) {
  const parsed = z.array(outputItem).safeParse(raw);
  if (!parsed.success) throw new Error("Invalid Responses output items");
  const output = parsed.data;
  const calls: FunctionCall[] = [];
  let text = "";
  for (const item of output) {
    if (item.type === "message") {
      for (const part of item.content) {
        if (part.type === "refusal") throw new ResponsesRefusal();
        text += part.text;
      }
    }
    if (item.type !== "function_call") continue;
    if (!tools?.some((tool) => tool.name === item.name) || calls.some((call) => call.id === item.call_id)) {
      throw new Error("Unexpected Responses function call");
    }
    let args: unknown;
    try {
      args = JSON.parse(item.arguments);
    } catch {
      throw new Error("Invalid Responses function arguments");
    }
    if (!args || typeof args !== "object" || Array.isArray(args))
      throw new Error("Expected a function argument object");
    calls.push({ id: item.call_id, name: item.name, args: args as Record<string, unknown> });
  }
  return { calls, output, text };
}

export function responsesErrorDetail(detail: string, apiKey: string, input: unknown[]) {
  if (/"encrypted_content"\s*:/.test(detail) || /"type"\s*:\s*"reasoning"/.test(detail)) {
    return "[REDACTED]";
  }
  for (const item of input) {
    if (!item || typeof item !== "object" || !("type" in item) || item.type !== "reasoning") continue;
    if (
      "encrypted_content" in item &&
      typeof item.encrypted_content === "string" &&
      item.encrypted_content &&
      detail.includes(item.encrypted_content)
    ) {
      return "[REDACTED]";
    }
  }
  return redactProviderDetail(detail, apiKey);
}
