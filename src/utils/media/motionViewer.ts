import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import sharp, { type OverlayOptions } from "sharp";
import { effectiveMotionViewerFileLimit, type MotionViewerSettings } from "@/types/motionViewer";
import { extractMotionStills, MotionMediaError, sampleMotionTimeline } from "@/utils/media/motionDecoder";
import { safeDownload } from "@/utils/security/safeDownload";

export { MotionMediaError };

const INDIVIDUAL_FRAME_LIMIT = 10;
const INDIVIDUAL_MAX_EDGE = 800;
const configuredTimeout = Number.parseInt(process.env.GIF_PROCESSING_TIMEOUT_MS ?? "", 10);
const PROCESSING_TIMEOUT_MS = Number.isFinite(configuredTimeout)
  ? Math.min(120_000, Math.max(1000, configuredTimeout))
  : 30_000;
const CAPTION_FONT = resolve("assets/fonts/NotoSansJP-Regular.ttf");
let processing = false;

interface MotionImage {
  data: string;
  mimeType: "image/jpeg";
  label: string;
}

function timestamp(time: number): string {
  const ms = Math.max(0, Math.round(time * 1000));
  const seconds = String(Math.floor(ms / 1000) % 60).padStart(2, "0");
  return `${Math.floor(ms / 60_000)}:${seconds}.${String(ms % 1000).padStart(3, "0")}`;
}

function gridLayout(count: number, resolution: number, isGif: boolean) {
  const columns = Math.ceil(Math.sqrt(count));
  const rows = Math.ceil(count / columns);
  const gap = Math.max(1, Math.round(resolution / 240));
  const width = Math.floor((resolution - (columns + 1) * gap) / columns);
  const font = Math.max(8, Math.min(38, Math.round(width * 0.046)));
  const caption = Math.ceil(font * (isGif ? 2.8 : 1.65));
  const height = Math.floor((resolution - (rows + 1) * gap) / rows) - caption;
  return { columns, gap, width, height, font, caption };
}

async function renderGrid(
  paths: string[],
  labels: string[],
  layout: ReturnType<typeof gridLayout>,
  signal: AbortSignal,
): Promise<MotionImage> {
  const { columns, gap } = layout;
  const frames = await Promise.all(
    paths.map(async (path) => {
      const input = await readFile(path, { signal });
      const { width, height } = await sharp(input).metadata();
      return { input, width, height };
    }),
  );
  const cellWidth = Math.min(layout.width, Math.max(50, ...frames.map((frame) => frame.width)));
  const font = Math.max(8, Math.min(layout.font, Math.round(cellWidth * 0.046)));
  const caption = Math.ceil((layout.caption * font) / layout.font);
  const cellHeight = Math.max(...frames.map((frame) => frame.height));
  const usedColumns = Math.min(columns, frames.length);
  const rows = Math.ceil(frames.length / columns);
  const width = gap + usedColumns * (cellWidth + gap);
  const height = gap + rows * (cellHeight + caption + gap);
  const layers: OverlayOptions[] = [];
  for (const [i, frame] of frames.entries()) {
    const x = gap + (i % columns) * (cellWidth + gap);
    const y = gap + Math.floor(i / columns) * (cellHeight + caption + gap);
    const text = labels[i].length * font * 0.65 > cellWidth ? labels[i].replace(" - ", "\n") : labels[i];
    layers.push(
      {
        input: frame.input,
        left: x + Math.floor((cellWidth - frame.width) / 2),
        top: y + Math.floor((cellHeight - frame.height) / 2),
      },
      {
        input: {
          text: {
            text: `<span foreground="#f6f7ee">${text}</span>`,
            font: `Noto Sans JP ${font}`,
            fontfile: CAPTION_FONT,
            width: cellWidth,
            height: caption,
            rgba: true,
          },
        },
        left: x,
        top: y + cellHeight,
      },
    );
  }
  signal.throwIfAborted();
  const image = await sharp({ create: { width, height, channels: 3, background: "#141719" } })
    .composite(layers)
    .jpeg({ quality: 80 })
    .toBuffer();
  return {
    data: image.toString("base64"),
    mimeType: "image/jpeg",
    label: `Frames in reading order: ${labels.join(", ")}`,
  };
}

export async function processMotionMedia(
  url: string,
  isGif: boolean,
  settings: MotionViewerSettings,
  signal?: AbortSignal,
): Promise<MotionImage[]> {
  signal?.throwIfAborted();
  if (processing) throw new MotionMediaError("busy");
  const deadline = AbortSignal.timeout(PROCESSING_TIMEOUT_MS);
  const stop = signal ? AbortSignal.any([signal, deadline]) : deadline;
  processing = true;
  let directory: string | undefined;
  try {
    const maxSizeMB = effectiveMotionViewerFileLimit(settings.maxInputMb);
    if (maxSizeMB === 0) throw new MotionMediaError("size");
    const download = await safeDownload(url, {
      maxSizeMB,
      timeoutMs: PROCESSING_TIMEOUT_MS,
      externalSignal: stop,
    });
    if (!download.success || !download.buffer) {
      if (download.error === "size_exceeded") throw new MotionMediaError("size");
      if (download.error === "timeout") throw new MotionMediaError("timeout");
      throw new MotionMediaError("download");
    }
    directory = await mkdtemp(join(tmpdir(), "tomori-motion-"));
    const input = join(directory, "source");
    await writeFile(input, download.buffer, { mode: 0o600, signal: stop });
    const individual = isGif && settings.gifMode === "individual";
    const budget = individual ? INDIVIDUAL_FRAME_LIMIT : settings.framesPerGrid * settings.maxGrids;
    const { samples, start, containerStart } = await sampleMotionTimeline(input, isGif, budget, stop);
    const layout = gridLayout(Math.min(settings.framesPerGrid, samples.length), settings.gridResolution, isGif);
    const paths = await extractMotionStills(
      input,
      directory,
      isGif,
      samples,
      individual ? INDIVIDUAL_MAX_EDGE : layout.width,
      individual ? INDIVIDUAL_MAX_EDGE : layout.height,
      containerStart,
      stop,
    );
    const labels = samples.map(({ time, duration }) =>
      isGif ? `${timestamp(time - start)} - ${timestamp(time - start + duration)}` : timestamp(time - start),
    );
    const images: MotionImage[] = [];
    if (individual) {
      for (const [i, path] of paths.entries()) {
        const bytes = await readFile(path, { signal: stop });
        images.push({ data: bytes.toString("base64"), mimeType: "image/jpeg", label: `Frame at ${labels[i]}` });
      }
    } else {
      for (let i = 0; i < paths.length; i += settings.framesPerGrid) {
        const end = i + settings.framesPerGrid;
        images.push(await renderGrid(paths.slice(i, end), labels.slice(i, end), layout, stop));
      }
    }
    stop.throwIfAborted();
    return images;
  } catch (error) {
    signal?.throwIfAborted();
    if (deadline.aborted) throw new MotionMediaError("timeout");
    if (error instanceof MotionMediaError) throw error;
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") throw new MotionMediaError("unsupported");
    throw error;
  } finally {
    try {
      if (directory) await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } finally {
      processing = false;
    }
  }
}
