import { Money, isIsoDate, type IsoDate } from "@payday/core";

/** A problem or a hint about a bank file: English message, `code` + `params` for the screens (`issue.<code>`). */
export interface BankIssue {
  code: string;
  message: string;
  params?: Record<string, string>;
}

/** The file can't be imported; nothing was written. */
export class BankFileError extends Error {
  constructor(readonly issue: BankIssue) {
    super(issue.message);
  }
}

export function fail(code: string, message: string, params?: Record<string, string>): never {
  throw new BankFileError({ code, message, ...(params ? { params } : {}) });
}

/** One booked transaction as the bank reports it. Amount: + money in, − money out. */
export interface BankTransaction {
  bookingDate: IsoDate;
  valueDate: IsoDate;
  amount: Money;
  /** Counterparty. */
  name?: string;
  iban?: string;
  bic?: string;
  purpose: string;
  /** The bank's kind of booking, e.g. "Lastschrift". */
  bookingText?: string;
  endToEndId?: string;
  mandateId?: string;
  creditorId?: string;
  /** The bank's own reference (CAMT AcctSvcrRef, MT940 after "//"). */
  bankRef?: string;
}

export interface BankStatement {
  /** The own account. */
  iban?: string;
  from?: IsoDate;
  to?: IsoDate;
  /** Balance before the first and after the last transaction, when the file has them. */
  opening?: Money;
  closing?: Money;
  /** Oldest first. */
  transactions: BankTransaction[];
  /** Transactions left out because they are not booked yet (vorgemerkt). */
  pending: number;
}

export interface BankFile {
  /** "camt", "mt940" or the id of the CSV layout. Dates and texts of one format are comparable. */
  format: string;
  statements: BankStatement[];
  warnings: BankIssue[];
}

/** "1190.00" / "1190,5" → cents. More than two decimals only when they are zeros. */
export function decimalCents(text: string): bigint | undefined {
  const m = /^(\d+)(?:[.,](\d*))?$/.exec(text.trim());
  if (!m) return undefined;
  const frac = (m[2] ?? "").replace(/0+$/, "");
  if (frac.length > 2) return undefined;
  return BigInt(m[1]!) * 100n + BigInt(frac.padEnd(2, "0"));
}

export const requireDate = (s: string, where: string): IsoDate =>
  isIsoDate(s) ? s : fail("bank_date", `${where}: invalid date "${s}"`, { where, value: s });

const PLACEHOLDER = /^(nonref|notprovided|not provided|nicht angegeben|keine angabe|none|0+)$/i;
/** A trimmed reference, or undefined for the banks' "no reference" texts. */
export const reference = (s: string | undefined): string | undefined => {
  const v = s?.trim();
  return v && !PLACEHOLDER.test(v) ? v : undefined;
};

/** Object without its undefined and empty values. */
export function compact<T extends object>(o: { [K in keyof T]: T[K] | undefined }): T {
  return Object.fromEntries(Object.entries(o).filter(([k, v]) => v !== undefined && (v !== "" || k === "purpose"))) as T;
}

/** A German IBAN from BLZ and account number (MT940 :25:). */
export function germanIban(blz: string, account: string): string {
  const bban = blz + account.padStart(10, "0");
  const check = 98n - (BigInt(`${bban}131400`) % 97n);
  return `DE${check.toString().padStart(2, "0")}${bban}`;
}
