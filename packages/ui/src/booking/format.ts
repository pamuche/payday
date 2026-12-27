import { Money, uuidv7, type DraftLine } from "@payday/core";
import type { DraftLineDto, TaxCode } from "../api/client";

// Small helpers between the core types and the JSON the server takes.

export function newEntryId(): string {
  const r = new Uint8Array(10);
  crypto.getRandomValues(r);
  return uuidv7(BigInt(new Date().getTime()), r);
}

export function toLineDto(l: DraftLine): DraftLineDto {
  const out: DraftLineDto = { account: l.account, side: l.side, amount: l.amount.cents.toString() };
  if (l.taxCode !== undefined) out.taxCode = l.taxCode;
  if (l.amountIs) out.amountIs = l.amountIs;
  if (l.text) out.text = l.text;
  if (l.partyId) out.partyId = l.partyId;
  return out;
}

/** A user-entered amount (German or English format) or undefined when invalid. */
export function parseAmount(s: string, lang: "de" | "en"): Money | undefined {
  if (!s.trim()) return undefined;
  try {
    return Money.parse(s.replace(/\s|€/g, ""), lang === "en" ? "en" : "de-DE");
  } catch {
    return undefined;
  }
}

export function formatCents(cents: string | bigint, lang: "de" | "en"): string {
  return Money.fromCents(BigInt(cents)).format(lang === "en" ? "en" : "de-DE");
}

/** "19/100" → "19 %", "1/40" → "2,5 %". */
export function formatRate(fraction: string, lang: "de" | "en"): string {
  const [n, d] = fraction.split("/").map((x) => BigInt(x)) as [bigint, bigint];
  const bp = (n * 10000n) / d; // basis points, exact for the usual rates
  const whole = bp / 100n;
  const frac = (bp % 100n).toString().padStart(2, "0").replace(/0+$/, "");
  return `${whole}${frac ? (lang === "en" ? "." : ",") + frac : ""} %`;
}

/** The rate of a tax code on a date, or undefined (not yet valid). */
export function rateOn(code: TaxCode, date: string): string | undefined {
  let rate: string | undefined;
  for (const r of [...code.rates].sort((a, b) => (a.from < b.from ? -1 : 1))) if (r.from <= date) rate = r.rate;
  return rate;
}

/** Tax code kinds that fit money going out / coming in. */
export const KINDS_FOR = {
  out: ["input", "reverse_charge", "ig_acquisition", "not_taxable", "exempt"],
  in: ["output", "exempt", "not_taxable"],
} as const;

/** Amount with sign: + for Soll (positive), − for Haben (negative), nothing for 0. */
export function signed(cents: bigint, lang: "de" | "en"): string {
  if (cents === 0n) return formatCents(0n, lang);
  return `${cents > 0n ? "+" : "−"}${formatCents(cents > 0n ? cents : -cents, lang)}`;
}
