import type { TextRequestFormat } from "@/utils/provider/customTextEndpointSupport";
import { generateConversationSummaryForProvider } from "@/providers/utils/providerFeatureExecutors";
import type { CompactSummaryMode } from "@/types/misc/compact";
import type { TokenUsage } from "@/utils/text/tokenEstimate";
import type { ConversationContext } from "./types";

export async function generateCompactSummary(params: {
  summaryType: CompactSummaryMode;
  providerName: string;
  apiKey: string;
  model: string;
  endpointUrl?: string;
  textRequestFormat?: TextRequestFormat;
  context: ConversationContext;
  supplementaryContext: string;
  systemPrompt: string;
  analyzeImages: boolean;
  onUsage?: (usage: TokenUsage) => void;
}) {
  const images = params.analyzeImages
    ? params.context.imageReferences.map((img) => ({ url: img.url, mimeType: img.mimeType }))
    : undefined;

  return await generateConversationSummaryForProvider({
    providerName: params.providerName,
    apiKey: params.apiKey,
    model: params.model,
    textRequestFormat: params.textRequestFormat,
    endpointUrl: params.endpointUrl,
    systemPrompt: params.systemPrompt,
    userPrompt: buildPrompt(params.context, params.supplementaryContext, params.summaryType),
    images,
    onUsage: params.onUsage,
  });
}

function buildPrompt(
  context: ConversationContext,
  supplementaryContext: string,
  summaryType: CompactSummaryMode,
): string {
  const sections: string[] = [];
  if (context.existingSummary) {
    sections.push(
      "EXISTING SUMMARY:",
      context.existingSummary,
      "Keep the facts in this summary unless newer messages contradict them. Add the new events.\n",
    );
  }
  sections.push("MAIN CONTEXT (chronological):", context.conversationText || "(no recent messages)");
  if (context.imageReferences.length > 0) {
    sections.push(
      "\nIMAGE REFERENCES:",
      context.imageReferences.map((img) => `${img.label}: ${img.source}`).join("\n"),
    );
  }
  if (supplementaryContext) sections.push("\nSUPPLEMENTARY CONTEXT:", supplementaryContext);
  if (summaryType === "conversation") sections.push("\nPlease keep the summary under 3500 characters.");
  return sections.join("\n");
}
