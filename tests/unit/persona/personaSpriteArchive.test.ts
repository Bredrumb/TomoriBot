import { describe, expect, it } from "bun:test";
import JSZip from "jszip";
import type { PersonaSpriteRow } from "@/types/db/schema";
import { buildSpriteArchive, readSpriteArchive, type SpriteArchiveReadLimits } from "@/utils/persona/spriteArchive";

const LIMITS: SpriteArchiveReadLimits = {
  maxEntries: 50,
  maxFileBytes: 1024 * 1024,
  maxTotalBytes: 10 * 1024 * 1024,
};

function spriteRow(name: string, instructions: string, isIdentity: boolean): PersonaSpriteRow {
  return {
    sprite_id: 1,
    persona_id: 7,
    sprite_name: name,
    sprite_key: name,
    avatar_url: `data/avatars/servers/test/personas/7/sprites/${name}.png`,
    usage_instructions: instructions,
    is_identity: isIdentity,
  };
}

function escapeName(name: string): string {
  return name.replace(/[^ -~]/g, (char) => `#U${char.charCodeAt(0).toString(16)}`);
}

describe("persona sprite archive", () => {
  it("rejects an oversized compressed manifest before parsing its entries", async () => {
    const zip = new JSZip();
    zip.file("manifest.json", " ".repeat(1024 * 1024));
    const result = await readSpriteArchive(
      await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }),
      LIMITS,
    );
    expect(result).toEqual({ ok: false, reason: "invalid_manifest" });
  });

  it("round-trips sprite metadata and image bytes through build -> read", async () => {
    const built = await buildSpriteArchive({
      personaNickname: "Tomori",
      personaId: 7,
      entries: [
        { sprite: spriteRow("mad", "Use when angry.", true), pngBuffer: Buffer.from("image-mad") },
        { sprite: spriteRow("sad", "Use when upset.", false), pngBuffer: Buffer.from("image-sad") },
      ],
    });

    expect(built.spriteCount).toBe(2);

    const result = await readSpriteArchive(built.buffer, LIMITS);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    expect(result.sourceNickname).toBe("Tomori");
    expect(result.entries).toHaveLength(2);

    const mad = result.entries.find((entry) => entry.meta.sprite_key === "mad");
    expect(mad?.meta.sprite_name).toBe("mad");
    expect(mad?.meta.usage_instructions).toBe("Use when angry.");
    expect(mad?.meta.is_identity).toBe(true);
    expect(mad?.pngBuffer.toString()).toBe("image-mad");

    const sad = result.entries.find((entry) => entry.meta.sprite_key === "sad");
    expect(sad?.meta.is_identity).toBe(false);
    expect(sad?.pngBuffer.toString()).toBe("image-sad");
  });

  it("rejects a buffer that is not a valid zip", async () => {
    const result = await readSpriteArchive(Buffer.from("this is definitely not a zip file"), LIMITS);
    expect(result).toEqual({ ok: false, reason: "invalid_zip" });
  });

  it("rejects an archive that exceeds the entry-count limit", async () => {
    const built = await buildSpriteArchive({
      personaNickname: "Tomori",
      personaId: 7,
      entries: [
        { sprite: spriteRow("mad", "", false), pngBuffer: Buffer.from("a") },
        { sprite: spriteRow("sad", "", false), pngBuffer: Buffer.from("b") },
      ],
    });

    const result = await readSpriteArchive(built.buffer, { ...LIMITS, maxEntries: 1 });
    expect(result).toEqual({ ok: false, reason: "too_many_entries" });
  });

  it("reports a flood of extra files as too many entries", async () => {
    const built = await buildSpriteArchive({
      personaNickname: "Tomori",
      personaId: 7,
      entries: [{ sprite: spriteRow("mad", "", false), pngBuffer: Buffer.from("a") }],
    });
    const zip = await JSZip.loadAsync(built.buffer);
    for (let index = 0; index < 1000; index += 1) zip.file(`extra/${index}.txt`, "x");

    const result = await readSpriteArchive(await zip.generateAsync({ type: "nodebuffer" }), LIMITS);
    expect(result).toEqual({ ok: false, reason: "too_many_entries" });
  });

  it("reads a full folder with long non-Latin names, zipped with a Unicode path field after a Mac copied it", async () => {
    const folder = "星".repeat(80);
    const sprites = Array.from({ length: LIMITS.maxEntries }, (_, index) => ({
      sprite_name: `mood${index}`,
      sprite_key: `mood${index}`,
      file: `sprites/${index}${"空".repeat(80)}.png`,
    }));
    const manifest = JSON.stringify({ export_type: "persona_sprites", version: 1, sprites });
    const zip = new JSZip();
    for (const path of ["manifest.json", ".DS_Store", "sprites/.DS_Store", ...sprites.map((sprite) => sprite.file)]) {
      zip.file(`${folder}/${path}`, path === "manifest.json" ? manifest : path);
      zip.file(`__MACOSX/${folder}/${path.replace(/([^/]+)$/, "._$1")}`, "resource fork");
    }
    const buffer = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE", encodeFileName: escapeName });

    const result = await readSpriteArchive(buffer, LIMITS);
    if (!result.ok) throw new Error(result.reason);
    expect(result.entries.map((entry) => entry.pngBuffer.toString())).toEqual(sprites.map((sprite) => sprite.file));
  });

  it("returns an empty image for the caller to judge", async () => {
    const built = await buildSpriteArchive({
      personaNickname: "Tomori",
      personaId: 7,
      entries: [{ sprite: spriteRow("mad", "", false), pngBuffer: Buffer.alloc(0) }],
    });

    const result = await readSpriteArchive(built.buffer, LIMITS);
    if (!result.ok) throw new Error(result.reason);
    expect(result.entries[0]?.pngBuffer).toHaveLength(0);
  });

  it("refuses an image that expands past its declared size", async () => {
    const built = await buildSpriteArchive({
      personaNickname: "Tomori",
      personaId: 7,
      entries: [{ sprite: spriteRow("mad", "", false), pngBuffer: Buffer.alloc(1024 * 1024) }],
    });
    const record = built.buffer.lastIndexOf("sprites/01-mad.png") - 46;
    built.buffer.writeUInt32LE(10, record + 24);

    expect(await readSpriteArchive(built.buffer, LIMITS)).toEqual({ ok: false, reason: "invalid_zip" });
  });

  it("rejects an image that exceeds the per-file size limit", async () => {
    const built = await buildSpriteArchive({
      personaNickname: "Tomori",
      personaId: 7,
      entries: [{ sprite: spriteRow("mad", "", false), pngBuffer: Buffer.alloc(2048, 1) }],
    });

    const result = await readSpriteArchive(built.buffer, { ...LIMITS, maxFileBytes: 1024 });
    expect(result).toEqual({ ok: false, reason: "file_too_large" });
  });
});
