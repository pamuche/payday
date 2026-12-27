import { AMOUNT_FORMATS, CSV_FIELDS, DATE_FORMATS, DELIMITERS, type BankProfile, type CsvField } from "@payday/data";
import { HEADER_SEARCH, table } from "./csv.js";
import { decode } from "./read.js";
import { BankFileError, fail } from "./types.js";
import { isZip } from "./zip.js";

// Setting up an import (D6): what a CSV file looks like, and a first guess how to read it.

export interface CsvInspection {
  delimiter: (typeof DELIMITERS)[number];
  /** The first lines, for choosing the header line. */
  rows: string[][];
  /** Index in `rows` of the line that looks like the column names. */
  headerRow: number;
  dateFormat: (typeof DATE_FORMATS)[number];
  amountFormat: (typeof AMOUNT_FORMATS)[number];
  /** Columns recognised by the names the known banks use. */
  columns: Partial<Record<CsvField, string>>;
}

export function inspectCsv(bytes: Uint8Array, profiles: Iterable<BankProfile>, delimiter?: CsvInspection["delimiter"]): CsvInspection {
  const text = isZip(bytes) ? "" : decode(bytes);
  if (!text.trim() && !isZip(bytes)) return fail("bank_file_empty", "the file is empty");
  if (isZip(bytes) || /^\s*</.test(text) || /^:20:/m.test(text)) return fail("bank_config_not_csv", "only CSV files need a configuration; CAMT and MT940 are read as they are");
  // The separator that gives the most cells.
  const tables = (delimiter ? [delimiter] : DELIMITERS).flatMap((d) => {
    try {
      const rows = table(text, d).slice(0, HEADER_SEARCH).map((r) => r.cells.map((c) => c.trim()));
      return [{ d, rows, cells: rows.reduce((n, r) => n + r.length - 1, 0) }];
    } catch (e) {
      if (e instanceof BankFileError) return [];
      throw e;
    }
  });
  const best = tables.sort((a, b) => b.cells - a.cells)[0];
  if (!best || best.cells === 0) return fail("bank_file_unknown", "no table found in the file");

  const names = new Map<string, CsvField>();
  for (const p of profiles) for (const c of p.csv) for (const f of CSV_FIELDS) for (const n of c.columns[f] ?? []) if (!names.has(n.toLowerCase())) names.set(n.toLowerCase(), f);
  const known = (r: string[]) => r.filter((c) => names.has(c.toLowerCase())).length;
  const widest = best.rows.reduce((n, r) => Math.max(n, r.length), 0);
  // Known names decide; else the first line that is as wide as the table.
  let headerRow = best.rows.findIndex((r) => r.length === widest);
  best.rows.forEach((r, i) => {
    if (known(r) > Math.max(1, known(best.rows[headerRow]!))) headerRow = i;
  });
  const columns: CsvInspection["columns"] = {};
  for (const c of best.rows[headerRow]!) {
    const f = names.get(c.toLowerCase());
    if (f && !columns[f]) columns[f] = c;
  }
  const values = best.rows.slice(headerRow + 1).flat();
  return { delimiter: best.d, rows: best.rows, headerRow, dateFormat: guessDate(values), amountFormat: guessAmount(values), columns };
}

function guessDate(values: string[]): CsvInspection["dateFormat"] {
  if (values.some((v) => /^\d{1,2}\.\d{1,2}\.\d{4}$/.test(v))) return "DD.MM.YYYY";
  if (values.some((v) => /^\d{1,2}\.\d{1,2}\.\d{2}$/.test(v))) return "DD.MM.YY";
  const slashes = values.map((v) => /^(\d{1,2})\/(\d{1,2})\/\d{4}$/.exec(v)).filter((m) => m !== null);
  if (slashes.some((m) => Number(m[2]) > 12)) return "MM/DD/YYYY";
  if (slashes.length > 0) return "DD/MM/YYYY";
  return values.some((v) => /^\d{4}-\d{2}-\d{2}$/.test(v)) ? "YYYY-MM-DD" : "DD.MM.YYYY";
}

const guessAmount = (values: string[]): CsvInspection["amountFormat"] =>
  values.filter((v) => /^[+-]?[\d,]*\.\d{2}$/.test(v)).length > values.filter((v) => /^[+-]?[\d.]*,\d{1,2}$/.test(v)).length ? "en" : "de-DE";
