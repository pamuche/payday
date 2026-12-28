import type { IsoDate } from "../dates.js";
import type { Money, Rate } from "../money.js";

export type Side = "debit" | "credit";
export type AccountType =
  "asset" | "liability" | "equity" | "revenue" | "expense" | "closing";

/** What the ledger needs to know about an account (from the company's chart copy). */
export interface LedgerAccount {
  number: string;
  name: string;
  type: AccountType;
  /** Default tax code; applied automatically when `auto` is set. */
  taxCode?: string;
  auto: boolean;
  active: boolean;
}

/** The company's chart as the ledger sees it. Special accounts are found by role only. */
export interface LedgerChart {
  accounts: ReadonlyMap<string, LedgerAccount>;
  roles: Readonly<Record<string, string>>;
}

export type TaxKind =
  | "input"
  | "output"
  | "reverse_charge"
  | "ig_acquisition"
  | "exempt"
  | "not_taxable";

export interface TaxCodeDef {
  id: string;
  kind: TaxKind;
  inputRole?: string;
  outputRole?: string;
  rates: readonly { from: IsoDate; rate: Rate }[];
}

/** A tax code file (e.g. de-ust), as loaded from packages/data or the company copy. */
export interface TaxCodeFile {
  id: string;
  codes: ReadonlyMap<string, TaxCodeDef>;
}

/** Optional references a booking line can carry (contacts, contracts, objects, cost categories). */
export interface LineRefs {
  text?: string;
  partyId?: string;
  contractRef?: string;
  objectId?: string;
  costCategory?: string;
}

/** A line as entered by a user, a rule or a module. */
export interface DraftLine extends LineRefs {
  account: string;
  side: Side;
  /** Positive amount. */
  amount: Money;
  /** Tax code; undefined = the account's auto code, null = explicitly no tax. */
  taxCode?: string | null;
  /** Whether `amount` includes the tax (default gross, as on a bank statement). */
  amountIs?: "gross" | "net";
}

export interface EntryDraft {
  id: string;
  date: IsoDate;
  text: string;
  lines: DraftLine[];
  documentIds?: string[];
  /** Set when a module creates the entry; the module must be enabled on `date`. */
  source?: { module: string };
}

/** A final journal line after tax expansion. */
export interface JournalLine extends LineRefs {
  account: string;
  side: Side;
  amount: Money;
  kind: "main" | "tax";
  taxCode?: string;
  /** Rate applied, as "num/den" (main and tax lines). */
  taxRate?: string;
  /** Net amount the tax was calculated on (tax lines). */
  taxBase?: Money;
}

/** A checked entry, ready to post. */
export interface PreparedEntry {
  id: string;
  date: IsoDate;
  text: string;
  lines: JournalLine[];
  fiscalYear: { start: IsoDate; end: IsoDate; label: string };
  documentIds: string[];
  reverses?: string;
  source?: { module: string };
}

export interface PostedEntry extends PreparedEntry {
  /** Gapless (strict) sequence number within the fiscal year. */
  number: number;
  postedAt: string;
  postedBy?: string;
  /** Set for entries posted in GoBD strict mode; such entries stay immutable forever. */
  hash?: string;
  prevHash?: string;
}

export interface LedgerIssue {
  code:
    | "party"
    | "category"
    | "batch"
    | "doc_not_archived"
    | "empty"
    | "amount"
    | "unknown_account"
    | "inactive_account"
    | "unbalanced"
    | "date"
    | "before_first_year"
    | "closed_year"
    | "locked_period"
    | "vat_disabled"
    | "unknown_tax_code"
    | "no_rate"
    | "tax_role_missing"
    | "net_only"
    | "module_disabled"
    | "already_reversed"
    | "draft_refused";
  /** English text, for logs and API clients; screens translate `code` with `params`. */
  message: string;
  /** Values for the translated text (account, date, amounts …). */
  params?: Record<string, string>;
  /** Index of the draft line, where it applies. */
  line?: number;
}

export type LedgerResult<T> =
  { ok: true; value: T } | { ok: false; issues: LedgerIssue[] };
