import { inflateRawSync } from "node:zlib";
import { fail } from "./types.js";

// Banks deliver CAMT files as a zip. Read from the central directory, stored or deflated entries only.

const MAX_FILES = 1000;
const MAX_BYTES = 50 * 1024 * 1024;

export const isZip = (b: Uint8Array): boolean => b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;

export function unzip(bytes: Uint8Array): { name: string; data: Uint8Array }[] {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const broken = () => fail("bank_file_broken", "the zip file is damaged");
  try {
    const end = b.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    if (end < 0) return broken();
    const count = b.readUInt16LE(end + 10);
    let p = b.readUInt32LE(end + 16);
    if (count > MAX_FILES) return fail("bank_file_too_large", "too many files in the zip");
    const out: { name: string; data: Uint8Array }[] = [];
    let total = 0;
    for (let i = 0; i < count; i++) {
      if (b.readUInt32LE(p) !== 0x02014b50) return broken();
      const [flags, method, packed] = [b.readUInt16LE(p + 8), b.readUInt16LE(p + 10), b.readUInt32LE(p + 20)];
      const [n, x, c, local] = [b.readUInt16LE(p + 28), b.readUInt16LE(p + 30), b.readUInt16LE(p + 32), b.readUInt32LE(p + 42)];
      const name = b.toString("utf8", p + 46, p + 46 + n);
      p += 46 + n + x + c;
      if (name.endsWith("/")) continue;
      if (flags & 1 || (method !== 0 && method !== 8)) return fail("bank_zip", `${name}: encrypted or unknown compression`, { name });
      const start = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28);
      if (start + packed > b.length) return broken();
      const raw = b.subarray(start, start + packed);
      if (method === 0) total += raw.length;
      const data = method === 0 ? raw : inflateRawSync(raw, { maxOutputLength: Math.max(1, MAX_BYTES - total) });
      if (method === 8) total += data.length;
      if (total > MAX_BYTES) return fail("bank_file_too_large", "the unpacked zip is too large");
      out.push({ name, data });
    }
    return out;
  } catch (e) {
    const code = (e as { code?: unknown }).code;
    if (code === "ERR_BUFFER_TOO_LARGE") return fail("bank_file_too_large", "the unpacked zip is too large");
    if (e instanceof RangeError || (typeof code === "string" && code.startsWith("Z_"))) return broken();
    throw e;
  }
}
