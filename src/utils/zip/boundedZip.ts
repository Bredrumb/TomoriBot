import { promisify } from "node:util";
import { crc32, inflateRaw } from "node:zlib";
import type JSZip from "jszip";

const inflate = promisify(inflateRaw);

interface CompressedEntry {
  uncompressedSize: number;
  crc32: number;
  compression: { magic: string };
  compressedContent: Buffer;
}

export async function readBoundedZipFile(file: JSZip.JSZipObject, maxBytes: number): Promise<Buffer> {
  const { _data: entry } = file as unknown as { _data: CompressedEntry | Promise<unknown> };
  // JSZip keeps no compressed data for an entry that declares zero bytes.
  if (!("compressedContent" in entry)) return Buffer.alloc(0);
  if (entry.uncompressedSize > maxBytes) throw new Error("ZIP entry exceeds its size limit");
  const bytes =
    entry.compression.magic === "\x00\x00"
      ? entry.compressedContent
      : await inflate(entry.compressedContent, { maxOutputLength: entry.uncompressedSize });
  if (bytes.length !== entry.uncompressedSize || crc32(bytes) !== entry.crc32 >>> 0) {
    throw new Error("ZIP entry does not match its directory record");
  }
  return bytes;
}
