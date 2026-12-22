import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import { UUID_V7_PATTERN, uuidv7 } from "../src/ids.js";

const bytes = fc.uint8Array({ minLength: 10, maxLength: 10 });
const ms = fc.bigInt({ min: 0n, max: (1n << 48n) - 1n });

describe("uuidv7", () => {
  it("has version 7 and the RFC variant (property)", () => {
    fc.assert(
      fc.property(ms, bytes, (t, r) => {
        expect(uuidv7(t, r)).toMatch(UUID_V7_PATTERN);
      }),
    );
  });

  it("encodes the timestamp so ids sort by time (property)", () => {
    fc.assert(
      fc.property(ms, ms, bytes, bytes, (t1, t2, r1, r2) => {
        fc.pre(t1 < t2);
        expect(uuidv7(t1, r1) < uuidv7(t2, r2)).toBe(true);
      }),
    );
  });

  it("known value", () => {
    const id = uuidv7(0x0193f00a1b2cn, new Uint8Array(10));
    expect(id).toBe("0193f00a-1b2c-7000-8000-000000000000");
  });

  it("ids from two devices at the same millisecond do not collide", () => {
    const seen = new Set<string>();
    const t = 1_766_000_000_000n;
    for (let i = 0; i < 50_000; i++) {
      for (const device of [1, 2]) {
        const r = crypto.getRandomValues(new Uint8Array(10));
        r[0] = device; // different devices still share the random space
        seen.add(uuidv7(t, r));
      }
    }
    expect(seen.size).toBe(100_000);
  });

  it("rejects bad input", () => {
    expect(() => uuidv7(0n, new Uint8Array(5))).toThrow(RangeError);
    expect(() => uuidv7(-1n, new Uint8Array(10))).toThrow(RangeError);
  });
});
