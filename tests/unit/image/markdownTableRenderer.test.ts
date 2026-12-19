import { describe, expect, it, spyOn } from "bun:test";
import * as fonts from "@/utils/image/bundledFonts";
import sharp from "sharp";
import { BUNDLED_FONT_NAME, rasterizeSvgWithBundledFonts } from "@/utils/image/bundledFonts";
import { layoutMarkdownTable, renderMarkdownTableToPng } from "@/utils/image/markdownTableRenderer";
import { extractMarkdownTableSegments, type ParsedMarkdownTable } from "@/utils/text/markdownTable";

const CANVAS_WIDTH = 2000;

function parseTable(markdown: string): ParsedMarkdownTable {
  const segment = extractMarkdownTableSegments(markdown).find((candidate) => candidate.type === "table");
  if (segment?.type !== "table") throw new Error("fixture is not a markdown table");
  return segment.table;
}

async function inkWidth(line: string, fontSize: number, fontWeight: number): Promise<number> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${CANVAS_WIDTH}" height="60"><rect width="${CANVAS_WIDTH}" height="60" fill="#000"/><text x="0" y="45" font-family="${BUNDLED_FONT_NAME}" font-size="${fontSize}" font-weight="${fontWeight}" fill="#fff">${line}</text></svg>`;
  const { data, info } = await sharp(rasterizeSvgWithBundledFonts(svg))
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });

  let rightmost = -1;
  for (let index = 0; index < data.length; index++) {
    if (data[index] > 0) rightmost = Math.max(rightmost, index % info.width);
  }
  return rightmost + 1;
}

it("falls back to text delivery when the fonts are missing", async () => {
  const availability = spyOn(fonts, "hasBundledFonts").mockReturnValue(false);
  try {
    const table = parseTable("| Key | Value |\n|---|---|\n| A | B |");
    expect(await renderMarkdownTableToPng(table)).toBeNull();
  } finally {
    availability.mockRestore();
  }
});

describe("layoutMarkdownTable", () => {
  it("wraps Japanese cells within their column content width", async () => {
    const table = parseTable(
      [
        "| 項目名 | 説明 | 備考とメモ |",
        "|---|---|---|",
        "| 日本語の長い項目名がここに入ります | これは列幅を大きく超える非常に長い日本語の説明文で、句読点（、。）や全角記号も含みます。 | 短い |",
        "| ＡＢＣ全角英字 | 次の行も同じく長い説明文です。表の列からはみ出さずに折り返されることを確認します。 | 備考欄にもそれなりに長い文章を入れて折り返しを発生させます |",
      ].join("\n"),
    );
    const { columnContentWidths, wrappedHeader, wrappedRows } = layoutMarkdownTable(table);

    expect(wrappedRows.some((row) => row.some((lines) => lines.length > 1))).toBe(true);

    const overflows: string[] = [];
    for (const [columnIndex, lines] of wrappedHeader.entries()) {
      for (const line of lines) {
        const width = await inkWidth(line, 24, 700);
        if (width > columnContentWidths[columnIndex]) overflows.push(`header "${line}": ${width}`);
      }
    }
    for (const row of wrappedRows) {
      for (const [columnIndex, lines] of row.entries()) {
        for (const line of lines) {
          const width = await inkWidth(line, 22, 400);
          if (width > columnContentWidths[columnIndex]) overflows.push(`body "${line}": ${width}`);
        }
      }
    }

    expect(overflows).toEqual([]);
  });
});
