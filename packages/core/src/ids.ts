/**
 * UUIDv7 (RFC 9562): 48-bit Unix milliseconds + random bits.
 * Time-ordered and safe to create on several devices without collisions.
 * Pure: the caller passes the time and the random bytes.
 */
export function uuidv7(unixMs: bigint, random: Uint8Array): string {
  if (random.length < 10) throw new RangeError("uuidv7 needs 10 random bytes");
  if (unixMs < 0n || unixMs >= 1n << 48n) throw new RangeError("timestamp out of range");
  const b = new Uint8Array(16);
  for (let i = 0; i < 6; i++) b[i] = Number((unixMs >> BigInt(8 * (5 - i))) & 0xffn);
  b[6] = 0x70 | (random[0]! & 0x0f); // version 7
  b[7] = random[1]!;
  b[8] = 0x80 | (random[2]! & 0x3f); // variant 10
  for (let i = 9; i < 16; i++) b[i] = random[i - 6]!;
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export const UUID_V7_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
