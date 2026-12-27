import { isValidIban } from "./config.js";
import { daysBetween, type IsoDate } from "./dates.js";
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
    /** Gegenkonto; for a loan instalment the account of the loan (Tilgung). */
    account: string;
    /** Zinskonto: splits a loan instalment into Zins and Tilgung as written in the purpose. */
    interestAccount?: string;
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
const KEYS = { rule: ["name", "when", "then"], when: ["direction", "name", "purpose", "iban", "min", "max", "bank"], then: ["account", "interest_account", "tax_code", "text"] };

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
  const interest = text(t.interest_account, "interest_account");
  if (interest) then.interestAccount = interest;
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
  const { taxCode, interestAccount, ...then } = r.then;
  const decimal = (m: Money) => `${m.cents / 100n}.${(m.cents % 100n).toString().padStart(2, "0")}`;
  return {
    name: r.name,
    when: { ...when, ...(min ? { min: decimal(min) } : {}), ...(max ? { max: decimal(max) } : {}) },
    then: { ...then, ...(interestAccount ? { interest_account: interestAccount } : {}), ...(taxCode !== undefined ? { tax_code: taxCode } : {}) },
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

const AMOUNT = String.raw`(\d{1,3}(?:\.\d{3})+,\d{2}|\d+,\d{2})(?!\d)`;
const labelled = (label: string) => new RegExp(String.raw`(?<!\p{L})${label}\p{L}*[^\d]{0,30}?${AMOUNT}`, "iu");
const INTEREST = labelled("zins");
const PRINCIPAL = labelled("tilg");

/**
 * Zins and Tilgung of a loan instalment, read from the purpose ("ZINS 341,42 TILG. 914,58"). Only
 * when both are named and add up to the amount exactly; otherwise undefined, never a guess.
 */
export function loanSplit(t: Pick<RuleTransaction, "purpose" | "amount">): { interest: Money; principal: Money } | undefined {
  const s = tidy(t.purpose);
  const [i, p] = [INTEREST.exec(s)?.[1], PRINCIPAL.exec(s)?.[1]];
  if (!i || !p) return undefined;
  const [interest, principal] = [Money.parse(i), Money.parse(p)];
  return interest.add(principal).equals(abs(t.amount)) ? { interest, principal } : undefined;
}

export interface TransactionBooking {
  account: string;
  /** Needs a purpose that loanSplit can read. */
  interestAccount?: string;
  taxCode?: string | null;
  text: string;
}

/** The booking of a bank transaction against its Gegenkonto, or against loan and interest account. */
export function transactionDraft(id: string, t: RuleTransaction, moneyAccount: string, a: TransactionBooking): EntryDraft {
  const lines = simpleLines({
    direction: t.amount.isNegative() ? "out" : "in",
    moneyAccount,
    counterAccount: a.account,
    amount: abs(t.amount),
    text: a.text,
    ...(a.taxCode !== undefined ? { taxCode: a.taxCode } : {}),
  });
  if (a.interestAccount === undefined) return { id, date: t.bookingDate, text: a.text, lines };
  const split = loanSplit(t);
  if (!split) throw new RangeError("the purpose names no Zins and Tilgung that add up to the amount");
  const counter = t.amount.isNegative() ? 0 : 1; // the Soll line comes first
  const parts = [
    { ...lines[counter]!, amount: split.principal },
    { ...lines[counter]!, account: a.interestAccount, amount: split.interest, taxCode: null },
  ].filter((l) => !l.amount.isZero());
  return { id, date: t.bookingDate, text: a.text, lines: counter === 0 ? [...parts, lines[1]!] : [lines[0]!, ...parts] };
}

// ---------------------------------------------------------------- already booked by hand

/** What a booking moved on a bank account. */
export interface BookedMovement {
  entryId: string;
  date: IsoDate;
  /** Ledger account of the bank. */
  account: string;
  /** + in, − out. */
  amount: Money;
}

/** A booking by hand rarely has the bank's exact date (weekends, invoice date). */
export const BOOKED_WITHIN_DAYS = 10;

type Open = { id: string; account: string; date: IsoDate; amount: Money };

/**
 * Transactions that are probably booked already: same bank account, same amount, at most 10 days
 * apart. A booking explains only one transaction. Equal payments are paired in date order: as many
 * as possible, then with the fewest days between them.
 */
export function matchBooked<M extends BookedMovement>(open: readonly Open[], booked: readonly M[]): Map<string, M> {
  const groups = new Map<string, { t: Open[]; m: M[] }>();
  const key = (x: { account: string; amount: Money }) => `${x.account}|${x.amount.cents}`;
  for (const t of open) groups.set(key(t), { t: [...(groups.get(key(t))?.t ?? []), t], m: [] });
  for (const m of booked) groups.get(key(m))?.m.push(m);
  const out = new Map<string, M>();
  for (const g of groups.values()) if (g.m.length > 0) pairInOrder(g.t, g.m, out);
  return out;
}

function pairInOrder<M extends BookedMovement>(open: Open[], booked: M[], out: Map<string, M>): void {
  const byDate = (a: { date: IsoDate }, b: { date: IsoDate }) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
  const t = [...open].sort(byDate);
  const m = [...booked].sort(byDate);
  // best[i][j]: the best pairing of t from i on with m from j on
  interface Best { pairs: number; days: number; take: "pair" | "t" | "m" | "end" }
  const better = (a: Best, b: Best) => (a.pairs !== b.pairs ? a.pairs > b.pairs : a.days < b.days);
  const best: Best[][] = Array.from({ length: t.length + 1 }, () => Array.from({ length: m.length + 1 }, (): Best => ({ pairs: 0, days: 0, take: "end" })));
  for (let i = t.length - 1; i >= 0; i--)
    for (let j = m.length - 1; j >= 0; j--) {
      let b: Best = { ...best[i + 1]![j]!, take: "t" };
      const skip: Best = { ...best[i]![j + 1]!, take: "m" };
      if (better(skip, b)) b = skip;
      const days = Math.abs(daysBetween(t[i]!.date, m[j]!.date));
      const rest = best[i + 1]![j + 1]!;
      const pair: Best = { pairs: rest.pairs + 1, days: rest.days + days, take: "pair" };
      if (days <= BOOKED_WITHIN_DAYS && !better(b, pair)) b = pair;
      best[i]![j] = b;
    }
  for (let i = 0, j = 0; i < t.length && j < m.length; ) {
    const { take } = best[i]![j]!;
    if (take === "pair") out.set(t[i]!.id, m[j]!);
    if (take !== "m") i++;
    if (take !== "t") j++;
  }
}
