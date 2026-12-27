import type { ReactNode } from "react";
import type { Account, JournalLineDto, PartyDto } from "../api/client";
import { formatCents } from "../booking/format";
import { PartnerCell } from "../booking/PartnerPicker";
import { SignedAmount } from "../components/Amount";
import { accountLabel } from "../journal/rows";

// The accounts of a booking, drawn the same everywhere: in the drawer's details and on the
// account lines of the multi-line view (journal and Kontoblatt). The account a list is about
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
    /** Marks the account line(s) the list is about. */
    isCurrent?: ((l: JournalLineDto) => boolean) | undefined;
    accountCol: (side: "debit" | "credit") => string;
    amountCol: (side: "debit" | "credit") => string;
  },
): Record<string, ReactNode>[] {
  return lines.map((l) => {
    const cents = BigInt(l.amount);
    const out: Record<string, ReactNode> = {};
    out[o.accountCol(l.side)] = <AccountName account={l.account} taxCode={l.taxCode} byNo={o.byNo} vat={o.vat} current={o.isCurrent?.(l) ?? false} />;
    out[o.amountCol(l.side)] = o.signedAmounts ? <SignedAmount cents={l.side === "debit" ? cents : -cents} lang={o.lang} /> : formatCents(cents, o.lang);
    if (l.partyId) out.partner = <PartnerCell ids={[l.partyId]} byId={o.partyById} />;
    if (l.text && l.text !== o.entryText) out.text = l.text;
    return out;
  });
}
