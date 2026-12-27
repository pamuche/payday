import { Money, plainPurpose } from "@payday/core";
import type { BankProposalDto, BankRuleContent, StoredBankTxDto } from "../api/client";
import { parseAmount } from "../booking/format";

// The rule editor's form and the selection of the inbox (E1 to E6). Pure; the server checks again.

export interface RuleForm {
  name: string;
  direction: "" | "in" | "out";
  /** One text per line. */
  names: string;
  purposes: string;
  iban: string;
  min: string;
  max: string;
  bank: string;
  account: string | undefined;
  /** Zinskonto of a loan rule. */
  interest: string | undefined;
  /** "auto" (the account decides), "none" or a tax code. */
  tax: string;
  text: string;
}

export const emptyRule = (): RuleForm => ({ name: "", direction: "", names: "", purposes: "", iban: "", min: "", max: "", bank: "", account: undefined, interest: undefined, tax: "auto", text: "" });

const lines = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);

export function ruleToForm(r: BankRuleContent, lang: "de" | "en"): RuleForm {
  const amount = (v: string | undefined) => (v === undefined ? "" : Money.parse(v, "en").format(lang === "en" ? "en" : "de-DE"));
  return {
    name: r.name,
    direction: r.when.direction ?? "",
    names: (r.when.name ?? []).join("\n"),
    purposes: (r.when.purpose ?? []).join("\n"),
    iban: r.when.iban ?? "",
    min: amount(r.when.min),
    max: amount(r.when.max),
    bank: r.when.bank ?? "",
    account: r.then.account,
    interest: r.then.interest_account,
    tax: r.then.tax_code === undefined ? "auto" : (r.then.tax_code ?? "none"),
    text: r.then.text ?? "",
  };
}

/** The rule for the server. An amount that can't be read is passed on, so the server names it. */
export function formToRule(f: RuleForm, lang: "de" | "en"): BankRuleContent {
  const amount = (s: string) => {
    const m = parseAmount(s, lang);
    return m && !m.isNegative() ? `${m.cents / 100n}.${(m.cents % 100n).toString().padStart(2, "0")}` : s.trim();
  };
  const [name, purpose] = [lines(f.names), lines(f.purposes)];
  return {
    name: f.name.trim(),
    when: {
      ...(f.direction ? { direction: f.direction } : {}),
      ...(name.length ? { name } : {}),
      ...(purpose.length ? { purpose } : {}),
      ...(f.iban.trim() ? { iban: f.iban.trim() } : {}),
      ...(f.min.trim() ? { min: amount(f.min) } : {}),
      ...(f.max.trim() ? { max: amount(f.max) } : {}),
      ...(f.bank ? { bank: f.bank } : {}),
    },
    then: { account: f.account ?? "", ...(f.interest ? { interest_account: f.interest } : {}), ...(f.tax === "auto" ? {} : { tax_code: f.tax === "none" ? null : f.tax }), ...(f.text.trim() ? { text: f.text.trim() } : {}) },
  };
}

/** Whether the form has a condition besides direction and bank account (those alone would catch everything). */
export const hasCondition = (f: RuleForm): boolean => [f.names, f.purposes, f.iban, f.min, f.max].some((s) => s.trim() !== "");

/** "Regel aus Umsatz" (E4): same counterparty and direction; without a name the start of the purpose. */
export function ruleFromTransaction(tx: Pick<StoredBankTxDto, "name" | "purpose" | "bookingText" | "amount">, account: string | undefined): RuleForm {
  const purpose = tx.bookingText ?? plainPurpose(tx.purpose).split(" ").slice(0, 3).join(" ");
  return {
    ...emptyRule(),
    name: tx.name ?? purpose,
    direction: tx.amount.startsWith("-") ? "out" : "in",
    ...(tx.name ? { names: tx.name } : { purposes: purpose }),
    account,
  };
}

/** What the user chose for a transaction instead of the proposal. */
export interface ManualPick {
  account: string | undefined;
  /** "auto", "none" or a tax code. */
  tax: string;
}
export interface BookRow {
  account: string | undefined;
  tax: string;
  /** Can be booked: has a Gegenkonto and no known problem. */
  ready: boolean;
  /** Ticked unless the user unticks it; a probable double booking has to be ticked by hand. */
  preset: boolean;
  /** Still the rule's proposal, not changed by the user. */
  byRule: boolean;
}

export function bookRow(p: BankProposalDto, pick: ManualPick | undefined): BookRow {
  const preset = !p.booked;
  if (pick) return { account: pick.account, tax: pick.tax, ready: !!pick.account, preset, byRule: false };
  return { account: p.account, tax: p.taxCode === undefined ? "auto" : (p.taxCode ?? "none"), ready: !!p.account && p.issues.length === 0, preset, byRule: !!p.rule };
}
