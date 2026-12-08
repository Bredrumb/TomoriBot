# Bundled fonts

**Family:** Noto Sans JP (covers Latin + Japanese kana/kanji).
**License:** SIL Open Font License 1.1 (OFL) — redistribution/bundling permitted.
Full text: https://openfontlicense.org/  •  Source: https://fonts.google.com/noto/specimen/Noto+Sans+JP
**Used by:** `src/utils/image/bundledFonts.ts`, which serves the `/stats generate` infographic
renderer (satori + @resvg/resvg-js) and the markdown table renderer. Satori receives the fonts as
Buffers and resvg loads them by path, so rendering is independent of host fonts (the prod Alpine
image installs none).

## Loaded fonts (the active pair)

- `NotoSansJP-Regular.ttf` — static instance, weight 400.
- `NotoSansJP-Bold.ttf` — static instance, weight 700.

These are the files the renderers load. Register each as its own weight with satori. Pass both
paths to @resvg/resvg-js (`font.fontFiles`, `loadSystemFonts: false`): its undocumented
`font.fontBuffers` option draws the same wrong face for every buffer in v2.6.2.

## Why static instances, not the variable font

Satori's bundled `@shuding/opentype.js` fork **crashes parsing the variable font's `fvar` table**
(`TypeError: undefined is not an object (evaluating 'names[p.parseUShort()]')`), so the variable font
cannot be loaded at all. It is not bundled, because nothing loads it and it would add 9 MB to every
clone.

The two static instances were pinned out of the variable font with `fonttools`, so the OFL family is
unchanged. To regenerate them, download `NotoSansJP-VF.ttf` from the source above into this folder,
run the commands below, and delete the variable font afterwards:

```
python -m fontTools.varLib.instancer assets/fonts/NotoSansJP-VF.ttf wght=400 -o assets/fonts/NotoSansJP-Regular.ttf
python -m fontTools.varLib.instancer assets/fonts/NotoSansJP-VF.ttf wght=700 -o assets/fonts/NotoSansJP-Bold.ttf
```

Full instancing drops the `fvar` table (which is what broke satori) and sets `OS/2.usWeightClass`
to 400 / 700 respectively, yielding plain static TTFs (~5.8 MB each) that satori parses cleanly and
that render true bold (verified: regular vs bold glyph paths differ). Still Noto Sans JP, still OFL,
and far smaller than pan-CJK Noto Sans CJK (~16 MB/weight).
