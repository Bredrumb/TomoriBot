import { createHash, randomUUID } from "node:crypto";
import { type Stats, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import { readBoundedResponse } from "@/utils/security/boundedResponse";
import { fetchUserRemoteUrl } from "@/utils/security/userRemoteFetch";

const MARKER = ".tomori-assets.json";
const MAX_ARCHIVE_BYTES = 64 * 1024 * 1024;
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const archive = z.strictObject({ url: z.string(), sha256: digest });
const manifestSchema = z.strictObject({
  version: z.string().regex(/^assets-v[1-9][0-9]*$/),
  personas: archive.extend({
    target: z.literal("src/db/seed/catalog/personas"),
    files: z
      .record(
        z.union([
          z.string().regex(/^[a-z0-9_-]+\/(?:(?:sprites|character-reference)\/)?[a-z0-9_-]+\.png$/),
          z.string().regex(/^[a-z0-9_-]+\/voice\/[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*\.(?:wav|flac)$/),
        ]),
        digest,
      )
      .refine((files) => Object.keys(files).length > 0),
  }),
  fonts: archive.extend({
    target: z.literal("assets/fonts"),
    files: z.strictObject({
      "NotoSansJP-Regular.ttf": digest,
      "NotoSansJP-Bold.ttf": digest,
      "OFL.txt": digest,
    }),
  }),
});

type Manifest = z.infer<typeof manifestSchema>;
const groups = ["personas", "fonts"] as const;

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function parseManifest(text: string): Manifest {
  const manifest = manifestSchema.parse(JSON.parse(text));
  for (const group of groups) {
    const url = `https://github.com/Bredrumb/TomoriAssets/releases/download/${manifest.version}/${group}.tar.gz`;
    if (manifest[group].url !== url) throw new Error(`Unexpected ${group} bundle URL`);
  }
  return manifest;
}

function localFiles(manifest: Manifest) {
  const files = new Map<string, string>();
  for (const group of groups) {
    const { target, files: entries } = manifest[group];
    for (const [name, hash] of Object.entries(entries)) files.set(`${target}/${name}`, hash);
  }
  return files;
}

function inspectFile(root: string, path: string) {
  let current = root;
  let info: Stats | undefined;
  for (const part of path.split("/")) {
    current = join(current, part);
    info = lstatSync(current, { throwIfNoEntry: false });
    if (!info) return undefined;
    if (info.isSymbolicLink()) throw new Error(`Refusing a link in ${path}`);
  }
  if (!info?.isFile()) throw new Error(`Expected a file at ${path}`);
  return info;
}

async function download(bundle: Manifest[(typeof groups)[number]]) {
  const signal = AbortSignal.timeout(60_000);
  const response = await fetchUserRemoteUrl(bundle.url, { signal }, { strict: true }).catch(() => {
    throw new Error(`Could not download ${bundle.url}`);
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`HTTP ${response.status} for ${bundle.url}`);
  }
  const bytes = await readBoundedResponse(response, MAX_ARCHIVE_BYTES, signal);
  if (sha256(bytes) !== bundle.sha256) throw new Error(`Checksum mismatch for ${bundle.url}`);
  const entries = await new Bun.Archive(bytes).files();
  if (entries.size !== Object.keys(bundle.files).length) throw new Error(`Unexpected files in ${bundle.url}`);
  const verified = new Map<string, Uint8Array>();
  for (const [name, hash] of Object.entries(bundle.files)) {
    const data = await entries.get(name)?.bytes();
    if (!data?.length || sha256(data) !== hash) throw new Error(`Missing or invalid asset ${name}`);
    verified.set(`${bundle.target}/${name}`, data);
  }
  return verified;
}

function replaceFile(path: string, data: Uint8Array | string) {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, data, { flag: "wx" });
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
}

export async function ensureAssets(mode: "production" | "development" | "setup", root = process.cwd()): Promise<void> {
  const text = readFileSync(join(root, "assets.manifest.json"), "utf8");
  const manifest = parseManifest(text);
  const marker = join(root, MARKER);
  const previous = inspectFile(root, MARKER) ? readFileSync(marker, "utf8") : undefined;
  const expected = localFiles(manifest);
  if (mode === "production" && previous !== text) {
    throw new Error("Missing or outdated assets. Rebuild the image.");
  }
  if (
    mode === "development" &&
    previous === text &&
    [...expected.keys()].every((path) => inspectFile(root, path)?.size)
  ) {
    return;
  }

  const installed =
    previous === text ? expected : previous ? localFiles(parseManifest(previous)) : new Map<string, string>();
  const changes = new Map<string, string | undefined>();
  for (const path of new Set([...expected.keys(), ...installed.keys()])) {
    const hash = inspectFile(root, path) ? sha256(readFileSync(join(root, path))) : undefined;
    if (hash === expected.get(path)) continue;
    if (mode === "production") throw new Error(`Invalid asset ${path}. Rebuild the image.`);
    if (hash && hash !== installed.get(path)) {
      throw new Error(`Move your edited file ${path} aside before updating assets.`);
    }
    changes.set(path, hash);
  }
  const pending = new Map<string, Uint8Array>();
  for (const group of groups) {
    const bundle = manifest[group];
    if (Object.keys(bundle.files).some((name) => changes.has(`${bundle.target}/${name}`))) {
      for (const [path, data] of await download(bundle)) {
        if (changes.has(path)) pending.set(path, data);
      }
    }
  }
  for (const [path, before] of changes) {
    const file = join(root, path);
    const current = inspectFile(root, path) ? sha256(readFileSync(file)) : undefined;
    if (current !== before) throw new Error(`Asset changed during download at ${path}. Retry setup.`);
    const data = pending.get(path);
    if (data) replaceFile(file, data);
    else if (!expected.has(path)) rmSync(file);
  }
  if (previous !== text) replaceFile(marker, text);
}
