import { config } from "dotenv";
import {
  DEFAULT_LIMIT_BYTES,
  formatBytes,
  listInScopeMedia,
  listOversizedTrackedFiles,
  REPO_FILE_LIMIT_BYTES,
  SCOPE_PREFIXES,
} from "../lib/media";

config({ quiet: true });

function reportMediaOffenders(): boolean {
  const limit = DEFAULT_LIMIT_BYTES;
  const offenders = listInScopeMedia().filter((file) => file.size > limit);
  if (offenders.length === 0) return true;

  offenders.sort((a, b) => Number(b.isPersona) - Number(a.isPersona) || b.size - a.size);
  console.error(
    `[check-media-size] ${offenders.length} tracked media file(s) exceed the ${formatBytes(limit)} budget:`,
  );
  for (const { path, size, isPersona } of offenders) {
    const tag = isPersona ? " (Default Persona art — ships to Discord)" : "";
    console.error(`  - ${path} — ${formatBytes(size)}${tag}`);
  }
  console.error(
    "\n  Run `bun run compress-media` to shrink these in place (lossless re-encode, downscaling oversized art to fit).",
  );
  console.error(`  Scanned scopes: ${SCOPE_PREFIXES.join(", ")}`);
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
    `[check-media-size] all tracked media under ${formatBytes(DEFAULT_LIMIT_BYTES)} and all tracked files under ${formatBytes(REPO_FILE_LIMIT_BYTES)} OK`,
  );
}

main();
