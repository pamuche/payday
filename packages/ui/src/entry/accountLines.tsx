import type { MouseEvent, ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useTabs } from "../tabs/context";
import type { Account, DraftLineDto, JournalLineDto, PartyDto } from "../api/client";
import { formatCents } from "../booking/format";
import { PartnerCell } from "../booking/PartnerPicker";
import { SignedAmount } from "../components/Amount";
import { accountLabel } from "../journal/rows";

// The accounts of a booking, drawn the same everywhere: in the drawer's details and on the
// account lines of the multi-line view (journal and Kontoblatt). The account a list is about
// (the Kontoblatt's account, the journal's account filter) is marked.

/** "590 Zinsen (VSt19)"; the current account is shown in the accent colour. */
export function AccountName(p: { account: string; taxCode?: string | undefined; byNo: Map<string, Account>; vat: boolean; current?: boolean }) {
  return (
    <span data-testid={p.current ? "account-current" : undefined} className={p.current ? "font-medium text-accent" : undefined}>
      <AccountLink account={p.account}>{accountLabel(p.account, p.byNo)}</AccountLink>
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

/**
 * The account lines of the booking being edited in the table: one per draft line (tax lines are
 * computed by the core), each with inputs for account, amount and line text.
 */
export function editableSubRows(
  lines: readonly DraftLineDto[],
  editors: { account: (i: number) => ReactNode; amount: (i: number) => ReactNode; text: (i: number) => ReactNode },
  o: { partyById: ReadonlyMap<string, PartyDto>; accountCol: (side: "debit" | "credit") => string; amountCol: (side: "debit" | "credit") => string },
): Record<string, ReactNode>[] {
  return lines.map((l, i) => {
    const out: Record<string, ReactNode> = {};
    out[o.accountCol(l.side)] = editors.account(i);
    out[o.amountCol(l.side)] = editors.amount(i);
    out.text = editors.text(i);
    if (l.partyId) out.partner = <PartnerCell ids={[l.partyId]} byId={o.partyById} />;
    return out;
  });
}

/** Several accounts, comma-separated, each a link to its Kontoblatt (main rows of the lists). */
export function AccountLinks({ accounts, byNo }: { accounts: readonly string[]; byNo: Map<string, Account> }) {
  return (
    <>
      {accounts.map((a, i) => (
        <span key={a}>
          {i > 0 && ", "}
          <AccountLink account={a}>{accountLabel(a, byNo)}</AccountLink>
        </span>
      ))}
    </>
  );
}

/**
 * An account name that opens its Kontoblatt: click in this tab, Ctrl/Cmd+click or middle-click in a
 * new tab (C19). The click doesn't reach the table row (which would fold or open the booking).
 */
export function AccountLink({ account, children }: { account: string; children: ReactNode }) {
  const navigate = useNavigate();
  const tabs = useTabs();
  const href = `/accounts?${new URLSearchParams({ account })}`;
  const open = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.ctrlKey || e.metaKey || e.button === 1) tabs.open(href, true);
    else void navigate({ to: "/accounts", search: { account } });
  };
  return (
    <a
      href={href}
      data-testid={`account-link-${account}`}
      // plain text colour: only the current account is coloured (by its parent), not every link
      className="text-inherit hover:underline"
      onClick={open}
      onAuxClick={(e) => e.button === 1 && open(e)}
      onMouseDown={(e) => e.button === 1 && e.preventDefault()}
    >
      {children}
    </a>
  );
}
