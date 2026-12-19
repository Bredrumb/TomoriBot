import { afterEach, beforeEach, expect, it, spyOn } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensureAssets } from "@/init/assets";
import * as remote from "@/utils/security/userRemoteFetch";

let root: string;
const marker = ".tomori-assets.json";
const personaPath = "src/db/seed/catalog/personas";
const avatar = `${personaPath}/default/default.png`;
const regular = "assets/fonts/NotoSansJP-Regular.ttf";
const archives = new Map<string, Uint8Array>();
const requests: string[] = [];
let restore: () => void;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "tomori-assets-"));
  const fetch = spyOn(remote, "fetchUserRemoteUrl").mockImplementation(async (url) => {
    requests.push(String(url));
    const bytes = archives.get(String(url));
    return bytes ? new Response(Buffer.from(bytes)) : new Response(null, { status: 404 });
  });
  restore = () => fetch.mockRestore();
});

afterEach(() => {
  restore();
  archives.clear();
  requests.length = 0;
  rmSync(root, { recursive: true, force: true });
});

function hash(data: string | Uint8Array) {
  return createHash("sha256").update(data).digest("hex");
}

async function release(version = "assets-v1", name = "default/default.png") {
  async function pack(group: string, target: string, content: Record<string, string>) {
    const url = `https://github.com/Bredrumb/TomoriAssets/releases/download/${version}/${group}.tar.gz`;
    const bytes = await new Bun.Archive(content, { compress: "gzip" }).bytes();
    archives.set(url, bytes);
    const files = Object.fromEntries(Object.entries(content).map(([key, value]) => [key, hash(value)]));
    return { url, target, files, sha256: hash(bytes) };
  }
  const manifest = {
    version,
    personas: await pack("personas", personaPath, { [name]: version }),
    fonts: await pack("fonts", "assets/fonts", {
      "NotoSansJP-Regular.ttf": "regular",
      "NotoSansJP-Bold.ttf": "bold",
      "OFL.txt": "license",
    }),
  };
  writeFileSync(join(root, "assets.manifest.json"), JSON.stringify(manifest));
  return manifest;
}

it("keeps development edits offline and refuses missing, edited or outdated production assets without fetching", async () => {
  await release();
  await expect(ensureAssets("production", root)).rejects.toThrow();
  expect(requests).toEqual([]);
  await ensureAssets("setup", root);
  requests.length = 0;
  await ensureAssets("production", root);
  writeFileSync(join(root, avatar), "local");
  await ensureAssets("development", root);
  await expect(ensureAssets("production", root)).rejects.toThrow();
  await release("assets-v2");
  await expect(ensureAssets("production", root)).rejects.toThrow();
  await expect(ensureAssets("development", root)).rejects.toThrow();
  expect(readFileSync(join(root, avatar), "utf8")).toBe("local");
  expect(requests).toEqual([]);
});

it("repairs missing files and removes an obsolete avatar without touching local additions", async () => {
  const initial = await release();
  await ensureAssets("development", root);
  const extra = join(root, personaPath, "default/local.png");
  writeFileSync(extra, "local");
  rmSync(join(root, regular));
  requests.length = 0;
  await ensureAssets("development", root);
  expect(requests).toEqual([initial.fonts.url]);
  const next = await release("assets-v2", "default/new.png");
  requests.length = 0;
  await ensureAssets("development", root);
  expect(requests).toEqual([next.personas.url]);
  expect(existsSync(join(root, avatar))).toBeFalse();
  expect(readFileSync(extra, "utf8")).toBe("local");
  await ensureAssets("production", root);
});

it("installs preset voice clips and checks them offline in production", async () => {
  for (const file of ["default/voice/en-US.wav", "default/voice/ja.flac"]) {
    const manifest = await release("assets-v2", file);
    await ensureAssets("setup", root);
    requests.length = 0;
    await ensureAssets("production", root);
    const clip = join(root, personaPath, file);
    expect(readFileSync(clip, "utf8")).toBe(manifest.version);
    writeFileSync(clip, "edited");
    await expect(ensureAssets("production", root)).rejects.toThrow();
    expect(requests).toEqual([]);
    rmSync(clip);
  }
});

it("rejects corrupted or unavailable archives before installing any files", async () => {
  const manifest = await release();
  archives.set(manifest.fonts.url, new Uint8Array([0]));
  await expect(ensureAssets("setup", root)).rejects.toThrow();
  archives.delete(manifest.fonts.url);
  await expect(ensureAssets("setup", root)).rejects.toThrow();
  expect(existsSync(join(root, avatar))).toBeFalse();
  expect(existsSync(join(root, marker))).toBeFalse();
});

it("rejects a wrong file digest even when the archive digest is valid", async () => {
  const manifest = await release();
  manifest.personas.files["default/default.png"] = hash("wrong");
  writeFileSync(join(root, "assets.manifest.json"), JSON.stringify(manifest));
  await expect(ensureAssets("setup", root)).rejects.toThrow();
  expect(existsSync(join(root, marker))).toBeFalse();
});

it("rejects unexpected origins and traversal in a manifest before downloading", async () => {
  const manifest = await release();
  manifest.personas.url = "https://example.com/personas.tar.gz";
  writeFileSync(join(root, "assets.manifest.json"), JSON.stringify(manifest));
  await expect(ensureAssets("setup", root)).rejects.toThrow();
  for (const path of ["../outside.png", "default/voice/../en-US.wav", "default/voice/ja.mp3", "default/ja.flac"]) {
    await release("assets-v2", path);
    await expect(ensureAssets("setup", root)).rejects.toThrow();
  }
  expect(requests).toEqual([]);
});
