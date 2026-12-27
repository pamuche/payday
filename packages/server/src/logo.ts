import { createHash } from "node:crypto";

// Company logos (PLAN A3c): PNG, JPEG or WebP up to 512 KB. The type is taken from the file's
// first bytes, never from the name or the declared type alone. No SVG: it can carry scripts.

export const LOGO_MAX_BYTES = 512 * 1024;
export const LOGO_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;

function sniff(b: Buffer): (typeof LOGO_TYPES)[number] | undefined {
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 12 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") return "image/webp";
  return undefined;
}

export type LogoCheck =
  | { ok: true; mime: string; data: string; sha256: string }
  | { ok: false; error: string };

/** Check an uploaded logo given as base64. */
export function checkLogo(base64: unknown): LogoCheck {
  if (typeof base64 !== "string" || !/^[A-Za-z0-9+/]*={0,2}$/.test(base64) || base64.length === 0)
    return { ok: false, error: "logo must be base64 data" };
  const bytes = Buffer.from(base64, "base64");
  if (bytes.length > LOGO_MAX_BYTES) return { ok: false, error: "logo is larger than 512 KB" };
  const mime = sniff(bytes);
  if (!mime) return { ok: false, error: "logo must be a PNG, JPEG or WebP image" };
  return { ok: true, mime, data: bytes.toString("base64"), sha256: createHash("sha256").update(bytes).digest("hex") };
}
