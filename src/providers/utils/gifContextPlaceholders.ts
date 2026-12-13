import type { StreamContext } from "@/types/stream/interfaces";

// Production skips GIF decoding to save memory, and only Tenor URLs are kept in the placeholder because their path
// slugs carry usable context.
export function buildGifUrlPlaceholder(uri: string): string {
  if (uri.includes("tenor.com")) {
    return `[System: This message contains a GIF from Tenor: ${uri}. GIF processing disabled in production.]`;
  }
  return "[System: This message contains a GIF. GIF processing disabled in production.]";
}

export function buildInlineGifPlaceholder(): string {
  return "[System: This context contains inline GIF data. GIF processing disabled in production.]";
}

export interface GifToolHintInput {
  mediaId?: string;
  messageId?: string;
  messageIdMap?: StreamContext["messageIdMap"];
  subject: "a GIF" | "inline GIF data";
}

export function buildGifToolHint({ mediaId, messageId, messageIdMap, subject }: GifToolHintInput): string {
  const id = mediaId ?? (messageId ? (messageIdMap?.register(messageId, "media") ?? messageId) : "unknown");
  return `[System: This message contains ${subject} (${id}). Use process_gif with this media ID if needed for context.]`;
}
