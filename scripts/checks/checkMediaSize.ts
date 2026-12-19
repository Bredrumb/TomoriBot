import { config } from "dotenv";
import {
  DEFAULT_LIMIT_BYTES,
  formatBytes,
  listInScopeMedia,
  listOversizedTrackedFiles,
  GATE_PREFIXES,
  PERSONA_PREFIX,
  REPO_FILE_LIMIT_BYTES,
  SITE_MEDIA_PREFIXES,
} from "../lib/media";

config({ quiet: true });

function reportMediaOffenders(): boolean {
  const offenders = listInScopeMedia()
    .map((file) => ({
      ...file,
      limit:
        file.isPersona && /^[^/]+\/voice\/[^/]+\.flac$/.test(file.path.slice(PERSONA_PREFIX.length))
          ? REPO_FILE_LIMIT_BYTES
          : DEFAULT_LIMIT_BYTES,
    }))
    .filter((file) => file.size > file.limit);
  if (offenders.length === 0) return true;

  offenders.sort((a, b) => Number(b.isPersona) - Number(a.isPersona) || b.size - a.size);
  console.error(`[check-media-size] ${offenders.length} media file(s) exceed their budget:`);
  for (const { path, size, limit } of offenders) {
    console.error(`  - ${path} — ${formatBytes(size)} (limit ${formatBytes(limit)})`);
  }
  console.error("\n  Run `bun run compress-media` for art, or encode PCM WAV voice references as lossless FLAC.");
  if (offenders.some(({ path }) => SITE_MEDIA_PREFIXES.some((prefix) => path.startsWith(prefix)))) {
    console.error(
      "  compress-media skips docs and landing media: convert those to WebP or MP3, or resize them by hand.",
    );
  }
  console.error(`  Scanned scopes: ${GATE_PREFIXES.join(", ")}`);
  return false;
}

function reportOversizedFiles(): boolean {
  const offenders = listOversizedTrackedFiles().sort((a, b) => b.size - a.size);
  if (offenders.length === 0) return true;

  console.error(
    `[check-media-size] ${offenders.length} tracked file(s) exceed the ${formatBytes(REPO_FILE_LIMIT_BYTES)} repository ceiling:`,
  );
  for (const { path, size } of offenders) {
    console.error(`  - ${path}: ${formatBytes(size)}`);
  }
  console.error(
    "\n  Each committed version stays in every clone. Ignore generated or downloadable files, shrink the file,\n" +
      "  or add it to LARGE_FILE_ALLOWLIST in scripts/lib/media.ts if it must ship in the repository.",
  );
  return false;
}

function main(): void {
  const mediaOk = reportMediaOffenders();
  const repoOk = reportOversizedFiles();
  if (!mediaOk || !repoOk) process.exit(1);

  console.log(
    `[check-media-size] scoped media within budget and all tracked files within the ${formatBytes(REPO_FILE_LIMIT_BYTES)} ceiling`,
  );
}

main();
