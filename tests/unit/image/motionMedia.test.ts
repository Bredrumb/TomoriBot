import { expect, it } from "bun:test";
import sharp from "sharp";
import { DEFAULT_MOTION_VIEWER_SETTINGS } from "@/types/motionViewer";
import { processMotionMedia } from "@/utils/media/motionViewer";
import { useEnvSandbox } from "../../helpers/env";

useEnvSandbox(["MAX_GIF_SIZE_MB"]);

it("blocks oversized GIFs and videos before decoding even with a larger saved server limit", async () => {
  process.env.MAX_GIF_SIZE_MB = "1";
  const content = Buffer.alloc(1024 * 1024 + 128).toString("base64");
  for (const [mime, isGif] of [
    ["image/gif", true],
    ["video/mp4", false],
  ] as const) {
    await expect(
      processMotionMedia(`data:${mime};base64,${content}`, isGif, {
        ...DEFAULT_MOTION_VIEWER_SETTINGS,
        maxInputMb: 80,
      }),
    ).rejects.toMatchObject({ code: "size" });
  }
});

const partialGif =
  "data:image/gif;base64,R0lGODlhIAAYAIEAAP8AAAAAAAAAAAAAACH5BAQKAAAALAAAAAAgABgAAAgvAAEIHEiwoMGDCBMqXMiwocOHECNKnEixosWLGDNq3Mixo8ePIEOKHEmypMmNAQEAIfkEDR4AAgAsEgAGAA0ADACB/wAAAAD/AAAAAAAACBcAAwgcSLCgwYMIEypcyLChw4cQIw4MCAAh+QQFPAACACwCAAYAHQAMAIEA/wD/AAAAAAAAAAAIRwABCBxIcKCAgwESKlyosKBDgQcFMJyY8KHDiBQnWiyIMePCjQQ7eqwIEiLCkSRLihxZ0qRElAFaAljpUSbNjDZPosz5EmVAADs=";

async function rgbAt(data: string, x: number, y: number) {
  const { data: pixels, info } = await sharp(Buffer.from(data, "base64"))
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const start = (info.width * y + x) * info.channels;
  return Array.from(pixels.subarray(start, start + 3));
}

it("composites partial GIF patches at their offsets and restores the previous canvas after disposal", async () => {
  const frames = await processMotionMedia(partialGif, true, DEFAULT_MOTION_VIEWER_SETTINGS);
  expect(frames.map((frame) => frame.label.match(/\d+:\d+\.\d+/)?.[0])).toEqual(["0:00.000", "0:00.100", "0:00.400"]);
  for (const [i, x, channel] of [
    [0, 24, 0],
    [1, 24, 2],
    [1, 8, 0],
    [2, 24, 0],
    [2, 8, 1],
  ]) {
    const pixel = await rgbAt(frames[i].data, x, 12);
    expect(pixel[channel]).toBeGreaterThan(200);
    expect(pixel[(channel + 1) % 3]).toBeLessThan(55);
  }
  expect(await sharp(Buffer.from(frames[1].data, "base64")).metadata()).toMatchObject({ width: 32, height: 24 });
});

it("returns the GIF endpoints in one bounded sheet when its grid budget has two cells", async () => {
  const sheets = await processMotionMedia(partialGif, true, {
    ...DEFAULT_MOTION_VIEWER_SETTINGS,
    gifMode: "grid",
    framesPerGrid: 2,
    maxGrids: 1,
    gridResolution: 256,
  });
  expect(sheets).toHaveLength(1);
  expect(sheets[0].label.match(/\d+:\d+\.\d+/g)).toEqual(["0:00.000", "0:00.100", "0:00.400", "0:01.000"]);
  const metadata = await sharp(Buffer.from(sheets[0].data, "base64")).metadata();
  expect(Math.max(metadata.width, metadata.height)).toBeLessThanOrEqual(256);
  expect((await rgbAt(sheets[0].data, 70, 12))[1]).toBeGreaterThan(200);
});

it("samples GIFs by frame index and keeps the selected frames' own display spans in the smallest 16-cell grid", async () => {
  const delay = Array.from({ length: 24 }, (_, i) => (i === 2 ? 500 : 100));
  const raw = Buffer.concat(delay.map((_, i) => Buffer.alloc(64 * 48 * 3, Buffer.from([220, i % 2 ? 25 : 160, 10]))));
  const gif = await sharp(raw, { raw: { width: 64, height: 48 * delay.length, pageHeight: 48, channels: 3 } })
    .gif({ delay })
    .toBuffer();
  const [sheet] = await processMotionMedia(`data:image/gif;base64,${gif.toString("base64")}`, true, {
    ...DEFAULT_MOTION_VIEWER_SETTINGS,
    gifMode: "grid",
    gridResolution: 256,
    framesPerGrid: 16,
    maxGrids: 1,
  });
  const times = sheet.label.match(/\d+:\d+\.\d+/g);
  expect(times).toHaveLength(32);
  expect(times?.slice(0, 4)).toEqual(["0:00.000", "0:00.100", "0:00.200", "0:00.700"]);
  expect(times?.slice(-2)).toEqual(["0:02.700", "0:02.800"]);
  const metadata = await sharp(Buffer.from(sheet.data, "base64")).metadata();
  expect(Math.max(metadata.width, metadata.height)).toBeLessThanOrEqual(256);
});

it.each([
  { rate: 4, framesPerColor: 3, times: ["0:00.250", "0:01.000", "0:01.750", "0:02.500"] },
  { rate: 80, framesPerColor: 60, times: ["0:00.375", "0:01.125", "0:01.875", "0:02.625"] },
])("renders sampled colors in chronological rows across sheets at $rate FPS", async ({
  rate,
  framesPerColor,
  times,
}) => {
  const colors = [
    [255, 0, 0],
    [0, 255, 0],
    [0, 0, 255],
    [255, 255, 255],
  ];
  const input = Buffer.concat(colors.map((rgb) => Buffer.alloc(framesPerColor * 24 * 16 * 3, Buffer.from(rgb))));
  const child = Bun.spawn(
    [
      "ffmpeg",
      "-v",
      "error",
      "-f",
      "rawvideo",
      "-pixel_format",
      "rgb24",
      "-video_size",
      "24x16",
      "-framerate",
      String(rate),
      "-i",
      "pipe:0",
      "-threads",
      "1",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "frag_keyframe+empty_moov",
      "-f",
      "mp4",
      "pipe:1",
    ],
    { stdin: input, stdout: "pipe", stderr: "ignore" },
  );
  const video = Buffer.from(await new Response(child.stdout).arrayBuffer());
  expect(await child.exited).toBe(0);
  const sheets = await processMotionMedia(`data:video/mp4;base64,${video.toString("base64")}`, false, {
    ...DEFAULT_MOTION_VIEWER_SETTINGS,
    framesPerGrid: 2,
    maxGrids: 2,
    gridResolution: 256,
  });
  expect(sheets).toHaveLength(2);
  expect(sheets.flatMap((sheet) => sheet.label.match(/\d+:\d+\.\d+/g) ?? [])).toEqual([...times]);
  for (const [i, color] of colors.entries()) {
    const pixel = await rgbAt(sheets[Math.floor(i / 2)].data, i % 2 ? 77 : 26, 8);
    for (const [channel, value] of pixel.entries()) expect(Math.abs(value - color[channel])).toBeLessThan(35);
  }
});

it("rejects playlist inputs before any frame is produced", async () => {
  const manifest = Buffer.from("#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\nsegment.ts\n#EXT-X-ENDLIST");
  await expect(
    processMotionMedia(`data:video/mp4;base64,${manifest.toString("base64")}`, false, DEFAULT_MOTION_VIEWER_SETTINGS),
  ).rejects.toMatchObject({ code: "unsupported" });
});

it("releases the decoder slot after cancellation", async () => {
  const controller = new AbortController();
  const first = processMotionMedia(partialGif, true, DEFAULT_MOTION_VIEWER_SETTINGS, controller.signal);
  await expect(processMotionMedia(partialGif, true, DEFAULT_MOTION_VIEWER_SETTINGS)).rejects.toMatchObject({
    code: "busy",
  });
  controller.abort();
  await expect(first).rejects.toBe(controller.signal.reason);
  expect((await processMotionMedia(partialGif, true, DEFAULT_MOTION_VIEWER_SETTINGS)).length).toBeGreaterThan(0);
});
