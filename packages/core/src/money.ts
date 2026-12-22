/**
 * Money as integer cents (bigint). No floating point anywhere.
 *
 * Rounding is always explicit. The default is kaufmännisches Runden
 * (half away from zero), which is what German bookkeeping expects.
 */

export type RoundingMode = "half-away-from-zero" | "half-even" | "down" | "up";

export const DEFAULT_ROUNDING: RoundingMode = "half-away-from-zero";

/** Integer division n / d with explicit rounding. d must not be 0. */
export function divRound(n: bigint, d: bigint, mode: RoundingMode = DEFAULT_ROUNDING): bigint {
  if (d === 0n) throw new RangeError("division by zero");
  if (d < 0n) {
    n = -n;
    d = -d;
  }
  const negative = n < 0n;
  const absN = negative ? -n : n;
  let q = absN / d;
  const r = absN % d;
  if (r !== 0n) {
    const twice = r * 2n;
    switch (mode) {
      case "half-away-from-zero":
        if (twice >= d) q += 1n;
        break;
      case "half-even":
        if (twice > d || (twice === d && q % 2n === 1n)) q += 1n;
        break;
      case "up":
        q += 1n;
        break;
      case "down":
        break;
    }
  }
  return negative ? -q : q;
}

/** An exact rational rate, e.g. 19 % = 19/100. */
export class Rate {
  private constructor(
    readonly numerator: bigint,
    readonly denominator: bigint,
  ) {}

  /** Parse a decimal string like "0.19" or "19" (with percent=true). */
  static parse(value: string, opts: { percent?: boolean } = {}): Rate {
    const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value.trim());
    if (!m) throw new RangeError(`invalid rate: ${value}`);
    const frac = m[3] ?? "";
    let num = BigInt(m[2]! + frac);
    let den = 10n ** BigInt(frac.length);
    if (opts.percent) den *= 100n;
    if (m[1] === "-") num = -num;
    return Rate.of(num, den);
  }

  static percent(value: string): Rate {
    return Rate.parse(value, { percent: true });
  }

  static of(numerator: bigint, denominator: bigint): Rate {
    if (denominator === 0n) throw new RangeError("rate denominator is 0");
    if (denominator < 0n) {
      numerator = -numerator;
      denominator = -denominator;
    }
    const g = gcd(numerator < 0n ? -numerator : numerator, denominator);
    return new Rate(numerator / g, denominator / g);
  }

  toString(): string {
    return `${this.numerator}/${this.denominator}`;
  }
}

function gcd(a: bigint, b: bigint): bigint {
  while (b !== 0n) [a, b] = [b, a % b];
  return a === 0n ? 1n : a;
}

export type MoneyLocale = "de-DE" | "en";

const SEPARATORS: Record<MoneyLocale, { group: string; decimal: string }> = {
  "de-DE": { group: ".", decimal: "," },
  en: { group: ",", decimal: "." },
};

export class Money {
  private constructor(readonly cents: bigint) {}

  static readonly zero = new Money(0n);

  static fromCents(cents: bigint): Money {
    if (typeof cents !== "bigint") throw new TypeError("Money needs bigint cents");
    return new Money(cents);
  }

  /**
   * Parse a user-entered amount. Accepts an optional sign, grouping
   * separators in the right places and up to 2 decimals.
   * de-DE: "1.234,56"  en: "1,234.56"
   */
  static parse(input: string, locale: MoneyLocale = "de-DE"): Money {
    const { group, decimal } = SEPARATORS[locale];
    const g = escapeRegex(group);
    const d = escapeRegex(decimal);
    const re = new RegExp(`^([+-]?)(\\d{1,3}(?:${g}\\d{3})+|\\d+)(?:${d}(\\d{1,2}))?$`);
    const m = re.exec(input.trim());
    if (!m) throw new RangeError(`invalid amount: "${input}"`);
    const whole = BigInt(m[2]!.split(group).join(""));
    const frac = BigInt((m[3] ?? "").padEnd(2, "0") || "0");
    const cents = whole * 100n + frac;
    return new Money(m[1] === "-" ? -cents : cents);
  }

  format(locale: MoneyLocale = "de-DE"): string {
    const { group, decimal } = SEPARATORS[locale];
    const negative = this.cents < 0n;
    const abs = negative ? -this.cents : this.cents;
    const whole = (abs / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, group);
    const frac = (abs % 100n).toString().padStart(2, "0");
    return `${negative ? "-" : ""}${whole}${decimal}${frac}`;
  }

  add(other: Money): Money {
    return new Money(this.cents + other.cents);
  }

  subtract(other: Money): Money {
    return new Money(this.cents - other.cents);
  }

  negate(): Money {
    return new Money(-this.cents);
  }

  isZero(): boolean {
    return this.cents === 0n;
  }

  isNegative(): boolean {
    return this.cents < 0n;
  }

  equals(other: Money): boolean {
    return this.cents === other.cents;
  }

  compare(other: Money): -1 | 0 | 1 {
    return this.cents < other.cents ? -1 : this.cents > other.cents ? 1 : 0;
  }

  /** this × rate, rounded to whole cents. */
  multiply(rate: Rate, mode: RoundingMode = DEFAULT_ROUNDING): Money {
    return new Money(divRound(this.cents * rate.numerator, rate.denominator, mode));
  }

  /**
   * Split into parts proportional to the given non-negative integer weights.
   * The parts always sum exactly to this amount (largest remainder method;
   * ties go to the earlier part).
   */
  allocate(weights: readonly bigint[]): Money[] {
    if (weights.length === 0) throw new RangeError("no weights");
    if (weights.some((w) => w < 0n)) throw new RangeError("negative weight");
    const total = weights.reduce((a, b) => a + b, 0n);
    if (total === 0n) throw new RangeError("weights sum to 0");
    const negative = this.cents < 0n;
    const abs = negative ? -this.cents : this.cents;
    const shares = weights.map((w) => (abs * w) / total);
    const remainders = weights.map((w, i) => ({ i, r: (abs * w) % total }));
    let left = abs - shares.reduce((a, b) => a + b, 0n);
    remainders.sort((a, b) => (a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1));
    for (const { i } of remainders) {
      if (left === 0n) break;
      shares[i]! += 1n;
      left -= 1n;
    }
    return shares.map((s) => new Money(negative ? -s : s));
  }

  static sum(items: readonly Money[]): Money {
    return new Money(items.reduce((a, m) => a + m.cents, 0n));
  }

  toJSON(): string {
    return this.cents.toString();
  }
}

/** Split a gross amount into net and tax. net + tax === gross always. */
export function splitGross(
  gross: Money,
  rate: Rate,
  mode: RoundingMode = DEFAULT_ROUNDING,
): { net: Money; tax: Money } {
  // net = gross / (1 + rate) = gross * den / (den + num)
  const net = Money.fromCents(
    divRound(gross.cents * rate.denominator, rate.denominator + rate.numerator, mode),
  );
  return { net, tax: gross.subtract(net) };
}

/** Tax on a net amount. */
export function taxOnNet(net: Money, rate: Rate, mode: RoundingMode = DEFAULT_ROUNDING): Money {
  return net.multiply(rate, mode);
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
