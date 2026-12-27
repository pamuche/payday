import type { ReactNode } from "react";
import type { Account, JournalLineDto, PartyDto } from "../api/client";
import { formatCents } from "../booking/format";
import { PartnerCell } from "../booking/PartnerPicker";
import { SignedAmount } from "../components/Amount";
import { accountLabel } from "../journal/rows";
import { debitFirst } from "./bookingLines";

// The accounts of a booking, drawn the same everywhere: in the drawer's details and on the
// account lines below a booking (journal and Kontoblatt). The account a list is about
// (the Kontoblatt's account, the journal's account filter) is marked.

/** "590 Zinsen (VSt19)"; the current account gets a coloured mark in front. */
export function AccountName(p: { account: string; taxCode?: string | undefined; byNo: Map<string, Account>; vat: boolean; current?: boolean }) {
  return (
    <span data-testid={p.current ? "account-current" : undefined}>
      {p.current && <span aria-hidden="true" className="mr-1.5 inline-block h-2 w-2 rounded-full bg-accent align-middle" />}
      {accountLabel(p.account, p.byNo)}
      {p.vat && p.taxCode && <span className="text-xs font-normal text-muted"> ({p.taxCode})</span>}
    </span>
  );
}

/**
 * One table line per account of the booking, its values placed in the list's columns:
 * `accountCol` and `amountCol` say where (by the line's side and the Soll/Haben setting).
 */
export function accountSubRows(
  lines: readonly JournalLineDto[],
  o: {
    byNo: Map<string, Account>;
    partyById: ReadonlyMap<string, PartyDto>;
    lang: "de" | "en";
    vat: boolean;
    signedAmounts: boolean;
    /** The booking text: a line text equal to it isn't repeated. */
    entryText: string;
    current?: string | undefined;
    accountCol: (side: "debit" | "credit") => string;
    amountCol: (side: "debit" | "credit") => string;
  },
): Record<string, ReactNode>[] {
  return lines.map((l) => {
    const cents = BigInt(l.amount);
    const out: Record<string, ReactNode> = {};
    out[o.accountCol(l.side)] = <AccountName account={l.account} taxCode={l.taxCode} byNo={o.byNo} vat={o.vat} current={l.account === o.current} />;
    out[o.amountCol(l.side)] = o.signedAmounts ? <SignedAmount cents={l.side === "debit" ? cents : -cents} lang={o.lang} /> : formatCents(cents, o.lang);
    if (l.partyId) out.partner = <PartnerCell ids={[l.partyId]} byId={o.partyById} />;
    if (l.text && l.text !== o.entryText) out.text = l.text;
    return out;
  });
}

/**
 * The whole booking below its Kontoblatt line, as a Buchungssatz: "Soll 101 Zweitkonto 1.900,00".
 * Everything stands in the Gegenkonto column, so the amount columns hold only what changes this
 * account's balance.
 */
export function ledgerSubRows(
  lines: readonly JournalLineDto[],
  o: {
    byNo: Map<string, Account>;
    partyById: ReadonlyMap<string, PartyDto>;
    lang: "de" | "en";
    vat: boolean;
    entryText: string;
    current: string | undefined;
    sideLabel: (side: "debit" | "credit") => string;
  },
): Record<string, ReactNode>[] {
  return debitFirst(lines).map((l) => ({
    counter: (
      <span className="flex items-baseline gap-2 border-l-2 border-border-strong pl-2">
        <span data-testid="line-side" className="w-12 shrink-0 text-xs text-muted">{o.sideLabel(l.side)}</span>
        <span className="min-w-0 flex-1 truncate" title={accountLabel(l.account, o.byNo)}>
          <AccountName account={l.account} taxCode={l.taxCode} byNo={o.byNo} vat={o.vat} current={l.account === o.current} />
        </span>
        <span data-testid="line-amount" className="num shrink-0">{formatCents(l.amount, o.lang)}</span>
      </span>
    ),
    ...(l.partyId ? { partner: <PartnerCell ids={[l.partyId]} byId={o.partyById} /> } : {}),
    ...(l.text && l.text !== o.entryText ? { text: l.text } : {}),
  }));
}
