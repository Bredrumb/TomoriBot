import { statSync } from "node:fs";

const MIB = 1024 * 1024;
const SITE_PATHS = ["assets/img/", "apps/docs/public/", "apps/landing/public/"];
const MEDIA = /\.(png|jpe?g|gif|webp|bmp|tiff|ico|avif|mp4|webm|mov|mkv|mp3|wav|ogg|flac|m4a)$/i;

function listFiles(...args: string[]): string[] {
  const result = Bun.spawnSync(["git", "ls-files", "-z", ...args]);
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  return result.stdout.toString().split("\0").filter(Boolean);
}

const files = new Set([...listFiles(), ...listFiles("--others", "--exclude-standard", "--", ...SITE_PATHS)]);
const offenders: string[] = [];
for (const path of files) {
  const size = statSync(path, { throwIfNoEntry: false })?.size;
  if (!size) continue;
  const siteMedia = SITE_PATHS.some((prefix) => path.startsWith(prefix)) && MEDIA.test(path);
  const limit = siteMedia ? 1 : 3;
  if (size > limit * MIB) offenders.push(`${path} (${(size / MIB).toFixed(2)} MiB, limit ${limit} MiB)`);
}

if (offenders.length) {
  console.error(`Shrink oversized files or move downloadable assets out of Git.\n${offenders.join("\n")}`);
  process.exit(1);
}
console.log("[check-media-size] Site media and repository files are within their size limits.");
