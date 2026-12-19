// Renderers load these files directly because the Alpine prod image installs no system fonts, so fontconfig lookups
// render every glyph as tofu.
import { Resvg } from "@resvg/resvg-js";
import { statSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

export const BUNDLED_FONT_NAME = "Noto Sans JP";
const FONT_REGULAR_PATH = resolve("assets/fonts/NotoSansJP-Regular.ttf");
const FONT_BOLD_PATH = resolve("assets/fonts/NotoSansJP-Bold.ttf");

let cachedRegular: Buffer | null = null;
let cachedBold: Buffer | null = null;

export function hasBundledFonts(): boolean {
  return [FONT_REGULAR_PATH, FONT_BOLD_PATH].every((path) => {
    const file = statSync(path, { throwIfNoEntry: false });
    return file?.isFile() && file.size > 0;
  });
}

export function loadBundledFonts(): { regular: Buffer; bold: Buffer } {
  if (!cachedRegular) cachedRegular = readFileSync(FONT_REGULAR_PATH);
  if (!cachedBold) cachedBold = readFileSync(FONT_BOLD_PATH);
  return { regular: cachedRegular, bold: cachedBold };
}

export function rasterizeSvgWithBundledFonts(svg: string): Buffer {
  // @resvg/resvg-js 2.6.2 accepts an undocumented fontBuffers option but draws the same wrong face for every buffer,
  // so only fontFiles selects the bundled weights.
  const resvg = new Resvg(svg, {
    font: {
      fontFiles: [FONT_REGULAR_PATH, FONT_BOLD_PATH],
      loadSystemFonts: false,
      defaultFontFamily: BUNDLED_FONT_NAME,
    },
  });

  return Buffer.from(resvg.render().asPng());
}
