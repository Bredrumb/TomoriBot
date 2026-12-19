# Bundled fonts

Run `bun run setup:assets` to install [Noto Sans JP](https://fonts.google.com/noto/specimen/Noto+Sans+JP)
from the TomoriAssets release pinned in `assets.manifest.json`. The two font files use the
[SIL Open Font License 1.1](OFL.txt). Keep the license with any copies.

The stats card and Markdown table renderers share `src/utils/image/bundledFonts.ts`.

## Font weights

- `NotoSansJP-Regular.ttf` (weight 400)
- `NotoSansJP-Bold.ttf` (weight 700)

Register each weight separately with satori. Pass both paths to @resvg/resvg-js with
`font.fontFiles` and `loadSystemFonts: false`. In v2.6.2, `font.fontBuffers` draws the same
face for both weights.

## Regenerate the static fonts

Satori's bundled `@shuding/opentype.js` crashes when it parses the variable font's
`fvar` table. Static fonts omit that table.

To regenerate the two files, download `NotoSansJP-VF.ttf` into the `fonts/` folder of
TomoriAssets and run these commands from that repository's root.

```sh
python -m fontTools.varLib.instancer fonts/NotoSansJP-VF.ttf wght=400 -o fonts/NotoSansJP-Regular.ttf
python -m fontTools.varLib.instancer fonts/NotoSansJP-VF.ttf wght=700 -o fonts/NotoSansJP-Bold.ttf
```

Remove the variable font before packaging. Publish a new TomoriAssets release and copy
its manifest into TomoriBot.
