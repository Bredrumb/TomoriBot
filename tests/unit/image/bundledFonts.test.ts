import { describe, expect, it } from "bun:test";
import sharp from "sharp";
import { BUNDLED_FONT_NAME, rasterizeSvgWithBundledFonts } from "@/utils/image/bundledFonts";

function textSvg(text: string, weight = 400): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="60"><rect width="240" height="60" fill="#000"/><text x="10" y="45" font-family="${BUNDLED_FONT_NAME}" font-size="32" font-weight="${weight}" fill="#fff">${text}</text></svg>`;
}

async function inkOf(png: Buffer): Promise<number> {
  const { data } = await sharp(png).greyscale().raw().toBuffer({ resolveWithObject: true });
  return data.reduce((sum, value) => sum + value, 0);
}

describe("rasterizeSvgWithBundledFonts", () => {
  it("draws distinct Latin and CJK glyphs instead of identical tofu", async () => {
    for (const [first, second] of [
      ["ab", "cd"],
      ["日本", "語文"],
    ]) {
      const firstPng = rasterizeSvgWithBundledFonts(textSvg(first));
      const secondPng = rasterizeSvgWithBundledFonts(textSvg(second));

      expect(await inkOf(firstPng)).toBeGreaterThan(0);
      expect(firstPng.equals(secondPng)).toBe(false);
    }
  });

  it("selects the bold face for font-weight 700", async () => {
    const regularInk = await inkOf(rasterizeSvgWithBundledFonts(textSvg("Bold ooo", 400)));
    const boldInk = await inkOf(rasterizeSvgWithBundledFonts(textSvg("Bold ooo", 700)));

    expect(boldInk).toBeGreaterThan(regularInk);
  });
});
