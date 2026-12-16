import satori from "satori";
import { BUNDLED_FONT_NAME, loadBundledFonts, rasterizeSvgWithBundledFonts } from "@/utils/image/bundledFonts";
import type { VNode } from "@/utils/stats/statsInfographic";

export async function renderCardToPng(node: VNode, width: number, height: number): Promise<Buffer> {
  const { regular, bold } = loadBundledFonts();

  const element = { ...node, key: null };
  const svg = await satori(element, {
    width,
    height,
    fonts: [
      { name: BUNDLED_FONT_NAME, data: regular, weight: 400, style: "normal" },
      { name: BUNDLED_FONT_NAME, data: bold, weight: 700, style: "normal" },
    ],
  });

  return rasterizeSvgWithBundledFonts(svg);
}
