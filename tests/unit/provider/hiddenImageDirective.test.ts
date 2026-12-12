import { describe, expect, it } from "bun:test";
import { buildHiddenImageDirective } from "@/utils/provider/hiddenImageTurn";

const BASE = {
  presetLabel: "Character Focus",
  presetInstruction: "Frame the main character.",
  aspectRatio: "3:4",
  naiOrientation: "portrait",
} as const;

describe("buildHiddenImageDirective", () => {
  it("only suggests tag lookup when enabled and always requests the same image tool", () => {
    for (const lookupEnabled of [true, false]) {
      const directive = buildHiddenImageDirective({ ...BASE, lookupEnabled });
      expect(directive.includes("danbooru_search_tags")).toBe(lookupEnabled);
      expect(directive).toContain("generate_image");
      expect(directive).not.toContain("generate_image_nai");
    }
  });
});
