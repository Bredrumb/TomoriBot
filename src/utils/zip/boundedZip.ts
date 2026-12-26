import { promisify } from "node:util";
import { constants, crc32, inflateRaw } from "node:zlib";
import JSZip from "jszip";

const DIRECTORY_SIGNATURE = 0x02014b50;
const PATH_SEPARATOR = 0x2f;
const METADATA_COST_PER_RECORD = 1024;
// JSZip's time follows the number of path parts and extra fields, so each costs this much on top of its bytes.
const METADATA_PART_COST = 32;

const inflate = promisify(inflateRaw);

interface CompressedEntry {
  uncompressedSize: number;
  crc32: number;
  compression: { magic: string };
  compressedContent: Buffer;
}

export class ZipRecordLimitError extends Error {}

// Four per file, plus folders, because a Mac doubles every file and CHARX tools add a metadata file per asset.
export function zipRecordAllowance(files: number): number {
  return files * 4 + 100;
}

export async function loadBoundedZip(buffer: Buffer, maxRecords: number): Promise<JSZip> {
  const end = buffer.lastIndexOf("PK\x05\x06");
  if (end < 0) throw new Error("ZIP has no end record");
  // JSZip searches any bytes after the archive one at a time, so they are dropped first.
  const archive = buffer.subarray(0, end + 22 + buffer.readUInt16LE(end + 20));
  checkDirectory(archive, end, maxRecords);
  return await JSZip.loadAsync(archive);
}

export async function readBoundedZipFile(file: JSZip.JSZipObject, maxBytes: number): Promise<Buffer> {
  const { _data: entry } = file as unknown as { _data: CompressedEntry | Promise<unknown> };
  // JSZip keeps no compressed data for an entry that declares zero bytes.
  if (!("compressedContent" in entry)) return Buffer.alloc(0);
  const { compressedContent, uncompressedSize } = entry;
  if (uncompressedSize > maxBytes) throw new Error("ZIP entry exceeds its size limit");
  // One chunk saves zlib from joining small ones, and its spare byte stops a longer entry before a second chunk.
  const bytes =
    entry.compression.magic === "\x00\x00"
      ? compressedContent
      : await inflate(compressedContent, {
          maxOutputLength: uncompressedSize,
          chunkSize: Math.max(constants.Z_MIN_CHUNK, uncompressedSize + 1),
        });
  if (bytes.length !== uncompressedSize || crc32(bytes) !== entry.crc32 >>> 0) {
    throw new Error("ZIP entry does not match its directory record");
  }
  return bytes;
}

function metadataCost(archive: Buffer, start: number, length: number): number {
  let cost = length + METADATA_PART_COST;
  for (let index = start; index < start + length; index += 1) {
    if (archive[index] === PATH_SEPARATOR) cost += METADATA_PART_COST;
  }
  return cost;
}

// Reads what JSZip 3.10.1 reads: it ignores the declared record count and lets an extra field run past its record.
function checkDirectory(archive: Buffer, end: number, maxRecords: number): void {
  const directorySize = archive.readInt32LE(end + 12);
  const directoryOffset = archive.readInt32LE(end + 16);
  const prefix = end - directorySize - directoryOffset;
  const isZip64 = [4, 6, 8, 10].some((field) => archive.readUInt16LE(end + field) === 0xffff);
  if (isZip64 || directorySize < 0 || directoryOffset < 0 || prefix < 0) throw new Error("Unsupported ZIP directory");

  const localHeaders = new Set<number>();
  let cost = 0;
  let position = end - directorySize;
  while (archive.readUInt32LE(position) === DIRECTORY_SIGNATURE) {
    const localHeader = archive.readInt32LE(position + 42);
    if (localHeader < 0 || archive.readInt32LE(position + 20) < 0 || archive.readInt32LE(position + 24) < 0) {
      throw new Error("ZIP64 entries are not supported");
    }
    if (localHeaders.has(localHeader)) throw new Error("ZIP records share a local header");
    localHeaders.add(localHeader);

    const name = prefix + localHeader + 30;
    const commentLength = archive.readUInt16LE(position + 32);
    cost += commentLength + metadataCost(archive, name, archive.readUInt16LE(name - 4));
    let field = position + 46 + archive.readUInt16LE(position + 28);
    const extraEnd = field + archive.readUInt16LE(position + 30);
    while (field + 4 < extraEnd) {
      const fieldLength = 4 + archive.readUInt16LE(field + 2);
      cost += metadataCost(archive, field, fieldLength);
      field += fieldLength;
    }
    if (localHeaders.size > maxRecords || cost > maxRecords * METADATA_COST_PER_RECORD) {
      throw new ZipRecordLimitError("ZIP has too many records");
    }
    position = extraEnd + commentLength;
  }
}
