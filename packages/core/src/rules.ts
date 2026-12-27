import { isValidIban } from "./config.js";
import type { IsoDate } from "./dates.js";
import { simpleLines } from "./ledger/simple.js";
import type { EntryDraft } from "./ledger/types.js";
import { Money } from "./money.js";

// Rules for bank transactions (PLAN E1 to E4, E6): which Gegenkonto a transaction gets. Rules are
// checked in their order and the first match counts. A rule only proposes; the user confirms.

export interface RuleConditions {
  direction?: "in" | "out";
  /** The counterparty's name contains one of these texts (upper/lower case doesn't matter). */
  name?: string[];
  /** The purpose or the bank's booking text contains one of these texts. */
  purpose?: string[];
  /** The counterparty's IBAN. */
  iban?: string;
  /** Amount without sign, limits included. */
  min?: Money;
  max?: Money;
  /** Bank account (id in the company configuration). */
  bank?: string;
}

export interface BankRule {
  name: string;
  when: RuleConditions;
  then: {
    /** Gegenkonto */
    account: string;
    /** undefined = the account's automatic code, null = no tax. */
    taxCode?: string | null;
    /** Booking text; {name} and {purpose} are filled in. Without it: name and purpose. */
    text?: string;
  };
}

/** What a rule looks at. */
export interface RuleTransaction {
  bankId: string;
  bookingDate: IsoDate;
  /** + in, − out. */
  amount: Money;
  name?: string;
  iban?: string;
  purpose: string;
  bookingText?: string;
}

export interface RuleIssue {
  code: "rule_invalid" | "rule_name" | "rule_no_condition" | "rule_amount" | "rule_iban" | "rule_account";
  message: string;
  params?: Record<string, string>;
}

const obj = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const tidy = (s: string) => s.replace(/\s+/g, " ").trim();
const fold = (s: string | undefined) => tidy(s ?? "").toLowerCase();
const abs = (m: Money) => (m.isNegative() ? m.negate() : m);
const KEYS = { rule: ["name", "when", "then"], when: ["direction", "name", "purpose", "iban", "min", "max", "bank"], then: ["account", "tax_code", "text"] };

/** Reads a rule in its stored form (see ruleToRaw); unknown keys are refused. */
export function parseBankRule(input: unknown): { ok: true; value: BankRule } | { ok: false; issues: RuleIssue[] } {
  const issues: RuleIssue[] = [];
  const add = (code: RuleIssue["code"], message: string, params?: Record<string, string>) => void issues.push({ code, message, ...(params ? { params } : {}) });
  const raw = obj(input);
  const w = obj(raw.when);
  const t = obj(raw.then);
  const invalid = (field: string) => add("rule_invalid", `invalid rule field ${field}`, { field });
  for (const [part, o] of [["rule", raw], ["when", w], ["then", t]] as const)
    for (const k of Object.keys(o)) if (!KEYS[part].includes(k)) invalid(k);

  const text = (v: unknown, field: string): string | undefined => {
    if (v === undefined) return undefined;
    if (typeof v !== "string" || v.length > 500) return void invalid(field);
    return tidy(v) || undefined;
  };
  const texts = (v: unknown, field: string): string[] | undefined => {
    if (v === undefined) return undefined;
    if (!Array.isArray(v) || v.length > 50) return void invalid(field);
    const out = v.map((x) => text(x, field)).filter((x) => x !== undefined);
    return out.length ? out : undefined;
  };
  const amount = (v: unknown): Money | undefined => {
    if (v === undefined) return undefined;
    try {
      const m = Money.parse(String(v), "en");
      if (!m.isNegative()) return m;
    } catch {
      // reported below
    }
    return void add("rule_amount", `invalid amount ${String(v)}`, { value: String(v) });
  };

  const name = text(raw.name, "name");
  if (!name) add("rule_name", "the rule needs a name");
  const when: RuleConditions = {};
  if (w.direction === "in" || w.direction === "out") when.direction = w.direction;
  else if (w.direction !== undefined) invalid("direction");
  const names = texts(w.name, "name");
  const purposes = texts(w.purpose, "purpose");
  const iban = text(w.iban, "iban")?.replace(/\s/g, "").toUpperCase();
  const min = amount(w.min);
  const max = amount(w.max);
  const bank = text(w.bank, "bank");
  if (names) when.name = names;
  if (purposes) when.purpose = purposes;
  if (iban && !isValidIban(iban)) add("rule_iban", `invalid IBAN ${iban}`, { value: iban });
  else if (iban) when.iban = iban;
  if (min) when.min = min;
  if (max) when.max = max;
  if (min && max && min.compare(max) > 0) add("rule_amount", "the lower amount is above the upper one", { value: `${min.format("en")} – ${max.format("en")}` });
  if (bank) when.bank = bank;
  // direction or bank account alone would catch everything
  if (issues.length === 0 && !names && !purposes && !iban && !min && !max) add("rule_no_condition", "the rule needs a name, purpose, IBAN or amount condition");

  const account = text(t.account, "account");
  if (!account) add("rule_account", "the rule needs a Gegenkonto");
  const then: BankRule["then"] = { account: account ?? "" };
  if (t.tax_code === null) then.taxCode = null;
  else {
    const code = text(t.tax_code, "tax_code");
    if (code) then.taxCode = code;
  }
  const template = text(t.text, "text");
  if (template) then.text = template;
  return issues.length ? { ok: false, issues } : { ok: true, value: { name: name!, when, then } };
}

/** The stored form: plain JSON, amounts as decimal text ("12.50"). */
export function ruleToRaw(r: BankRule): Record<string, unknown> {
  const { min, max, ...when } = r.when;
  const { taxCode, ...then } = r.then;
  const decimal = (m: Money) => `${m.cents / 100n}.${(m.cents % 100n).toString().padStart(2, "0")}`;
  return {
    name: r.name,
    when: { ...when, ...(min ? { min: decimal(min) } : {}), ...(max ? { max: decimal(max) } : {}) },
    then: { ...then, ...(taxCode !== undefined ? { tax_code: taxCode } : {}) },
  };
}

export function ruleMatches(r: Pick<BankRule, "when">, t: RuleTransaction): boolean {
  const w = r.when;
  const contains = (needles: string[] | undefined, hay: string) => !needles || needles.some((n) => hay.includes(fold(n)));
  if (w.direction && (w.direction === "out") !== t.amount.isNegative()) return false;
  if (w.bank && w.bank !== t.bankId) return false;
  if (w.iban && w.iban !== t.iban?.replace(/\s/g, "").toUpperCase()) return false;
  if (w.min && abs(t.amount).compare(w.min) < 0) return false;
  if (w.max && abs(t.amount).compare(w.max) > 0) return false;
  return contains(w.name, fold(t.name)) && contains(w.purpose, `${fold(t.purpose)} ${fold(t.bookingText)}`);
}

/** The first matching rule. */
export function firstRule<R extends Pick<BankRule, "when">>(rules: readonly R[], t: RuleTransaction): R | undefined {
  return rules.find((r) => ruleMatches(r, t));
}

/** The purpose without the references some banks append ("… EREF: 123 IBAN: DE…"). */
export function plainPurpose(purpose: string): string {
  const s = tidy(purpose);
  const cut = s.search(/(?:^|\s)(?:EREF|MREF|KREF|CRED|IBAN|BIC|TAN|FRP\d?):/);
  return cut > 0 ? s.slice(0, cut) : s;
}

const TEXT_MAX = 200;

/** The booking text: the rule's template, or name and purpose as the bank wrote them. */
export function transactionText(t: RuleTransaction, template?: string): string {
  const purpose = plainPurpose(t.purpose);
  const filled = template
    ? template.replace(/\{(name|purpose)\}/g, (_, k: string) => (k === "name" ? (t.name ?? "") : purpose))
    : [t.name, purpose].filter(Boolean).join(": ");
  return (tidy(filled) || t.bookingText || t.bookingDate).slice(0, TEXT_MAX);
}

/** The booking of a bank transaction against one Gegenkonto. */
export function transactionDraft(id: string, t: RuleTransaction, moneyAccount: string, a: { account: string; taxCode?: string | null; text: string }): EntryDraft {
  return {
    id,
    date: t.bookingDate,
    text: a.text,
    lines: simpleLines({
      direction: t.amount.isNegative() ? "out" : "in",
      moneyAccount,
      counterAccount: a.account,
      amount: abs(t.amount),
      text: a.text,
      ...(a.taxCode !== undefined ? { taxCode: a.taxCode } : {}),
    }),
  };
}
