import type { CompanyConfig } from "../config.js";
import type { Money } from "../money.js";
import type { DraftLine, LedgerChart } from "./types.js";

/**
 * The simple booking dialog (C1, "Mein Geld" style): money moves in or out of a money
 * account, against one counter-account. The user enters the gross amount as on the bank
 * statement; the core adds the tax lines when the entry is prepared.
 */
export interface SimpleBooking {
  direction: "in" | "out";
  /** Bank or cash account. */
  moneyAccount: string;
  counterAccount: string;
  /** Positive gross amount. */
  amount: Money;
  /** undefined = the counter-account's automatic code, null = no tax. */
  taxCode?: string | null;
  text?: string;
  /** Geschäftspartner (C18): set on both lines. */
  partyId?: string;
}

/** The draft lines for a simple booking. The tax code sits on the counter-account line. */
export function simpleLines(b: SimpleBooking): DraftLine[] {
  const counter: DraftLine = {
    account: b.counterAccount,
    side: b.direction === "out" ? "debit" : "credit",
    amount: b.amount,
    amountIs: "gross",
  };
  if (b.taxCode !== undefined) counter.taxCode = b.taxCode;
  const money: DraftLine = {
    account: b.moneyAccount,
    side: b.direction === "out" ? "credit" : "debit",
    amount: b.amount,
    taxCode: null,
  };
  if (b.text) {
    counter.text = b.text;
    money.text = b.text;
  }
  if (b.partyId) {
    counter.partyId = b.partyId;
    money.partyId = b.partyId;
  }
  return b.direction === "out" ? [counter, money] : [money, counter];
}

/** Roles of the money accounts offered in the simple dialog, besides the configured banks. */
export const MONEY_ACCOUNT_ROLES = ["bank_default", "kasse"] as const;

/**
 * The company's money accounts: its configured bank accounts first, then the bank and cash
 * accounts of the chart (by role). Only active accounts of the chart; no duplicates.
 */
export function moneyAccounts(chart: LedgerChart, config: CompanyConfig): string[] {
  const out: string[] = [];
  const add = (n: string | undefined) => {
    if (n && chart.accounts.get(n)?.active && !out.includes(n)) out.push(n);
  };
  for (const b of config.banks) add(b.account);
  for (const r of MONEY_ACCOUNT_ROLES) add(chart.roles[r]);
  return out;
}
