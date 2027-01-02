import { join } from "node:path";
import { readBoundedResponse } from "@/utils/security/boundedResponse";

export class MotionMediaError extends Error {
  constructor(public readonly code: "busy" | "size" | "download" | "decoder_missing" | "unsupported" | "timeout") {
    super(`Motion media processing failed: ${code}`);
  }
}

// Playlists and virtual demuxers can open additional inputs even when the initial attachment is a local file.
const VIDEO_FORMATS = "mov,matroska,avi,asf,mpeg,mpegvideo,flv";
const MAX_PIXELS = 9_000_000;
const MAX_PROBE_OUTPUT = 2 * 1024 * 1024;
// At 30 fps this keeps adjacent samples within roughly 1.6 seconds in one decode pass.
const DECODE_FRAMES_PER_SEEK = 48;

function inputOptions(isGif: boolean): string[] {
  return [
    "-v",
    "error",
    "-max_alloc",
    "67108864",
    "-cpucount",
    "1",
    "-threads",
    "1",
    "-max_pixels",
    String(MAX_PIXELS),
    "-max_streams",
    "16",
    "-protocol_whitelist",
    "file",
    "-format_whitelist",
    isGif ? "gif" : VIDEO_FORMATS,
    ...(isGif ? ["-f", "gif", "-min_delay", "1"] : []),
  ];
}

async function runDecoder(command: "ffprobe" | "ffmpeg", args: string[], signal: AbortSignal): Promise<Buffer> {
  signal.throwIfAborted();
  const executable = Bun.which(command);
  if (!executable) throw new MotionMediaError("decoder_missing");
  const child = Bun.spawn([executable, ...args], { stdin: "pipe", stdout: "pipe", stderr: "ignore" });
  let stopping: Promise<unknown> | undefined;
  const kill = () => {
    if (stopping || child.exitCode !== null || child.signalCode !== null) return;
    if (process.platform === "win32") {
      // Kill the whole tree because Windows package-manager shims leave FFmpeg holding the temporary file open.
      stopping = Bun.spawn(["taskkill", "/F", "/T", "/PID", String(child.pid)], {
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
      }).exited.then((code) => {
        if (code !== 0 && command === "ffmpeg") {
          child.stdin.write("q\n");
          child.stdin.end();
        } else child.kill("SIGKILL");
      });
    } else {
      child.kill("SIGKILL");
    }
  };
  signal.addEventListener("abort", kill, { once: true });
  try {
    const output = await readBoundedResponse(new Response(child.stdout), MAX_PROBE_OUTPUT, signal);
    if ((await child.exited) !== 0) throw new MotionMediaError("unsupported");
    return output;
  } catch {
    signal.throwIfAborted();
    throw new MotionMediaError("unsupported");
  } finally {
    signal.removeEventListener("abort", kill);
    kill();
    await stopping;
    await child.exited;
  }
}

interface MotionSample {
  index: number;
  time: number;
  duration: number;
}

export async function sampleMotionTimeline(input: string, isGif: boolean, budget: number, signal: AbortSignal) {
  const csv = await runDecoder(
    "ffprobe",
    [
      ...inputOptions(isGif),
      "-select_streams",
      "V:0",
      "-show_entries",
      "packet=pts_time,dts_time,duration_time:stream=width,height:format=start_time",
      "-of",
      "csv=p=1",
      input,
    ],
    signal,
  );
  const packets: { time: number; duration: number }[] = [];
  let validStream = false;
  let containerStart = 0;
  for (const line of csv.toString("utf8").split("\n")) {
    const [kind, first, second, third] = line.trim().split(",");
    if (kind === "stream") {
      const area = Number(first) * Number(second);
      validStream = area > 0 && area <= MAX_PIXELS;
    } else if (kind === "format") {
      containerStart = Number(first) || 0;
    } else if (kind === "packet") {
      const time = Number(first === "N/A" ? second : first);
      if (Number.isFinite(time)) packets.push({ time, duration: Math.max(0, Number(third) || 0) });
    }
  }
  if (!validStream || !packets.length) throw new MotionMediaError("unsupported");
  packets.sort((a, b) => a.time - b.time);
  const frames = packets.filter((frame, i) => i === 0 || frame.time !== packets[i - 1].time);
  const start = frames[0].time;
  const last = frames[frames.length - 1];
  const count = Math.min(budget, frames.length);
  const samples: MotionSample[] = [];
  let index = 0;
  for (let i = 0; i < count; i++) {
    if (isGif) {
      index = count === 1 ? 0 : Math.round((i * (frames.length - 1)) / (count - 1));
    } else {
      const target = start + ((last.time + last.duration - start) * (i + 0.5)) / count;
      const limit = frames.length - (count - i);
      while (index < limit && frames[index + 1].time <= target) index++;
    }
    samples.push({ index, ...frames[index] });
    index++;
  }
  return { samples, start, containerStart };
}

export async function extractMotionStills(
  input: string,
  directory: string,
  isGif: boolean,
  samples: MotionSample[],
  width: number,
  height: number,
  containerStart: number,
  signal: AbortSignal,
): Promise<string[]> {
  const scale = `scale='min(iw,${width})':'min(ih,${height})':force_original_aspect_ratio=decrease,setsar=1`;
  const paths = samples.map((_, i) => join(directory, `frame-${i + 1}.jpg`));
  const options = [...inputOptions(isGif), "-filter_threads", "1"];
  const output = ["-threads", "1", "-c:v", "mjpeg", "-q:v", "3", "-f", "image2"];
  if (isGif || samples[samples.length - 1].index < samples.length * DECODE_FRAMES_PER_SEEK) {
    // The GIF decoder must see preceding frames to apply transparency and disposal before selection.
    const select = samples
      .map(({ index, time }) => (isGif ? `eq(n,${index})` : `lt(abs(t-(${time})),0.000002)`))
      .join("+");
    await runDecoder(
      "ffmpeg",
      [
        ...options,
        "-copyts",
        "-i",
        input,
        "-map",
        "0:V:0",
        "-vf",
        `select='${select}',${scale}`,
        "-fps_mode",
        "passthrough",
        "-frames:v",
        String(samples.length),
        ...output,
        join(directory, "frame-%d.jpg"),
      ],
      signal,
    );
  } else {
    for (const [i, sample] of samples.entries()) {
      // Seek just before the reported PTS because ffprobe rounds timestamps to microseconds.
      const seek = sample.index === 0 ? [] : ["-ss", (sample.time - containerStart - 0.000002).toFixed(6)];
      await runDecoder(
        "ffmpeg",
        [...options, ...seek, "-i", input, "-map", "0:V:0", "-vf", scale, "-frames:v", "1", ...output, paths[i]],
        signal,
      );
    }
  }
  return paths;
}
