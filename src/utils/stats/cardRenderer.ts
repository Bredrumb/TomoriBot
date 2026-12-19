import satori from "satori";
import type { ChatInputCommandInteraction } from "discord.js";
import { replyInfoEmbed } from "@/utils/discord/ui/embeds";
import { ColorCode } from "@/utils/misc/logger";
import {
  BUNDLED_FONT_NAME,
  hasBundledFonts,
  loadBundledFonts,
  rasterizeSvgWithBundledFonts,
} from "@/utils/image/bundledFonts";
import type { VNode } from "@/utils/stats/statsInfographic";

export async function checkCardFonts(interaction: ChatInputCommandInteraction, locale: string): Promise<boolean> {
  if (hasBundledFonts()) return true;
  await replyInfoEmbed(interaction, locale, {
    titleKey: "commands.stats.generate.fonts_missing_title",
    descriptionKey: "commands.stats.generate.fonts_missing_description",
    color: ColorCode.WARN,
  });
  return false;
}

export async function renderCardToPng(node: VNode, width: number, height: number): Promise<Buffer> {
  const { regular, bold } = loadBundledFonts();

  const svg = await satori(node, {
    width,
    height,
    fonts: [
      { name: BUNDLED_FONT_NAME, data: regular, weight: 400, style: "normal" },
      { name: BUNDLED_FONT_NAME, data: bold, weight: 700, style: "normal" },
    ],
  });

  return rasterizeSvgWithBundledFonts(svg);
}
