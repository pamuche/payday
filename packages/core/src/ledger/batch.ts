import type { IsoDate } from "../dates.js";
import { Money, Rate, splitGross, taxOnNet } from "../money.js";
import { GobdPolicy, type PolicyContext } from "./gobd.js";
import type { DraftLine, EntryDraft, JournalLine, PostedEntry, PreparedEntry } from "./types.js";

// Batch editing (C15): one set of changes applied to many bookings. The core turns a booking
// back into a draft, applies the changes and decides per booking how the change is made;
// the service runs the whole batch in one transaction (PLAN 3.2: only GobdPolicy decides).

/** What a batch changes. Fields left out stay as they are. */
export interface BatchChange {
  date?: IsoDate;
  text?: string;
  /** Replace an account on every line where it is used (also the Gegenkonto). */
  replaceAccounts?: { from: string; to: string }[];
  /** Set the tax code on the main lines of one account (null = no tax). */
  setTaxCode?: { account: string; code: string | null };
  /**
   * Geschäftspartner (C18) on the lines of one account, or on every line when account is null;
   * partyId null removes it. Part of the booking record: posted entries in strict mode get a
   * Storno + new entry.
   */
  setParty?: { account: string | null; partyId: string | null };
  /** Category values (C14); an empty value removes a category. Never needs a Storno. */
  categories?: Record<string, string>;
  /**
   * The whole booking corrected (date, text, lines), e.g. from the booking drawer. Applied first;
   * posted entries in strict mode get a Storno + the corrected new entry like any other change.
   */
  replace?: { date: IsoDate; text: string; lines: DraftLine[] };
}

/** How one booking is changed. */
export type BatchAction =
  | "unchanged"
  /** Only categories change: no change to the posted record. */
  | "categories"
  /** Drafts, and posted entries GobdPolicy allows to change: changed where they are. */
  | "in_place"
  /** Posted entries that may not be changed: Storno plus a corrected new entry. */
  | "storno_and_new";

/**
 * A posted entry as a draft that posts to exactly the same lines again: each tax line belongs
 * to the main line before it; the amount is entered gross (as on the Beleg, and as the booking
 * grid shows it) when that reproduces the original split to the cent, else net (rounding can
 * differ between them).
 */
export function draftFromPosted(entry: PreparedEntry): EntryDraft {
  const lines: DraftLine[] = [];
  const ls = entry.lines;
  for (let i = 0; i < ls.length; i++) {
    const m = ls[i]!;
    if (m.kind !== "main") continue; // a tax line without a main line before it can't happen (core order)
    const taxes: JournalLine[] = [];
    while (ls[i + 1]?.kind === "tax") taxes.push(ls[++i]!);
    lines.push(draftLineOf(m, taxes));
  }
  const d: EntryDraft = { id: entry.id, date: entry.date, text: entry.text, lines };
  if (entry.documentIds.length) d.documentIds = [...entry.documentIds];
  if (entry.source) d.source = { ...entry.source };
  return d;
}

function draftLineOf(m: JournalLine, taxes: JournalLine[]): DraftLine {
  const out: DraftLine = { account: m.account, side: m.side, amount: m.amount, taxCode: m.taxCode ?? null };
  for (const k of ["text", "partyId", "contractRef", "objectId", "costCategory"] as const) if (m[k] !== undefined) out[k] = m[k];
  if (!m.taxCode) return out;
  const sameSide = taxes.filter((t) => t.side === m.side);
  if (taxes.length >= 2 || !m.taxRate) {
    // reverse charge / ig. Erwerb (tax on the net amount), or no rate (exempt, not taxable)
    out.amountIs = "net";
    return out;
  }
  const [n, d] = m.taxRate.split("/");
  const rate = Rate.of(BigInt(n!), BigInt(d ?? "1"));
  const tax = sameSide[0]?.amount ?? Money.zero;
  const gross = m.amount.add(tax);
  const split = splitGross(gross, rate);
  const grossWorks = split.net.cents === m.amount.cents && split.tax.cents === tax.cents;
  // Gross only with its own tax line: without one (tax rounded to 0) the code may be one that
  // is always computed on the net amount (§13b), so net is the safe choice there.
  if (sameSide.length === 1 && grossWorks) {
    out.amount = gross;
    out.amountIs = "gross";
    return out;
  }
  if (taxOnNet(m.amount, rate).cents === tax.cents) {
    out.amountIs = "net";
    return out;
  }
  if (grossWorks) {
    out.amount = gross;
    out.amountIs = "gross";
    return out;
  }
  // can't happen for lines the core produced; keep the net amount so nothing is lost
  out.amountIs = "net";
  return out;
}

/** The draft with the batch's record changes (date, text, accounts, tax code) applied. */
export function applyBatchChange(base: EntryDraft, change: BatchChange): EntryDraft {
  const draft: EntryDraft = change.replace ? { ...base, date: change.replace.date, text: change.replace.text, lines: change.replace.lines } : base;
  const repl = new Map((change.replaceAccounts ?? []).map((r) => [r.from, r.to]));
  return {
    ...draft,
    ...(change.date ? { date: change.date } : {}),
    ...(change.text !== undefined ? { text: change.text } : {}),
    lines: draft.lines.map((l) => {
      const account = repl.get(l.account) ?? l.account;
      const out: DraftLine = { ...l, account };
      if (change.setTaxCode && account === change.setTaxCode.account) {
        out.taxCode = change.setTaxCode.code;
        if (change.setTaxCode.code === null) delete out.amountIs;
      }
      if (change.setParty && (change.setParty.account === null || account === change.setParty.account)) {
        if (change.setParty.partyId) out.partyId = change.setParty.partyId;
        else delete out.partyId;
      }
      return out;
    }),
  };
}

/** Whether two drafts post the same record (ignoring ids). */
export function sameRecord(a: EntryDraft, b: EntryDraft): boolean {
  const key = (d: EntryDraft) =>
    JSON.stringify({
      date: d.date,
      text: d.text,
      lines: d.lines.map((l) => ({ ...l, amount: l.amount.cents.toString(), taxCode: l.taxCode ?? null, amountIs: l.amountIs ?? "gross" })),
    });
  return key(a) === key(b);
}

/** The categories after the change: changed keys only (empty = removed). */
export function categoriesChange(before: Readonly<Record<string, string>>, change: BatchChange): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(change.categories ?? {})) if ((before[k] ?? "") !== v.trim()) out[k] = v.trim();
  return out;
}

/**
 * How a booking is changed by a batch. Drafts change in place. For posted entries GobdPolicy
 * decides: an entry it allows to change is changed in place, every other one is corrected by
 * Storno + new entry. Category changes alone never touch the record.
 */
export function batchAction(
  entry: { status: "draft" } | { status: "posted"; posted: Pick<PostedEntry, "hash" | "date" | "fiscalYear" | "number"> },
  recordChanged: boolean,
  categoriesChanged: boolean,
  ctx: PolicyContext,
): BatchAction {
  if (!recordChanged) return categoriesChanged ? "categories" : "unchanged";
  if (entry.status === "draft") return "in_place";
  return GobdPolicy.canChange(entry.posted, ctx).allowed ? "in_place" : "storno_and_new";
}
