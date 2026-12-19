import { ContextItemTag, type StructuredContextItem } from "@/types/misc/context";

export function systemContextItem(sentences: readonly string[]): StructuredContextItem {
  return {
    role: "user",
    metadataTag: ContextItemTag.DIALOGUE_HISTORY,
    parts: [{ type: "text", text: `[System: ${sentences.filter(Boolean).join(" ")}]` }],
  };
}
