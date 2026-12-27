import type { Issue, Result } from "./issues.js";
import { isRecord, parseYaml } from "./yaml.js";

// Bank profiles (PLAN D0): BLZ and the layout of the bank's CSV export, as data files banks/<id>.yaml.

export const CSV_FIELDS = [
  "account_iban", "booking_date", "value_date", "name", "name_in", "name_out", "iban", "bic", "purpose", "booking_text",
  "amount", "currency", "balance", "end_to_end_id", "creditor_id", "mandate_id", "status",
] as const;
export type CsvField = (typeof CSV_FIELDS)[number];
const REQUIRED: readonly CsvField[] = ["booking_date", "amount", "purpose"];
const DATE_FORMATS = ["DD.MM.YYYY", "DD.MM.YY", "YYYY-MM-DD"] as const;
const AMOUNT_FORMATS = ["de-DE", "en"] as const;

export interface CsvPreset {
  id: string;
  source: string;
  /** Compared with a real export or a published parser. */
  verified: boolean;
  dateFormat: (typeof DATE_FORMATS)[number];
  amountFormat: (typeof AMOUNT_FORMATS)[number];
  /** Column header(s) per field; the first one present in the file is used. */
  columns: Partial<Record<CsvField, string[]>>;
  /** Values of the status column that mean "not booked yet". */
  pending: string[];
  /** Start of the label of the line above the table that holds the period / the balance. */
  periodLabel?: string;
  balanceLabel?: string;
}

export interface BankProfile {
  id: string;
  name: string;
  blz: string[];
  csv: CsvPreset[];
}

const strings = (v: unknown): string[] | undefined => {
  const list = Array.isArray(v) ? v : [v];
  return list.length > 0 && list.every((x) => typeof x === "string" && x.trim()) ? (list as string[]) : undefined;
};

export function parseBankProfile(text: string, file: string): Result<BankProfile> {
  const issues: Issue[] = [];
  const bad = (message: string) => void issues.push({ file, message });
  const raw = parseYaml(text, file);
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
    if (!DATE_FORMATS.includes(c.date_format as never)) bad(`${p}.date_format: one of ${DATE_FORMATS.join(", ")}`);
    if (!AMOUNT_FORMATS.includes(c.amount_format as never)) bad(`${p}.amount_format: one of ${AMOUNT_FORMATS.join(", ")}`);
    const columns: CsvPreset["columns"] = {};
    for (const [k, v] of Object.entries(isRecord(c.columns) ? c.columns : {})) {
      const names = strings(v);
      if (!CSV_FIELDS.includes(k as CsvField)) bad(`${p}.columns.${k}: unknown field`);
      else if (!names) bad(`${p}.columns.${k}: column name(s) expected`);
      else columns[k as CsvField] = names;
    }
    for (const f of REQUIRED) if (!columns[f]) bad(`${p}.columns.${f}: required`);
    const pending = c.pending === undefined ? [] : (strings(c.pending) ?? []);
    if (pending.length > 0 && !columns.status) bad(`${p}.pending: needs columns.status`);
    csv.push({
      id: String(c.id),
      source: String(c.source),
      verified: c.verified === true,
      dateFormat: c.date_format as CsvPreset["dateFormat"],
      amountFormat: c.amount_format as CsvPreset["amountFormat"],
      columns,
      pending,
      ...(typeof c.period_label === "string" ? { periodLabel: c.period_label } : {}),
      ...(typeof c.balance_label === "string" ? { balanceLabel: c.balance_label } : {}),
    });
  });
  if (issues.length) return { ok: false, issues };
  return { ok: true, value: { id: String(raw.id), name: String(raw.name), blz, csv } };
}
