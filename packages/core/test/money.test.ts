import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import { Money, Rate, divRound, splitGross, taxOnNet } from "../src/money.js";

const eur = (s: string) => Money.parse(s, "de-DE");
const cents = fc.bigInt({ min: -100_000_000_00n, max: 100_000_000_00n });

describe("divRound", () => {
  it.each([
    [5n, 2n, "half-away-from-zero", 3n],
    [-5n, 2n, "half-away-from-zero", -3n],
    [5n, 2n, "half-even", 2n],
    [7n, 2n, "half-even", 4n],
    [-7n, 2n, "half-even", -4n],
    [7n, 3n, "down", 2n],
    [-7n, 3n, "down", -2n],
    [7n, 3n, "up", 3n],
    [-7n, 3n, "up", -3n],
    [10n, 5n, "half-away-from-zero", 2n],
    [5n, -2n, "half-away-from-zero", -3n],
  ] as const)("%s / %s (%s) = %s", (n, d, mode, expected) => {
    expect(divRound(n, d, mode)).toBe(expected);
  });

  it("rejects division by zero", () => {
    expect(() => divRound(1n, 0n)).toThrow(RangeError);
  });
});

describe("Money parse/format", () => {
  it.each([
    ["0,00", 0n],
    ["1", 100n],
    ["1,5", 150n],
    ["1,05", 105n],
    ["-0,01", -1n],
    ["+12,34", 1234n],
    ["1.234,56", 123456n],
    ["1234,56", 123456n],
    ["1.000.000,00", 100000000n],
  ])("de-DE %s", (input, expected) => {
    expect(eur(input).cents).toBe(expected);
  });

  it.each([
    ["1,234.56", 123456n],
    ["-0.5", -50n],
    ["1000", 100000n],
  ])("en %s", (input, expected) => {
    expect(Money.parse(input, "en").cents).toBe(expected);
  });

  // "1,234" has three decimals; "12.34" has a misplaced group separator
  it.each(["", "abc", "1,234", "1,2,3", "12.34", "1.23,45", "0,001", "1e5", "--1", " , "])(
    "rejects invalid de-DE input %j",
    (input) => {
      expect(() => eur(input)).toThrow(RangeError);
    },
  );

  it.each([
    [0n, "0,00", "0.00"],
    [1n, "0,01", "0.01"],
    [-1n, "-0,01", "-0.01"],
    [123456n, "1.234,56", "1,234.56"],
    [100000000n, "1.000.000,00", "1,000,000.00"],
  ])("formats %s", (c, de, en) => {
    expect(Money.fromCents(c).format("de-DE")).toBe(de);
    expect(Money.fromCents(c).format("en")).toBe(en);
  });

  it("format → parse round trip (property)", () => {
    fc.assert(
      fc.property(cents, fc.constantFrom("de-DE" as const, "en" as const), (c, loc) => {
        const m = Money.fromCents(c);
        expect(Money.parse(m.format(loc), loc).cents).toBe(c);
      }),
      { numRuns: 10_000 },
    );
  });

  it("refuses non-bigint cents", () => {
    // @ts-expect-error a float must not compile
    expect(() => Money.fromCents(1.5)).toThrow(TypeError);
  });
});

describe("Money arithmetic", () => {
  it("add and subtract are exact and inverse (property)", () => {
    fc.assert(
      fc.property(cents, cents, (a, b) => {
        const x = Money.fromCents(a);
        const y = Money.fromCents(b);
        expect(x.add(y).cents).toBe(a + b);
        expect(x.add(y).subtract(y).equals(x)).toBe(true);
      }),
      { numRuns: 10_000 },
    );
  });

  it("0.10 + 0.20 is exactly 0.30", () => {
    expect(eur("0,10").add(eur("0,20")).equals(eur("0,30"))).toBe(true);
  });

  it("sum, negate, compare", () => {
    expect(Money.sum([eur("1,00"), eur("2,50"), eur("-0,50")]).format()).toBe("3,00");
    expect(eur("5,00").negate().format()).toBe("-5,00");
    expect(eur("1,00").compare(eur("2,00"))).toBe(-1);
    expect(Money.zero.isZero()).toBe(true);
  });
});

describe("Rate", () => {
  it("parses and reduces", () => {
    expect(Rate.percent("19").toString()).toBe("19/100");
    expect(Rate.parse("0.07").toString()).toBe("7/100");
    expect(Rate.percent("50").toString()).toBe("1/2");
    expect(Rate.percent("16.5").toString()).toBe("33/200");
  });

  it("rejects invalid rates", () => {
    expect(() => Rate.parse("19%")).toThrow(RangeError);
    expect(() => Rate.of(1n, 0n)).toThrow(RangeError);
  });
});

/**
 * Reference values calculated by hand (kaufmännisch gerundet).
 * gross / 1.19 resp. / 1.07, net rounded to cents, tax = gross − net.
 */
describe("VAT reference table", () => {
  const r19 = Rate.percent("19");
  const r7 = Rate.percent("7");

  it.each([
    // gross, rate, net, tax
    ["119,00", r19, "100,00", "19,00"],
    ["1,00", r19, "0,84", "0,16"], // 0.8403…
    ["0,01", r19, "0,01", "0,00"], // 0.0084…
    ["9,99", r19, "8,39", "1,60"], // 8.3949…
    ["100,00", r19, "84,03", "15,97"], // 84.0336…
    ["1.000.000,00", r19, "840.336,13", "159.663,87"], // 840336.134…
    ["107,00", r7, "100,00", "7,00"],
    ["1,00", r7, "0,93", "0,07"], // 0.9345…
    ["10,70", r7, "10,00", "0,70"],
    ["-119,00", r19, "-100,00", "-19,00"],
  ])("gross %s → net %s, tax %s", (gross, rate, net, tax) => {
    const s = splitGross(eur(gross), rate);
    expect(s.net.format()).toBe(net);
    expect(s.tax.format()).toBe(tax);
  });

  it.each([
    ["100,00", r19, "19,00"],
    ["0,05", r19, "0,01"], // 0.0095
    ["0,02", r19, "0,00"], // 0.0038
    ["8,39", r19, "1,59"], // 1.5941
    ["12,50", r7, "0,88"], // 0.875 → half away from zero
    ["-12,50", r7, "-0,88"],
  ])("tax on net %s = %s", (net, rate, tax) => {
    expect(taxOnNet(eur(net), rate).format()).toBe(tax);
  });

  it("net + tax == gross and tax is within half a cent of the exact value (property)", () => {
    fc.assert(
      fc.property(fc.bigInt({ min: 1n, max: 100_000_000n }), fc.constantFrom(r19, r7), (c, rate) => {
        const gross = Money.fromCents(c);
        const { net, tax } = splitGross(gross, rate);
        expect(net.add(tax).equals(gross)).toBe(true);
        // exact net = c * den / (den + num); |net*(den+num) - c*den| <= (den+num)/2
        const d = rate.denominator + rate.numerator;
        const diff = net.cents * d - c * rate.denominator;
        expect((diff < 0n ? -diff : diff) * 2n <= d).toBe(true);
      }),
      { numRuns: 10_000 },
    );
  });
});

describe("allocate", () => {
  it("splits 100,00 into thirds without losing a cent", () => {
    expect(eur("100,00").allocate([1n, 1n, 1n]).map((m) => m.format())).toEqual([
      "33,34",
      "33,33",
      "33,33",
    ]);
  });

  it("splits by percentages", () => {
    expect(eur("10,00").allocate([70n, 30n]).map((m) => m.format())).toEqual(["7,00", "3,00"]);
  });

  it("handles negative amounts symmetrically", () => {
    expect(eur("-100,00").allocate([1n, 1n, 1n]).map((m) => m.format())).toEqual([
      "-33,34",
      "-33,33",
      "-33,33",
    ]);
  });

  it("rejects invalid weights", () => {
    expect(() => eur("1,00").allocate([])).toThrow(RangeError);
    expect(() => eur("1,00").allocate([0n, 0n])).toThrow(RangeError);
    expect(() => eur("1,00").allocate([1n, -1n])).toThrow(RangeError);
  });

  it("parts always sum exactly to the amount (property)", () => {
    fc.assert(
      fc.property(
        cents,
        fc.array(fc.bigInt({ min: 0n, max: 1_000n }), { minLength: 1, maxLength: 12 }).filter((w) =>
          w.some((x) => x > 0n),
        ),
        (c, weights) => {
          const parts = Money.fromCents(c).allocate(weights);
          expect(Money.sum(parts).cents).toBe(c);
          expect(parts).toHaveLength(weights.length);
          // no part deviates more than 1 cent from its exact share
          const total = weights.reduce((a, b) => a + b, 0n);
          parts.forEach((p, i) => {
            const exactTimesTotal = c * weights[i]!;
            const diff = p.cents * total - exactTimesTotal;
            expect((diff < 0n ? -diff : diff) <= total).toBe(true);
          });
        },
      ),
      { numRuns: 10_000 },
    );
  });
});
