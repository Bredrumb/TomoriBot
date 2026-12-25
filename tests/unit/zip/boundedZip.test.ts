import { describe, expect, it } from "bun:test";
import JSZip from "jszip";
import { loadBoundedZip, readBoundedZipFile, ZipRecordLimitError } from "@/utils/zip/boundedZip";

const NAMES = ["a", "b", "c", "d"];

interface RecordOptions {
  extra?: Buffer;
  commentLength?: number;
  size?: number;
}

function localFile(name: string, nameLength = name.length): Buffer {
  const header = Buffer.alloc(30);
  header.write("PK\x03\x04");
  header.writeUInt16LE(nameLength, 26);
  return Buffer.concat([header, Buffer.from(name)]);
}

function directoryRecord(index: number, options: RecordOptions = {}): Buffer {
  const { extra = Buffer.alloc(0), commentLength = 0, size = 0 } = options;
  const record = Buffer.alloc(46);
  record.write("PK\x01\x02");
  record.writeUInt32LE(size, 20);
  record.writeUInt32LE(size, 24);
  record.writeUInt16LE(extra.length, 30);
  record.writeUInt16LE(commentLength, 32);
  record.writeUInt32LE(index * localFile("a").length, 42);
  return Buffer.concat([record, extra]);
}

function endRecord(size: number, offset: number, { count = 0, commentLength = 0 } = {}): Buffer {
  const record = Buffer.alloc(22);
  record.write("PK\x05\x06");
  record.writeUInt16LE(count, 8);
  record.writeUInt16LE(count, 10);
  record.writeInt32LE(size, 12);
  record.writeInt32LE(offset, 16);
  record.writeUInt16LE(commentLength, 20);
  return record;
}

function extraField(id: number, value: Buffer, length = value.length): Buffer {
  const header = Buffer.alloc(4);
  header.writeUInt16LE(id, 0);
  header.writeUInt16LE(length, 2);
  return Buffer.concat([header, value]);
}

const files = Buffer.concat(NAMES.map((name) => localFile(name)));
const records = NAMES.map((_, index) => directoryRecord(index));
const directory = Buffer.concat(records);
const archive = Buffer.concat([files, directory, endRecord(directory.length, files.length, { count: NAMES.length })]);
const decoy = Buffer.concat([files, records[0]]);
const recordOverEnd = directoryRecord(0, { commentLength: endRecord(0, 0).length });
const laterRecords = Buffer.concat([...records.slice(1), Buffer.alloc(4)]);

function withDirectory(forged: Buffer, content: Buffer = files): Buffer {
  return Buffer.concat([content, forged, endRecord(forged.length, content.length)]);
}

function zip64Archive(): Buffer {
  const end = Buffer.alloc(56);
  end.write("PK\x06\x06");
  end.writeUInt32LE(44, 4);
  end.writeUInt32LE(directory.length, 40);
  end.writeUInt32LE(files.length, 48);
  const locator = Buffer.alloc(20);
  locator.write("PK\x06\x07");
  locator.writeUInt32LE(files.length + directory.length, 8);
  return Buffer.concat([files, directory, end, locator, endRecord(0, 0, { count: 0xffff })]);
}

const readable: Array<[string, Buffer]> = [
  ["a false record count", Buffer.concat([files, directory, endRecord(directory.length, files.length, { count: 1 })])],
  ["an earlier end record", Buffer.concat([decoy, endRecord(records[0].length, files.length), archive])],
  [
    "an end record inside the archive comment",
    Buffer.concat([decoy, endRecord(records[0].length, files.length, { commentLength: archive.length }), archive]),
  ],
  ["data before the archive", Buffer.concat([Buffer.from("PK\x01\x02"), archive])],
  ["data after the archive", Buffer.concat([archive, Buffer.from("PK\x01\x02")])],
  [
    "records that continue inside the archive comment",
    Buffer.concat([
      files,
      recordOverEnd,
      endRecord(recordOverEnd.length, files.length, { count: 1, commentLength: laterRecords.length }),
      laterRecords,
    ]),
  ],
];

const refused: Array<[string, Buffer]> = [
  ["a ZIP64 end record", zip64Archive()],
  ["a ZIP64 entry", withDirectory(directoryRecord(0, { size: 0xffffffff, extra: extraField(1, Buffer.alloc(16)) }))],
  ["records that share a local header", withDirectory(Buffer.concat([records[0], records[0]]))],
  [
    "records past the archive comment",
    Buffer.concat([files, recordOverEnd, endRecord(recordOverEnd.length, files.length), laterRecords]),
  ],
  [
    "a directory after its end record",
    Buffer.concat([
      files,
      endRecord(-22, files.length + 22, { commentLength: directory.length + 4 }),
      directory,
      Buffer.alloc(4),
    ]),
  ],
  [
    "a flood of extra fields",
    withDirectory(directoryRecord(0, { extra: Buffer.alloc(20_000, extraField(2, Buffer.alloc(0))) })),
  ],
  ["a name made of folders", withDirectory(records[0], localFile("a/".repeat(500)))],
  [
    "local names that overlap",
    withDirectory(directory, Buffer.concat([...NAMES.map((name) => localFile(name, 5000)), Buffer.alloc(6000, "x")])),
  ],
  [
    "a Unicode name that runs past its record",
    withDirectory(
      Buffer.concat([
        directoryRecord(0, { extra: extraField(0x7075, Buffer.alloc(5, 1), 5000), commentLength: 6000 }),
        Buffer.alloc(6000, "x"),
      ]),
    ),
  ],
];

describe("loadBoundedZip", () => {
  it.each(readable)("counts the records JSZip reads from an archive with %s", async (_label, forged) => {
    expect(Object.keys((await JSZip.loadAsync(forged)).files)).toEqual(NAMES);

    expect(Object.keys((await loadBoundedZip(forged, NAMES.length)).files)).toEqual(NAMES);
    await expect(loadBoundedZip(forged, NAMES.length - 1)).rejects.toBeInstanceOf(ZipRecordLimitError);
  });

  it.each(refused)("refuses %s, which JSZip accepts", async (_label, forged) => {
    await JSZip.loadAsync(forged);

    await expect(loadBoundedZip(forged, NAMES.length)).rejects.toThrow();
  });
});

describe("readBoundedZipFile", () => {
  const compressions: Array<"STORE" | "DEFLATE"> = ["STORE", "DEFLATE"];
  const content = Buffer.from("星空 ".repeat(50));

  async function entry(
    bytes: Buffer,
    compression: (typeof compressions)[number],
    patch: (record: Buffer) => void = () => {},
  ): Promise<JSZip.JSZipObject> {
    const packed = await new JSZip().file("a", bytes).generateAsync({ type: "nodebuffer", compression });
    patch(packed.subarray(packed.lastIndexOf("PK\x01\x02")));
    const file = (await JSZip.loadAsync(packed)).file("a");
    if (!file) throw new Error("Missing test entry");
    return file;
  }

  it.each(compressions)("reads a %s entry and an empty one", async (compression) => {
    expect(await readBoundedZipFile(await entry(content, compression), content.length)).toEqual(content);
    expect(await readBoundedZipFile(await entry(Buffer.alloc(0), compression), 0)).toEqual(Buffer.alloc(0));
  });

  it.each(compressions)("refuses a %s entry over the limit or unlike its record", async (compression) => {
    await expect(readBoundedZipFile(await entry(content, compression), content.length - 1)).rejects.toThrow();
    for (const [field, value] of [
      [24, content.length - 1],
      [24, content.length + 1],
      [16, 0],
    ]) {
      const forged = await entry(content, compression, (record) => record.writeUInt32LE(value, field));
      await expect(readBoundedZipFile(forged, content.length + 1)).rejects.toThrow();
    }
  });
});
