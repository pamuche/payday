import type { ConfigIssue } from "../config.js";
import type { AccountType } from "./types.js";

// Changes to the company's own chart (B2, A11, PLAN 3.13). Rules:
// - new accounts: a free number with the chart's number length, a name, a type, a report position;
// - names can always change (entries store the number, not the name);
// - an account with posted lines ("in use") keeps type, tax code, automatic flag, report position
//   and stays active: the chart in use allows only additions and renames;
// - an account with a system role can't be deactivated (the role would point nowhere).

/** Colours a user can mark an account with (presentation only; the theme has the values). */
export const ACCOUNT_COLORS = ["red", "orange", "yellow", "green", "teal", "blue", "violet", "grey"] as const;

export const ACCOUNT_TYPES: readonly AccountType[] = ["asset", "liability", "equity", "revenue", "expense", "closing"];

export interface AccountRecord {
  number: string;
  name: string;
  type: AccountType;
  taxCode: string | null;
  auto: boolean;
  reportPosition: string | null;
  active: boolean;
  /** One of ACCOUNT_COLORS or null; can always change, also on accounts in use. */
  color?: string | null;
}

export interface AccountFacts {
  /** The stored account when changing one; undefined when adding. */
  existing?: AccountRecord;
  numbers: ReadonlySet<string>;
  numberLength: number;
  /** The account has posted lines. */
  used: boolean;
  /** System roles that point to this account. */
  roles: readonly string[];
  taxCodes: ReadonlySet<string>;
  positions: ReadonlySet<string>;
  /** Position the chart's number ranges (report-map.yaml) give this number; then no own position is needed. */
  rangePosition?: string | null;
}

export function checkAccount(input: AccountRecord, f: AccountFacts): ConfigIssue[] {
  const issues: ConfigIssue[] = [];
  const bad = (path: string, message: string, code?: string, params?: Record<string, string>) =>
    issues.push({ path, message, ...(code ? { code } : {}), ...(params ? { params } : {}) });
  const e = f.existing;
  if (!e) {
    if (!/^\d+$/.test(input.number) || input.number.length !== f.numberLength)
      bad("number", `the account number must have ${f.numberLength} digits`, "acc_digits", { n: String(f.numberLength) });
    else if (f.numbers.has(input.number)) bad("number", `account ${input.number} exists already`, "acc_exists", { account: input.number });
  } else if (input.number !== e.number) bad("number", "the account number can't change; add a new account instead", "acc_number_fixed");
  if (!input.name.trim()) bad("name", "a name is required", "acc_name");
  if (!ACCOUNT_TYPES.includes(input.type)) bad("type", `unknown account type ${String(input.type)}`, "acc_type", { value: String(input.type) });
  if (input.taxCode !== null && !f.taxCodes.has(input.taxCode)) bad("tax_code", `unknown tax code ${input.taxCode}`, "unknown_tax_code", { taxCode: input.taxCode });
  if (input.color != null && !(ACCOUNT_COLORS as readonly string[]).includes(input.color)) bad("color", `unknown colour ${input.color}`, "acc_color", { value: input.color });
  if (input.auto && input.taxCode === null) bad("auto", "an automatic account needs a tax code", "acc_auto");
  if (input.reportPosition !== null && !f.positions.has(input.reportPosition))
    bad("report_position", `unknown report position ${input.reportPosition}`, "acc_position", { value: String(input.reportPosition) });
  if (input.reportPosition === null && !f.rangePosition && input.type !== "closing")
    bad("report_position", "a report position is required", "acc_position_required");

  if (e && f.used) {
    const locked = "the account has posted bookings; only the name can change";
    if (input.type !== e.type) bad("type", locked, "acc_locked");
    if (input.taxCode !== e.taxCode || input.auto !== e.auto) bad("tax_code", locked, "acc_locked");
    if (input.reportPosition !== e.reportPosition) bad("report_position", locked, "acc_locked");
    if (!input.active && e.active) bad("active", locked, "acc_locked");
  }
  if (!input.active && (!e || e.active) && f.roles.length > 0)
    bad("active", `the account has the system role ${f.roles.join(", ")} and must stay active`, "acc_role_active", { roles: f.roles.join(", ") });
  return issues;
}
