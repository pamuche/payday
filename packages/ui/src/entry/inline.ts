import type { DraftDto } from "../api/client";
import { formatCents, parseAmount } from "../booking/format";

// Editing a booking in the table (relaxed mode, where the server says `editable`). Date and
// text in the booking row; on its account lines every account, amount and line text. A folded
// booking with exactly two lines on opposite sides (with or without tax) also edits its amount
// and accounts in the booking row.

export interface InlineForm {
  date: string;
  text: string;
  /** Gross amount (as on the Beleg); undefined when the booking has more than two lines. */
  amount?: string;
  debit?: string;
  credit?: string;
  /** Every line of the draft (tax lines are computed, not edited): account, amount, line text. */
  lines: InlineLine[];
}

export interface InlineLine {
  account: string;
  amount: string;
  text: string;
}

/** Indexes of the debit and credit line of a two-line booking. */
export function twoLines(d: DraftDto): { debit: number; credit: number } | undefined {
  if (d.lines.length !== 2) return undefined;
  const debit = d.lines.findIndex((l) => l.side === "debit");
  const credit = d.lines.findIndex((l) => l.side === "credit");
  return debit >= 0 && credit >= 0 ? { debit, credit } : undefined;
}

/** The gross amount of a two-line booking: the larger of its two lines (the untaxed one carries the gross). */
function grossOf(d: DraftDto): bigint {
  return d.lines.reduce((m, l) => (BigInt(l.amount) > m ? BigInt(l.amount) : m), 0n);
}

export function inlineForm(d: DraftDto, lang: "de" | "en"): InlineForm {
  const two = twoLines(d);
  const f: InlineForm = {
    date: d.date,
    text: d.text,
    lines: d.lines.map((l) => ({ account: l.account, amount: formatCents(BigInt(l.amount), lang), text: l.text ?? "" })),
  };
  if (two) {
    f.amount = formatCents(grossOf(d), lang);
    f.debit = d.lines[two.debit]!.account;
    f.credit = d.lines[two.credit]!.account;
  }
  return f;
}

/** The draft with the table's changes; "bad_amount" when the amount can't be read. */
export function applyInline(d: DraftDto, f: InlineForm, lang: "de" | "en"): DraftDto | "bad_amount" {
  const out: DraftDto = { ...d, date: f.date, text: f.text, lines: d.lines.map((l) => ({ ...l })) };
  // the account lines: only what changed, so an untouched amount keeps its exact cents
  const initial = inlineForm(d, lang).lines;
  for (const [i, l] of f.lines.entries()) {
    const line = out.lines[i];
    const was = initial[i];
    if (!line || !was) continue;
    if (l.account !== was.account) line.account = l.account;
    if (l.text !== was.text) {
      if (l.text.trim()) line.text = l.text;
      else delete line.text;
    }
    if (l.amount.trim() !== was.amount) {
      const m = parseAmount(l.amount, lang);
      if (!m || m.cents <= 0n) return "bad_amount";
      line.amount = m.cents.toString();
    }
  }
  const two = twoLines(d);
  if (!two) return out;
  // the booking row's shortcuts (folded two-line booking): only when changed there
  const first = inlineForm(d, lang);
  if (f.debit !== undefined && f.debit !== first.debit) out.lines[two.debit]!.account = f.debit;
  if (f.credit !== undefined && f.credit !== first.credit) out.lines[two.credit]!.account = f.credit;
  const before = first.amount;
  if (f.amount !== undefined && f.amount.trim() !== before) {
    const m = parseAmount(f.amount, lang);
    if (!m || m.cents <= 0n) return "bad_amount";
    // a new amount is the gross on both lines; the core splits off the tax again
    for (const l of out.lines) {
      l.amount = m.cents.toString();
      if (l.taxCode) l.amountIs = "gross";
    }
  }
  return out;
}
