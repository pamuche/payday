import { taxOnNet, splitGross, type Money, type Rate } from "../money.js";
import type { IsoDate } from "../dates.js";
import type {
  DraftLine,
  JournalLine,
  LedgerChart,
  LedgerIssue,
  Side,
  TaxCodeDef,
  TaxCodeFile,
} from "./types.js";

export function rateOn(code: TaxCodeDef, date: IsoDate): Rate | undefined {
  let found: Rate | undefined;
  for (const p of code.rates) if (p.from <= date) found = p.rate;
  return found;
}

const opposite = (s: Side): Side => (s === "debit" ? "credit" : "debit");

/** The tax code that applies to a draft line: explicit, else the account's auto code. */
export function effectiveTaxCode(
  line: DraftLine,
  chart: LedgerChart,
): string | undefined {
  if (line.taxCode === null) return undefined;
  if (line.taxCode !== undefined) return line.taxCode;
  const acc = chart.accounts.get(line.account);
  return acc?.auto ? acc.taxCode : undefined;
}

/**
 * Expand one draft line into journal lines (PLAN G):
 * - input/output tax: the gross amount is split; the tax goes to the role's account on the same side.
 * - reverse charge (§ 13b) and EU acquisition: the amount is net; input tax on the same side,
 *   output tax on the opposite side (net effect 0 when fully deductible).
 * - exempt / not taxable: no tax lines; the code is kept for the VAT return.
 * Without a tax code (or with VAT disabled and no explicit code) the line is booked as entered.
 */
export function expandLine(
  line: DraftLine,
  index: number,
  date: IsoDate,
  vatEnabled: boolean,
  taxFile: TaxCodeFile | undefined,
  chart: LedgerChart,
  issues: LedgerIssue[],
): JournalLine[] {
  const main: JournalLine = {
    account: line.account,
    side: line.side,
    amount: line.amount,
    kind: "main",
  };
  for (const k of [
    "text",
    "partyId",
    "contractRef",
    "objectId",
    "costCategory",
  ] as const)
    if (line[k] !== undefined) main[k] = line[k];
  const explicit = line.taxCode !== undefined && line.taxCode !== null;
  if (!vatEnabled) {
    if (explicit)
      issues.push({
        code: "vat_disabled",
        line: index,
        params: { date, taxCode: String(line.taxCode) },
        message: `VAT is disabled on ${date}: tax code ${line.taxCode} is not allowed`,
      });
    return [main];
  }
  const id = effectiveTaxCode(line, chart);
  if (!id) return [main];
  const code = taxFile?.codes.get(id);
  if (!code) {
    issues.push({
      code: "unknown_tax_code",
      line: index,
      params: { taxCode: id },
      message: `unknown tax code ${id}`,
    });
    return [main];
  }
  main.taxCode = id;
  if (code.kind === "exempt" || code.kind === "not_taxable") return [main];

  const rate = rateOn(code, date);
  if (!rate) {
    issues.push({
      code: "no_rate",
      line: index,
      params: { taxCode: id, date },
      message: `tax code ${id} has no rate on ${date}`,
    });
    return [main];
  }
  main.taxRate = rate.toString();
  const roleAccount = (role: string | undefined): string | undefined => {
    const acc = role ? chart.roles[role] : undefined;
    if (!acc)
      issues.push({
        code: "tax_role_missing",
        line: index,
        params: { taxCode: id, role: String(role) },
        message: `tax code ${id}: role ${role} has no account in the chart`,
      });
    return acc;
  };
  const taxLine = (
    account: string,
    side: Side,
    tax: Money,
    base: Money,
  ): JournalLine => ({
    account,
    side,
    amount: tax,
    kind: "tax",
    taxCode: id,
    taxRate: rate.toString(),
    taxBase: base,
    ...(line.partyId ? { partyId: line.partyId } : {}),
  });

  if (code.kind === "input" || code.kind === "output") {
    const role = code.kind === "input" ? code.inputRole : code.outputRole;
    const acc = roleAccount(role);
    const { net, tax } =
      (line.amountIs ?? "gross") === "gross"
        ? splitGross(line.amount, rate)
        : { net: line.amount, tax: taxOnNet(line.amount, rate) };
    main.amount = net;
    if (!acc || tax.isZero()) return [main];
    return [main, taxLine(acc, line.side, tax, net)];
  }

  // reverse_charge / ig_acquisition: always on the net amount
  if (line.amountIs === "gross") {
    issues.push({
      code: "net_only",
      line: index,
      params: { taxCode: id },
      message: `tax code ${id}: enter the net amount (the supplier charges no VAT)`,
    });
    return [main];
  }
  const inAcc = roleAccount(code.inputRole);
  const outAcc = roleAccount(code.outputRole);
  const tax = taxOnNet(line.amount, rate);
  if (!inAcc || !outAcc || tax.isZero()) return [main];
  return [
    main,
    taxLine(inAcc, line.side, tax, line.amount),
    taxLine(outAcc, opposite(line.side), tax, line.amount),
  ];
}
