import { describe, expect, it } from "bun:test";
import {
  buildImageSearchDeliveryMessage,
  buildImageSearchTextFallback,
  IMAGE_MIN_SIZE_BYTES,
} from "@/tools/restAPIs/imageSearchResults";

describe("image search result shaping", () => {
  const delivery = { query: "sunset", sentCount: 3, messageId: "1122466889988776655", providerPhrase: "" };

  it("reports the delivered count, query and message ID without reposting image URLs", () => {
    const message = buildImageSearchDeliveryMessage(delivery);

    expect(message).toMatch(/\b3\b/);
    expect(message).toContain(delivery.query);
    expect(message).toContain(delivery.messageId);
    expect(message).not.toMatch(/https?:\/\//i);
  });

  it("includes the supplied provider phrase and appends the note after the headline", () => {
    const providerPhrase = " via SearXNG";
    const note = "Four images were filtered out.";
    const plain = buildImageSearchDeliveryMessage(delivery);
    const message = buildImageSearchDeliveryMessage({ ...delivery, providerPhrase, note });

    expect(plain).not.toContain("SearXNG");
    expect(message).toContain(providerPhrase);
    expect(message).toEndWith(note);
    expect(message).toContain(delivery.messageId);
  });

  it("reports a fully filtered engine as a successful text fallback", () => {
    const formattedResults = "1. Example result";
    const message = "Showing result links instead.";
    expect(
      buildImageSearchTextFallback({
        message,
        formattedResults,
        filteredCount: 5,
      }),
    ).toMatchObject({
      success: true,
      lookupText: formattedResults,
      message,
      data: {
        results: formattedResults,
        imagesFiltered: 5,
        status: "text_fallback",
      },
    });
  });

  it("keeps the shared minimum image size positive", () => {
    // A zero floor would admit the placeholder images the check exists to reject.
    expect(IMAGE_MIN_SIZE_BYTES).toBeGreaterThan(0);
  });
});
