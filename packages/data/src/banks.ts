import { DataFileError, type Issue, type Result } from "./issues.js";
import { isRecord, parseYaml, toYaml } from "./yaml.js";

// Bank profiles (PLAN D0): BLZ and the layout of the bank's CSV export, as data files banks/<id>.yaml.
// The import configurations users make in the app (D6) are files of the same format.

export const CSV_FIELDS = [
  "account_iban", "booking_date", "value_date", "name", "name_in", "name_out", "iban", "bic", "purpose", "purpose_more", "booking_text",
  "amount", "sign", "debit", "credit", "currency", "balance", "end_to_end_id", "creditor_id", "mandate_id", "status",
] as const;
export type CsvField = (typeof CSV_FIELDS)[number];
/** Besides these, `amount` or `debit`/`credit` is needed. */
export const CSV_REQUIRED: readonly CsvField[] = ["booking_date", "purpose"];
export const DATE_FORMATS = ["DD.MM.YYYY", "DD.MM.YY", "DD/MM/YYYY", "MM/DD/YYYY", "YYYY-MM-DD"] as const;
export const AMOUNT_FORMATS = ["de-DE", "en"] as const;
export const DELIMITERS = [";", ",", "\t"] as const;

export interface CsvPreset {
  id: string;
  source: string;
  /** Compared with a real export or a published parser. */
  verified: boolean;
  delimiter: (typeof DELIMITERS)[number];
  dateFormat: (typeof DATE_FORMATS)[number];
  amountFormat: (typeof AMOUNT_FORMATS)[number];
  /**
   * Column header(s) per field; the first one present in the file is used. All columns of
   * `purpose_more` are appended to the purpose. `debit`/`credit`: two amount columns (Soll, Haben).
   */
  columns: Partial<Record<CsvField, string[]>>;
  /** Values of the status column that mean "not booked yet". */
  pending: string[];
  /** Values of the `sign` column that mean money out (e.g. "S"), for files with unsigned amounts. */
  outgoing: string[];
  /** Start of the label of the line above the table that holds the period / the balance. */
  periodLabel?: string;
  balanceLabel?: string;
}

export interface BankProfile {
  id: string;
  name: string;
  blz: string[];
  /** Bank account in the company configuration, for files that don't name their IBAN (own configurations). */
  bankAccount?: string;
  csv: CsvPreset[];
}

const strings = (v: unknown): string[] | undefined => {
  const list = Array.isArray(v) ? v : [v];
  return list.length > 0 && list.every((x) => typeof x === "string" && x.trim()) ? (list as string[]) : undefined;
};

export function parseBankProfile(text: string, file: string): Result<BankProfile> {
  let raw: unknown;
  try {
    raw = parseYaml(text, file);
  } catch (e) {
    if (e instanceof DataFileError) return { ok: false, issues: [e.issue] };
    throw e;
  }
  return readBankProfile(raw, file);
}

/** The same from an already parsed file. */
export function readBankProfile(raw: unknown, file: string): Result<BankProfile> {
  const issues: Issue[] = [];
  const bad = (message: string) => void issues.push({ file, message });
  if (!isRecord(raw)) return { ok: false, issues: [{ file, message: "expected a mapping" }] };
  if (typeof raw.id !== "string" || !/^[a-z0-9-]+$/.test(raw.id)) bad("id: lower case letters, digits and -");
  if (typeof raw.name !== "string" || !raw.name) bad("name: required");
  const blz = raw.blz === undefined ? [] : (strings(raw.blz) ?? []);
  if (raw.blz !== undefined && (blz.length === 0 || blz.some((b) => !/^\d{8}$/.test(b)))) bad("blz: quoted numbers with 8 digits");
  const csv: CsvPreset[] = [];
  (Array.isArray(raw.csv) ? raw.csv : []).forEach((c: unknown, i) => {
    const p = `csv[${i}]`;
    if (!isRecord(c)) return bad(`${p}: expected a mapping`);
    if (typeof c.id !== "string" || !c.id) bad(`${p}.id: required`);
    if (typeof c.source !== "string" || !c.source) bad(`${p}.source: required`);
    if (typeof c.verified !== "boolean") bad(`${p}.verified: true or false`);
    const delimiter = c.delimiter ?? ";";
    if (!DELIMITERS.includes(delimiter as never)) bad(`${p}.delimiter: ";", "," or a tab`);
    if (!DATE_FORMATS.includes(c.date_format as never)) bad(`${p}.date_format: one of ${DATE_FORMATS.join(", ")}`);
    if (!AMOUNT_FORMATS.includes(c.amount_format as never)) bad(`${p}.amount_format: one of ${AMOUNT_FORMATS.join(", ")}`);
    const columns: CsvPreset["columns"] = {};
    for (const [k, v] of Object.entries(isRecord(c.columns) ? c.columns : {})) {
      const names = strings(v);
      if (!CSV_FIELDS.includes(k as CsvField)) bad(`${p}.columns.${k}: unknown field`);
      else if (!names) bad(`${p}.columns.${k}: column name(s) expected`);
      else columns[k as CsvField] = names;
    }
    for (const f of CSV_REQUIRED) if (!columns[f]) bad(`${p}.columns.${f}: required`);
    if (!columns.amount && !columns.debit && !columns.credit) bad(`${p}.columns.amount: required (or debit and credit)`);
    if (columns.amount && (columns.debit || columns.credit)) bad(`${p}.columns: either amount or debit and credit`);
    const outgoing = c.outgoing === undefined ? [] : (strings(c.outgoing) ?? []);
    if ((outgoing.length > 0) !== !!columns.sign) bad(`${p}.outgoing: needed together with columns.sign`);
    const pending = c.pending === undefined ? [] : (strings(c.pending) ?? []);
    if (pending.length > 0 && !columns.status) bad(`${p}.pending: needs columns.status`);
    csv.push({
      id: String(c.id),
      source: String(c.source),
      verified: c.verified === true,
      delimiter: delimiter as CsvPreset["delimiter"],
      dateFormat: c.date_format as CsvPreset["dateFormat"],
      amountFormat: c.amount_format as CsvPreset["amountFormat"],
      columns,
      pending,
      outgoing,
      ...(typeof c.period_label === "string" ? { periodLabel: c.period_label } : {}),
      ...(typeof c.balance_label === "string" ? { balanceLabel: c.balance_label } : {}),
    });
  });
  if (raw.bank_account !== undefined && typeof raw.bank_account !== "string") bad("bank_account: text expected");
  if (issues.length) return { ok: false, issues };
  return { ok: true, value: { id: String(raw.id), name: String(raw.name), blz, ...(raw.bank_account ? { bankAccount: String(raw.bank_account) } : {}), csv } };
}

/** The file content of a profile (known keys only, always in the same order). */
export function bankProfileToRaw(p: BankProfile): Record<string, unknown> {
  const names = (v: string[]) => (v.length === 1 ? v[0] : v);
  return {
    id: p.id,
    name: p.name,
    ...(p.blz.length ? { blz: p.blz } : {}),
    ...(p.bankAccount ? { bank_account: p.bankAccount } : {}),
    csv: p.csv.map((c) => ({
      id: c.id,
      source: c.source,
      verified: c.verified,
      delimiter: c.delimiter,
      date_format: c.dateFormat,
      amount_format: c.amountFormat,
      ...(c.periodLabel ? { period_label: c.periodLabel } : {}),
      ...(c.balanceLabel ? { balance_label: c.balanceLabel } : {}),
      columns: Object.fromEntries(CSV_FIELDS.filter((f) => c.columns[f]).map((f) => [f, names(c.columns[f]!)])),
      ...(c.outgoing.length ? { outgoing: c.outgoing } : {}),
      ...(c.pending.length ? { pending: c.pending } : {}),
    })),
  };
}

export const bankProfileToYaml = (p: BankProfile): string => toYaml(bankProfileToRaw(p));
