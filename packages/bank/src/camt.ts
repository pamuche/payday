import { Money, type IsoDate } from "@payday/core";
import { XMLParser, XMLValidator } from "fast-xml-parser";
import { compact, decimalCents, fail, reference, requireDate, type BankStatement, type BankTransaction } from "./types.js";

// CAMT.053 (statement) and CAMT.052 (account report), versions 02 to 08+.
// One Ntry is one movement on the account and becomes one transaction, also when it is a
// collective booking with several TxDtls: the account shows one amount.

type Node = Record<string, unknown>;
const LISTS = new Set(["Stmt", "Rpt", "Ntry", "NtryDtls", "TxDtls", "Bal", "Ustrd", "Strd"]);
const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@",
  removeNSPrefix: true,
  parseTagValue: false, // amounts and references stay text
  parseAttributeValue: false,
  isArray: (name) => LISTS.has(name),
});

const node = (v: unknown): Node | undefined => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Node) : undefined);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const at = (v: unknown, ...path: string[]): unknown => path.reduce<unknown>((o, k) => node(o)?.[k], v);
const text = (v: unknown): string | undefined => {
  const s = typeof v === "string" ? v : node(v)?.["#text"];
  return typeof s === "string" && s.trim() ? s.trim() : undefined;
};
/** <Dt><Dt> or <DtTm>: the calendar day as written by the bank. */
const date = (v: unknown, where: string): IsoDate | undefined => {
  const s = text(at(v, "Dt")) ?? text(at(v, "DtTm"));
  return s ? requireDate(s.slice(0, 10), where) : undefined;
};

function amount(v: unknown, sign: unknown, where: string): Money {
  const currency = text(at(v, "@Ccy"));
  if (currency !== "EUR") fail("bank_currency", `${where}: only EUR is supported, not ${currency ?? "?"}`, { currency: currency ?? "?" });
  const cents = decimalCents(text(v) ?? "");
  if (cents === undefined) fail("bank_amount", `${where}: invalid amount "${text(v) ?? ""}"`, { where, value: text(v) ?? "" });
  const s = text(sign);
  if (s !== "CRDT" && s !== "DBIT") fail("bank_file_broken", `${where}: CdtDbtInd missing`);
  return Money.fromCents(s === "DBIT" ? -cents! : cents!);
}

export function parseCamt(xml: string): BankStatement[] {
  if (/<!DOCTYPE/i.test(xml)) fail("bank_file_broken", "DOCTYPE is not allowed in a bank file");
  const valid = XMLValidator.validate(xml);
  if (valid !== true) fail("bank_file_broken", `damaged XML (line ${valid.err.line}): ${valid.err.msg}`);
  const doc = at(parser.parse(xml), "Document");
  const statements = [...list(at(doc, "BkToCstmrStmt", "Stmt")), ...list(at(doc, "BkToCstmrAcctRpt", "Rpt"))];
  if (statements.length === 0) fail("bank_no_statement", "the file holds no account statement");
  return statements.map(statement);
}

function statement(s: unknown): BankStatement {
  let opening: Money | undefined;
  let closing: Money | undefined;
  let openDate: IsoDate | undefined;
  let closeDate: IsoDate | undefined;
  for (const b of list(at(s, "Bal"))) {
    const code = text(at(b, "Tp", "CdOrPrtry", "Cd"));
    if (code !== "OPBD" && code !== "PRCD" && code !== "CLBD") continue;
    const value = amount(at(b, "Amt"), at(b, "CdtDbtInd"), `balance ${code}`);
    const day = date(at(b, "Dt"), `balance ${code}`);
    if (code === "CLBD") [closing, closeDate] = [value, day];
    // PRCD is the previous statement's closing balance: the same amount, but an earlier day
    else if (code === "OPBD") [opening, openDate] = [value, day];
    else opening ??= value;
  }
  const transactions: BankTransaction[] = [];
  let pending = 0;
  list(at(s, "Ntry")).forEach((n, i) => {
    const status = text(at(n, "Sts")) ?? text(at(n, "Sts", "Cd")) ?? "BOOK";
    if (status !== "BOOK") return void pending++;
    transactions.push(entry(n, `entry ${i + 1}`));
  });
  transactions.sort((a, b) => (a.bookingDate < b.bookingDate ? -1 : a.bookingDate > b.bookingDate ? 1 : 0));
  const day = (tag: string) => {
    const v = text(at(s, "FrToDt", tag));
    return v ? requireDate(v.slice(0, 10), tag) : undefined;
  };
  return compact<BankStatement>({
    iban: text(at(s, "Acct", "Id", "IBAN"))?.replace(/\s/g, "").toUpperCase(),
    from: day("FrDtTm") ?? openDate ?? transactions[0]?.bookingDate ?? closeDate,
    to: day("ToDtTm") ?? closeDate ?? transactions.at(-1)?.bookingDate ?? openDate,
    opening,
    closing,
    transactions,
    pending,
  });
}

function entry(n: unknown, where: string): BankTransaction {
  const value = amount(at(n, "Amt"), at(n, "CdtDbtInd"), where);
  const booked = date(at(n, "BookgDt"), where) ?? date(at(n, "ValDt"), where);
  if (!booked) fail("bank_date", `${where}: no booking date`, { where, value: "" });
  const details = list(at(n, "NtryDtls")).flatMap((d) => list(at(d, "TxDtls")));
  const purposes = details.map((d) =>
    [...list(at(d, "RmtInf", "Ustrd")).map(text), ...list(at(d, "RmtInf", "Strd")).map((r) => text(at(r, "CdtrRefInf", "Ref")))].filter(Boolean).join(" "),
  );
  const bookingText = text(at(n, "AddtlNtryInf"));
  const one = details.length === 1 ? details[0] : undefined;
  // Money out goes to the creditor, money in comes from the debtor; a returned payment names the original parties.
  const out = value.isNegative() !== (text(at(n, "RvslInd")) === "true");
  const role = out ? "Cdtr" : "Dbtr";
  const party = at(one, "RltdPties", role);
  const agent = at(one, "RltdAgts", `${role}Agt`, "FinInstnId");
  return compact<BankTransaction>({
    bookingDate: booked!,
    valueDate: date(at(n, "ValDt"), where) ?? booked!,
    amount: value,
    name: text(at(party, "Nm")) ?? text(at(party, "Pty", "Nm")),
    iban: text(at(one, "RltdPties", `${role}Acct`, "Id", "IBAN"))?.replace(/\s/g, "").toUpperCase(),
    bic: text(at(agent, "BICFI")) ?? text(at(agent, "BIC")),
    purpose: purposes.filter(Boolean).join(" · "),
    bookingText,
    endToEndId: reference(text(at(one, "Refs", "EndToEndId"))),
    mandateId: reference(text(at(one, "Refs", "MndtId"))),
    creditorId: text(at(party, "Id", "PrvtId", "Othr", "Id")) ?? text(at(party, "Pty", "Id", "PrvtId", "Othr", "Id")),
    bankRef: reference(text(at(n, "AcctSvcrRef"))) ?? reference(text(at(one, "Refs", "AcctSvcrRef"))),
  });
}
