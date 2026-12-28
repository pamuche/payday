import type { ImportBookingsDto, StoredBankTxDto } from "../api/client";
import { formatCents } from "../booking/format";
import { formatDateText } from "../dates";

// The transaction list of the bank screen: filters and search. Pure.

export type StatusFilter = "all" | "uncertain" | "duplicate";

/** Decided duplicates show only under "Duplikate". Every search word must match date, name, purpose, IBAN or amount. */
export function filterTransactions(rows: readonly StoredBankTxDto[], f: { q: string; bankId: string; status: StatusFilter }, lang: "de" | "en"): StoredBankTxDto[] {
  const words = f.q.toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((r) => {
    if (f.bankId && r.bankId !== f.bankId) return false;
    if (f.status === "all" ? r.status === "duplicate" : r.status !== f.status) return false;
    if (words.length === 0) return true;
    const text = [formatDateText(r.bookingDate, lang), r.bookingDate, r.name, r.purpose, r.iban, r.bookingText, formatCents(r.amount, lang)].filter(Boolean).join(" ").toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

/** File content as base64 (in parts: the argument list of fromCharCode is limited). */
export function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
}

/** What became (or would become) of the imported transactions, in words. */
export function bookingsText(t: (key: string, values: Record<string, string | number>) => string, b: ImportBookingsDto): string {
  return (["posted", "draft", "open"] as const)
    .filter((k) => b[k] > 0)
    .map((k) => t(`bank.bookings.${k}`, { n: b[k], account: b.account ?? "" }))
    .join(" ");
}
