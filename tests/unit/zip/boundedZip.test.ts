import { describe, expect, it } from "bun:test";
import JSZip from "jszip";
import { readBoundedZipFile } from "@/utils/zip/boundedZip";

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
