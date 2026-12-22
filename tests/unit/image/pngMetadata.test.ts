import { describe, expect, it } from "bun:test";
import { crc32, deflateSync } from "node:zlib";
import { extractMetadataFromPNG, extractSillyTavernMetadataFromPNG } from "@/utils/image/pngMetadata";
import { IMPORT_LIMITS } from "@/utils/security/rateLimiter";

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const TEXT_LIMIT_BYTES = IMPORT_LIMITS.MAX_PERSONA_IMPORT_SIZE_MB * 1024 * 1024;

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const framed = Buffer.alloc(body.length + 8);
  framed.writeUInt32BE(data.length);
  body.copy(framed, 4);
  framed.writeUInt32BE(crc32(body), body.length + 4);
  return framed;
}

function png(...chunks: Buffer[]): Buffer {
  return Buffer.concat([PNG_SIGNATURE, chunk("IHDR", Buffer.alloc(13)), ...chunks, chunk("IEND", Buffer.alloc(0))]);
}

function compressedText(type: "zTXt" | "iTXt", key: string, text: string): Buffer {
  const header = type === "zTXt" ? "\0\0" : "\0\x01\0\0\0";
  return chunk(type, Buffer.concat([Buffer.from(key + header, "latin1"), deflateSync(text)]));
}

function cardOfSize(name: string, bytes: number): string {
  return JSON.stringify({ name }).padEnd(bytes, " ");
}

describe("PNG card metadata", () => {
  it("stops at a chunk whose length exceeds the signed 32-bit range", () => {
    // A synchronous loop cannot be interrupted by a test timeout, so a killable process runs the reader.
    const script = `
      import { embedMetadataInPNG, extractMetadataFromPNG, extractSillyTavernMetadataFromPNG } from "@/utils/image/pngMetadata";
      const png = Buffer.alloc(48);
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(png);
      png.write("tEXt", 12, "latin1");
      for (const length of [0xfffffff4, 0xffffffff, 0x80000000]) {
        png.writeUInt32BE(length, 8);
        if (extractMetadataFromPNG(png) !== null) process.exit(2);
        if (extractSillyTavernMetadataFromPNG(png) !== null) process.exit(3);
        let rejected = false;
        try { embedMetadataInPNG(png, {}); } catch { rejected = true; }
        if (!rejected) process.exit(4);
      }
      process.exit(0);
    `;
    const result = Bun.spawnSync([process.execPath, "--no-env-file", "-e", script], {
      cwd: process.cwd(),
      timeout: 10_000,
      killSignal: "SIGKILL",
    });

    expect(result.signalCode).toBeUndefined();
    expect(result.exitCode).toBe(0);
  }, 15_000);

  it("reads compressed cards and ignores unrelated compressed text of any size", () => {
    const oversized = "A".repeat(TEXT_LIMIT_BYTES + 1);
    for (const type of ["zTXt", "iTXt"] as const) {
      const file = png(
        compressedText(type, "Comment", oversized),
        compressedText(type, "chara", cardOfSize("Card", 64)),
        compressedText(type, "TomoriPreset", cardOfSize("Preset", 64)),
      );

      expect(extractSillyTavernMetadataFromPNG(file)?.parsedJson).toEqual({ name: "Card" });
      expect(extractMetadataFromPNG(file) as unknown).toEqual({ name: "Preset" });
    }
  });

  it("rejects card text that decompresses past the shared limit", () => {
    const overHalf = Math.floor(TEXT_LIMIT_BYTES / 2) + 1;
    for (const type of ["zTXt", "iTXt"] as const) {
      const single = png(compressedText(type, "chara", cardOfSize("Card", TEXT_LIMIT_BYTES + 1)));
      const split = png(
        compressedText(type, "chara", cardOfSize("First", overHalf)),
        compressedText(type, "TomoriPreset", cardOfSize("Second", overHalf)),
      );

      for (const file of [single, split]) {
        expect(extractSillyTavernMetadataFromPNG(file)).toBeNull();
        expect(extractMetadataFromPNG(file)).toBeNull();
      }
    }
  });
});
