import { Money, isValidIban, type IsoDate } from "@payday/core";
import { DataFileError, parseCsv, type CsvField, type CsvPreset } from "@payday/data";
import { compact, fail, reference, requireDate, type BankFile, type BankStatement, type BankTransaction } from "./types.js";

// CSV exports, read with the layouts in packages/data/banks/*.yaml. The layout is recognised by its column names.

/** The column names are looked for in the first lines of the file. */
export const HEADER_SEARCH = 40;

interface Row {
  line: number;
  cells: string[];
}

export function table(text: string, delimiter: string): Row[] {
  try {
    const t = parseCsv(text, "CSV", delimiter);
    return [{ line: 1, cells: t.header }, ...t.rows];
  } catch (e) {
    if (e instanceof DataFileError) return fail("bank_file_broken", e.message);
    throw e;
  }
}

/** Column index per field, or undefined when a needed column is missing. */
function columnsOf(p: CsvPreset, header: readonly string[]): Partial<Record<CsvField, number>> | undefined {
  const cells = header.map((h) => h.trim());
  const out: Partial<Record<CsvField, number>> = {};
  for (const [field, names] of Object.entries(p.columns) as [CsvField, string[]][]) {
    // the last one: ING has "Währung" after the balance and again after the amount
    const i = names.map((n) => cells.lastIndexOf(n)).find((x) => x >= 0);
    if (i !== undefined) out[field] = i;
    else if (field === "booking_date" || field === "purpose" || field === "amount" || field === "sign") return undefined;
  }
  return out.amount === undefined && out.debit === undefined && out.credit === undefined ? undefined : out;
}

/**
 * The layout that fits best (most columns found), or undefined. `strict`: a file that can't be read
 * with any separator is reported as damaged instead of "not this layout".
 */
export function parseBankCsv(text: string, presets: readonly CsvPreset[], strict = false): BankFile | undefined {
  let best: { preset: CsvPreset; rows: Row[]; at: number; cols: Partial<Record<CsvField, number>> } | undefined;
  let error: unknown;
  for (const delimiter of new Set(presets.map((p) => p.delimiter))) {
    let rows: Row[];
    try {
      rows = table(text, delimiter);
    } catch (e) {
      error = e; // may still be readable with another separator
      continue;
    }
    for (const [at, r] of rows.slice(0, HEADER_SEARCH).entries())
      for (const preset of presets) {
        if (preset.delimiter !== delimiter) continue;
        const cols = columnsOf(preset, r.cells);
        if (cols && (!best || Object.keys(cols).length > Object.keys(best.cols).length)) best = { preset, rows, at, cols };
      }
  }
  if (!best && error && strict) throw error;
  if (!best) return undefined;
  const { preset, rows } = best;
  const warnings = preset.verified
    ? []
    : [{ code: "bank_layout_unverified", message: `the CSV layout ${preset.id} has not been compared with a real export yet; check the transactions`, params: { layout: preset.id } }];
  return { format: preset.id, statements: [read(preset, best.cols, rows.slice(0, best.at), rows.slice(best.at + 1), rows[best.at]!.cells.map((c) => c.trim()))], warnings };
}

const DATE = /(\d{2}[./]\d{2}[./](?:\d{4}|\d{2})|\d{4}-\d{2}-\d{2})(?!\d)/g;

function day(text: string, format: CsvPreset["dateFormat"], where: string): IsoDate {
  const s = text.trim();
  if (format === "YYYY-MM-DD") return requireDate(s, where);
  const m = (format.includes("/") ? /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/ : /^(\d{1,2})\.(\d{1,2})\.(\d{4}|\d{2})$/).exec(s);
  if (!m) return fail("bank_date", `${where}: invalid date "${s}"`, { where, value: s });
  const [d, mo] = format.startsWith("MM") ? [m[2]!, m[1]!] : [m[1]!, m[2]!];
  return requireDate(`${m[3]!.length === 2 ? "20" : ""}${m[3]}-${mo.padStart(2, "0")}-${d.padStart(2, "0")}`, where);
}

function money(text: string, p: CsvPreset, where: string): Money {
  const s = text.replace(/[\s€]|EUR/g, "").replace("−", "-");
  try {
    return Money.parse(s, p.amountFormat);
  } catch {
    return fail("bank_amount", `${where}: invalid amount "${text}"`, { where, value: text });
  }
}

/** One signed amount, an amount with a Soll/Haben mark, or two columns (debit out, credit in). */
function amountOf(p: CsvPreset, cell: (f: CsvField) => string | undefined, where: string): Money {
  if (p.columns.amount) {
    const m = money(cell("amount") ?? "", p, where);
    return p.outgoing.includes(cell("sign") ?? "") && !m.isNegative() ? m.negate() : m;
  }
  const [out, in_] = [cell("debit"), cell("credit")];
  if (!out && !in_) return fail("bank_amount", `${where}: no amount`, { where, value: "" });
  const debit = out ? money(out, p, where) : Money.zero;
  return (in_ ? money(in_, p, where) : Money.zero).subtract(debit.isNegative() ? debit.negate() : debit);
}

function read(p: CsvPreset, cols: Partial<Record<CsvField, number>>, head: Row[], body: Row[], header: readonly string[]): BankStatement {
  const width = Math.max(cols.booking_date!, cols.purpose!, cols.amount ?? 0, cols.debit ?? 0, cols.credit ?? 0);
  const more = (p.columns.purpose_more ?? []).map((n) => header.lastIndexOf(n)).filter((i) => i >= 0);
  let pending = 0;
  let own: string | undefined;
  const rows: { tx: BankTransaction; balance?: Money }[] = [];
  for (const r of body) {
    const where = `line ${r.line}`;
    if (r.cells.every((c) => !c.trim())) continue;
    if (r.cells.length <= width) fail("bank_file_broken", `${where}: too few columns`);
    const cell = (f: CsvField) => (cols[f] === undefined ? undefined : r.cells[cols[f]!]?.trim() || undefined);
    if (p.pending.includes(cell("status") ?? "")) {
      pending++;
      continue;
    }
    const currency = cell("currency");
    if (currency && currency !== "EUR") fail("bank_currency", `${where}: only EUR is supported, not ${currency}`, { currency });
    const account = cell("account_iban")?.replace(/\s/g, "").toUpperCase();
    if (account && own && account !== own) fail("bank_several_accounts", `${where}: the file holds more than one account`);
    own ??= account;
    const amount = amountOf(p, cell, where);
    const bookingDate = day(cell("booking_date") ?? "", p.dateFormat, where);
    const value = cell("value_date");
    const balance = cell("balance");
    rows.push({
      tx: compact<BankTransaction>({
        bookingDate,
        valueDate: value ? day(value, p.dateFormat, where) : bookingDate,
        amount,
        name: cell("name") ?? cell(amount.isNegative() ? "name_out" : "name_in"),
        iban: cell("iban")?.replace(/\s/g, "").toUpperCase(),
        bic: cell("bic"),
        purpose: [cell("purpose"), ...more.map((i) => r.cells[i])].map((s) => s?.replace(/\s+/g, " ").trim()).filter(Boolean).join(" "),
        bookingText: cell("booking_text"),
        endToEndId: reference(cell("end_to_end_id")),
        mandateId: reference(cell("mandate_id")),
        creditorId: cell("creditor_id"),
      }),
      ...(balance ? { balance: money(balance, p, where) } : {}),
    });
  }
  if (newestFirst(rows)) rows.reverse();
  const first = rows[0];
  const last = rows.at(-1);

  // Lines above the table: own IBAN, period, balance.
  for (const c of head.flatMap((r) => r.cells)) {
    const s = c.replace(/\s/g, "").toUpperCase();
    if (!own && isValidIban(s)) own = s;
  }
  const line = (label: string | undefined) => (label ? head.find((r) => r.cells[0]?.trim().startsWith(label)) : undefined);
  const period = line(p.periodLabel)?.cells.join(" ").match(DATE);
  // the lines above the table may use four-digit years where the table has two
  const toIso = (s: string) => day(s, /^\d{4}-/.test(s) ? "YYYY-MM-DD" : p.dateFormat, p.periodLabel ?? p.balanceLabel ?? "");
  const from = period?.length === 2 ? toIso(period[0]!) : undefined;
  const to = period?.length === 2 ? toIso(period[1]!) : undefined;
  const sum = Money.sum(rows.map((r) => r.tx.amount));
  let opening = first?.balance?.subtract(first.tx.amount);
  let closing = last?.balance;
  const stated = line(p.balanceLabel);
  const statedDay = stated?.cells[0]?.match(DATE)?.[0];
  // The stated balance is the one on the day of the export: only usable when the period reaches that day.
  if (!closing && stated && statedDay && to && toIso(statedDay) <= to) {
    closing = money(stated.cells[1] ?? "", p, p.balanceLabel!);
    opening = closing.subtract(sum);
  }
  return compact<BankStatement>({
    iban: own,
    from: from ?? first?.tx.bookingDate,
    to: to ?? last?.tx.bookingDate,
    opening,
    closing,
    transactions: rows.map((r) => r.tx),
    pending,
  });
}

/** Banks export newest first or oldest first; within one day only the running balance tells. */
function newestFirst(rows: { tx: BankTransaction; balance?: Money }[]): boolean {
  const [a, z] = [rows[0], rows.at(-1)];
  if (!a || !z || a === z) return false;
  if (a.tx.bookingDate !== z.tx.bookingDate) return a.tx.bookingDate > z.tx.bookingDate;
  const next = rows[1]!;
  return !!a.balance && !!next.balance && a.balance.subtract(a.tx.amount).equals(next.balance);
}
