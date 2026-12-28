import { Money, isValidIban, type IsoDate } from "@payday/core";
import { compact, decimalCents, fail, germanIban, reference, requireDate, type BankStatement, type BankTransaction } from "./types.js";

// MT940 with the German structured :86: field (?00, ?20 … ?29, ?31 …) and SEPA tags (EREF+, SVWZ+ …).

interface Field {
  tag: string;
  value: string;
  line: number;
}

function fields(text: string): Field[] {
  const out: Field[] = [];
  text.split(/\r\n|\r|\n/).forEach((l, i) => {
    const m = /^:(\d{2}[A-Z]?):(.*)$/.exec(l);
    if (m) out.push({ tag: m[1]!, value: m[2]!, line: i + 1 });
    else if (l.trim() === "-" || l.trim() === "-}" || l.startsWith("{")) return;
    // Lines are cut at 65 characters: joined without a space.
    else if (out.length > 0) out[out.length - 1]!.value += (out[out.length - 1]!.tag === "61" ? "\n" : "") + l;
  });
  return out;
}

const yymmdd = (s: string, where: string): IsoDate => requireDate(`20${s.slice(0, 2)}-${s.slice(2, 4)}-${s.slice(4, 6)}`, where);

function balance(f: Field): { amount: Money; date: IsoDate } {
  const where = `:${f.tag}: (line ${f.line})`;
  const m = /^([CD])(\d{6})([A-Z]{3})([\d,]+)$/.exec(f.value.trim());
  const cents = m && decimalCents(m[4]!);
  if (!m || cents === undefined || cents === null) return fail("bank_file_broken", `${where}: invalid balance`);
  if (m[3] !== "EUR") fail("bank_currency", `${where}: only EUR is supported, not ${m[3]}`, { currency: m[3]! });
  return { amount: Money.fromCents(m[1] === "D" ? -cents : cents), date: yymmdd(m[2]!, where) };
}

/** :25: holds BLZ/account (optionally with the currency) or an IBAN. */
function ownIban(v: string): string | undefined {
  const s = v.replace(/\s/g, "").toUpperCase();
  const iban = /^[A-Z]{2}\d{2}[A-Z0-9]+?(?=EUR$|$)/.exec(s)?.[0];
  if (iban && isValidIban(iban)) return iban;
  const m = /^(\d{8})\/(\d{1,10})(?:[A-Z]{3})?$/.exec(s);
  return m ? germanIban(m[1]!, m[2]!) : undefined;
}

export function parseMt940(text: string): BankStatement[] {
  const out: BankStatement[] = [];
  let s: (BankStatement & { openDate?: IsoDate; closeDate?: IsoDate }) | undefined;
  let last: BankTransaction | undefined;
  const all = fields(text);
  for (const f of all) {
    if (f.tag === "20") {
      out.push((s = { transactions: [], pending: 0 }));
      last = undefined;
      continue;
    }
    if (!s) continue;
    if (f.tag === "25") {
      const iban = ownIban(f.value);
      if (iban) s.iban = iban;
    } else if (f.tag === "60F" || f.tag === "60M") {
      const b = balance(f);
      s.opening = b.amount;
      s.openDate = b.date;
    } else if (f.tag === "62F" || f.tag === "62M") {
      const b = balance(f);
      s.closing = b.amount;
      s.closeDate = b.date;
      last = undefined;
    } else if (f.tag === "61") s.transactions.push((last = movement(f)));
    else if (f.tag === "86" && last) {
      Object.assign(last, details(f.value));
      last = undefined;
    }
  }
  if (out.length === 0) fail("bank_no_statement", "the file holds no account statement");
  return out.map((x) => {
    const { openDate, closeDate, ...st } = x as BankStatement & { openDate?: IsoDate; closeDate?: IsoDate };
    // A statement without its closing balance was cut off: transactions could be missing.
    if (!st.opening || !st.closing) fail("bank_file_broken", "the statement has no opening or closing balance (file cut off?)");
    st.transactions.sort((a, b) => (a.bookingDate < b.bookingDate ? -1 : a.bookingDate > b.bookingDate ? 1 : 0));
    return compact<BankStatement>({ ...st, iban: st.iban, opening: st.opening, closing: st.closing, from: openDate, to: closeDate });
  });
}

function movement(f: Field): BankTransaction {
  const where = `:61: (line ${f.line})`;
  const m = /^(\d{6})(\d{4})?(R?[CD])([A-Z])?(\d+,\d*)([A-Z][A-Z0-9]{3})([^\n]*)/.exec(f.value);
  if (!m) return fail("bank_file_broken", `${where}: can't be read`);
  const valueDate = yymmdd(m[1]!, where);
  let bookingDate = valueDate;
  if (m[2]) {
    // The booking date has no year: the one closest to the value date (31.12. / 02.01.).
    const year = Number(valueDate.slice(0, 4));
    const month = Number(m[2].slice(0, 2)) - Number(valueDate.slice(5, 7));
    const y = month > 6 ? year - 1 : month < -6 ? year + 1 : year;
    bookingDate = requireDate(`${y}-${m[2].slice(0, 2)}-${m[2].slice(2)}`, where);
  }
  const cents = decimalCents(m[5]!);
  if (cents === undefined) return fail("bank_amount", `${where}: invalid amount "${m[5]!}"`, { where, value: m[5]! });
  const out = m[3] === "D" || m[3] === "RC"; // RC: a credit taken back
  return compact<BankTransaction>({
    bookingDate,
    valueDate,
    amount: Money.fromCents(out ? -cents : cents),
    purpose: "",
    bankRef: reference(m[7]!.split("//")[1]),
  });
}

const SEPA = /(EREF|KREF|MREF|CRED|DEBT|SVWZ|ABWA|ABWE|IBAN|BIC)\+/g;

/** Splits "EREF+…MREF+…SVWZ+…" into its parts; text before the first tag is under "". */
function sepaTags(s: string): Record<string, string> {
  const marks = [...s.matchAll(SEPA)];
  const out: Record<string, string> = { "": s.slice(0, marks[0]?.index ?? s.length) };
  marks.forEach((m, i) => (out[m[1]!] = s.slice(m.index + m[0].length, marks[i + 1]?.index ?? s.length).trim()));
  return out;
}

function details(value: string): Partial<BankTransaction> {
  if (!/^\d{3}\?/.test(value)) return { purpose: value.trim() };
  const sub: Record<string, string> = {};
  for (const m of value.matchAll(/\?(\d{2})([^?]*(?:\?(?!\d{2})[^?]*)*)/g)) sub[m[1]!] = (sub[m[1]!] ?? "") + m[2]!;
  const raw = Object.keys(sub)
    .filter((k) => (k >= "20" && k <= "29") || (k >= "60" && k <= "63"))
    .sort()
    .map((k) => sub[k]!)
    .join("");
  const tags = sepaTags(raw);
  const iban = (sub["31"] ?? tags.IBAN ?? "").replace(/\s/g, "").toUpperCase();
  return compact<Partial<BankTransaction>>({
    name: `${sub["32"] ?? ""}${sub["33"] ?? ""}`.trim(),
    iban: isValidIban(iban) ? iban : undefined,
    bic: (sub["30"] ?? tags.BIC)?.trim(),
    purpose: (tags.SVWZ ?? tags[""] ?? "").trim(),
    bookingText: sub["00"]?.trim(),
    endToEndId: reference(tags.EREF),
    mandateId: reference(tags.MREF),
    creditorId: tags.CRED,
  });
}
