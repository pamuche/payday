import { crc32 } from "node:zlib";

// A zip file written piece by piece, so an export never lies in memory as a whole. Entries are stored
// uncompressed (PDF and photos hardly shrink). No zip64: at most 65,535 files and 4 GB.

export const ZIP_MAX_FILES = 65_000;
export const ZIP_MAX_BYTES = 0xff000000;

export interface ZipEntry {
  name: string;
  data: Uint8Array;
}

const DATE = (1980 - 1980) * 512 + (1 << 5) + 1; // 1 January 1980: the same content gives the same file

export async function* zip(entries: AsyncIterable<ZipEntry>): AsyncGenerator<Buffer> {
  const central: Buffer[] = [];
  let offset = 0;
  for await (const { name, data } of entries) {
    const file = Buffer.from(name, "utf8");
    const h = Buffer.alloc(26);
    h.writeUInt16LE(20, 0); // version needed
    h.writeUInt16LE(0x0800, 2); // names in UTF-8
    h.writeUInt16LE(DATE, 8);
    h.writeUInt32LE(crc32(data), 10);
    h.writeUInt32LE(data.length, 14);
    h.writeUInt32LE(data.length, 18);
    h.writeUInt16LE(file.length, 22);
    if (offset + data.length > ZIP_MAX_BYTES || central.length >= ZIP_MAX_FILES) throw new Error("the zip file is too large");
    const tail = Buffer.alloc(14); // comment, disk, attributes, offset
    tail.writeUInt32LE(offset, 10);
    central.push(Buffer.concat([Buffer.from([0x50, 0x4b, 1, 2, 20, 0]), h, tail, file]));
    yield Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), h, file]);
    yield Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    offset += 30 + file.length + data.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(central.length, 8);
  end.writeUInt16LE(central.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  yield Buffer.concat([directory, end]);
}
