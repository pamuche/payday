import { vatAt, moduleEnabled, type CompanyConfig } from "../config.js";
import { isIsoDate, type IsoDate } from "../dates.js";
import { fiscalYearOf } from "../fiscal.js";
import { Money } from "../money.js";
import { expandLine } from "./tax.js";
import type {
  EntryDraft,
  JournalLine,
  LedgerChart,
  LedgerIssue,
  LedgerResult,
  PostedEntry,
  PreparedEntry,
  TaxCodeFile,
} from "./types.js";

/** Everything the core needs to check an entry for one company. */
export interface PostingContext {
  config: CompanyConfig;
  chart: LedgerChart;
  /** Tax code files by id; the company's VAT setting picks one per date. */
  taxFiles: ReadonlyMap<string, TaxCodeFile>;
  /** Start dates of closed (sealed) fiscal years. */
  closedYears?: ReadonlySet<IsoDate>;
  /** Period lock: no postings on or before this date. */
  lockedUntil?: IsoDate;
}

export function sumSide(
  lines: readonly JournalLine[],
  side: "debit" | "credit",
): Money {
  return Money.sum(lines.filter((l) => l.side === side).map((l) => l.amount));
}

/** Date checks shared by posting, Storno and edits. */
function checkDate(
  date: IsoDate,
  ctx: PostingContext,
  issues: LedgerIssue[],
): PreparedEntry["fiscalYear"] | undefined {
  if (!isIsoDate(date)) {
    issues.push({ code: "date", params: { date: String(date) }, message: `invalid date ${String(date)}` });
    return undefined;
  }
  let fy;
  try {
    fy = fiscalYearOf(ctx.config.fiscalYear, date);
  } catch {
    issues.push({
      code: "before_first_year",
      params: { date },
      message: `${date} is before the company's first fiscal year`,
    });
    return undefined;
  }
  if (ctx.closedYears?.has(fy.start))
    issues.push({
      code: "closed_year",
      params: { year: fy.label },
      message: `fiscal year ${fy.label} is closed`,
    });
  if (ctx.lockedUntil && date <= ctx.lockedUntil)
    issues.push({
      code: "locked_period",
      params: { date: ctx.lockedUntil },
      message: `the period up to ${ctx.lockedUntil} is locked`,
    });
  return { start: fy.start, end: fy.end, label: fy.label };
}

/** Double-entry checks on final lines. Run in every GoBD mode. */
function checkLines(
  lines: readonly JournalLine[],
  chart: LedgerChart,
  issues: LedgerIssue[],
): void {
  if (lines.length < 2)
    issues.push({
      code: "empty",
      message: "an entry needs at least two lines",
    });
  for (const l of lines) {
    const acc = chart.accounts.get(l.account);
    if (!acc)
      issues.push({
        code: "unknown_account",
        params: { account: l.account },
        message: `account ${l.account} does not exist`,
      });
    else if (!acc.active)
      issues.push({
        code: "inactive_account",
        params: { account: l.account },
        message: `account ${l.account} is inactive`,
      });
  }
  const debit = sumSide(lines, "debit");
  const credit = sumSide(lines, "credit");
  if (!debit.equals(credit))
    issues.push({
      code: "unbalanced",
      params: { debit: debit.format("de-DE"), credit: credit.format("de-DE"), debitEn: debit.format("en"), creditEn: credit.format("en") },
      message: `debit ${debit.format()} ≠ credit ${credit.format()}`,
    });
}

/** Expand tax and check a draft. All issues are collected; nothing is posted. */
export function prepareEntry(
  draft: EntryDraft,
  ctx: PostingContext,
): LedgerResult<PreparedEntry> {
  const issues: LedgerIssue[] = [];
  const fiscalYear = checkDate(draft.date, ctx, issues);
  if (
    draft.source &&
    !moduleEnabled(ctx.config, draft.source.module, draft.date)
  )
    issues.push({
      code: "module_disabled",
      params: { module: draft.source.module, date: draft.date },
      message: `module ${draft.source.module} is not enabled on ${draft.date}`,
    });

  const lines: JournalLine[] = [];
  const vat = isIsoDate(draft.date) ? vatAt(ctx.config, draft.date) : undefined;
  const taxFile = vat?.taxCodes ? ctx.taxFiles.get(vat.taxCodes) : undefined;
  draft.lines.forEach((l, i) => {
    if (l.amount.isNegative() || l.amount.isZero()) {
      issues.push({
        code: "amount",
        line: i,
        message: "amounts must be positive (use the other side instead)",
      });
      return;
    }
    lines.push(
      ...expandLine(
        l,
        i,
        draft.date,
        vat?.enabled ?? false,
        taxFile,
        ctx.chart,
        issues,
      ),
    );
  });
  checkLines(lines, ctx.chart, issues);

  if (issues.length || !fiscalYear) return { ok: false, issues };
  const entry: PreparedEntry = {
    id: draft.id,
    date: draft.date,
    text: draft.text,
    lines,
    fiscalYear,
    documentIds: draft.documentIds ?? [],
  };
  if (draft.source) entry.source = draft.source;
  return { ok: true, value: entry };
}

/**
 * Storno: a mirror entry that swaps debit and credit of every line (tax lines included,
 * so the VAT return is corrected in the period of the Storno). Links to the original.
 */
export function reverseEntry(
  original: PostedEntry,
  opts: { id: string; date: IsoDate; text?: string; alreadyReversed: boolean },
  ctx: PostingContext,
): LedgerResult<PreparedEntry> {
  const issues: LedgerIssue[] = [];
  if (opts.alreadyReversed)
    issues.push({
      code: "already_reversed",
      params: { number: String(original.number) },
      message: `entry ${original.number} has already been reversed`,
    });
  const fiscalYear = checkDate(opts.date, ctx, issues);
  const lines = original.lines.map((l) => ({
    ...l,
    side: l.side === "debit" ? ("credit" as const) : ("debit" as const),
  }));
  checkLines(lines, ctx.chart, issues);
  if (issues.length || !fiscalYear) return { ok: false, issues };
  return {
    ok: true,
    value: {
      id: opts.id,
      date: opts.date,
      text:
        opts.text ??
        `Storno ${original.fiscalYear.label}/${original.number}: ${original.text}`,
      lines,
      fiscalYear,
      documentIds: original.documentIds,
      reverses: original.id,
    },
  };
}
