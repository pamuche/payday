import { daysBetween, isIsoDate, isoDate, type IsoDate } from "./dates.js";
import type { Side } from "./ledger/types.js";
import { Money } from "./money.js";

// Documents (Belege, PLAN F): what a file name tells, which booking a document probably belongs to,
// and which files and index lines an export has. Pure; the files themselves are handled elsewhere.

/** Date and amount as many people write them into file names ("2026-03-14 Rechnung 119,00.pdf"). */
export function guessFromName(name: string): { date?: IsoDate; amount?: Money } {
  const s = name.replace(/\.[^.]{1,5}$/, "");
  const real = (y: string, m: string, d: string) => {
    const iso = `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
    return isIsoDate(iso) && Number(y) >= 1990 && Number(y) < 2100 ? isoDate(Number(y), Number(m), Number(d)) : undefined;
  };
  let date: IsoDate | undefined;
  for (const m of s.matchAll(/(?<!\d)(?:(\d{4})([-_.]?)(\d{2})\2(\d{2})|(\d{1,2})\.(\d{1,2})\.(\d{4}))(?!\d)/g))
    date ??= m[1] ? real(m[1], m[3]!, m[4]!) : real(m[7]!, m[6]!, m[5]!);
  const amount = /(?<![\d.,])(\d{1,3}(?:\.\d{3})+,\d{2}|\d{1,9},\d{2})(?!\d)/.exec(s)?.[1];
  return { ...(date ? { date } : {}), ...(amount ? { amount: Money.parse(amount) } : {}) };
}

/** The type by the first bytes, only for what the browser may show; everything else is a download. */
export function sniffDocument(b: Uint8Array): string {
  const head = String.fromCharCode(...b.subarray(0, 12));
  if (head.startsWith("%PDF-")) return "application/pdf";
  if (head.startsWith("\x89PNG\r\n\x1a\n")) return "image/png";
  if (head.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (head.startsWith("RIFF") && head.slice(8) === "WEBP") return "image/webp";
  return "application/octet-stream";
}

/** Largest document: uploaded, linked or found in a watched folder. */
export const DOCUMENT_MAX_BYTES = 25 * 1024 * 1024;

/** A folder of the document tree. */
export interface FolderNode {
  id: string;
  name: string;
  parentId?: string;
}

/** The folder and everything it lies in, from the top; ends at an unknown parent or a loop. */
export function folderChain<T extends FolderNode>(folders: ReadonlyMap<string, T>, id: string | undefined): T[] {
  const out: T[] = [];
  for (let f = id === undefined ? undefined : folders.get(id); f && !out.includes(f); f = f.parentId === undefined ? undefined : folders.get(f.parentId)) out.unshift(f);
  return out;
}

export interface DocumentFacts {
  date?: IsoDate;
  amount?: Money;
  partyId?: string;
}
export interface BookingFacts {
  id: string;
  date: IsoDate;
  lines: readonly { side: Side; amount: Money; partyId?: string }[];
}

/** An invoice may be paid weeks later. */
export const DOCUMENT_WITHIN_DAYS = 60;

/** The booking's total: Σ debit. */
export const bookingTotal = (e: Pick<BookingFacts, "lines">): Money => Money.sum(e.lines.filter((l) => l.side === "debit").map((l) => l.amount));

/**
 * Bookings a document probably belongs to: the same amount (total or one line), at most 60 days
 * apart, no other contact. The same contact comes first, then the closest date. Without an amount
 * there is no proposal, never a guess.
 */
export function proposeBookings<T extends BookingFacts>(d: DocumentFacts, bookings: readonly T[], max = 5): T[] {
  const { amount, date } = d;
  if (!amount) return [];
  return bookings
    .filter((e) => bookingTotal(e).equals(amount) || e.lines.some((l) => l.amount.equals(amount)))
    .map((e) => {
      const parties = e.lines.flatMap((l) => (l.partyId ? [l.partyId] : []));
      return { e, days: date ? Math.abs(daysBetween(date, e.date)) : 0, same: !!d.partyId && parties.includes(d.partyId), other: !!d.partyId && parties.length > 0 && !parties.includes(d.partyId) };
    })
    .filter((c) => !c.other && c.days <= DOCUMENT_WITHIN_DAYS)
    .sort((a, b) => Number(b.same) - Number(a.same) || a.days - b.days || (a.e.date < b.e.date ? 1 : a.e.date > b.e.date ? -1 : 0))
    .slice(0, max)
    .map((c) => c.e);
}

// ---------------------------------------------------------------- export by period (F2e)

/** Which date has to lie in the period. */
export const EXPORT_BASES = ["booking", "document", "posted"] as const;
export type ExportBasis = (typeof EXPORT_BASES)[number];

export interface ExportBooking {
  date: IsoDate;
  /** Day it was posted. */
  postedOn: IsoDate;
  number: number;
  fiscalYear: string;
  text: string;
  accounts: readonly string[];
  total: Money;
  /** Name of the first contact on its lines. */
  party?: string;
}
export interface ExportDocument {
  id: string;
  name: string;
  date?: IsoDate;
  number?: string;
  amount?: Money;
  party?: string;
  sha256: string;
  /** Posted bookings only: a draft has no number. */
  bookings: readonly ExportBooking[];
}
export interface ExportFilter {
  from: IsoDate;
  to: IsoDate;
  by: ExportBasis;
  /** Only bookings with a line on this account. */
  account?: string;
}
export interface ExportItem {
  document: ExportDocument;
  fileName: string;
  /** The bookings that fit the filter; empty for a document without booking. */
  bookings: ExportBooking[];
}

const part = (s: string, max: number) => s.normalize("NFC").replace(/[^\p{L}\p{N},]+/gu, "-").slice(0, max).replace(/^-+|-+$/g, "");

/** "2026-03-14_1234_Lieferant_119,00.pdf": date, booking number, contact, amount. */
function fileNameOf(d: ExportDocument, date: IsoDate | undefined, b: ExportBooking | undefined): string {
  const ext = /\.([A-Za-z0-9]{1,5})$/.exec(d.name)?.[1]?.toLowerCase();
  const who = d.party ?? b?.party ?? d.name.replace(/\.[^.]*$/, "");
  const amount = (d.amount ?? b?.total)?.format("de-DE").replace(/\./g, "");
  const parts = [date ?? "ohne-Datum", b ? String(b.number) : "ohne-Buchung", part(who, 40) || "Beleg", ...(amount ? [part(amount, 20)] : [])];
  return parts.join("_") + (ext ? `.${ext}` : "");
}

/** The files of an export in the order of their dates, each name once. */
export function planExport(documents: readonly ExportDocument[], f: ExportFilter): ExportItem[] {
  const within = (d: IsoDate | undefined) => d !== undefined && d >= f.from && d <= f.to;
  const order = (a: ExportBooking, b: ExportBooking) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.number - b.number);
  const items = documents.flatMap((document) => {
    const bookings = document.bookings
      .filter((b) => (f.account === undefined || b.accounts.includes(f.account)) && (f.by === "document" || within(f.by === "booking" ? b.date : b.postedOn)))
      .sort(order);
    if (f.by === "document" ? !within(document.date) || (f.account !== undefined && bookings.length === 0) : bookings.length === 0) return [];
    const [first] = bookings;
    const date = f.by === "document" ? document.date : f.by === "booking" ? first!.date : first!.postedOn;
    return [{ document, bookings, sort: `${date}|${String(first?.number ?? 0).padStart(9, "0")}|${document.id}`, fileName: fileNameOf(document, date, first) }];
  });
  items.sort((a, b) => (a.sort < b.sort ? -1 : 1));
  const used = new Set<string>();
  return items.map(({ document, bookings, fileName }) => {
    let name = fileName;
    // compared in lower case: Windows and macOS don't tell the cases apart
    for (let n = 2; used.has(name.toLowerCase()); n++) name = fileName.replace(/(\.[a-z0-9]{1,5})?$/, `_${n}$1`);
    used.add(name.toLowerCase());
    return { document, bookings, fileName: name };
  });
}

/** State of a file in the export: only good files are in it, the index names the others. */
export type FileState = "ok" | "missing" | "damaged";
const STATE_TEXT: Record<FileState, string> = { ok: "ok", missing: "Datei fehlt", damaged: "Datei beschädigt" };

export const INDEX_COLUMNS = ["Datei", "Belegdatum", "Belegnummer", "Geschäftspartner", "Betrag", "Buchungsjahr", "Buchungsnummer", "Buchungsdatum", "Buchungstext", "Buchungsbetrag", "Konten", "Originalname", "SHA-256", "Status"] as const;

/** index.csv: one line per document and booking (semicolons, German numbers, for a spreadsheet). */
export function exportIndex(items: readonly ExportItem[], stateOf: (documentId: string) => FileState): string {
  const cell = (v: string) => {
    // a text that starts like a formula must stay text in a spreadsheet
    const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
    return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const amount = (m: Money | undefined) => m?.format("de-DE").replace(/\./g, "") ?? "";
  const lines = items.flatMap(({ document: d, fileName, bookings }) =>
    (bookings.length ? bookings : [undefined]).map((b) =>
      [
        fileName, d.date ?? "", d.number ?? "", d.party ?? "", amount(d.amount), b?.fiscalYear ?? "", b ? String(b.number) : "", b?.date ?? "", b?.text ?? "",
        amount(b?.total), b?.accounts.join(" ") ?? "", d.name, d.sha256, STATE_TEXT[stateOf(d.id)],
      ].map(cell).join(";"),
    ),
  );
  return [INDEX_COLUMNS.join(";"), ...lines].join("\r\n") + "\r\n";
}
