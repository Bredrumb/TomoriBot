import { z } from "zod";
import { redactProviderDetail } from "@/utils/provider/providerErrorMetrics";

const count = z.number().int().nonnegative().safe().optional().catch(undefined);
const responseSchema = z.object({
  id: z
    .string()
    .regex(/^[a-zA-Z0-9_.:-]{1,200}$/)
    .optional()
    .catch(undefined),
  stop_reason: z.unknown().optional(),
  choices: z
    .array(z.object({ finish_reason: z.unknown().optional() }))
    .optional()
    .catch(undefined),
  usage: z
    .object({
      prompt_tokens: count,
      completion_tokens: count,
      completion_tokens_details: z.object({ reasoning_tokens: count }).optional().catch(undefined),
    })
    .optional()
    .catch(undefined),
});

const finishReasonSchema = z
  .enum([
    "stop",
    "length",
    "content_filter",
    "tool_calls",
    "function_call",
    "insufficient_system_resource",
    "error",
    "end_turn",
    "max_tokens",
    "stop_sequence",
    "tool_use",
    "pause_turn",
    "refusal",
    "STOP",
    "MAX_TOKENS",
    "SAFETY",
    "RECITATION",
    "LANGUAGE",
    "OTHER",
    "BLOCKLIST",
    "PROHIBITED_CONTENT",
    "SPII",
    "MALFORMED_FUNCTION_CALL",
    "IMAGE_SAFETY",
    "UNEXPECTED_TOOL_CALL",
    "unknown",
  ])
  .catch("unknown");

export type CompactEmptyResponseDiagnostics = ReturnType<typeof readCompactEmptyResponseDiagnostics>;

export function readCompactEmptyResponseDiagnostics(response: unknown, maxOutputTokens: number, apiKey: string) {
  const { data } = responseSchema.safeParse(response);
  return {
    choicePresent: data?.choices?.[0] !== undefined,
    finishReason: finishReasonSchema.parse(data?.choices?.[0]?.finish_reason ?? data?.stop_reason),
    inputTokens: data?.usage?.prompt_tokens,
    outputTokens: data?.usage?.completion_tokens,
    reasoningTokens: data?.usage?.completion_tokens_details?.reasoning_tokens,
    maxOutputTokens,
    providerRequestId: data?.id ? redactProviderDetail(data.id, apiKey) : undefined,
  };
}
