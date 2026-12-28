import type { CsvDelimiter, CsvInspectionDto, ImportConfigFile } from "../api/client";

// The form of the import configuration editor (D6) and the configuration file it stands for. Pure;
// the server checks the result again.

export type AmountMode = "signed" | "marked" | "split";
export const AMOUNT_FIELDS: Record<AmountMode, string[]> = { signed: ["amount"], marked: ["amount", "sign"], split: ["debit", "credit"] };
export const MAIN_FIELDS = ["booking_date", "value_date", "name", "iban", "purpose", "balance"] as const;
export const MORE_FIELDS = ["booking_text", "currency", "account_iban", "status", "name_in", "name_out", "bic", "end_to_end_id", "creditor_id", "mandate_id"] as const;
export const DATE_FORMATS = ["DD.MM.YYYY", "DD.MM.YY", "DD/MM/YYYY", "MM/DD/YYYY", "YYYY-MM-DD"] as const;

export interface ConfigForm {
  id: string;
  name: string;
  bankAccount: string;
  delimiter: CsvDelimiter;
  dateFormat: string;
  amountFormat: string;
  amountMode: AmountMode;
  /** Column names per field; several are alternatives (for purpose_more: all are used). */
  columns: Record<string, string[]>;
  /** Comma-separated. */
  outgoing: string;
  pending: string;
  periodLabel: string;
  balanceLabel: string;
}

export const emptyForm = (): ConfigForm => ({
  id: "", name: "", bankAccount: "", delimiter: ";", dateFormat: "DD.MM.YYYY", amountFormat: "de-DE", amountMode: "signed", columns: {}, outgoing: "", pending: "", periodLabel: "", balanceLabel: "",
});

const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === "string" ? [v] : []);
const split = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);
const str = (v: unknown) => (typeof v === "string" ? v : "");

/** "Sparkasse Köln" → "sparkasse-koeln" */
export function configIdOf(name: string): string {
  const s = name.toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss").normalize("NFKD");
  return s.replace(/\p{M}/gu, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "import";
}

export function toForm(c: ImportConfigFile): ConfigForm {
  const csv = (Array.isArray(c.csv) ? c.csv[0] : {}) as Record<string, unknown>;
  const columns = Object.fromEntries(Object.entries((csv.columns ?? {}) as Record<string, unknown>).map(([k, v]) => [k, list(v)]));
  return {
    id: str(c.id),
    name: str(c.name),
    bankAccount: str(c.bank_account),
    delimiter: (str(csv.delimiter) || ";") as CsvDelimiter,
    dateFormat: str(csv.date_format),
    amountFormat: str(csv.amount_format),
    amountMode: columns.sign ? "marked" : columns.debit || columns.credit ? "split" : "signed",
    columns,
    outgoing: list(csv.outgoing).join(", "),
    pending: list(csv.pending).join(", "),
    periodLabel: str(csv.period_label),
    balanceLabel: str(csv.balance_label),
  };
}

export function toConfig(f: ConfigForm): ImportConfigFile {
  const id = f.id || configIdOf(f.name);
  const unused = new Set(Object.values(AMOUNT_FIELDS).flat().filter((k) => !AMOUNT_FIELDS[f.amountMode].includes(k)));
  const columns = Object.fromEntries(Object.entries(f.columns).filter(([k, v]) => v.length > 0 && !unused.has(k)).map(([k, v]) => [k, v.length === 1 ? v[0] : v]));
  return {
    id,
    name: f.name.trim(),
    ...(f.bankAccount ? { bank_account: f.bankAccount } : {}),
    csv: [
      {
        id,
        source: "PayDay",
        verified: true,
        delimiter: f.delimiter,
        date_format: f.dateFormat,
        amount_format: f.amountFormat,
        ...(f.periodLabel.trim() ? { period_label: f.periodLabel.trim() } : {}),
        ...(f.balanceLabel.trim() ? { balance_label: f.balanceLabel.trim() } : {}),
        columns,
        ...(f.amountMode === "marked" ? { outgoing: split(f.outgoing) } : {}),
        ...(split(f.pending).length && columns.status ? { pending: split(f.pending) } : {}),
      },
    ],
  };
}

/** What still has to be filled in; keys of bank.config.field, "name" for the configuration's name and "outgoing". */
export function missingFields(f: ConfigForm): string[] {
  const out = ["booking_date", "purpose", ...AMOUNT_FIELDS[f.amountMode]].filter((k) => !f.columns[k]?.length);
  if (f.amountMode === "marked" && split(f.outgoing).length === 0) out.push("outgoing");
  return out;
}

/** Takes over what the first look at a sample file found; columns chosen before stay when the file has them. */
export function applyInspection(f: ConfigForm, i: CsvInspectionDto): ConfigForm {
  const header = new Set(i.rows[i.headerRow] ?? []);
  const kept = Object.fromEntries(Object.entries(f.columns).filter(([, v]) => v.some((c) => header.has(c))));
  const found = Object.keys(kept).length ? {} : Object.fromEntries(Object.entries(i.columns).map(([k, v]) => [k, [v]]));
  const columns = { ...found, ...kept };
  return {
    ...f,
    delimiter: i.delimiter,
    dateFormat: i.dateFormat,
    amountFormat: i.amountFormat,
    columns,
    amountMode: Object.keys(kept).length ? f.amountMode : columns.sign ? "marked" : columns.debit || columns.credit ? "split" : "signed",
  };
}
